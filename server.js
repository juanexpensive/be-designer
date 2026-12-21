import http from "node:http";
import fs from "node:fs";
import { spawn } from "node:child_process";
import { setTimeout as wait } from "node:timers/promises";
import { read, tree, enrich, markdown } from "./notes.js";
import { agent } from "./agent.js";
function atomic(file, text) {
  fs.writeFileSync(file + ".tmp", text);
  fs.renameSync(file + ".tmp", file);
}
function recoverLock(lock) {
  try {
    const files = fs.readdirSync(lock);
    if (!files.length) {
      if (Date.now() - fs.statSync(lock).mtimeMs > 5000) fs.rmdirSync(lock);
      return;
    }
    if (files.length !== 1 || !/^\d+$/.test(files[0])) return;
    try {
      process.kill(Number(files[0]), 0);
    } catch (error) {
      if (error.code !== "ESRCH") throw error;
      fs.unlinkSync(lock + "/" + files[0]);
      fs.rmdirSync(lock);
    }
  } catch (error) {
    if (!["ENOENT", "ENOTEMPTY", "EPERM"].includes(error.code)) throw error;
  }
}
async function update(base, r, action, live) {
  const lock = base + "notes.lock";
  const owner = lock + "/" + process.pid;
  const deadline = Date.now() + 15000;
  for (;;) {
    try {
      fs.mkdirSync(lock);
      fs.writeFileSync(owner, "");
      break;
    } catch (error) {
      if (error.code !== "EEXIST" || Date.now() > deadline) throw error;
      recoverLock(lock);
      await wait(40);
    }
  }
  try {
    return await writeNotes(base, r, action, live);
  } finally {
    fs.unlinkSync(owner);
    fs.rmdirSync(lock);
  }
}
const replyKind = Symbol("agent_reply");
export async function reply(base, id, text) {
  const round = fs.existsSync(base + "round.json")
    ? read(base + "round.json")
    : {
        id: "@live",
        description: "Codigo local",
        date: new Date().toISOString(),
        live: true,
      };
  await update(base, round, { kind: replyKind, id, text });
}
async function writeNotes(base, r, action, live) {
  const file = base + "notes.json",
    data = read(file),
    list = data.notes;
  const n = list.find((n) => n.id === action.id);
  if (action.kind === "add") {
    const { key, point, bounds, type, text } = action;
    const screen = r.screens.find((s) => s.key === key);
    if (
      !screen ||
      !text.trim() ||
      !["x", "y"].every((k) => Number.isFinite(point[k]))
    )
      throw Error("Nota no valida");
    const preview = r.live ? await live.snapshot(screen, action) : null;
    list.push(
      await enrich(
        base,
        screen,
        {
          id: data.next++,
          date: new Date().toISOString(),
          status: "No resuelta",
          key,
          index: action.index,
          point,
          bounds,
          type,
          text,
          ...(preview
            ? {
                offset: action.offset,
                entry: screen.file,
                ...(r.web ? { url: action.url || screen.url } : {}),
              }
            : {}),
        },
        preview,
      ),
    );
  } else if (action.kind === "export") {
    if (!r.live)
      for (const note of list)
        Object.assign(
          note,
          await enrich(
            base,
            r.screens.find((s) => s.key === note.key),
            note,
          ),
        );
  } else {
    if (!n) throw Error("Recarga el tablero");
    const i = list.indexOf(n);
    if (action.kind === replyKind) {
      if (n.status !== "No resuelta" || n.agent_reply || !action.text?.trim())
        throw Error("La nota esta cerrada, ya tiene respuesta o falta texto");
      n.agent_reply = action.text.trim();
    }
    if (action.kind === "delete") list.splice(i, 1);
    if (action.kind === "edit")
      for (const k of ["type", "status", "text"])
        if (typeof action[k] === "string") n[k] = action[k];
    if (action.kind === "move") {
      const j = list.findIndex(
        (note) => note.id === action.target && note.key === n.key,
      );
      if (j >= 0) [list[i], list[j]] = [list[j], list[i]];
    }
  }
  atomic(file, JSON.stringify(data, null, 2));
  atomic(base + "notes.md", markdown(r, list));
  if (action.kind === "delete")
    fs.rmSync(base + "crops/note-" + String(n.id).padStart(2, "0") + ".png", {
      force: true,
    });
  return data;
}
export async function start(cmd, o, dir, rounds, config, live) {
  if (cmd === "export") {
    for (const r of rounds().filter((r) => !o.round || o.round === r.id))
      await update(dir + r.id + "/", r, { kind: "export" });
    return;
  }
  let origin,
    queue = Promise.resolve();
  const folder = process.cwd().replaceAll("\\", "/") + "/.ui-review/";
  const worker = agent(live?.root || o.repo || process.cwd(), folder);
  const instance = crypto.randomUUID();
  const server = http.createServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'" +
        (live?.proxy ? "; frame-src 'self' " + live.proxy : ""),
    );
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    const send = (type, value) => {
      res.setHeader("Content-Type", type);
      res.end(value);
    };
    const json = (v) => send("application/json", JSON.stringify(v));
    try {
      if (
        "http://" + req.headers.host !== origin ||
        (req.headers.origin && req.headers.origin !== origin) ||
        (req.headers["sec-fetch-site"] === "cross-site" &&
          !(
            req.method === "GET" &&
            req.url === "/" &&
            req.headers["sec-fetch-mode"] === "navigate" &&
            req.headers["sec-fetch-dest"] === "document"
          ))
      )
        return res.writeHead(403).end();
      const url = new URL(req.url, origin),
        p = url.pathname;
      const assets = {
        "/": "text/html",
        "/app.js": "text/javascript",
        "/style.css": "text/css",
      };
      if (Object.hasOwn(assets, p))
        return send(
          assets[p],
          fs.readFileSync(
            new URL(
              "./public" + (p === "/" ? "/index.html" : p),
              import.meta.url,
            ),
          ),
        );
      const post =
        req.method === "POST" &&
        req.headers.origin === origin &&
        req.headers["content-type"] === "application/json";
      async function body() {
        let text = "";
        req.setEncoding("utf8");
        for await (const chunk of req) {
          text += chunk;
          if (text.length > 100000) throw Error("Peticion demasiado larga");
        }
        return JSON.parse(text);
      }
      if (p === "/agent" || p === "/git") {
        if (req.method === "GET")
          return json(
            p === "/git"
              ? worker.status()
              : worker.view(Number(url.searchParams.get("since")) || 0),
          );
        if (!post) return res.writeHead(403).end();
        const action = await body();
        try {
          if (action.kind === "start")
            worker.start(action.agent, action.prompt);
          else if (action.kind === "stop") worker.stop();
          else if (action.kind === "undo") worker.undo();
          else if (action.kind === "reset") worker.reset();
          else if (action.kind === "commit")
            return json({
              message: worker.commit(action.message, !!action.push),
            });
          else throw Error("Accion no valida");
        } catch (error) {
          return res
            .writeHead(409, { "Content-Type": "text/plain; charset=utf-8" })
            .end(error.message);
        }
        return json(worker.view(Number(action.since) || 0));
      }
      const rs = rounds();
      if (live) {
        rs.unshift(live.round);
        if (p === "/revision") return json(await live.revision());
        if (p === "/view") {
          const screen = live.round.screens.find(
            (s) => s.key === url.searchParams.get("k"),
          );
          if (!screen) return res.writeHead(404).end();
          res.setHeader(
            "Content-Security-Policy",
            "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src data:; img-src data:; frame-ancestors 'self'; base-uri 'none'; form-action 'none'",
          );
          return send("text/html; charset=utf-8", live.html(screen));
        }
      }
      if (p === "/rounds")
        return json({ project: config.project, rounds: rs, instance, folder });
      const r = rs.find((r) => r.id === url.searchParams.get("r"));
      if (!r) return res.writeHead(404).end();
      const base = r.live ? ".ui-review/live/" : dir + r.id + "/";
      if (p === "/notes") {
        if (req.method === "GET") return json(read(base + "notes.json"));
        if (!post) return res.writeHead(403).end();
        const action = await body();
        const task = queue.then(() => update(base, r, action, live));
        queue = task.catch(() => {});
        return json(await task);
      }
      if (p === "/md") {
        if (url.searchParams.get("pending") === "1")
          return send(
            "text/plain; charset=utf-8",
            markdown(r, read(base + "notes.json").notes, { pendingOnly: true }),
          );
        return send(
          "text/plain; charset=utf-8",
          fs.readFileSync(base + "notes.md"),
        );
      }
      const s = r.screens.find((s) => s.key === url.searchParams.get("k"));
      if (s && p === "/tree") return json(tree(base, s.key));
      if (s && p === "/image")
        return send(
          "image/png",
          fs.readFileSync(base + "screens/" + s.key + ".png"),
        );
      res.writeHead(404).end();
    } catch (e) {
      console.error(e.message);
      if (
        live &&
        /^(Vista modificada|El componente|No se pudo abrir)/.test(e.message)
      )
        res.writeHead(409).end(e.message);
      else res.writeHead(400).end("No se pudo completar la operacion");
    }
  });
  if (process.send)
    server.once("error", (error) => {
      if (error.code !== "EADDRINUSE") throw error;
      server.listen(0, "127.0.0.1");
    });
  server.listen(Number(o.port ?? 4177), "127.0.0.1", () => {
    origin = "http://127.0.0.1:" + server.address().port;
    if (live) live.board = origin;
    if (process.send) process.send({ origin, instance });
    console.log(origin);
    if (!o["no-open"]) {
      const win = process.platform === "win32";
      spawn(
        win
          ? "rundll32.exe"
          : process.platform === "darwin"
            ? "open"
            : "xdg-open",
        win ? ["url.dll,FileProtocolHandler", origin] : [origin],
        { windowsHide: true, stdio: "ignore" },
      ).on("error", () => console.error("Abre " + origin));
    }
  });
}
