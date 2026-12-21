#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import sharp from "sharp";
import { android } from "./android.js";
let {
  values: o,
  positionals: [cmd, source, url],
} = parseArgs({
  allowPositionals: true,
  options: Object.fromEntries(
    [
      "entry",
      "component",
      "repo",
      "url",
      "serial",
      "adb",
      "name",
      "variant",
      "font-scale",
      "scroll",
      "round",
      "port",
      "file",
      "width",
      "height",
      "description",
      "dark",
      "light",
      "no-open",
    ].map((k) => [
      k,
      { type: ["dark", "light", "no-open"].includes(k) ? "boolean" : "string" },
    ]),
  ),
});
const root = ".ui-review",
  dir = root + "/rounds/";
const write = (file, obj) =>
  fs.writeFileSync(file, JSON.stringify(obj, null, 2));
const read = (file) => JSON.parse(fs.readFileSync(file));
const slug = (s) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .slice(0, 90) || "screen";
async function main() {
  if (!cmd || cmd === "help")
    return console.log(
      "ui-review studio [carpeta], live <repo> [--entry archivo], web <carpeta> [--url], capture android|web, import <carpeta>, open, export",
    );
  fs.mkdirSync(dir, { recursive: true });
  const ignore = ".gitignore";
  if (
    !fs.existsSync(ignore) ||
    !/^\/?\.ui-review\/?\r?$/m.test(fs.readFileSync(ignore, "utf8"))
  )
    fs.appendFileSync(ignore, "\n.ui-review/\n");
  const config = root + "/config.json";
  if (!fs.existsSync(config))
    write(config, {
      version: 1,
      project: path.basename(process.cwd()),
      language: "es",
      device: null,
    });
  const rounds = () =>
    fs
      .readdirSync(dir)
      .filter((id) => fs.existsSync(dir + id + "/round.json"))
      .map((id) => read(dir + id + "/round.json"))
      .sort((a, b) => b.date.localeCompare(a.date));
  if (cmd === "studio")
    cmd =
      o.entry ||
      fs.existsSync(
        path.join(source || ".", "mobile/src/screens/HomeScreen.tsx"),
      )
        ? "live"
        : "web";
  if (cmd === "live" || cmd === "web") {
    const live = await (
      await import(cmd === "web" ? "./live/web.js" : "./live/index.js")
    ).connect(source || ".", o, root + "/live/");
    return (await import("./server.js")).start(
      cmd,
      o,
      dir,
      rounds,
      read(config),
      live,
    );
  }
  if (cmd === "open" || cmd === "export")
    return (await import("./server.js")).start(
      cmd,
      o,
      dir,
      rounds,
      read(config),
    );
  const date = new Date().toISOString();
  const id =
    o.round || date.replace(/\D/g, "") + "-" + slug(o.name || source || cmd);
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw Error("Nombre de ronda invalido");
  const base = dir + id + "/",
    file = base + "round.json";
  const round = fs.existsSync(file)
    ? read(file)
    : {
        version: 1,
        id,
        date,
        description: o.description || o.name || id,
        previous: rounds()[0]?.id || null,
        screens: [],
      };
  async function save(input, name, variant, tree = [], part = 1) {
    fs.mkdirSync(base + "screens", { recursive: true });
    fs.mkdirSync(base + "crops", { recursive: true });
    const key = [slug(name), slug(variant), String(part).padStart(2, "0")].join(
      "__",
    );
    if (fs.existsSync(file)) round.screens = read(file).screens;
    if (round.screens.some((s) => s.key === key))
      throw Error("Captura duplicada: " + key);
    const dest = base + "screens/" + key;
    const { width, height } = await sharp(input)
      .rotate()
      .png()
      .toFile(dest + ".png");
    if (tree.length)
      write(dest + ".elements.json", { version: 1, elements: tree });
    round.screens.push({ key, name, variant, part, width, height });
    if (!fs.existsSync(file)) {
      write(base + "notes.json", { version: 1, next: 1, notes: [] });
      fs.writeFileSync(
        base + "notes.md",
        "# " + round.description + "\n\nSin notas.\n",
      );
    }
    write(file, round);
    console.log(dest + ".png", tree.length);
  }
  if (cmd === "capture" && source === "android")
    return android({ ...o, device: read(config).device }, save);
  if (cmd === "capture" && source === "web")
    return (await import("./web.js")).web(o, url, save);
  if (cmd === "import") {
    const files = fs
      .readdirSync(source)
      .filter((f) => /\.(png|jpe?g)$/i.test(f));
    if (!files.length) throw Error("Sin capturas");
    for (const [i, f] of files.entries())
      await save(
        path.join(source, f),
        o.name || path.parse(f).name,
        o.variant || "original",
        [],
        o.name ? i + 1 : 1,
      );
    return;
  }
  throw Error("ui-review capture android|web, import <carpeta>, open, export");
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
