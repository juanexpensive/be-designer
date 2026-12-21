import React from "react";
import * as Web from "react-native-web";
export * from "react-native-web";
export const useColorScheme = () => (window.preview.dark ? "dark" : "light");
export function useWindowDimensions() {
  return { ...Web.useWindowDimensions(), fontScale: window.preview.scale };
}
export function Text({ style, ...props }) {
  const s = Web.StyleSheet.flatten(style) || {};
  const next = { ...s };
  for (const k of ["fontSize", "lineHeight"])
    if (typeof s[k] === "number") next[k] = s[k] * window.preview.scale;
  return <Web.Text {...props} style={next} />;
}
