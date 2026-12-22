const plain = (text) =>
  text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
const names = {
  Shift: "May\u00fas",
  ArrowUp: "\u2191",
  ArrowDown: "\u2193",
  ArrowLeft: "\u2190",
  ArrowRight: "\u2192",
  Escape: "Esc",
  Delete: "Supr",
  Backspace: "Retroceso",
};
export const quickNotes = [
  "M\u00e1s grande",
  "M\u00e1s peque\u00f1o",
  "M\u00e1s espacio",
  "Menos espacio",
  "M\u00e1s contraste",
  "Alinear con el resto",
  "Texto m\u00e1s claro",
  "Quitar",
  "Mantener as\u00ed",
];
// Con simbolos no se anade Shift: en cada teclado se escriben de una forma (en el espanol / es Shift+7).
export function combo(e) {
  const letter = /^\p{L}$/u.test(e.key);
  const digit = e.altKey && !e.ctrlKey && e.code?.match(/^Digit(\d)$/)?.[1];
  return [
    (e.ctrlKey || e.metaKey) && "Ctrl",
    e.altKey && "Alt",
    e.shiftKey && (letter || e.key.length > 1) && "Shift",
    digit || (letter ? e.key.toUpperCase() : e.key),
  ]
    .filter(Boolean)
    .join("+");
}
export const parts = (keys) =>
  keys === "+" ? ["+"] : keys.split("+").map((k) => names[k] || k);
export function search(items, query) {
  const words = plain(query).split(/\s+/).filter(Boolean);
  return items
    .flatMap((item, order) => {
      const text = plain(item.title + " " + (item.detail || ""));
      let score = 0;
      for (const word of words) {
        const at = text.indexOf(word);
        if (at < 0) return [];
        score += at === 0 ? 0 : text[at - 1] === " " ? 1 : 2;
      }
      return [{ item, score, order }];
    })
    .sort((a, b) => a.score - b.score || a.order - b.order)
    .map(({ item }) => item);
}
