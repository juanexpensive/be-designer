const skip =
  /node_modules|react-dom|jsx-dev-runtime|jsx-runtime|\/\.vite\/deps|\/_next\/static\/chunks\/(?:main|framework|webpack)/;
const name = (type) =>
  typeof type === "string"
    ? type
    : type?.displayName ||
      type?.name ||
      type?.render?.displayName ||
      type?.render?.name ||
      type?.type?.displayName ||
      type?.type?.name ||
      null;
function relative(url) {
  return url
    .replace(/^webpack-internal:\/\/\/(?:\([^)]*\)\/)?\.?\/?/, "")
    .replace(/^https?:\/\/[^/]+\/?/, "")
    .replace(/^file:\/\/\/?/, "")
    .replace(/^@fs\//, "")
    .replace(/\?.*$/, "");
}
function where(fiber) {
  const source = fiber._debugSource;
  if (source)
    return { file: relative(source.fileName), line: source.lineNumber };
  const stack = fiber._debugStack?.stack || "";
  for (const line of stack.split("\n").slice(1)) {
    if (skip.test(line)) continue;
    const m = line.match(
      /((?:https?|webpack-internal|file):\/\/[^)\s]+?):(\d+):\d+\)?\s*$/,
    );
    if (m) return { file: relative(m[1]), line: Number(m[2]) };
  }
  return null;
}
export function info(el) {
  const tag = el.tagName.toLowerCase();
  const selector = el.id ? "#" + CSS.escape(el.id) : null;
  const key = Object.keys(el).find((k) => k.startsWith("__reactFiber$"));
  const fiber = key && el[key];
  if (!fiber) return { role: tag, selector };
  const trace = [];
  const first = where(fiber);
  const owner = fiber._debugOwner;
  trace.push({ component: tag, ...first });
  for (let o = owner; o && trace.length < 8; o = o._debugOwner) {
    const component = name(o.type);
    if (component) trace.push({ component, ...where(o) });
  }
  if (!owner)
    for (let f = fiber.return; f && trace.length < 8; f = f.return)
      if (typeof f.type === "function" && name(f.type))
        trace.push({ component: name(f.type) });
  const component = trace[1]?.component || tag;
  const source = first ? { ...first, component } : undefined;
  return {
    source,
    trace: trace.filter((t) => t.file),
    role: component === tag ? tag : component + " " + tag,
    selector,
    components: trace.slice(1).map((t) => t.component),
  };
}
