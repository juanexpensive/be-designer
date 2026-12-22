import {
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
} from "./board.js";
import { inspected, pick, outline, layers, tab } from "./styles.js";
import { place, listOf, focusNote, paint } from "./notes.js";
import { focusBox, hideBox, bind } from "./selection.js";
import { accept, commitDraft, anchor, finishCaptures } from "./editor.js";

function scrollLive(value) {
  state.frame?.contentWindow?.postMessage({ offset: value }, "*");
}
window.addEventListener("message", (e) => {
  if (!state.frame || e.source !== state.frame.contentWindow) return;
  if (e.data.error) {
    notice("Error al renderizar la vista. " + e.data.error);
    $("info").textContent = "Revisa el componente en el repositorio.";
    return;
  }
  if (e.data.escape) return setTool("element");
  if (e.data.inspected) return inspected(e.data.inspected);
  if (!Array.isArray(e.data.nodes)) return;
  state.boxes = e.data.nodes;
  state.offset = e.data.offset;
  if (state.picked && Number.isInteger(e.data.picked)) {
    if (e.data.picked < 0) pick(null);
    else state.picked.index = e.data.picked;
  }
  if (state.round.web && e.data.href) {
    const path = new URL(e.data.href).pathname;
    const route = state.rows.find((s) => s.name === path);
    if (route && route !== state.screen) {
      state.href[route.key] = e.data.href;
      return show(route);
    }
    state.href[state.screen.key] = e.data.href;
  }
  if (state.restoreOffset && state.boxes.length) {
    const target = state.restoreOffset;
    state.restoreOffset = 0;
    scrollLive(target);
  }
  place();
  if (state.cursor != null) focusBox(state.cursor, false);
  else if (state.hover && !state.drag) state.hover(false);
  outline();
  layers();
  if (state.boxes.length) notice("");
  if (state.boxes.length && !state.hover && state.cursor == null) hint();
});
function mount(fig) {
  state.frame = node("iframe");
  state.frame.title = state.screen.name;
  if (!state.round.web) state.frame.setAttribute("sandbox", "allow-scripts");
  state.frame.width = state.screen.width;
  state.frame.height = state.screen.height;
  state.frame.src = state.round.web
    ? state.href[state.screen.key] || state.screen.url
    : "/view?k=" + state.screen.key + "&v=" + state.version;
  state.restoreOffset = state.offset;
  fig.append(state.frame);
  fig.onwheel = (e) => {
    if (e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    scrollLive(state.offset + e.deltaY / state.factor);
  };
}
async function refresh() {
  try {
    for (const r of [state.round, state.prev].filter(Boolean)) {
      const order = ++state.ticket;
      const result = await request("/notes?r=" + r.id);
      if (JSON.stringify(result.notes) !== JSON.stringify(listOf(r)))
        accept(r, result, order);
    }

    if (state.round?.live && !dialog.open && !state.drag && state.frame) {
      const current = state.frame;
      const v = await request("/revision");
      await finishCaptures();
      if (current !== state.frame) return;
      if (v !== state.version && state.round.live && !dialog.open) {
        state.version = v;
        state.last = null;
        state.boxes = [];
        draw();
        toast("Vista actualizada");
      }
    }
  } catch {
    $("info").textContent =
      "No se pudo actualizar la vista. Revisa la consola del servidor.";
  } finally {
    setTimeout(refresh, 1000);
  }
}
$("project").textContent = project;
$("round").replaceChildren(
  ...rounds.map(
    (r) =>
      new Option(
        r.web
          ? "App web en vivo"
          : r.live
            ? "C\u00f3digo local / datos simulados"
            : r.description + " / " + new Date(r.date).toLocaleString("es"),
        r.id,
      ),
  ),
);
document.documentElement.classList.toggle(
  "dark",
  (localStorage.theme ||
    (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")) ===
    "dark",
);
$("round").hidden = rounds.length < 2;
function theme() {
  localStorage.theme = document.documentElement.classList.toggle("dark")
    ? "dark"
    : "light";
}
$("theme").onclick = theme;
function choose(params) {
  state.round = rounds.find((r) => r.id === $("round").value);
  state.prev = rounds.find((r) => r.id === state.round.previous);
  options($("filter"), [
    "Variantes",
    ...new Set(state.round.screens.map((s) => s.variant)),
  ]);
  $("filter").hidden = $("filter").options.length < 3;
  if (params instanceof URLSearchParams) {
    if (state.round.screens.some((s) => s.variant === params.get("v")))
      $("filter").value = params.get("v");
    filter(params.get("k"));
  } else filter();
}
function filter(desired) {
  state.rows = state.round.screens
    .filter(
      (s) => !$("filter").selectedIndex || s.variant === $("filter").value,
    )
    .sort((a, b) =>
      state.round.live ? a.view - b.view : a.name.localeCompare(b.name, "es"),
    );
  $("total").textContent = new Set(state.rows.map((s) => s.name)).size;
  show(
    state.rows.find((s) => s.key === desired) ||
      state.rows.find(
        (s) => s.name === state.screen?.name && s.part === state.screen.part,
      ) ||
      state.rows[0],
  );
}
async function show(s, focus) {
  const mine = ++state.sequence,
    read = ++state.ticket,
    same = state.screen?.name === s.name;
  if (dialog.open) commitDraft();
  await finishCaptures();
  if (mine !== state.sequence) return;
  state.screen = s;
  notice("Cargando " + s.name + "...");
  const params = new URLSearchParams({ r: state.round.id, k: s.key });
  if ($("filter").selectedIndex) params.set("v", $("filter").value);
  const hash = "#" + params;
  if (location.hash !== hash)
    history[location.hash ? "pushState" : "replaceState"](null, "", hash);
  if (!same) state.offset = 0;
  state.frame = null;
  $("info").textContent = "Cargando...";
  $("empty").querySelector("h3").textContent = state.round.live
    ? "Sin notas en esta vista"
    : "Sin notas en esta captura";
  compare.hidden = !!state.round.live;
  $("live").hidden = !state.round.live;
  $("viewport").hidden = !state.round.live;
  $("route-form").hidden = !state.round.web;
  if (state.round.web) {
    $("route-input").value = (state.href[s.key] || s.url || s.name).replace(
      /^https?:\/\/[^/]+/,
      "",
    );
  }
  if (state.round.live) {
    const val = s.width + "x" + s.height;
    const vp = $("viewport");
    let opt = [...vp.options].find((o) => o.value === val);
    if (!opt) {
      opt = new Option(s.width + "\u00d7" + s.height, val);
      vp.append(opt);
    }
    vp.value = val;
  }
  $("empty").hidden = true;
  $("name").textContent = s.name;
  $("size").textContent = s.width + " \u00d7 " + s.height + " px";
  state.boxes = null;
  state.last = state.selected = state.drag = state.hover = state.cursor = null;
  pick(null);
  state.zoom = 0;
  canvas.replaceChildren();
  const nav = document.querySelector("nav");
  const focused = nav.contains(document.activeElement);
  nav.replaceChildren();
  for (const [name, group] of Object.entries(
    Object.groupBy(state.rows, (s) => s.name),
  )) {
    const singleWeb =
      state.round.web && group.length === 1 && group[0].variant === "web";
    if (singleWeb) {
      const row = group[0];
      const choice = button(
        name,
        () => show(row),
        "route-row" + (row === s ? " active" : ""),
      );
      choice.append(node("span", "", "tally"));
      choice.setAttribute("aria-label", name);
      if (row === s) choice.setAttribute("aria-current", "true");
      nav.append(choice);
      continue;
    }
    const title = node("h3", name);
    title.append(node("span", "", "tally"));
    const list = node("div", "", "variants");
    for (const row of group) {
      const label = row.variant + (row.part > 1 ? " / " + row.part : "");
      const choice = button(
        row.scale
          ? (row.dark ? "\u263e " : "\u2600 ") + row.scale.toFixed(1)
          : label,
        () => show(row),
        row === s ? "active" : "",
      );
      choice.title = label;
      choice.setAttribute("aria-label", name + " / " + label);
      if (row === s) choice.setAttribute("aria-current", "true");
      list.append(choice);
    }
    nav.append(title, list);
  }
  const current = nav.querySelector(".active");
  if (focused && current) current.focus({ preventScroll: true });
  if (current && matchMedia("(min-width:701px)").matches)
    current.scrollIntoView({ block: "nearest" });
  state.prior = state.prev?.screens.find(
    (p) => p.name === s.name && p.variant === s.variant && p.part === s.part,
  );
  compare.disabled = !state.prior;
  compare.selectedIndex = state.prior ? 1 : 0;
  const result = await Promise.all([
    state.round.live
      ? request("/revision")
      : request("/tree?r=" + state.round.id + "&k=" + s.key),
    request("/notes?r=" + state.round.id),
    state.prior ? request("/notes?r=" + state.prev.id) : null,
  ]).catch(() => null);
  if (mine !== state.sequence) return;
  if (!result) {
    failed();
    return;
  }
  const [tree, data, old] = result;
  notice("");
  if (state.round.live) state.version = tree;
  state.boxes = state.round.live ? [] : tree;
  state.layerKey = "";
  layers();
  for (const r of [state.round, state.prev]) if (r) applied.set(r.id, read);
  state.notes = data.notes;
  state.older = old?.notes || [];
  const keep = state.preferred !== "use" && enabledTool(state.preferred);
  setTool(
    keep ? state.preferred : enabledTool("element") ? "element" : "point",
    false,
  );
  draw();
  viewer.scrollTo(0, 0);
  if (focus) focusNote(state.round, focus);
}
const url = (r, s) => "/image?r=" + r.id + "&k=" + s.key;
const percent = (n) => 100 * n + "%";
function position(el, b) {
  Object.assign(el.style, {
    left: percent(b.x / state.screen.width),
    top: percent(b.y / state.screen.height),
  });
  if (b.width)
    Object.assign(el.style, {
      width: percent(b.width / state.screen.width),
      height: percent(b.height / state.screen.height),
    });
}
const enabledTool = (name) =>
  name === "element"
    ? !!(state.round?.live || state.boxes?.length)
    : ["use", "style"].includes(name)
      ? !!state.round?.live
      : true;
function setTool(name, remember = true) {
  if (!enabledTool(name)) return;
  if (remember) state.preferred = name;
  const before = state.tool;
  state.tool = name;
  for (const el of $("tools").children) {
    el.setAttribute("aria-pressed", el.dataset.tool === name);
    el.hidden = !enabledTool(el.dataset.tool);
  }
  canvas.classList.toggle("use", name === "use");
  if (name === "use") hideBox();
  if (before === "use" && name !== "use") {
    state.frame?.blur();
    window.focus();
  }
  if (name === "style") tab("style");
  else if (state.picked) pick(null);
  if (state.screen && state.boxes) hint();
}
for (const el of $("tools").children)
  el.onclick = () => setTool(el.dataset.tool);
$("viewport").onchange = async () => {
  const [w, h] = $("viewport").value.split("x").map(Number);
  $("viewport").blur();
  if (!state.round?.live || !w || !h) return;
  const { round } = await request("/viewport", { width: w, height: h });
  for (const s of state.round.screens) {
    const updated = round.screens.find((x) => x.key === s.key);
    if (updated) {
      s.width = updated.width;
      s.height = updated.height;
    }
  }
  if (state.screen) {
    state.screen.width = w;
    state.screen.height = h;
    $("size").textContent = w + " \u00d7 " + h + " px";
    if (state.frame) {
      state.frame.width = w;
      state.frame.height = h;
    }
    state.zoom = 0;
    fit();
  }
};
$("route-form").onsubmit = async (e) => {
  e.preventDefault();
  if (!state.round?.web) return;
  const routePath = $("route-input").value.trim() || "/";
  const { round, screen } = await request("/route", { path: routePath });
  Object.assign(state.round, round);
  state.rows = state.round.screens;
  $("total").textContent = new Set(state.rows.map((s) => s.name)).size;
  const target =
    state.round.screens.find((s) => s.key === screen.key) ||
    state.round.screens[0];
  if (target) show(target);
};
function hint() {
  $("info").textContent =
    state.tool === "style"
      ? "Pulsa un elemento y cambia sus valores en la pesta\u00f1a Estilo"
      : state.tool === "use"
        ? "Pulsa y desliza como en el m\u00f3vil. Esc vuelve a las notas"
        : (state.round.web
            ? (state.href[state.screen.key] || state.screen.url).replace(
                /^https?:\/\/[^/]+/,
                "",
              )
            : state.round.live
              ? state.screen.file
              : "") +
          (compare.selectedIndex ? "Antes (naranja) / Ahora (azul)" : "");
}
function draw() {
  if (!state.screen || !state.boxes) return;
  hideBox();
  const split = compare.selectedIndex === 1,
    overlay = compare.selectedIndex === 2;
  $("opacity").hidden = !overlay;
  canvas.replaceChildren();
  hint();
  for (const old of split ? [true, false] : [false]) {
    const fig = node("figure");
    const img = (src, cls = "") =>
      Object.assign(node("img", "", cls), {
        src,
        alt: state.screen.name,
        onerror: () =>
          notice(
            "Falta la imagen de " +
              state.screen.name +
              ". Comprueba la carpeta de la ronda.",
          ),
      });
    if (state.round.live) {
      state.boxes = [];
      pick(null);
      $("info").textContent = "Preparando vista local...";
      mount(fig);
    } else
      fig.append(
        img(
          old ? url(state.prev, state.prior) : url(state.round, state.screen),
        ),
      );
    if (!old) {
      if (overlay) {
        const layer = img(url(state.prev, state.prior), "overlay");
        layer.style.opacity = $("opacity").value / 100;
        fig.append(layer);
      }
      bind(fig);
    }
    canvas.append(fig);
  }
  fit();
  paint();
}
function fit() {
  if (!state.screen || !canvas.children.length) return;
  const split = canvas.children.length > 1;
  const best = Math.min(
    1,
    (viewer.clientWidth - 48 - (split ? 20 : 0)) /
      (state.screen.width * (split ? 2 : 1)),
    Math.max(96, viewer.clientHeight - 46) / state.screen.height,
  );
  state.factor = state.zoom || Math.max(0.025, best);
  $("zoom").textContent = Math.round(state.factor * 100) + "%";
  for (const fig of canvas.children) {
    fig.style.width = state.screen.width * state.factor + "px";
    fig.style.height = state.screen.height * state.factor + "px";
  }
  if (state.frame) state.frame.style.transform = "scale(" + state.factor + ")";
  place();
  anchor();
}
export {
  position,
  scrollLive,
  show,
  filter,
  hint,
  choose,
  draw,
  fit,
  enabledTool,
  setTool,
  theme,
  refresh,
};
