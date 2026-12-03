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
 * - **Defensa mágica** (v0.25.0, dueño del objetivo): igual que Defensa, con una carta CONS (un PNJ sin
 *   Mazo de Jefe tira su Consciencia). El objetivo solo puede defenderse una vez por ataque (Defensa o
 *   Defensa mágica).
 * - **Sacrificar reflejo** (Caleidoscopio del objetivo): +3 Defensa.
 * (v0.25.0) Una Defensa o Defensa mágica hecha como reacción desde la ficha o el panel (sin pulsar el
 * botón de la tarjeta) se enlaza sola con el último ataque contra ese Actor (`ataquePendienteContra`).
 * Si el Master ya había aplicado el daño, su tarjeta ofrece corregirlo (devolver o aplicar la diferencia).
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
  defensa: { nombre: "Defenderse", icono: "fa-shield-halved", accion: "defensa", palos: ["espadas"], caracteristica: "fisico", defensa: true },
  // (v0.25.0) Defensa mágica: defensa del objetivo con una carta CONS.
  defensaMagica: { nombre: "Defensa mágica", icono: "fa-hand-sparkles", accion: "defensaMagica", palos: ["bastos"], caracteristica: "consciencia", defensa: true },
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
 * (v0.25.0) Tipo de reacción de defensa que corresponde a una acción (`defensa`, `defensaMagica`).
 * @param {string|null} accion - Clave de `SISTEMA_CONFIG.ACCIONES`.
 * @returns {string|null}
 */
export function tipoReaccionDefensa(accion) {
  return Object.entries(TIPOS_REACCION).find(([, cfg]) => cfg.defensa && cfg.accion === accion)?.[0] ?? null;
}

/**
 * (v0.25.0) Último ataque que impactó al Actor y al que aún no se ha defendido, para enlazar una
 * Defensa hecha desde la ficha o el panel (sin el botón de la tarjeta). Solo mira los últimos 30
 * mensajes y se detiene en el ataque más reciente contra el Actor (no enlaza ataques antiguos).
 * @param {Actor} actor
 * @param {string} tipo - Clave de `TIPOS_REACCION` (`defensa` o `defensaMagica`).
 * @returns {{mensajeId: string, tipo: string}|null}
 */
export function ataquePendienteContra(actor, tipo) {
  if (!actor || !TIPOS_REACCION[tipo]?.defensa) return null;
  const recientes = game.messages.contents.slice(-30).reverse();
  for (const mensaje of recientes) {
    const ataque = mensaje.getFlag(SYSTEM_ID, "ataque");
    if (!ataque || mensaje.getFlag(SYSTEM_ID, "soloMaster") || ataque.objetivoUuid !== actor.uuid) continue;
    const defendido = reaccionesDeAtaque(mensaje.id)
      .some(r => r.actorUuid === actor.uuid && TIPOS_REACCION[r.tipo]?.defensa && !r.sinCartas);
    return defendido ? null : { mensajeId: mensaje.id, tipo };
  }
  return null;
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
  // PNJ sin Mazo de Jefe: se defiende con su Físico (o su Consciencia, Defensa mágica) y su dado, sin carta.
  if (!pilas.mano && cfg.defensa && actor.type === "pnj") {
    const tirada = await actor.realizarAccionRapida({
      titulo: `${tipo === "defensa" ? "Defensa" : cfg.nombre} contra ${ataque.atacanteNombre}`, caracteristica: cfg.caracteristica,
      tipoDado: actor.system.dadosCaracteristicas?.[cfg.caracteristica] || "d6", esAtaque: false, reaccionA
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
    // (v0.25.0) Una sola defensa por ataque: Defensa (FISC) o Defensa mágica (CONS).
    const yaSeDefendio = yaReacciono(objetivo, "defensa") || yaReacciono(objetivo, "defensaMagica");
    if (!yaSeDefendio) {
      const sinMazo = !objetivo.system.pilasDocumentos?.mano;
      const cartas = cartasParaReaccion(objetivo, "defensa");
      const cartasMagicas = cartasParaReaccion(objetivo, "defensaMagica");
      const sufijo = sinReaccion ? " · excepción" : "";
      const tooltipBase = sinReaccion ? "Ya no tiene reacción disponible: se pedirá confirmar la excepción" : null;
      const plural = n => `${n} carta${n === 1 ? "" : "s"}`;
      if (!sinMazo && !cartas.length && !cartasMagicas.length) {
        const aviso = document.createElement("span");
        aviso.className = "cyd-chip-estado cyd-bloqueado";
        aviso.dataset.tooltip = "No tiene cartas de Físico (FISC) ni de Consciencia (CONS) en la mano para defenderse. Pulsa el botón para anunciarlo.";
        aviso.innerHTML = '<i class="fa-solid fa-ban"></i> Sin cartas para defenderse';
        botones.append(aviso);
      }
      if (sinMazo || cartas.length || !cartasMagicas.length) {
        botones.append(botonReaccion({
          etiqueta: `${sinMazo ? "Defenderse (dado FISC)" : cartas.length ? `Defenderse (${plural(cartas.length)})` : "Avisar: sin defensa"}${sufijo}`,
          icono: TIPOS_REACCION.defensa.icono,
          tooltip: tooltipBase ?? "Reacción de Defensa con una carta FISC: su resultado se resta al daño",
          alPulsar: () => reaccionarAtaque(objetivo, "defensa", message)
        }));
      }
      if (sinMazo || cartasMagicas.length) {
        botones.append(botonReaccion({
          etiqueta: `${sinMazo ? "Defensa mágica (dado CONS)" : `Defensa mágica (${plural(cartasMagicas.length)})`}${sufijo}`,
          icono: TIPOS_REACCION.defensaMagica.icono,
          tooltip: tooltipBase ?? "Reacción de Defensa mágica con una carta CONS: su resultado se resta al daño",
          alPulsar: () => reaccionarAtaque(objetivo, "defensaMagica", message)
        }));
      }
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
    // (v0.25.0) Reacción posterior al daño: el Master puede corregir la diferencia.
    const danoBase = Number(message.getFlag(SYSTEM_ID, "danoBase") ?? aplicado) || 0;
    const diferencia = danoBase - final;
    if (diferencia !== 0) boton.after(botonCorreccionDano(message, ataque, diferencia));
  } else if (reacciones.length) {
    boton.innerHTML = `<i class="fa-solid fa-droplet"></i> Aplicar ${final} de Daño a ${escapar(ataque.objetivoNombre ?? "el objetivo")} (tras reacciones)`;
  }
}

/**
 * (v0.25.0) Botón del Master para corregir un daño ya aplicado cuando una reacción llega después:
 * con `diferencia` > 0 devuelve esa Salud al objetivo (sin pasar de su máximo); con < 0 le aplica el
 * daño que falta (`aplicarDano`, con sus abalorios). Las mitigaciones del primer daño (Mártir,
 * Barrera...) no se recalculan. Tras corregir, `danoBase` pasa a ser el daño final.
 * @param {ChatMessage} message - Mensaje del Master del ataque.
 * @param {object} ataque - `flags.cartas-y-dados.ataque` del mensaje del Master.
 * @param {number} diferencia - Daño aplicado de más (positivo) o de menos (negativo).
 * @returns {HTMLButtonElement}
 */
function botonCorreccionDano(message, ataque, diferencia) {
  const escapar = foundry.utils.escapeHTML;
  const nombre = escapar(ataque.objetivoNombre ?? "el objetivo");
  const boton = document.createElement("button");
  boton.type = "button";
  boton.className = "cyd-btn-corregir-dano";
  boton.dataset.tooltip = "Una reacción llegó después de aplicar el daño. Las mitigaciones del primer daño (Mártir, Barrera...) no se recalculan.";
  boton.innerHTML = diferencia > 0
    ? `<i class="fa-solid fa-heart-circle-plus"></i> Corregir: devolver ${diferencia} de Salud a ${nombre}`
    : `<i class="fa-solid fa-droplet"></i> Corregir: aplicar ${-diferencia} de Daño más a ${nombre}`;
  boton.addEventListener("click", async ev => {
    ev.preventDefault();
    const actor = await fromUuid(ataque.objetivoUuid);
    if (!actor) {
      ui.notifications.warn("No se encontró la criatura objetivo.");
      return;
    }
    boton.disabled = true;
    const aplicadoAntes = Number(message.getFlag(SYSTEM_ID, "danoAplicado")) || 0;
    const danoBase = Number(message.getFlag(SYSTEM_ID, "danoBase") ?? aplicadoAntes) || 0;
    let aplicado = aplicadoAntes;
    if (diferencia > 0) {
      const antes = Number(actor.system.salud?.value) || 0;
      const maximo = Number(actor.system.salud?.maxTotal) || antes;
      const despues = Math.min(maximo, antes + diferencia);
      await actor.update({ "system.salud.value": despues });
      aplicado = Math.max(0, aplicadoAntes - (despues - antes));
      await crearMensajeChat("estados", {
        speaker: ChatMessage.getSpeaker({ actor }),
        whisper: game.users.filter(u => u.isGM).map(u => u.id),
        content: `<div class="cyd-chat-aviso"><i class="fa-solid fa-heart-circle-plus"></i><p><strong>${escapar(actor.name)}</strong> recupera ${despues - antes} de Salud: una reacción redujo el daño del ataque de ${escapar(ataque.atacanteNombre ?? "?")} (Salud: ${despues}).</p></div>`
      });
    } else {
      const resultado = await actor.aplicarDano?.(-diferencia, { atacanteUuid: ataque.atacanteUuid ?? null });
      if (!resultado) {
        boton.disabled = false;
        return;
      }
      aplicado = aplicadoAntes + resultado.aplicado;
    }
    await message.update({
      "flags.cartas-y-dados.danoAplicado": aplicado,
      "flags.cartas-y-dados.danoBase": danoBase - diferencia
    });
  });
  return boton;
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

