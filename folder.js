import fs from "node:fs";
import path from "node:path";
const current = ".be-designer",
  legacy = ".ui-review";
export function data(cwd = ".") {
  const has = (name) => fs.existsSync(path.join(cwd, name));
  return path.join(cwd, !has(current) && has(legacy) ? legacy : current);
}
export function migrate(cwd = ".") {
  const ignore = path.join(cwd, ".gitignore");
  if (
    !fs.existsSync(ignore) ||
    !/^\/?\.be-designer\/?\r?$/m.test(fs.readFileSync(ignore, "utf8"))
  )
    fs.appendFileSync(ignore, "\n" + current + "/\n");
  const from = data(cwd);
  if (path.basename(from) === current) return from;
  try {
    fs.renameSync(from, path.join(cwd, current));
  } catch {
    // Otro tablero abierto bloquea la carpeta en Windows: se sigue usando la antigua.
  }
  return data(cwd);
}
