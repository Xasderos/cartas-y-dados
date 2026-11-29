/**
 * @file turno.mjs
 * @description (v0.23.0) Seguimiento del movimiento en combate.
 *
 * Cuando el usuario actual mueve un Token cuyo Actor está en un combate iniciado, se suman los
 * metros recorridos a `flags.cartas-y-dados.turnoCombate.movimiento` del Actor
 * (`SistemaActor#registrarMovimientoTurno`). El movimiento no se bloquea: con el ajuste
 * `avisoMovimiento` se avisa a quien mueve si supera el Movimiento del turno (× 2 si ha corrido).
 *
 * (v0.23.1) Usa el hook `moveToken` de la API de movimiento de v13+/v14: se llama por cada tramo
 * recorrido (también con waypoints pendientes o movimiento por teclado), con la distancia ya
 * medida por Foundry en `movement.passed.distance`. Así el contador de la ficha se actualiza en
 * cuanto el Token se mueve. Las sumas de un mismo Actor se encadenan en una cola para que dos
 * tramos seguidos no lean el mismo valor anterior y se pierda uno.
 */

import { leerAjuste } from "./settings.mjs";

/** Cola de registros pendientes por `uuid` de Actor (los tramos se suman en orden). */
const colasMovimiento = new Map();

/**
 * El tramo de movimiento no cuenta como desplazamiento propio: teletransporte o «displace»
 * (el Master recoloca el Token).
 * @param {object} movement - `TokenMovementOperation` del hook `moveToken`.
 * @returns {boolean}
 */
function esMovimientoSinCoste(movement) {
  const accion = movement?.passed?.waypoints?.at(-1)?.action;
  if (!accion) return false;
  if (accion === "displace") return true;
  return Boolean(CONFIG.Token?.movement?.actions?.[accion]?.teleport);
}

/**
 * Suma los metros al turno del Actor (en cola), avisa si se supera el Movimiento y refresca la ficha.
 * @param {Actor} actor
 * @param {number} metros
 * @returns {Promise<void>}
 */
function encolarMovimiento(actor, metros) {
  const clave = actor.uuid;
  const anterior = colasMovimiento.get(clave) ?? Promise.resolve();
  const siguiente = anterior.then(async () => {
    const resultado = await actor.registrarMovimientoTurno(metros);
    if (!resultado) return;
    if (resultado.movimiento > resultado.maximo && leerAjuste("avisoMovimiento", true)) {
      ui.notifications.warn(`${actor.name} ha movido ${resultado.movimiento} m este turno: supera su Movimiento (${resultado.maximo} m).`);
    }
    if (actor.sheet?.rendered) actor.sheet.render();
  }).catch(err => console.error("Cartas y Dados | Error al registrar el movimiento del turno:", err));
  colasMovimiento.set(clave, siguiente);
  siguiente.finally(() => {
    if (colasMovimiento.get(clave) === siguiente) colasMovimiento.delete(clave);
  });
  return siguiente;
}

/**
 * Registra los hooks de seguimiento del movimiento. Llamar en `init`.
 */
export function registrarSeguimientoMovimiento() {
  Hooks.on("moveToken", (token, movement, operation, user) => {
    // Solo el cliente que ha movido el Token registra el movimiento (el hook se llama en todos).
    const autor = user?.id ?? user;
    if (autor !== game.user.id) return;
    if (esMovimientoSinCoste(movement)) return;
    const actor = token.actor;
    if (!actor?.registrarMovimientoTurno || !actor.estaEnCombate?.()) return;
    const metros = Number(movement?.passed?.distance) || 0;
    if (metros <= 0) return;
    encolarMovimiento(actor, metros);
  });
}
