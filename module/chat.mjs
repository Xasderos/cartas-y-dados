/**
 * @file chat.mjs
 * @description (v0.23.0) Visibilidad configurable de las tarjetas de chat del sistema.
 *
 * Cada mensaje informativo del sistema pertenece a una categoría (`CATEGORIAS_CHAT`). El Master
 * elige en «Configurar ajustes → Cartas y Dados → Tarjetas de chat» si cada categoría se publica
 * para todos, se envía solo al Master (susurro) o no se envía. El ajuste oculto `visibilidadChat`
 * guarda `{categoria: modo}`.
 *
 * - Los mensajes con botones (`<button`) nunca se descartan: con «No enviar» pasan a «Solo Master»,
 *   para no perder la interacción (aplicar daño, robar carta...).
 * - Los mensajes que ya son privados (susurros con botones para dueños, mensajes solo Master) no
 *   usan este módulo: su visibilidad la fija la regla de privacidad correspondiente.
 * - «Solo Master» susurra a los Masters; quien genera el mensaje también lo ve (Foundry siempre
 *   muestra un susurro a su autor).
 */

import { leerAjuste } from "./settings.mjs";

const SYSTEM_ID = "cartas-y-dados";

/** Modos de visibilidad de una categoría. */
export const MODOS_CHAT = {
  publico: "Público (todos)",
  master: "Solo Master (susurro)",
  ninguno: "No enviar"
};

/**
 * Categorías de tarjetas de chat. `soloVisibilidad`: no admite «No enviar» (las tiradas siempre
 * se publican, aunque sea en privado).
 * @type {Object<string, {nombre: string, icono: string, texto: string, soloVisibilidad?: boolean}>}
 */
export const CATEGORIAS_CHAT = {
  tiradas: {
    nombre: "Tiradas de personajes", icono: "fa-dice-d20", soloVisibilidad: true,
    texto: "Cartas usadas, habilidades y tiradas de los personajes jugadores."
  },
  tiradasPnj: {
    nombre: "Tiradas de PNJ", icono: "fa-skull", soloVisibilidad: true,
    texto: "Cartas, habilidades y tiradas directas de los PNJ e invocaciones."
  },
  robos: {
    nombre: "Robo de cartas y acciones fuera de combate", icono: "fa-clone",
    texto: "Robar hasta la Mano Máx., robos extra, mini turnos fuera de combate."
  },
  cartas: {
    nombre: "Descartes, quemas y Trinkets", icono: "fa-box-archive",
    texto: "Descartar o quemar cartas sin tirar, jugar y retirar Trinkets."
  },
  agotamiento: {
    nombre: "Agotamiento y mazo agotado", icono: "fa-hourglass-half",
    texto: "Cambios de Agotamiento, barajado del Descarte y Trinkets quemados por Agotamiento."
  },
  escena: {
    nombre: "Fin de combate y descanso", icono: "fa-campground",
    texto: "Fin de escena o combate y descansos."
  },
  estados: {
    nombre: "Estados y efectos de clase", icono: "fa-wand-magic-sparkles",
    texto: "Avisos de abalorios, habilidades y estados (Mal de ojo, Pesadillas, ilusiones, invocaciones...)."
  },
  nivel: {
    nombre: "Subidas de nivel", icono: "fa-angles-up",
    texto: "Anuncio de la subida de nivel y lo elegido."
  },
  peligro: {
    nombre: "Nivel de peligro", icono: "fa-skull",
    texto: "Anuncio de cada cambio del Nivel de peligro."
  }
};

/**
 * Registra el ajuste oculto `visibilidadChat` y el submenú que lo edita. Llamar en `init`
 * (síncrono). `ConfigTarjetasChatApp` se pasa como parámetro para evitar importaciones circulares.
 * @param {typeof foundry.applications.api.ApplicationV2} ConfigTarjetasChatApp
 */
export function registrarAjustesChat(ConfigTarjetasChatApp) {
  game.settings.register(SYSTEM_ID, "visibilidadChat", {
    name: "Visibilidad de las tarjetas de chat",
    scope: "world",
    config: false,
    type: Object,
    default: {}
  });
  game.settings.registerMenu(SYSTEM_ID, "menuTarjetasChat", {
    name: "Tarjetas de chat",
    label: "Configurar tarjetas de chat",
    hint: "Elige qué tarjetas del sistema se publican para todos, cuáles se envían solo al Master y cuáles no se envían.",
    icon: "fa-solid fa-comments",
    type: ConfigTarjetasChatApp,
    restricted: true
  });
}

/**
 * Modo de visibilidad de una categoría (por defecto «publico»).
 * @param {string} categoria
 * @returns {"publico"|"master"|"ninguno"}
 */
export function modoCategoriaChat(categoria) {
  const config = leerAjuste("visibilidadChat", {}) ?? {};
  const modo = config[categoria];
  if (!MODOS_CHAT[modo]) return "publico";
  if (modo === "ninguno" && CATEGORIAS_CHAT[categoria]?.soloVisibilidad) return "master";
  return modo;
}

/**
 * Ids de los usuarios Master.
 * @returns {string[]}
 */
function idsMasters() {
  return game.users.filter(u => u.isGM).map(u => u.id);
}

/**
 * Aplica la visibilidad de su categoría a los datos de un mensaje (los modifica y los devuelve).
 * @param {string} categoria - Clave de `CATEGORIAS_CHAT`.
 * @param {object} datos - Datos de `ChatMessage.create`.
 * @returns {object|null} null si la categoría está en «No enviar» (y el mensaje no tiene botones).
 */
export function aplicarVisibilidadChat(categoria, datos) {
  let modo = modoCategoriaChat(categoria);
  const conBotones = /<button/i.test(`${datos.content ?? ""}${datos.flavor ?? ""}`);
  if (modo === "ninguno" && conBotones) modo = "master";
  if (modo === "ninguno") return null;
  datos.flags = foundry.utils.mergeObject(datos.flags ?? {}, { [SYSTEM_ID]: { categoria } }, { inplace: false });
  if (modo === "master") {
    const previos = Array.isArray(datos.whisper) ? datos.whisper : [];
    datos.whisper = [...new Set([...previos, ...idsMasters(), game.user.id])];
  }
  return datos;
}

/**
 * Crea un mensaje de chat respetando la visibilidad configurada para su categoría.
 * @param {string} categoria - Clave de `CATEGORIAS_CHAT`.
 * @param {object} datos - Datos de `ChatMessage.create`.
 * @param {object} [opciones] - Opciones de `ChatMessage.create`.
 * @returns {Promise<ChatMessage|null>} null si no se envía.
 */
export async function crearMensajeChat(categoria, datos, opciones = {}) {
  const finales = aplicarVisibilidadChat(categoria, { ...datos });
  if (!finales) return null;
  return ChatMessage.create(finales, opciones);
}

/**
 * Categoría de tirada según quien habla: PNJ (e invocaciones) → `tiradasPnj`; resto → `tiradas`.
 * @param {object} [speaker]
 * @returns {"tiradas"|"tiradasPnj"}
 */
export function categoriaTirada(speaker) {
  const actor = speaker ? ChatMessage.getSpeakerActor(speaker) : null;
  return actor?.type === "pnj" ? "tiradasPnj" : "tiradas";
}
