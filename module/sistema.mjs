/**
 * @file sistema.mjs
 * @description Punto de entrada principal del sistema para Foundry VTT v14.
 */

import { SISTEMA_CONFIG } from "./config.mjs";
import { PersonajeDataModel, PnjDataModel } from "./data/actor-model.mjs";
import { CartaAccionDataModel, CartaTrinketDataModel } from "./data/card-model.mjs";
import {
  RazaDataModel,
  OrigenDataModel,
  ClaseDataModel,
  ObjetoDataModel,
  HabilidadDataModel
} from "./data/item-model.mjs";
import { SistemaActor, registrarSocketAltaScentia, registrarSocketInvocador } from "./documents/actor.mjs";
import { fusionarCarpetasDuplicadas, obtenerOCrearCarpeta } from "./carpetas.mjs";
import { SistemaCombat } from "./documents/combat.mjs";
import { HojaPersonajeActor } from "./applications/actor-sheet.mjs";
import { HojaItemSistema } from "./applications/item-sheet.mjs";
import { HojaCartaSistema } from "./applications/card-sheet.mjs";
import { PanelMasterApp } from "./applications/gm-panel.mjs";
import { PanelManoApp, registrarPanelMano } from "./applications/panel-mano.mjs";
import { HojaPnjActor } from "./applications/npc-sheet.mjs";
import { personalizarBannerPausa } from "./applications/game-pause.mjs";
import { opcionesDialogoSistema, registrarReajusteEnResize } from "./applications/ventana-dinamica.mjs";
import { activarBotonesTiradaPendiente, registrarSocketDados } from "./dados.mjs";
import { efectosPeligro, registrarSocketPeligro } from "./peligro.mjs";
import { registrarSincronizacionPilas, registrarSocketPilas, sincronizarPropiedadPilas } from "./permisos-pilas.mjs";
import { leerTamanoBase, registrarAjustesDelSistema } from "./settings.mjs";
import { limpiarNombreCarta, nombreVisibleCarta, tieneRasgoRacial } from "./config.mjs";
import { registrarAjustesChat } from "./chat.mjs";
import { ConfigTarjetasChatApp } from "./applications/config-chat.mjs";
import { activarReaccionesAtaque, activarResumenDanoMaster, registrarHooksReacciones } from "./reacciones.mjs";
import { registrarSeguimientoMovimiento } from "./turno.mjs";

const { DocumentSheetConfig } = foundry.applications.apps;

Hooks.once("init", () => {
  console.log("Cartas y Dados | Inicializando el sistema en Foundry VTT v14...");

  CONFIG.CARTASYDADOS = SISTEMA_CONFIG;

  // 1. PRIMERO: registrar los ajustes del mundo ANTES de asignar CONFIG.*.dataModels ni
  //    registrar las fichas. Al reabrir el mundo, Foundry hidrata los Actores desde la base
  //    de datos nada más arrancar; si los ajustes (y sus valores por defecto en los esquemas)
  //    aún no se han registrado, la hidratación falla y la ficha queda colapsada (Bug 1).
  registrarAjustesDelSistema(() => {
    for (const actor of game.actors ?? []) {
      actor.prepareData();
      if (actor.sheet?.rendered) actor.sheet.render();
    }
    // (v0.21.0) Los Actores sintéticos de Tokens no vinculados también dependen de ajustes
    // globales como el Nivel de peligro (Defensa y Movimiento).
    for (const token of canvas?.tokens?.placeables ?? []) {
      if (token.document?.actorLink || !token.actor) continue;
      token.actor.prepareData();
      if (token.actor.sheet?.rendered) token.actor.sheet.render();
    }
    if (PanelMasterApp.instancia?.rendered) PanelMasterApp.instancia.render();
  });

  // (v0.23.0) Tarjetas de chat: visibilidad por categoría (submenú de ajustes).
  registrarAjustesChat(ConfigTarjetasChatApp);
  // (v0.23.0) Panel de Turno compartido por las fichas de PJ y PNJ (parcial `cyd-panel-turno`).
  foundry.applications.handlebars.loadTemplates({
    "cyd-panel-turno": "systems/cartas-y-dados/templates/actor/panel-turno.hbs"
  });
  // (v0.23.0) Movimiento en combate y reacciones enlazadas a los ataques.
  registrarSeguimientoMovimiento();
  registrarHooksReacciones();
  // (v0.24.0) Panel «Mano y Turno»: ajustes de cliente, atajo, botón de Token y refresco.
  registrarPanelMano();

  CONFIG.Actor.documentClass = SistemaActor;
  CONFIG.Combat.documentClass = SistemaCombat;

  CONFIG.Combat.initiative = {
    formula: "1d10 + @caracteristicasTotales.consciencia",
    decimals: 2
  };

  // Registrar etiquetas de subtipos de Card para Foundry v14
  CONFIG.Card.typeLabels = {
    accion: "TYPES.Card.accion",
    trinket: "TYPES.Card.trinket"
  };

  // Exponer API global para acceso rápido o macros
  game.cartasYDados = {
    abrirPanelMaster: () => PanelMasterApp.mostrar(),
    abrirPanelMano: () => PanelManoApp.mostrar() // (v0.24.0)
  };

  Object.assign(CONFIG.Actor.dataModels, {
    personaje: PersonajeDataModel,
    pnj: PnjDataModel
  });

  Object.assign(CONFIG.Item.dataModels, {
    raza: RazaDataModel,
    origen: OrigenDataModel,
    clase: ClaseDataModel,
    objeto: ObjetoDataModel,
    habilidad: HabilidadDataModel
  });

  Object.assign(CONFIG.Card.dataModels, {
    accion: CartaAccionDataModel,
    trinket: CartaTrinketDataModel
  });

  // 2. Registro de fichas en `init` (nunca en `ready`): así las fichas existen antes de
  //    que Foundry hidrate y renderice cualquier Actor/Item/Card al reabrir el mundo (Bug 1).
  // Hoja predeterminada para Personajes Jugadores (y opcional para PNJs Jefes)
  DocumentSheetConfig.registerSheet(Actor, "cartas-y-dados", HojaPersonajeActor, {
    types: ["personaje"],
    makeDefault: true,
    label: "Hoja Completa con Mazo (PJ / Jefe)"
  });

  // Hoja táctica simplificada predeterminada para Criaturas / PNJs
  DocumentSheetConfig.registerSheet(Actor, "cartas-y-dados", HojaPnjActor, {
    types: ["pnj"],
    makeDefault: true,
    label: "Ficha Táctica de Criatura / PNJ"
  });

  DocumentSheetConfig.registerSheet(Item, "cartas-y-dados", HojaItemSistema, {
    types: ["raza", "origen", "clase", "objeto", "habilidad"],
    makeDefault: true,
    label: "Hoja de Elemento (Cartas y Dados)"
  });

  DocumentSheetConfig.registerSheet(Card, "cartas-y-dados", HojaCartaSistema, {
    types: ["accion", "trinket"],
    makeDefault: true,
    label: "Editor de Carta (Cartas y Dados)"
  });
});

/**
 * Sanea los nombres de todas las cartas existentes en el mundo para eliminar
 * cualquier aparición de "Unknown" y sincronizar name, faces y back.
 * Se ejecuta una sola vez al iniciar el mundo (Hook ready) solo para el GM.
 */
async function sanearNombresCartasExistentes() {
  if (!game.user?.isGM) return;
  const nombreIMG = "icons/svg/card-hand.svg";
  for (const pila of game.cards.contents) {
    if (!pila.cards || pila.cards.size === 0) continue;
    const updates = [];
    for (const carta of pila.cards) {
      const nombreCorregido = nombreVisibleCarta(carta);
      const necesitaActualizacion =
        /^unknown/i.test(String(carta.name ?? "")) ||
        /^unknown/i.test(String(carta._source?.name ?? "")) ||
        carta.face === null ||
        !carta.faces?.[0] ||
        carta.faces[0].name !== nombreCorregido;
      if (!necesitaActualizacion) continue;
      updates.push({
        _id: carta.id,
        name: nombreCorregido,
        face: 0,
        faces: [
          {
            ...(carta.faces?.[0] ?? {}),
            name: nombreCorregido,
            img: carta.img || nombreIMG
          }
        ],
        back: {
          ...(carta.back ?? {}),
          name: nombreCorregido
        }
      });
    }
    if (updates.length > 0) {
      await pila.updateEmbeddedDocuments("Card", updates);
    }
  }
  // Recalcular datos derivados de todos los actores
  for (const actor of game.actors) {
    actor.prepareData();
    if (actor.sheet?.rendered) actor.sheet.render();
  }
}

Hooks.once("ready", async () => {
  // Ventanas dinámicas (v0.9.6): reajusta las ventanas del sistema al cambiar el tamaño del navegador.
  registrarReajusteEnResize();
  // Crítico/Pifia y privacidad de ataques (v0.11.0): mensajes solo Master pedidos por jugadores.
  registrarSocketDados();
  registrarSocketPeligro(); // (v0.21.0) Nivel de peligro: peticiones de los jugadores al Master
  registrarSocketAltaScentia(); // (v0.16.0) Monóculo indiscreto
  registrarSocketInvocador(); // (v0.22.0) Invocador: el Master crea la invocación y coloca su Token
  registrarSocketPilas(); // (v0.24.3) El Master crea las pilas que pide un jugador
  registrarSincronizacionPilas(); // (v0.24.3) Los dueños del Actor son dueños de sus pilas

  // (v0.14.1) El ajuste "tamanoBase" guardaba índices ("0".."4"): se convierte al nombre del tamaño.
  if (game.user.isGM && game.settings.get("cartas-y-dados", "tamanoBase") !== leerTamanoBase()) {
    await game.settings.set("cartas-y-dados", "tamanoBase", leerTamanoBase());
  }

  // (v0.17.1) Fusiona las carpetas duplicadas que crearon versiones anteriores
  // ("Jugadores"/"PNJs" de Actores y la carpeta de Cartas de cada Actor).
  if (game.users.activeGM?.isSelf) {
    try {
      const nombresActores = new Set(game.actors.map(a => a.name));
      const fusionadas = await fusionarCarpetasDuplicadas("Actor", n => n === "Jugadores" || n === "PNJs")
        + await fusionarCarpetasDuplicadas("Cards", n => nombresActores.has(n));
      if (fusionadas) console.log(`Cartas y Dados | Fusionadas ${fusionadas} carpetas duplicadas.`);
    } catch (err) {
      console.warn("Cartas y Dados | Error fusionando carpetas duplicadas:", err);
    }
  }

  // (v0.24.3) Las pilas creadas antes no tenían dueños: los jugadores no podían robar, barajar ni
  // mover cartas. El Master activo da OWNER de cada pila a los dueños de su Actor.
  if (game.users.activeGM?.isSelf) {
    try {
      const ajustadas = await sincronizarPropiedadPilas();
      if (ajustadas) console.log(`Cartas y Dados | Permisos actualizados en ${ajustadas} pilas de cartas.`);
    } catch (err) {
      console.warn("Cartas y Dados | Error actualizando los permisos de las pilas:", err);
    }
  }

  try {
    await sanearNombresCartasExistentes();
  } catch (err) {
    console.warn("Cartas y Dados | Error sanando nombres de cartas existentes:", err);
  }

  // (v0.15.0) Abalorio Eterno: los personajes anteriores a la regla lo tienen en el Mazo de Trinkets
  // o en la Mano; el Master lo coloca En Juego (solo puede estar En Juego o Quemado).
  if (game.user.isGM) {
    for (const actor of game.actors?.filter(a => a.type === "personaje") ?? []) {
      try {
        actor.prepareData();
        await actor._asegurarAbaloriosEternos?.();
      } catch (err) {
        console.warn(`Cartas y Dados | Error colocando el Abalorio Eterno de ${actor.name}:`, err);
      }
    }
  }

  // (v0.22.1) Invocador: la invocación comparte Mazo, Descarte y Cartas Quemadas con su Invocador.
  // Las creadas en v0.22.0 tenían Quemadas propias: el Master activo las traslada y enlaza las compartidas.
  if (game.users.activeGM?.isSelf) {
    for (const invocacion of game.actors?.filter(a => a.type === "pnj" && a.getFlag("cartas-y-dados", "invocadorId")) ?? []) {
      const invocador = invocacion.invocadorDeInvocacion?.();
      if (!invocador || invocacion.system.pilas?.quemadasId === invocador.system.pilas?.quemadasId) continue;
      try {
        invocador.prepareData();
        await invocador._asegurarPilasInvocacion(invocacion);
      } catch (err) {
        console.warn(`Cartas y Dados | Error enlazando las pilas compartidas de ${invocacion.name}:`, err);
      }
    }
  }


  // REFRESCO DE SEGURIDAD AL REABRIR EL MUNDO (Bug 1):
  // game.cards y game.actors ya están hidratados. Recalcular los datos derivados
  // de todos los actores y re-renderizar cualquier ficha abierta para que ninguna
  // quede solo con el marco y el título tras recargar (F5) o volver a abrir Foundry.
  for (const actor of game.actors ?? []) {
    actor.prepareData();
    if (actor.sheet?.rendered) {
      actor.sheet.render();
    }
  }
  if (PanelMasterApp.instancia?.rendered) {
    PanelMasterApp.instancia.render();
  }
});

/**
 * Al iniciar el mundo para el Master, añadimos un botón de acceso directo al Panel del Master
 * en los controles de escena (barra izquierda) y abrimos el panel si lo desea.
 */
/** Banner temático de "Partida en Pausa" (ver applications/game-pause.mjs). */
Hooks.on("renderGamePause", personalizarBannerPausa);

Hooks.on("getSceneControlButtons", controls => {
  if (!game.user?.isGM) return;

  const tokenControls = controls.tokens ?? controls.find?.(c => c.name === "token");
  if (!tokenControls) return;

  const herramientaGM = {
    name: "panelMasterCyD",
    title: "Abrir Panel del Master (Cartas y Dados)",
    icon: "fas fa-crown",
    button: true,
    visible: true,
    onChange: () => PanelMasterApp.mostrar()
  };

  if (Array.isArray(tokenControls.tools)) {
    tokenControls.tools.push(herramientaGM);
  } else if (tokenControls.tools && typeof tokenControls.tools === "object") {
    tokenControls.tools.panelMasterCyD = herramientaGM;
  }
});

/* -------------------------------------------------------------------------- */
/*  Organización de Actores en Carpetas (Jugadores / PNJs)                    */
/* -------------------------------------------------------------------------- */

/**
 * Vinculación de Tokens por defecto (v0.12.0): los `personaje` nacen con "Link Actor Data"
 * activado (`prototypeToken.actorLink: true`) y los `pnj` desactivado, para que cada Token de
 * criatura sea independiente. Si los datos de creación ya traen `actorLink` (duplicado,
 * importación o compendio) se respeta ese valor.
 */
Hooks.on("preCreateActor", (actor, data) => {
  if (foundry.utils.getProperty(data, "prototypeToken.actorLink") !== undefined) return;
  if (actor.type === "personaje") actor.updateSource({ "prototypeToken.actorLink": true });
  else if (actor.type === "pnj") actor.updateSource({ "prototypeToken.actorLink": false });
});

/**
 * Cuando se crea un Actor, lo mueve automáticamente a la carpeta correspondiente:
 *  - tipo "personaje"  → carpeta "Jugadores"
 *  - tipo "pnj"        → carpeta "PNJs"
 * Las carpetas se crean si aún no existen (v0.17.1: sin duplicados, ver `carpetas.mjs`).
 */
Hooks.on("createActor", async (actor) => {
  // (v0.17.1) Solo el Master activo: con varios Masters/pestañas conectados cada uno creaba su carpeta.
  if (!game.users.activeGM?.isSelf) return;

  const folderName = actor.type === "personaje" ? "Jugadores" : "PNJs";
  const folderColor = actor.type === "personaje" ? "#2ecc71" : "#e74c3c";

  try {
    const carpeta = await obtenerOCrearCarpeta("Actor", folderName, folderColor);
    if (actor.folder?.id !== carpeta.id) {
      await actor.update({ folder: carpeta.id });
    }
  } catch (err) {
    console.warn(`Cartas y Dados | No se pudo mover "${actor.name}" a la carpeta ${folderName}:`, err);
  }
});

/* -------------------------------------------------------------------------- */
/*  Mantenimiento: limpieza de pilas y carpetas al eliminar un Actor          */
/* -------------------------------------------------------------------------- */

/**
 * Cuando se elimina un Actor del mundo (PJ o PNJ), borra los documentos `Cards`
 * vinculados en `system.pilas` (Mazo, Mano, Descarte, Quemadas, Trinkets y En Juego)
 * y, a continuación, las carpetas `Cards` que los contenían si quedan vacías.
 *
 * Salvaguardas:
 *  - Solo lo ejecuta el GM activo (`game.users.activeGM`) para no duplicar borrados.
 *  - Ignora Actores de compendio (`actor.pack`).
 *  - No borra una pila que siga referenciada por otro Actor (p. ej. un Actor duplicado
 *    que comparte los mismos IDs de pila).
 *  - Solo borra una carpeta si ya no contiene pilas ni subcarpetas.
 * @param {Actor} actor - El Actor eliminado.
 */
Hooks.on("deleteActor", async (actor) => {
  if (actor.pack) return;
  if (!game.users.activeGM?.isSelf) return;

  const idsPilas = Object.values(actor.system?.pilas ?? {}).filter(Boolean);
  if (!idsPilas.length) return;

  // IDs de pilas que siguen en uso por otros Actores del mundo.
  const idsEnUso = new Set();
  for (const otro of game.actors) {
    if (otro.id === actor.id) continue;
    for (const id of Object.values(otro.system?.pilas ?? {})) {
      if (id) idsEnUso.add(id);
    }
  }

  const pilasABorrar = idsPilas
    .filter(id => !idsEnUso.has(id))
    .map(id => game.cards.get(id))
    .filter(Boolean);
  if (!pilasABorrar.length) return;

  const idsCarpetas = new Set(pilasABorrar.map(p => p.folder?.id).filter(Boolean));

  try {
    await Cards.deleteDocuments(pilasABorrar.map(p => p.id));

    const carpetasVacias = [...idsCarpetas]
      .map(id => game.folders.get(id))
      .filter(carpeta => carpeta
        && carpeta.type === "Cards"
        && !game.cards.some(c => c.folder?.id === carpeta.id)
        && !game.folders.some(f => f.folder?.id === carpeta.id));
    if (carpetasVacias.length) {
      await Folder.deleteDocuments(carpetasVacias.map(c => c.id));
    }

    console.log(`Cartas y Dados | Eliminadas ${pilasABorrar.length} pilas y ${carpetasVacias.length} carpetas de "${actor.name}".`);
  } catch (err) {
    console.error(`Cartas y Dados | Error al limpiar las pilas de "${actor.name}":`, err);
  }
});

/* -------------------------------------------------------------------------- */
/*  Interactividad en Mensajes de Chat (Foundry v14 renderChatMessageHTML)    */
/* -------------------------------------------------------------------------- */

Hooks.on("renderChatMessageHTML", (message, html) => {
  // (v0.23.0) Tiradas del sistema: la caja del total destaca sobre los dados de Foundry.
  if (message.getFlag("cartas-y-dados", "tirada")) html.classList.add("cyd-mensaje-tirada");
  activarReaccionesAtaque(message, html); // (v0.23.0) Reacciones del objetivo en la tarjeta de ataque
  activarResumenDanoMaster(message, html); // (v0.23.0) Daño final tras las reacciones (solo Master)
  activarBotonesTiradaPendiente(message, html);
  anadirBotonEsperaUnMomento(message, html);
  activarBotonCuracion(html);
  activarBotonesMendacium(message, html);
  activarBotonEstadoAlterado(html);
  activarBotonesMasterPotens(html);
  activarBotonRencor(html);

  const btnDano = html.querySelector(".cyd-btn-aplicar-dano");
  if (!btnDano) return;
  // El daño solo lo ve y aplica el Master (v0.11.0): se quita el botón a cualquier otro usuario.
  if (!game.user.isGM) {
    btnDano.remove();
    return;
  }

  btnDano.addEventListener("click", async ev => {
    ev.preventDefault();
    const uuid = btnDano.dataset.actorUuid;
    // (v0.18.0) Atacante (Corazón de espinas del objetivo).
    const atacanteUuid = btnDano.dataset.atacanteUuid || null;
    const dano = Number(btnDano.dataset.dano) || 0;

    const actorObjetivo = await fromUuid(uuid);
    if (!actorObjetivo) {
      ui.notifications.warn("No se encontró la criatura objetivo.");
      return;
    }

    if (!game.user.isGM) {
      ui.notifications.warn("Solo el Master puede aplicar el daño.");
      return;
    }

    // (v0.17.0) `aplicarDano` gestiona la Barrera espiritual (Potens Mystica) del objetivo.
    btnDano.disabled = true;
    const resultado = typeof actorObjetivo.aplicarDano === "function"
      ? await actorObjetivo.aplicarDano(dano, { atacanteUuid })
      : null;
    if (!resultado) {
      btnDano.disabled = false;
      return;
    }
    // (v0.23.0) Ataque con reacciones: queda marcado como aplicado (el botón no se vuelve a ofrecer).
    // (v0.25.0) También el daño pedido (`danoBase`), para corregirlo si llega una reacción después.
    if (message.getFlag("cartas-y-dados", "ataque")) {
      await message.update({ "flags.cartas-y-dados.danoAplicado": resultado.aplicado, "flags.cartas-y-dados.danoBase": dano });
    }
    btnDano.innerHTML = resultado.mitigado > 0
      ? `<i class="fa-solid fa-check"></i> ${resultado.aplicado} de Daño Aplicado · ${resultado.mitigado} mitigado (Salud: ${resultado.salud})`
      : `<i class="fa-solid fa-check"></i> ${resultado.aplicado} de Daño Aplicado (Salud: ${resultado.salud})`;
  });
});

/**
 * Humanos · «Espera un momento» (v0.13.0): añade al mensaje de una tirada con
 * `flags.cartas-y-dados.repeticion` un botón para repetirla, solo para el propietario del
 * Actor, si el rasgo no se ha usado desde el último descanso y la tirada no se ha repetido.
 * @param {ChatMessage} message
 * @param {HTMLElement} html
 */
function anadirBotonEsperaUnMomento(message, html) {
  const datos = message.getFlag("cartas-y-dados", "repeticion");
  if (!datos || message.getFlag("cartas-y-dados", "repetida")) return;
  const actor = fromUuidSync(datos.actorUuid);
  if (!actor?.isOwner || actor.system?.rasgosRaza?.esperaUnMomentoUsado) return;
  if (!tieneRasgoRacial(actor, "esperaUnMomento")) return;

  const contenedor = html.querySelector(".message-content") ?? html;
  const boton = document.createElement("button");
  boton.type = "button";
  boton.className = "cyd-btn-espera-momento";
  boton.innerHTML = '<i class="fa-solid fa-rotate-left"></i> Espera un momento (repetir tirada)';
  boton.dataset.tooltip = "Rasgo racial (Humanos): repite esta tirada y usa el nuevo resultado. 1 vez por descanso.";
  boton.addEventListener("click", async ev => {
    ev.preventDefault();
    boton.disabled = true;
    await actor.repetirTiradaEsperaUnMomento(message);
    boton.remove();
  });
  contenedor.append(boton);
}

/**
 * Sierpes · «Tradición alquímica» (v0.13.0): botón para que el Master aplique la curación
 * a una criatura que el jugador no puede modificar. Se elimina para el resto de usuarios.
 * @param {HTMLElement} html
 */
function activarBotonCuracion(html) {
  const boton = html.querySelector(".cyd-btn-aplicar-curacion");
  if (!boton) return;
  if (!game.user.isGM) {
    boton.remove();
    return;
  }
  boton.addEventListener("click", async ev => {
    ev.preventDefault();
    const actorObjetivo = await fromUuid(boton.dataset.actorUuid);
    if (!actorObjetivo) {
      ui.notifications.warn("No se encontró la criatura objetivo.");
      return;
    }
    const curacion = Number(boton.dataset.curacion) || 0;
    const antes = Number(actorObjetivo.system.salud?.value) || 0;
    const maximo = Number(actorObjetivo.system.salud?.maxTotal) || antes;
    const despues = Math.min(maximo, antes + curacion);
    await actorObjetivo.update({ "system.salud.value": despues });
    boton.disabled = true;
    boton.innerHTML = `<i class="fa-solid fa-check"></i> Curación aplicada (Salud: ${despues})`;
  });
}

/**
 * Alta Scentia · Descarga elemental (v0.16.0): botón del Master para aplicar al objetivo el estado
 * alterado del elemento (`CONFIG.statusEffects`, `data-estado`). Se elimina para el resto de usuarios.
 * @param {HTMLElement} html
 */
function activarBotonEstadoAlterado(html) {
  for (const boton of html.querySelectorAll(".cyd-btn-aplicar-estado")) {
    if (!game.user.isGM) {
      boton.remove();
      continue;
    }
    boton.addEventListener("click", async ev => {
      ev.preventDefault();
      const actorObjetivo = await fromUuid(boton.dataset.actorUuid);
      if (!actorObjetivo) {
        ui.notifications.warn("No se encontró la criatura objetivo.");
        return;
      }
      const estado = boton.dataset.estado;
      if (!CONFIG.statusEffects.some(e => e.id === estado)) {
        ui.notifications.warn(`El estado «${boton.dataset.nombre || estado}» no existe en este mundo: aplícalo a mano.`);
        return;
      }
      await actorObjetivo.toggleStatusEffect(estado, { active: true });
      boton.disabled = true;
      boton.innerHTML = `<i class="fa-solid fa-check"></i> ${foundry.utils.escapeHTML(boton.dataset.nombre || estado)} aplicado`;
    });
  }
}

/**
 * Potens Mystica (v0.17.0): botones solo del Master (se eliminan para el resto de usuarios):
 * - `.cyd-btn-mal-de-ojo`: maldice al Actor `data-actor-uuid` durante `data-turnos` turnos.
 * - `.cyd-btn-caleidoscopio` (v0.19.0, Ilusionista): prisma de `data-turnos` turnos sobre el Actor.
 * - `.cyd-btn-sellar-destino`: resuelve «Sellar destino» sobre el Actor con el palo `data-palo`.
 * - `.cyd-btn-perder-vida` (Ojo por ojo): resta `data-cantidad` de Salud a los Actores de `data-uuids`
 *   o, si no hay, a los Tokens que tenga marcados el Master. No es daño: no lo mitiga la Barrera.
 * - (v0.20.0, Brujo) `.cyd-btn-corrupcion`: «Corrupción física» (desventajas del Agotamiento `data-nivel`
 *   durante `data-turnos` turnos) sobre el Actor; `.cyd-btn-cerrar-destino`: resuelve «Cerrar destino» del Brujo `data-lanzador-uuid`
 *   contra `data-objetivo-uuid`; `.cyd-btn-consumir` (Canibalizar): Salud 0 a los Actores de `data-uuids`.
 * @param {HTMLElement} html
 */
function activarBotonesMasterPotens(html) {
  const acciones = {
    ".cyd-btn-mal-de-ojo": async b => {
      const actor = await fromUuid(b.dataset.actorUuid);
      if (!actor?.aplicarMalDeOjo) return false;
      await actor.aplicarMalDeOjo(Number(b.dataset.turnos) || 1, b.dataset.origen ?? "");
      return `Mal de ojo aplicado a ${b.dataset.nombre || actor.name}`;
    },
    // (v0.19.0) Ilusionista · Caleidoscopio sobre un aliado.
    ".cyd-btn-caleidoscopio": async b => {
      const actor = await fromUuid(b.dataset.actorUuid);
      if (!actor?.aplicarCaleidoscopio) return false;
      await actor.aplicarCaleidoscopio(Number(b.dataset.turnos) || 1, b.dataset.origen ?? "");
      return `Caleidoscopio aplicado a ${b.dataset.nombre || actor.name}`;
    },
    // (v0.20.0) Potens Mystica · Brujo
    ".cyd-btn-corrupcion": async b => {
      const actor = await fromUuid(b.dataset.actorUuid);
      if (!actor?.aplicarCorrupcionFisica) return false;
      await actor.aplicarCorrupcionFisica(Number(b.dataset.nivel) || 0, {
        turnos: Number(b.dataset.turnos) || 1, soloNivelActual: Boolean(b.dataset.solo), origen: b.dataset.origen ?? ""
      });
      return `Corrupción física aplicada a ${b.dataset.nombre || actor.name}`;
    },
    ".cyd-btn-cerrar-destino": async b => {
      const lanzador = await fromUuid(b.dataset.lanzadorUuid);
      if (!lanzador?.resolverCerrarDestino) return false;
      if (!(await lanzador.resolverCerrarDestino(b.dataset.objetivoUuid))) return false;
      return `Destino de ${b.dataset.nombre || "la criatura objetivo"} cerrado`;
    },
    ".cyd-btn-consumir": async b => {
      const uuids = String(b.dataset.uuids ?? "").split(",").filter(Boolean);
      const actores = (await Promise.all(uuids.map(u => fromUuid(u)))).filter(Boolean);
      if (!actores.length) return false;
      for (const actor of actores) await actor.update({ "system.salud.value": 0 });
      return `Consumidas: ${b.dataset.nombres || actores.map(a => a.name).join(", ")}`;
    },
    ".cyd-btn-sellar-destino": async b => {
      const actor = await fromUuid(b.dataset.actorUuid);
      if (!actor?.resolverSellarDestino) return false;
      await actor.resolverSellarDestino(b.dataset.palo, b.dataset.origen ?? "");
      return `Destino de ${b.dataset.nombre || actor.name} resuelto`;
    },
    ".cyd-btn-perder-vida": async b => {
      const cantidad = Math.max(0, Number(b.dataset.cantidad) || 0);
      const uuids = String(b.dataset.uuids ?? "").split(",").filter(Boolean);
      const actores = uuids.length
        ? (await Promise.all(uuids.map(u => fromUuid(u)))).filter(Boolean)
        : [...game.user.targets].map(t => t.actor).filter(Boolean);
      if (!actores.length) {
        ui.notifications.warn("Marca con T los Tokens de los enemigos que pierden vida.");
        return false;
      }
      for (const actor of actores) {
        const salud = Math.max(0, (Number(actor.system.salud?.value) || 0) - cantidad);
        await actor.update({ "system.salud.value": salud });
      }
      return `${cantidad} de Salud restada a ${actores.map(a => a.name).join(", ")}`;
    }
  };
  for (const [selector, accion] of Object.entries(acciones)) {
    for (const boton of html.querySelectorAll(selector)) {
      if (!game.user.isGM) {
        boton.remove();
        continue;
      }
      boton.addEventListener("click", async ev => {
        ev.preventDefault();
        boton.disabled = true;
        const hecho = await accion(boton);
        if (!hecho) {
          boton.disabled = false;
          return;
        }
        boton.innerHTML = `<i class="fa-solid fa-check"></i> ${foundry.utils.escapeHTML(hecho)}`;
      });
    }
  }
}

/**
 * Custodio · Rencor (v0.18.0): botón del Master (`.cyd-btn-rencor`). Busca en el chat el último ataque
 * BLOQUEADO contra el Custodio (`.cyd-registro-bloqueo`, que deja `SistemaActor#_htmlResolucionTirada`)
 * y propone aplicar al atacante (o al Token objetivo marcado al usar la habilidad) el daño mitigado + X;
 * el Master puede corregir la cantidad antes de aplicarlo con `aplicarDano`.
 * @param {HTMLElement} html
 */
function activarBotonRencor(html) {
  for (const boton of html.querySelectorAll(".cyd-btn-rencor")) {
    if (!game.user.isGM) {
      boton.remove();
      continue;
    }
    boton.addEventListener("click", async ev => {
      ev.preventDefault();
      const escapar = foundry.utils.escapeHTML;
      const custodio = await fromUuid(boton.dataset.actorUuid);
      const x = Math.max(0, Number(boton.dataset.x) || 0);
      if (!custodio) return;
      // Último bloqueo registrado contra el Custodio (del mensaje más reciente al más antiguo).
      let registro = null;
      for (const mensaje of [...game.messages.contents].reverse()) {
        if (!String(mensaje.content ?? "").includes("cyd-registro-bloqueo")) continue;
        const plantilla = document.createElement("template");
        plantilla.innerHTML = mensaje.content;
        const marca = [...plantilla.content.querySelectorAll(".cyd-registro-bloqueo")]
          .find(m => m.dataset.objetivoUuid === custodio.uuid);
        if (marca) {
          registro = { ...marca.dataset };
          break;
        }
      }
      const objetivoUuid = registro?.atacanteUuid || boton.dataset.objetivoUuid || "";
      const objetivo = objetivoUuid ? await fromUuid(objetivoUuid) : null;
      if (!objetivo) {
        ui.notifications.warn("No hay ningún ataque bloqueado registrado contra este Custodio ni un objetivo marcado al usar Rencor.");
        return;
      }
      const mitigado = Math.max(0, Number(registro?.cantidad) || 0);
      const cantidad = await foundry.applications.api.DialogV2.prompt({
        ...opcionesDialogoSistema({ width: 420 }),
        window: { title: "Rencor", icon: "fa-solid fa-person-burst" },
        content: `<p><strong>${escapar(custodio.name)}</strong> devuelve a <strong>${escapar(objetivo.name)}</strong> el daño mitigado + ${x}.</p>
          ${registro ? "" : '<p class="hint">No hay ningún ataque bloqueado registrado: indica el daño mitigado.</p>'}
          <div class="form-group"><label>Daño mitigado</label><input type="number" name="cydMitigado" value="${mitigado}" min="0" step="1" /></div>`,
        ok: {
          label: "Aplicar daño",
          icon: "fa-solid fa-droplet",
          callback: (event, b) => Math.max(0, Number(b.form.elements.cydMitigado.value) || 0) + x
        },
        rejectClose: false
      });
      if (cantidad === null || cantidad === undefined) return;
      boton.disabled = true;
      const resultado = await objetivo.aplicarDano?.(cantidad, { atacanteUuid: custodio.uuid });
      if (!resultado) {
        boton.disabled = false;
        return;
      }
      boton.innerHTML = `<i class="fa-solid fa-check"></i> ${resultado.aplicado} de Daño a ${escapar(objetivo.name)} (Salud: ${resultado.salud})`;
    });
  }
}

/**
 * Mendacium Charisma (v0.15.0): botones «Robar carta (Empatía)» y «Elegir carta (Promesa)».
 * (v0.16.0) También «Descartar la primera carta del Mazo» (Visión del futuro, Alta Scentia).
 * (v0.17.0) También «Ojo por ojo» y «Preservación espiritual» (Potens Mystica).
 * (v0.18.0) También «Quemar Mártir» (Custodio).
 * (v0.19.0) También «Visto» y «No visto» (Ilusionista).
 * Solo los ve y usa el propietario del Actor indicado en `data-actor-uuid`; cada mensaje se
 * usa una sola vez por Actor (`flags.cartas-y-dados.ultimaEmpatia` / `ultimaPromesa`).
 * @param {ChatMessage} message
 * @param {HTMLElement} html
 */
function activarBotonesMendacium(message, html) {
  const botones = [
    { selector: ".cyd-btn-empatia", flag: "ultimaEmpatia",
      usar: (actor, b) => actor.usarEmpatia(b.dataset.origen ?? "") },
    { selector: ".cyd-btn-promesa", flag: "ultimaPromesa",
      usar: (actor, b) => actor.elegirCartaPromesa(Number(b.dataset.x) || 0, b.dataset.origen ?? "") },
    // (v0.16.0) Alta Scentia · Visión del futuro: descartar la primera carta del Mazo tras la tirada.
    { selector: ".cyd-btn-vision-futuro", flag: "ultimaVisionFuturo",
      usar: actor => actor.descartarPrimeraCartaMazo() },
    // (v0.17.0) Potens Mystica · Ojo por ojo y Preservación espiritual tras quemar una carta MIST.
    { selector: ".cyd-btn-ojo-por-ojo", flag: "ultimaOjoPorOjo",
      usar: (actor, b) => actor.usarOjoPorOjo(Number(b.dataset.valor) || 0) },
    { selector: ".cyd-btn-preservacion", flag: "ultimaPreservacion",
      usar: (actor, b) => actor.usarPreservacionEspiritual(b.dataset.cartaId) },
    // (v0.18.0) Fortis Corpore · Custodio: quemar Mártir con una carta CONS tras recibir daño.
    { selector: ".cyd-btn-quemar-martir", flag: "ultimoMartir",
      usar: actor => actor.quemarMartir() },
    // (v0.19.0) Alta Scentia · Ilusionista: Visto y No visto tras una acción.
    { selector: ".cyd-btn-visto", flag: "ultimoVisto",
      usar: (actor, b) => actor.usarVisto(b.dataset.sourceId ?? "", b.dataset.nombre ?? "") },
    { selector: ".cyd-btn-no-visto", flag: "ultimoNoVisto",
      usar: actor => actor.usarNoVisto() },
    // (v0.22.0) Mendacium Charisma · Invocador: Saciar estímulo (la invocación usa una carta al azar + X).
    { selector: ".cyd-btn-saciar", flag: "ultimoSaciar",
      usar: (actor, b) => actor.usarSaciarEstimulo(Number(b.dataset.x) || 0) }
  ];
  for (const { selector, flag, usar } of botones) {
    for (const boton of html.querySelectorAll(selector)) {
      const actor = fromUuidSync(boton.dataset.actorUuid);
      if (!actor?.isOwner) {
        boton.remove();
        continue;
      }
      if (actor.getFlag("cartas-y-dados", flag) === message.id) {
        boton.disabled = true;
        continue;
      }
      boton.addEventListener("click", async ev => {
        ev.preventDefault();
        boton.disabled = true;
        const hecho = await usar(actor, boton);
        if (hecho) await actor.setFlag("cartas-y-dados", flag, message.id);
        else boton.disabled = false;
      });
    }
  }
}

/* -------------------------------------------------------------------------- */
/*  Abalorio Empatía: aviso cuando un personaje quema una carta (v0.15.0)     */
/* -------------------------------------------------------------------------- */

/** Temporizadores por Actor que quema: varias cartas quemadas a la vez generan un solo aviso. */
const temporizadoresEmpatia = new Map();

/**
 * Cuando el usuario actual crea una carta en la pila de Quemadas de un personaje, avisa (susurro a
 * sus dueños y al Master) a los demás personajes con el abalorio Empatía En Juego, con un botón
 * para robar una carta.
 */
Hooks.on("createCard", (carta, opciones, userId) => {
  if (userId !== game.user.id) return;
  // (v0.22.1) Traslado de cartas ya quemadas (migración de las Quemadas de una invocación): no es una quema.
  if (opciones?.cydMigracion) return;
  const pila = carta.parent;
  if (!(pila instanceof Cards)) return;
  const quemador = game.actors.find(a => a.type === "personaje" && a.system.pilas?.quemadasId === pila.id);
  if (!quemador) return;
  // (v0.17.0) Potens Mystica: Ojo por ojo / Preservación espiritual al quemar una carta MIST.
  quemador.avisarQuemaMisticismo?.(carta)
    ?.catch(error => console.error("[Cartas y Dados] Error en el aviso de carta MIST quemada", error));
  clearTimeout(temporizadoresEmpatia.get(quemador.id));
  temporizadoresEmpatia.set(quemador.id, setTimeout(() => {
    temporizadoresEmpatia.delete(quemador.id);
    avisarEmpatia(quemador);
  }, 250));
});

/**
 * Publica el aviso de Empatía para cada aliado de `quemador` con el abalorio En Juego.
 * @param {Actor} quemador - Personaje que ha quemado una o varias cartas.
 * @returns {Promise<void>}
 */
async function avisarEmpatia(quemador) {
  const escapar = foundry.utils.escapeHTML;
  const empaticos = quemador.aliadosPosibles?.().filter(a => a.abaloriosActivos?.().has("empatia")) ?? [];
  for (const aliado of empaticos) {
    const destinatarios = game.users.filter(u => u.isGM || aliado.testUserPermission(u, "OWNER")).map(u => u.id);
    await ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor: aliado }),
      whisper: destinatarios,
      content: `
        <div class="cyd-chat-aviso"><i class="fa-solid fa-heart"></i><p><strong>${escapar(quemador.name)}</strong> ha quemado una carta: <strong>${escapar(aliado.name)}</strong> puede robar una carta (Empatía, una vez por turno).</p></div>
        <button type="button" class="cyd-btn-empatia" data-actor-uuid="${aliado.uuid}" data-origen="${escapar(quemador.name)}">
          <i class="fa-solid fa-heart"></i> Robar carta (Empatía)
        </button>`
    });
  }
}

/* -------------------------------------------------------------------------- */
/*  Rasgos raciales: visión en la oscuridad al asignar la raza (v0.13.0)      */
/* -------------------------------------------------------------------------- */

Hooks.on("createItem", (item, _opciones, userId) => {
  if (userId !== game.user.id || item.type !== "raza" || !(item.parent instanceof Actor)) return;
  item.parent._aplicarVisionRacial?.();
});

Hooks.on("updateItem", (item, cambios, _opciones, userId) => {
  if (userId !== game.user.id || item.type !== "raza" || !(item.parent instanceof Actor)) return;
  if (!("name" in cambios) && cambios.system?.claveRaza === undefined) return;
  item.parent._aplicarVisionRacial?.();
});

/* -------------------------------------------------------------------------- */
/*  Reactividad en Tiempo Real entre Pilas de Cartas, Fichas y Panel GM       */
/* -------------------------------------------------------------------------- */

function refrescarHojasVinculadasAPila(documentoCardOCards) {
  const pilaId = documentoCardOCards instanceof Cards
    ? documentoCardOCards.id
    : documentoCardOCards.parent?.id;

  if (!pilaId) return;

  for (const actor of game.actors) {
    const idsPilasActor = Object.values(actor.system.pilas ?? {});
    if (idsPilasActor.includes(pilaId)) {
      // CRUCIAL: Recalcular datos derivados del Actor (ej. Defensa por Trinkets en juego)
      actor.prepareData();
      if (actor.sheet?.rendered) {
        actor.sheet.render();
      }
    }
  }

  if (PanelMasterApp.instancia?.rendered) {
    PanelMasterApp.instancia.render();
  }
}

Hooks.on("updateCards", refrescarHojasVinculadasAPila);
Hooks.on("createCard", refrescarHojasVinculadasAPila);
Hooks.on("updateCard", refrescarHojasVinculadasAPila);
Hooks.on("deleteCard", refrescarHojasVinculadasAPila);

Hooks.on("updateActor", () => {
  if (PanelMasterApp.instancia?.rendered) {
    PanelMasterApp.instancia.render();
  }
});
/* -------------------------------------------------------------------------- */
/*  AGOTAMIENTO (v0.12.0)                                                     */
/* -------------------------------------------------------------------------- */

/**
 * Antes de actualizar un Actor: si cambia `system.cansancio.value` (Agotamiento), lo acota a
 * 0..AGOTAMIENTO_MAXIMO y guarda el nivel anterior en `options` para `updateActor`.
 * Cubre cualquier origen del cambio (ficha, Panel del Master, mazo agotado, automatizaciones).
 */
Hooks.on("preUpdateActor", (actor, changes, options) => {
  const nuevo = foundry.utils.getProperty(changes, "system.cansancio.value");
  if (nuevo === undefined) return;
  foundry.utils.setProperty(changes, "system.cansancio.value", SistemaActor.limitarAgotamiento(nuevo));
  options.cydAgotamientoAnterior = Number(actor.system.cansancio?.value) || 0;
});

/**
 * Tras actualizar un Actor: si su Agotamiento cambió, aplica las consecuencias
 * (`SistemaActor#_alCambiarAgotamiento`) solo en el cliente que hizo el cambio,
 * para que no se dupliquen mensajes ni diálogos.
 */
Hooks.on("updateActor", (actor, changes, options, userId) => {
  if (userId !== game.user.id || options.cydAgotamientoAnterior === undefined) return;
  const nuevo = Number(actor.system.cansancio?.value) || 0;
  if (nuevo === options.cydAgotamientoAnterior) return;
  actor._alCambiarAgotamiento(options.cydAgotamientoAnterior, nuevo)
    .catch(error => console.error("[Cartas y Dados] Error aplicando consecuencias de Agotamiento", error));
});

/* -------------------------------------------------------------------------- */
/*  MUERTE POR SALUD 0 (v0.17.1)                                              */
/* -------------------------------------------------------------------------- */

/**
 * Tras actualizar un Actor (PJ o PNJ, también Actores sintéticos de Tokens no vinculados):
 * si cambió `system.salud.value`, sincroniza el estado de derrota de Foundry
 * (`CONFIG.specialStatusEffects.DEFEATED`, "dead" por defecto) con la Salud:
 * - Salud ≤ 0 → aplica el estado (superpuesto al Token). El Combatiente queda derrotado
 *   (`Combatant#isDefeated` lo lee de los estados del Actor).
 * - Salud > 0 → lo retira, salvo que el Actor esté muerto por Agotamiento 8 o (v0.21.0) haya
 *   caído con Nivel de peligro 10+ (`flags.cartas-y-dados.muertePermanente`: no vuelve a la vida).
 * Solo en el cliente que hizo el cambio, para no duplicar la operación.
 */
Hooks.on("updateActor", (actor, changes, options, userId) => {
  if (userId !== game.user.id) return;
  if (foundry.utils.getProperty(changes, "system.salud.value") === undefined) return;
  if (!["personaje", "pnj"].includes(actor.type)) return;

  const estadoMuerte = CONFIG.specialStatusEffects?.DEFEATED ?? "dead";
  const salud = Number(actor.system.salud?.value) || 0;
  const muerto = actor.statuses?.has(estadoMuerte) ?? false;
  const muertePermanente = Boolean(actor.getFlag("cartas-y-dados", "muertePermanente"));
  let activar = null;
  if (salud <= 0 && !muerto) activar = true;
  else if (salud > 0 && muerto && !actor.system.agotamiento?.muerto && !muertePermanente) activar = false;

  // (v0.21.0) Nivel de peligro 10: caer a 0 de Salud es muerte permanente.
  if (salud <= 0 && !muertePermanente && efectosPeligro().muertePermanente) {
    actor.setFlag("cartas-y-dados", "muertePermanente", true)
      .then(() => ChatMessage.create({
        speaker: ChatMessage.getSpeaker({ actor }),
        content: `<div class="cyd-alerta-cansancio cyd-alerta-peligro"><h4><i class="fa-solid fa-skull"></i> Muerte permanente</h4><p><strong>${foundry.utils.escapeHTML(actor.name)}</strong> cae a 0 de Salud con Nivel de peligro 10 o más: su esencia se pierde en un torbellino de magia caótica y no puede volver a la vida por ningún medio.</p></div>`
      }))
      .catch(error => console.warn("[Cartas y Dados] No se pudo marcar la muerte permanente", error));
  }
  if (activar === null) return;

  actor.toggleStatusEffect(estadoMuerte, { active: activar, overlay: true })
    .catch(error => console.warn("[Cartas y Dados] No se pudo sincronizar el estado de muerte con la Salud", error));
});
