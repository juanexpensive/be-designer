export const properties = [
  "color",
  "backgroundColor",
  "fontSize",
  "fontWeight",
  "lineHeight",
  "padding",
  "margin",
  "borderRadius",
  "gap",
  "width",
  "height",
  "opacity",
];
const kebab = (p) => p.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase());
export function bridge({ root, info, origin = "*", limit = 4000 }) {
  let scroller,
    elements = [],
    chosen = null,
    timer;
  const edits = new Map();
  function leaf(el) {
    return el.childNodes.length === 1 &&
      el.firstChild.nodeType === Node.TEXT_NODE
      ? el.firstChild.nodeValue
      : null;
  }
  function reapply() {
    for (const [el, edit] of edits) {
      if (!el.isConnected) {
        edits.delete(el);
        continue;
      }
      for (const [p, value] of Object.entries(edit.style))
        if (el.style.getPropertyValue(kebab(p)) !== value.applied) {
          el.style.setProperty(kebab(p), value.next, "important");
          value.applied = el.style.getPropertyValue(kebab(p));
        }
      if (edit.text && leaf(el) !== edit.text.next && leaf(el) !== null)
        el.firstChild.nodeValue = edit.text.next;
    }
  }
  function measure() {
    reapply();
    const occurrences = new Map();
    const nodes = [],
      map = new Map();
    elements = [];
    scroller =
      [root, ...root.querySelectorAll("*")].find(
        (el) =>
          el.scrollHeight > el.clientHeight + 1 &&
          ["auto", "scroll"].includes(getComputedStyle(el).overflowY),
      ) || document.scrollingElement;
    for (const el of root.querySelectorAll("*")) {
      if (nodes.length >= limit) break;
      const rect = el.getBoundingClientRect();
      if (
        el !== chosen &&
        !edits.has(el) &&
        (!rect.width ||
          !rect.height ||
          !el.checkVisibility({
            opacityProperty: true,
            visibilityProperty: true,
          }) ||
          (el instanceof SVGElement && el.tagName !== "svg"))
      )
        continue;
      const found = info(el);
      if (!found) continue;
      let ancestor = el.parentElement;
      while (ancestor && !map.has(ancestor)) ancestor = ancestor.parentElement;
      const text = (
        el.getAttribute("aria-label") ||
        el.innerText ||
        el.placeholder ||
        ""
      )
        .trim()
        .slice(0, 120);
      const key = JSON.stringify([found.source, found.selector, text]);
      const occurrence = occurrences.get(key) || 0;
      occurrences.set(key, occurrence + 1);
      map.set(el, nodes.length);
      elements.push(el);
      nodes.push({
        occurrence,
        text,
        ...found,
        role: el.getAttribute("role") || found.role,
        parent: map.get(ancestor) ?? null,
        bounds: {
          x: rect.x,
          y: rect.y,
          width: rect.width,
          height: rect.height,
        },
      });
    }
    window.reviewTree = nodes;
    window.reviewOffset = scroller.scrollTop;
    parent.postMessage(
      {
        nodes,
        offset: scroller.scrollTop,
        href: location.href,
        picked: chosen ? elements.indexOf(chosen) : null,
      },
      origin,
    );
  }
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      await document.fonts.ready;
      measure();
    }, 60);
  }
  function inspect(index) {
    const el = elements[index];
    if (!el) return;
    chosen = el;
    const computed = getComputedStyle(el);
    const edit = edits.get(el);
    parent.postMessage(
      {
        inspected: {
          index,
          tokens: Object.fromEntries(
            [...computed]
              .filter((k) => k.startsWith("--"))
              .map((k) => [k, computed.getPropertyValue(k).trim()]),
          ),
          style: Object.fromEntries(
            properties.map((p) => [
              p,
              edit?.style[p]?.next ?? computed.getPropertyValue(kebab(p)),
            ]),
          ),
          original: Object.fromEntries(
            properties.map((p) => [
              p,
              edit?.style[p]?.before ?? computed.getPropertyValue(kebab(p)),
            ]),
          ),
          text: edit?.text?.next ?? leaf(el),
          originalText: edit?.text?.before ?? leaf(el),
        },
      },
      origin,
    );
  }
  function apply({ property, value }) {
    const el = chosen;
    if (!el?.isConnected) return;
    const edit = edits.get(el) || { style: {} };
    edits.set(el, edit);
    if (property === "text") {
      if (leaf(el) === null) return;
      edit.text ??= { before: leaf(el) };
      edit.text.next = String(value);
    } else if (properties.includes(property)) {
      edit.style[property] ??= {
        before: getComputedStyle(el).getPropertyValue(kebab(property)),
      };
      edit.style[property].next = String(value);
      edit.style[property].applied = undefined;
    }
    schedule();
  }
  function reset() {
    for (const [el, edit] of edits) {
      for (const p of Object.keys(edit.style))
        el.style.removeProperty(kebab(p));
      if (edit.text && leaf(el) !== null)
        el.firstChild.nodeValue = edit.text.before;
    }
    edits.clear();
    schedule();
  }
  new MutationObserver(schedule).observe(root, {
    attributes: true,
    childList: true,
    subtree: true,
    characterData: true,
  });
  addEventListener("scroll", schedule, true);
  addEventListener("resize", schedule);
  addEventListener("message", async (e) => {
    if (e.source !== parent || (origin !== "*" && e.origin !== origin)) return;
    const d = e.data || {};
    if (d.freeze) {
      measure();
      const copy = document.documentElement.cloneNode(true);
      const originals = document.querySelectorAll("*");
      const clones = [copy, ...copy.querySelectorAll("*")];
      originals.forEach((el, i) => {
        const clone = clones[i];
        if (el.scrollTop || el.scrollLeft)
          clone.setAttribute(
            "data-review-scroll",
            el.scrollLeft + "," + el.scrollTop,
          );
        if (el instanceof HTMLInputElement)
          clone.setAttribute("value", el.type === "password" ? "" : el.value);
        if (el instanceof HTMLInputElement)
          clone.toggleAttribute("checked", el.checked);
        if (el instanceof HTMLOptionElement)
          clone.toggleAttribute("selected", el.selected);
        if (el instanceof HTMLTextAreaElement) clone.textContent = el.value;
        if (el instanceof HTMLImageElement && el.currentSrc) {
          clone.removeAttribute("srcset");
          if (el.currentSrc.startsWith("data:")) clone.src = el.currentSrc;
          else if (el.naturalWidth && el.naturalHeight) {
            try {
              const canvas = document.createElement("canvas");
              canvas.width = el.naturalWidth;
              canvas.height = el.naturalHeight;
              canvas
                .getContext("2d")
                .drawImage(el, 0, 0, canvas.width, canvas.height);
              clone.src = canvas.toDataURL();
            } catch {}
          }
        }
      });
      copy
        .querySelectorAll(
          "script,iframe,object,embed,link,meta,base,style,picture source",
        )
        .forEach((el) => el.remove());
      const style = document.createElement("style");
      const resources = new Map();
      const loaded = new Set(
        performance.getEntriesByType("resource").map((entry) => entry.name),
      );
      async function inline(url) {
        try {
          const response = await fetch(url, {
            mode: "same-origin",
            redirect: "error",
            cache: "force-cache",
            signal: AbortSignal.timeout(1100),
          });
          if (!response.ok) return "";
          const blob = await response.blob();
          if (blob.size > 3000000) return "";
          return await new Promise((resolve) => {
            const reader = new FileReader();
            reader.onloadend = () => resolve(reader.result || "");
            reader.readAsDataURL(blob);
          });
        } catch {
          return "";
        }
      }
      const css = Array.from(document.styleSheets, (s) => {
        try {
          return Array.from(s.cssRules, (r) => r.cssText)
            .join("\n")
            .replace(/url\("([^"]+)"\)/g, (raw, path) => {
              if (path.startsWith("data:") || path.startsWith("#")) return raw;
              const url = new URL(path, s.href || document.baseURI);
              if (
                !loaded.has(url.href) ||
                url.origin !== location.origin ||
                !/^https?:$/.test(url.protocol)
              )
                return raw;
              if (!resources.has(url.href) && resources.size < 40)
                resources.set(url.href, inline(url.href));
              return 'url("' + url.href + '")';
            });
        } catch {
          return "";
        }
      }).join("\n");
      await Promise.all(
        [...resources].map(async ([url, task]) =>
          resources.set(url, await task),
        ),
      );
      style.textContent = css.replace(/url\("([^"]+)"\)/g, (raw, url) =>
        resources.get(url) ? 'url("' + resources.get(url) + '")' : raw,
      );
      copy.querySelector("head").append(style);
      parent.postMessage({ frozen: d.freeze, html: copy.outerHTML }, origin);
    }
    if (Number.isFinite(d.offset) && scroller) {
      scroller.scrollTop = d.offset;
      schedule();
    }
    if (Number.isInteger(d.inspect)) inspect(d.inspect);
    if (d.edit) apply(d.edit);
    if (d.reset) reset();
    if (d.release) chosen = null;
  });
  // Con el foco dentro de la app, el tablero no recibe las teclas.
  addEventListener("keydown", (e) => {
    if (e.key === "Escape") parent.postMessage({ escape: true }, origin);
  });
  window.scrollPreview = (y) => {
    scroller.scrollTop = y;
    measure();
  };
  schedule();
}
