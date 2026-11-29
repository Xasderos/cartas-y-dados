/**
 * @file permisos-pilas.mjs
 * @description (v0.24.3) Permisos de las pilas de cartas (`Cards`) de cada Actor.
 *
 * Las 6 pilas de un Actor se creaban sin dueños (`default: NONE/OBSERVER`): un jugador no podía
 * robar, barajar ni mover cartas entre zonas (error de permisos de Foundry). Este módulo:
 * - Calcula la propiedad de una pila a partir de los dueños de los Actores que la usan
 *   (`propiedadPila`): los dueños del Actor son OWNER de sus pilas.
 * - Sincroniza esa propiedad en el cliente del Master activo al arrancar y cada vez que cambian los
 *   dueños o las pilas de un Actor (`sincronizarPropiedadPilas`, `registrarSincronizacionPilas`).
 * - Permite a un jugador pedir al Master que cree las pilas que falten (crear `Cards` y carpetas
 *   requiere permisos de Master): `solicitarPilasAlMaster` / `registrarSocketPilas`.
 */

/** Canal de socket del sistema (requiere `"socket": true` en `system.json`). */
const CANAL_SOCKET = "system.cartas-y-dados";

/** Tiempo máximo (ms) que un jugador espera la respuesta del Master al pedir sus pilas. */
const ESPERA_MAXIMA_MASTER = 20000;

/** Peticiones de pilas en curso de este cliente, por id de petición. @type {Map<string, Function>} */
const peticionesPendientes = new Map();

/**
 * Usuarios no Master que son dueños (OWNER) de un Actor, incluido el permiso por defecto.
 * @param {Actor} actor
 * @returns {User[]}
 */
function duenosJugadores(actor) {
  return game.users.filter(u => !u.isGM && actor.testUserPermission(u, "OWNER"));
}

/**
 * Propiedad con la que se crea una pila de un Actor: visibilidad por defecto según la pila y OWNER
 * para cada jugador dueño del Actor.
 * @param {Actor} actor - Actor dueño de la pila.
 * @param {boolean} publico - true: el resto la ve (OBSERVER); false: privada (NONE).
 * @returns {Object} Objeto `ownership` para `Cards.create`.
 */
export function propiedadPila(actor, publico) {
  const { NONE, OBSERVER, OWNER } = CONST.DOCUMENT_OWNERSHIP_LEVELS;
  const ownership = { default: publico ? OBSERVER : NONE };
  for (const usuario of duenosJugadores(actor)) ownership[usuario.id] = OWNER;
  return ownership;
}

/**
 * (Master) Ajusta la propiedad de las pilas de los Actores del mundo: cada jugador dueño de algún
 * Actor que usa la pila pasa a OWNER, y quien era OWNER sin serlo ya de ninguno de esos Actores vuelve
 * al permiso por defecto (INHERIT). Las pilas compartidas (Invocador e invocación) reúnen los dueños
 * de todos sus Actores. No toca el permiso por defecto de la pila.
 * @param {string[]|null} [idsPilas=null] - Limitar a estas pilas (null: todas las de los Actores).
 * @returns {Promise<number>} Nº de pilas actualizadas.
 */
export async function sincronizarPropiedadPilas(idsPilas = null) {
  if (!game.user.isGM) return 0;
  const { OWNER, INHERIT } = CONST.DOCUMENT_OWNERSHIP_LEVELS;
  const filtro = idsPilas ? new Set(idsPilas) : null;

  /** @type {Map<string, Set<string>>} id de pila → ids de usuario que deben ser OWNER */
  const deseados = new Map();
  for (const actor of game.actors ?? []) {
    const ids = Object.values(actor.system?.pilas ?? {}).filter(id => id && (!filtro || filtro.has(id)));
    if (!ids.length) continue;
    const duenos = duenosJugadores(actor).map(u => u.id);
    for (const id of ids) {
      if (!deseados.has(id)) deseados.set(id, new Set());
      for (const usuarioId of duenos) deseados.get(id).add(usuarioId);
    }
  }

  const actualizaciones = [];
  for (const [id, usuarios] of deseados) {
    const pila = game.cards.get(id);
    if (!pila) continue;
    const actual = pila.ownership ?? {};
    const cambios = {};
    for (const usuarioId of usuarios) {
      if (actual[usuarioId] !== OWNER) cambios[`ownership.${usuarioId}`] = OWNER;
    }
    for (const [usuarioId, nivel] of Object.entries(actual)) {
      if (usuarioId === "default" || usuarios.has(usuarioId) || nivel !== OWNER) continue;
      if (game.users.get(usuarioId)?.isGM) continue;
      cambios[`ownership.${usuarioId}`] = INHERIT;
    }
    if (Object.keys(cambios).length) actualizaciones.push({ _id: id, ...cambios });
  }
  if (actualizaciones.length) await Cards.updateDocuments(actualizaciones);
  return actualizaciones.length;
}

/**
 * Registra los hooks que mantienen la propiedad de las pilas al día (solo actúa el Master activo):
 * al arrancar (`ready`, migra las pilas creadas antes de v0.24.3) y al cambiar los dueños o las pilas
 * de un Actor. Llamar en `init` o en `ready` antes de que se use.
 */
export function registrarSincronizacionPilas() {
  Hooks.on("updateActor", (actor, cambios) => {
    if (!game.users.activeGM?.isSelf) return;
    if (!("ownership" in cambios) && !foundry.utils.hasProperty(cambios, "system.pilas")) return;
    sincronizarPropiedadPilas(Object.values(actor.system?.pilas ?? {}).filter(Boolean))
      .catch(error => console.warn("Cartas y Dados | Error sincronizando los permisos de las pilas:", error));
  });
}

/**
 * Pide al Master activo que cree las pilas que le falten a `actor` y espera a que el Actor las tenga
 * vinculadas. Se usa cuando un jugador inicia la creación (asistente de clase, robar sin Mazo...).
 * @param {Actor} actor
 * @returns {Promise<boolean>} true si el Actor tiene sus pilas al terminar.
 */
export async function solicitarPilasAlMaster(actor) {
  if (!game.users.activeGM) {
    ui.notifications.warn("Hace falta un Master conectado para crear las pilas de cartas.");
    return false;
  }
  const peticionId = foundry.utils.randomID();
  const respuesta = new Promise(resolve => {
    const temporizador = setTimeout(() => {
      peticionesPendientes.delete(peticionId);
      resolve(false);
    }, ESPERA_MAXIMA_MASTER);
    peticionesPendientes.set(peticionId, ok => {
      clearTimeout(temporizador);
      peticionesPendientes.delete(peticionId);
      resolve(ok);
    });
  });
  game.socket.emit(CANAL_SOCKET, { tipo: "pilas", accion: "inicializar", actorId: actor.id, peticionId, usuarioId: game.user.id });
  const ok = await respuesta;
  // La actualización del Actor (ids de las pilas) llega antes que la respuesta; por si acaso, espera un poco.
  for (let intento = 0; ok && intento < 20 && !tienePilasCompletas(actor); intento++) {
    await new Promise(r => setTimeout(r, 100));
  }
  actor.prepareData();
  if (!ok || !tienePilasCompletas(actor)) {
    ui.notifications.error(`No se pudieron crear las pilas de cartas de ${actor.name}: pídeselo al Master.`);
    return false;
  }
  return true;
}

/**
 * ¿Tiene el Actor sus 6 pilas vinculadas y accesibles en este cliente?
 * @param {Actor} actor
 * @returns {boolean}
 */
export function tienePilasCompletas(actor) {
  const pilas = actor.system?.pilas ?? {};
  return ["mazoId", "manoId", "descarteId", "quemadasId", "trinketsId", "enJuegoId"]
    .every(clave => pilas[clave] && game.cards.get(pilas[clave]));
}

/**
 * Escucha en el socket las peticiones de pilas de los jugadores (las atiende el Master activo) y las
 * respuestas del Master (las recoge el jugador que pidió). Llamar en `ready`.
 */
export function registrarSocketPilas() {
  game.socket.on(CANAL_SOCKET, async mensaje => {
    if (mensaje?.tipo === "pilasRespuesta") {
      peticionesPendientes.get(mensaje.peticionId)?.(Boolean(mensaje.ok));
      return;
    }
    if (mensaje?.tipo !== "pilas" || game.user !== game.users.activeGM) return;
    let ok = false;
    try {
      const actor = game.actors.get(mensaje.actorId);
      const usuario = game.users.get(mensaje.usuarioId);
      // Solo para un dueño del Actor.
      if (actor && usuario && actor.testUserPermission(usuario, "OWNER")) {
        await actor.inicializarPilasDeJugador();
        await sincronizarPropiedadPilas(Object.values(actor.system?.pilas ?? {}).filter(Boolean));
        ok = tienePilasCompletas(actor);
      }
    } catch (error) {
      console.error("Cartas y Dados | Error creando las pilas pedidas por un jugador:", error);
    }
    game.socket.emit(CANAL_SOCKET, { tipo: "pilasRespuesta", peticionId: mensaje.peticionId, ok });
  });
}
