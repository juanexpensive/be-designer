#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import sharp from "sharp";
import { android } from "./android.js";
import { migrate } from "./folder.js";
const HELP = `Be Designer - Tablero local de revision visual de UI

Uso:
  be-designer studio [carpeta] [--url URL] [--width N] [--height N]
  be-designer web [carpeta] [--url URL] [--port 4178]
  be-designer live <repo> --entry <archivo.tsx> [--component Nombre]
  be-designer capture web <url> --name <pantalla> [--round slug] [--overwrite]
  be-designer capture android --serial <IP:PORT> --name <pantalla> [--overwrite]
  be-designer import <carpeta> [--name pantalla] [--round slug] [--overwrite]
  be-designer open [--port 4177] [--no-open]
  be-designer export [--round slug]

Opciones:
  -h, --help       Muestra esta ayuda
  -v, --version    Muestra la version instalada
  --overwrite      Reemplaza capturas existentes con el mismo nombre

Ejemplos:
  be-designer studio .
  be-designer web . --url http://localhost:3000 --width 390 --height 844
  be-designer import ./capturas --round pass1
  be-designer open`;

let o, cmd, source, url;
try {
  const parsed = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: "boolean", short: "h" },
      version: { type: "boolean", short: "v" },
      overwrite: { type: "boolean" },
      ...Object.fromEntries(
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
          {
            type: ["dark", "light", "no-open"].includes(k)
              ? "boolean"
              : "string",
          },
        ]),
      ),
    },
  });
  o = parsed.values;
  [cmd, source, url] = parsed.positionals;
} catch (e) {
  console.error(
    e.message + '\nUsa "be-designer --help" para ver las opciones.',
  );
  process.exit(1);
}
let root, dir;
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
  if (o.version || cmd === "version") {
    const pkg = read(new URL("./package.json", import.meta.url));
    return console.log("be-designer " + pkg.version);
  }
  if (!cmd || cmd === "help" || o.help) return console.log(HELP);
  root = migrate();
  dir = root + "/rounds/";
  fs.mkdirSync(dir, { recursive: true });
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
  if (cmd === "studio") {
    const target = source || ".";
    const pkgFile = path.join(target, "mobile/package.json");
    const isTeseo =
      fs.existsSync(path.join(target, "mobile/src/screens/HomeScreen.tsx")) &&
      fs.existsSync(pkgFile) &&
      read(pkgFile).name === "teseo-mobile";
    cmd = o.entry || isTeseo ? "live" : "web";
  }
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
    const existing = round.screens.findIndex((s) => s.key === key);
    if (existing >= 0 && !o.overwrite)
      throw Error(
        "Captura duplicada: " + key + ". Usa --overwrite para reemplazarla",
      );
    const dest = base + "screens/" + key;
    const { width, height } = await sharp(input)
      .rotate()
      .png()
      .toFile(dest + ".png");
    if (tree.length)
      write(dest + ".elements.json", { version: 1, elements: tree });
    else if (existing >= 0) fs.rmSync(dest + ".elements.json", { force: true });
    const entry = { key, name, variant, part, width, height };
    if (existing >= 0) round.screens[existing] = entry;
    else round.screens.push(entry);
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
  throw Error(
    'Comando no reconocido: "' + cmd + '". Usa "be-designer --help".',
  );
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
