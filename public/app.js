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
const types = [
  "No me gusta",
  "Me gusta / mantener",
  "Cambiar a\u2026",
  "Pregunta",
];
const dialog = $("note"),
  viewer = $("viewer"),
  canvas = $("canvas"),
  mode = $("mode"),
  compare = $("compare");
let nextType = 0,
  hover;
let round,
  prev,
  screen,
  prior,
  rows,
  zoom,
  boxes,
  notes = [],
  older = [],
  draft,
  selected,
  drag,
  last,
  timer,
  sequence = 0;
function toast(msg) {
  $("toast").textContent = msg;
  $("toast").hidden = false;
  clearTimeout(timer);
  timer = setTimeout(() => ($("toast").hidden = true), 3200);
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
const { project, rounds, folder } = await request("/rounds").catch(() => {
  failed();
  return { project: "", rounds: [] };
});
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
let frame,
  href = {},
  picked = null,
  version = 0,
  offset = 0,
  restoreOffset = 0;
function locationOf(source) {
  return source
    ? source.component + " / " + source.file + ":" + source.line
    : "";
}
function scrollLive(value) {
  frame?.contentWindow?.postMessage({ offset: value }, "*");
}
window.addEventListener("message", (e) => {
  if (!frame || e.source !== frame.contentWindow) return;
  if (e.data.error) {
    notice("Error al renderizar la vista. " + e.data.error);
    $("info").textContent = "Revisa el componente en el repositorio.";
    return;
  }
  if (e.data.inspected) return inspected(e.data.inspected);
  if (!Array.isArray(e.data.nodes)) return;
  boxes = e.data.nodes;
  offset = e.data.offset;
  if (picked && Number.isInteger(e.data.picked)) {
    if (e.data.picked < 0) pick(null);
    else picked.index = e.data.picked;
  }
  if (round.web && e.data.href) {
    const path = new URL(e.data.href).pathname;
    const route = rows.find((s) => s.name === path);
    if (route && route !== screen) {
      href[route.key] = e.data.href;
      return show(route);
    }
    href[screen.key] = e.data.href;
  }
  if (restoreOffset && boxes.length) {
    const target = restoreOffset;
    restoreOffset = 0;
    scrollLive(target);
  }
  for (const pin of canvas.querySelectorAll(".pin")) {
    const n = notes.find((n) => n.id === Number(pin.textContent));
    if (!n) continue;
    let point = n.point;
    if (n.element?.source) {
      const matches = boxes.filter(
        (b) =>
          b.source?.file === n.element.source.file &&
          b.source?.component === n.element.source.component &&
          b.text === n.element.text,
      );
      const sameLine = matches.filter(
        (b) => b.source?.line === n.element.source.line,
      );
      const candidates = sameLine.length ? sameLine : matches;
      const anchor =
        candidates.length === 1
          ? candidates[0]
          : candidates.find((b) =>
              n.element.occurrence == null
                ? b === boxes[n.index]
                : b.occurrence === n.element.occurrence,
            );
      if (anchor) {
        const { x, y, width, height } = anchor.bounds;
        const original = n.element.bounds;
        point = {
          x: x + (width * (n.point.x - original.x)) / original.width,
          y: y + (height * (n.point.y - original.y)) / original.height,
        };
        position(pin, point);
        pin.classList.toggle(
          "below",
          (point.y * pin.parentElement.clientHeight) / screen.height < 40,
        );
      }
      pin.hidden = !anchor || point.y < 0 || point.y > screen.height;
    } else pin.hidden = Math.abs(Number(pin.dataset.offset) - offset) > 1;
  }
  if (hover && !drag && !dialog.open) hover(false);
  outline();
  layers();
  if (boxes.length) notice("");
  if (boxes.length && !hover) hint();
});
function mount(fig, z) {
  frame = node("iframe");
  frame.title = screen.name;
  if (!round.web) frame.setAttribute("sandbox", "allow-scripts");
  frame.width = screen.width;
  frame.height = screen.height;
  frame.style.transform = "scale(" + z + ")";
  frame.src = round.web
    ? href[screen.key] || screen.url
    : "/view?k=" + screen.key + "&v=" + version;
  restoreOffset = offset;
  fig.append(frame);
  fig.onwheel = (e) => {
    if (e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    scrollLive(offset + e.deltaY / z);
  };
}
async function refresh() {
  try {
    if (round?.live && !dialog.open && !drag && frame) {
      const v = await request("/revision");
      if (v !== version && round.live && !dialog.open) {
        version = v;
        last = null;
        boxes = [];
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
options($("type"), types);
document.documentElement.classList.toggle(
  "dark",
  (localStorage.theme ||
    (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")) ===
    "dark",
);
$("theme").onclick = () =>
  (localStorage.theme = document.documentElement.classList.toggle("dark")
    ? "dark"
    : "light");
function choose(state) {
  round = rounds.find((r) => r.id === $("round").value);
  prev = rounds.find((r) => r.id === round.previous);
  options($("filter"), [
    "Variantes",
    ...new Set(round.screens.map((s) => s.variant)),
  ]);
  if (state instanceof URLSearchParams) {
    if (round.screens.some((s) => s.variant === state.get("v")))
      $("filter").value = state.get("v");
    filter(state.get("k"));
  } else filter();
}
function filter(desired) {
  rows = round.screens
    .filter(
      (s) => !$("filter").selectedIndex || s.variant === $("filter").value,
    )
    .sort((a, b) =>
      round.live ? a.view - b.view : a.name.localeCompare(b.name, "es"),
    );
  $("total").textContent = new Set(rows.map((s) => s.name)).size;
  show(
    rows.find((s) => s.key === desired) ||
      rows.find((s) => s.name === screen?.name && s.part === screen.part) ||
      rows[0],
  );
}
async function show(s) {
  const ticket = ++sequence;
  screen = s;
  notice("Cargando " + s.name + "...");
  $("count").textContent = "";
  const state = new URLSearchParams({ r: round.id, k: s.key });
  if ($("filter").selectedIndex) state.set("v", $("filter").value);
  const hash = "#" + state;
  if (location.hash !== hash)
    history[location.hash ? "pushState" : "replaceState"](null, "", hash);
  offset = 0;
  frame = null;
  $("info").textContent = "Cargando...";
  $("empty").querySelector("h3").textContent = round.live
    ? "Sin notas en esta vista"
    : "Sin notas en esta captura";
  compare.hidden = !!round.live;
  $("live").hidden = !round.live;
  $("empty").hidden = true;
  $("name").textContent = s.name;
  $("size").textContent = s.width + " \u00d7 " + s.height + " px";
  boxes = null;
  last = selected = drag = null;
  pick(null);
  zoom = 0;
  canvas.replaceChildren();
  $("notes").replaceChildren();
  const nav = document.querySelector("nav");
  const focused = nav.contains(document.activeElement);
  nav.replaceChildren();
  for (const [name, group] of Object.entries(
    Object.groupBy(rows, (s) => s.name),
  )) {
    nav.append(node("h3", name));
    for (const row of group) {
      const label = row.variant + (row.part > 1 ? " / " + row.part : "");
      const choice = button(label, () => show(row), row === s ? "active" : "");
      choice.setAttribute("aria-label", name + " / " + label);
      if (row === s) choice.setAttribute("aria-current", "true");
      nav.append(choice);
    }
  }
  const current = nav.querySelector(".active");
  if (focused) current.focus({ preventScroll: true });
  if (matchMedia("(min-width:701px)").matches)
    current.scrollIntoView({ block: "nearest" });
  prior = prev?.screens.find(
    (p) => p.name === s.name && p.variant === s.variant && p.part === s.part,
  );
  compare.disabled = !prior;
  compare.selectedIndex = prior ? 1 : 0;
  const result = await Promise.all([
    round.live
      ? request("/revision")
      : request("/tree?r=" + round.id + "&k=" + s.key),
    request("/notes?r=" + round.id),
    prior ? request("/notes?r=" + prev.id) : null,
  ]).catch(() => null);
  if (ticket !== sequence) return;
  if (!result) {
    failed();
    return;
  }
  const [tree, data, old] = result;
  notice("");
  if (round.live) version = tree;
  boxes = round.live ? [] : tree;
  layerKey = "";
  layers();
  notes = data.notes;
  older = old?.notes || [];
  mode.options[0].disabled = !round.live && !boxes.length;
  mode.selectedIndex = round.live || boxes.length ? 0 : 1;
  mode.options[3].hidden = mode.options[3].disabled = !round.live;
  mode.options[4].hidden = mode.options[4].disabled = !round.live;
  canvas.classList.remove("use");
  draw();
  viewer.scrollTo(0, 0);
}
const url = (r, s) => "/image?r=" + r.id + "&k=" + s.key;
const percent = (n) => 100 * n + "%";
function position(el, b) {
  Object.assign(el.style, {
    left: percent(b.x / screen.width),
    top: percent(b.y / screen.height),
  });
  if (b.width)
    Object.assign(el.style, {
      width: percent(b.width / screen.width),
      height: percent(b.height / screen.height),
    });
}
function hint() {
  if (mode.selectedIndex === 4) {
    $("info").textContent =
      "Estilo: pulsa un elemento y cambia sus valores en la pesta\u00f1a Estilo";
    return;
  }
  if (canvas.classList.contains("use")) {
    $("info").textContent =
      "Usar la app: pulsa y desliza como en el movil  |  Elemento: volver a las notas";
    return;
  }
  $("info").textContent =
    (round.web
      ? (href[screen.key] || screen.url).replace(/^https?:\/\/[^/]+/, "") +
        "  |  "
      : round.live
        ? screen.file + "  |  "
        : "") +
    (compare.selectedIndex ? "Antes (naranja) / Ahora (azul)  |  " : "") +
    (boxes.length ? "Alt: contenedor  |  " : "") +
    "N: nueva nota  |  Flechas: pantalla";
}
function draw() {
  if (!screen || !boxes) return;
  hover = null;
  const split = compare.selectedIndex === 1,
    overlay = compare.selectedIndex === 2;
  $("opacity").hidden = !overlay;
  const fit = Math.min(
    1,
    (viewer.clientWidth - 48 - (split ? 20 : 0)) /
      (screen.width * (split ? 2 : 1)),
    Math.max(96, viewer.clientHeight - 46) / screen.height,
  );
  const z = zoom || Math.max(0.025, fit);
  $("zoom").textContent = Math.round(z * 100) + "%";
  $("zoom").title = "Ajustar a la ventana";
  canvas.replaceChildren();
  $("notes").replaceChildren();
  hint();
  let count = 0;
  for (const old of split ? [true, false] : [false]) {
    const fig = node("figure");
    fig.style.width = screen.width * z + "px";
    fig.style.height = screen.height * z + "px";
    const img = (src, cls = "") =>
      Object.assign(node("img", "", cls), {
        src,
        alt: screen.name,
        onerror: () =>
          notice(
            "Falta la imagen de " +
              screen.name +
              ". Comprueba la carpeta de la ronda.",
          ),
      });
    if (round.live) {
      boxes = [];
      pick(null);
      $("info").textContent = "Preparando vista local...";
      mount(fig, z);
    } else fig.append(img(old ? url(prev, prior) : url(round, screen)));
    if (!old) {
      if (overlay) {
        const layer = img(url(prev, prior), "overlay");
        layer.style.opacity = $("opacity").value / 100;
        fig.append(layer);
      }
      bind(fig);
    }
    canvas.append(fig);
    for (const before of overlay ? [true, false] : [old]) {
      const r = before ? prev : round,
        s = before ? prior : screen;
      for (const n of (before ? older : notes).filter((n) => n.key === s.key)) {
        count++;
        const pin = button(
          n.id,
          () => focusNote(item, pin, r, n),
          "pin" + (before ? " old" : ""),
        );
        pin.classList.toggle(
          "below",
          n.relative.point.y * screen.height * z < 40,
        );
        pin.title = n.text;
        pin.setAttribute("aria-label", "Nota " + n.id + ". " + n.text);

        pin.dataset.offset = n.offset || 0;
        position(pin, {
          x: n.relative.point.x * screen.width,
          y: n.relative.point.y * screen.height,
        });
        fig.append(pin);
        const item = node(
          "article",
          "",
          "" + (selected?.n.id === n.id && selected.r === r ? "active" : ""),
        );
        const locate = button("", () => focusNote(item, pin, r, n), "locate");
        locate.setAttribute(
          "aria-label",
          "Localizar nota " + n.id + ". " + n.text,
        );
        const status = node("select");
        options(status, ["No resuelta", "Resuelta", "Descartada"]);
        status.value = n.status;
        status.setAttribute("aria-label", "Estado " + n.id);
        status.onclick = (e) => e.stopPropagation();
        status.onchange = () =>
          save(r, { kind: "edit", id: n.id, status: status.value });
        locate.append(
          node("span", n.id, "number" + (before ? " old" : "")),
          node("b", (before ? "Antes / " : "") + n.type),
        );
        const body = node("p", n.text);
        body.onclick = () => locate.click();
        item.append(
          locate,
          body,
          node(
            "small",
            n.sample +
              " / " +
              (n.element?.description || n.element?.text || n.context).slice(
                0,
                100,
              ),
          ),
          status,
        );
        if (n.element?.source)
          item.insertBefore(
            node("small", locationOf(n.element.source), "location"),
            status,
          );
        else if (n.element?.selector || n.element?.resourceId)
          item.insertBefore(
            node(
              "code",
              n.element.selector || n.element.resourceId,
              "location",
            ),
            status,
          );
        const swatch = node("i");
        swatch.style.backgroundColor = n.sample;
        item.querySelector("small").prepend(swatch);
        if (n.agent_reply) item.append(node("p", n.agent_reply));
        const actions = node("div", "", "actions");
        item.append(actions);
        const group = (before ? older : notes).filter(
          (note) => note.key === n.key,
        );
        for (const [title, fn] of [
          ["Editar", () => edit(r, n)],
          ["\u2191", () => move(-1)],
          ["\u2193", () => move(1)],
          ["Borrar", () => remove(r, n)],
        ]) {
          const action = button(title, fn);
          const up = title === "\u2191",
            down = title === "\u2193";
          action.disabled =
            (up && group[0] === n) || (down && group.at(-1) === n);
          action.setAttribute(
            "aria-label",
            (up ? "Subir" : down ? "Bajar" : title) + " nota " + n.id,
          );
          actions.append(action);
        }
        function move(delta) {
          const other = group[group.indexOf(n) + delta];
          if (other) save(r, { kind: "move", id: n.id, target: other.id });
        }
        $("notes").append(item);
      }
    }
  }
  $("count").textContent = count;
  $("empty").hidden = count > 0;
}
function focusNote(item, pin, r, n) {
  selected = { r, n };
  document
    .querySelectorAll("article")
    .forEach((el) => el.classList.toggle("active", el === item));
  item.scrollIntoView({ block: "nearest" });
  if (r.live && pin.hidden) scrollLive(n.offset);
  pin.scrollIntoView({ block: "center", inline: "center" });
}
function bind(fig) {
  const box = node("div", "", "box");
  box.hidden = true;
  const mark = node("div", "", "box picked");
  mark.hidden = true;
  fig.append(box, mark);
  function hit(e) {
    const rect = fig.getBoundingClientRect();
    const x = Math.floor(((e.clientX - rect.x) * screen.width) / rect.width),
      y = Math.floor(((e.clientY - rect.y) * screen.height) / rect.height);
    let index = null;
    if (!mode.selectedIndex || mode.selectedIndex === 4) {
      for (let i = boxes.length - 1; i >= 0; i--) {
        const b = boxes[i].bounds;
        if (x >= b.x && x < b.x + b.width && y >= b.y && y < b.y + b.height) {
          index = i;
          break;
        }
      }
      if (e.altKey) index = boxes[index]?.parent ?? index;
    }
    const point = { x, y };
    let bounds = boxes[index]?.bounds || { x, y, width: 1, height: 1 };
    if (
      drag &&
      mode.selectedIndex !== 4 &&
      (Math.abs(x - drag.x) + Math.abs(y - drag.y) > 4 ||
        mode.selectedIndex === 2)
    ) {
      index = null;
      bounds = {
        x: Math.min(drag.x, x),
        y: Math.min(drag.y, y),
        width: Math.abs(x - drag.x) || 1,
        height: Math.abs(y - drag.y) || 1,
      };
      point.x = bounds.x + bounds.width / 2;
      point.y = bounds.y + bounds.height / 2;
    }
    const el = boxes[index];
    $("info").textContent = [
      locationOf(el?.source) || el?.role || el?.class,
      (el?.text || el?.description)?.slice(0, 55),
      Math.round(bounds.width) + " x " + Math.round(bounds.height),
    ]
      .filter(Boolean)
      .join(" / ")
      .slice(0, 135);
    position(box, bounds);
    box.hidden = false;
    return (last = {
      key: screen.key,
      index,
      bounds,
      point,
      source: el?.source,
      anchorText: el?.text,
    });
  }
  fig.onpointermove = (e) => {
    hover = (altKey) => hit({ clientX: e.clientX, clientY: e.clientY, altKey });
    hit(e);
  };
  fig.onpointerleave = () => {
    hover = null;
    box.hidden = true;
    hint();
  };
  fig.onpointerdown = (e) => {
    if (e.button || e.target.closest("button") || (round.live && !boxes.length))
      return;
    fig.setPointerCapture(e.pointerId);
    drag = hit(e).point;
  };
  fig.onpointerup = (e) => {
    if (!drag) return;
    const target = hit(e);
    drag = null;
    if (mode.selectedIndex === 4) {
      if (target.index != null) pick(target.index);
    } else edit(round, target);
  };
  fig.onpointercancel = () => (drag = null);
}
function edit(r, n) {
  if (r.live && !n.id) {
    if (!boxes?.length) return;
    n = {
      ...n,
      version,
      offset,
      ...(round.web ? { url: href[screen.key] || screen.url } : {}),
    };
  }
  $("issue").textContent = "";
  $("source").textContent = locationOf(n.element?.source || n.source);
  draft = { r, n };
  $("heading").textContent = n.id ? "Editar nota " + n.id : "Nueva nota";
  $("type").value = n.type || types[nextType];
  $("text").value = n.text || "";
  dialog.showModal();
  $("text").focus();
}
async function save(r, data) {
  const result = await request("/notes?r=" + r.id, data);
  if (r === round) notes = result.notes;
  else if (r === prev) older = result.notes;
  draw();
  return result;
}
$("note-form").onsubmit = async (e) => {
  e.preventDefault();
  if (!$("text").value.trim()) {
    $("issue").textContent = "Escribe un comentario antes de guardar.";
    $("text").focus();
    return;
  }
  const { r, n } = draft;
  e.submitter.disabled = true;
  try {
    const result = await save(r, {
      ...(n.id ? { id: n.id } : n),
      kind: n.id ? "edit" : "add",
      type: $("type").value,
      text: $("text").value.trim(),
    });
    dialog.close();
    if (e.submitter.id === "save-apply") {
      const saved = n.id
        ? result.notes.find((x) => x.id === n.id)
        : result.notes.reduce((a, b) => (b.id > a.id ? b : a));
      ask(notePrompt(r, saved));
    }
  } catch (error) {
    $("issue").textContent = error.message;
  } finally {
    e.submitter.disabled = false;
  }
};
$("cancel").onclick = () => dialog.close();
function remove(r, n) {
  if (confirm("Borrar nota " + n.id + "?"))
    save(r, { kind: "delete", id: n.id });
}
$("round").onchange = choose;
$("filter").onchange = () => filter();
function restore() {
  const state = new URLSearchParams(location.hash.slice(1));
  const target = rounds.find((r) => r.id === state.get("r")) || rounds[0];
  $("round").value = target.id;
  choose(state);
}
window.onpopstate = () => {
  if (rounds.length) restore();
};
mode.onchange = () => {
  canvas.classList.toggle("use", mode.selectedIndex === 3);
  if (mode.selectedIndex === 4) tab("style");
  else pick(null);
  hint();
};
compare.onchange = () => {
  zoom = 0;
  draw();
};
$("opacity").oninput = () =>
  (document.querySelector(".overlay").style.opacity = $("opacity").value / 100);
function scale(f) {
  zoom = Math.min(
    5,
    Math.max(0.02, (parseInt($("zoom").textContent) / 100) * f),
  );
  draw();
}
$("plus").onclick = () => scale(1.25);
$("minus").onclick = () => scale(0.8);
$("zoom").onclick = () => {
  zoom = 0;
  draw();
};
$("done").onclick = async () => {
  await save(round, { kind: "export" });
  toast(
    "Guardado en " + (round.live ? "live" : "rounds/" + round.id) + "/notes.md",
  );
};
$("copy").onclick = async () => {
  await navigator.clipboard.writeText(
    await request("/md?r=" + round.id + "&pending=1"),
  );
  toast("Resumen copiado");
};
window.onkeyup = (e) => {
  if (e.key === "Alt" && !dialog.open) hover?.(false);
};
const panels = ["notes", "style", "agent"];
function tab(name) {
  for (const t of panels) {
    $("tab-" + t).setAttribute("aria-selected", t === name);
    $("panel-" + t).hidden = t !== name;
  }
}
for (const t of panels) $("tab-" + t).onclick = () => tab(t);
function send(message) {
  frame?.contentWindow?.postMessage(message, "*");
}
function outline() {
  const mark = canvas.querySelector(".picked");
  if (!mark) return;
  const b = picked && boxes?.[picked.index];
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
const hex = (value) => {
  const m = String(value).match(/[\d.]+/g);
  if (m?.length === 4 && +m[3] === 0) return "#ffffff";
  return m?.length >= 3
    ? "#" +
        m
          .slice(0, 3)
          .map((n) => Math.round(+n).toString(16).padStart(2, "0"))
          .join("")
    : "#000000";
};
function pick(index) {
  if (picked && index !== picked.index && picked.changed) send({ reset: true });
  picked = index == null ? null : { index, element: boxes[index] };
  $("inspector").hidden = !picked;
  $("style-empty").hidden = !!picked;
  if (picked) {
    $("style-target").textContent = describe(picked.element);
    aim(picked.element);
    send({ inspect: index });
    tab("style");
  } else send({ release: true });
  outline();
}
function inspected(data) {
  if (!picked || data.index !== picked.index) return;
  Object.assign(picked, data);
  const fields = $("fields");
  fields.replaceChildren();
  for (const [key, label] of Object.entries(names)) {
    const value = key === "text" ? data.text : data.style[key];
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
      picked.changed = true;
      if (key === "text") picked.text = v;
      else picked.style[key] = v;
      send({ edit: { index: picked.index, property: key, value: v } });
    };
    input.onchange = () => {
      update(input.value);
      if (swatch) swatch.value = hex(input.value);
    };
    let swatch;
    if (/color/i.test(key)) {
      swatch = Object.assign(node("input"), {
        type: "color",
        value: hex(value),
      });
      swatch.setAttribute("aria-label", label);
      swatch.oninput = () => {
        input.value = swatch.value;
        update(swatch.value);
      };
      row.append(swatch);
    }
    fields.append(row);
  }
}
$("style-reset").onclick = () => {
  send({ reset: true });
  const index = picked?.index;
  picked = null;
  if (index != null) pick(index);
};
$("style-apply").onclick = () => {
  if (!picked?.style) return;
  const lines = Object.keys(picked.style)
    .filter((k) => picked.style[k] !== picked.original[k])
    .map(
      (k) => "- " + k + ": " + picked.original[k] + " -> " + picked.style[k],
    );
  if (picked.text !== picked.originalText)
    lines.push(
      '- texto: "' + picked.originalText + '" -> "' + picked.text + '"',
    );
  if (!lines.length) return toast("No has cambiado ning\u00fan valor");
  ask(
    "Aplica en el codigo estos cambios que he probado en vivo sobre " +
      describe(picked.element) +
      ":\n" +
      lines.join("\n") +
      "\n" +
      where() +
      (screen.scale > 1
        ? "\nLa vista usa letra " +
          screen.scale +
          ": los tamanos de fuente medidos ya estan multiplicados por " +
          screen.scale +
          "."
        : "") +
      "\nLos valores son los calculados por el navegador; usa el token o estilo del proyecto equivalente si existe.",
  );
};
let layerKey = "";
function layers() {
  $("layers-box").hidden = !boxes?.length;
  if (!boxes?.length) return;
  const key = boxes
    .map((b) => b.parent + ":" + (b.source?.line ?? "") + clip(b.text, 40))
    .join();
  if (key === layerKey) return;
  layerKey = key;
  $("layer-count").textContent = boxes.length;
  const depth = [];
  $("layers").replaceChildren(
    ...boxes.map((b, i) => {
      depth[i] = b.parent == null ? 0 : depth[b.parent] + 1;
      const row = button("", () => layer(i));
      row.style.paddingLeft = 8 + Math.min(depth[i], 14) * 10 + "px";
      row.append(
        node("span", b.role || b.source?.component || b.class || "Elemento"),
        node("small", clip(b.text || b.description, 40)),
      );
      row.onpointerenter = () => {
        const box = canvas.querySelector("figure:last-child .box");
        if (!box) return;
        position(box, b.bounds);
        box.hidden = false;
      };
      return row;
    }),
  );
}
function layer(i) {
  const b = boxes[i];
  if (mode.selectedIndex === 4) return pick(i);
  if (round.live && !boxes.length) return;
  edit(round, {
    key: screen.key,
    index: i,
    bounds: b.bounds,
    point: {
      x: Math.round(b.bounds.x + b.bounds.width / 2),
      y: Math.round(b.bounds.y + b.bounds.height / 2),
    },
    source: b.source,
    anchorText: b.text,
  });
}
function where() {
  return (
    "Pantalla: " +
    screen.name +
    " (" +
    screen.variant +
    ")" +
    (round.web
      ? ", URL " + (href[screen.key] || screen.url)
      : round.live
        ? ", vista " + screen.file
        : "")
  );
}
function notePrompt(r, n) {
  const dir = folder + (r.live ? "live/" : "rounds/" + r.id + "/");
  return (
    "Aplica esta nota de revision y no cambies nada mas.\n#" +
    n.id +
    " [" +
    n.type +
    "] " +
    n.screen +
    " / " +
    n.variant +
    ": " +
    n.text +
    "\nElemento: " +
    (n.element ? describe(n.element) : "zona libre, " + n.context) +
    (n.crop ? "\nRecorte: " + dir + n.crop : "")
  );
}
let since = 0,
  agentView = null,
  target = null;
function aim(el) {
  target = el;
  $("target").hidden = !el;
  $("target").querySelector("small").textContent = el
    ? "Elemento: " + describe(el)
    : "";
}
$("target").querySelector("button").onclick = () => aim(null);
const kinds = {
  user: "T\u00fa",
  plan: "Plan",
  files: "Archivos cambiados",
  error: "Error",
};
function render(v) {
  agentView = v;
  const start = v.total - v.events.length;
  if (v.total < since) {
    $("log").replaceChildren();
    since = 0;
  }
  for (const [i, e] of v.events.entries()) {
    if (start + i < since) continue;
    const item = node("div", "", "event " + e.kind);
    if (kinds[e.kind]) item.append(node("b", kinds[e.kind]));
    item.append(
      node(e.kind === "plan" || e.kind === "files" ? "pre" : "p", e.text),
    );
    $("log").append(item);
    item.scrollIntoView({ block: "nearest" });
  }
  since = Math.max(since, v.total);
  if (!v.total && !$("log").children.length)
    $("log").append(
      node(
        "p",
        "Pide un cambio o selecciona un elemento. El agente edita el c\u00f3digo del proyecto y la vista se actualiza sola.",
        "event intro",
      ),
    );
  if (v.total) $("log").querySelector(".intro")?.remove();
  $("send").textContent = v.running ? "Parar" : "Enviar";
  $("send").classList.toggle("primary", !v.running);
  $("busy").hidden = !v.running;
  $("agent").disabled = v.running;
  $("pending").disabled = v.running || !round;
  $("undo").disabled = v.running || !v.undo;
  $("undo").textContent = v.undo ? "Deshacer (" + v.undo + ")" : "Deshacer";
  $("reset").disabled = v.running || !v.total;
  $("commit").disabled = v.running || !v.git;
}
async function act(data) {
  try {
    render(await request("/agent", { ...data, since }));
    return true;
  } catch (error) {
    toast(error.message);
    return false;
  }
}
async function poll() {
  try {
    render(await request("/agent?since=" + since));
  } catch {}
  setTimeout(poll, agentView?.running ? 700 : 2500);
}
function ask(text) {
  tab("agent");
  return act({ kind: "start", agent: $("agent").value, prompt: text });
}
$("composer").onsubmit = async (e) => {
  e.preventDefault();
  if (agentView?.running) return act({ kind: "stop" });
  const text = $("prompt").value.trim();
  if (!text) return $("prompt").focus();
  const started = await ask(
    [
      text,
      screen && where(),
      target && "Elemento seleccionado: " + describe(target),
    ]
      .filter(Boolean)
      .join("\n"),
  );
  if (started) $("prompt").value = "";
};
$("prompt").onkeydown = (e) => {
  if (e.key === "Enter" && (e.ctrlKey || e.metaKey))
    $("composer").requestSubmit();
};
$("pending").onclick = async () => {
  const md = await request("/md?r=" + round.id + "&pending=1");
  ask(
    "Aplica las notas pendientes de esta revision. Las rutas de los recortes son relativas a " +
      folder +
      (round.live ? "live/" : "rounds/" + round.id + "/") +
      "\n\n" +
      md,
  );
};
$("undo").onclick = () => act({ kind: "undo" });
$("reset").onclick = () => act({ kind: "reset" });
$("commit").onclick = async () => {
  const status = await request("/git");
  if (!status) return toast("La carpeta no es un repositorio git");
  $("branch").textContent = "Rama " + (status.branch || "sin nombre");
  $("changes").replaceChildren(
    ...(status.files.length ? status.files : ["Sin cambios"]).map((f) =>
      node("li", f),
    ),
  );
  $("git-save").disabled = !status.files.length;
  $("git-issue").textContent = "";
  $("git").showModal();
  $("message").focus();
};
$("git-cancel").onclick = () => $("git").close();
$("git-form").onsubmit = async (e) => {
  e.preventDefault();
  $("git-save").disabled = true;
  $("git-issue").textContent = $("push").checked ? "Enviando..." : "";
  try {
    const result = await request("/git", {
      kind: "commit",
      message: $("message").value,
      push: $("push").checked,
    });
    $("git").close();
    $("message").value = "";
    toast(result.message);
  } catch (error) {
    $("git-issue").textContent = error.message;
  } finally {
    $("git-save").disabled = false;
  }
};
window.onkeydown = (e) => {
  if (e.key === "Alt" && !dialog.open && hover) {
    e.preventDefault();
    hover(true);
  }
  if ($("git").open) return;
  if (dialog.open) {
    if (/^[1-4]$/.test(e.key) && (e.altKey || e.target !== $("text"))) {
      $("type").selectedIndex = Number(e.key) - 1;
      e.preventDefault();
    }
    return;
  }
  if (e.key === "Escape") {
    drag = selected = null;
    draw();
    return;
  }
  if (
    !screen ||
    e.ctrlKey ||
    e.metaKey ||
    e.target.matches("select,input,textarea")
  )
    return;
  if (/^[1-4]$/.test(e.key)) {
    nextType = Number(e.key) - 1;
    toast(types[nextType]);
  }
  if (e.key === "Delete" && selected) remove(selected.r, selected.n);
  if (e.key.toLowerCase() === "n") {
    const point = {
      x: Math.floor(screen.width / 2),
      y: Math.floor(screen.height / 2),
    };
    edit(
      round,
      last || {
        key: screen.key,
        point,
        bounds: { ...point, width: 1, height: 1 },
      },
    );
  }
  if (e.key.startsWith("Arrow")) {
    e.preventDefault();
    show(
      rows[
        (rows.indexOf(screen) +
          (/Right|Down/.test(e.key) ? 1 : -1) +
          rows.length) %
          rows.length
      ],
    );
  }
};
poll();
if (rounds.length) {
  restore();
  if (rounds.some((r) => r.live)) refresh();
  new ResizeObserver(() => {
    if (!zoom) draw();
  }).observe(viewer);
} else {
  if ($("notice").hidden)
    notice(
      "Todav\u00eda no hay pantallas. Ejecuta ui-review live o importa una carpeta con ui-review import y recarga el tablero.",
    );
  document
    .querySelectorAll("header button:not(#theme),select,.zoom button")
    .forEach((el) => (el.disabled = true));
}
