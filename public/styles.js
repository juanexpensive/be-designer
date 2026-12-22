import {
  $,
  state,
  canvas,
  describe,
  node,
  toast,
  clip,
  button,
} from "./board.js";
import { position } from "./view.js";
import { aim, ask, where } from "./agent.js";
import { focusBox, hideBox, targetOf } from "./selection.js";
import { edit } from "./editor.js";

const panels = ["notes", "style", "agent"];
function tab(name) {
  for (const t of panels) {
    $("tab-" + t).setAttribute("aria-selected", t === name);
    $("panel-" + t).hidden = t !== name;
  }
}
for (const t of panels) $("tab-" + t).onclick = () => tab(t);
function send(message) {
  state.frame?.contentWindow?.postMessage(message, "*");
}
function outline() {
  const mark = canvas.querySelector(".picked");
  if (!mark) return;
  const b = state.picked && state.boxes?.[state.picked.index];
  mark.hidden = !b;
  if (b) position(mark, b.bounds);
}
const names = {
  text: "Texto",
  color: "Color del texto",
  backgroundColor: "Fondo",
  fontSize: "Tama\u00f1o de letra",
  fontWeight: "Peso",
  lineHeight: "Interlineado",
  padding: "Relleno",
  margin: "Margen",
  borderRadius: "Radio",
  gap: "Hueco",
  width: "Ancho",
  height: "Alto",
  opacity: "Opacidad",
};
const isTransparent = (value) => {
  if (String(value).trim() === "transparent") return true;
  const m = String(value).match(/[\d.]+/g);
  return m?.length === 4 && +m[3] === 0;
};
const hex = (value) => {
  if (isTransparent(value)) return "#ffffff";
  const str = String(value).trim();
  if (/^#[0-9a-f]{6}$/i.test(str)) return str.toLowerCase();
  if (/^#[0-9a-f]{3}$/i.test(str))
    return (
      "#" +
      str
        .slice(1)
        .split("")
        .map((c) => c + c)
        .join("")
        .toLowerCase()
    );
  const m = str.match(/[\d.]+/g);
  return m?.length >= 3
    ? "#" +
        m
          .slice(0, 3)
          .map((n) => Math.round(+n).toString(16).padStart(2, "0"))
          .join("")
    : "#000000";
};
const formatValue = (key, value) => {
  if (/color/i.test(key)) {
    if (isTransparent(value)) return "transparent";
    const m = String(value).match(/^rgb\(\s*(\d+),\s*(\d+),\s*(\d+)\s*\)$/);
    if (m) return hex(value);
  }
  const px = String(value).match(/^(\d+\.\d+)px$/);
  if (px) return Math.round(Number(px[1])) + "px";
  return value;
};
function countChanges() {
  if (!state.picked?.style) return 0;
  let n = Object.keys(state.picked.style).filter(
    (k) => state.picked.style[k] !== state.picked.original[k],
  ).length;
  if (state.picked.text !== state.picked.originalText) n++;
  return n;
}
function syncStyleButtons() {
  const n = countChanges();
  $("style-apply").textContent = n
    ? "Aplicar al c\u00f3digo (" + n + ")"
    : "Aplicar al c\u00f3digo";
  $("style-reset").disabled = !n;
}
function pick(index) {
  if (state.picked && index !== state.picked.index && state.picked.changed) {
    send({ reset: true });
    if (countChanges()) toast("Cambios de estilo descartados");
  }
  state.picked = index == null ? null : { index, element: state.boxes[index] };
  $("inspector").hidden = !state.picked;
  $("style-empty").hidden = !!state.picked;
  if (state.picked) {
    $("style-target").textContent = describe(state.picked.element);
    aim(state.picked.element);
    send({ inspect: index });
    tab("style");
  } else send({ release: true });
  outline();
  markLayer();
}
function inspected(data) {
  if (!state.picked || data.index !== state.picked.index) return;
  const formatMap = (obj) =>
    Object.fromEntries(
      Object.entries(obj || {}).map(([k, v]) => [k, formatValue(k, v)]),
    );
  const style = formatMap(data.style);
  const original = formatMap(data.original || data.style);
  Object.assign(state.picked, data, { style, original });
  const fields = $("fields");
  fields.replaceChildren();
  for (const [key, label] of Object.entries(names)) {
    const value = key === "text" ? data.text : state.picked.style[key];
    if (value == null) continue;
    const id = "f-" + key;
    const input = Object.assign(node("input"), {
      id,
      value,
      autocomplete: "off",
    });
    const row = node("div", "", "field");
    row.append(Object.assign(node("label", label), { htmlFor: id }), input);
    const update = (v) => {
      state.picked.changed = true;
      if (key === "text") state.picked.text = v;
      else state.picked.style[key] = v;
      send({ edit: { index: state.picked.index, property: key, value: v } });
      syncStyleButtons();
    };
    if (key !== "text") {
      const list = node("datalist");
      list.id = id + "-tokens";
      for (const [name, value] of Object.entries(data.tokens || {})) {
        if (
          CSS.supports(
            key.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase()),
            value,
          )
        )
          list.append(new Option(value, "var(" + name + ")"));
      }
      if (list.children.length) {
        input.setAttribute("list", list.id);
        row.append(list);
      }
      input.onkeydown = (e) => {
        if (!["ArrowUp", "ArrowDown"].includes(e.key)) return;
        const m = input.value.match(/^(-?[\d.]+)([a-z%]*)$/i);
        if (!m) return;
        e.preventDefault();
        const delta =
          (e.key === "ArrowUp" ? 1 : -1) *
          (e.shiftKey ? 10 : 1) *
          (key === "opacity" ? 0.01 : 1);
        input.value = Number((Number(m[1]) + delta).toFixed(3)) + m[2];
        update(input.value);
      };
    }
    input.onchange = () => {
      update(input.value);
      if (swatch) {
        const empty = isTransparent(input.value);
        swatch.classList.toggle("transparent", empty);
        swatch.value = hex(input.value);
      }
    };
    let swatch;
    if (/color/i.test(key)) {
      swatch = Object.assign(node("input"), {
        type: "color",
        value: hex(value),
      });
      swatch.classList.toggle("transparent", isTransparent(value));
      swatch.title = isTransparent(value) ? "Transparente" : label;
      swatch.setAttribute("aria-label", label);
      swatch.oninput = () => {
        swatch.classList.remove("transparent");
        input.value = swatch.value;
        update(swatch.value);
      };
      row.append(swatch);
    }
    fields.append(row);
  }
  syncStyleButtons();
}
$("style-reset").onclick = () => {
  send({ reset: true });
  const index = state.picked?.index;
  state.picked = null;
  if (index != null) pick(index);
};
$("style-apply").onclick = () => {
  if (!state.picked?.style) return;
  const lines = Object.keys(state.picked.style)
    .filter((k) => state.picked.style[k] !== state.picked.original[k])
    .map(
      (k) =>
        "- " +
        k +
        ": " +
        state.picked.original[k] +
        " -> " +
        state.picked.style[k].replace(
          /^var\(--(theme|spacing|radius)-([\w]+)\)$/,
          (value, group, name) =>
            state.round.web ? value : group + "." + name,
        ),
    );
  if (state.picked.text !== state.picked.originalText)
    lines.push(
      '- texto: "' +
        state.picked.originalText +
        '" -> "' +
        state.picked.text +
        '"',
    );
  if (!lines.length) return toast("No has cambiado ning\u00fan valor");
  ask(
    "Aplica en el codigo estos cambios que he probado en vivo sobre " +
      describe(state.picked.element) +
      ":\n" +
      lines.join("\n") +
      "\n" +
      where() +
      (state.screen.scale > 1
        ? "\nLa vista usa letra " +
          state.screen.scale +
          ": los tamanos de fuente medidos ya estan multiplicados por " +
          state.screen.scale +
          "."
        : "") +
      "\nLos valores son los calculados por el navegador; usa el token o estilo del proyecto equivalente si existe.",
  );
};
function markLayer() {
  for (const el of $("layers").children)
    el.classList.toggle(
      "active",
      el.dataset.index === String(state.picked?.index),
    );
}
function filterLayers() {
  const q = ($("layer-filter")?.value || "").trim().toLowerCase();
  for (const el of $("layers").children)
    el.hidden = !!q && !el.textContent.toLowerCase().includes(q);
}
$("layer-filter").oninput = filterLayers;
function layers() {
  $("layers-box").hidden = !state.boxes?.length;
  if (!state.boxes?.length) return;
  const key = state.boxes
    .map((b) => b.parent + ":" + (b.source?.line ?? "") + clip(b.text, 40))
    .join();
  if (key === state.layerKey) return;
  state.layerKey = key;
  $("layer-count").textContent = state.boxes.length;
  const depth = [];
  $("layers").replaceChildren(
    ...state.boxes.map((b, i) => {
      depth[i] = b.parent == null ? 0 : depth[b.parent] + 1;
      const row = button("", () => layer(i));
      row.dataset.index = i;
      row.style.paddingLeft = 8 + Math.min(depth[i], 14) * 10 + "px";
      row.append(
        node("span", b.source?.component || b.role || b.class || "Elemento"),
        node("small", clip(b.text || b.description, 40)),
      );
      row.onpointerenter = () => focusBox(i, false);
      row.onpointerleave = hideBox;
      return row;
    }),
  );
  markLayer();
  filterLayers();
}
function layer(i) {
  if (state.tool === "style") return pick(i);
  focusBox(i);
  edit(state.round, targetOf(i));
}
export { inspected, pick, outline, layers, tab };
