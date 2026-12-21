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
const label = (e) =>
  [
    e.source
      ? e.source.component + " (" + e.source.file + ":" + e.source.line + ")"
      : "",
    e.source?.component === e.role ? "" : e.role || e.class,
    e.text || e.description,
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
  const left = Math.max(0, x - 100),
    top = Math.max(0, y - 90),
    cw = Math.min(w - left, width + 200),
    ch = Math.min(h - top, height + 180);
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
    .png()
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
  const context =
    region +
    (parents.length
      ? ", dentro de " +
        ((e) => e.description || e.text || e.resourceId || e.role || e.class)(
          parents.find((e) => e.description || e.text || e.resourceId) ||
            parents[0],
        )
      : "");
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
export function markdown(round, notes) {
  const title = (n) => n.screen + " / " + n.variant + " / tramo " + n.part;
  const out = [
    "# " + round.description,
    "",
    round.id + " | " + round.date,
    "",
    "## Resumen",
    "",
  ];
  const active = (n) => n.status === "No resuelta";
  for (const [name, group] of Object.entries(Object.groupBy(notes, title)))
    out.push(
      "- " +
        name +
        " : " +
        group.filter(active).length +
        " pendientes de " +
        group.length,
    );
  for (const open of [true, false]) {
    out.push("", open ? "## Pendientes" : "## Resueltas y descartadas");
    for (const n of notes.filter((n) => active(n) === open))
      out.push(
        "",
        "### " + n.id + ". " + n.type + " / " + n.status,
        "",
        n.text,
        "",
        title(n) + "; " + n.context,
        "",
        n.element ? label(n.element) : "Zona libre",
        ...(n.entry
          ? ["Vista: " + n.entry + " / desplazamiento: " + n.offset + " px"]
          : []),
        "",
        "Punto (" +
          n.point.x +
          ", " +
          n.point.y +
          "), zona " +
          JSON.stringify(n.bounds) +
          ", muestra " +
          n.sample +
          ", dominante " +
          n.dominant,
        "",
        "[Recorte](" + n.crop + ")",
        n.agent_reply ? "\nRespuesta: " + n.agent_reply : "",
      );
  }
  return out.join("\n") + "\n";
}
