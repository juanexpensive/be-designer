import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { chromium } from "playwright";
import sharp from "sharp";
const repo = process.env.UI_REVIEW_TESEO;
async function start(t, teseo) {
  fs.mkdirSync("output", { recursive: true });
  const cwd = fs.mkdtempSync(process.cwd() + "/output/live-");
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
  await p.fill("textarea", "Nota de prueba local");
  await p.click("form .primary");
  await p.waitForSelector("article .location");
  const base = cwd + "/.ui-review/live/";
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
    assert.deepEqual(errors, []);
  },
);
test(
  "Teseo local con nueve pantallas, tema, escala, origen y recorte",
  { skip: !repo, timeout: 120000 },
  async (t) => {
    const { p, frame, cwd, errors } = await start(t, true);
    const rows = p.locator("nav button");
    assert.equal(await rows.count(), 36);
    for (let i = 0; i < 36; i++) {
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
    assert.deepEqual(errors, []);
  },
);
