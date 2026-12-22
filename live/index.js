import fs from "node:fs";
import path from "node:path";
import { build } from "esbuild";
import { settle, warm } from "./browser.js";
import { fileURLToPath } from "node:url";
const here = fileURLToPath(new URL(".", import.meta.url));

const names = {
  Home: "Hoy",
  PendingWorkOrders: "Mis OTs",
  WorkOrderDetail: "Detalle de OT",
  WorkOrderClosure: "Cerrar OT",
  Notifications: "Avisos",
  Settings: "Ajustes",
  PendingOperations: "Env\u00edos pendientes",
  MachineIncident: "Avisar de una incidencia",
  InternalWorkOrder: "Crear OT interna",
  Detail: "Detalle de aviso",
  CommercialHome: "Inicio comercial",
  CommercialWorkOrderDetail: "Detalle de OT comercial",
  Deca: "DECA",
  Login: "Entrar",
};
const known = Object.keys(names);
const order = (id) => (known.includes(id) ? known.indexOf(id) : known.length);
const mock =
  /^(?:@expo\/vector-icons|@react-navigation\/native|react-native-safe-area-context|react-native-signature-canvas|react-native-date-picker|expo-(?:crypto|secure-store|image-picker|file-system\/legacy|status-bar|intent-launcher)|\.\.?\/(?:api|deca\/api|closureStore|incidentStore|workOrderStore|expiringDocumentsStore|closurePhotos|internalWorkOrders))$/;
export async function connect(repo, o, base) {
  const root = fs.realpathSync(repo);
  const teseo =
    !o.entry &&
    fs.existsSync(path.join(root, "mobile/src/screens/HomeScreen.tsx")) &&
    JSON.parse(fs.readFileSync(path.join(root, "mobile/package.json"))).name ===
      "teseo-mobile";
  if (o.component && !/^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(o.component))
    throw Error("Componente no valido");
  if (
    o.entry &&
    !fs.realpathSync(path.resolve(root, o.entry)).startsWith(root + path.sep)
  )
    throw Error("La vista debe estar dentro del repositorio");
  if (!teseo && !o.entry)
    throw Error(
      "Indica --entry ruta/al/componente.tsx (ejemplo: be-designer live . --entry src/App.tsx)",
    );
  const views = teseo
    ? fs
        .readdirSync(path.join(root, "mobile/src/screens"))
        .map((f) => f.match(/^(\w+)Screen\.tsx$/)?.[1])
        .filter(Boolean)
        .sort((a, b) => order(a) - order(b) || a.localeCompare(b))
        .map((id) => ({
          name: names[id] || id,
          file: "mobile/src/screens/" + id + "Screen.tsx",
          symbol: id + "Screen",
        }))
    : [
        {
          name: o.name || path.basename(o.entry),
          file: o.entry,
          symbol: o.component || "default",
        },
      ];
  let width = Number(o.width || 390),
    height = Number(o.height || 844);
  if (
    ![width, height].every((x) => Number.isInteger(x) && x >= 240 && x <= 4096)
  )
    throw Error("Tamano no valido");
  const screens = views.flatMap(({ name, file }, view) =>
    [false, true].flatMap((dark) =>
      [1, 1.3].map((scale) => ({
        key:
          "view-" +
          Buffer.from(file).toString("base64url") +
          "-" +
          dark +
          "-" +
          scale,
        name,
        view,
        file,
        part: 1,
        width,
        height,
        dark,
        scale,
        variant: (dark ? "oscuro" : "claro") + " / letra " + scale.toFixed(1),
      })),
    ),
  );
  const round = {
    version: 1,
    id: "@live",
    description: "Codigo local",
    date: new Date().toISOString(),
    screens,
    live: true,
  };
  fs.mkdirSync(base + "crops", { recursive: true });
  const link = base + "repo.json";
  const identity = {
    root,
    entry: o.entry || null,
    component: o.component || null,
  };
  if (fs.existsSync(link)) {
    const prev = JSON.parse(fs.readFileSync(link, "utf8"));
    if (
      prev.root !== identity.root ||
      (prev.entry || null) !== identity.entry ||
      (prev.component || null) !== identity.component ||
      prev.web
    )
      throw Error("Usa otra carpeta de trabajo para este repositorio o vista");
  }
  fs.writeFileSync(link, JSON.stringify(identity));
  if (!fs.existsSync(base + "notes.json"))
    fs.writeFileSync(
      base + "notes.json",
      JSON.stringify({ version: 1, next: 1, notes: [] }),
    );
  if (!fs.existsSync(base + "notes.md"))
    fs.writeFileSync(base + "notes.md", "# Codigo local\n");
  const fonts = teseo
    ? Object.fromEntries(
        ["Regular", "Medium", "SemiBold", "Bold"].map((k) => [
          "Lexend-" + k,
          "mobile/android/app/src/main/assets/fonts/Lexend-" + k + ".ttf",
        ]),
      )
    : {};
  if (teseo)
    fonts.Icons =
      "mobile/node_modules/@expo/vector-icons/build/vendor/react-native-vector-icons/Fonts/MaterialCommunityIcons.ttf";
  const css = Object.entries(fonts)
    .map(
      ([name, file]) =>
        "@font-face{font-family:" +
        name +
        ";src:url(data:font/ttf;base64," +
        fs.readFileSync(path.join(root, file)).toString("base64") +
        ")}",
    )
    .join("");
  let bundle,
    styles,
    inputs = [],
    version = 0,
    pending;
  async function compile() {
    const failures = new Map();
    const watched = new Set();
    const make = (selected, withTheme = false) =>
      build({
        absWorkingDir: root,
        entryPoints: [path.join(here, "render.js")],
        outfile: "review.js",
        bundle: true,
        write: false,
        metafile: true,
        logLevel: "silent",
        jsx: "automatic",
        jsxDev: true,
        jsxImportSource: "review",
        minifyWhitespace: true,
        keepNames: true,
        define: { "process.env.NODE_ENV": '"production"', __DEV__: "false" },
        loader: {
          ".png": "dataurl",
          ".jpg": "dataurl",
          ".svg": "dataurl",
          ".js": "jsx",
        },
        plugins: [
          {
            name: "local-views",
            setup(b) {
              b.onLoad(
                { filter: /.*/, namespace: "file" },
                ({ path: file }) => {
                  if (
                    file.startsWith(root + path.sep) &&
                    !file.includes("node_modules")
                  )
                    watched.add(file);
                },
              );
              b.onResolve({ filter: /^\./ }, ({ resolveDir, path: spec }) => {
                if (
                  resolveDir.startsWith(root) &&
                  !resolveDir.includes("node_modules")
                ) {
                  let dir = path.dirname(path.resolve(resolveDir, spec));
                  while (dir.startsWith(root + path.sep) && !fs.existsSync(dir))
                    dir = path.dirname(dir);
                  if (dir === root || dir.startsWith(root + path.sep))
                    watched.add(dir);
                }
              });
              b.onResolve({ filter: /^review-views$/ }, () => ({
                path: "views",
                namespace: "local",
              }));
              b.onLoad({ filter: /.*/, namespace: "local" }, () => ({
                resolveDir: root,
                contents:
                  views
                    .map(({ file, symbol }, i) =>
                      !selected.has(i)
                        ? ""
                        : "import {" +
                          symbol +
                          " as V" +
                          i +
                          "} from " +
                          JSON.stringify("./" + file.replaceAll("\\", "/")),
                    )
                    .join("\n") +
                  "\nexport const views=[" +
                  views
                    .map((_, i) =>
                      selected.has(i)
                        ? "V" + i
                        : "()=>{throw Error(" +
                          JSON.stringify(failures.get(i)) +
                          ")}",
                    )
                    .join(",") +
                  "];" +
                  (teseo
                    ? 'export {props} from "review-mocks"'
                    : "export const props={}") +
                  (withTheme
                    ? ';export * as theme from "./mobile/src/theme"'
                    : ";export const theme={}"),
              }));
              b.onResolve({ filter: /^review\/jsx-dev-runtime$/ }, () => ({
                path: path.join(here, "runtime.js"),
              }));
              b.onResolve({ filter: /^react-native$/ }, () => ({
                path: path.join(here, "native.jsx"),
              }));
              b.onResolve({ filter: /^(react|react-dom)(\/.*)?$/ }, (a) => ({
                path: fileURLToPath(import.meta.resolve(a.path)),
              }));
              if (teseo) {
                b.onResolve({ filter: /^repo\// }, (a) => ({
                  path: path.join(root, a.path.slice(5)),
                }));
                b.onResolve({ filter: mock }, () => ({
                  path: path.join(here, "teseo.jsx"),
                }));
                b.onResolve({ filter: /^review-mocks$/ }, () => ({
                  path: path.join(here, "teseo.jsx"),
                }));
                b.onResolve(
                  {
                    filter:
                      /^(@react-native-community\/netinfo|react-native-svg|react-native-qrcode-svg)$/,
                  },
                  (a) => ({ path: a.path, namespace: "native" }),
                );
                b.onLoad({ filter: /.*/, namespace: "native" }, (a) => ({
                  resolveDir: here,
                  contents:
                    a.path === "react-native-svg"
                      ? 'export {Svg as default,G,Path,Circle} from "review-mocks"'
                      : a.path === "react-native-qrcode-svg"
                        ? 'export {QRCode as default} from "review-mocks"'
                        : 'export {network as default} from "review-mocks"',
                }));
              }
            },
          },
        ],
      });
    const result = await isolate(
      views,
      make,
      failures,
      teseo && fs.existsSync(path.join(root, "mobile/src/theme.ts")),
    );
    bundle = result.outputFiles.find((f) => f.path.endsWith(".js")).text;
    styles =
      result.outputFiles.find((f) => f.path.endsWith(".css"))?.text || "";
    inputs = [
      ...new Set([
        ...Object.keys(result.metafile.inputs),
        ...(failures.size
          ? [...watched].map((f) => path.relative(root, f))
          : []),
        ...views.map((v) => v.file),
      ]),
    ]
      .filter((f) => !f.includes("node_modules") && !f.includes(":"))
      .map((f) => path.resolve(root, f))
      .map((f) => [f, fs.statSync(f).mtimeMs]);
    version++;
  }
  await compile();
  warm().catch(() => {});
  function html(s) {
    return (
      "<!doctype html><meta charset=\"utf-8\"><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'\"><style>body{margin:0;background:" +
      (s.dark ? "#12152b" : "white") +
      "}#root{display:flex;flex-direction:column;height:100vh}*{scrollbar-width:none}" +
      css +
      styles.replace(/<\/style/gi, "<\\/style") +
      '</style><div id="root"></div><script>window.preview=' +
      JSON.stringify({ view: s.view, scale: s.scale, dark: s.dark }) +
      ";" +
      bundle.replace(/<\/script/gi, "<\\/script") +
      "</script>"
    );
  }
  return {
    root,
    round,
    html,
    async revision() {
      if (
        inputs.some(
          ([f, time]) =>
            fs.statSync(f, { throwIfNoEntry: false })?.mtimeMs !== time,
        )
      ) {
        pending ??= compile().finally(() => (pending = null));
        await pending;
      }
      return version;
    },
    async snapshot(s, note) {
      const context = await (
        await warm()
      ).newContext({
        viewport: { width, height },
        offline: true,
        serviceWorkers: "block",
      });
      try {
        const page = await context.newPage();
        await page.route("**/*", (route) => route.abort());
        await page.setContent(html(s));
        return await settle(page, note, 5000);
      } finally {
        await context.close();
      }
    },
    resize(w, h) {
      if (![w, h].every((x) => Number.isInteger(x) && x >= 240 && x <= 4096))
        throw Error("Tamano no valido");
      width = w;
      height = h;
      for (const s of round.screens) {
        s.width = w;
        s.height = h;
      }
      return round;
    },
  };
}

async function isolate(views, make, failures, withTheme) {
  const selected = new Set(views.keys());
  try {
    return await make(selected, withTheme);
  } catch (error) {
    if (views.length === 1 && !withTheme) throw error;
    for (const i of selected) {
      try {
        await make(new Set([i]));
      } catch (e) {
        const detail = e.errors?.[0];
        failures.set(
          i,
          views[i].file +
            " / " +
            (detail?.location?.file || "") +
            " " +
            (detail?.text || e.message),
        );
        selected.delete(i);
      }
    }
    return make(selected);
  }
}
