import fs from "node:fs";
export async function web(o, url, save) {
  const { chromium } = await import("playwright").catch(() => {
    throw Error("Instala playwright y Chromium en ui-review");
  });
  const browser = await chromium.launch();
  try {
    const colorScheme = o.dark ? "dark" : "light";
    const page = await browser.newPage({
      viewport: {
        width: Number(o.width || 1280),
        height: Number(o.height || 800),
      },
      colorScheme,
    });
    const urls = o.file
      ? fs.readFileSync(o.file, "utf8").trim().split(/\s+/)
      : [url];
    for (const [i, u] of urls.entries()) {
      await page.goto(u);
      await page.evaluate(async () => {
        await document.fonts.ready;
        const animations = document.getAnimations();
        for (const animation of animations) {
          if (
            animation.playbackRate &&
            Number.isFinite(animation.effect?.getComputedTiming().endTime)
          )
            animation.finish();
          else animation.pause();
        }
        await Promise.allSettled(
          animations.map((animation) => animation.ready),
        );
      });
      const png = await page.screenshot({
        fullPage: true,
      });
      const tree = await page.evaluate(() => {
        const map = new Map(),
          items = [];
        for (const el of document.querySelectorAll("*")) {
          const r = el.getBoundingClientRect();
          if (
            !r.width ||
            !r.height ||
            !el.checkVisibility({
              opacityProperty: true,
              visibilityProperty: true,
            })
          )
            continue;
          let ancestor = el.parentElement;
          while (ancestor && !map.has(ancestor))
            ancestor = ancestor.parentElement;
          const parent = map.get(ancestor) ?? null;
          const path = [];
          for (let p = el; p; p = p.parentElement) {
            if (p.id) {
              path.unshift("#" + CSS.escape(p.id));
              break;
            }
            path.unshift(
              p.localName +
                (p.parentNode
                  ? ":nth-child(" +
                    ([...p.parentNode.children].indexOf(p) + 1) +
                    ")"
                  : ""),
            );
          }
          map.set(el, items.length);
          items.push({
            parent,
            selector: path.join(" > "),
            role: el.getAttribute("role") || el.localName,
            text: (
              el.getAttribute("aria-label") ||
              el.innerText ||
              el.getAttribute("alt") ||
              ""
            )
              .trim()
              .slice(0, 160),
            bounds: {
              x: r.x + scrollX,
              y: r.y + scrollY,
              width: r.width,
              height: r.height,
            },
          });
        }
        return items;
      });
      await save(
        png,
        o.name || (await page.title()) || u,
        o.variant ||
          (o.dark ? "oscuro" : "claro") + " " + page.viewportSize().width,
        tree,
        i + 1,
      );
    }
  } finally {
    await browser.close();
  }
}
