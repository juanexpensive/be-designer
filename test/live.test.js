import { test, workspace, watchPage } from "../testing.js";
import assert from "node:assert/strict";
import fs from "node:fs";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { chromium } from "playwright";
import sharp from "sharp";
const repo = process.env.BE_DESIGNER_TESEO;
async function start(t, teseo) {
  const cwd = workspace(t, "live");
  console.log(cwd);
  const file = cwd + "/Card.tsx";
  if (!teseo)
    fs.writeFileSync(
      file,
      'import {View,Text} from "react-native"\nexport default function Card(){return <View><Text>Primera vista</Text></View>}',
    );
  const args = teseo ? [repo] : [cwd, "--entry", "Card.tsx"];
  const server = spawn(
    process.execPath,
    [process.cwd() + "/cli.js", "live", ...args, "--no-open", "--port", "0"],
    { cwd },
  );
  t.after(() => server.kill());
  server.stderr.pipe(process.stderr);
  const origin = await Promise.race([
    once(server.stdout, "data").then(([data]) => String(data).trim()),
    once(server, "exit").then(() => {
      throw Error("Servidor detenido");
    }),
  ]);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const p = await browser.newPage({ viewport: { width: 1366, height: 920 } });
  watchPage(t, p);
  p.setDefaultTimeout(9000);
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("request", (r) => {
    if (!r.url().startsWith(origin + "/")) errors.push(r.url());
  });
  await p.goto(origin);
  const frame = p.frameLocator("iframe");
  return { cwd, file, p, frame, errors };
}
async function annotate(p, element, cwd, match) {
  const r = await element.boundingBox();
  await p.mouse.click(r.x + r.width / 2, r.y + r.height / 2);
  await p.waitForSelector("dialog[open]");
  assert.match(await p.innerText("#source"), match);
  await p.fill("#text", "Nota de prueba local");
  await p.click("#note-form .primary");
  await p.waitForSelector("article .location");
  await p.request.get(new URL("/notes?r=@live&wait=1", p.url()).href);
  const base = cwd + "/.be-designer/live/";
  assert.match(fs.readFileSync(base + "notes.md", "utf8"), match);
  assert.equal(
    (await sharp(base + "crops/note-01.png").metadata()).format,
    "png",
  );
  return JSON.parse(fs.readFileSync(base + "notes.json")).notes[0];
}
test(
  "revisar TSX, guardar el origen y detectar un cambio local",
  { timeout: 30000 },
  async (t) => {
    const { p, frame, file, cwd, errors } = await start(t, false);
    await p.waitForFunction(() =>
      document.querySelector("footer").innerText.includes("Card.tsx"),
    );
    await annotate(p, frame.getByText("Primera vista"), cwd, /Card.tsx:2/);
    fs.writeFileSync(
      file,
      fs.readFileSync(file, "utf8").replace("Primera vista", "Cambio guardado"),
    );
    await frame.getByText("Cambio guardado").waitFor();
    assert.equal(await p.locator("article").count(), 1);
    await p.locator("nav .active").focus();
    await p.keyboard.press("ArrowRight");
    await p.waitForFunction(() =>
      document.activeElement?.matches("nav .active"),
    );
    assert.match(await p.innerText("nav .active"), /1\.3/);
    await p.goBack();
    assert.match(await p.innerText("nav .active"), /1\.0/);
    assert.deepEqual(errors, []);
  },
);
test(
  "Teseo local con todas sus pantallas, tema, escala, origen y recorte",
  { skip: !repo, timeout: 120000 },
  async (t) => {
    const { p, frame, cwd, errors } = await start(t, true);
    const screens = fs
      .readdirSync(repo + "/mobile/src/screens")
      .filter((f) => f.endsWith("Screen.tsx")).length;
    const rows = p.locator("nav button");
    await rows.first().waitFor();
    assert.equal(await rows.count(), screens * 4);
    for (let i = 0; i < screens * 4; i++) {
      await rows.nth(i).click();
      await p.waitForFunction(() =>
        document.querySelector("footer").innerText.includes("mobile/src/"),
      );
      const preview = p.frames().find((f) => f.url().includes("/view?"));
      assert.ok(
        await preview.evaluate(() => document.body.innerText.trim().length > 5),
      );
      const info = await preview.evaluate(() => window.preview);
      assert.equal(info.scale, i % 2 ? 1.3 : 1);
      assert.equal(info.dark, i % 4 >= 2);
      if (info.view === 0) {
        const el = frame.getByText("Empezar cierre", { exact: true });
        await el.waitFor();
        assert.equal(
          await el.evaluate((e) => parseFloat(getComputedStyle(e).fontSize)),
          17 * info.scale,
        );
        if (info.dark && info.scale === 1.3) {
          await p.click("#theme");
          await p.screenshot({ path: cwd + "/oscuro.png" });
        }
        if (!info.dark && info.scale === 1) {
          const n = await annotate(p, el, cwd, /HomeScreen.tsx:\d+/);
          assert.equal(n.element.source.component, "Button");
          const code = fs
            .readFileSync(repo + "/" + n.element.source.file, "utf8")
            .split("\n");
          assert.match(code[n.element.source.line - 1], /<Button/);
          await p.waitForFunction(() =>
            document.querySelector("footer").innerText.includes("HomeScreen"),
          );
          await p.screenshot({ path: cwd + "/hoy.png" });
          await p.mouse.move(640, 450);
          await p.mouse.wheel(0, 320);
          await p
            .frames()
            .find((f) => f.url().includes("/view?"))
            .waitForFunction(() => window.reviewOffset > 0);
        }
      }
    }
    const last = await p.innerText("#name");
    await p.selectOption("#filter", { index: 1 });
    assert.equal(await p.innerText("#name"), last);
    assert.equal(await rows.count(), screens);
    await p.goBack();
    await rows.first().waitFor();
    assert.equal(await rows.count(), screens * 4);
    assert.equal(await p.innerText("#name"), last);
    assert.deepEqual(errors, []);
  },
);
test("dos servidores conservan las notas y una ronda llamada live", async (t) => {
  const { p, cwd } = await start(t, false);
  const cli = process.cwd() + "/cli.js";
  fs.mkdirSync(cwd + "/images");
  await sharp({
    create: { width: 720, height: 900, channels: 3, background: "blue" },
  })
    .png()
    .toFile(cwd + "/images/demo.png");
  const child = spawn(
    process.execPath,
    [cli, "import", "images", "--round", "live"],
    { cwd },
  );
  assert.equal((await once(child, "exit"))[0], 0);
  const server = spawn(
    process.execPath,
    [cli, "open", "--port", "0", "--no-open"],
    { cwd },
  );
  t.after(() => server.kill());
  const host = String((await once(server.stdout, "data"))[0]).trim();
  const directory = cwd + "/.be-designer/rounds/live/";
  const key = JSON.parse(fs.readFileSync(directory + "round.json")).screens[0]
    .key;
  const app = new URL(p.url()).origin;
  const list = await (await fetch(app + "/rounds")).json();
  assert.equal(new Set(list.rounds.map((r) => r.id)).size, 2);
  fs.mkdirSync(directory + "notes.lock");
  fs.writeFileSync(directory + "notes.lock/" + child.pid, "");
  const results = await Promise.all(
    [host, app].map((origin, i) =>
      fetch(origin + "/notes?r=live", {
        method: "POST",
        headers: { origin, "content-type": "application/json" },
        body: JSON.stringify({
          kind: "add",
          key,
          text: "test " + i,
          type: "Pregunta",
          index: null,
          point: { x: 50, y: 50 },
          bounds: { x: 1, y: 1, width: 600, height: 850 },
        }),
      }),
    ),
  );
  assert.deepEqual(
    results.map((r) => r.status),
    [200, 200],
  );
  assert.equal(
    JSON.parse(fs.readFileSync(directory + "notes.json")).notes.length,
    2,
  );
});
test("el pin sigue la segunda fila aunque ambas tengan el mismo texto", async (t) => {
  const { p, file, cwd, frame } = await start(t, false);
  fs.writeFileSync(
    file,
    "export default function Card(){return <div>{[1,2].map(n=><div key={n} style={{height:120}}>Fila</div>)}</div>}",
  );
  await frame.getByText("Fila", { exact: true }).nth(1).waitFor();
  await p.waitForFunction(() =>
    document.querySelector("footer").innerText.includes("Card.tsx"),
  );
  await annotate(
    p,
    frame.getByText("Fila", { exact: true }).nth(1),
    cwd,
    /Card.tsx:1/,
  );
  await p.waitForFunction(() =>
    document.querySelector("footer").innerText.includes("Card.tsx"),
  );
  const figure = await p.locator("figure").boundingBox();
  const pin = await p.locator(".pin").boundingBox();
  assert.ok(pin.y > figure.y + (figure.height * 120) / 844);
  fs.writeFileSync(
    file,
    fs.readFileSync(file, "utf8").replace("<div>{", "<div><h1>Titulo</h1>{"),
  );
  await frame.getByText("Titulo").waitFor();
  await p.waitForFunction(() =>
    document.querySelector("footer").innerText.includes("Card.tsx"),
  );
  const moved = await p.locator(".pin").boundingBox();
  assert.ok(moved?.y > pin.y);
});
test("el pin se queda visible en la parte recortada de una vista", async (t) => {
  const { p, file, cwd, frame } = await start(t, false);
  fs.writeFileSync(
    file,
    'export default function Card(){return <div style={{overflow:"auto",height:500}}><div style={{height:200}}>Ancla</div><div style={{height:900}}>Resto</div></div>}',
  );
  const el = frame.getByText("Ancla", { exact: true });
  await el.waitFor();
  const preview = p.frames().find((f) => f.url().includes("/view?"));
  await preview.waitForFunction(() => window.reviewTree?.length);
  await preview.evaluate(() => window.scrollPreview(90));
  await preview.waitForFunction(() => window.reviewOffset === 90);
  const note = await annotate(p, el, cwd, /Card.tsx:1/);
  assert.equal(note.offset, 90);
  await p.waitForFunction(() =>
    document.querySelector("footer").innerText.includes("Card.tsx"),
  );
  await p
    .frames()
    .find((f) => f.url().includes("/view?"))
    .waitForFunction(() => window.reviewOffset === 90);
  await p.waitForSelector(".pin:visible");
  const marker = await p.locator(".pin").boundingBox();
  const fig = await p.locator("figure").boundingBox();
  assert.ok(marker.y > fig.y && marker.y < fig.y + 30);
});
