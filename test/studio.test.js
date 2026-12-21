import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { chromium } from "playwright";
import { build } from "esbuild";

const fake = `
const fs = require("node:fs");
let input = "";
process.stdin.on("data", (d) => (input += d)).on("end", () => {
  fs.appendFileSync("agent.log", process.argv.slice(2).join(" ") + "\\n" + input + "\\n----\\n");
  const out = (e) => console.log(JSON.stringify(e));
  out({ type: "system", subtype: "init", session_id: "sesion-1" });
  out({ type: "assistant", message: { content: [{ type: "tool_use", name: "TodoWrite", input: { todos: [{ content: "Cambiar el texto", status: "completed" }] } }] } });
  out({ type: "assistant", message: { content: [{ type: "tool_use", name: "Edit", input: { file_path: process.cwd() + "/Card.tsx" } }] } });
  fs.writeFileSync("Card.tsx", fs.readFileSync("Card.tsx", "utf8").replace("Primera vista", "Cambio del agente"));
  fs.writeFileSync("usuario.txt", "edicion del usuario durante la ejecucion");
  out({ type: "assistant", message: { content: [{ type: "text", text: "He cambiado Card.tsx" }] } });
  out({ type: "result", subtype: "success", is_error: false });
});
`;

async function until(check) {
  for (let i = 0; i < 60; i++) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw Error("Tiempo agotado");
}

async function server(t, args, cwd, env = {}) {
  const child = spawn(
    process.execPath,
    [process.cwd() + "/cli.js", ...args, "--no-open", "--port", "0"],
    { cwd, env: { ...process.env, ...env } },
  );
  t.after(() => child.kill());
  child.stderr.pipe(process.stderr);
  return Promise.race([
    once(child.stdout, "data").then(([data]) => String(data).trim()),
    once(child, "exit").then(() => {
      throw Error("Servidor detenido");
    }),
  ]);
}

async function browse(t, origin) {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const p = await browser.newPage({ viewport: { width: 1366, height: 920 } });
  p.setDefaultTimeout(9000);
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  await p.goto(origin);
  return { p, errors };
}

test(
  "agente desde el tablero: estilo, capas, nota, deshacer y commit",
  { timeout: 60000 },
  async (t) => {
    fs.mkdirSync("output", { recursive: true });
    const cwd = fs.mkdtempSync(process.cwd() + "/output/studio-");
    console.log(cwd);
    const card = cwd + "/Card.tsx";
    const original =
      'import {View,Text} from "react-native"\nexport default function Card(){return <View><Text>Primera vista</Text></View>}\n';
    fs.writeFileSync(card, original);
    fs.writeFileSync(cwd + "/fake.cjs", fake);
    const git = (...a) => execFileSync("git", a, { cwd }).toString().trim();
    git("init", "-q");
    git("config", "user.email", "test@example.com");
    git("config", "user.name", "Test");
    fs.writeFileSync(cwd + "/.gitignore", ".ui-review/\nagent.log\nfake.cjs\n");
    git("add", "-A");
    git("commit", "-qm", "inicio");
    fs.mkdirSync(cwd + "/inner");
    execFileSync("git", ["init", "-q"], { cwd: cwd + "/inner" });
    fs.writeFileSync(cwd + "/inner/a.txt", "x");
    const origin = await server(t, ["live", cwd, "--entry", "Card.tsx"], cwd, {
      UI_REVIEW_CLAUDE: '"' + process.execPath + '" "' + cwd + '/fake.cjs"',
    });
    const { p, errors } = await browse(t, origin);
    const frame = p.frameLocator("iframe");
    const text = frame.getByText("Primera vista");
    await text.waitFor();

    await p.waitForSelector("#layers button");
    assert.ok(await p.locator("#layers button", { hasText: "Text" }).count());
    await p.locator("#layers button", { hasText: "Text" }).last().click();
    await p.waitForSelector("dialog[open]");
    assert.match(await p.innerText("#source"), /Card\.tsx:2/);
    await p.click("#cancel");

    await p.selectOption("#mode", "Estilo");
    const r = await text.boundingBox();
    await p.mouse.click(r.x + r.width / 2, r.y + r.height / 2);
    await p.waitForSelector("#f-fontSize");
    assert.match(await p.innerText("#style-target"), /Card\.tsx:2/);
    await p.fill("#f-fontSize", "31px");
    await p.press("#f-fontSize", "Enter");
    await until(
      async () =>
        (await text.evaluate((el) => getComputedStyle(el).fontSize)) === "31px",
    );
    assert.equal(
      await text.evaluate((el) => getComputedStyle(el).fontSize),
      "31px",
    );
    await p.click("#style-apply");
    await p.waitForSelector(".event.done");
    const log = () => fs.readFileSync(cwd + "/agent.log", "utf8");
    assert.match(log(), /fontSize: \d+px -> 31px/);
    assert.match(log(), /Card\.tsx:2/);
    assert.doesNotMatch(log(), /--resume/);
    assert.match(fs.readFileSync(card, "utf8"), /Cambio del agente/);
    await frame.getByText("Cambio del agente").waitFor();
    assert.match(await p.innerText("#log"), /Plan[\s\S]*Cambiar el texto/);
    assert.match(await p.innerText("#log"), /Edit Card\.tsx/);
    assert.match(await p.innerText("#undo"), /Deshacer \(1\)/);

    await p.click("#undo");
    await p.waitForSelector(".event.undo");
    assert.equal(
      fs.readFileSync(card, "utf8").replaceAll("\r\n", "\n"),
      original,
    );
    assert.equal(git("status", "--porcelain"), "?? inner/\n?? usuario.txt");
    await text.waitFor();

    await p.selectOption("#mode", "Elemento");
    await p.click("#tab-notes");
    const b = await text.boundingBox();
    await p.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
    await p.fill("#text", "Cambiar el titulo");
    await p.click("#save-apply");
    await p.waitForFunction(
      () => document.querySelectorAll(".event.done").length === 2,
    );
    assert.match(log(), /--resume sesion-1/);
    assert.match(log(), /#1 \[No me gusta\][\s\S]*Cambiar el titulo/);
    assert.match(log(), /Recorte: .*crops\/note-01\.png/);

    fs.rmSync(cwd + "/inner", { recursive: true, force: true });
    await p.click("#commit");
    await p.waitForSelector("#git[open]");
    assert.match(await p.innerText("#changes"), /Card\.tsx/);
    await p.fill("#message", "fix(ui): cambiar el titulo");
    await p.click("#git-save");
    await p.waitForSelector("#git", { state: "hidden" });
    assert.equal(git("log", "-1", "--format=%s"), "fix(ui): cambiar el titulo");
    assert.equal(git("status", "--porcelain"), "");

    await p.click("#reset");
    await p.waitForFunction(() => !document.querySelector(".event.done"));
    await p.screenshot({ path: cwd + "/agente.png" });
    assert.deepEqual(errors, []);
  },
);

test(
  "app web en vivo por proxy con componentes React",
  { timeout: 60000 },
  async (t) => {
    fs.mkdirSync("output", { recursive: true });
    const cwd = fs.mkdtempSync(process.cwd() + "/output/web-");
    const bundle = (
      await build({
        stdin: {
          contents:
            'import {createRoot} from "react-dom/client";\nfunction Card(){return <main><h1>Pedidos</h1><button id="enviar">Enviar pedido</button></main>}\ncreateRoot(document.getElementById("root")).render(<Card/>);',
          loader: "jsx",
          resolveDir: process.cwd(),
          sourcefile: "app.jsx",
        },
        bundle: true,
        write: false,
        jsx: "automatic",
        jsxDev: true,
        define: { "process.env.NODE_ENV": '"development"' },
      })
    ).outputFiles[0].text;
    const app = http.createServer((req, res) => {
      if (req.url === "/app.js") {
        res.writeHead(200, { "Content-Type": "text/javascript" });
        return res.end(bundle);
      }
      res.writeHead(200, {
        "Content-Type": "text/html",
        "Content-Security-Policy": "script-src 'self'",
        "X-Frame-Options": "DENY",
      });
      res.end(
        '<!doctype html><html><head><title>App</title></head><body style="margin:0;font:16px sans-serif"><div id="root"></div><script src="/app.js"></script></body></html>',
      );
    });
    app.listen(0, "127.0.0.1");
    await once(app, "listening");
    t.after(() => app.close());
    const url = "http://127.0.0.1:" + app.address().port;
    const origin = await server(
      t,
      ["web", cwd, "--url", url, "--width", "600", "--height", "500"],
      cwd,
    );
    const { p, errors } = await browse(t, origin);
    const frame = p.frameLocator("iframe");
    const send = frame.getByText("Enviar pedido");
    await send.waitFor();
    await p.waitForSelector("#layers button");
    assert.ok(await p.locator("#layers button", { hasText: "Card" }).count());
    const r = await send.boundingBox();
    await p.mouse.move(r.x + 5, r.y + 5);
    await p.mouse.click(r.x + 5, r.y + 5);
    await p.waitForSelector("dialog[open]");
    assert.match(await p.innerText("#source"), /Card.*app\.js:\d+/);
    await p.fill("#text", "Boton mas grande");
    await p.click("#note-form .primary");
    await p.waitForSelector("article .location");
    const note = JSON.parse(
      fs.readFileSync(cwd + "/.ui-review/live/notes.json"),
    ).notes[0];
    assert.equal(note.element.selector, "#enviar");
    assert.ok(note.element.components.includes("Card"));
    assert.match(note.url, /^http:\/\/127\.0\.0\.1:\d+\/$/);
    assert.ok(fs.existsSync(cwd + "/.ui-review/live/crops/note-01.png"));

    await p.selectOption("#mode", "Estilo");
    await until(async () => {
      await p.mouse.click(r.x + 5, r.y + 5);
      return p.locator("#f-backgroundColor").isVisible();
    });
    await p.fill("#f-backgroundColor", "rgb(200, 0, 0)");
    await p.press("#f-backgroundColor", "Enter");
    await until(
      async () =>
        (await send.evaluate((el) => getComputedStyle(el).backgroundColor)) ===
        "rgb(200, 0, 0)",
    );
    assert.equal(
      await send.evaluate((el) => getComputedStyle(el).backgroundColor),
      "rgb(200, 0, 0)",
    );
    await p.screenshot({ path: cwd + "/web.png" });
    assert.deepEqual(errors, []);
  },
);
