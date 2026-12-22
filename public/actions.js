import { current, step, mark } from "./notes.js";
import { state, toast, $, canvas, compare, dialog } from "./board.js";
import {
  edit,
  quick,
  undo,
  toggle,
  discard,
  remove,
  move,
  cancel,
  recover,
  hasDraft,
} from "./editor.js";
import { apply, applyAll, act, commit } from "./agent.js";
import { tab } from "./styles.js";
import { copy, scale, rebuild } from "./navigation.js";
import { walk, climb, go, jump, variant, hideBox } from "./selection.js";
import { enabledTool, setTool, theme, hint } from "./view.js";
import { palette, help } from "./keyboard.js";

const chosen = (fn) => () => {
  const n = current();
  if (n) fn(state.selected.r, n);
};
const some = () => !!current();
const live = () => !!state.round?.live;
const commands = [
  {
    group: "Anotar",
    title: "Recuperar borrador",
    keys: ["Ctrl+Shift+Z"],
    when: hasDraft,
    run: () => recover(),
  },
  {
    group: "Repasar notas",
    title: "Solo notas para revisar",
    keys: ["Shift+J"],
    run() {
      state.reviewOnly = !state.reviewOnly;
      toast(state.reviewOnly ? "Solo para revisar" : "Todas las pendientes");
      step(1);
    },
  },
  {
    group: "Anotar",
    title: "Nota en el elemento se\u00f1alado",
    keys: ["N", "Enter"],
    run() {
      const point = {
        x: Math.floor(state.screen.width / 2),
        y: Math.floor(state.screen.height / 2),
      };
      edit(
        state.round,
        state.last || {
          key: state.screen.key,
          index: null,
          point,
          bounds: { ...point, width: 1, height: 1 },
        },
      );
    },
  },
  ...state.quicks.map((_, i) => ({
    quick: i,
    group: "Notas r\u00e1pidas",
    get title() {
      return state.quicks[i];
    },
    keys: [String(i + 1)],
    run: () => quick(i),
  })),
  {
    group: "Anotar",
    title: "Deshacer el \u00faltimo cambio en las notas",
    keys: ["Ctrl+Z"],
    run: undo,
  },
  {
    group: "Repasar notas",
    title: "Nota siguiente",
    keys: ["J"],
    repeat: true,
    run: () => step(1),
  },
  {
    group: "Repasar notas",
    title: "Nota anterior",
    keys: ["K"],
    repeat: true,
    run: () => step(-1),
  },
  {
    group: "Repasar notas",
    title: "Resolver o reabrir",
    keys: ["R"],
    when: some,
    run: chosen(toggle),
  },
  {
    group: "Repasar notas",
    title: "Editar",
    keys: ["E"],
    when: some,
    run: chosen(edit),
  },
  {
    group: "Repasar notas",
    title: "Descartar",
    keys: ["X"],
    when: some,
    run: chosen(discard),
  },
  {
    group: "Repasar notas",
    title: "Borrar",
    keys: ["Delete", "Backspace"],
    when: some,
    run: chosen(remove),
  },
  {
    group: "Repasar notas",
    title: "Subir en la lista",
    keys: ["Alt+ArrowUp"],
    when: some,
    run: chosen((r, n) => move(r, n, -1)),
  },
  {
    group: "Repasar notas",
    title: "Bajar en la lista",
    keys: ["Alt+ArrowDown"],
    when: some,
    run: chosen((r, n) => move(r, n, 1)),
  },
  {
    group: "Agente",
    title: "Aplicar la nota elegida",
    keys: ["A"],
    when: some,
    run: chosen((r, n) => apply(r, n.id)),
  },
  {
    group: "Agente",
    title: "Aplicar todas las pendientes",
    keys: ["Shift+A"],
    run: applyAll,
  },
  {
    group: "Agente",
    title: "Pedir otra cosa al agente",
    keys: ["/"],
    run() {
      tab("agent");
      $("prompt").focus();
    },
  },
  {
    group: "Agente",
    title: "Parar el agente",
    when: () => !!state.agentView?.running,
    run() {
      act({ kind: "stop" });
    },
  },
  {
    group: "Agente",
    title: "Deshacer lo \u00faltimo que hizo el agente",
    when: () => !!state.agentView?.undo && !state.agentView.running,
    run: () => act({ kind: "undo" }),
  },
  {
    group: "Agente",
    title: "Copiar pendientes como prompt",
    keys: ["C"],
    run: copy,
  },
  {
    group: "Agente",
    title: "Commit y push",
    keys: ["G"],
    when: () => !$("commit").disabled,
    run: commit,
  },
  {
    group: "Moverse",
    title: "Elemento siguiente",
    keys: ["ArrowDown"],
    repeat: true,
    run: () => walk(1),
  },
  {
    group: "Moverse",
    title: "Elemento anterior",
    keys: ["ArrowUp"],
    repeat: true,
    run: () => walk(-1),
  },
  {
    group: "Moverse",
    title: "Subir al contenedor",
    keys: ["Shift+ArrowUp"],
    run: () => climb(-1),
  },
  {
    group: "Moverse",
    title: "Entrar en el contenido",
    keys: ["Shift+ArrowDown"],
    run: () => climb(1),
  },
  {
    group: "Moverse",
    title: "Vista siguiente",
    keys: ["ArrowRight"],
    repeat: true,
    run: () => go(1),
  },
  {
    group: "Moverse",
    title: "Vista anterior",
    keys: ["ArrowLeft"],
    repeat: true,
    run: () => go(-1),
  },
  {
    group: "Moverse",
    title: "Pantalla siguiente",
    keys: ["Shift+ArrowRight"],
    run: () => jump(1),
  },
  {
    group: "Moverse",
    title: "Pantalla anterior",
    keys: ["Shift+ArrowLeft"],
    run: () => jump(-1),
  },
  {
    group: "Moverse",
    title: "Cambiar entre claro y oscuro",
    keys: ["D"],
    run: () => variant("dark"),
  },
  {
    group: "Moverse",
    title: "Cambiar el tama\u00f1o de letra",
    keys: ["L"],
    when: () => !!state.screen?.scale,
    run: () => variant("scale"),
  },
  ...[
    ["element", "Se\u00f1alar elementos", "V"],
    ["point", "Marcar un punto", "P"],
    ["area", "Marcar una zona", "Z"],
    ["style", "Cambiar estilos en vivo", "S"],
    ["use", "Usar la app", "U"],
  ].map(([name, title, key]) => ({
    group: "Herramientas",
    title,
    keys: [key],
    when: () => enabledTool(name),
    run: () => setTool(name),
  })),
  {
    group: "Ver",
    title: "Acercar",
    keys: ["+"],
    repeat: true,
    run: () => scale(1.25),
  },
  {
    group: "Ver",
    title: "Alejar",
    keys: ["-"],
    repeat: true,
    run: () => scale(0.8),
  },
  {
    group: "Ver",
    title: "Ajustar a la ventana",
    keys: ["0"],
    run: () => scale(0),
  },
  {
    group: "Ver",
    title: "Solo la vista, sin paneles",
    keys: ["F"],
    run: () => document.querySelector("main").classList.toggle("focus"),
  },
  {
    group: "Ver",
    title: "Ocultar o mostrar pines",
    keys: ["H"],
    run: () => canvas.classList.toggle("bare"),
  },
  {
    group: "Ver",
    title: "Comparar con la ronda anterior",
    keys: ["O"],
    when: () => !live() && !compare.disabled,
    run() {
      compare.selectedIndex = (compare.selectedIndex + 1) % 3;
      compare.onchange();
    },
  },
  {
    group: "Ver",
    title: "Tema del tablero",
    keys: ["T"],
    run: theme,
  },
  {
    group: "Ver",
    title: "Regenerar resumen y recortes",
    when: () => !live(),
    run: rebuild,
  },
  {
    group: "Ver",
    title: "Buscar o ejecutar",
    keys: ["Ctrl+K"],
    run: palette,
  },
  { group: "Ver", title: "Atajos", keys: ["?"], run: help },
  {
    group: "Ver",
    title: "Cancelar o soltar la selecci\u00f3n",
    keys: ["Escape"],
    hidden: true,
    run() {
      if (dialog.open) return cancel();
      if (state.tool === "use" || state.tool === "style")
        return setTool("element");
      state.drag = state.selected = null;
      hideBox();
      mark();
      hint();
    },
  },
];
export { commands };
