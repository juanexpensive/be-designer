import { test, workspace, watchPage } from "../testing.js";
import assert from "node:assert/strict";
import fs from "node:fs";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import sharp from "sharp";
test(
  "capturar, anotar, comparar y revisar sin arbol",
  { timeout: 60000 },
  async (t) => {
    const cli = process.cwd() + "/cli.js";
    const cwd = workspace(t, "demo");
    console.log(cwd);
    const run = (...args) =>
      execFileSync(process.execPath, [cli, ...args], { cwd });
    fs.writeFileSync(
      cwd + "/demo.html",
      '<title>Pedidos</title><style>body{margin:0;background:#f3f5fa;font:18px system-ui;color:#162037}header{background:#193257;color:white;padding:25px}main{padding:30px}article{background:white;padding:25px;border-radius:12px}button{background:#1859bd;color:white;border:0;border-radius:6px;padding:18px 30px;font:inherit}</style><header>Pedidos</header><main><article><h2>Pedido 104</h2><p>Listo para revisar</p><button id="enviar">Enviar pedido</button></article></main>',
    );
    for (const id of ["inicio", "segunda"])
      run(
        "capture",
        "web",
        pathToFileURL(cwd + "/demo.html").href,
        "--width",
        "480",
        "--height",
        "760",
        "--round",
        id,
      );
    fs.mkdirSync(cwd + "/fotos");
    await sharp({
      create: { width: 400, height: 600, channels: 3, background: "#faefcc" },
    })
      .jpeg()
      .toFile(cwd + "/fotos/Foto.jpg");
    run("import", "fotos", "--round", "fotos");
    const server = spawn(
      process.execPath,
      [cli, "open", "--port", "0", "--no-open"],
      { cwd },
    );
    t.after(() => server.kill());
    server.stderr.pipe(process.stderr);
    const origin = String((await once(server.stdout, "data"))[0]).trim();
    assert.match(origin, /^http:\/\/127\.0\.0\.1:/);
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const p = await browser.newPage({ viewport: { width: 1280, height: 840 } });
    watchPage(t, p);
    p.setDefaultTimeout(4500);
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    p.on("request", (r) => {
      if (!r.url().startsWith(origin)) errors.push(r.url());
    });
    await p.goto(origin);
    const foreign = {
      "Sec-Fetch-Site": "cross-site",
      "Sec-Fetch-Mode": "navigate",
      "Sec-Fetch-Dest": "document",
    };
    assert.equal(
      (await p.request.get(origin, { headers: foreign })).status(),
      200,
    );
    assert.equal(
      (await p.request.get(origin + "/rounds", { headers: foreign })).status(),
      403,
    );
    async function select(id) {
      await p.selectOption("#round", id);
      await p.waitForSelector("figure img");
      await p.waitForFunction(
        () => document.querySelector("img")?.naturalWidth,
      );
      return p.locator("figure").last().boundingBox();
    }
    async function note(b, x, y, text, num, drag = false) {
      const a = b.x + b.width * x,
        c = b.y + b.height * y;
      await p.mouse.move(a, c);
      if (drag) {
        await p.mouse.down();
        await p.mouse.move(a + 80, c + 45);
        await p.mouse.up();
      } else await p.mouse.click(a, c);
      await p.fill("#text", text);
      await p.click("#note-form .primary");
      await p.waitForSelector("dialog", { state: "hidden" });
      await p.waitForFunction(
        (num) => document.querySelectorAll(".pin").length === num,
        num,
      );
    }
    const b = await select("inicio");
    await p.mouse.move(b.x + 100, b.y + b.height * 0.36);
    await p.waitForSelector(".box:visible");
    await note(
      b,
      0.27,
      0.36,
      "Oscurecer el fondo del boton para mejorar el contraste.",
      1,
    );
    await note(
      b,
      0.22,
      0.52,
      "Reducir el espacio libre debajo de la tarjeta.",
      2,
      true,
    );
    const base = cwd + "/.be-designer/rounds/inicio/";
    const read = () => JSON.parse(fs.readFileSync(base + "notes.json")).notes;
    assert.equal(read()[0].element.selector, "#enviar");
    await p.waitForFunction(
      () => document.querySelectorAll("article i").length === 2,
    );
    const locate = p.getByRole("button", { name: /Localizar nota 1/ });
    await locate.focus();
    await p.keyboard.press("Enter");
    assert.equal(await p.locator("article.active").count(), 1);
    const marker = await p.locator(".pin").first().boundingBox();
    assert.ok(marker.y + marker.height < b.y + b.height * 0.36);
    await p.reload();
    await p.waitForSelector("article");
    assert.equal(await p.inputValue("#round"), "inicio");
    assert.ok(read()[1].bounds.width > 1);
    await p.request.get(origin + "/notes?r=inicio&wait=1");
    assert.equal(read()[0].crop, "crops/note-01.png");
    await p.keyboard.press("Control+k");
    await p.keyboard.type("regenerar");
    await p.keyboard.press("Enter");
    await p.waitForSelector('#toast:has-text("regenerados")');
    for (const id of ["01", "02"])
      assert.equal(
        (await sharp(base + "crops/note-" + id + ".png").metadata()).format,
        "png",
      );
    await p.screenshot({ path: cwd + "/claro.png" });
    await select("segunda");
    assert.equal(await p.locator("figure").count(), 2);
    const saved = p.waitForResponse(
      (r) => r.request().method() === "POST" && r.url().includes("r=inicio"),
    );
    await p.getByRole("button", { name: "Resolver nota 1" }).click();
    await (await saved).finished();
    await p.waitForSelector(".closed article.shut", { state: "attached" });
    assert.equal(await p.locator("#notes > article").count(), 1);
    await p.click("#theme");
    await p.screenshot({ path: cwd + "/oscuro.png" });
    assert.equal(read()[0].status, "Resuelta");
    await p.selectOption("#compare", { index: 2 });
    await p.waitForSelector(".overlay");
    const photo = await select("fotos");
    await note(photo, 0.4, 0.3, "Punto", 1);
    await note(photo, 0.2, 0.6, "Zona", 2, true);
    await p.getByRole("button", { name: "Subir nota 2" }).click();
    await p.waitForFunction(
      () => document.querySelector("article p").textContent === "Zona",
    );
    await p.getByRole("button", { name: "Editar nota 2" }).click();
    await p.fill("#text", "123");
    await p.click("#note-form .primary");
    await p.waitForSelector('article p:text("123")');
    await p.getByRole("button", { name: "Borrar nota 2" }).click();
    await p.waitForFunction(
      () => document.querySelectorAll("article").length === 1,
    );
    const zone = cwd + "/.be-designer/rounds/fotos/crops/note-02.png";
    assert.ok(!fs.existsSync(zone));
    await p.keyboard.press("Control+z");
    await p.waitForSelector('article p:text("123")');
    assert.equal(await p.innerText("article p >> nth=0"), "123");
    assert.ok(fs.existsSync(zone));
    assert.deepEqual(errors, []);
  },
);
test("imagen y caja se congelan en el mismo fotograma", async (t) => {
  const cwd = workspace(t, "animation");
  fs.writeFileSync(
    cwd + "/page.html",
    '<style>body{margin:0}div{width:50px;height:50px;background:red;animation:move 60s linear -55s infinite}@keyframes move{to{transform:translateX(200px)}}@keyframes enter{from{opacity:0}to{opacity:1}}#intro{animation:enter 1s 60s both}</style><div id="box"></div><p id="intro">Visible</p>',
  );
  execFileSync(
    process.execPath,
    [
      process.cwd() + "/cli.js",
      "capture",
      "web",
      pathToFileURL(cwd + "/page.html").href,
      "--round",
      "animated",
      "--name",
      "test",
    ],
    { cwd },
  );
  const dir = cwd + "/.be-designer/rounds/animated/screens/";
  const file =
    dir +
    fs
      .readdirSync(dir)
      .find((f) => f.endsWith(".png"))
      .slice(0, -4);
  const { x } = JSON.parse(
    fs.readFileSync(file + ".elements.json"),
  ).elements.find((e) => e.selector === "#box").bounds;
  const pixel = await sharp(file + ".png")
    .extract({ left: Math.round(x) + 25, top: 25, width: 1, height: 1 })
    .raw()
    .toBuffer();
  assert.equal(pixel[1], 0);
  assert.ok(
    JSON.parse(fs.readFileSync(file + ".elements.json")).elements.some(
      (e) => e.selector === "#intro",
    ),
  );
});
