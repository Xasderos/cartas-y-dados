/**
 * @file combat.mjs
 * @description Clase extendida de Combat para Foundry VTT v14.
 */

export class SistemaCombat extends Combat {

  /** @override */
  async startCombat() {
    await super.startCombat();
    // (v0.14.0) Todos empiezan el combate con su reacción disponible.
    for (const combatiente of this.combatants) {
      if (combatiente.actor?.isOwner) await combatiente.actor.restablecerReaccion?.();
    }
    await this.#robarCartasCombatienteActivo();
    return this;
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