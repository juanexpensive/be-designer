import { $, rounds, compare, state, viewer, toast, request } from "./board.js";
import { choose, filter, draw, fit } from "./view.js";
import { anchor, save } from "./editor.js";

for (const id of ["round", "filter"])
  $(id).onchange = () => {
    $(id).blur();
    if (id === "round") choose();
    else filter();
  };
function restore() {
  const state = new URLSearchParams(location.hash.slice(1));
  const target = rounds.find((r) => r.id === state.get("r")) || rounds[0];
  $("round").value = target.id;
  choose(state);
}
window.onpopstate = () => {
  if (rounds.length) restore();
};
compare.onchange = () => {
  compare.blur();
  state.zoom = 0;
  draw();
};
$("opacity").oninput = () =>
  (document.querySelector(".overlay").style.opacity = $("opacity").value / 100);
function scale(f) {
  state.zoom = f && Math.min(5, Math.max(0.02, state.factor * f));
  fit();
}
$("plus").onclick = () => scale(1.25);
$("minus").onclick = () => scale(0.8);
$("zoom").onclick = () => scale(0);
viewer.addEventListener(
  "wheel",
  (e) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    scale(e.deltaY < 0 ? 1.1 : 1 / 1.1);
  },
  { passive: false },
);
viewer.addEventListener("scroll", anchor);
async function rebuild() {
  await save(state.round, { kind: "export" });
  toast("Resumen y recortes regenerados");
}
async function copy() {
  await navigator.clipboard.writeText(
    await request("/md?r=" + state.round.id + "&pending=1"),
  );
  toast("Pendientes copiadas");
}
$("copy").onclick = copy;
window.onkeyup = (e) => {
  if (e.key === "Alt") state.hover?.(false);
};
export { copy, scale, rebuild, restore };
