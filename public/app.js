import "./keyboard.js";
import { drawQuick } from "./editor.js";
import { poll } from "./agent.js";
import {
  rounds,
  viewer,
  dialog,
  $,
  node,
  button,
  request,
  toast,
  state,
} from "./board.js";
import { restore } from "./navigation.js";
import { refresh, fit } from "./view.js";

async function uploadFiles(files) {
  if (dialog.open)
    return toast("Guarda o cancela la nota abierta antes de subir capturas");
  const images = [...files].filter((f) => /^image\/(png|jpeg)$/.test(f.type));
  if (!images.length)
    return toast("Arrastra o selecciona im\u00e1genes PNG o JPG");
  const roundId = state.round && !state.round.live ? state.round.id : undefined;
  let last;
  for (const file of images) {
    const data = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(Error("No se pudo leer " + file.name));
      reader.readAsDataURL(file);
    });
    last = await request("/import", { name: file.name, data, roundId });
  }
  if (last) {
    location.hash = "#r=" + last.roundId + "&k=" + last.key;
    location.reload();
  }
}

viewer.addEventListener("dragover", (e) => {
  if (e.dataTransfer?.types?.includes("Files")) {
    e.preventDefault();
    viewer.classList.add("dropping");
  }
});
viewer.addEventListener("dragleave", () => viewer.classList.remove("dropping"));
viewer.addEventListener("drop", (e) => {
  viewer.classList.remove("dropping");
  if (!e.dataTransfer?.files?.length) return;
  e.preventDefault();
  uploadFiles(e.dataTransfer.files);
});

drawQuick();
poll();
if (rounds.length) {
  restore();
  refresh();
  new ResizeObserver(() => {
    fit();
  }).observe(viewer);
} else {
  const bar = document.querySelector("section .bar");
  if (bar) bar.hidden = true;
  if ($("notice").hidden) {
    const box = $("notice");
    box.className = "empty-board";
    box.hidden = false;
    const input = Object.assign(node("input"), {
      type: "file",
      accept: "image/png,image/jpeg",
      multiple: true,
      hidden: true,
    });
    input.onchange = () => input.files.length && uploadFiles(input.files);
    const cmds = [
      ["App web o proyecto local", "be-designer studio ."],
      ["URL en marcha", "be-designer web . --url http://localhost:3000"],
      ["Carpeta de capturas", "be-designer import ./capturas --round pass1"],
    ].map(([label, cmd]) => {
      const row = node("div", "", "cmd-row");
      row.append(
        node("small", label),
        node("code", cmd),
        button("Copiar", () => {
          navigator.clipboard?.writeText(cmd);
          toast("Comando copiado");
        }),
      );
      return row;
    });
    const actions = node("div", "", "empty-actions");
    actions.append(
      button("Subir capturas PNG/JPG", () => input.click(), "primary"),
      button("Recargar", () => location.reload()),
    );
    box.replaceChildren(
      node("h3", "Todav\u00eda no hay pantallas"),
      node(
        "p",
        "Arrastra im\u00e1genes PNG o JPG aqu\u00ed, s\u00fabelas directamente o arranca Be Designer desde tu proyecto:",
      ),
      actions,
      input,
      ...cmds,
    );
  }
  document
    .querySelectorAll(
      "header button:not(#theme):not(#open-help),select,.zoom button,#tools button",
    )
    .forEach((el) => (el.disabled = true));
}
