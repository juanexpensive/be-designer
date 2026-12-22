import { test, workspace, watchPage } from "../testing.js";
import assert from "node:assert/strict";
import fs from "node:fs";
import childProcess, { spawn } from "node:child_process";
import { once } from "node:events";
import { chromium } from "playwright";
import { atomic, reply } from "../server.js";

const card = `import {useState} from "react"
import {View,Text,Pressable} from "react-native"
export default function Card(){
  const [open,setOpen]=useState(false)
  return <View style={{padding:20,gap:50}}>
    <Text>Uno</Text>
    <Text>Dos</Text>
    <Text>Tres</Text>
    <Pressable onPress={()=>setOpen(true)}><Text>Abrir</Text></Pressable>
    {open && <Text>Detalle abierto</Text>}
  </View>
}`;
const slowAgent = `
const fs = require("node:fs");
let input = "";
process.stdin.on("data", (d) => (input += d)).on("end", () => {
  fs.appendFileSync("agent.log", input + "\\n----\\n");
  console.log(JSON.stringify({ type: "system", subtype: "init", session_id: "s1" }));
  setTimeout(() => console.log(JSON.stringify({ type: "result", subtype: "success", is_error: false })), 2000);
});
`;
async function board(t) {
  const cwd = workspace(t, "comfort");
  fs.writeFileSync(cwd + "/Card.jsx", card);
  fs.writeFileSync(cwd + "/fake.cjs", slowAgent);
  const cli = process.cwd() + "/cli.js";
  const args = ["live", cwd, "--entry", "Card.jsx", "--no-open", "--port", "0"];
  const server = spawn(process.execPath, [cli, ...args], {
    cwd,
    env: {
      ...process.env,
      BE_DESIGNER_CLAUDE: '"' + process.execPath + '" "' + cwd + '/fake.cjs"',
    },
  });
  t.after(() => server.kill());
  let log = "";
  server.stderr.on("data", (d) => (log += d));
  const origin = String((await once(server.stdout, "data"))[0]).trim();
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  watchPage(t, p);
  p.setDefaultTimeout(6000);
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  await p.goto(origin);
  const frame = p.frameLocator("iframe");
  await frame.getByText("Uno").waitFor();
  await p.waitForSelector("#layers button");
  const file = cwd + "/.be-designer/live/notes.json";
  const at = async (text) => {
    const r = await frame.getByText(text, { exact: true }).boundingBox();
    return [r.x + r.width * 0.7, r.y + r.height / 2];
  };
  return {
    p,
    cwd,
    frame,
    errors,
    origin,
    log: () => log,
    read: () => JSON.parse(fs.readFileSync(file)).notes,
    settled: () => p.request.get(origin + "/notes?r=@live&wait=1"),
    click: async (text) => p.mouse.click(...(await at(text))),
    point: async (text) => p.mouse.move(...(await at(text))),
    texts: (...expected) =>
      p.waitForFunction(
        (expected) =>
          JSON.stringify(
            [...document.querySelectorAll("#notes > article > p")].map(
              (el) => el.textContent,
            ),
          ) === expected,
        JSON.stringify(expected),
      ),
  };
}

test("escribir una nota: Enter guarda sin recargar la vista", async (t) => {
  const b = await board(t);
  const { p } = b;
  const preview = () => p.frames().find((f) => f.url().includes("/view?"));
  await preview().evaluate(() => (window.misma = true));

  await b.click("Uno");
  await p.waitForSelector("#note[open]");
  assert.equal(await p.locator("#note select").count(), 0);
  assert.equal(await p.evaluate(() => document.activeElement.id), "text");
  const box = await p.locator("#note").boundingBox();
  const target = await p.locator(".box.aimed").boundingBox();
  assert.ok(
    box.x >= target.x + target.width || box.y >= target.y + target.height,
  );
  await p.keyboard.type("Primera");
  await p.keyboard.press("Shift+Enter");
  await p.keyboard.type("segunda");
  await p.keyboard.press("Enter");
  await p.waitForSelector("#note", { state: "hidden" });
  await b.texts("Primera\nsegunda");
  assert.equal(await preview().evaluate(() => window.misma), true);
  const [note] = b.read();
  assert.equal(note.type, undefined);
  assert.equal(note.element.source.line, 6);
  await b.settled();
  assert.equal(b.read()[0].crop, "crops/note-01.png");
  assert.match(b.read()[0].sample, /^#[0-9a-f]{6}$/);

  await b.click("Uno");
  await p.keyboard.press("Enter");
  assert.match(await p.innerText("#issue"), /Escribe algo/);
  await p.keyboard.type("Guardada al pulsar otro elemento");
  await b.click("Dos");
  await b.texts("Primera\nsegunda", "Guardada al pulsar otro elemento");
  assert.equal(await p.inputValue("#text"), "");
  assert.match(await p.innerText("#source"), /Card\.jsx:7/);

  await p.keyboard.press("Alt+ArrowUp");
  assert.match(await p.innerText("#source"), /Card\.jsx:5/);
  await p.keyboard.type("Casi la pierdo");
  await p.keyboard.press("Escape");
  await p.waitForSelector("#note", { state: "hidden" });
  await p.click("#toast button");
  await p.keyboard.press("Escape");
  await p.keyboard.press("Control+Shift+Z");
  await p.waitForSelector("#note[open]");
  assert.equal(await p.inputValue("#text"), "Casi la pierdo");
  await p.keyboard.press("Alt+3");
  assert.equal(await p.inputValue("#text"), "Casi la pierdo, m\u00e1s espacio");
  await p.keyboard.press("Enter");
  await p.waitForFunction(
    () => document.querySelectorAll("#notes > article").length === 3,
  );
  assert.equal(b.read()[2].element.source.line, 5);
  assert.deepEqual(b.errors, []);
});

test("anotar, repasar y deshacer solo con el teclado", async (t) => {
  const b = await board(t);
  const { p } = b;
  await p.keyboard.press("1");
  assert.match(await p.innerText("#toast"), /Se\u00f1ala antes/);
  assert.equal(b.read().length, 0);

  await p.keyboard.press("ArrowDown");
  await p.keyboard.press("1");
  await b.texts("M\u00e1s grande");
  await p.keyboard.press("ArrowDown");
  await p.keyboard.press("8");
  await b.texts("M\u00e1s grande", "Quitar");
  await p.keyboard.press("Shift+ArrowUp");
  await p.keyboard.press("9");
  await b.texts("M\u00e1s grande", "Quitar", "Mantener as\u00ed");
  assert.deepEqual(
    b.read().map((n) => n.element.source.line),
    [6, 7, 5],
  );
  await b.point("Tres");
  await p.keyboard.press("5");
  await b.texts(
    "M\u00e1s grande",
    "Quitar",
    "Mantener as\u00ed",
    "M\u00e1s contraste",
  );
  await p.keyboard.press("Control+z");
  await b.texts("M\u00e1s grande", "Quitar", "Mantener as\u00ed");

  await p.keyboard.press("j");
  await p.waitForSelector('article.active[data-id="1"]');
  await p.keyboard.press("Alt+ArrowDown");
  await b.texts("Quitar", "M\u00e1s grande", "Mantener as\u00ed");
  await p.keyboard.press("r");
  await b.texts("Quitar", "Mantener as\u00ed");
  await p.waitForSelector('article.active[data-id="3"]');
  assert.equal(b.read().find((n) => n.id === 1).status, "Resuelta");
  await p.keyboard.press("x");
  await b.texts("Quitar");
  await p.waitForSelector('article.active[data-id="2"]');
  await p.keyboard.press("e");
  await p.keyboard.press("Control+a");
  await p.keyboard.type("Quitar del todo");
  await p.keyboard.press("Enter");
  await b.texts("Quitar del todo");
  await b.settled();
  await p.keyboard.press("Delete");
  await b.texts();
  await p.keyboard.press("Control+z");
  await b.texts("Quitar del todo");
  await b.settled();
  assert.ok(fs.existsSync(b.cwd + "/.be-designer/live/crops/note-02.png"));
  await p.keyboard.press("Control+z");
  await b.texts("Quitar");
  await p.keyboard.press("Control+z");
  await b.texts("Quitar", "Mantener as\u00ed");
  await p.keyboard.press("Control+z");
  await b.texts("Quitar", "M\u00e1s grande", "Mantener as\u00ed");
  assert.deepEqual(b.errors, []);
});

test("buscador, atajos, variantes y notas rapidas propias", async (t) => {
  const b = await board(t);
  const { p } = b;
  const ready = () => p.waitForSelector("#layers button");
  await p.keyboard.press("d");
  await p.waitForSelector('nav .active[title="oscuro / letra 1.0"]');
  await p.keyboard.press("l");
  await p.waitForSelector('nav .active[title="oscuro / letra 1.3"]');
  await p.keyboard.press("Control+k");
  await p.keyboard.type("claro 1.0");
  await p.keyboard.press("Enter");
  await p.waitForSelector('nav .active[title="claro / letra 1.0"]');
  await ready();

  await p.keyboard.press("?");
  assert.ok((await p.locator("#shortcuts kbd").count()) > 40);
  await p.fill('[aria-label="Nota r\u00e1pida 2"]', "Usar el azul de marca");
  await p.keyboard.press("Escape");
  await p.waitForSelector("#help", { state: "hidden" });
  await b.point("Dos");
  await p.keyboard.press("2");
  await b.texts("Usar el azul de marca");
  await p.reload();
  await ready();
  await b.point("Tres");
  await p.keyboard.press("2");
  await b.texts("Usar el azul de marca", "Usar el azul de marca");

  await p.keyboard.press("f");
  assert.equal(await p.locator("#side").isVisible(), false);
  await p.keyboard.press("f");
  await p.keyboard.press("h");
  assert.equal(await p.locator(".pin").first().isVisible(), false);
  await p.keyboard.press("h");
  const before = await p.innerText("#zoom");
  await p.keyboard.press("+");
  assert.notEqual(await p.innerText("#zoom"), before);
  await p.keyboard.press("0");
  assert.equal(await p.innerText("#zoom"), before);
  await p.keyboard.press("/");
  await p.keyboard.type("n1 no debe crear notas");
  assert.equal(b.read().length, 2);
  assert.deepEqual(b.errors, []);
});

test("una nota sobre algo que solo se ve al usar la app no se pierde", async (t) => {
  const b = await board(t);
  const { p, frame } = b;
  await p.keyboard.press("u");
  await frame.getByText("Abrir").click();
  await frame.getByText("Detalle abierto").waitFor();
  await p.keyboard.press("Escape");
  await p.waitForSelector('[data-tool="element"][aria-pressed="true"]');
  await p.waitForSelector('#layers button:has-text("Detalle abierto")');
  await b.click("Detalle abierto");
  await p.keyboard.type("Falta la hora");
  await p.keyboard.press("Enter");
  await b.texts("Falta la hora");
  assert.ok(await frame.getByText("Detalle abierto").isVisible());
  await b.settled();
  assert.equal(b.read()[0].element.source.line, 10);
  assert.equal(b.read()[0].crop_error, undefined);
  assert.equal(b.read()[0].crop, "crops/note-01.png");
  assert.deepEqual(b.errors, []);
});

test("si el servidor no responde, el texto vuelve al editor", async (t) => {
  const b = await board(t);
  const { p } = b;
  await p.route("**/notes?*", (r) =>
    r.request().method() === "POST" ? r.abort() : r.continue(),
  );
  await b.click("Uno");
  await p.keyboard.type("No me pierdas");
  await p.keyboard.press("Enter");
  await p.waitForFunction(() =>
    document.querySelector("#issue").textContent.includes("No se pudo"),
  );
  assert.equal(await p.inputValue("#text"), "No me pierdas");
  await p.unroute("**/notes?*");
  await p.keyboard.press("Enter");
  await b.texts("No me pierdas");
});

test("Ctrl+Enter aplica y lo siguiente espera en cola", async (t) => {
  const b = await board(t);
  const { p } = b;
  const log = () => fs.readFileSync(b.cwd + "/agent.log", "utf8");
  await b.click("Uno");
  await p.keyboard.type("Primero este");
  await p.keyboard.press("Control+Enter");
  await p.waitForSelector("#busy", { state: "visible" });
  await b.click("Dos");
  await p.keyboard.type("Luego este");
  await p.keyboard.press("Control+Enter");
  await p.waitForFunction(() =>
    document.querySelector("#waiting").textContent.includes("1 en cola"),
  );
  await p.reload();
  await p.waitForSelector("#layers button");
  await p.click("#tab-agent");
  await p.waitForFunction(
    () => document.querySelectorAll(".event.done").length === 2,
  );
  assert.match(log(), /Primero este[\s\S]*note-01\.png[\s\S]*Luego este/);
  assert.match(log(), /deduce del texto/);
  assert.equal(await p.innerText("#waiting"), "");
  assert.deepEqual(b.errors, []);
});

test("Chromium se abre oculto, una sola vez y sin tocar spawn", async () => {
  const original = childProcess.spawn;
  const calls = [];
  childProcess.spawn = (command, args, options) => {
    calls.push(options);
    return original(command, args, options);
  };
  const patched = childProcess.spawn;
  try {
    const { warm } = await import("../live/browser.js");
    const [a, b] = await Promise.all([warm(), warm()]);
    assert.equal(a, b);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].windowsHide, true);
    assert.equal(childProcess.spawn, patched);
    await a.close();
    const c = await warm();
    assert.notEqual(c, a);
    await c.close();
  } finally {
    childProcess.spawn = original;
  }
});

test("guardar aguanta que otro proceso este leyendo el archivo", async (t) => {
  const cwd = workspace(t, "comfort");
  const file = cwd + "/notes.json";
  fs.writeFileSync(file, "0");
  const reader = spawn(process.execPath, [
    "-e",
    'const fs=require("fs");console.log("listo");for(;;)try{fs.readFileSync(process.argv[1])}catch{}',
    file,
  ]);
  t.after(() => reader.kill());
  await once(reader.stdout, "data");
  for (let i = 1; i <= 40; i++) await atomic(file, String(i));
  reader.kill();
  await once(reader, "exit");
  assert.equal(fs.readFileSync(file, "utf8"), "40");
});

test("seleccion multiple y respuesta externa mientras escribo", async (t) => {
  const b = await board(t),
    { p } = b;
  await p.keyboard.press("ArrowDown");
  assert.ok(await p.innerText("#announce"));
  await b.click("Uno");
  await p.keyboard.down("Shift");
  await b.click("Dos");
  await p.keyboard.up("Shift");
  await p.keyboard.type("Iguales");
  await p.keyboard.press("Enter");
  await b.texts("Iguales");
  await b.settled();
  assert.equal(await p.locator(".pin").count(), 2);
  assert.equal(b.read()[0].targets[0].element.source.line, 7);
  assert.match(
    fs.readFileSync(b.cwd + "/.be-designer/live/notes.md", "utf8"),
    /Tambien: .*Card.jsx:7/,
  );
  await b.click("Tres");
  await p.keyboard.type("Borrador");
  await reply(b.cwd + "/.be-designer/live/", 1, "Alineados");
  await p.waitForSelector("article .reply");
  assert.equal(await p.inputValue("#text"), "Borrador");
  await p.keyboard.press("Escape");
  await p.keyboard.press("Shift+J");
  await p.waitForSelector("article.active");
  if (process.env.BOARD_CAPTURE)
    await p.screenshot({ path: "output/revision.png" });
  await p.getByText("Devolver", { exact: true }).click();
  await p.waitForSelector(".reply", { state: "detached" });
  assert.equal(b.read()[0].review, undefined);
  await p.keyboard.press("?");
  if (process.env.BOARD_CAPTURE)
    await p.screenshot({ path: "output/shortcuts.png" });
  await p.getByLabel("Atajos de una letra").uncheck();
  await p.keyboard.press("Escape");
  await p.keyboard.press("d");
  assert.equal(
    await p.locator("nav .active").getAttribute("title"),
    "claro / letra 1.0",
  );
});

test("dictado solo con modelo local disponible", async (t) => {
  const { p, click } = await board(t);
  assert.equal(await p.locator("#voice").isHidden(), true);
  await p.addInitScript(() => {
    Object.defineProperty(navigator, "userAgent", { value: "Chrome" });
    window.SpeechRecognition = class {
      static async available(opts) {
        return opts.processLocally ? "available" : "unavailable";
      }
      get processLocally() {
        return this.local;
      }
      set processLocally(v) {
        this.local = v;
      }
      start() {
        if (!this.local) throw Error("dictado remoto");
      }
      stop() {
        this.onresult({ results: [[{ transcript: "Nota local" }]] });
        this.onend();
      }
    };
  });
  await p.reload();
  await p.waitForSelector("#layers button");
  await click("Uno");
  await p.waitForSelector("#voice");
  await p.keyboard.press("F8");
  assert.equal(await p.inputValue("#text"), "Nota local");
});

test("anotar dos filas de 20px y pulsar ambos pines", async (t) => {
  const b = await board(t),
    { p } = b;
  await b.frame.getByText("Uno").evaluate((el) => {
    el.parentElement.style.gap = "0px";
    for (const child of el.parentElement.children) child.style.height = "20px";
  });
  await p.waitForFunction(
    () => document.querySelector("#layers button") !== null,
  );
  await b.click("Uno");
  await p.keyboard.type("Primera fila");
  await p.keyboard.press("Enter");
  await b.texts("Primera fila");
  await b.click("Dos");
  await p.keyboard.type("Segunda fila");
  await p.keyboard.press("Enter");
  await b.texts("Primera fila", "Segunda fila");
  await b.settled();
  assert.equal(b.read()[1].element.text, "Dos");
  for (const id of [1, 2]) {
    await p
      .locator(".pin")
      .nth(id - 1)
      .click();
    await p.waitForSelector('article.active[data-id="' + id + '"]');
  }
});

test("la cola descarta notas editadas antes de ejecutar", async (t) => {
  const b = await board(t);
  await b.click("Uno");
  await b.p.fill("#text", "rojo");
  await b.p.keyboard.press("Enter");
  await b.texts("rojo");
  const post = async (path, data) => {
    const res = await b.p.request.post(b.origin + path, {
      headers: { origin: b.origin },
      data,
    });
    assert.equal(res.status(), 200);
    return res.json();
  };
  await post("/agent", { kind: "start", agent: "claude", prompt: "espera" });
  await post("/agent", {
    kind: "start",
    agent: "claude",
    prompt: "rojo",
    round: "@live",
    ids: [1],
  });
  await post("/notes?r=@live", { kind: "edit", id: 1, text: "azul" });
  await b.p.waitForSelector(".event.error:has-text('notas han cambiado')", {
    state: "attached",
    timeout: 12000,
  });
  assert.doesNotMatch(fs.readFileSync(b.cwd + "/agent.log", "utf8"), /rojo/);
});

test("cambiar de variante mantiene el recorte del borrador y reintentar verifica la zona", async (t) => {
  const b = await board(t),
    { p } = b;
  await b.click("Uno");
  await p.fill("#text", "Antes de cambiar");
  await p.locator("nav button").nth(1).click();
  await p.waitForSelector('nav .active[title="claro / letra 1.3"]');
  await b.settled();
  assert.ok(b.read()[0].crop);
  await p.locator("nav button").first().click();
  await p.waitForSelector("article");
  const file = b.cwd + "/.be-designer/live/notes.json";
  const saved = JSON.parse(fs.readFileSync(file));
  delete saved.notes[0].crop;
  saved.notes[0].crop_error = "Prueba";
  fs.writeFileSync(file, JSON.stringify(saved));
  await p.waitForSelector(".warn button");
  await b.frame
    .getByText("Uno")
    .evaluate((el) => (el.style.transform = "translateY(25px)"));
  await p.click(".warn button");
  await p.waitForSelector('#toast:has-text("zona original")');
  assert.equal(b.read()[0].crop_error, "Prueba");
  await b.frame.getByText("Uno").evaluate((el) => (el.style.transform = ""));
  await p.click(".warn button");
  await p.waitForSelector(".warn", { state: "detached" });
  await b.settled();
  assert.ok(b.read()[0].crop);
});
