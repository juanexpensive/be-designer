import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { elements } from "../android.js";
import { clean, colors, markdown } from "../notes.js";
test("arbol escalado con recorte, giro, entidades y nodos vacios", () => {
  const tree = elements(
    '<hierarchy><node bounds="[-5,0][300,120]"><node bounds="[20,10][50,40]" text="A &amp; B &#225;"/><node bounds="invalid"/><node bounds="[4,2][1,0]"/></node></hierarchy>',
    400,
    200,
    "100x200",
  );
  assert.equal(tree.length, 2);
  assert.deepEqual(tree[0].bounds, { x: 0, y: 0, width: 400, height: 200 });
  assert.equal(tree[0].text, "");
  assert.equal(tree[1].parent, 0);
  assert.equal(tree[1].text, "A & B \u00e1");
  assert.deepEqual(tree[1].bounds, { x: 40, y: 20, width: 60, height: 60 });
});
test("color puntual y mas frecuente", () =>
  assert.deepEqual(colors(Buffer.from("ff000000abffff0000", "hex"), 1), {
    sample: "#00abff",
    dominant: "#ff0000",
  }));
test("resumen, contexto y cierre", () => {
  const n = {
    id: 1,
    screen: "Hoy",
    variant: "oscuro",
    part: 1,
    type: "Pregunta",
    text: "Cambiar?",
    status: "No resuelta",
    context: "arriba",
    point: { x: 1, y: 2 },
    bounds: {},
    element: { role: "button", selector: "#save" },
    crop: "crops/note-01.png",
    sample: "#aabbcc",
  };
  const md = markdown({ description: "Caso" }, [
    { ...n, status: "Resuelta", text: "Final" },
    n,
  ]);
  for (const text of [
    "1 pendientes de 2",
    "arriba",
    "#save",
    "#aabbcc",
    n.crop,
  ])
    assert.ok(md.includes(text));
  assert.ok(md.indexOf("Final") > md.indexOf("Resueltas y descartadas"));
  const pendingOnly = markdown(
    { description: "Caso" },
    [{ ...n, status: "Resuelta", text: "Final" }, n],
    { pendingOnly: true },
  );
  assert.ok(!pendingOnly.includes("Final"));
  assert.ok(!pendingOnly.includes("Resueltas y descartadas"));
});
test("clean quita glifos PUA y saltos y board notes devuelve snippet compacto", () => {
  assert.equal(clean("\u{F0415}\nCrear\tOT   interna"), "Crear OT interna");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "be-designer-brief-"));
  try {
    fs.mkdirSync(path.join(root, "src"), { recursive: true });
    fs.writeFileSync(
      path.join(root, "src/App.tsx"),
      "export function App() {\n  return (\n    <button>Guardar</button>\n  );\n}\n",
    );
    const live = path.join(root, ".ui-review/live");
    const extra = path.join(root, ".ui-review/rounds/ejemplo");
    fs.mkdirSync(live, { recursive: true });
    fs.mkdirSync(extra, { recursive: true });
    fs.writeFileSync(path.join(live, "repo.json"), JSON.stringify({ root }));
    fs.writeFileSync(
      path.join(live, "notes.json"),
      JSON.stringify({
        version: 1,
        next: 3,
        notes: [
          {
            id: 1,
            status: "No resuelta",
            type: "No me gusta",
            screen: "Inicio",
            variant: "claro / letra 1.0",
            text: "Cambiar color",
            point: { x: 10, y: 20 },
            bounds: { x: 0, y: 0, width: 100, height: 40 },
            element: {
              source: { file: "src/App.tsx", line: 3, component: "button" },
              text: "\u{F0415}\nGuardar",
            },
            crop: "crops/note-01.png",
          },
          {
            id: 2,
            status: "Resuelta",
            type: "Pregunta",
            screen: "Inicio",
            variant: "claro / letra 1.0",
            text: "Ya cerrada",
            point: { x: 1, y: 1 },
            bounds: { x: 0, y: 0, width: 10, height: 10 },
          },
        ],
      }),
    );
    fs.writeFileSync(
      path.join(extra, "round.json"),
      JSON.stringify({ id: "ejemplo", description: "Ejemplo" }),
    );
    fs.writeFileSync(
      path.join(extra, "notes.json"),
      JSON.stringify({
        version: 1,
        next: 2,
        notes: [
          {
            id: 1,
            status: "No resuelta",
            type: "Pregunta",
            screen: "Otra",
            variant: "oscuro",
            text: "Nota ejemplo",
            point: { x: 5, y: 5 },
            bounds: { x: 0, y: 0, width: 10, height: 10 },
            context: "arriba",
            sample: "#111111",
            crop: "crops/note-01.png",
          },
        ],
      }),
    );
    const board = path.resolve("skills/be-designer/scripts/board.mjs");
    const brief = execFileSync(process.execPath, [board, "notes", root], {
      encoding: "utf8",
    });
    assert.ok(
      brief.includes("#1 [No me gusta] Inicio (claro 1.0): Cambiar color"),
    );
    assert.ok(brief.includes('loc: button src/App.tsx:3 "Guardar"'));
    assert.match(brief, /3>\s+<button>Guardar<\/button>/);
    assert.ok(!brief.includes("Ya cerrada"));
    assert.ok(!brief.includes("Nota ejemplo"));
    assert.ok(!brief.includes("crops/note-01.png"));
    assert.ok(brief.includes("ejemplo (1)"));
    const all = execFileSync(
      process.execPath,
      [board, "notes", root, "--all"],
      { encoding: "utf8" },
    );
    assert.ok(all.includes("Nota ejemplo"));
    assert.ok(all.includes("crop:crops/note-01.png"));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
