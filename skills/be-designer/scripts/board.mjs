import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { fork, execFileSync } from "node:child_process";
import { parseArgs } from "node:util";
import { once } from "node:events";
import { data, migrate } from "../../../folder.js";
import { clean, legacyType } from "../../../text.js";

const tool = fileURLToPath(new URL("../../../", import.meta.url));
const read = (file) =>
  fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : null;
const directories = (dir) =>
  fs.existsSync(dir)
    ? fs
        .readdirSync(dir, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => path.join(dir, d.name))
    : [];
const identity = (value) =>
  createHash("sha256").update(value).digest("hex").slice(0, 16);
function repository() {
  try {
    return execFileSync("git", ["rev-parse", "--show-toplevel"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      windowsHide: true,
    }).trim();
  } catch {
    return process.cwd();
  }
}
async function check(session, live, web = false) {
  if (
    !session ||
    !/^http:\/\/127\.0\.0\.1:\d+$/.test(session.origin) ||
    !session.instance
  )
    return;
  try {
    const response = await fetch(session.origin + "/rounds", {
      signal: AbortSignal.timeout(2500),
      redirect: "error",
    });
    const data = await response.json();
    if (
      data.instance === session.instance &&
      !!data.rounds[0]?.live === live &&
      !!data.rounds[0]?.web === web
    )
      return data.rounds;
  } catch {}
}
async function start(cwd, args, live, web) {
  const state = path.join(
    data(cwd),
    live ? "live-server.json" : "capture-server.json",
  );
  const current = read(state);
  const available = await check(current, live, web);
  if (available)
    return {
      url: current.origin,
      pid: current.pid,
      reused: true,
      views: available[0]?.screens.length || 0,
    };
  const log = state + ".log";
  const fd = fs.openSync(log, "w");
  const child = fork(
    path.join(tool, "cli.js"),
    [...args, "--no-open", "--port", live ? "4178" : "4177"],
    {
      cwd,
      detached: true,
      windowsHide: true,
      stdio: ["ignore", fd, fd, "ipc"],
      execArgv: [],
    },
  );
  fs.closeSync(fd);
  try {
    const session = await Promise.race([
      once(child, "message", {
        signal: AbortSignal.timeout(web ? 120000 : 45000),
      }).then(([data]) => data),
      once(child, "exit").then(() => {
        throw Error("Fallo al iniciar. Consulta " + log);
      }),
    ]);
    const rounds = await check(session, live, web);
    if (!rounds) throw Error("No se pudo validar el tablero. Consulta " + log);
    session.pid = child.pid;
    fs.writeFileSync(state, JSON.stringify(session));
    child.disconnect();
    child.unref();
    return {
      url: session.origin,
      pid: session.pid,
      reused: false,
      views: rounds[0]?.screens.length || 0,
    };
  } catch (error) {
    if (child.exitCode === null) child.kill();
    throw error;
  }
}
function snippet(root, file, line, cache) {
  if (!file || !Number.isInteger(line) || line < 1) return [];
  const full = path.resolve(root, file);
  if (!full.startsWith(root + path.sep) || !fs.existsSync(full)) return [];
  let lines = cache.get(full);
  if (!lines) {
    lines = fs.readFileSync(full, "utf8").split(/\r?\n/);
    cache.set(full, lines);
  }
  const from = Math.max(0, line - 2);
  const to = Math.min(lines.length, line + 3);
  const slice = lines.slice(from, to);
  const indents = slice
    .filter((l) => l.trim())
    .map((l) => l.match(/^\s*/)[0].length);
  const trim = indents.length ? Math.min(...indents) : 0;
  return slice.map((text, i) => {
    const num = from + i + 1;
    const mark = num === line ? ">" : "|";
    return "    " + num + mark + " " + text.slice(trim).slice(0, 120);
  });
}
function notes(cwd) {
  const base = data(cwd);
  return [
    path.join(base, "live"),
    ...directories(path.join(base, "rounds")),
  ].flatMap((folder) => {
    const saved = read(path.join(folder, "notes.json"));
    if (!saved) return [];
    const round = read(path.join(folder, "round.json"));
    const pending = saved.notes.filter((n) => n.status === "No resuelta");
    return [
      {
        mode: round ? "captures" : "live",
        round: round?.id,
        title: round?.description,
        date: round?.date,
        summary: path.join(folder, "notes.md"),
        items: pending,
        pending: pending.map((n) => ({
          id: n.id,
          screen: n.screen,
          answered: !!n.agent_reply,
        })),
      },
    ];
  });
}
function formatBrief(root, sources, options) {
  let active = sources.filter((s) => s.items.length > 0);
  if (options.round)
    active = active.filter(
      (s) =>
        (s.mode === "live" && options.round === "@live") ||
        s.round === options.round,
    );
  const skipped = [];
  if (!options.all && !options.round) {
    const live = active.filter((s) => s.mode === "live");
    if (live.length) {
      for (const s of active)
        if (s.mode !== "live")
          skipped.push((s.round || s.mode) + " (" + s.items.length + ")");
      active = live;
    }
  }
  const screenFilter = options.screen?.toLowerCase();
  const cache = new Map();
  const out = [];
  for (const s of active) {
    const list = screenFilter
      ? s.items.filter((n) => n.screen?.toLowerCase().includes(screenFilter))
      : s.items;
    if (!list.length) continue;
    const tag = s.mode === "live" ? "@live" : "round:" + s.round;
    out.push(tag + " | " + s.summary);
    for (const n of list) {
      const answered = n.agent_reply ? "[respondida] " : "";
      const variant = (n.variant || "").replace(" / letra ", " ");
      out.push(
        "#" +
          n.id +
          " " +
          legacyType(n) +
          answered +
          n.screen +
          (variant ? " (" + variant + ")" : "") +
          ": " +
          clean(n.text, 240),
      );
      const src = n.element?.source;
      if (src) {
        const text = clean(n.element.text || n.element.description, 45);
        const scroll = n.offset ? " scroll:" + n.offset + "px" : "";
        out.push(
          "  loc: " +
            src.component +
            " " +
            src.file +
            ":" +
            src.line +
            (text ? ' "' + text + '"' : "") +
            scroll,
        );
        const code = snippet(root, src.file, src.line, cache);
        if (code.length) out.push(...code);
      } else {
        const elText = n.element
          ? [
              n.element.role || n.element.class,
              clean(n.element.text || n.element.description, 45),
              n.element.resourceId || n.element.selector,
            ]
              .filter(Boolean)
              .join(" ")
          : "Zona libre";
        const ctx = clean(n.context, 50);
        const geom =
          "(" +
          n.point.x +
          "," +
          n.point.y +
          " " +
          n.bounds.width +
          "x" +
          n.bounds.height +
          " " +
          [n.sample, n.dominant].filter(Boolean).join("/") +
          ")";
        out.push(
          "  loc: " +
            [elText, ctx, geom, n.crop ? "crop:" + n.crop : ""]
              .filter(Boolean)
              .join(" | "),
        );
      }
      for (const t of n.targets || [])
        out.push(
          "  tambien: " +
            JSON.stringify(
              t.element?.source ||
                t.element?.selector ||
                t.element?.text ||
                t.point,
            ),
        );
      if (n.agent_reply) out.push("  reply: " + clean(n.agent_reply, 160));
    }
  }
  if (!out.length) {
    if (skipped.length)
      return (
        "Sin notas pendientes en @live. Otras rondas: " +
        skipped.join(", ") +
        " (--all)."
      );
    return "Sin notas pendientes.";
  }
  if (skipped.length)
    out.push(
      "Otras rondas con pendientes: " + skipped.join(", ") + " (--all).",
    );
  return out.join("\n");
}
async function main() {
  const {
    positionals: [action = "start", source],
    values: o,
  } = parseArgs({
    allowPositionals: true,
    options: {
      id: { type: "string" },
      summary: { type: "string" },
      text: { type: "string" },
      entry: { type: "string" },
      component: { type: "string" },
      round: { type: "string" },
      screen: { type: "string" },
      captures: { type: "boolean" },
      web: { type: "boolean" },
      url: { type: "string" },
      all: { type: "boolean" },
      json: { type: "boolean" },
    },
  });
  if (!["start", "notes", "where", "reply"].includes(action))
    throw Error("Usa start, notes, reply o where");
  const root = fs.realpathSync(source || repository());
  if (!fs.statSync(root).isDirectory())
    throw Error("Indica la carpeta del proyecto");
  const output = path.join(tool, "output");
  const project = path.join(
    output,
    "projects",
    path.basename(root) + "-" + identity(root),
  );
  const saved = path.join(project, "last.json");
  const previous = read(saved);
  const own = data(root);
  const linked = read(path.join(own, "live/repo.json"));
  const legacy = path.join(output, "teseo");
  const teseo =
    read(path.join(root, "mobile/package.json"))?.name === "teseo-mobile";
  const base =
    read(path.join(data(legacy), "live/repo.json"))?.root === root
      ? legacy
      : fs.existsSync(own) && (!linked || linked.root === root)
        ? root
        : project;
  const prior = read(path.join(data(base), "live/repo.json"));
  const entry =
    o.entry ||
    (!teseo &&
      (previous?.entry ||
        prior?.entry ||
        [
          "src/Preview.tsx",
          "Preview.tsx",
          "src/Preview.jsx",
          "Preview.jsx",
        ].find((f) => fs.existsSync(path.join(root, f))))) ||
    null;
  const component =
    o.component ||
    (!o.entry ? previous?.component || prior?.component : null) ||
    null;
  const args = entry
    ? ["--entry", entry, ...(component ? ["--component", component] : [])]
    : [];
  const cwd =
    entry &&
    !o.captures &&
    (entry !== prior?.entry || component !== prior?.component)
      ? path.join(
          project,
          "views",
          identity(JSON.stringify([entry, component || null])),
        )
      : base;
  const result = { root, workspace: cwd, cli: path.join(tool, "cli.js") };
  if (action === "notes" || action === "reply") {
    const folders = [
      ...new Set([base, project, ...directories(path.join(project, "views"))]),
    ];
    const sources = folders.flatMap(notes);
    if (action === "notes") {
      if (!o.json) {
        console.log(formatBrief(root, sources, o));
        return;
      }
      result.sources = sources.map(({ items, ...rest }) => rest);
    } else {
      const item = sources.find(
        (s) => s.summary === path.resolve(o.summary || "."),
      );
      if (!item) throw Error("Resumen ajeno al proyecto");
      const { reply } = await import("../../../server.js");
      await reply(path.dirname(item.summary) + path.sep, Number(o.id), o.text);
      result.answered = Number(o.id);
    }
  } else {
    fs.mkdirSync(cwd, { recursive: true });
    if (action === "start") {
      const scripts = read(path.join(root, "package.json"))?.scripts || {};
      const web =
        !o.captures &&
        (!!o.web ||
          !!o.url ||
          (!entry && !teseo && !!(scripts.dev || scripts.start)));
      const live = web || (!o.captures && !!(entry || teseo));
      const home = migrate(cwd);
      if (!live && !directories(path.join(home, "rounds")).length)
        throw Error(
          "Sin vista ni capturas. Usa --entry, --web, capture web, capture android o import. Carpeta: " +
            cwd,
        );
      fs.mkdirSync(home, { recursive: true });
      const config = path.join(home, "config.json");
      if (!fs.existsSync(config))
        fs.writeFileSync(
          config,
          JSON.stringify({
            version: 1,
            project: path.basename(root),
            language: "es",
            device: null,
          }),
        );
      Object.assign(
        result,
        { mode: web ? "web" : live ? "live" : "captures" },
        await start(
          cwd,
          web
            ? ["web", root, ...(o.url ? ["--url", o.url] : [])]
            : live
              ? ["live", root, ...args]
              : ["open", "--repo", root],
          live,
          web,
        ),
      );
      if (live && !web && entry && !teseo) {
        fs.mkdirSync(project, { recursive: true });
        fs.writeFileSync(saved, JSON.stringify({ entry, component }));
      }
    }
  }
  console.log(JSON.stringify(result));
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
