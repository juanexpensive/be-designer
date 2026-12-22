const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
const button = document.getElementById("voice");
const text = document.getElementById("text");
let active;
export function stopVoice() {
  active?.abort();
  active = null;
}
if (
  !navigator.userAgent.includes("HeadlessChrome") &&
  Speech?.available &&
  "processLocally" in Speech.prototype
) {
  Speech.available({ langs: ["es-ES"], processLocally: true })
    .then((status) => {
      if (status !== "available") return;
      button.hidden = false;
      function start() {
        if (active || !text.closest("dialog").open) return;
        const voice = new Speech();
        active = voice;
        voice.processLocally = true;
        if (!voice.processLocally) {
          active = null;
          return;
        }
        voice.lang = "es-ES";
        voice.onresult = (e) => {
          if (active !== voice) return;
          text.setRangeText(
            (text.selectionStart ? " " : "") + e.results[0][0].transcript,
            text.selectionStart,
            text.selectionEnd,
            "end",
          );
          text.focus();
        };
        voice.onerror = (e) => {
          if (e.error !== "aborted")
            document.getElementById("issue").textContent =
              "No se pudo dictar en local.";
        };
        voice.onend = () => {
          if (active === voice) active = null;
          button.textContent = "Dictar (F8)";
        };
        button.textContent = "Escuchando...";
        voice.start();
      }
      button.onpointerdown = start;
      button.onclick = (e) => {
        if (!e.detail) start();
      };
      addEventListener("pointerup", () => active?.stop());
      addEventListener("keydown", (e) => {
        if (e.key === "F8" && text.closest("dialog").open) {
          e.preventDefault();
          if (!e.repeat) start();
        }
      });
      addEventListener("keyup", (e) => {
        if (e.key === "F8") active?.stop();
      });
    })
    .catch(() => {});
}
