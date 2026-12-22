import { parts, quickNotes } from "./commands.js";
const state = {
  round: undefined,
  prev: undefined,
  screen: undefined,
  prior: undefined,
  rows: [],
  zoom: undefined,
  factor: 1,
  boxes: undefined,
  tool: "element",
  preferred: "element",
  hover: undefined,
  cursor: null,
  notes: [],
  older: [],
  pins: [],
  draft: undefined,
  selected: undefined,
  drag: undefined,
  last: undefined,
  timer: undefined,
  showClosed: false,
  sequence: 0,
  ticket: 0,
  quicks: quickNotes,
  frame: undefined,
  href: {},
  picked: null,
  version: 0,
  offset: 0,
  restoreOffset: 0,
  reviewOnly: false,
  layerKey: "",
  since: 0,
  agentView: null,
  target: null,
};

const $ = (id) => document.getElementById(id);
const node = (tag, text = "", cls = "") =>
  Object.assign(document.createElement(tag), {
    textContent: text,
    className: cls,
  });
const button = (text, action, cls = "") =>
  Object.assign(node("button", text, cls), { onclick: action });
const options = (el, names) =>
  el.replaceChildren(...names.map((name) => new Option(name, name)));
const kbd = (keys) => {
  const group = node("span", "", "keys");
  group.append(...parts(keys).map((k) => node("kbd", k)));
  return group;
};
const icons = {
  done: "m4 12 5 5L20 6",
  reopen: "M4 4v6h6M5 15a8 8 0 1 0 2-8l-3 3",
  edit: "M4 20h4L19 9l-4-4L4 16Z",
  apply: "M13 2 4 14h7l-1 8 9-12h-7Z",
  up: "M12 20V5m-6 6 6-6 6 6",
  down: "M12 4v15m-6-6 6 6 6-6",
  discard: "M5 5l14 14M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z",
  remove: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13",
};
function icon(name, label, action, keys) {
  const el = button("", action, "icon");
  el.innerHTML =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' +
    icons[name] +
    '"/></svg>';
  el.title = label + (keys ? " (" + parts(keys).join("+") + ")" : "");
  el.setAttribute("aria-label", label);
  return el;
}
const dialog = $("note"),
  viewer = $("viewer"),
  canvas = $("canvas"),
  compare = $("compare");
const isOpen = (n) => n.status === "No resuelta";
const isPending = (n) => !n.crop && !n.crop_error;
const applied = new Map(),
  undoable = [];
try {
  const own = JSON.parse(localStorage.quickNotes);
  if (Array.isArray(own)) state.quicks = quickNotes.map((t, i) => own[i] || t);
} catch {}
function toast(msg, action) {
  $("toast").replaceChildren(node("span", msg));
  if (action)
    $("toast").append(
      button(action.label, () => {
        $("toast").hidden = true;
        action.run();
      }),
    );
  $("toast").hidden = false;
  clearTimeout(state.timer);
  state.timer = setTimeout(
    () => ($("toast").hidden = true),
    action ? 7000 : 3200,
  );
}
window.onunhandledrejection = (e) => toast(e.reason.message);
async function request(path, data) {
  const res = await fetch(
    path,
    data
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        }
      : {},
  );
  if (!res.ok)
    throw Error(
      res.status === 409
        ? await res.text()
        : "Error al guardar o leer. Revisa el servidor.",
    );
  return path.startsWith("/md") ? res.text() : res.json();
}
function notice(message) {
  $("notice").textContent = message;
  $("notice").hidden = !message;
}
function failed() {
  notice(
    "No se pudo cargar el tablero. Comprueba el servidor local y recarga la p\u00e1gina.",
  );
  $("notice").append(button("Recargar", () => location.reload()));
  $("info").textContent = "";
}
const {
  project,
  rounds,
  folder,
  quickNotes: custom,
} = await request("/rounds").catch(() => {
  failed();
  return { project: "", rounds: [] };
});
if (custom) state.quicks = quickNotes.map((t, i) => custom[i] || t);
const clip = (value, max) =>
  String(value || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
function describe(el) {
  if (!el) return "";
  const s = el.source;
  return [
    s ? s.component + " en " + s.file + ":" + s.line : el.role || el.class,
    (el.text || el.description) &&
      '"' + clip(el.text || el.description, 80) + '"',
    el.selector || el.resourceId,
    el.trace?.length > 1 &&
      "dentro de " +
        el.trace
          .slice(1, 4)
          .map((t) => t.component + " (" + t.file + ":" + t.line + ")")
          .join(" < "),
  ]
    .filter(Boolean)
    .join(", ");
}
function locationOf(source) {
  return source
    ? source.component + " / " + source.file + ":" + source.line
    : "";
}
export {
  state,
  notice,
  $,
  node,
  request,
  dialog,
  toast,
  project,
  rounds,
  options,
  compare,
  canvas,
  button,
  failed,
  applied,
  viewer,
  isOpen,
  clip,
  icon,
  locationOf,
  isPending,
  undoable,
  kbd,
  describe,
  folder,
};
