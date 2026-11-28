/**
 * @file reacciones.mjs
 * @description (v0.23.0) Reacciones integradas en las tarjetas de ataque.
 *
 * Un ataque que IMPACTA a un objetivo (Token T) guarda en su mensaje público
 * `flags.cartas-y-dados.ataque = {objetivoUuid, objetivoNombre, atacanteUuid, atacanteNombre}` (sin
 * Defensa ni daño) y en el mensaje del Master `flags.cartas-y-dados.ataque = {..., total, defensa,
 * dano, mensajeId}`. Al renderizar el mensaje público se añade la zona `.cyd-reacciones-ataque`:
 * - **Defensa** (dueño del objetivo): elige una carta FISC de la mano (CONS como FISC con el abalorio
 *   Espada) y abre el diálogo de acción con «Defensa» como reacción. Sin cartas adecuadas avisa en la
 *   tarjeta («Sin cartas de Físico») y, si pulsa igualmente, lo anuncia en el chat. Un PNJ sin Mazo de
 *   Jefe tira su Físico con su dado.
 * - **Defender a un aliado** (abalorio Escudo, otro personaje) e **Influencia ilusoria** (abalorio).
 * - **Sacrificar reflejo** (Caleidoscopio del objetivo): +3 Defensa.
 * Cada reacción publica su tirada con `flags.cartas-y-dados.reaccionA = {mensajeId, tipo, reduccion,
 * actorUuid, actorNombre}`; su resultado se RESTA al daño (un resultado negativo de Defensa lo suma,
 * como en las tiradas enfrentadas; Influencia ilusoria nunca baja de 0). El mensaje del Master
 * recalcula el daño final con todas las reacciones enlazadas y su botón aplica ese daño.
 */

import { abreviadoPalo } from "./config.mjs";
import { abrirDialogoAccion } from "./applications/dialogo-accion.mjs";
import { categoriaTirada, crearMensajeChat } from "./chat.mjs";

const SYSTEM_ID = "cartas-y-dados";

/**
 * Tipos de reacción a un ataque.
 * - `accion`: clave de `SISTEMA_CONFIG.ACCIONES`; `palos`: palos de carta válidos.
 * - `aliado`: la usa otro personaje (no el objetivo); `abalorio`: requiere ese abalorio En Juego.
 * - `soloPositivo`: un resultado negativo no aporta (Influencia ilusoria).
 */
export const TIPOS_REACCION = {
  defensa: { nombre: "Defenderse", icono: "fa-shield-halved", accion: "defensa", palos: ["espadas"] },
  defenderAliado: { nombre: "Defender (Escudo)", icono: "fa-shield-heart", accion: "defenderAliado", palos: ["bastos"], aliado: true, abalorio: "escudo" },
  influencia: { nombre: "Influencia ilusoria", icono: "fa-brain", accion: "influenciaIlusoria", palos: ["bastos"], aliado: true, abalorio: "influenciaIlusoria", soloPositivo: true },
  reflejo: { nombre: "Sacrificar reflejo (+3 Def.)", icono: "fa-clone" }
};

/**
 * Reducción de daño de una tirada de reacción.
 * @param {string} tipo
 * @param {{total: number}} tirada
 * @returns {number}
 */
function reduccionDe(tipo, tirada) {
  const total = Number(tirada?.total) || 0;
  return TIPOS_REACCION[tipo]?.soloPositivo ? Math.max(0, total) : total;
}

/**
 * Datos de `flags.cartas-y-dados.reaccionA` para la tirada de una reacción.
 * @param {Actor} actor
 * @param {{total: number}} tirada
 * @param {{mensajeId: string, tipo: string}} reaccionA
 * @returns {object}
 */
export function datosReaccionAtaque(actor, tirada, reaccionA) {
  return {
    mensajeId: reaccionA.mensajeId, tipo: reaccionA.tipo, reduccion: reduccionDe(reaccionA.tipo, tirada),
    actorUuid: actor.uuid, actorNombre: actor.name
  };
}

/**
 * Bloque público de la tirada de una reacción a un ataque.
 * @param {Actor} actor
 * @param {{total: number}} tirada
 * @param {{mensajeId: string, tipo: string}} reaccionA
 * @returns {{publico: string, master: string}}
 */
export function htmlResolucionReaccionAtaque(actor, tirada, reaccionA) {
  const escapar = foundry.utils.escapeHTML;
  const ataque = game.messages.get(reaccionA.mensajeId)?.getFlag(SYSTEM_ID, "ataque") ?? {};
  const reduccion = reduccionDe(reaccionA.tipo, tirada);
  const texto = reduccion > 0
    ? `<span class="cyd-resultado-exito">−${reduccion}</span> al daño`
    : reduccion < 0
      ? `<span class="cyd-resultado-fallo">+${Math.abs(reduccion)}</span> al daño (resultado negativo)`
      : '<span class="cyd-resultado-fallo">no reduce el daño</span>';
  return {
    publico: `
      <div class="cyd-resolucion-caja ${reduccion > 0 ? "cyd-exito" : "cyd-fallo"}">
        <p><i class="fa-solid ${TIPOS_REACCION[reaccionA.tipo]?.icono ?? "fa-bolt"}"></i> <strong>Reacción al ataque de ${escapar(ataque.atacanteNombre ?? "?")} contra ${escapar(ataque.objetivoNombre ?? "?")}:</strong> ${texto}</p>
        <p><small>El Master aplica el daño final desde su tarjeta del ataque.</small></p>
      </div>`,
    master: ""
  };
}

/**
 * Reacciones enlazadas a un ataque (mensajes con `reaccionA.mensajeId`).
 * @param {string} mensajeId - Id del mensaje público del ataque.
 * @returns {object[]} Datos `reaccionA` de cada una.
 */
export function reaccionesDeAtaque(mensajeId) {
  if (!mensajeId) return [];
  return game.messages.contents
    .map(m => m.getFlag(SYSTEM_ID, "reaccionA"))
    .filter(r => r?.mensajeId === mensajeId);
}

/**
 * El usuario actual controla al Actor para reaccionar: un jugador si es dueño; el Master solo si
 * ningún jugador conectado es dueño (para no duplicar botones).
 * @param {Actor} actor
 * @returns {boolean}
 */
function controlaActor(actor) {
  if (!actor?.isOwner) return false;
  if (!game.user.isGM) return true;
  return !game.users.some(u => u.active && !u.isGM && actor.testUserPermission(u, "OWNER"));
}

/**
 * Cartas de la mano con las que el Actor puede realizar una reacción.
 * @param {Actor} actor
 * @param {string} tipo
 * @returns {{carta: Card, comoFisico: boolean}[]}
 */
export function cartasParaReaccion(actor, tipo) {
  const cfg = TIPOS_REACCION[tipo];
  const mano = actor.system?.pilasDocumentos?.mano;
  if (!cfg?.palos || !mano) return [];
  const espada = tipo === "defensa" && actor.abaloriosActivos?.().has("espada");
  return mano.cards.contents
    .filter(c => c.type === "accion" && (cfg.palos.includes(c.system.palo) || (espada && c.system.palo === "bastos")))
    .map(c => ({ carta: c, comoFisico: espada && c.system.palo === "bastos" }));
}

/**
 * Realiza una reacción a un ataque (botón de la tarjeta).
 * @param {Actor} actor - Quien reacciona.
 * @param {string} tipo - Clave de `TIPOS_REACCION`.
 * @param {ChatMessage} mensaje - Mensaje público del ataque.
 * @returns {Promise<boolean>}
 */
export async function reaccionarAtaque(actor, tipo, mensaje) {
  const ataque = mensaje.getFlag(SYSTEM_ID, "ataque");
  const cfg = TIPOS_REACCION[tipo];
  if (!ataque || !cfg) return false;
  const reaccionA = { mensajeId: mensaje.id, tipo };
  if (tipo === "reflejo") return actor.sacrificarReflejo({ reaccionA });

  const pilas = actor.system.pilasDocumentos ?? {};
  // PNJ sin Mazo de Jefe: se defiende con su Físico y su dado, sin carta.
  if (!pilas.mano && tipo === "defensa" && actor.type === "pnj") {
    const tirada = await actor.realizarAccionRapida({
      titulo: `Defensa contra ${ataque.atacanteNombre}`, caracteristica: "fisico",
      tipoDado: actor.system.dadosCaracteristicas?.fisico || "d6", esAtaque: false, reaccionA
    });
    return Boolean(tirada);
  }

  const cartas = cartasParaReaccion(actor, tipo);
  if (!cartas.length) {
    const palos = cfg.palos.map(p => abreviadoPalo(p)).join(" / ");
    ui.notifications.warn(`${actor.name} no tiene cartas de ${palos} en la mano para «${cfg.nombre}».`);
    const speaker = ChatMessage.getSpeaker({ actor });
    await crearMensajeChat(categoriaTirada(speaker), {
      speaker,
      flags: { [SYSTEM_ID]: { reaccionA: { ...reaccionA, reduccion: 0, sinCartas: true, actorUuid: actor.uuid, actorNombre: actor.name } } },
      content: `<div class="cyd-chat-aviso"><i class="fa-solid fa-ban"></i><p><strong>${foundry.utils.escapeHTML(actor.name)}</strong> no tiene cartas de <strong>${palos}</strong> en la mano: no puede reaccionar («${cfg.nombre}») al ataque de ${foundry.utils.escapeHTML(ataque.atacanteNombre ?? "?")}.</p></div>`
    });
    return false;
  }
  let elegida = cartas[0];
  if (cartas.length > 1) {
    const id = await actor._elegirCartaDeMano(cartas.map(c => c.carta), {
      titulo: cfg.nombre, icono: `fa-solid ${cfg.icono}`,
      texto: `<p>Elige la carta con la que reaccionas al ataque de <strong>${foundry.utils.escapeHTML(ataque.atacanteNombre ?? "?")}</strong> contra <strong>${foundry.utils.escapeHTML(ataque.objetivoNombre ?? "?")}</strong>. Su resultado se resta al daño.</p>`
    });
    elegida = cartas.find(c => c.carta.id === id);
    if (!elegida) return false;
  }
  return abrirDialogoAccion(actor, elegida.carta.id, {
    accionInicial: `${elegida.comoFisico ? "fisc:" : ""}${cfg.accion}`, reaccionA
  });
}

/**
 * Crea un botón de reacción.
 * @returns {HTMLButtonElement}
 */
function botonReaccion({ etiqueta, icono, tooltip, alPulsar }) {
  const boton = document.createElement("button");
  boton.type = "button";
  boton.className = "cyd-btn-reaccion";
  boton.innerHTML = `<i class="fa-solid ${icono}"></i> ${foundry.utils.escapeHTML(etiqueta)}`;
  if (tooltip) boton.dataset.tooltip = tooltip;
  boton.addEventListener("click", async ev => {
    ev.preventDefault();
    boton.disabled = true;
    try {
      await alPulsar();
    } finally {
      boton.disabled = false;
    }
  });
  return boton;
}

/**
 * Añade a la tarjeta pública de un ataque la zona de reacciones (lista y botones). Llamar en
 * `renderChatMessageHTML`.
 * @param {ChatMessage} message
 * @param {HTMLElement} html
 */
export function activarReaccionesAtaque(message, html) {
  const ataque = message.getFlag(SYSTEM_ID, "ataque");
  if (!ataque || message.getFlag(SYSTEM_ID, "soloMaster")) return;
  const escapar = foundry.utils.escapeHTML;
  const objetivo = fromUuidSync(ataque.objetivoUuid);
  const reacciones = reaccionesDeAtaque(message.id);

  const zona = document.createElement("div");
  zona.className = "cyd-reacciones-ataque";
  const lineas = reacciones.map(r => {
    const cfg = TIPOS_REACCION[r.tipo];
    const valor = r.sinCartas ? "sin cartas para reaccionar"
      : r.reduccion > 0 ? `−${r.reduccion} al daño` : r.reduccion < 0 ? `+${Math.abs(r.reduccion)} al daño` : "no reduce el daño";
    return `<li><i class="fa-solid ${cfg?.icono ?? "fa-bolt"}"></i> <strong>${escapar(r.actorNombre ?? "?")}</strong> · ${escapar(cfg?.nombre ?? r.tipo)}: ${valor}</li>`;
  });
  zona.innerHTML = `
    <p class="cyd-reacciones-titulo"><i class="fa-solid fa-bolt"></i> Reacciones de ${escapar(ataque.objetivoNombre ?? "el objetivo")}</p>
    ${lineas.length ? `<ul class="cyd-reacciones-lista">${lineas.join("")}</ul>` : '<p class="cyd-reacciones-vacio"><small>Sin reacciones todavía. Su resultado se resta al daño antes de que el Master lo aplique.</small></p>'}`;
  const botones = document.createElement("div");
  botones.className = "cyd-reacciones-botones";
  const yaReacciono = (actor, tipo) => reacciones.some(r => r.actorUuid === actor.uuid && r.tipo === tipo);

  // Objetivo: Defensa y reflejo del Caleidoscopio.
  if (objetivo && controlaActor(objetivo)) {
    objetivo.prepareData?.();
    const estado = objetivo.contextoAcciones?.() ?? {};
    const sinReaccion = estado.sinReacciones || (estado.enCombate && estado.reaccionUsada);
    if (!yaReacciono(objetivo, "defensa")) {
      const sinMazo = !objetivo.system.pilasDocumentos?.mano;
      const cartas = cartasParaReaccion(objetivo, "defensa");
      if (!sinMazo && !cartas.length) {
        const aviso = document.createElement("span");
        aviso.className = "cyd-chip-estado cyd-bloqueado";
        aviso.dataset.tooltip = "No tiene cartas de Físico (FISC) en la mano para defenderse. Pulsa el botón para anunciarlo.";
        aviso.innerHTML = '<i class="fa-solid fa-ban"></i> Sin cartas de Físico en la mano';
        botones.append(aviso);
      }
      botones.append(botonReaccion({
        etiqueta: `${sinMazo ? "Defenderse (dado FISC)" : cartas.length ? `Defenderse (${cartas.length} carta${cartas.length === 1 ? "" : "s"})` : "Avisar: sin defensa"}${sinReaccion ? " · excepción" : ""}`,
        icono: TIPOS_REACCION.defensa.icono,
        tooltip: sinReaccion ? "Ya no tiene reacción disponible: se pedirá confirmar la excepción" : "Reacción de Defensa: su resultado se resta al daño",
        alPulsar: () => reaccionarAtaque(objetivo, "defensa", message)
      }));
    }
    if ((objetivo.caleidoscopio?.()?.reflejos ?? 0) > 0) {
      botones.append(botonReaccion({
        etiqueta: TIPOS_REACCION.reflejo.nombre, icono: TIPOS_REACCION.reflejo.icono,
        tooltip: "Caleidoscopio: sacrifica un reflejo para +3 de Defensa en esta defensa (−3 al daño)",
        alPulsar: () => reaccionarAtaque(objetivo, "reflejo", message)
      }));
    }
  }

  // Aliados: Escudo (solo si el objetivo es un personaje) e Influencia ilusoria.
  for (const aliado of game.actors?.filter(a => a.type === "personaje") ?? []) {
    if (aliado.uuid === ataque.objetivoUuid || aliado.uuid === ataque.atacanteUuid || !controlaActor(aliado)) continue;
    const abalorios = aliado.abaloriosActivos?.() ?? new Set();
    for (const tipo of ["defenderAliado", "influencia"]) {
      const cfg = TIPOS_REACCION[tipo];
      if (!abalorios.has(cfg.abalorio) || yaReacciono(aliado, tipo)) continue;
      if (tipo === "defenderAliado" && objetivo?.type !== "personaje") continue;
      const n = cartasParaReaccion(aliado, tipo).length;
      botones.append(botonReaccion({
        etiqueta: `${aliado.name}: ${cfg.nombre}${n ? "" : " (sin cartas CONS)"}`, icono: cfg.icono,
        tooltip: tipo === "influencia" ? "Restas tu tirada de Consciencia al ataque" : "Reacción adicional con una carta CONS: tu resultado se resta al daño",
        alPulsar: () => reaccionarAtaque(aliado, tipo, message)
      }));
    }
  }
  if (botones.childElementCount) zona.append(botones);
  (html.querySelector(".message-content") ?? html).append(zona);
}

/**
 * En el mensaje del Master de un ataque, recalcula el daño con las reacciones enlazadas y deja el
 * botón de daño con el daño final (o como aplicado). Llamar en `renderChatMessageHTML` ANTES de
 * activar `.cyd-btn-aplicar-dano`.
 * @param {ChatMessage} message
 * @param {HTMLElement} html
 */
export function activarResumenDanoMaster(message, html) {
  const ataque = message.getFlag(SYSTEM_ID, "ataque");
  if (!ataque || !message.getFlag(SYSTEM_ID, "soloMaster") || !game.user.isGM) return;
  const boton = html.querySelector(".cyd-btn-aplicar-dano");
  const reacciones = reaccionesDeAtaque(ataque.mensajeId).filter(r => !r.sinCartas);
  const reduccion = reacciones.reduce((s, r) => s + (Number(r.reduccion) || 0), 0);
  const base = Math.max(0, (Number(ataque.total) || 0) - (Number(ataque.defensa) || 0));
  const final = Math.max(0, base - reduccion);
  const escapar = foundry.utils.escapeHTML;
  if (reacciones.length) {
    const bloque = document.createElement("div");
    bloque.className = "cyd-resolucion-caja cyd-resumen-reacciones";
    bloque.innerHTML = `
      <p><i class="fa-solid fa-bolt"></i> <strong>Reacciones:</strong> ${reacciones.map(r =>
        `${escapar(r.actorNombre ?? "?")} (${escapar(TIPOS_REACCION[r.tipo]?.nombre ?? r.tipo)} ${r.reduccion >= 0 ? "−" : "+"}${Math.abs(r.reduccion)})`).join(" · ")}</p>
      <p><strong>Daño final ${final}</strong> <small>(${ataque.total} Ataque − ${ataque.defensa} Defensa ${reduccion >= 0 ? "−" : "+"} ${Math.abs(reduccion)} reacciones)</small></p>`;
    (boton ?? html.querySelector(".cyd-resolucion-caja") ?? html).before(bloque);
  }
  if (!boton) return;
  boton.dataset.dano = String(final);
  const aplicado = message.getFlag(SYSTEM_ID, "danoAplicado");
  if (aplicado !== undefined && aplicado !== null) {
    boton.disabled = true;
    boton.innerHTML = `<i class="fa-solid fa-check"></i> ${aplicado} de Daño Aplicado`;
  } else if (reacciones.length) {
    boton.innerHTML = `<i class="fa-solid fa-droplet"></i> Aplicar ${final} de Daño a ${escapar(ataque.objetivoNombre ?? "el objetivo")} (tras reacciones)`;
  }
}

/**
 * Vuelve a dibujar el ataque (público y del Master) cuando se crea o borra una reacción enlazada.
 * Llamar en `init` o `ready`.
 */
export function registrarHooksReacciones() {
  const refrescar = mensaje => {
    const r = mensaje.getFlag(SYSTEM_ID, "reaccionA");
    if (!r?.mensajeId || typeof ui.chat?.updateMessage !== "function") return;
    for (const m of game.messages.contents) {
      if (m.id === r.mensajeId || m.getFlag(SYSTEM_ID, "ataque")?.mensajeId === r.mensajeId) ui.chat.updateMessage(m);
    }
  };
  Hooks.on("createChatMessage", refrescar);
  Hooks.on("deleteChatMessage", refrescar);
}

