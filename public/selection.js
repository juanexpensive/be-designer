import { canvas, state, $, locationOf, clip, node, dialog } from "./board.js";
import { position, scrollLive, show, filter, hint } from "./view.js";
import { pick } from "./styles.js";
import { complete, edit } from "./editor.js";

const boxOf = () => canvas.lastElementChild?.querySelector(".box.hover");
function hideBox() {
  state.hover = state.cursor = null;
  const box = boxOf();
  if (box) box.hidden = true;
}
function readout(el, bounds) {
  $("info").textContent = [
    locationOf(el?.source) || el?.role || el?.class,
    clip(el?.text || el?.description, 55),
    Math.round(bounds.width) + " x " + Math.round(bounds.height),
  ]
    .filter(Boolean)
    .join(" / ")
    .slice(0, 135);
}
function targetOf(index) {
  const { bounds } = state.boxes[index];
  return {
    key: state.screen.key,
    index,
    bounds,
    point: {
      x: Math.round(bounds.x + bounds.width / 2),
      y: Math.round(bounds.y + bounds.height / 2),
    },
  };
}
function focusBox(index, scroll = true) {
  const box = boxOf();
  if (!box || !state.boxes[index]) return hideBox();
  state.hover = null;
  state.cursor = index;
  state.last = targetOf(index);
  position(box, state.last.bounds);
  box.hidden = false;
  readout(state.boxes[index], state.last.bounds);
  if (!scroll) return;
  $("announce").textContent =
    index + 1 + " / " + state.boxes.length + " " + $("info").textContent;
  const { y, height } = state.last.bounds;
  if (
    state.round.live &&
    (y < 0 || y + Math.min(height, 80) > state.screen.height)
  )
    scrollLive(state.offset + y - state.screen.height / 3);
  else if (!state.round.live) box.scrollIntoView({ block: "nearest" });
}
function walk(delta) {
  if (!state.boxes?.length) return go(delta);
  const parents = new Set(state.boxes.map((b) => b.parent));
  const from = boxOf()?.hidden ? null : state.last?.index;
  let i = from ?? (delta > 0 ? -1 : state.boxes.length);
  do i += delta;
  while (state.boxes[i] && parents.has(i));
  if (state.boxes[i]) focusBox(i);
}
function climb(delta) {
  const index = boxOf()?.hidden ? null : state.last?.index;
  if (index == null) return walk(1);
  const next = delta < 0 ? state.boxes[index].parent : childOf(index);
  if (next != null && next >= 0) focusBox(next);
}
const childOf = (index) => state.boxes.findIndex((b) => b.parent === index);
function go(delta) {
  if (state.rows.length < 2) return;
  show(
    state.rows[
      (state.rows.indexOf(state.screen) + delta + state.rows.length) %
        state.rows.length
    ],
  );
}
function jump(delta) {
  const order = [...new Set(state.rows.map((s) => s.name))];
  if (order.length < 2) return;
  const name =
    order[
      (order.indexOf(state.screen.name) + delta + order.length) % order.length
    ];
  const group = state.rows.filter((s) => s.name === name);
  show(group.find((s) => s.variant === state.screen.variant) || group[0]);
}
function variant(change) {
  const group = state.round.screens.filter(
    (s) => s.name === state.screen.name && s.part === state.screen.part,
  );
  const next =
    change && state.screen.scale
      ? group.find((s) =>
          ["dark", "scale"].every(
            (k) => (s[k] === state.screen[k]) === (k !== change),
          ),
        )
      : group[(group.indexOf(state.screen) + 1) % group.length];
  if (!next || next === state.screen) return;
  if (!state.rows.includes(next)) {
    $("filter").selectedIndex = 0;
    filter(next.key);
  } else show(next);
}
function bind(fig) {
  for (const cls of ["hover", "picked", "aimed"]) {
    const box = node("div", "", "box " + cls);
    box.hidden = true;
    fig.append(box);
  }
  const box = fig.querySelector(".hover");
  function hit(e) {
    const rect = fig.getBoundingClientRect();
    const x = Math.floor(
        ((e.clientX - rect.x) * state.screen.width) / rect.width,
      ),
      y = Math.floor(
        ((e.clientY - rect.y) * state.screen.height) / rect.height,
      );
    let index = null;
    if (state.tool === "element" || state.tool === "style") {
      for (let i = state.boxes.length - 1; i >= 0; i--) {
        const b = state.boxes[i].bounds;
        if (x >= b.x && x < b.x + b.width && y >= b.y && y < b.y + b.height) {
          index = i;
          break;
        }
      }
      if (e.altKey) index = state.boxes[index]?.parent ?? index;
    }
    const point = { x, y };
    let bounds = state.boxes[index]?.bounds || { x, y, width: 1, height: 1 };
    if (
      state.drag &&
      state.tool !== "style" &&
      (Math.abs(x - state.drag.x) + Math.abs(y - state.drag.y) > 4 ||
        state.tool === "area")
    ) {
      index = null;
      bounds = {
        x: Math.min(state.drag.x, x),
        y: Math.min(state.drag.y, y),
        width: Math.abs(x - state.drag.x) || 1,
        height: Math.abs(y - state.drag.y) || 1,
      };
      point.x = bounds.x + bounds.width / 2;
      point.y = bounds.y + bounds.height / 2;
    }
    readout(state.boxes[index], bounds);
    position(box, bounds);
    box.hidden = false;
    return (state.last = { key: state.screen.key, index, bounds, point });
  }
  fig.onpointermove = (e) => {
    if (state.tool === "use") return;
    // Al desplazar la vista con el teclado llega un movimiento sin que el raton se mueva.
    if (state.cursor != null && !e.movementX && !e.movementY) return;
    state.cursor = null;
    state.hover = (altKey) =>
      hit({ clientX: e.clientX, clientY: e.clientY, altKey });
    hit(e);
  };
  fig.onpointerleave = () => {
    if (state.cursor != null) return;
    hideBox();
    hint();
  };
  fig.onpointerdown = (e) => {
    if (
      e.button ||
      e.target.closest("button") ||
      (state.round.live && !state.boxes.length)
    )
      return;
    e.preventDefault();
    fig.setPointerCapture(e.pointerId);
    state.drag = hit(e).point;
  };
  fig.onpointerup = (e) => {
    if (!state.drag) return;
    const target = hit(e);
    state.drag = null;
    if (state.tool === "style") {
      if (target.index != null) pick(target.index);
    } else if (
      e.shiftKey &&
      dialog.open &&
      !state.draft.n.id &&
      state.draft.r === state.round
    ) {
      const n = state.draft.n;
      if (target.index == null || target.index === n.index) return;
      n.targets ??= [];
      const at = n.targets.findIndex((t) => t.index === target.index);
      if (at < 0) n.targets.push(complete(target));
      else n.targets.splice(at, 1);
      $("source").textContent =
        n.targets.length + 1 + " elementos seleccionados";
      $("text").focus();
    } else edit(state.round, target);
  };
  fig.onpointercancel = () => (state.drag = null);
}
export {
  focusBox,
  hideBox,
  bind,
  childOf,
  targetOf,
  boxOf,
  walk,
  climb,
  go,
  jump,
  variant,
};
