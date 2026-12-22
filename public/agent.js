import {
  state,
  folder,
  describe,
  $,
  node,
  button,
  clip,
  request,
  toast,
  isOpen,
} from "./board.js";
import { extraType } from "./notes.js";
import { tab } from "./styles.js";
import { settle } from "./editor.js";

function where() {
  return (
    "Pantalla: " +
    state.screen.name +
    " (" +
    state.screen.variant +
    ")" +
    (state.round.web
      ? ", URL " + (state.href[state.screen.key] || state.screen.url)
      : state.round.live
        ? ", vista " + state.screen.file
        : "")
  );
}
function notePrompt(r, n) {
  const dir = folder + (r.live ? "live/" : "rounds/" + r.id + "/");
  return (
    "Aplica esta nota de revision y no cambies nada mas.\n#" +
    n.id +
    " " +
    n.screen +
    " / " +
    n.variant +
    ": " +
    extraType(n) +
    n.text +
    "\nElemento: " +
    (n.element ? describe(n.element) : "zona libre, " + n.context) +
    (n.targets || [])
      .map(
        (t) => "\nTambien: " + (t.element ? describe(t.element) : "zona libre"),
      )
      .join("") +
    (n.crop ? "\nRecorte: " + dir + n.crop : "")
  );
}
function aim(el) {
  state.target = el;
  $("target").hidden = !el;
  $("target").querySelector("small").textContent = el
    ? "Elemento: " + describe(el)
    : "";
}
$("target").querySelector("button").onclick = () => aim(null);
const kinds = {
  user: "T\u00fa",
  plan: "Plan",
  files: "Archivos cambiados",
  error: "Error",
};
function render(v) {
  state.agentView = v;
  const start = v.total - v.events.length;
  if (v.total < state.since) {
    $("log").replaceChildren();
    state.since = 0;
  }
  for (const [i, e] of v.events.entries()) {
    if (start + i < state.since) continue;
    const item = node("div", "", "event " + e.kind);
    if (kinds[e.kind]) item.append(node("b", kinds[e.kind]));
    item.append(
      node(e.kind === "plan" || e.kind === "files" ? "pre" : "p", e.text),
    );
    if (e.id) {
      const undo = button("Deshacer", () => act({ kind: "undo", id: e.id }));
      undo.dataset.run = e.id;
      item.append(undo);
    }
    $("log").append(item);
    item.scrollIntoView({ block: "nearest" });
  }
  state.since = Math.max(state.since, v.total);
  if (!v.total && !$("log").children.length) {
    const anyAgent = !v.available || v.available.claude || v.available.codex;
    $("log").append(
      node(
        "p",
        anyAgent
          ? "Pide un cambio o selecciona un elemento. El agente edita el c\u00f3digo del proyecto y la vista se actualiza sola."
          : "No se detect\u00f3 Claude Code ni Codex en este equipo. Instala uno de ellos o usa el bot\u00f3n de copiar prompt en la cabecera.",
        "event intro",
      ),
    );
  }
  if (v.total) $("log").querySelector(".intro")?.remove();
  if (v.available) {
    const labels = { claude: "Claude Code", codex: "Codex" };
    for (const opt of $("agent").options) {
      const ok = !!v.available[opt.value];
      opt.textContent = labels[opt.value] + (ok ? "" : " (no instalado)");
      opt.disabled = !ok;
    }
    const saved = localStorage.agent;
    if (!state.agentInit) {
      state.agentInit = true;
      if (saved && v.available[saved]) $("agent").value = saved;
      else if (v.available[v.agent]) $("agent").value = v.agent;
    }
    const none = !v.available.claude && !v.available.codex;
    const chosenName = labels[$("agent").value] || "el agente";
    $("save-apply").disabled = none;
    $("save-apply").title = none
      ? "Instala Claude Code o Codex para aplicar cambios desde el tablero"
      : "Guardar y aplicar con " + chosenName + " (Ctrl+Enter)";
    $("pending").title = none
      ? "Instala Claude Code o Codex para aplicar notas"
      : "Aplicar todas las notas pendientes con " +
        chosenName +
        " (May\u00fas+A)";
    if (!v.running) $("send").disabled = none;
  }
  $("send").textContent = v.running ? "Parar" : "Enviar";
  $("send").classList.toggle("primary", !v.running);
  $("busy").hidden = !v.running;
  $("agent").disabled = v.running;
  for (const b of $("log").querySelectorAll("[data-run]")) {
    b.hidden = !v.history.includes(Number(b.dataset.run));
    b.disabled = v.running;
  }
  $("waiting").replaceChildren(
    v.queue.length ? v.queue.length + " en cola" : "",
    ...v.queue.map((q) =>
      button("Quitar " + clip(q.title, 28), () =>
        act({ kind: "drop", id: q.id }),
      ),
    ),
  );
  $("undo").disabled = v.running || !v.undo;
  $("undo").textContent = v.undo ? "Deshacer (" + v.undo + ")" : "Deshacer";
  $("reset").disabled = v.running || !v.total;
  $("commit").disabled = v.running || !v.git;
  $("commit").title = !v.git
    ? "Commit no disponible: la carpeta no es un repositorio git"
    : "Commit y push (G)";
}
$("agent").onchange = () => {
  localStorage.agent = $("agent").value;
  if (state.agentView) render(state.agentView);
};
async function act(data) {
  try {
    render(await request("/agent", { ...data, since: state.since }));
    return true;
  } catch (error) {
    toast(error.message);
    return false;
  }
}
async function poll() {
  try {
    render(await request("/agent?since=" + state.since));
  } catch {}
  setTimeout(poll, state.agentView?.running ? 700 : 2500);
}
function ask(text, r, ids) {
  tab("agent");
  return act({
    kind: "start",
    agent: $("agent").value,
    prompt: text,
    round: r?.id,
    ids,
  });
}
async function apply(r, id) {
  tab("agent");
  const n = (await settle(r)).find((n) => n.id === id);
  if (n) ask(notePrompt(r, n), r, [n.id]);
}
async function applyAll() {
  if (!state.notes.some((n) => isOpen(n) && !n.review))
    return toast("No quedan notas pendientes");
  tab("agent");
  await settle(state.round);
  const md = await request("/md?r=" + state.round.id + "&pending=1");
  ask(
    "Aplica las notas pendientes de esta revision. Termina con una linea por nota en formato #ID: cambio realizado. Las rutas de los recortes son relativas a " +
      folder +
      (state.round.live ? "live/" : "rounds/" + state.round.id + "/") +
      "\n\n" +
      md,
    state.round,
    state.notes.filter((n) => isOpen(n) && !n.review).map((n) => n.id),
  );
}
$("pending").onclick = applyAll;
$("composer").onsubmit = async (e) => {
  e.preventDefault();
  if (state.agentView?.running) {
    return act({ kind: "stop" });
  }
  const text = $("prompt").value.trim();
  if (!text) return $("prompt").focus();
  const started = await ask(
    [
      text,
      state.screen && where(),
      state.target && "Elemento seleccionado: " + describe(state.target),
    ]
      .filter(Boolean)
      .join("\n"),
  );
  if (started) $("prompt").value = "";
};
$("prompt").onkeydown = (e) => {
  if (e.key !== "Enter" || e.shiftKey || e.isComposing) return;
  e.preventDefault();
  if (!state.agentView?.running) $("composer").requestSubmit();
};
$("undo").onclick = () => act({ kind: "undo" });
$("reset").onclick = () => act({ kind: "reset" });
async function commit() {
  const status = await request("/git");
  if (!status) return toast("La carpeta no es un repositorio git");
  $("branch").textContent = "Rama " + (status.branch || "sin nombre");
  $("changes").replaceChildren(
    ...(status.files.length ? status.files : ["Sin cambios"]).map((f) =>
      node("li", f),
    ),
  );
  const diffBox = $("diff-box");
  diffBox.hidden = !status.diff;
  diffBox.open = false;
  $("git-diff").textContent = status.diff || "";
  $("git-save").disabled = !status.files.length;
  $("git-issue").textContent = "";
  $("git").showModal();
  $("message").focus();
}
$("commit").onclick = commit;
$("git-cancel").onclick = () => $("git").close();
$("git-form").onsubmit = async (e) => {
  e.preventDefault();
  $("git-save").disabled = true;
  $("git-issue").textContent = $("push").checked ? "Enviando..." : "";
  try {
    const result = await request("/git", {
      kind: "commit",
      message: $("message").value,
      push: $("push").checked,
    });
    $("git").close();
    $("message").value = "";
    toast(result.message);
  } catch (error) {
    $("git-issue").textContent = error.message;
  } finally {
    $("git-save").disabled = false;
  }
};
export { apply, aim, ask, where, applyAll, act, commit, poll };
