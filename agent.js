import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { spawn, execFileSync } from "node:child_process";

const rules =
  "Eres el agente de Be Designer. Cambia solo lo que se pide en el codigo de este proyecto. " +
  "Reutiliza los estilos, temas, tokens y componentes que ya existan. " +
  "No ejecutes git, no instales paquetes y no arranques servidores. " +
  "Las notas no llevan tipo: deduce del texto si piden un cambio, preguntan algo o quieren conservar lo que hay. " +
  "Si es una pregunta, respondela sin editar. " +
  "Termina con una o dos frases en espanol que digan que archivos cambiaste.";

const commands = {
  claude: (session, folder) => [
    process.env.BE_DESIGNER_CLAUDE || process.env.UI_REVIEW_CLAUDE || "claude",
    "-p",
    "--output-format",
    "stream-json",
    "--verbose",
    "--strict-mcp-config",
    "--permission-mode",
    "acceptEdits",
    "--tools",
    "Read,Edit,Write,Glob,Grep,TodoWrite",
    ...(/[%"!^]/.test(folder) ? [] : ["--add-dir", JSON.stringify(folder)]),
    ...(session ? ["--resume", session] : []),
  ],
  codex: (session) => [
    process.env.BE_DESIGNER_CODEX || process.env.UI_REVIEW_CODEX || "codex",
    "exec",
    "--json",
    "--skip-git-repo-check",
    "-s",
    "workspace-write",
    ...(session ? ["resume", session] : []),
    "-",
  ],
};

function git(top, args) {
  try {
    return execFileSync("git", args, {
      cwd: top,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 120000,
      env: {
        ...process.env,
        GIT_TERMINAL_PROMPT: "0",
        GCM_INTERACTIVE: "never",
      },
    });
  } catch (error) {
    throw Error(
      String(error.stderr || error.message)
        .trim()
        .slice(0, 600),
    );
  }
}

function dirty(top) {
  const parts = git(top, [
    "status",
    "--porcelain=v1",
    "-z",
    "--untracked-files=all",
  ])
    .toString("utf8")
    .split("\0");
  const files = [];
  for (let i = 0; i < parts.length; i++) {
    if (!parts[i]) continue;
    files.push(parts[i].slice(3));
    if (/^[RC]/.test(parts[i])) i++;
  }
  return files.filter(
    (f) =>
      !fs.statSync(path.join(top, f), { throwIfNoEntry: false })?.isDirectory(),
  );
}

function content(top, file) {
  try {
    return fs.readFileSync(path.join(top, file));
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
}
const same = (a, b) => (a && b ? a.equals(b) : a === b);

function short(root, input = {}) {
  const value =
    input.file_path ||
    input.path ||
    input.pattern ||
    input.command ||
    input.description ||
    "";
  return path.isAbsolute(value) ? path.relative(root, value) : String(value);
}

function plan(items) {
  return items.map((t) => (t.done ? "[x] " : "[ ] ") + t.text).join("\n");
}

function claudeEvent(e, push, run, root) {
  if (e.type === "system" && e.subtype === "init") run.session = e.session_id;
  if (e.type === "assistant")
    for (const c of e.message?.content || []) {
      if (c.type === "text" && c.text.trim()) push("text", c.text.trim());
      if (c.type === "tool_use")
        if (c.name === "TodoWrite")
          push(
            "plan",
            plan(
              (c.input.todos || []).map((t) => ({
                done: t.status === "completed",
                text: t.content,
              })),
            ),
          );
        else {
          const file = c.input?.file_path || c.input?.notebook_path;
          if (file) run.touched.add(path.resolve(root, file).toLowerCase());
          push("tool", (c.name + " " + short(root, c.input)).trim());
        }
    }
  if (e.type === "result")
    if (e.is_error) push("error", String(e.result || e.subtype));
    else run.ok = true;
}

function codexEvent(e, push, run, root) {
  if (e.type === "thread.started") run.session = e.thread_id;
  if (e.type === "turn.completed") run.ok = true;
  if (e.type === "turn.failed") push("error", e.error?.message || "Fallo");
  if (e.type === "error") push("error", e.message || "Fallo");
  const item = e.item;
  if (!item) return;
  if (item.type === "todo_list" && e.type !== "item.started")
    push(
      "plan",
      plan(
        (item.items || []).map((t) => ({ done: t.completed, text: t.text })),
      ),
    );
  if (e.type !== "item.completed") return;
  if (item.type === "agent_message" && item.text?.trim())
    push("text", item.text.trim());
  if (item.type === "command_execution") {
    run.touched = null;
    push("tool", "Comando " + item.command);
  }
  if (item.type === "file_change") {
    for (const c of item.changes || [])
      run.touched?.add(path.resolve(root, c.path).toLowerCase());
    push(
      "tool",
      "Editar " +
        (item.changes || [])
          .map((c) => short(root, { path: c.path }))
          .join(", "),
    );
  }
  if (item.type === "error") push("error", item.message);
}

function kill(child) {
  if (process.platform === "win32")
    spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
      windowsHide: true,
      stdio: "ignore",
    });
  else child.kill();
}

function hasCommand(bin) {
  const token = String(bin || "")
    .trim()
    .match(/^"([^"]+)"|^(\S+)/);
  const exe = token ? token[1] || token[2] : "";
  if (!exe) return false;
  if (fs.existsSync(exe)) return true;
  try {
    execFileSync(process.platform === "win32" ? "where" : "which", [exe], {
      windowsHide: true,
      stdio: "ignore",
      timeout: 3000,
    });
    return true;
  } catch {
    return false;
  }
}

export function agent(root, folder) {
  let top = null;
  try {
    top = git(root, ["rev-parse", "--show-toplevel"]).toString().trim();
  } catch {}
  const claudeBin =
    process.env.BE_DESIGNER_CLAUDE || process.env.UI_REVIEW_CLAUDE || "claude";
  const codexBin =
    process.env.BE_DESIGNER_CODEX || process.env.UI_REVIEW_CODEX || "codex";
  const available = {
    claude: hasCommand(claudeBin),
    codex: hasCommand(codexBin),
  };
  const state = {
    running: false,
    agent: available.claude || !available.codex ? "claude" : "codex",
    session: null,
    events: [],
    undo: null,
  };
  const queue = [],
    history = new Map();
  let serial = 0,
    stopped = false;
  let child = null;
  function push(kind, text) {
    state.events.push({ kind, text: String(text).slice(0, 4000) });
  }
  return {
    root,
    git: top,
    view(since = 0) {
      return {
        running: state.running,
        agent: state.agent,
        session: !!state.session,
        total: state.events.length,
        events: state.events.slice(since),
        queue: queue.map(({ id, request }) => ({
          id,
          title: request.slice(0, 100),
        })),
        history: [...history.keys()],
        undo: state.undo ? state.undo.files.length : 0,
        git: !!top,
        available,
      };
    },
    reset() {
      if (state.running) throw Error("El agente esta trabajando");
      history.clear();
      Object.assign(state, { session: null, events: [], undo: null });
    },
    drop(id) {
      const index = queue.findIndex((q) => q.id === id);
      if (index >= 0) queue.splice(index, 1);
    },
    stop() {
      queue.length = 0;
      stopped = true;
      if (child) kill(child);
    },
    start(name, request, done, validate) {
      if (!Object.hasOwn(commands, name)) throw Error("Agente no valido");
      if (!String(request || "").trim()) throw Error("Falta la peticion");
      if (state.running) {
        queue.push({ id: ++serial, name, request, done, validate });
        return;
      }
      validate?.();
      stopped = false;
      const start = state.events.length;
      if (name !== state.agent) state.session = null;
      state.agent = name;
      const before = new Map();
      if (top) for (const f of dirty(top)) before.set(f, content(top, f));
      const run = { session: state.session, ok: false, touched: new Set() };
      const [command, ...args] = commands[name](
        /^[\w-]+$/.test(state.session || "") ? state.session : null,
        folder,
      );
      push("user", request.trim());
      state.running = true;
      child = spawn([command, ...args].join(" "), {
        cwd: root,
        shell: true,
        windowsHide: true,
        stdio: ["pipe", "pipe", "pipe"],
        env: { ...process.env, NO_COLOR: "1" },
      });
      let errors = "";
      child.on("error", (error) => (errors += error.message));
      child.stderr.on("data", (d) => (errors = (errors + d).slice(-2000)));
      child.stdin.on("error", () => {});
      child.stdin.end(rules + "\n\n" + request.trim() + "\n");
      const parse = name === "claude" ? claudeEvent : codexEvent;
      readline.createInterface({ input: child.stdout }).on("line", (line) => {
        try {
          parse(JSON.parse(line), push, run, root);
        } catch {}
      });
      child.on("close", async (code) => {
        try {
          if (stopped || code !== 0) run.ok = false;
          finish(code);
          if (run.ok && done) {
            const events = state.events.slice(start);
            await done(
              events.findLast((e) => e.kind === "text")?.text ||
                events.find((e) => e.kind === "files")?.text ||
                "Ejecucion terminada sin resumen. Comprueba los cambios.",
            );
          }
        } catch (error) {
          push("error", error.message);
        }
        push(run.ok ? "done" : "stopped", run.ok ? "Terminado" : "Detenido");
        state.running = false;
        while (queue.length && !state.running) {
          const next = queue.shift();
          try {
            this.start(next.name, next.request, next.done, next.validate);
          } catch (e) {
            push("error", e.message);
          }
        }
      });
      function finish(code) {
        child = null;
        state.session = run.session || state.session;
        if (!run.ok && !state.events.at(-1)?.kind.startsWith("error"))
          push(
            "error",
            (errors.trim() || "El agente se detuvo") +
              (code ? " (codigo " + code + ")" : ""),
          );
        if (top) {
          const changed = [
            ...new Set([...dirty(top), ...before.keys()]),
          ].filter(
            (f) =>
              (before.has(f) ? !same(before.get(f), content(top, f)) : true) &&
              (!run.touched ||
                run.touched.has(path.resolve(top, f).toLowerCase())),
          );
          if (changed.length) {
            state.undo = {
              files: changed.map((f) => ({
                file: f,
                before: before.has(f)
                  ? before.get(f)
                  : git(top, ["ls-files", "-z", "--", f]).length
                    ? git(top, ["show", ":" + f])
                    : null,
                after: content(top, f),
              })),
            };
            const id = ++serial;
            history.set(id, state.undo);
            push("files", changed.join("\n"));
            state.events.at(-1).id = id;
          }
        }
      }
    },
    status() {
      if (!top) return null;
      const files = dirty(top);
      let raw = "";
      try {
        raw = git(top, ["diff", "HEAD", "--no-color"]).toString("utf8");
      } catch {
        try {
          raw = git(top, ["diff", "--no-color"]).toString("utf8");
        } catch {}
      }
      let untracked = [];
      try {
        untracked = git(top, [
          "ls-files",
          "--others",
          "--exclude-standard",
          "-z",
        ])
          .toString("utf8")
          .split("\0")
          .filter(Boolean);
      } catch {}
      let diff =
        raw.length > 24000
          ? raw.slice(0, 24000) + "\n... (diff truncado a 24 KB)"
          : raw;
      if (untracked.length)
        diff =
          (diff ? diff + "\n\n" : "") +
          "Archivos nuevos sin seguimiento:\n" +
          untracked.map((f) => "+ " + f).join("\n");
      return {
        branch: git(top, ["branch", "--show-current"]).toString().trim(),
        files,
        diff,
      };
    },
    commit(message, publish) {
      if (state.running) throw Error("El agente esta trabajando");
      if (!top) throw Error("La carpeta no es un repositorio git");
      if (!String(message || "").trim()) throw Error("Escribe el mensaje");
      if (!dirty(top).length) throw Error("No hay cambios");
      git(top, ["add", "-A"]);
      git(top, ["commit", "-m", message.trim()]);
      history.clear();
      state.undo = null;
      if (!publish) return "Commit creado";
      let upstream = true;
      try {
        git(top, ["rev-parse", "--abbrev-ref", "@{u}"]);
      } catch {
        upstream = false;
      }
      git(top, upstream ? ["push"] : ["push", "-u", "origin", "HEAD"]);
      return "Commit creado y enviado";
    },
    undo(id) {
      if (state.running) throw Error("El agente esta trabajando");
      const snapshot = id == null ? state.undo : history.get(id);
      if (!snapshot) throw Error("No hay cambios que deshacer");
      const kept = [];
      for (const { file, before, after } of snapshot.files) {
        const full = path.join(top, file);
        if (!same(after, content(top, file))) {
          kept.push(file);
          continue;
        }
        if (before === null) fs.rmSync(full, { force: true });
        else fs.writeFileSync(full, before);
      }
      snapshot.files = snapshot.files.filter((f) => kept.includes(f.file));
      if (!snapshot.files.length)
        for (const [key, value] of history)
          if (value === snapshot) history.delete(key);
      state.undo = Array.from(history.values()).at(-1) || null;
      push(
        "undo",
        kept.length
          ? "Deshecho. Sin tocar por cambios posteriores: " + kept.join(", ")
          : "Deshecho",
      );
      return kept;
    },
  };
}
