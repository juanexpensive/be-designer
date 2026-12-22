import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import net from "node:net";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { settle, warm } from "./browser.js";
const here = fileURLToPath(new URL(".", import.meta.url));

function routes(root) {
  const found = new Set(["/"]);
  const walk = (dir, base, pages) => {
    if (!fs.existsSync(dir)) return;
    for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
      if (found.size >= 40) return;
      const name = d.name;
      if (d.isDirectory()) {
        if (/^[[@_]|^node_modules$|^api$/.test(name)) continue;
        walk(
          path.join(dir, name),
          /^\(.*\)$/.test(name) ? base : base + "/" + name,
          pages,
        );
      } else if (/\.(t|j)sx?$/.test(name)) {
        const stem = name.replace(/\.(t|j)sx?$/, "");
        if (pages) {
          if (/^[[_]/.test(stem)) continue;
          found.add(stem === "index" ? base || "/" : base + "/" + stem);
        } else if (stem === "page") found.add(base || "/");
      }
    }
  };
  for (const prefix of ["", "src/"]) {
    walk(path.join(root, prefix + "app"), "", false);
    walk(path.join(root, prefix + "pages"), "", true);
  }
  return [...found];
}

function manager(root) {
  if (fs.existsSync(path.join(root, "pnpm-lock.yaml"))) return "pnpm";
  if (fs.existsSync(path.join(root, "yarn.lock"))) return "yarn";
  if (["bun.lock", "bun.lockb"].some((f) => fs.existsSync(path.join(root, f))))
    return "bun";
  return "npm";
}

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

async function staticServer(root) {
  const base = fs.existsSync(path.join(root, "index.html"))
    ? root
    : fs.existsSync(path.join(root, "public/index.html"))
      ? path.join(root, "public")
      : null;
  if (!base) return null;
  const realBase = fs.realpathSync(base);
  const srv = http.createServer((req, res) => {
    let reqPath;
    try {
      reqPath = decodeURIComponent(
        new URL(req.url, "http://127.0.0.1").pathname,
      );
    } catch {
      return res.writeHead(400).end("Ruta no valida");
    }
    let file = path.resolve(
      realBase,
      "." + (reqPath === "/" ? "/index.html" : reqPath),
    );
    if (file !== realBase && !file.startsWith(realBase + path.sep))
      return res.writeHead(403).end();
    if (!fs.existsSync(file)) return res.writeHead(404).end("No encontrado");
    let realFile;
    try {
      realFile = fs.realpathSync(file);
    } catch {
      return res.writeHead(404).end("No encontrado");
    }
    if (realFile !== realBase && !realFile.startsWith(realBase + path.sep))
      return res.writeHead(403).end();
    if (fs.statSync(realFile).isDirectory()) {
      realFile = path.join(realFile, "index.html");
      if (!fs.existsSync(realFile))
        return res.writeHead(404).end("No encontrado");
      realFile = fs.realpathSync(realFile);
      if (realFile !== realBase && !realFile.startsWith(realBase + path.sep))
        return res.writeHead(403).end();
    }
    const ext = path.extname(realFile).toLowerCase();
    res.writeHead(200, {
      "Content-Type": mimeTypes[ext] || "application/octet-stream",
    });
    fs.createReadStream(realFile).pipe(res);
  });
  srv.listen(0, "127.0.0.1");
  await once(srv, "listening");
  process.once("exit", () => srv.close());
  return "http://127.0.0.1:" + srv.address().port;
}

async function devServer(root) {
  const pkgPath = path.join(root, "package.json");
  if (!fs.existsSync(pkgPath)) {
    const served = await staticServer(root);
    if (served) return served;
    throw Error(
      "No se encontro package.json ni index.html en " +
        root +
        ". Indica --url http://localhost:PUERTO",
    );
  }
  const scripts = JSON.parse(fs.readFileSync(pkgPath, "utf8")).scripts || {};
  const script = ["dev", "start"].find((s) => scripts[s]);
  if (!script) {
    const served = await staticServer(root);
    if (served) return served;
    throw Error(
      "Sin script dev o start en package.json. Indica --url http://localhost:PUERTO",
    );
  }
  const child = spawn(manager(root) + " run " + script, {
    cwd: root,
    shell: true,
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, BROWSER: "none", FORCE_COLOR: "0" },
  });
  const stop = () => {
    if (child.exitCode !== null) return;
    if (process.platform === "win32")
      spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
        windowsHide: true,
        stdio: "ignore",
      });
    else child.kill();
  };
  process.once("exit", stop);
  for (const signal of ["SIGINT", "SIGTERM"])
    process.once(signal, () => {
      stop();
      process.exit();
    });
  let log = "";
  const url = await new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(Error("El servidor de desarrollo no dio su URL:\n" + log)),
      90000,
    );
    const read = (data) => {
      log = (log + data).slice(-3000);
      const match = log
        .replace(/\x1b\[[0-9;]*m/g, "")
        .match(/https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0):\d+/);
      if (match) {
        clearTimeout(timer);
        resolve(match[0].replace("0.0.0.0", "127.0.0.1"));
      }
    };
    child.stdout.on("data", read);
    child.stderr.on("data", read);
    child.on("exit", (code) => {
      clearTimeout(timer);
      reject(
        Error("El servidor de desarrollo termino (" + code + "):\n" + log),
      );
    });
  });
  child.stdout.resume();
  child.stderr.resume();
  return url;
}

async function bridgeScript() {
  const result = await build({
    stdin: {
      contents:
        'import { bridge } from "./bridge.js";' +
        'import { info } from "./react-info.js";' +
        'const start = () => bridge({ root: document.body, info, origin: "__BE_DESIGNER_BOARD__" });' +
        'if (window.parent !== window) document.body ? start() : addEventListener("DOMContentLoaded", start);' +
        "else window.reviewStart = start;",
      resolveDir: here,
    },
    bundle: true,
    write: false,
    format: "iife",
    minifyWhitespace: true,
  });
  return result.outputFiles[0].text;
}

export async function connect(repo, o, base) {
  const root = fs.realpathSync(repo);
  const target = new URL(o.url || (await devServer(root)));
  let width = Number(o.width || 1280),
    height = Number(o.height || 800);
  if (
    ![width, height].every((x) => Number.isInteger(x) && x >= 240 && x <= 4096)
  )
    throw Error("Tamano no valido");
  const script = await bridgeScript();
  const tag = '<script src="/__be-designer/bridge.js"></script>';
  const local = (host) => /^(?:127\.0\.0\.1|localhost):\d+$/.test(host || "");
  const own = (value) =>
    value === origin || value === origin.replace("127.0.0.1", "localhost");
  const proxy = http.createServer((req, res) => {
    if (!local(req.headers.host)) return res.writeHead(403).end();
    if (req.url === "/__be-designer/bridge.js") {
      res.writeHead(200, {
        "Content-Type": "text/javascript",
        "Cache-Control": "no-store",
      });
      return res.end(
        script.replace("__BE_DESIGNER_BOARD__", api.board || "null"),
      );
    }
    const headers = {
      ...req.headers,
      host: target.host,
      "accept-encoding": "identity",
    };
    if (own(headers.origin)) headers.origin = target.origin;
    const from = headers.referer?.match(/^https?:\/\/[^/]+/)?.[0];
    if (own(from))
      headers.referer = target.origin + headers.referer.slice(from.length);
    const up = http.request(
      {
        hostname: target.hostname,
        port: target.port,
        path: req.url,
        method: req.method,
        headers,
      },
      async (r) => {
        const h = { ...r.headers };
        delete h["content-security-policy"];
        delete h["x-frame-options"];
        if (h.location?.startsWith(target.origin))
          h.location = h.location.slice(target.origin.length) || "/";
        if (!/text\/html/.test(h["content-type"] || "")) {
          res.writeHead(r.statusCode, h);
          return r.pipe(res);
        }
        const chunks = [];
        for await (const c of r) chunks.push(c);
        const html = Buffer.concat(chunks).toString("utf8");
        const out = /<head(?:\s[^>]*)?>/i.test(html)
          ? html.replace(/<head(?:\s[^>]*)?>/i, (m) => m + tag)
          : tag + html;
        delete h["content-length"];
        delete h["transfer-encoding"];
        res.writeHead(r.statusCode, h);
        res.end(out);
      },
    );
    up.on("error", () => {
      if (!res.headersSent)
        res.writeHead(502, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("No responde " + target.origin);
    });
    req.pipe(up);
  });
  proxy.on("upgrade", (req, socket, head) => {
    if (!local(req.headers.host)) return socket.destroy();
    const up = net.connect(Number(target.port || 80), target.hostname, () => {
      const lines = [req.method + " " + req.url + " HTTP/1.1"];
      for (let i = 0; i < req.rawHeaders.length; i += 2) {
        const key = req.rawHeaders[i];
        let value = req.rawHeaders[i + 1];
        if (/^host$/i.test(key)) value = target.host;
        if (/^origin$/i.test(key) && own(value)) value = target.origin;
        lines.push(key + ": " + value);
      }
      up.write(lines.join("\r\n") + "\r\n\r\n");
      up.write(head);
      socket.pipe(up).pipe(socket);
    });
    up.on("error", () => socket.destroy());
    socket.on("error", () => up.destroy());
  });
  proxy.listen(o.proxy ? Number(o.proxy) : 0, "127.0.0.1");
  await once(proxy, "listening");
  const origin = "http://127.0.0.1:" + proxy.address().port;
  fs.mkdirSync(base + "crops", { recursive: true });
  const link = base + "repo.json";
  let savedRoutes = [];
  if (fs.existsSync(link)) {
    const prev = JSON.parse(fs.readFileSync(link, "utf8"));
    if (prev.root !== root || !prev.web)
      throw Error("Usa otra carpeta de trabajo para este repositorio o vista");
    if (Array.isArray(prev.routes)) savedRoutes = prev.routes;
  }
  const initialRoutes = [...new Set([...routes(root), ...savedRoutes])];
  const screens = initialRoutes.map((route, view) => ({
    key: "route-" + Buffer.from(route).toString("base64url"),
    name: route,
    view,
    file: route,
    url: origin + route,
    part: 1,
    width,
    height,
    variant: "web",
  }));
  const round = {
    version: 1,
    id: "@live",
    description: "App web",
    date: new Date().toISOString(),
    screens,
    live: true,
    web: true,
    proxy: origin,
  };
  const writeIdentity = () =>
    fs.writeFileSync(
      link,
      JSON.stringify({
        root,
        web: true,
        ...(savedRoutes.length ? { routes: savedRoutes } : {}),
      }),
    );
  writeIdentity();
  if (!fs.existsSync(base + "notes.json"))
    fs.writeFileSync(
      base + "notes.json",
      JSON.stringify({ version: 1, next: 1, notes: [] }),
    );
  if (!fs.existsSync(base + "notes.md"))
    fs.writeFileSync(base + "notes.md", "# App web\n");
  warm().catch(() => {});
  const api = {
    board: null,
    root,
    round,
    proxy: origin,
    async revision() {
      return 1;
    },
    resize(w, h) {
      if (![w, h].every((x) => Number.isInteger(x) && x >= 240 && x <= 4096))
        throw Error("Tamano no valido");
      width = w;
      height = h;
      for (const s of round.screens) {
        s.width = w;
        s.height = h;
      }
      return round;
    },
    addRoute(routePath) {
      let raw = String(routePath || "").trim();
      if (/^https?:\/\//i.test(raw)) {
        try {
          const parsed = new URL(raw);
          raw = parsed.pathname + parsed.search + parsed.hash;
        } catch {}
      }
      const normalized = "/" + raw.replace(/^\/+/, "");
      let screen = round.screens.find((s) => s.name === normalized);
      if (!screen) {
        screen = {
          key: "route-" + Buffer.from(normalized).toString("base64url"),
          name: normalized,
          view: round.screens.length,
          file: normalized,
          url: origin + normalized,
          part: 1,
          width,
          height,
          variant: "web",
        };
        round.screens.push(screen);
        if (!savedRoutes.includes(normalized)) {
          savedRoutes.push(normalized);
          writeIdentity();
        }
      }
      return { round, screen };
    },
    async snapshot(s, note) {
      const { pathname, search, hash } = new URL(note.url || s.url);
      const context = await (
        await warm()
      ).newContext({ viewport: { width, height } });
      try {
        const page = await context.newPage();
        await page.goto(origin + pathname + search + hash, {
          waitUntil: "load",
          timeout: 20000,
        });
        await page.evaluate(() => window.reviewStart?.());
        return await settle(page, note, 8000);
      } finally {
        await context.close();
      }
    },
  };
  return api;
}
