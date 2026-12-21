import sharp from "sharp";
import fs from "node:fs";
export const read = (file) => JSON.parse(fs.readFileSync(file));
export function tree(base, key) {
  const file = base + "screens/" + key + ".elements.json";
  return fs.existsSync(file) ? read(file).elements : [];
}
export function colors(data, index) {
  const hex = (i) => "#" + data.subarray(i, i + 3).toString("hex");
  const freq = new Map();
  let dominant,
    max = 0;
  for (let i = 0; i < data.length; i += 3) {
    const c = data.readUIntBE(i, 3),
      n = (freq.get(c) || 0) + 1;
    freq.set(c, n);
    if (n > max) {
      max = n;
      dominant = hex(i);
    }
  }
  return { sample: hex(index * 3), dominant };
}
export const clean = (value, max = 60) =>
  String(value || "")
    .replace(/[\uE000-\uF8FF\u{F0000}-\u{10FFFF}]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
const label = (e) =>
  [
    e.source
      ? e.source.component + " (" + e.source.file + ":" + e.source.line + ")"
      : "",
    e.source?.component === e.role ? "" : e.role || e.class,
    clean(e.text || e.description, 50),
    e.resourceId || e.selector,
  ]
    .filter(Boolean)
    .join(" ");
export async function enrich(base, screen, n, preview) {
  const { width: w, height: h, key } = screen;
  const clamp = (v, max) => Math.min(max, Math.max(0, Math.round(v)));
  const x = clamp(n.bounds.x, w - 1),
    y = clamp(n.bounds.y, h - 1);
  const width = clamp(n.bounds.width, w - x) || 1,
    height = clamp(n.bounds.height, h - y) || 1;
  const px = x + clamp(n.point.x - x, width - 1),
    py = y + clamp(n.point.y - y, height - 1);
  const image = sharp(preview?.image || base + "screens/" + key + ".png")
    .flatten({ background: "white" })
    .toColourspace("srgb");
  const area =
    width === 1 && height === 1
      ? {
          left: Math.max(0, x - 5),
          top: Math.max(0, y - 5),
          width: Math.min(w, x + 6) - Math.max(0, x - 5),
          height: Math.min(h, y + 6) - Math.max(0, y - 5),
        }
      : { left: x, top: y, width, height };
  const data = await image.clone().extract(area).raw().toBuffer();
  const crop = "crops/note-" + String(n.id).padStart(2, "0") + ".png";
  const left = Math.max(0, x - 64),
    top = Math.max(0, y - 64),
    cw = Math.min(w - left, width + 128),
    ch = Math.min(h - top, height + 128);
  const cx = Math.min(cw - 17, Math.max(17, px - left)),
    cy = Math.min(ch - 17, Math.max(17, py - top));
  const svg =
    '<svg width="' +
    cw +
    '" height="' +
    ch +
    '"><rect x="' +
    (x - left) +
    '" y="' +
    (y - top) +
    '" width="' +
    width +
    '" height="' +
    height +
    '" fill="none" stroke="#255adc" stroke-width="3"/><g transform="translate(' +
    cx +
    " " +
    cy +
    ')"><circle r="15" fill="#184acb" stroke="white" stroke-width="2"/><text y="5" text-anchor="middle" fill="white" font-size="14">' +
    n.id +
    "</text></g></svg>";
  await image
    .extract({ left, top, width: cw, height: ch })
    .composite([{ input: Buffer.from(svg) }])
    .png({ compressionLevel: 9, palette: true })
    .toFile(base + crop);
  const all = preview?.elements || tree(base, key),
    element = all[n.index] || null,
    parents = [];
  for (let e = element; e && e.parent != null; e = all[e.parent])
    parents.push(all[e.parent]);
  const region =
    ["arriba", "en el centro", "abajo"][Math.floor((py / h) * 3)] +
    ", " +
    ["izquierda", "centro", "derecha"][Math.floor((px / w) * 3)];
  const namedParent = parents
    .filter(
      (e) => !(e.bounds && e.bounds.width * e.bounds.height >= w * h * 0.85),
    )
    .map((e) =>
      clean(e.description || e.text || e.resourceId || e.role || e.class, 40),
    )
    .find(Boolean);
  const context = region + (namedParent ? ", dentro de " + namedParent : "");
  return {
    ...n,
    screen: screen.name,
    variant: screen.variant,
    part: screen.part,
    point: { x: px, y: py },
    bounds: { x, y, width, height },
    relative: {
      x: x / w,
      y: y / h,
      width: width / w,
      height: height / h,
      point: { x: px / w, y: py / h },
    },
    element,
    parents,
    context,
    crop,
    ...colors(data, (py - area.top) * area.width + px - area.left),
  };
}
export function markdown(round, notes, options = {}) {
  const title = (n) =>
    n.screen + " / " + n.variant + (n.part > 1 ? " / tramo " + n.part : "");
  const out = ["# " + round.description, round.id + " | " + round.date, ""];
  const active = (n) => n.status === "No resuelta";
  const pending = notes.filter(active);
  const closed = notes.filter((n) => !active(n));
  if (notes.length) {
    out.push("## Resumen");
    for (const [name, group] of Object.entries(Object.groupBy(notes, title))) {
      const openCount = group.filter(active).length;
      if (options.pendingOnly && !openCount) continue;
      out.push(
        "- " + name + " : " + openCount + " pendientes de " + group.length,
      );
    }
  }
  out.push("", "## Pendientes");
  for (const n of pending) {
    const loc = n.element ? label(n.element) : "Zona libre";
    const ctx = clean(n.context, 80);
    const size =
      n.bounds && Number.isFinite(n.bounds.width)
        ? " " + n.bounds.width + "x" + n.bounds.height
        : "";
    const colorText = [n.sample, n.dominant].filter(Boolean).join("/");
    const geom =
      "(" +
      n.point.x +
      "," +
      n.point.y +
      size +
      (colorText ? " " + colorText : "") +
      ")";
    const meta = [
      loc,
      ctx,
      geom,
      n.offset ? "scroll " + n.offset + "px" : "",
      n.crop ? "[Recorte](" + n.crop + ")" : "",
    ]
      .filter(Boolean)
      .join(" | ");
    out.push(
      "",
      "### " + n.id + ". [" + n.type + "] " + title(n),
      n.text,
      "- " + meta,
      ...(n.agent_reply ? ["- Respuesta: " + n.agent_reply] : []),
    );
  }
  if (!options.pendingOnly) {
    out.push("", "## Resueltas y descartadas");
    for (const n of closed)
      out.push(
        "- #" +
          n.id +
          " [" +
          n.status +
          "] " +
          n.screen +
          ": " +
          clean(n.text, 80),
      );
  }
  return out.join("\n") + "\n";
}
