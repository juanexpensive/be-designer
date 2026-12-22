import run from "node:test";
import fs from "node:fs";
import path from "node:path";
const work = new WeakMap();
export function workspace(t, name) {
  const root = path.resolve("output");
  fs.mkdirSync(root, { recursive: true });
  const cwd = fs.mkdtempSync(path.join(root, name + "-"));
  work.set(t, { cwd });
  return cwd;
}
export function watchPage(t, page) {
  work.get(t).page = page;
}
export function test(title, ...args) {
  const fn = args.pop();
  return run(title, ...args, async (t) => {
    try {
      await fn(t);
    } catch (error) {
      const data = work.get(t);
      if (data) {
        t.diagnostic("Evidencia: " + data.cwd);
        await data.page
          ?.screenshot({ path: data.cwd + "/failure.png", timeout: 3000 })
          .catch(() => {});
      }
      throw error;
    }
    const cwd = work.get(t)?.cwd;
    if (cwd && path.dirname(cwd) === path.resolve("output"))
      t.after(() =>
        fs.promises.rm(cwd, { recursive: true, force: true, maxRetries: 10 }),
      );
  });
}
