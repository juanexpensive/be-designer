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
const dialog = document.querySelector("dialog"),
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
  if (!res.ok) throw Error("Error al guardar o leer. Revisa el servidor.");
  return path.startsWith("/md") ? res.text() : res.json();
}
const { project, rounds } = await request("/rounds");
$("project").textContent = project;
$("round").replaceChildren(
  ...rounds.map(
    (r) =>
      new Option(
        r.description + " / " + new Date(r.date).toLocaleString("es"),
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
function choose() {
  round = rounds.find((r) => r.id === $("round").value);
  prev = rounds.find((r) => r.id === round.previous);
  options($("filter"), [
    "Todas las variantes",
    ...new Set(round.screens.map((s) => s.variant)),
  ]);
  filter();
}
function filter() {
  rows = round.screens
    .filter(
      (s) => !$("filter").selectedIndex || s.variant === $("filter").value,
    )
    .sort((a, b) => a.name.localeCompare(b.name, "es"));
  $("total").textContent = new Set(rows.map((s) => s.name)).size;
  show(rows[0]);
}
async function show(s) {
  const ticket = ++sequence;
  screen = s;
  $("name").textContent = s.name;
  $("size").textContent = s.width + " \u00d7 " + s.height + " px";
  boxes = null;
  last = selected = drag = null;
  zoom = 0;
  canvas.replaceChildren();
  $("notes").replaceChildren();
  const nav = document.querySelector("nav");
  nav.replaceChildren();
  for (const [name, group] of Object.entries(
    Object.groupBy(rows, (s) => s.name),
  )) {
    nav.append(node("h3", name));
    for (const row of group)
      nav.append(
        button(
          row.variant + (row.part > 1 ? " / " + row.part : ""),
          () => show(row),
          (row === s ? "active " : "") +
            (row.variant.includes("oscuro") ? "night" : ""),
        ),
      );
  }
  prior = prev?.screens.find(
    (p) => p.name === s.name && p.variant === s.variant && p.part === s.part,
  );
  compare.disabled = !prior;
  compare.selectedIndex = prior ? 1 : 0;
  const [tree, data, old] = await Promise.all([
    request("/tree?r=" + round.id + "&k=" + s.key),
    request("/notes?r=" + round.id),
    prior ? request("/notes?r=" + prev.id) : null,
  ]);
  if (ticket !== sequence) return;
  boxes = tree;
  notes = data.notes;
  older = old?.notes || [];
  mode.options[0].disabled = !boxes.length;
  mode.selectedIndex = boxes.length ? 0 : 1;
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
  $("info").textContent =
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
    Math.max(250, viewer.clientHeight - 46) / screen.height,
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
      Object.assign(node("img", "", cls), { src, alt: screen.name });
    fig.append(img(old ? url(prev, prior) : url(round, screen)));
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
        pin.title = n.text;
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
        item.onclick = () => focusNote(item, pin, r, n);
        const status = node("select");
        options(status, ["No resuelta", "Resuelta", "Descartada"]);
        status.value = n.status;
        status.setAttribute("aria-label", "Estado " + n.id);
        status.onclick = (e) => e.stopPropagation();
        status.onchange = () =>
          save(r, { kind: "edit", id: n.id, status: status.value });
        item.append(
          node("span", n.id, "number" + (before ? " old" : "")),
          node("b", (before ? "Antes / " : "") + n.type),
          node("p", n.text),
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
        const swatch = node("i");
        swatch.style.backgroundColor = n.sample;
        item.querySelector("small").prepend(swatch);
        if (n.agent_reply) item.append(node("p", n.agent_reply));
        for (const [title, fn] of [
          ["Editar", () => edit(r, n)],
          ["\u2191", () => move(-1)],
          ["\u2193", () => move(1)],
          ["Borrar", () => remove(r, n)],
        ]) {
          item.append(
            button(title, (e) => {
              e.stopPropagation();
              fn();
            }),
          );
        }
        function move(delta) {
          const group = (before ? older : notes).filter(
            (note) => note.key === n.key,
          );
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
  pin.scrollIntoView({ block: "center", inline: "center" });
}
function bind(fig) {
  const box = node("div", "", "box");
  box.hidden = true;
  fig.append(box);
  function hit(e) {
    const rect = fig.getBoundingClientRect();
    const x = Math.floor(((e.clientX - rect.x) * screen.width) / rect.width),
      y = Math.floor(((e.clientY - rect.y) * screen.height) / rect.height);
    let index = null;
    if (!mode.selectedIndex) {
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
      el?.role || el?.class,
      (el?.text || el?.description)?.slice(0, 55),
      Math.round(bounds.width) + " x " + Math.round(bounds.height),
    ]
      .filter(Boolean)
      .join(" / ")
      .slice(0, 135);
    position(box, bounds);
    box.hidden = false;
    return (last = { key: screen.key, index, bounds, point });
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
    if (e.button || e.target.closest("button")) return;
    fig.setPointerCapture(e.pointerId);
    drag = hit(e).point;
  };
  fig.onpointerup = (e) => {
    if (!drag) return;
    edit(round, hit(e));
    drag = null;
  };
  fig.onpointercancel = () => (drag = null);
}
function edit(r, n) {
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
}
document.querySelector("form").onsubmit = async (e) => {
  e.preventDefault();
  if (!$("text").value.trim()) return;
  const { r, n } = draft;
  e.submitter.disabled = true;
  try {
    await save(r, {
      ...(n.id ? { id: n.id } : n),
      kind: n.id ? "edit" : "add",
      type: $("type").value,
      text: $("text").value.trim(),
    });
    dialog.close();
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
$("filter").onchange = filter;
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
  toast("Guardado en " + round.id + "/notes.md");
};
$("copy").onclick = async () => {
  await navigator.clipboard.writeText(await request("/md?r=" + round.id));
  toast("Resumen copiado");
};
window.onkeyup = (e) => {
  if (e.key === "Alt" && !dialog.open) hover?.(false);
};
window.onkeydown = (e) => {
  if (e.key === "Alt" && !dialog.open && hover) {
    e.preventDefault();
    hover(true);
  }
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
  if (!screen || e.ctrlKey || e.metaKey || e.target.matches("select,input"))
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
if (rounds.length) {
  choose();
  new ResizeObserver(() => {
    if (!zoom) draw();
  }).observe(viewer);
} else {
  $("info").textContent =
    "Captura o importa una pantalla y recarga el tablero.";
  document
    .querySelectorAll("button:not(#theme),select")
    .forEach((el) => (el.disabled = true));
}
