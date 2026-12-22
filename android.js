import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { setTimeout as wait } from "node:timers/promises";
import { XMLParser } from "fast-xml-parser";
import sharp from "sharp";
export function elements(xml, w, h, size) {
  let [a, b] = size.split("x").map(Number);
  if (w > h != a > b) [a, b] = [b, a];
  const out = [];
  function walk(nodes, parent = null) {
    for (const n of [nodes].flat().filter(Boolean)) {
      const m = n.bounds?.match(/^\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]$/);
      let p = parent;
      if (m) {
        const [x, y, r, d] = m
          .slice(1)
          .map((v, i) =>
            Math.max(
              0,
              Math.min(i % 2 ? h : w, Math.round(v * (i % 2 ? h / b : w / a))),
            ),
          );
        if (r > x && d > y)
          p =
            out.push({
              text: n.text || "",
              class: n.class,
              resourceId: n["resource-id"],
              description: n["content-desc"],
              parent,
              bounds: { x, y, width: r - x, height: d - y },
            }) - 1;
      }
      walk(n.node, p);
    }
  }
  walk(
    new XMLParser({
      ignoreAttributes: false,
      attributeNamePrefix: "",
      htmlEntities: true,
    }).parse(xml).hierarchy?.node,
  );
  return out;
}
export async function android(o, save) {
  const run = async (...args) =>
    (
      await promisify(execFile)(o.adb || "adb", args, {
        encoding: "buffer",
        maxBuffer: 64000000,
        timeout: 30000,
        windowsHide: true,
      })
    ).stdout;
  const devices = String(await run("devices"))
    .split(/\r?\n/)
    .slice(1)
    .filter((s) => s.trim());
  if (!o.serial && devices.length !== 1) throw Error("Indica --serial");
  if (!o.serial && o.device && devices[0].split(/\s/)[0] !== o.device)
    throw Error("Dispositivo distinto al configurado. Indica --serial");
  const adb = (...args) =>
    run("-s", o.serial || devices[0].split(/\s/)[0], ...args);
  const shell = async (...args) => String(await adb("shell", ...args)).trim();
  const mode = async () =>
    (await shell("cmd", "uimode", "night")).match(/mode:\s*(\w+)/i)?.[1];
  const font = () => shell("settings", "get", "system", "font_scale");
  const original = await mode(),
    scale = await font(),
    target = o.dark ? "yes" : o.light ? "no" : original;
  const night = (v) => shell("cmd", "uimode", "night", v);
  const setFont = (v) =>
    shell(
      "settings",
      v === "null" ? "delete" : "put",
      "system",
      "font_scale",
      ...(v === "null" ? [] : [v]),
    );
  const count = Number(o.scroll || 1);
  if (
    o["font-scale"] &&
    (!Number.isFinite(Number(o["font-scale"])) || Number(o["font-scale"]) <= 0)
  )
    throw Error("Escala no valida");
  if (
    !Number.isInteger(count) ||
    count < 1 ||
    (o.dark && o.light) ||
    (o["font-scale"] && !/^\d+(\.\d+)?$/.test(o["font-scale"])) ||
    (target !== original && !["yes", "no", "auto"].includes(original))
  )
    throw Error("Opciones o modo original no compatibles");
  const undo = [];
  let stop = false;
  function interrupt() {
    stop = true;
  }
  process.on("SIGINT", interrupt);
  try {
    if (target !== original) {
      undo.push(async () => {
        await night(original);
        if ((await mode()) !== original)
          throw Error("Revisa el tema original " + original);
      });
      await night(target);
    }
    if (o["font-scale"] && o["font-scale"] !== scale) {
      undo.push(async () => {
        await setFont(scale);
        if ((await font()) !== scale) throw Error("Revisa font_scale " + scale);
      });
      await setFont(o["font-scale"]);
    }
    if (undo.length) await wait(2200);
    if (
      (await mode()) !== target ||
      (o["font-scale"] && Number(await font()) !== Number(o["font-scale"]))
    )
      throw Error("No se pudo aplicar la variante");
    const size = (await shell("wm", "size")).match(/\d+x\d+/g)?.at(-1);
    for (let i = 1; i <= count && !stop; i++) {
      const png = await adb("exec-out", "screencap", "-p");
      const { width: w, height: h } = await sharp(png).metadata();
      let tree = [];
      for (let j = 0; j < 2 && !tree.length; j++) {
        const file =
          "/sdcard/be-designer-" + process.pid + "-" + i + "-" + j + ".xml";
        try {
          await shell("uiautomator", "dump", file);
          tree = elements(await adb("exec-out", "cat", file), w, h, size);
        } catch {
        } finally {
          await shell("rm", "-f", file).catch(() => {});
        }
      }
      if (!tree.length) console.warn("Sin arbol de elementos");
      await save(
        png,
        o.name || "Android",
        o.variant ||
          ({ yes: "oscuro", no: "claro" }[target] || "auto") +
            " / letra " +
            (await font()),
        tree,
        i,
      );
      if (i < count && !stop) {
        const x = String(Math.round(w / 2));
        await shell(
          "input",
          "swipe",
          x,
          String(Math.round(h * 0.8)),
          x,
          String(Math.round(h * 0.25)),
          "450",
        );
        await wait(950);
      }
    }
  } finally {
    process.off("SIGINT", interrupt);
    const errors = [];
    for (const restore of undo.reverse())
      try {
        await restore();
      } catch (e) {
        errors.push(e.message);
      }
    if (errors.length) throw Error(errors.join(", "));
  }
}
