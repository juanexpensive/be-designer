import "./keyboard.js";
import { drawQuick } from "./editor.js";
import { poll } from "./agent.js";
import { rounds, viewer, $, notice } from "./board.js";
import { restore } from "./navigation.js";
import { refresh, fit } from "./view.js";

drawQuick();
poll();
if (rounds.length) {
  restore();
  refresh();
  new ResizeObserver(() => {
    fit();
  }).observe(viewer);
} else {
  if ($("notice").hidden)
    notice(
      "Todav\u00eda no hay pantallas. Ejecuta be-designer live o importa una carpeta con be-designer import y recarga el tablero.",
    );
  document
    .querySelectorAll(
      "header button:not(#theme),select,.zoom button,#tools button",
    )
    .forEach((el) => (el.disabled = true));
}
