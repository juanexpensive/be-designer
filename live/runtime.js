import { jsx } from "react/jsx-runtime";
export { Fragment } from "react/jsx-runtime";
export const locations = new WeakMap();
export function jsxDEV(type, props, key, staticChildren, source) {
  const el = jsx(type, props, key);
  if (
    source &&
    !source.fileName.startsWith("../") &&
    !source.fileName.includes("node_modules")
  ) {
    locations.set(el.props, {
      file: source.fileName,
      line: source.lineNumber,
      component:
        typeof type === "string"
          ? type
          : type.displayName || type.name || type.render?.name || "View",
    });
  }
  return el;
}
