import {
  state,
  dialog,
  $,
  locationOf,
  canvas,
  viewer,
  toast,
  applied,
  request,
  isPending,
  undoable,
  isOpen,
  kbd,
  button,
  node,
} from "./board.js";
import { focusNote, paint, listOf } from "./notes.js";
import { position } from "./view.js";
import { childOf, targetOf, boxOf } from "./selection.js";
import { stopVoice } from "./voice.js";
import { parts } from "./commands.js";
import { apply } from "./agent.js";

function complete(n) {
  const element = state.boxes[n.index] || null;
  const parents = [];
  for (let e = element; e?.parent != null; e = state.boxes[e.parent]) {
    const { trace, ...rest } = state.boxes[e.parent];
    parents.push(rest);
  }
  return {
    ...n,
    element,
    parents,
    offset: state.offset,
    ...(state.round.web
      ? { url: state.href[state.screen.key] || state.screen.url }
      : {}),
  };
}
function edit(r, n) {
  if (r.live && !n.id && !state.boxes?.length) return;
  if (dialog.open) commitDraft();
  compose({ r, n: n.id ? n : complete(n), text: n.text || "" });
}
function compose(next) {
  state.draft = next;
  const { r, n } = state.draft;
  $("issue").textContent = "";
  $("source").textContent =
    (n.id ? "Nota " + n.id + " / " : "") +
    (locationOf(n.element?.source) ||
      n.element?.selector ||
      n.element?.role ||
      "Zona libre");
  $("text").value = state.draft.text;
  $("quick").hidden = !!n.id;
  if (!dialog.open) dialog.show();
  if (r === state.round && n.id) focusNote(r, n.id);
  anchor();
  $("text").focus({ preventScroll: true });
}
function anchor() {
  const aimed = canvas.lastElementChild?.querySelector(".aimed");
  if (aimed) aimed.hidden = !dialog.open || !!state.draft?.n.id;
  if (!dialog.open) return;
  if (aimed && !aimed.hidden) position(aimed, state.draft.n.bounds);
  const pin = state.pins.find(
    (p) =>
      p.r === state.draft.r && p.n.id === state.draft.n.id && !p.pin.hidden,
  )?.pin;
  const at = (state.draft.n.id ? pin || viewer : aimed).getBoundingClientRect();
  const { offsetWidth: w, offsetHeight: h } = dialog;
  const gap = 14,
    edge = 8,
    area = viewer.getBoundingClientRect();
  const clamp = (v, size, max) =>
    Math.max(edge, Math.min(v, max - size - edge));
  let left = at.right + gap,
    top = at.top - 6;
  if (left + w > area.right && at.left - gap - w >= area.left)
    left = at.left - gap - w;
  else if (left + w > innerWidth - edge) {
    left = at.left;
    top =
      at.bottom + gap + h < innerHeight ? at.bottom + gap : at.top - gap - h;
  }
  dialog.style.left = clamp(left, w, innerWidth) + "px";
  dialog.style.top = clamp(top, h, innerHeight) + "px";
}
function reaim(delta) {
  const { n } = state.draft;
  if (n.id || n.index == null) return;
  const next = delta < 0 ? state.boxes[n.index]?.parent : childOf(n.index);
  if (next == null || next < 0) return;
  compose({
    ...state.draft,
    n: { ...complete(targetOf(next)), targets: n.targets },
    text: $("text").value,
  });
}
function close() {
  stopVoice();
  if (dialog.contains(document.activeElement)) document.activeElement.blur();
  dialog.close();
  anchor();
}
const drafts = [];
function keep(lost, message) {
  drafts.push(lost);
  toast(message, { label: "Recuperar", run: () => recover(lost) });
}
export function recover(
  lost = drafts.findLast(
    (d) => d.r === state.round && d.n.key === state.screen.key,
  ),
) {
  if (!lost || lost.r !== state.round || lost.n.key !== state.screen.key)
    return toast("Vuelve a la vista del borrador para recuperarlo");
  if (dialog.open) return toast("Termina primero la nota abierta");
  if (!drafts.includes(lost)) return;
  drafts.splice(drafts.indexOf(lost), 1);
  $("toast").hidden = true;
  compose(lost);
}
export function hasDraft() {
  return drafts.some(
    (d) => d.r === state.round && d.n.key === state.screen.key,
  );
}
function cancel() {
  const lost = { ...state.draft, text: $("text").value };
  const changed = lost.text.trim() && lost.text !== (lost.n.text || "");
  close();
  if (changed) keep(lost, "Nota sin guardar");
}
$("cancel").onclick = cancel;
function commitDraft(then) {
  const { r, n } = state.draft;
  const text = $("text").value.trim();
  close();
  if (!text || (n.id && text === n.text)) return then && n.id && then(r, n.id);
  const kept = { r, n, text };
  (n.id ? patch(r, n, { text }, "el texto") : add(r, n, text)).then(
    (result) => then?.(r, result.id),
    () => {
      const reopen = () => compose(kept);
      if (dialog.open) keep(kept, "No se pudo guardar una nota");
      else {
        reopen();
        $("issue").textContent = "No se pudo guardar. Revisa el servidor.";
      }
    },
  );
}
function accept(r, result, order) {
  if (order < (applied.get(r.id) || 0)) return;
  applied.set(r.id, order);
  if (r === state.round) state.notes = result.notes;
  else if (r === state.prev) state.older = result.notes;
  else return;
  paint();
}
async function save(r, data) {
  if (r.live && ["add", "recrop"].includes(data.kind)) {
    const note =
      data.kind === "add" ? data : listOf(r).find((n) => n.id === data.id);
    const capture = freeze(note);
    captures.add(capture);
    try {
      data.html = (await capture) ?? null;
    } finally {
      captures.delete(capture);
    }
    if (!data.html && data.kind === "recrop")
      return toast("Vuelve a mostrar la zona original de la nota y reintenta");
  }
  const order = ++state.ticket;
  const result = await request("/notes?r=" + r.id, data);
  accept(r, result, order);
  if (result.notes.some(isPending)) settle(r);
  return result;
}
// La nota ya esta guardada: esto solo espera a que el servidor termine sus recortes.
async function settle(r) {
  const order = ++state.ticket;
  const result = await request("/notes?r=" + r.id + "&wait=1");
  accept(r, result, order);
  return result.notes;
}
function remember(label, r, action) {
  undoable.push({ label, r, action });
  if (undoable.length > 50) undoable.shift();
}
async function undo() {
  const step = undoable.pop();
  if (!step) return toast("Nada que deshacer");
  await save(step.r, step.action);
  toast("Deshecho: " + step.label);
}
const undoAction = { label: "Deshacer", run: undo };
const captures = new Set();
export async function finishCaptures() {
  while (captures.size) await Promise.allSettled([...captures]);
}
function freeze(note) {
  const source = state.frame?.contentWindow;
  if (!source) return;
  return new Promise((resolve) => {
    const freeze = crypto.randomUUID();
    function finish(html) {
      clearTimeout(timer);
      removeEventListener("message", receive);
      resolve(html);
    }
    function receive(e) {
      if (e.source !== source || e.data?.frozen !== freeze) return;
      if (note?.element) {
        const found = state.boxes?.find(
          (b) =>
            b.text === note.element.text &&
            b.selector === note.element.selector &&
            b.occurrence === note.element.occurrence &&
            JSON.stringify(b.source) === JSON.stringify(note.element.source),
        );
        if (
          !found ||
          ["x", "y", "width", "height"].some(
            (k) =>
              Math.abs(
                found.bounds[k] - (note.element.bounds ?? note.bounds)[k],
              ) > 1,
          )
        )
          return finish();
      } else if (Math.abs((note?.offset || 0) - state.offset) > 1)
        return finish();
      finish(e.data.html?.length < 14000000 ? e.data.html : undefined);
    }
    const timer = setTimeout(() => finish(), 2000);
    addEventListener("message", receive);
    source.postMessage({ freeze }, "*");
  });
}
async function add(r, n, text) {
  const result = await save(r, { ...n, kind: "add", text });
  remember("nota " + result.id, r, { kind: "delete", id: result.id });
  return result;
}
async function patch(r, n, fields, label) {
  const before = Object.fromEntries(Object.keys(fields).map((k) => [k, n[k]]));
  const result = await save(r, { kind: "edit", id: n.id, ...fields });
  remember(label + " de la nota " + n.id, r, {
    kind: "edit",
    id: n.id,
    ...before,
  });
  return result;
}
async function shut(r, n, status, message) {
  const active = state.selected?.r === r && state.selected.id === n.id;
  const group = listOf(r).filter(
    (x) => x.key === n.key && isOpen(x) && (!state.reviewOnly || x.review),
  );
  const next = group[group.indexOf(n) + 1] || group[group.indexOf(n) - 1];
  await patch(r, n, { status }, "el estado");
  toast(message, undoAction);
  if (active && next) focusNote(r, next.id);
}
const toggle = (r, n) =>
  isOpen(n)
    ? shut(r, n, "Resuelta", "Nota " + n.id + " resuelta")
    : patch(r, n, { status: "No resuelta" }, "el estado");
const discard = (r, n) =>
  shut(r, n, "Descartada", "Nota " + n.id + " descartada");
async function remove(r, n) {
  await save(r, { kind: "delete", id: n.id });
  remember("borrar la nota " + n.id, r, { kind: "restore", id: n.id });
  toast("Nota " + n.id + " borrada", undoAction);
}
async function move(r, n, delta) {
  const group = listOf(r).filter((x) => x.key === n.key);
  const other = group[group.indexOf(n) + delta];
  if (!other) return;
  const action = { kind: "move", id: n.id, target: other.id };
  await save(r, action);
  remember("el orden", r, action);
}
async function quick(i) {
  if (dialog.open) {
    const text = $("text").value.trim();
    $("text").value = text
      ? text + ", " + state.quicks[i].toLowerCase()
      : state.quicks[i];
    return text ? $("text").focus() : commitDraft();
  }
  if (!state.last || !boxOf() || boxOf().hidden)
    return toast(
      "Se\u00f1ala antes un elemento con el rat\u00f3n o con \u2193",
    );
  const result = await add(state.round, complete(state.last), state.quicks[i]);
  toast("Nota " + result.id + ": " + state.quicks[i], undoAction);
}
function drawQuick() {
  $("quick").replaceChildren(
    kbd("Alt"),
    ...state.quicks.map((text, i) => {
      const chip = button("", () => quick(i));
      chip.type = "button";
      chip.title = parts("Alt+" + (i + 1)).join("+");
      chip.append(node("kbd", i + 1), text);
      return chip;
    }),
  );
}
$("note-form").onsubmit = (e) => {
  e.preventDefault();
  if (!$("text").value.trim()) {
    $("issue").textContent = "Escribe algo o elige una nota r\u00e1pida.";
    return $("text").focus();
  }
  commitDraft(e.submitter?.id === "save-apply" ? apply : undefined);
};
export {
  accept,
  commitDraft,
  anchor,
  toggle,
  save,
  edit,
  move,
  discard,
  remove,
  complete,
  settle,
  quick,
  undo,
  cancel,
  drawQuick,
  reaim,
};
