/**
 * @file turno.mjs
 * @description (v0.23.0) Seguimiento del movimiento en combate.
 *
 * Cuando el usuario actual mueve un Token cuyo Actor está en un combate iniciado, se miden los
 * metros recorridos (unidades de la cuadrícula de la escena; por la ruta de waypoints si Foundry la
 * da, si no en línea recta) y se suman a `flags.cartas-y-dados.turnoCombate.movimiento` del Actor
 * (`SistemaActor#registrarMovimientoTurno`). El movimiento no se bloquea: con el ajuste
 * `avisoMovimiento` se avisa a quien mueve si supera el Movimiento del turno (× 2 si ha corrido).
 */

import { leerAjuste } from "./settings.mjs";

/**
 * Distancia entre dos puntos (esquina superior izquierda del Token) pasando por los waypoints.
 * @param {{x: number, y: number}[]} puntos
 * @returns {number} Distancia en unidades de la escena (0 si no hay cuadrícula/lienzo).
 */
function medirRuta(puntos) {
  if (!canvas?.grid || puntos.length < 2) return 0;
  try {
    const medida = canvas.grid.measurePath(puntos.map(p => ({ x: p.x, y: p.y })));
    return Number(medida?.distance) || 0;
  } catch (err) {
    console.warn("Cartas y Dados | No se pudo medir el movimiento del Token:", err);
    return 0;
  }
}

/**
 * Registra los hooks de seguimiento del movimiento. Llamar en `init`.
 */
export function registrarSeguimientoMovimiento() {
  // Guarda la posición de partida antes de que cambie.
  Hooks.on("preUpdateToken", (token, cambios, opciones) => {
    if (!("x" in cambios) && !("y" in cambios)) return;
    opciones.cydOrigen ??= {};
    opciones.cydOrigen[token.id] = { x: token.x, y: token.y };
  });

  Hooks.on("updateToken", async (token, cambios, opciones, userId) => {
    if (userId !== game.user.id) return;
    if (!("x" in cambios) && !("y" in cambios)) return;
    const origen = opciones.cydOrigen?.[token.id];
    const actor = token.actor;
    if (!origen || !actor?.registrarMovimientoTurno || !actor.estaEnCombate?.()) return;
    // Teletransportes o movimientos del Master con la opción de Foundry «teleport» no cuentan.
    if (opciones.teleport) return;
    const waypoints = opciones.movement?.[token.id]?.waypoints ?? [];
    const puntos = [origen, ...waypoints.filter(w => Number.isFinite(w?.x) && Number.isFinite(w?.y)), { x: token.x, y: token.y }];
    const metros = medirRuta(puntos);
    const resultado = await actor.registrarMovimientoTurno(metros);
    if (!resultado) return;
    if (resultado.movimiento > resultado.maximo && leerAjuste("avisoMovimiento", true)) {
      ui.notifications.warn(`${actor.name} ha movido ${resultado.movimiento} m este turno: supera su Movimiento (${resultado.maximo} m).`);
    }
    if (actor.sheet?.rendered) actor.sheet.render();
  });
}
