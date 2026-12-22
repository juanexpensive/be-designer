export const clean = (value, max = 60) =>
  String(value || "")
    .replace(/[\uE000-\uF8FF\u{F0000}-\u{10FFFF}]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
// Los tipos se retiraron: el texto basta. Solo se conserva el que alguien eligio a mano en notas antiguas.
export const legacyType = (n) =>
  n.type && n.type !== "No me gusta" ? "[" + n.type + "] " : "";
