import childProcess from "node:child_process";
import { chromium } from "playwright";
const { spawn } = childProcess;
const idle = 10 * 60 * 1000;
let current = null,
  timer;
// Playwright no pide windowsHide: desde un servidor sin consola, Windows abre una por cada Chromium.
export async function launch() {
  childProcess.spawn = (command, args, options) =>
    spawn(command, args, { ...options, windowsHide: true });
  try {
    return await chromium.launch({
      handleSIGINT: false,
      handleSIGTERM: false,
      handleSIGHUP: false,
    });
  } finally {
    childProcess.spawn = spawn;
  }
}
export function warm() {
  clearTimeout(timer);
  timer = setTimeout(() => current?.then((b) => b.close()), idle).unref();
  if (!current) {
    const opening = launch();
    current = opening;
    const forget = () => {
      if (current === opening) current = null;
    };
    opening.then((b) => b.on("disconnected", forget), forget);
  }
  return current;
}
export function locate(elements, note) {
  const wanted = note.element;
  if (!wanted) return note;
  const same = (e) =>
    e &&
    JSON.stringify(e.source) === JSON.stringify(wanted.source) &&
    e.selector === wanted.selector &&
    e.text === wanted.text;
  const found = same(elements[note.index])
    ? elements[note.index]
    : elements.find((e) => same(e) && e.occurrence === wanted.occurrence) ||
      elements.find(same);
  if (!found) throw Error("El elemento no aparece al volver a abrir la vista");
  const { x, y } = found.bounds;
  return {
    bounds: found.bounds,
    point: {
      x: x + note.point.x - note.bounds.x,
      y: y + note.point.y - note.bounds.y,
    },
  };
}
export async function settle(page, note, timeout) {
  await page.waitForFunction(() => window.reviewTree?.length, null, {
    timeout,
  });
  await page.evaluate(async (offset) => {
    await document.fonts.ready;
    window.scrollPreview(offset);
  }, note.offset || 0);
  const area = locate(await page.evaluate(() => window.reviewTree), note);
  return { ...area, image: await page.screenshot() };
}

export async function frozenShot({ width, height }, html) {
  const context = await (
    await warm()
  ).newContext({
    viewport: { width, height },
    javaScriptEnabled: false,
    offline: true,
    serviceWorkers: "block",
  });
  try {
    const page = await context.newPage();
    await page.route("**/*", (route) => route.abort());
    await page.setContent(
      `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:">` +
        html,
      { waitUntil: "domcontentloaded", timeout: 5000 },
    );
    await page.evaluate(async () => {
      await document.fonts.ready;
      for (const el of document.querySelectorAll("[data-review-scroll]")) {
        const [x, y] = el.dataset.reviewScroll.split(",").map(Number);
        el.scrollTo({ left: x, top: y, behavior: "instant" });
      }
    });
    return { image: await page.screenshot({ timeout: 5000 }) };
  } finally {
    await context.close();
  }
}
