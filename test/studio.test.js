import { test, workspace, watchPage } from "../testing.js";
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
  watchPage(t, p);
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
    const cwd = workspace(t, "studio");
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
    fs.writeFileSync(
      cwd + "/.gitignore",
      ".be-designer/\nagent.log\nfake.cjs\n",
    );
    git("add", "-A");
    git("commit", "-qm", "inicio");
    fs.mkdirSync(cwd + "/inner");
    execFileSync("git", ["init", "-q"], { cwd: cwd + "/inner" });
    fs.writeFileSync(cwd + "/inner/a.txt", "x");
    const origin = await server(t, ["live", cwd, "--entry", "Card.tsx"], cwd, {
      BE_DESIGNER_CLAUDE: '"' + process.execPath + '" "' + cwd + '/fake.cjs"',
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

    await p.keyboard.press("s");
    const r = await text.boundingBox();
    await p.mouse.click(r.x + r.width / 2, r.y + r.height / 2);
    await p.waitForSelector("#f-fontSize");
    assert.match(await p.innerText("#style-target"), /Card\.tsx:2/);
    await p.fill("#f-fontSize", "20px");
    await p.press("#f-fontSize", "Shift+ArrowUp");
    await p.press("#f-fontSize", "ArrowUp");
    assert.equal(await p.inputValue("#f-fontSize"), "31px");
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

    await p.click('#tools [data-tool="element"]');
    await p.click("#tab-notes");
    const b = await text.boundingBox();
    await p.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
    await p.fill("#text", "Cambiar el titulo");
    await p.click("#save-apply");
    await p.waitForFunction(
      () => document.querySelectorAll(".event.done").length === 2,
    );
    assert.match(log(), /--resume sesion-1/);
    assert.match(log(), /#1 Card\.tsx \/ claro[^\n]*Cambiar el titulo/);
    assert.match(log(), /Recorte: .*crops\/note-01\.png/);

    await p.click("#tab-notes");
    await p.waitForSelector("article .reply");
    assert.match(await p.innerText("article .reply"), /He cambiado Card/);
    await p.click("#tab-agent");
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
    const cwd = workspace(t, "web");
    const bundle = (
      await build({
        stdin: {
          contents:
            'import {createRoot} from "react-dom/client";\nfunction Card(){return <main><h1>Pedidos</h1><button id="enviar">Enviar pedido</button><img src="/red.svg" alt="Rojo"/></main>}\ncreateRoot(document.getElementById("root")).render(<Card/>);',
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
      if (req.url === "/red.svg") {
        res.setHeader("Content-Type", "image/svg+xml");
        return res.end(
          '<svg xmlns="http://www.w3.org/2000/svg" width="50" height="50"><rect width="50" height="50" fill="red"/></svg>',
        );
      }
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
        '<!doctype html><html><head><title>App</title><style>:root{--accent:#0f00bb}</style></head><body style="margin:0;font:16px sans-serif"><div id="root"></div><script src="/app.js"></script></body></html>',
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
    await p.request.get(origin + "/notes?r=@live&wait=1");
    const note = JSON.parse(
      fs.readFileSync(cwd + "/.be-designer/live/notes.json"),
    ).notes[0];
    assert.equal(note.element.selector, "#enviar");
    assert.ok(note.element.components.includes("Card"));
    assert.match(note.url, /^http:\/\/127\.0\.0\.1:\d+\/$/);
    assert.ok(fs.existsSync(cwd + "/.be-designer/live/crops/note-01.png"));

    await p.keyboard.press("s");
    await until(async () => {
      await p.mouse.click(r.x + 5, r.y + 5);
      return p.locator("#f-backgroundColor").isVisible();
    });
    assert.equal(
      await p
        .locator("#f-backgroundColor-tokens option")
        .first()
        .getAttribute("value"),
      "var(--accent)",
    );
    await p.fill("#f-backgroundColor", "var(--accent)");
    await p.press("#f-backgroundColor", "Enter");
    await until(
      async () =>
        (await send.evaluate((el) => getComputedStyle(el).backgroundColor)) ===
        "rgb(15, 0, 187)",
    );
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
    await p.click('#tools [data-tool="element"]');
    await p.click("#tab-notes");
    const rect = await frame.getByAltText("Rojo").boundingBox();
    await p.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2);
    await p.fill("#text", "Imagen");
    await p.keyboard.press("Enter");
    await p.waitForSelector('article[data-id="2"]');
    const saved = await (
      await p.request.get(origin + "/notes?r=@live&wait=1")
    ).json();
    assert.equal(saved.notes[1].sample.toLowerCase(), "#ff0000");
    const restart = cwd + "/restart";
    const base = restart + "/.be-designer/live/";
    fs.mkdirSync(base, { recursive: true });
    delete saved.notes[1].crop;
    fs.writeFileSync(base + "notes.json", JSON.stringify(saved));
    const resumed = await server(
      t,
      ["web", restart, "--url", url, "--width", "600", "--height", "500"],
      restart,
    );
    const result = await (
      await p.request.get(resumed + "/notes?r=@live&wait=1")
    ).json();
    assert.match(result.notes[1].crop_error, /copiar la vista/);
    await p.screenshot({ path: cwd + "/web.png" });
    assert.deepEqual(errors, []);
  },
);

test("una pantalla rota deja anotar las demas", async (t) => {
  const cwd = workspace(t, "isolate");
  const icons =
    "mobile/node_modules/@expo/vector-icons/build/vendor/react-native-vector-icons/";
  function put(file, text = "") {
    fs.mkdirSync(cwd + "/" + file.slice(0, file.lastIndexOf("/")), {
      recursive: true,
    });
    fs.writeFileSync(cwd + "/" + file, text);
  }
  put(
    "mobile/src/theme.ts",
    'export function useAppTheme(){return {accent:"#ffc000"}};export const spacing={lg:16}',
  );
  put("mobile/package.json", '{"name":"teseo-mobile"}');
  for (const w of ["Regular", "Medium", "SemiBold", "Bold"])
    put("mobile/android/app/src/main/assets/fonts/Lexend-" + w + ".ttf");
  put(icons + "Fonts/MaterialCommunityIcons.ttf");
  put(icons + "glyphmaps/MaterialCommunityIcons.json", "{}");
  put(
    "mobile/src/screens/HomeScreen.tsx",
    "export function HomeScreen(){return <div>Disponible</div>}",
  );
  put(
    "mobile/src/screens/BrokenScreen.tsx",
    'import {missing} from "./missing";export function BrokenScreen(){return missing()}',
  );
  const origin = await server(t, ["live", cwd], cwd);
  const { p } = await browse(t, origin);
  await p.waitForSelector("#layers button");
  await p.locator("nav button").nth(4).click();
  await p.waitForSelector('#notice:has-text("missing")');
  assert.match(await p.innerText("#notice"), /BrokenScreen/);
  put(
    "mobile/src/screens/missing.tsx",
    "export function missing(){return <div>Reparada</div>}",
  );
  await p.frameLocator("iframe").getByText("Reparada").waitFor();
  await p.locator("nav button").first().click();
  await p.waitForSelector('#layers button:has-text("Disponible")');
  await p.keyboard.press("ArrowDown");
  await p.keyboard.press("1");
  await p.waitForSelector("article .location");
  await p.keyboard.press("s");
  const rect = await p
    .frameLocator("iframe")
    .getByText("Disponible")
    .boundingBox();
  await p.mouse.click(rect.x + 10, rect.y + 5);
  await p.waitForSelector(
    '#f-color-tokens option[value="var(--theme-accent)"]',
    { state: "attached" },
  );
  if (process.env.BOARD_CAPTURE)
    await p.screenshot({ path: "output/theme-check.png" });
  await p.waitForSelector('#f-gap-tokens option[value="var(--spacing-lg)"]', {
    state: "attached",
  });
});

test("cola, parada y deshacer por ejecucion conservan ediciones posteriores", async (t) => {
  const cwd = workspace(t, "history");
  const git = (...args) => execFileSync("git", args, { cwd });
  git("init", "-q");
  fs.writeFileSync(
    cwd + "/fake.cjs",
    `
 const fs=require("node:fs")
 let input=""
 process.stdin.on("data",d=>input+=d).on("end",()=>{
 const file=input.trim().split("\\n").at(-1)+".txt"
 Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,350);fs.writeFileSync(file,"cambio")
 console.log(JSON.stringify({type:"assistant",message:{content:[{type:"tool_use",name:"Edit",input:{file_path:process.cwd()+"/"+file}}]}}))
 console.log(JSON.stringify({type:"result",is_error:false}))
 })
 `,
  );
  const origin = await server(t, ["open"], cwd, {
    BE_DESIGNER_CLAUDE: '"' + process.execPath + '" "' + cwd + '/fake.cjs"',
  });
  const run = async (kind, prompt, id) => {
    const res = await fetch(origin + "/agent", {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({ kind, prompt, id, agent: "claude" }),
    });
    assert.ok(res.ok, await res.clone().text());
    return res.json();
  };
  const view = async () => (await fetch(origin + "/agent")).json();
  await run("start", "uno");
  await run("start", "dos");
  const state = await run("start", "tres");
  await run("drop", null, state.queue.at(-1).id);
  await until(async () => !(await view()).running);
  assert.equal(fs.existsSync(cwd + "/tres.txt"), false);
  const [first, second] = (await view()).history;
  assert.ok(first && second);
  await run("undo", null, first);
  assert.equal(fs.existsSync(cwd + "/uno.txt"), false);
  fs.writeFileSync(cwd + "/dos.txt", "manual");
  const result = await run("undo", null, second);
  assert.match(result.events.at(-1).text, /dos.txt/);
  assert.equal(fs.readFileSync(cwd + "/dos.txt", "utf8"), "manual");
  assert.ok(result.history.includes(second));
  fs.writeFileSync(cwd + "/dos.txt", "cambio");
  await run("undo", null, second);
  assert.equal(fs.existsSync(cwd + "/dos.txt"), false);
  await run("start", "cuatro");
  await run("start", "cinco");
  assert.deepEqual((await run("stop")).queue, []);
  await until(async () => !(await view()).running);
});
