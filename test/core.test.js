import test from "node:test";
import assert from "node:assert/strict";
import { elements } from "../android.js";
import { colors, markdown } from "../notes.js";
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
});
