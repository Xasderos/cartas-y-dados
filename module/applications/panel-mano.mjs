/**
 * @file panel-mano.mjs
 * @description (v0.24.0) Panel «Mano y Turno»: controles de turno, la mano y los enlaces a las 6
 * pilas de un Personaje, para jugar viendo el tablero sin tener la ficha abierta.
 *
 * (v0.24.1) Panel anclado (sin marco de ventana) en la parte inferior de la pantalla, dentro de
 * `#ui-bottom` de Foundry (columna central, bajo la barra de macros): siempre desplegado; se oculta
 * o se muestra con su botón (queda una pestaña «Mano y Turno»), con el botón de mano de los
 * controles de Token o con el atajo de teclado. Estado en el ajuste de cliente `panelManoOculto`.
 *
 * - Cada usuario ve sus Personajes (los que posee, `isOwner`); si tiene varios, elige en un
 *   selector cuál mostrar. Al controlar el Token de uno de ellos, el panel cambia a ese Personaje.
 * - (v0.24.1) Si el Personaje es Invocador con invocación creada, un botón alterna la vista entre
 *   el Personaje y su invocación (su Mano, Trinkets En Juego, Salud y turno propios).
 * - (v0.25.0) Muestra todos los Trinkets (con su estado; En Juego primero) y las Habilidades con «Usar».
 * - Reutiliza el parcial `cyd-panel-turno` y las mismas acciones del Actor que las fichas.
 *   Se refresca solo con los hooks de Actor, Cartas, Items, Combate y Ajustes del Actor mostrado.
 */

import { VentanaDinamicaMixin } from "./ventana-dinamica.mjs";
import { abrirDialogoAccion } from "./dialogo-accion.mjs";
import { contextoCartasMano, dialogoRobarTrinket } from "./actor-sheet.mjs";
import { contextoBarraSalud, INVOCACIONES } from "../config.mjs";
import { preguntarTipoDescanso } from "../documents/actor.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

const SYSTEM_ID = "cartas-y-dados";

/**
 * Pilas que se enlazan en la barra, en orden, con su icono canónico (docs-ia/estilos.md).
 * `contador` lee el número a mostrar del documento `Cards`.
 */
const PILAS_PANEL = [
  { clave: "mazo", nombre: "Mazo", icono: "fa-layer-group", contador: p => `${p.availableCards.length}/${p.cards.size}` },
  { clave: "mano", nombre: "Mano", icono: "fa-hand", contador: p => `${p.cards.size}` },
  { clave: "descarte", nombre: "Descarte", icono: "fa-box-archive", contador: p => `${p.cards.size}` },
  { clave: "quemadas", nombre: "Quemadas", icono: "fa-fire", contador: p => `${p.cards.size}` },
  { clave: "trinkets", nombre: "Trinkets", icono: "fa-gem", contador: p => `${p.availableCards.length}/${p.cards.size}` },
  { clave: "enJuego", nombre: "En Juego", icono: "fa-circle-dot", contador: p => `${p.cards.size}` }
];

/**
 * Personajes que el usuario actual puede manejar desde el panel.
 * @returns {Actor[]}
 */
function personajesDisponibles() {
  return (game.actors?.filter(a => a.type === "personaje" && a.isOwner) ?? [])
    .sort((a, b) => a.name.localeCompare(b.name));
}

export class PanelManoApp extends VentanaDinamicaMixin(HandlebarsApplicationMixin(ApplicationV2)) {

  /** @type {PanelManoApp|null} Instancia única del cliente. */
  static instancia = null;

  /**
   * Coloca el panel anclado abajo y lo despliega (botón de los controles de Token, API).
   * @returns {Promise<void>}
   */
  static async mostrar() {
    this.instancia ??= new PanelManoApp();
    if (game.settings.get(SYSTEM_ID, "panelManoOculto")) await game.settings.set(SYSTEM_ID, "panelManoOculto", false);
    await this.instancia.render({ force: true });
  }

  /**
   * Muestra u oculta el panel (atajo de teclado). Si aún no está colocado, lo coloca desplegado.
   * @returns {Promise<void>}
   */
  static async alternar() {
    if (!this.instancia?.rendered) return this.mostrar();
    await this.instancia.alternarVisible();
  }

  /** @override */
  static DEFAULT_OPTIONS = {
    id: "cyd-panel-mano",
    classes: ["cartas-y-dados", "cyd-panel-mano-app"],
    // (v0.24.1) Sin marco ni posición propia: el CSS lo ancla en `#ui-bottom` (ver `_insertElement`).
    window: {
      frame: false,
      positioned: false,
      title: "Mano y Turno",
      icon: "fa-solid fa-hand"
    },
    actions: {
      alternarVisible: PanelManoApp.#onAlternarVisible,
      alternarVista: PanelManoApp.#onAlternarVista,
      abrirFicha: PanelManoApp.#onAbrirFicha,
      abrirPila: PanelManoApp.#onAbrirPila,
      robarTurno: PanelManoApp.#onRobarTurno,
      robarTrinket: PanelManoApp.#onRobarTrinket,
      finCombate: PanelManoApp.#onFinCombate,
      descansar: PanelManoApp.#onDescansar,
      accionFueraCombate: PanelManoApp.#onAccionFueraCombate,
      otraManoMiniTurno: PanelManoApp.#onOtraManoMiniTurno,
      terminarMiniTurno: PanelManoApp.#onTerminarMiniTurno,
      restablecerReaccion: PanelManoApp.#onRestablecerReaccion,
      restablecerTurno: PanelManoApp.#onRestablecerTurno,
      jugarCarta: PanelManoApp.#onJugarCarta,
      descartarCarta: PanelManoApp.#onDescartarCarta,
      quemarCarta: PanelManoApp.#onQuemarCarta,
      retirarTrinket: PanelManoApp.#onRetirarTrinket,
      usarHabilidad: PanelManoApp.#onUsarHabilidad,
      abrirHabilidad: PanelManoApp.#onAbrirHabilidad
    }
  };

  /** @override */
  static PARTS = {
    main: {
      template: "systems/cartas-y-dados/templates/apps/panel-mano.hbs",
      scrollable: [".cyd-mano-cuerpo"]
    }
  };

  /** (v0.24.1) Si se muestra la invocación del Personaje en vez del propio Personaje. */
  #verInvocacion = false;

  /**
   * (v0.24.1) Inserta el panel al final de `#ui-bottom` (bajo la barra de macros), de modo que queda
   * anclado al borde inferior de la columna central de la interfaz, entre los controles de la
   * izquierda y la barra lateral. Sin `#ui-bottom`, se comporta como cualquier aplicación.
   * @override
   */
  async _insertElement(element, options = {}) {
    const destino = document.getElementById("ui-bottom");
    if (!destino) return super._insertElement(element, options);
    const existente = document.getElementById(element.id);
    if (existente && existente !== element) existente.replaceWith(element);
    else if (!existente) destino.append(element);
  }

  /** Si el panel está oculto (solo queda la pestaña para mostrarlo). */
  get oculto() {
    return Boolean(game.settings.get(SYSTEM_ID, "panelManoOculto"));
  }

  /**
   * Oculta o muestra el panel y lo vuelve a dibujar.
   * @returns {Promise<void>}
   */
  async alternarVisible() {
    await game.settings.set(SYSTEM_ID, "panelManoOculto", !this.oculto);
    this.render();
  }

  /**
   * Personaje seleccionado: el elegido en el selector (ajuste de cliente `panelManoActor`), si no
   * el Personaje asignado al usuario y, si no, el primero disponible.
   * @returns {Actor|null}
   */
  get personaje() {
    const disponibles = personajesDisponibles();
    const elegido = game.settings.get(SYSTEM_ID, "panelManoActor");
    return disponibles.find(a => a.id === elegido)
      ?? disponibles.find(a => a.id === game.user.character?.id)
      ?? disponibles[0]
      ?? null;
  }

  /**
   * (v0.24.1) Invocación del Personaje seleccionado (creada, esté o no invocada).
   * @returns {Actor|null}
   */
  get invocacion() {
    const personaje = this.personaje;
    return personaje?.esInvocador() ? personaje.actorInvocacion() : null;
  }

  /**
   * Actor mostrado: la invocación si se eligió esa vista y existe; si no, el Personaje.
   * @returns {Actor|null}
   */
  get actor() {
    return (this.#verInvocacion && this.invocacion) || this.personaje;
  }

  /** ¿Se está mostrando la invocación? */
  get viendoInvocacion() {
    const actor = this.actor;
    return Boolean(actor) && actor.id !== this.personaje?.id;
  }

  /**
   * Cambia el Personaje mostrado (y, opcionalmente, pasa a la vista de su invocación).
   * @param {string} actorId - Id del Personaje.
   * @param {object} [opciones]
   * @param {boolean} [opciones.invocacion=false] - Mostrar su invocación.
   */
  async mostrarActor(actorId, { invocacion = false } = {}) {
    if (!actorId) return;
    if (actorId === this.personaje?.id && invocacion === this.#verInvocacion) return;
    this.#verInvocacion = invocacion;
    if (actorId !== this.personaje?.id) await game.settings.set(SYSTEM_ID, "panelManoActor", actorId);
    this.render();
  }

  /** @override */
  get title() {
    const actor = this.actor;
    return actor ? `Mano y Turno · ${actor.name}` : "Mano y Turno";
  }

  /** @override */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const personaje = this.personaje;
    const invocacion = this.invocacion;
    const actor = this.actor;
    const enInvocacion = this.viendoInvocacion;
    const disponibles = personajesDisponibles();
    const tipoInvocacion = invocacion ? INVOCACIONES[personaje.tipoInvocacion()] : null;
    const base = {
      ...context,
      actor,
      oculto: this.oculto,
      selectorActores: disponibles.length > 1
        ? disponibles.map(a => ({ id: a.id, nombre: a.name, seleccionado: a.id === personaje?.id }))
        : null,
      // (v0.24.1) Botón para alternar entre el Personaje y su invocación.
      vista: invocacion
        ? {
          enInvocacion,
          iconoActual: enInvocacion ? (tipoInvocacion?.icono ?? "fa-paw") : "fa-user",
          iconoDestino: enInvocacion ? "fa-user" : (tipoInvocacion?.icono ?? "fa-paw"),
          etiqueta: enInvocacion ? "Personaje" : "Invocación",
          tooltip: enInvocacion
            ? `Ver a ${personaje.name}`
            : `Ver a tu invocación: ${invocacion.name}${personaje.invocacionActiva() ? "" : " (no invocada)"}`
        }
        : null
    };
    if (!actor) return base;

    const system = actor.system;
    const pilas = system.pilasDocumentos ?? {};
    const pilasInicializadas = PILAS_PANEL.every(p => pilas[p.clave]);

    // (v0.25.0) Todos los Trinkets (En Juego primero) y las Habilidades, como en la ficha.
    const ordenEstado = { enJuego: 0, enMano: 1, disponible: 2, descartado: 3, quemado: 4 };
    const iconoEstado = { enJuego: "fa-circle", enMano: "fa-hand", disponible: "fa-circle-notch", descartado: "fa-box-archive", quemado: "fa-fire" };
    const trinkets = pilasInicializadas
      ? actor.obtenerResumenTrinkets()
        .map(t => ({
          ...t,
          estaEnJuego: t.estado === "enJuego",
          estaDisponible: t.estado === "disponible",
          icono: iconoEstado[t.estado] ?? "fa-circle-notch",
          tooltipHtml: `<div class='cyd-tooltip-contenido'><strong>${t.nombre}</strong> <em>(Nv. ${t.nivel} · ${t.etiquetaEstado})</em>${t.efectoPermanente ? `<hr/><p><strong>Pasivo:</strong> ${t.efectoPermanente}</p>` : ""}${t.efectoAlJugar ? `<p><strong>Al Jugar:</strong> ${t.efectoAlJugar}</p>` : ""}</div>`
        }))
        .sort((a, b) => (ordenEstado[a.estado] ?? 9) - (ordenEstado[b.estado] ?? 9))
      : [];
    const habilidades = actor.items.filter(i => i.type === "habilidad").map(h => ({
      id: h.id,
      nombre: h.name,
      esActivable: Boolean(h.system.esActivable),
      tooltipHtml: `<div class='cyd-tooltip-contenido'><strong>${foundry.utils.escapeHTML(h.name)}</strong>${h.system.origenHabilidad ? ` <em>(${foundry.utils.escapeHTML(h.system.origenHabilidad)})</em>` : ""}${h.system.descripcion ? `<hr/>${h.system.descripcion}` : ""}</div>`
    }));

    return {
      ...base,
      system,
      esPropietario: actor.isOwner,
      pilasInicializadas,
      barraSalud: contextoBarraSalud(system.salud?.value, system.salud?.maxTotal),
      agotamiento: Number(system.cansancio?.value) || 0,
      agotamientoEfectos: (system.agotamiento?.activos ?? []).map(e => e.texto).filter(Boolean).join(" · "),
      manoActual: pilas.mano?.cards.size ?? 0,
      pilasPanel: pilasInicializadas
        ? PILAS_PANEL.map(p => ({ ...p, cantidad: p.contador(pilas[p.clave]) }))
        : [],
      cartasEnMano: pilasInicializadas ? contextoCartasMano(actor) : [],
      trinkets,
      habilidades,
      // Mismo contexto que el parcial `cyd-panel-turno` de la ficha de PJ.
      estadoAcciones: actor.contextoAcciones(),
      // La invocación usa el mismo panel que su ficha de PNJ (sin Trinkets por descarte).
      turnoPanel: enInvocacion
        ? { conPilas: pilasInicializadas, conTrinkets: false, conDescanso: false, etiquetaRobar: "Robar Turno" }
        : { conPilas: pilasInicializadas, conTrinkets: true, conDescanso: false, etiquetaRobar: "Inicio de Turno" }
    };
  }

  /**
   * Conecta el selector de Personaje.
   * @override
   */
  _onRender(context, options) {
    super._onRender(context, options);
    this.element.querySelector("select[name='cydPanelManoActor']")
      ?.addEventListener("change", ev => this.mostrarActor(ev.currentTarget.value));
    this.element.classList.toggle("cyd-mano-oculto", this.oculto);
  }

  /**
   * Vuelve a dibujar el panel (agrupado) si está abierto. Lo llaman los hooks de refresco.
   */
  static refrescar = foundry.utils.debounce(() => {
    if (PanelManoApp.instancia?.rendered) PanelManoApp.instancia.render();
  }, 100);

  /* ======================================================================== */
  /*  ACCIONES                                                                */
  /* ======================================================================== */

  /** Oculta el panel (queda la pestaña) o lo vuelve a mostrar. */
  static async #onAlternarVisible() {
    await this.alternarVisible();
  }

  /** (v0.24.1) Alterna la vista entre el Personaje y su invocación. */
  static #onAlternarVista() {
    if (!this.invocacion) return;
    this.#verInvocacion = !this.viendoInvocacion;
    this.render();
  }

  static #onAbrirFicha() {
    this.actor?.sheet.render(true);
  }

  static #onAbrirPila(_event, target) {
    this.actor?.system.pilasDocumentos?.[target.dataset.pila]?.sheet.render(true);
  }

  static async #onRobarTurno() {
    await this.actor?.robarHastaLimiteMano();
    this.render();
  }

  static async #onRobarTrinket(_event, target) {
    if (this.actor && await dialogoRobarTrinket(this.actor, target.dataset.trinketId || "")) this.render();
  }

  static async #onFinCombate() {
    await this.actor?.finalizarAccionOCombate();
    this.render();
  }

  /** Descanso: pregunta si es cómodo y seguro (−1 Agotamiento), como en la ficha. */
  static async #onDescansar() {
    const actor = this.actor;
    if (!actor) return;
    const opciones = await preguntarTipoDescanso(actor.name);
    if (!opciones) return;
    await actor.realizarDescanso(opciones);
    this.render();
  }

  /** Acción o reacción fuera de combate (`data-reaccion="true"`): inicia un mini turno. */
  static async #onAccionFueraCombate(_event, target) {
    await this.actor?.iniciarMiniTurno({ reaccion: target.dataset.reaccion === "true" });
    this.render();
  }

  static async #onOtraManoMiniTurno() {
    await this.actor?.robarOtraManoMiniTurno();
    this.render();
  }

  static async #onTerminarMiniTurno() {
    await this.actor?.terminarMiniTurno();
    this.render();
  }

  static async #onRestablecerReaccion() {
    await this.actor?.restablecerReaccion({ soloReaccion: true });
    this.render();
  }

  /** Reinicia (excepción) las acciones o el movimiento del turno (`data-parte`). */
  static async #onRestablecerTurno(_event, target) {
    await this.actor?.restablecerTurno(target.dataset.parte === "movimiento" ? "movimiento" : "acciones");
    this.render();
  }

  /** «Usar» / «Usar y Quemar»: abre el diálogo «Realizar acción» (v0.14.0). */
  static async #onJugarCarta(_event, target) {
    if (!this.actor) return;
    await abrirDialogoAccion(this.actor, target.dataset.cartaId, { quemar: target.dataset.modo === "usar-y-quemar" });
    this.render();
  }

  static async #onDescartarCarta(_event, target) {
    await this.actor?.descartarCarta(target.dataset.cartaId);
    this.render();
  }

  static async #onQuemarCarta(_event, target) {
    await this.actor?.quemarCarta(target.dataset.cartaId);
    this.render();
  }

  static async #onRetirarTrinket(_event, target) {
    await this.actor?.retirarTrinketEnJuego(target.dataset.trinketId, { quemar: target.dataset.quemar === "true" });
    this.render();
  }

  /** (v0.25.0) Usa una Habilidad (quema una carta MIST si es activable; si no, la muestra en el chat). */
  static async #onUsarHabilidad(_event, target) {
    await this.actor?.usarHabilidad(target.dataset.itemId);
    this.render();
  }

  /** (v0.25.0) Abre la ficha de una Habilidad. */
  static #onAbrirHabilidad(_event, target) {
    this.actor?.items.get(target.dataset.itemId)?.sheet.render(true);
  }
}

/**
 * ¿Afecta un documento al panel? (el Personaje seleccionado o su invocación, uno de sus Items o
 * una de sus pilas de cartas).
 * @param {foundry.abstract.Document} doc
 * @returns {boolean}
 */
function afectaAlPanel(doc) {
  const app = PanelManoApp.instancia?.rendered ? PanelManoApp.instancia : null;
  const actores = app ? [app.personaje, app.invocacion].filter(Boolean) : [];
  if (!actores.length || !doc) return false;
  const ids = actores.map(a => a.id);
  if (doc.documentName === "Actor") return ids.includes(doc.id);
  if (doc.documentName === "Item") return ids.includes(doc.parent?.id);
  const pilaId = doc.documentName === "Cards" ? doc.id : doc.parent?.id;
  return Boolean(pilaId) && actores.some(a => Object.values(a.system.pilas ?? {}).includes(pilaId));
}

/**
 * Registra los ajustes de cliente, el atajo de teclado y los hooks del panel. Llamar en `init`
 * (síncrono, Bug 1).
 */
export function registrarPanelMano() {
  game.settings.register(SYSTEM_ID, "panelManoAlEntrar", {
    name: "Mostrar «Mano y Turno» al entrar",
    hint: "Al entrar en el mundo, coloca el panel «Mano y Turno» (controles de turno, mano y pilas de tu Personaje) anclado en la parte inferior de la pantalla. Se oculta o se muestra con su botón, con el botón de mano de los controles de Token o con su atajo de teclado.",
    scope: "client",
    config: true,
    type: Boolean,
    default: true
  });
  // (v0.24.1) Panel oculto (solo la pestaña inferior); sustituye a `panelManoPlegado`.
  game.settings.register(SYSTEM_ID, "panelManoOculto", {
    scope: "client",
    config: false,
    type: Boolean,
    default: false
  });
  game.settings.register(SYSTEM_ID, "panelManoActor", {
    scope: "client",
    config: false,
    type: String,
    default: ""
  });

  game.keybindings.register(SYSTEM_ID, "alternarPanelMano", {
    name: "Mostrar u ocultar «Mano y Turno»",
    hint: "Abre o cierra el panel con los controles de turno, la mano y las pilas de tu Personaje.",
    editable: [],
    onDown: () => {
      PanelManoApp.alternar();
      return true;
    }
  });

  // Botón en los controles de Token (todos los usuarios).
  Hooks.on("getSceneControlButtons", controls => {
    const tokenControls = controls.tokens ?? controls.find?.(c => c.name === "token");
    if (!tokenControls) return;
    const herramienta = {
      name: "panelManoCyD",
      title: "Mano y Turno (Cartas y Dados)",
      icon: "fas fa-hand",
      button: true,
      visible: true,
      onChange: () => PanelManoApp.mostrar()
    };
    if (Array.isArray(tokenControls.tools)) tokenControls.tools.push(herramienta);
    else if (tokenControls.tools && typeof tokenControls.tools === "object") tokenControls.tools.panelManoCyD = herramienta;
  });

  // Al entrar: colocar el panel anclado si el ajuste está activo (conserva si estaba oculto; el
  // Master, solo con un Personaje asignado).
  Hooks.once("ready", () => {
    if (!game.settings.get(SYSTEM_ID, "panelManoAlEntrar")) return;
    if (game.user.isGM && !game.user.character) return;
    if (!personajesDisponibles().length) return;
    PanelManoApp.instancia ??= new PanelManoApp();
    PanelManoApp.instancia.render({ force: true });
  });

  // Controlar el Token de un Personaje propio (o de su invocación) lo muestra en el panel.
  Hooks.on("controlToken", (token, controlado) => {
    const app = PanelManoApp.instancia;
    const actor = token.actor;
    if (!controlado || !app?.rendered || !actor) return;
    const invocador = actor.type === "pnj" ? actor.invocadorDeInvocacion?.() : null;
    const personaje = invocador ?? actor;
    if (personaje.type !== "personaje" || !personaje.isOwner || !game.actors.get(personaje.id)) return;
    app.mostrarActor(personaje.id, { invocacion: Boolean(invocador) });
  });

  // Refresco: Actor, Items, pilas de cartas, combate y ajustes del mundo.
  const siAfecta = doc => { if (afectaAlPanel(doc)) PanelManoApp.refrescar(); };
  for (const hook of ["updateActor", "createItem", "updateItem", "deleteItem", "updateCards", "createCard", "updateCard", "deleteCard"]) {
    Hooks.on(hook, siAfecta);
  }
  for (const hook of ["createCombat", "updateCombat", "deleteCombat", "createCombatant", "deleteCombatant"]) {
    Hooks.on(hook, () => PanelManoApp.refrescar());
  }
  Hooks.on("updateSetting", setting => {
    if (setting.key?.startsWith(`${SYSTEM_ID}.`) && !setting.key.startsWith(`${SYSTEM_ID}.panelMano`)) PanelManoApp.refrescar();
  });
  // Altas, bajas o cambios de permisos de Personajes: el selector cambia.
  Hooks.on("createActor", () => PanelManoApp.refrescar());
  Hooks.on("deleteActor", () => PanelManoApp.refrescar());
}
