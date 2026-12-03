/**
 * @file combat.mjs
 * @description Clase extendida de Combat para Foundry VTT v14.
 */

export class SistemaCombat extends Combat {

  /** @override */
  async startCombat() {
    await super.startCombat();
    // (v0.14.0) Todos empiezan el combate con su reacción disponible.
    // (v0.25.0) Y con las pilas reiniciadas como en «Fin de Escena» y la mano robada hasta su Mano Máx.
    await this.#prepararCombatientes();
    await this.#robarCartasCombatienteActivo();
    return this;
  }

  /**
   * (v0.25.0) Inicio del combate: cada Actor combatiente (una vez, aunque tenga varios Tokens) que
   * controla este cliente reinicia sus pilas como en «Fin de Escena» (Mano, Descarte y En Juego
   * vuelven a sus mazos y se barajan; las Quemadas se quedan), recupera la reacción y roba hasta su
   * Mano Máx. Los PNJ sin Mazo de Jefe solo recuperan la reacción. Una invocación cuyo Invocador
   * también combate no se procesa aparte (lo hace su Invocador).
   * @returns {Promise<void>}
   */
  async #prepararCombatientes() {
    const actores = new Map();
    for (const combatiente of this.combatants) {
      const actor = combatiente.actor;
      if (actor?.isOwner && !actores.has(actor.uuid)) actores.set(actor.uuid, actor);
    }
    const ids = new Set([...actores.values()].map(a => a.id));
    for (const actor of actores.values()) {
      await actor.restablecerReaccion?.();
      const invocador = actor.esInvocacion?.() ? actor.invocadorDeInvocacion?.() : null;
      if (invocador && ids.has(invocador.id)) continue;
      const pilas = actor.system.pilasDocumentos;
      if (!(pilas?.mazo && pilas?.mano && pilas?.descarte)) continue;
      try {
        await actor.finalizarAccionOCombate();
        await actor.robarHastaLimiteMano();
      } catch (err) {
        console.error(`Cartas y Dados | Error al preparar a "${actor.name}" para el combate:`, err);
      }
    }
  }

  /** @override */
  async nextTurn() {
    await this.#finTurnoCombatiente();
    await super.nextTurn();
    await this.#robarCartasCombatienteActivo();
    return this;
  }

  /** @override */
  async nextRound() {
    await this.#finTurnoCombatiente();
    await super.nextRound();
    await this.#robarCartasCombatienteActivo();
    return this;
  }

  /**
   * En Foundry VTT v14, al pulsar "Terminar Combate" y confirmar el diálogo,
   * el documento Combat se elimina disparando `_onDelete`.
   * Ejecutamos el barajado de fin de combate únicamente en el cliente que cerró el encuentro.
   * @override
   */
  _onDelete(options, userId) {
    super._onDelete(options, userId);

    if (game.user.id !== userId) return;

    for (const combatiente of this.combatants) {
      const actor = combatiente.actor;
      if (actor && actor.system.pilasDocumentos?.mazo) {
        actor.finalizarAccionOCombate();
      }
    }
  }

  /**
   * Fin del turno del combatiente activo (v0.17.0): su «Mal de ojo» (Potens Mystica), (v0.18.0) su
   * «Corazón del dragón» (Custodio) y (v0.19.0) su «Caleidoscopio» pierden un turno, y sus
   * «Pesadillas» desaparecen salvo que las haya mantenido con un hueco de ilusión (Ilusionista).
   * (v0.20.0) Su «Corrupción física» (Brujo) también pierde un turno.
   * (v0.22.0) La invocación de un Invocador comparte su turno: sus estados también avanzan.
   */
  async #finTurnoCombatiente() {
    if (!this.started) return;
    const actor = this.combatant?.actor;
    if (!actor?.isOwner) return;
    await SistemaCombat.#avanzarEstadosFinTurno(actor);
    const invocacion = actor.invocacionActiva?.();
    if (invocacion?.isOwner && !this.combatants.some(c => c.actor?.id === invocacion.id)) {
      await SistemaCombat.#avanzarEstadosFinTurno(invocacion);
    }
  }

  /**
   * Estados que pierden un turno al final del turno de un Actor.
   * @param {Actor} actor
   * @returns {Promise<void>}
   */
  static async #avanzarEstadosFinTurno(actor) {
    await actor.avanzarMalDeOjo?.();
    await actor.avanzarCorazonDragon?.(); // (v0.18.0) Custodio
    await actor.avanzarPesadillas?.(); // (v0.19.0) Ilusionista
    await actor.avanzarCaleidoscopio?.(); // (v0.19.0) Ilusionista
    await actor.avanzarCorrupcionFisica?.(); // (v0.20.0) Brujo
    await actor.avanzarPasoEnFalso?.(); // (v0.23.0) Ilusionista
  }

  /**
   * Inicio del turno del combatiente activo: recupera su reacción (v0.14.0; las reacciones se
   * limitan a una hasta que vuelve a ser su turno) y roba hasta su Mano Máxima.
   */
  async #robarCartasCombatienteActivo() {
    const actor = this.combatant?.actor;
    if (!actor) return;
    if (actor.isOwner) await actor.restablecerReaccion?.();

    const pilas = actor.system.pilasDocumentos;
    if (pilas?.mazo && pilas?.mano && pilas?.descarte) {
      await actor.robarHastaLimiteMano();
    }
  }
}