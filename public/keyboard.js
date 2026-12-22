import {
  state,
  $,
  clip,
  isOpen,
  node,
  kbd,
  request,
  toast,
  dialog,
} from "./board.js";
import { show } from "./view.js";
import { focusNote } from "./notes.js";
import { commands } from "./actions.js";
import { search, quickNotes, combo } from "./commands.js";
import { drawQuick, quick, reaim, cancel } from "./editor.js";

const usable = (c) => !!state.screen && (!c.when || c.when());
let results = [],
  active = 0;
function palette() {
  $("query").value = "";
  $("palette").showModal();
  list();
}
function list() {
  const views = state.rows.map((s) => ({
    title: s.name,
    detail: s.variant + (s.part > 1 ? " / " + s.part : ""),
    run: () => show(s),
  }));
  const saved = state.notes.map((n) => ({
    title: "#" + n.id + " " + clip(n.text, 80),
    detail: n.screen + (isOpen(n) ? "" : " / " + n.status),
    run() {
      const row = state.round.screens.find((s) => s.key === n.key);
      if (!row || row === state.screen) return focusNote(state.round, n.id);
      if (!state.rows.includes(row)) $("filter").selectedIndex = 0;
      state.rows = state.rows.includes(row) ? state.rows : state.round.screens;
      show(row, n.id);
    },
  }));
  const actions = commands
    .filter((c) => !c.hidden && c.quick == null && usable(c))
    .map((c) => ({
      title: c.title,
      detail: c.group,
      keys: c.keys,
      run: c.run,
    }));
  results = search([...actions, ...views, ...saved], $("query").value).slice(
    0,
    60,
  );
  active = 0;
  $("results").replaceChildren(
    ...(results.length
      ? results.map((item, i) => {
          const row = node("li");
          row.id = "result-" + i;
          row.setAttribute("role", "option");
          row.append(node("span", item.title), node("small", item.detail));
          if (item.keys) row.append(kbd(item.keys[0]));
          row.onpointermove = () => highlight(i, false);
          row.onclick = () => execute(i);
          return row;
        })
      : [node("li", "Nada coincide con esa b\u00fasqueda", "none")]),
  );
  highlight(0);
}
function highlight(i, scroll = true) {
  if (!results.length)
    return $("query").removeAttribute("aria-activedescendant");
  active = (i + results.length) % results.length;
  for (const [at, row] of [...$("results").children].entries())
    row.setAttribute("aria-selected", at === active);
  $("query").setAttribute("aria-activedescendant", "result-" + active);
  if (scroll)
    $("results").children[active].scrollIntoView({ block: "nearest" });
}
function execute(i) {
  const item = results[i];
  if (!item) return;
  $("palette").close();
  item.run();
}
$("query").oninput = list;
$("query").onkeydown = (e) => {
  if (e.isComposing) return;
  const delta = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  if (delta) highlight(active + delta);
  else if (e.key === "Enter") execute(active);
  else return;
  e.preventDefault();
};
function help() {
  const groups = Object.entries(
    Object.groupBy(
      commands.filter((c) => c.keys && !c.hidden && c.quick == null),
      (c) => c.group,
    ),
  );
  const block = (title, ...items) => {
    const el = node("section");
    el.append(node("h3", title), ...items);
    return el;
  };
  const line = (title, keys) => {
    const el = node("div", "", "shortcut");
    el.append(title.nodeType ? title : node("span", title), kbd(keys));
    return el;
  };
  const letters = node("input");
  letters.type = "checkbox";
  letters.checked = localStorage.letters !== "off";
  letters.onchange = () =>
    (localStorage.letters = letters.checked ? "on" : "off");
  const label = node("label", "Atajos de una letra");
  label.prepend(letters);
  const quickPanel = block(
    "Notas r\u00e1pidas",
    node(
      "p",
      "Se\u00f1ala un elemento y pulsa el n\u00famero. Cambia aqu\u00ed los textos por los tuyos.",
    ),
    ...state.quicks.map((text, i) => {
      const input = Object.assign(node("input"), {
        value: text,
        placeholder: quickNotes[i],
        autocomplete: "off",
      });
      input.setAttribute("aria-label", "Nota r\u00e1pida " + (i + 1));
      input.onchange = () => {
        state.quicks = state.quicks.with(
          i,
          input.value.trim() || quickNotes[i],
        );
        request("/quick", { index: i, text: state.quicks[i] }).catch(() =>
          toast("No se pudo guardar la nota rapida"),
        );
        drawQuick();
      };
      return line(input, String(i + 1));
    }),
  );
  quickPanel.className = "help-quick";
  const grid = node("div", "", "help-grid");
  grid.append(
    block(
      "Al escribir una nota",
      line("Sumar o quitar elementos", "Shift+Clic"),
      line("Guardar", "Enter"),
      line("Guardar y aplicar con el agente", "Ctrl+Enter"),
      line("Otra l\u00ednea", "Shift+Enter"),
      line("A\u00f1adir una nota r\u00e1pida", "Alt+1"),
      line("Apuntar al contenedor", "Alt+ArrowUp"),
      line("Apuntar al contenido", "Alt+ArrowDown"),
      line("Cancelar (se puede recuperar)", "Escape"),
    ),
    ...groups.map(([title, items]) =>
      block(title, ...items.map((c) => line(c.title, c.keys[0]))),
    ),
  );
  $("shortcuts").replaceChildren(label, quickPanel, grid);
  $("help").showModal();
}
$("open-palette").onclick = palette;
$("open-help").onclick = help;
$("help-close").onclick = () => $("help").close();
for (const id of ["palette", "help"])
  $(id).onclick = (e) => {
    if (e.target === $(id)) $(id).close();
  };
function composerKey(e, keys) {
  const digit = keys.match(/^Alt\+([1-9])$/)?.[1];
  if (digit && !state.draft.n.id) quick(digit - 1);
  else if (keys === "Alt+ArrowUp") reaim(-1);
  else if (keys === "Alt+ArrowDown") reaim(1);
  else if (keys === "Escape") cancel();
  else if (keys === "Ctrl+Enter") $("note-form").requestSubmit($("save-apply"));
  else if (keys === "Enter" && e.target === $("text"))
    $("note-form").requestSubmit($("save"));
  else return;
  e.preventDefault();
}
window.onkeydown = (e) => {
  if (e.isComposing || document.querySelector("dialog:modal")) return;
  if (e.key === "Alt" && state.hover) {
    e.preventDefault();
    state.hover(true);
  }
  const keys = combo(e);
  if (localStorage.letters === "off" && /^(Shift\+)?[A-Z]$/.test(keys)) return;
  if (dialog.open && dialog.contains(e.target)) return composerKey(e, keys);
  if (e.target.matches("select,input,textarea")) {
    if (keys === "Escape") e.target.blur();
    if (keys !== "Ctrl+K") return;
  }
  if (keys === "Enter" && e.target.closest("button,summary,a")) return;
  const command = commands.find((c) => c.keys?.includes(keys));
  if (!command || !usable(command)) return;
  e.preventDefault();
  if (!e.repeat || command.repeat) command.run();
};
export { palette, help };
