import http from "node:http";
import fs from "node:fs";
import { spawn } from "node:child_process";
import { setTimeout as wait } from "node:timers/promises";
import sharp from "sharp";
import {
  read,
  tree,
  crop,
  lineage,
  describe,
  enrich,
  markdown,
} from "./notes.js";
import { agent } from "./agent.js";
// Windows da EPERM si otro proceso esta leyendo el archivo o acaba de soltar el bloqueo.
const busy = (error) => ["EPERM", "EACCES", "EBUSY"].includes(error.code);
export async function atomic(file, text) {
  fs.writeFileSync(file + ".tmp", text);
  const deadline = Date.now() + 5000;
  for (;;) {
    try {
      return fs.renameSync(file + ".tmp", file);
    } catch (error) {
      if (!busy(error) || Date.now() > deadline) throw error;
      await wait(15);
    }
  }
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
async function update(base, r, action) {
  const lock = base + "notes.lock";
  const owner = lock + "/" + process.pid;
  const deadline = Date.now() + 15000;
  for (;;) {
    try {
      fs.mkdirSync(lock);
      fs.writeFileSync(owner, "");
      break;
    } catch (error) {
      if ((error.code !== "EEXIST" && !busy(error)) || Date.now() > deadline)
        throw error;
      recoverLock(lock);
      await wait(40);
    }
  }
  try {
    return await writeNotes(base, r, action);
  } finally {
    fs.unlinkSync(owner);
    fs.rmdirSync(lock);
  }
}
const replyKind = Symbol("agent_reply"),
  cropKind = Symbol("crop");
const trash = new Map();
const cropFile = (base, id) =>
  base + "crops/note-" + String(id).padStart(2, "0") + ".png";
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
async function writeNotes(base, r, action) {
  const file = base + "notes.json",
    data = read(file),
    list = data.notes;
  const n = list.find((n) => n.id === action.id);
  if (action.kind === "add") {
    const { key, point, bounds, text } = action;
    const screen = r.screens.find((s) => s.key === key);
    if (
      !screen ||
      !text.trim() ||
      !["x", "y"].every((k) => Number.isFinite(point[k]))
    )
      throw Error("Nota no valida");
    action.id = data.next++;
    list.push(
      describe(
        screen,
        {
          id: action.id,
          date: new Date().toISOString(),
          status: "No resuelta",
          key,
          index: action.index,
          ...(Array.isArray(action.targets)
            ? {
                targets: action.targets.map((t) => ({
                  ...t,
                  ...(!r.live ? lineage(tree(base, key), t.index) : {}),
                  relative: {
                    point: {
                      x: t.point.x / screen.width,
                      y: t.point.y / screen.height,
                    },
                  },
                })),
              }
            : {}),
          point,
          bounds,
          text,
          ...(r.live
            ? {
                offset: action.offset,
                entry: screen.file,
                ...(r.web ? { url: action.url || screen.url } : {}),
              }
            : {}),
        },
        r.live
          ? { element: action.element || null, parents: action.parents || [] }
          : lineage(tree(base, key), action.index),
      ),
    );
  } else if (action.kind === "restore") {
    const saved = trash.get(base + action.id);
    if (!saved || n) throw Error("La nota ya no se puede recuperar");
    list.splice(saved.index, 0, saved.note);
    if (saved.crop) fs.writeFileSync(cropFile(base, action.id), saved.crop);
    trash.delete(base + action.id);
  } else if (action.kind === cropKind && !n) {
    fs.rmSync(cropFile(base, action.id), { force: true });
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
      if (action.expected !== undefined && action.expected !== n.text)
        return data;
      if (n.status !== "No resuelta" || n.agent_reply || !action.text?.trim())
        throw Error("La nota esta cerrada, ya tiene respuesta o falta texto");
      n.agent_reply = action.text.trim();
      n.review = true;
    }
    if (action.kind === cropKind) {
      delete n.crop_error;
      Object.assign(n, action.patch);
    }
    if (action.kind === "recrop") {
      delete n.crop;
      delete n.crop_error;
    }
    if (action.kind === "delete") {
      const image = cropFile(base, n.id);
      trash.set(base + n.id, {
        note: n,
        index: i,
        crop: fs.existsSync(image) ? fs.readFileSync(image) : null,
      });
      list.splice(i, 1);
      fs.rmSync(image, { force: true });
    }
    if (action.kind === "return") {
      delete n.review;
      delete n.agent_reply;
    }
    if (
      action.kind === "edit" &&
      action.text !== undefined &&
      action.text !== n.text
    ) {
      delete n.review;
      delete n.agent_reply;
    }
    if (action.kind === "edit")
      for (const k of ["status", "text"])
        if (typeof action[k] === "string") n[k] = action[k];
    if (action.kind === "move") {
      const j = list.findIndex(
        (note) => note.id === action.target && note.key === n.key,
      );
      if (j >= 0) [list[i], list[j]] = [list[j], list[i]];
    }
  }
  await atomic(file, JSON.stringify(data, null, 2));
  await atomic(base + "notes.md", markdown(r, list));
  return { ...data, id: action.id };
}
export async function start(cmd, o, dir, rounds, config, live) {
  if (cmd === "export") {
    for (const r of rounds().filter((r) => !o.round || o.round === r.id))
      await update(dir + r.id + "/", r, { kind: "export" });
    return;
  }
  let origin,
    queue = Promise.resolve(),
    crops = Promise.resolve();
  const home = dir.slice(0, -"rounds/".length);
  const folder = process.cwd().replaceAll("\\", "/") + "/" + home;
  const baseOf = (r) => (r.live ? home + "live/" : dir + r.id + "/");
  function change(r, action) {
    const task = queue.then(() => update(baseOf(r), r, action));
    queue = task.catch(() => {});
    return task;
  }
  // La nota ya esta guardada cuando se hace el recorte: un fallo aqui nunca pierde el texto.
  async function shoot(r, id, html) {
    const base = baseOf(r);
    const note = read(base + "notes.json").notes.find((n) => n.id === id);
    if (!note || note.crop) return;
    const screen = r.screens.find((s) => s.key === note.key);
    let patch;
    try {
      if (!screen) throw Error("La vista ya no existe");
      if (r.live && html === null)
        throw Error("No se pudo copiar la vista actual");
      const shot =
        r.live && html
          ? await (await import("./live/browser.js")).frozenShot(screen, html)
          : r.live
            ? await live.snapshot(screen, note)
            : { image: base + "screens/" + screen.key + ".png" };
      patch = await crop(base, screen, { ...note, ...shot }, shot.image);
    } catch (error) {
      console.error(error.message);
      patch = { crop_error: error.message.split("\n")[0].slice(0, 200) };
    }
    await change(r, { kind: cropKind, id, patch });
  }
  const queueCrop = (r, id, html) =>
    (crops = crops
      .then(() => shoot(r, id, html))
      .catch((error) => console.error(error.message)));
  for (const r of [...rounds(), ...(live ? [live.round] : [])])
    if (fs.existsSync(baseOf(r) + "notes.json"))
      for (const n of read(baseOf(r) + "notes.json").notes)
        if (!n.crop && !n.crop_error) queueCrop(r, n.id, null);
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
        "/actions.js": "text/javascript",
        "/agent.js": "text/javascript",
        "/app.js": "text/javascript",
        "/board.js": "text/javascript",
        "/editor.js": "text/javascript",
        "/keyboard.js": "text/javascript",
        "/navigation.js": "text/javascript",
        "/notes.js": "text/javascript",
        "/selection.js": "text/javascript",
        "/styles.js": "text/javascript",
        "/view.js": "text/javascript",
        "/voice.js": "text/javascript",
        "/commands.js": "text/javascript",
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
          if (
            text.length >
            (["/notes", "/import"].includes(p) ? 16000000 : 100000)
          )
            throw Error("Peticion demasiado larga");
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
          if (action.kind === "start") {
            const r = [...rounds(), live?.round].find(
              (r) => r && r.id === action.round,
            );
            const targets =
              r && Array.isArray(action.ids)
                ? read(baseOf(r) + "notes.json").notes.filter(
                    (n) =>
                      action.ids.includes(n.id) &&
                      n.status === "No resuelta" &&
                      !n.agent_reply,
                  )
                : [];
            worker.start(
              action.agent,
              action.prompt,
              async (text) => {
                for (const target of targets) {
                  const n = read(baseOf(r) + "notes.json").notes.find(
                    (n) => n.id === target.id,
                  );
                  if (
                    n &&
                    n.text === target.text &&
                    n.status === "No resuelta" &&
                    !n.agent_reply
                  )
                    await change(r, {
                      kind: replyKind,
                      id: n.id,
                      text:
                        text
                          .split("\n")
                          .map((line) =>
                            line
                              .replace(/^\s*(?:[-*+]\s+)?(?:\*\*)?/, "")
                              .replace(/\*\*\s*:/, ":")
                              .replace(/:\*\*/, ":"),
                          )
                          .find((line) => line.startsWith("#" + n.id + ":"))
                          ?.split(":")
                          .slice(1)
                          .join(":")
                          .trim() || text,
                      expected: target.text,
                    });
                }
              },
              () => {
                if (!action.ids?.length) return;
                const current = r ? read(baseOf(r) + "notes.json").notes : [];
                if (
                  targets.length !== action.ids.length ||
                  targets.some(
                    (t) =>
                      !current.some(
                        (n) =>
                          n.id === t.id &&
                          n.text === t.text &&
                          n.status === "No resuelta" &&
                          !n.agent_reply,
                      ),
                  )
                )
                  throw Error(
                    "Peticion cancelada porque las notas han cambiado. Revisa y vuelve a aplicar.",
                  );
              },
            );
          } else if (action.kind === "drop") worker.drop(action.id);
          else if (action.kind === "stop") worker.stop();
          else if (action.kind === "undo") worker.undo(action.id);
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
      if (p === "/viewport" && post && live?.resize) {
        const { width, height } = await body();
        return json({ round: live.resize(Number(width), Number(height)) });
      }
      if (p === "/route" && post && live?.addRoute) {
        const { path: routePath } = await body();
        return json(live.addRoute(routePath));
      }
      if (p === "/import" && post) {
        const { name, data, roundId } = await body();
        const raw = String(data || "").replace(
          /^data:image\/[a-z+]+;base64,/i,
          "",
        );
        if (!raw) throw Error("Falta la imagen");
        const buf = Buffer.from(raw, "base64");
        const slug = (s) =>
          String(s || "captura")
            .normalize("NFD")
            .replace(/[\u0300-\u036f]/g, "")
            .replace(/[^a-zA-Z0-9_-]+/g, "-")
            .slice(0, 90) || "captura";
        const task = queue.then(async () => {
          const id =
            roundId && /^[a-zA-Z0-9_-]+$/.test(roundId)
              ? roundId
              : rounds()[0]?.id || "capturas";
          const base = dir + id + "/";
          const file = base + "round.json";
          fs.mkdirSync(base + "screens", { recursive: true });
          fs.mkdirSync(base + "crops", { recursive: true });
          const existingRound = fs.existsSync(file)
            ? read(file)
            : {
                version: 1,
                id,
                date: new Date().toISOString(),
                description: "Capturas",
                previous: rounds()[0]?.id || null,
                screens: [],
              };
          const screenName = String(name || "Captura").replace(/\.[^.]+$/, "");
          let part = 1;
          let key = [slug(screenName), "original", "01"].join("__");
          while (existingRound.screens.some((s) => s.key === key)) {
            part++;
            key = [
              slug(screenName),
              "original",
              String(part).padStart(2, "0"),
            ].join("__");
          }
          const { width, height } = await sharp(buf)
            .rotate()
            .png()
            .toFile(base + "screens/" + key + ".png");
          existingRound.screens.push({
            key,
            name: screenName,
            variant: "original",
            part,
            width,
            height,
          });
          if (!fs.existsSync(base + "notes.json"))
            await atomic(
              base + "notes.json",
              JSON.stringify({ version: 1, next: 1, notes: [] }, null, 2),
            );
          if (!fs.existsSync(base + "notes.md"))
            await atomic(
              base + "notes.md",
              "# " + existingRound.description + "\n\nSin notas.\n",
            );
          await atomic(file, JSON.stringify(existingRound, null, 2));
          const allRounds = rounds();
          if (live) allRounds.unshift(live.round);
          return { rounds: allRounds, roundId: id, key };
        });
        queue = task.catch(() => {});
        return json(await task);
      }
      if (p === "/quick" && post) {
        const { index, text } = await body();
        if (
          !Number.isInteger(index) ||
          index < 0 ||
          index >= 9 ||
          typeof text !== "string" ||
          text.length > 500
        )
          throw Error("Nota rapida no valida");
        queue = queue.then(async () => {
          const file = home + "config.json";
          const saved = read(file);
          saved.quickNotes ??= [];
          saved.quickNotes[index] = text;
          await atomic(file, JSON.stringify(saved, null, 2));
        });
        const saved = queue;
        queue = queue.catch(() => {});
        await saved;
        return json(true);
      }
      if (p === "/rounds")
        return json({
          project: config.project,
          rounds: rs,
          instance,
          folder,
          quickNotes: read(home + "config.json").quickNotes,
        });
      const r = rs.find((r) => r.id === url.searchParams.get("r"));
      if (!r) return res.writeHead(404).end();
      const base = baseOf(r);
      if (p === "/notes") {
        if (req.method === "GET") {
          if (url.searchParams.get("wait") === "1")
            await Promise.race([crops, wait(10000)]);
          return json(read(base + "notes.json"));
        }
        if (!post) return res.writeHead(403).end();
        const action = await body();
        const result = await change(r, action);
        if (["add", "recrop", "restore"].includes(action.kind))
          queueCrop(
            r,
            action.id,
            action.kind === "restore" ? null : action.html,
          );
        return json(result);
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
      if (p === "/crop") {
        const id = Number(url.searchParams.get("id"));
        if (!Number.isInteger(id) || id < 1) return res.writeHead(400).end();
        const file = cropFile(base, id);
        if (!fs.existsSync(file)) return res.writeHead(404).end();
        return send("image/png", fs.readFileSync(file));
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
      res.writeHead(400).end("No se pudo completar la operacion");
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
