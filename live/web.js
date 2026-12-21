import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import net from "node:net";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";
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

async function devServer(root) {
  const scripts =
    JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"))
      .scripts || {};
  const script = ["dev", "start"].find((s) => scripts[s]);
  if (!script) throw Error("Sin script dev en package.json. Usa --url");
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
        'const start = () => bridge({ root: document.body, info, origin: "__UI_REVIEW_BOARD__" });' +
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
  const width = Number(o.width || 1280),
    height = Number(o.height || 800);
  if (
    ![width, height].every((x) => Number.isInteger(x) && x >= 240 && x <= 4096)
  )
    throw Error("Tamano no valido");
  const script = await bridgeScript();
  const tag = '<script src="/__ui-review/bridge.js"></script>';
  const local = (host) => /^(?:127\.0\.0\.1|localhost):\d+$/.test(host || "");
  const own = (value) =>
    value === origin || value === origin.replace("127.0.0.1", "localhost");
  const proxy = http.createServer((req, res) => {
    if (!local(req.headers.host)) return res.writeHead(403).end();
    if (req.url === "/__ui-review/bridge.js") {
      res.writeHead(200, {
        "Content-Type": "text/javascript",
        "Cache-Control": "no-store",
      });
      return res.end(
        script.replace("__UI_REVIEW_BOARD__", api.board || "null"),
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
  const screens = routes(root).map((route, view) => ({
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
  fs.mkdirSync(base + "crops", { recursive: true });
  const link = base + "repo.json";
  const identity = JSON.stringify({ root, web: true, width, height });
  if (fs.existsSync(link) && fs.readFileSync(link, "utf8") !== identity)
    throw Error("Usa otra carpeta de trabajo para este repositorio o vista");
  fs.writeFileSync(link, identity);
  if (!fs.existsSync(base + "notes.json"))
    fs.writeFileSync(
      base + "notes.json",
      JSON.stringify({ version: 1, next: 1, notes: [] }),
    );
  if (!fs.existsSync(base + "notes.md"))
    fs.writeFileSync(base + "notes.md", "# App web\n");
  const api = {
    board: null,
    root,
    round,
    proxy: origin,
    async revision() {
      return 1;
    },
    async snapshot(s, action) {
      const url = new URL(action.url || s.url, origin);
      if (url.origin !== origin) throw Error("URL ajena a la app");
      const browser = await chromium.launch();
      try {
        return await capture(browser, url, action);
      } catch (error) {
        throw Error(
          "No se pudo abrir la pagina en Chromium para el recorte: " +
            error.message.split("\n")[0],
        );
      } finally {
        await browser.close();
      }
    },
  };
  async function capture(browser, url, action) {
    const page = await browser.newPage({ viewport: { width, height } });
    await page.goto(url.href, { waitUntil: "load", timeout: 20000 });
    await page.evaluate(() => window.reviewStart?.());
    await page.waitForFunction(() => window.reviewTree?.length, null, {
      timeout: 8000,
    });
    await page.evaluate(async (offset) => {
      await document.fonts.ready;
      window.scrollPreview(offset);
    }, action.offset || 0);
    const elements = await page.evaluate(() => window.reviewTree);
    const same = (e) =>
      JSON.stringify(e.source) === JSON.stringify(action.source) &&
      e.text === action.anchorText;
    if (action.index != null && !same(elements[action.index] || {})) {
      const index = elements.findIndex(same);
      action.index = index >= 0 ? index : null;
    }
    return { elements, image: await page.screenshot() };
  }
  return api;
}
