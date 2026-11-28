/**
 * @file config-chat.mjs
 * @description (v0.23.0) Submenú de ajustes «Tarjetas de chat»: el Master elige, por categoría,
 * si las tarjetas del sistema se publican para todos, solo al Master o no se envían
 * (ajuste oculto `visibilidadChat`, ver `module/chat.mjs`).
 */

import { VentanaDinamicaMixin } from "./ventana-dinamica.mjs";
import { CATEGORIAS_CHAT, MODOS_CHAT, modoCategoriaChat } from "../chat.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

export class ConfigTarjetasChatApp extends VentanaDinamicaMixin(HandlebarsApplicationMixin(ApplicationV2)) {

  /** @override */
  static DEFAULT_OPTIONS = {
    id: "cyd-config-tarjetas-chat",
    tag: "form",
    classes: ["cartas-y-dados", "cyd-config-chat"],
    position: { width: 560, height: 620 },
    window: {
      resizable: true,
      title: "Tarjetas de chat — Cartas y Dados",
      icon: "fa-solid fa-comments"
    },
    form: {
      handler: ConfigTarjetasChatApp.#onGuardar,
      submitOnChange: false,
      closeOnSubmit: true
    },
    actions: {
      restablecer: ConfigTarjetasChatApp.#onRestablecer
    }
  };

  /** @override */
  static PARTS = {
    main: {
      template: "systems/cartas-y-dados/templates/apps/config-tarjetas-chat.hbs",
      scrollable: [".cyd-config-chat-lista"]
    }
  };

  /** @override */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const categorias = Object.entries(CATEGORIAS_CHAT).map(([clave, cfg]) => {
      const actual = modoCategoriaChat(clave);
      const modos = Object.entries(MODOS_CHAT)
        .filter(([modo]) => !(cfg.soloVisibilidad && modo === "ninguno"))
        .map(([valor, etiqueta]) => ({ valor, etiqueta, seleccionado: valor === actual }));
      return { clave, ...cfg, modos };
    });
    return { ...context, categorias };
  }

  /**
   * Guarda el modo de cada categoría.
   * @this {ConfigTarjetasChatApp}
   * @param {SubmitEvent} _event
   * @param {HTMLFormElement} _form
   * @param {FormDataExtended} formData
   */
  static async #onGuardar(_event, _form, formData) {
    const datos = foundry.utils.expandObject(formData.object)?.modo ?? {};
    const config = {};
    for (const clave of Object.keys(CATEGORIAS_CHAT)) {
      if (MODOS_CHAT[datos[clave]]) config[clave] = datos[clave];
    }
    await game.settings.set("cartas-y-dados", "visibilidadChat", config);
    ui.notifications.info("Visibilidad de las tarjetas de chat guardada.");
  }

  /**
   * Vuelve a publicar todas las categorías (valores por defecto).
   * @this {ConfigTarjetasChatApp}
   */
  static async #onRestablecer() {
    await game.settings.set("cartas-y-dados", "visibilidadChat", {});
    this.render();
  }
}
