import {
  state,
  canvas,
  compare,
  button,
  isOpen,
  $,
  node,
  clip,
  icon,
  locationOf,
  toast,
} from "./board.js";
import { position, scrollLive, show } from "./view.js";
import { toggle, save, edit, move, discard, remove } from "./editor.js";
import { apply } from "./agent.js";
import { tab } from "./styles.js";

// Repintar entre pulsar y soltar cambiaria el boton por otro y se perderia el clic.
let pressed = false,
  late = false;
addEventListener("pointerdown", () => (pressed = true), true);
for (const type of ["pointerup", "pointercancel"])
  addEventListener(
    type,
    () => {
      pressed = false;
      if (late) setTimeout(paint);
    },
    true,
  );
function paint() {
  late = pressed;
  if (pressed || !state.screen || !canvas.children.length) return;
  const held = document.activeElement?.closest?.("article"),
    act = document.activeElement?.dataset.act;
  for (const { pin } of state.pins) pin.remove();
  state.pins = [];
  const open = [],
    closed = [];
  const now = canvas.lastElementChild;
  const layers = [
    ...(compare.selectedIndex
      ? [[state.prev, state.prior, state.older, true]]
      : []),
    [state.round, state.screen, state.notes, false],
  ];
  for (const [r, s, all, before] of layers) {
    const fig = before ? canvas.firstElementChild : now;
    const group = all.filter((n) => n.key === s.key);
    for (const n of group) {
      for (const target of [n, ...(n.targets || [])]) {
        const pin = button(
          n.id,
          () => focusNote(r, n.id),
          "pin" + (before ? " old" : "") + (isOpen(n) ? "" : " closed"),
        );
        pin.title = n.text;
        pin.setAttribute("aria-label", "Nota " + n.id + ". " + n.text);
        fig.append(pin);
        state.pins.push({
          pin,
          n: target === n ? n : { ...target, id: n.id },
          r,
          live: !!r.live,
        });
      }
      (isOpen(n) ? open : closed).push(card(r, n, group, before));
    }
  }
  $("notes").replaceChildren(...open);
  if (closed.length) {
    const box = node("details", "", "closed");
    box.open = state.showClosed || !open.length;
    box.append(node("summary", "Cerradas (" + closed.length + ")"), ...closed);
    box.ontoggle = () => (state.showClosed = box.open);
    $("notes").append(box);
  }
  $("count").textContent = open.length;
  $("empty").hidden = open.length + closed.length > 0;
  const total = state.notes.filter((n) => isOpen(n) && !n.review).length;
  $("pending-text").textContent =
    total === 1 ? "Aplicar 1 nota" : "Aplicar " + (total || "") + " notas";
  $("pending").disabled = !total;
  const names = new Map(state.round.screens.map((s) => [s.key, s.name]));
  const tally = Object.groupBy(state.notes.filter(isOpen), (n) =>
    names.get(n.key),
  );
  for (const el of document.querySelectorAll("nav h3, nav .route-row"))
    el.lastChild.textContent = tally[el.firstChild.textContent]?.length || "";
  place();
  mark();
  if (held)
    $("notes")
      .querySelector(
        '[data-id="' + held.dataset.id + '"] [data-act="' + act + '"]',
      )
      ?.focus({ preventScroll: true });
}
function place() {
  for (const { pin, n, live } of state.pins) {
    let point = {
      x: n.relative.point.x * state.screen.width,
      y: n.relative.point.y * state.screen.height,
    };
    if (live) {
      const source = n.element?.source;
      const matches = source
        ? state.boxes.filter(
            (b) =>
              b.source?.file === source.file &&
              b.source?.component === source.component &&
              b.text === n.element.text,
          )
        : [];
      const sameLine = matches.filter((b) => b.source.line === source.line);
      const candidates = sameLine.length ? sameLine : matches;
      const target =
        candidates.length === 1
          ? candidates[0]
          : candidates.find((b) =>
              n.element.occurrence == null
                ? b === state.boxes[n.index]
                : b.occurrence === n.element.occurrence,
            );
      if (target) {
        const { x, y, width, height } = target.bounds;
        const original = n.element.bounds;
        point = {
          x: x + (width * (n.point.x - original.x)) / original.width,
          y: y + (height * (n.point.y - original.y)) / original.height,
        };
      }
      pin.hidden = source
        ? !target || point.y < 0 || point.y > state.screen.height
        : Math.abs((n.offset || 0) - state.offset) > 1;
    }
    position(pin, point);
    pin.classList.toggle(
      "compact",
      !!n.element && n.bounds.height * state.factor <= 24,
    );
    pin.classList.toggle("reverse", point.x > state.screen.width / 2);
    pin.classList.toggle("below", point.y * state.factor < 40);
  }
}
const extraType = (n) =>
  n.type && n.type !== "No me gusta" ? n.type + ": " : "";
function card(r, n, group, before) {
  const item = node("article", "", isOpen(n) ? "" : "shut");
  item.dataset.id = n.id;
  item.dataset.round = r.id;
  const locate = button("", () => focusNote(r, n.id), "locate");
  locate.dataset.act = "locate";
  locate.setAttribute("aria-label", "Localizar nota " + n.id + ". " + n.text);
  const el = n.element;
  locate.append(
    node("span", n.id, "number" + (before ? " old" : "")),
    node(
      "small",
      (before ? "Antes / " : "") +
        clip(el?.description || el?.text || n.context, 60),
    ),
  );
  const check = icon(
    isOpen(n) ? "done" : "reopen",
    (isOpen(n) ? "Resolver" : "Reabrir") + " nota " + n.id,
    () => toggle(r, n),
    "R",
  );
  check.dataset.act = "check";
  check.classList.add("check");
  const top = node("div", "", "top");
  top.append(locate, check);
  const body = node("p", extraType(n) + n.text);
  body.onclick = () => locate.click();
  item.append(top, body);
  const place =
    locationOf(el?.source) || el?.selector || el?.resourceId || n.sample;
  if (place) {
    const code = node("code", place, "location");
    if (n.sample) {
      const swatch = node("i");
      swatch.style.backgroundColor = n.sample;
      swatch.title = n.sample;
      code.prepend(swatch);
    }
    item.append(code);
  }
  for (const t of n.targets || [])
    item.append(
      node(
        "code",
        locationOf(t.element?.source) || t.element?.selector || t.element?.text,
        "location",
      ),
    );
  if (n.crop) {
    const preview = node("details", "", "crop-box");
    preview.append(
      node("summary", "Ver recorte"),
      Object.assign(node("img"), {
        src: "/crop?r=" + encodeURIComponent(r.id) + "&id=" + n.id,
        alt: "Recorte de la nota " + n.id,
        loading: "lazy",
      }),
    );
    item.append(preview);
  }
  if (n.crop_error) {
    const warn = node("small", "Sin recorte: " + n.crop_error + ". ", "warn");
    warn.append(
      button("Reintentar", () => save(r, { kind: "recrop", id: n.id })),
    );
    item.append(warn);
  }
  if (n.agent_reply) item.append(node("p", n.agent_reply, "reply"));
  if (isOpen(n) && n.review) {
    const row = node("div", "", "review");
    row.append(
      node("strong", "Para revisar"),
      button("Devolver", () => save(r, { kind: "return", id: n.id })),
    );
    item.append(row);
  }
  const actions = node("div", "", "actions");
  for (const [name, label, fn, keys, off] of [
    ["edit", "Editar", () => edit(r, n), "E"],
    ["apply", "Aplicar", () => apply(r, n.id), "A", !isOpen(n)],
    ["up", "Subir", () => move(r, n, -1), "Alt+ArrowUp", group[0] === n],
    ["down", "Bajar", () => move(r, n, 1), "Alt+ArrowDown", group.at(-1) === n],
    ["discard", "Descartar", () => discard(r, n), "X", !isOpen(n)],
    ["remove", "Borrar", () => remove(r, n), "Delete"],
  ]) {
    const action = icon(name, label + " nota " + n.id, fn, keys);
    if (name === "apply") {
      action.classList.add("apply-btn");
      action.append(node("span", "Aplicar"));
    }
    action.dataset.act = name;
    action.disabled = !!off;
    actions.append(action);
  }
  item.append(actions);
  return item;
}
const listOf = (r) =>
  r === state.round ? state.notes : r === state.prev ? state.older : [];
const current = () =>
  state.selected &&
  listOf(state.selected.r).find((n) => n.id === state.selected.id);
function mark() {
  for (const el of $("notes").querySelectorAll("article"))
    el.classList.toggle(
      "active",
      !!state.selected &&
        el.dataset.id === String(state.selected.id) &&
        el.dataset.round === state.selected.r.id,
    );
  for (const p of state.pins)
    p.pin.classList.toggle(
      "active",
      p.r === state.selected?.r && p.n.id === state.selected.id,
    );
}
function focusNote(r, id) {
  state.selected = { r, id };
  tab("notes");
  const n = current();
  if (n && !isOpen(n)) {
    const box = $("notes").querySelector("details");
    if (box) box.open = true;
  }
  mark();
  $("notes")
    .querySelector("article.active")
    ?.scrollIntoView({ block: "nearest" });
  const pin = state.pins.find((p) => p.r === r && p.n.id === id)?.pin;
  if (!pin) return;
  if (r.live && pin.hidden && n) scrollLive(n.offset);
  pin.scrollIntoView({ block: "center", inline: "center" });
}
function step(delta) {
  const all = state.rows.flatMap((s) =>
    state.notes.filter(
      (n) => n.key === s.key && isOpen(n) && (!state.reviewOnly || n.review),
    ),
  );
  if (!all.length) return toast("No quedan notas pendientes");
  const at = all.findIndex(
    (n) => state.selected?.r === state.round && n.id === state.selected.id,
  );
  const here = all.findIndex((n) => n.key === state.screen.key);
  const next =
    at >= 0
      ? all[(at + delta + all.length) % all.length]
      : all[here >= 0 ? here : 0];
  if (next.key === state.screen.key) focusNote(state.round, next.id);
  else
    show(
      state.rows.find((s) => s.key === next.key),
      next.id,
    );
}
export { place, listOf, focusNote, paint, extraType, current, step, mark };
