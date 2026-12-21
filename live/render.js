import { createRoot } from "react-dom/client";
import { createElement } from "react";
import { locations } from "./runtime.js";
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
let scroller;
function measure() {
  const occurrences = new Map();
  const nodes = [],
    map = new Map();
  scroller =
    [root, ...root.querySelectorAll("*")].find(
      (el) =>
        el.scrollHeight > el.clientHeight + 1 &&
        ["auto", "scroll"].includes(getComputedStyle(el).overflowY),
    ) || document.scrollingElement;
  for (const el of root.querySelectorAll("*")) {
    const rect = el.getBoundingClientRect();
    if (
      !rect.width ||
      !rect.height ||
      !el.checkVisibility({
        opacityProperty: true,
        visibilityProperty: true,
      }) ||
      (el instanceof SVGElement && el.tagName !== "svg")
    )
      continue;
    const trace = sources(el);
    if (!trace.length) continue;
    let ancestor = el.parentElement;
    while (ancestor && !map.has(ancestor)) ancestor = ancestor.parentElement;
    const source = trace.find((s) => s.file.includes("/screens/")) || trace[0];
    const text = (
      el.getAttribute("aria-label") ||
      el.innerText ||
      el.placeholder ||
      ""
    )
      .trim()
      .slice(0, 120);
    const key = JSON.stringify([
      source.file,
      source.component,
      source.line,
      text,
    ]);
    const occurrence = occurrences.get(key) || 0;
    occurrences.set(key, occurrence + 1);
    map.set(el, nodes.length);
    nodes.push({
      occurrence,
      source,
      trace,
      text,
      role: el.getAttribute("role") || source.component,
      parent: map.get(ancestor) ?? null,
      bounds: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
    });
  }
  window.reviewTree = nodes;
  window.reviewOffset = scroller.scrollTop;
  parent.postMessage({ nodes, offset: scroller.scrollTop }, "*");
}
let frame;
function schedule() {
  cancelAnimationFrame(frame);
  frame = requestAnimationFrame(async () => {
    await document.fonts.ready;
    measure();
  });
}
new MutationObserver(schedule).observe(root, {
  attributes: true,
  childList: true,
  subtree: true,
  characterData: true,
});
addEventListener("scroll", schedule, true);
addEventListener("message", (e) => {
  if (e.source === parent && Number.isFinite(e.data?.offset) && scroller) {
    scroller.scrollTop = e.data.offset;
    schedule();
  }
});
window.scrollPreview = (y) => {
  scroller.scrollTop = y;
  measure();
};
schedule();
