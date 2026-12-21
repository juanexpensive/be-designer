import { createRoot } from "react-dom/client";
import { createElement } from "react";
import { locations } from "./runtime.js";
import { bridge } from "./bridge.js";
import { views, props } from "review-views";
const root = document.getElementById("root");
const preview = window.preview;
createRoot(root, {
  onUncaughtError: (e) => parent.postMessage({ error: e.message }, "*"),
}).render(createElement(views[preview.view], props));
function sources(el) {
  const list = [];
  let f = el[Object.keys(el).find((k) => k.startsWith("__reactFiber$"))];
  while (f) {
    const info = locations.get(f.memoizedProps);
    if (info) list.push(info);
    f = f.return;
  }
  return list;
}
bridge({
  root,
  info(el) {
    const trace = sources(el);
    if (!trace.length) return null;
    const source = trace.find((s) => s.file.includes("/screens/")) || trace[0];
    return { source, trace, role: source.component };
  },
});
