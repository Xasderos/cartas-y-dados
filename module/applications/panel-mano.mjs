/**
 * @file panel-mano.mjs
 * @description (v0.24.0) Panel «Mano y Turno»: ventana compacta y plegable con los controles de
 * turno, la mano y los enlaces a las 6 pilas de un Personaje, para jugar viendo el tablero sin
 * tener la ficha abierta.
 *
 * - Cada usuario ve sus Personajes (los que posee, `isOwner`); si tiene varios, elige en un
 *   selector cuál mostrar. Al controlar el Token de uno de ellos, el panel cambia a ese Personaje.
 * - Se abre con el botón de mano (`fa-hand`) de los controles de Token, con un atajo de teclado
 *   configurable o, si el ajuste de cliente `panelManoAlEntrar` está activo, al entrar en el mundo.
 * - Plegado (ajuste de cliente `panelManoPlegado`): solo la barra superior (recursos y pilas).
 * - Reutiliza el parcial `cyd-panel-turno` y las mismas acciones del Actor que la ficha de PJ.
 *   Se refresca solo con los hooks de Actor, Cartas, Items, Combate y Ajustes del Personaje mostrado.
 */

import { VentanaDinamicaMixin, ajustarPosicionAPantalla } from "./ventana-dinamica.mjs";
import { abrirDialogoAccion } from "./dialogo-accion.mjs";
import { contextoCartasMano, dialogoRobarTrinket } from "./actor-sheet.mjs";
import { contextoBarraSalud } from "../config.mjs";
import { preguntarTipoDescanso } from "../documents/actor.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

const SYSTEM_ID = "cartas-y-dados";

/** Tamaño desplegado por defecto (px). */
const TAMANO_DESPLEGADO = Object.freeze({ width: 860, height: 360 });

/** Espacio libre (px) que se deja bajo el panel en su posición inicial (barra de macros). */
const MARGEN_INFERIOR_INICIAL = 110;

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

  /** Abre (o trae al frente) el panel. */
  static mostrar() {
    this.instancia ??= new PanelManoApp();
    this.instancia.render({ force: true });
    if (this.instancia.minimized) this.instancia.maximize();
  }

  /** Abre el panel si está cerrado y lo cierra si está abierto (atajo de teclado). */
  static alternar() {
    if (this.instancia?.rendered) this.instancia.close();
    else this.mostrar();
  }

  /** @override */
  static DEFAULT_OPTIONS = {
    id: "cyd-panel-mano",
    classes: ["cartas-y-dados", "cyd-panel-mano-app"],
    position: { ...TAMANO_DESPLEGADO },
    window: {
      resizable: true,
      title: "Mano y Turno",
      icon: "fa-solid fa-hand"
    },
    actions: {
      plegarPanel: PanelManoApp.#onPlegarPanel,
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
      retirarTrinket: PanelManoApp.#onRetirarTrinket
    }
  };

  /** @override */
  static PARTS = {
    main: {
      template: "systems/cartas-y-dados/templates/apps/panel-mano.hbs",
      scrollable: [".cyd-mano-cuerpo"]
    }
  };

  /** Alto que tenía el panel desplegado antes de plegarlo (para restaurarlo). */
  #altoDesplegado = null;

  /**
   * Posición inicial: centrado en la parte inferior, por encima de la barra de macros, para no
   * tapar el centro del tablero. Después se recorta a la pantalla (ventanas dinámicas).
   * @override
   */
  _initializeApplicationOptions(options) {
    const opciones = super._initializeApplicationOptions(options);
    const pos = opciones.position;
    if (!Number.isFinite(pos.left)) pos.left = Math.round((window.innerWidth - pos.width) / 2);
    if (!Number.isFinite(pos.top)) pos.top = Math.round(window.innerHeight - pos.height - MARGEN_INFERIOR_INICIAL);
    ajustarPosicionAPantalla(pos);
    return opciones;
  }

  /** Si el panel está plegado (solo la barra superior). */
  get plegado() {
    return Boolean(game.settings.get(SYSTEM_ID, "panelManoPlegado"));
  }

  /**
   * Personaje mostrado: el elegido en el selector (ajuste de cliente `panelManoActor`), si no el
   * Personaje asignado al usuario y, si no, el primero disponible.
   * @returns {Actor|null}
   */
  get actor() {
    const disponibles = personajesDisponibles();
    const elegido = game.settings.get(SYSTEM_ID, "panelManoActor");
    return disponibles.find(a => a.id === elegido)
      ?? disponibles.find(a => a.id === game.user.character?.id)
      ?? disponibles[0]
      ?? null;
  }

  /**
   * Cambia el Personaje mostrado y vuelve a dibujar el panel.
   * @param {string} actorId
   */
  async mostrarActor(actorId) {
    if (!actorId || actorId === this.actor?.id) return;
    await game.settings.set(SYSTEM_ID, "panelManoActor", actorId);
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
    const actor = this.actor;
    const disponibles = personajesDisponibles();
    const base = {
      ...context,
      actor,
      plegado: this.plegado,
      selectorActores: disponibles.length > 1
        ? disponibles.map(a => ({ id: a.id, nombre: a.name, seleccionado: a.id === actor?.id }))
        : null
    };
    if (!actor) return base;

    const system = actor.system;
    const pilas = system.pilasDocumentos ?? {};
    const pilasInicializadas = PILAS_PANEL.every(p => pilas[p.clave]);

    const trinketsEnJuego = pilasInicializadas
      ? actor.obtenerResumenTrinkets().filter(t => t.estado === "enJuego").map(t => ({
          ...t,
          tooltipHtml: `<div class='cyd-tooltip-contenido'><strong>${t.nombre}</strong> <em>(Nv. ${t.nivel})</em>${t.efectoPermanente ? `<hr/><p><strong>Pasivo:</strong> ${t.efectoPermanente}</p>` : ""}</div>`
        }))
      : [];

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
      trinketsEnJuego,
      // Mismo contexto que el parcial `cyd-panel-turno` de la ficha de PJ.
      estadoAcciones: actor.contextoAcciones(),
      turnoPanel: { conPilas: pilasInicializadas, conTrinkets: true, conDescanso: false, etiquetaRobar: "Inicio de Turno" }
    };
  }

  /**
   * Conecta el selector de Personaje y, plegado, ajusta el alto de la ventana a la barra.
   * @override
   */
  _onRender(context, options) {
    super._onRender(context, options);
    this.element.querySelector("select[name='cydPanelManoActor']")
      ?.addEventListener("change", ev => this.mostrarActor(ev.currentTarget.value));
    this.element.classList.toggle("cyd-mano-plegado", this.plegado);
    if (this.plegado && !this.minimized) requestAnimationFrame(() => this.#ajustarAltoPlegado());
  }

  /**
   * Cambia el alto de la ventana conservando su borde inferior (el panel vive anclado abajo).
   * @param {number} alto
   */
  #fijarAltoAnclado(alto) {
    const { top, height } = this.position;
    const inferior = (Number(top) || 0) + (Number(height) || 0);
    this.setPosition(ajustarPosicionAPantalla({ ...this.position, height: alto, top: Math.max(0, inferior - alto) }));
  }

  /** Alto justo para la cabecera de la ventana y la barra superior (estado plegado). */
  #ajustarAltoPlegado() {
    if (!this.rendered || !this.plegado) return;
    const cabecera = this.element.querySelector(".window-header")?.offsetHeight ?? 0;
    const contenido = this.element.querySelector(".window-content");
    const barra = this.element.querySelector(".cyd-mano-barra");
    if (!contenido || !barra) return;
    const estilo = getComputedStyle(contenido);
    const relleno = (parseFloat(estilo.paddingTop) || 0) + (parseFloat(estilo.paddingBottom) || 0);
    const alto = Math.ceil(cabecera + barra.offsetHeight + relleno + 2);
    if (Math.abs((this.position.height ?? 0) - alto) > 1) this.#fijarAltoAnclado(alto);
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

  /** Pliega (solo barra) o despliega el panel; recuerda el alto desplegado. */
  static async #onPlegarPanel() {
    const plegar = !this.plegado;
    if (plegar) this.#altoDesplegado = this.position.height;
    await game.settings.set(SYSTEM_ID, "panelManoPlegado", plegar);
    if (!plegar) this.#fijarAltoAnclado(this.#altoDesplegado ?? TAMANO_DESPLEGADO.height);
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
}

/**
 * ¿Afecta un documento al Personaje mostrado en el panel? (el propio Actor, uno de sus Items o
 * una de sus pilas de cartas).
 * @param {foundry.abstract.Document} doc
 * @returns {boolean}
 */
function afectaAlPanel(doc) {
  const actor = PanelManoApp.instancia?.rendered ? PanelManoApp.instancia.actor : null;
  if (!actor || !doc) return false;
  if (doc.documentName === "Actor") return doc.id === actor.id;
  if (doc.documentName === "Item") return doc.parent?.id === actor.id;
  const pilaId = doc.documentName === "Cards" ? doc.id : doc.parent?.id;
  return Boolean(pilaId) && Object.values(actor.system.pilas ?? {}).includes(pilaId);
}

/**
 * Registra los ajustes de cliente, el atajo de teclado y los hooks del panel. Llamar en `init`
 * (síncrono, Bug 1).
 */
export function registrarPanelMano() {
  game.settings.register(SYSTEM_ID, "panelManoAlEntrar", {
    name: "Abrir «Mano y Turno» al entrar",
    hint: "Abre el panel «Mano y Turno» (controles de turno, mano y pilas de tu Personaje) al entrar en el mundo. También se abre con el botón de mano de los controles de Token.",
    scope: "client",
    config: true,
    type: Boolean,
    default: true
  });
  game.settings.register(SYSTEM_ID, "panelManoPlegado", {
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

  // Al entrar: abrir el panel si el ajuste está activo (el Master, solo con un Personaje asignado).
  Hooks.once("ready", () => {
    if (!game.settings.get(SYSTEM_ID, "panelManoAlEntrar")) return;
    if (game.user.isGM && !game.user.character) return;
    if (personajesDisponibles().length) PanelManoApp.mostrar();
  });

  // Controlar el Token de un Personaje propio lo muestra en el panel.
  Hooks.on("controlToken", (token, controlado) => {
    const app = PanelManoApp.instancia;
    const actor = token.actor;
    if (!controlado || !app?.rendered || actor?.type !== "personaje" || !actor.isOwner) return;
    if (!game.actors.get(actor.id)) return;
    app.mostrarActor(actor.id);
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
