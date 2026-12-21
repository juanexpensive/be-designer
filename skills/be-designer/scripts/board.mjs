import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { fork, execFileSync } from "node:child_process";
import { parseArgs } from "node:util";
import { once } from "node:events";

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
async function check(session, live) {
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
    if (data.instance === session.instance && !!data.rounds[0]?.live === live)
      return data.rounds;
  } catch {}
}
async function start(cwd, args, live) {
  const state = path.join(
    cwd,
    ".ui-review",
    live ? "live-server.json" : "capture-server.json",
  );
  const current = read(state);
  const available = await check(current, live);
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
      once(child, "message", { signal: AbortSignal.timeout(45000) }).then(
        ([data]) => data,
      ),
      once(child, "exit").then(() => {
        throw Error("Fallo al iniciar. Consulta " + log);
      }),
    ]);
    const rounds = await check(session, live);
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
function notes(cwd) {
  const base = path.join(cwd, ".ui-review");
  return [
    path.join(base, "live"),
    ...directories(path.join(base, "rounds")),
  ].flatMap((folder) => {
    const data = read(path.join(folder, "notes.json"));
    if (!data) return [];
    const round = read(path.join(folder, "round.json"));
    return [
      {
        mode: round ? "captures" : "live",
        round: round?.id,
        title: round?.description,
        date: round?.date,
        summary: path.join(folder, "notes.md"),
        pending: data.notes
          .filter((n) => n.status === "No resuelta")
          .map((n) => ({
            id: n.id,
            type: n.type,
            screen: n.screen,
            answered: !!n.agent_reply,
          })),
      },
    ];
  });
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
      captures: { type: "boolean" },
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
  const own = path.join(root, ".ui-review");
  const linked = read(path.join(own, "live/repo.json"));
  const legacy = path.join(output, "teseo");
  const teseo =
    read(path.join(root, "mobile/package.json"))?.name === "teseo-mobile";
  const base =
    read(path.join(legacy, ".ui-review/live/repo.json"))?.root === root
      ? legacy
      : fs.existsSync(own) && (!linked || linked.root === root)
        ? root
        : project;
  const prior = read(path.join(base, ".ui-review/live/repo.json"));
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
    if (action === "notes") result.sources = sources;
    else {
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
      const live = !o.captures && !!(entry || teseo);
      if (!live && !directories(path.join(cwd, ".ui-review/rounds")).length)
        throw Error(
          "Sin vista ni capturas. Usa --entry, capture web, capture android o import. Carpeta: " +
            cwd,
        );
      fs.mkdirSync(path.join(cwd, ".ui-review"), { recursive: true });
      const config = path.join(cwd, ".ui-review", "config.json");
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
        { mode: live ? "live" : "captures" },
        await start(cwd, live ? ["live", root, ...args] : ["open"], live),
      );
      if (live && entry && !teseo) {
        fs.mkdirSync(project, { recursive: true });
        fs.writeFileSync(saved, JSON.stringify({ entry, component }));
      }
    }
  }
  console.log(JSON.stringify(result, null, 2));
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
