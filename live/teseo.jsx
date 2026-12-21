import React from "react";
import glyphs from "repo/mobile/node_modules/@expo/vector-icons/build/vendor/react-native-vector-icons/glyphmaps/MaterialCommunityIcons.json";
export function MaterialCommunityIcons({ name, color, size }) {
  return (
    <span style={{ fontFamily: "Icons", fontSize: size, lineHeight: 1, color }}>
      {String.fromCodePoint(glyphs[name] || 63)}
    </span>
  );
}
export const Path = "path",
  Circle = "circle",
  G = "g";
export function Svg(props) {
  return <svg {...props} />;
}
export const useSafeAreaInsets = () => ({
  top: 0,
  bottom: 0,
  left: 0,
  right: 0,
});
export const useFocusEffect = (fn) => React.useEffect(fn, [fn]);
export function noop() {}
export const setStatusBarStyle = noop,
  saveClosure = noop,
  queueClosure = noop,
  flushClosures = async () => {},
  discardIncident = noop,
  queueIncident = noop,
  keepClosurePhoto = noop,
  deleteClosurePhotos = noop;
export const getClosure = async () => null,
  getItemAsync = getClosure,
  deleteItemAsync = noop,
  setItemAsync = noop;
export const listPendingIncidents = async () => [],
  takeExpiringDocumentsBanner = listPendingIncidents;
export const network = {
  fetch: async () => ({ isConnected: true, isInternetReachable: true }),
};
export class ApiError extends Error {}
const page = async () => ({ items: [], nextBeforeId: null, nextCursor: null });
export const api = { notifications: page },
  internalApi = { machines: page, bases: page, workTypes: async () => ({ items: [
    { codigo: "001", descripcion: "AYUDA A MANTENIMIENTO Y REPARACIONES" },
    { codigo: "002", descripcion: "MOVILIZACION DE MAQUINARIA" },
    { codigo: "003", descripcion: "CARGA DE CONTRAPESAS" },
    { codigo: "004", descripcion: "SERVICIOS FURGONETA" },
    { codigo: "005", descripcion: "ESTUDIO TRABAJOS" },
    { codigo: "006", descripcion: "ASUNTOS LABORALES" },
    { codigo: "007", descripcion: "LAVADO MAQUINA" },
    { codigo: "008", descripcion: "ENGRASE MAQUINA" },
    { codigo: "009", descripcion: "PREPARACION UTILES" },
    { codigo: "010", descripcion: "AUXILIO MAQUINARIA" },
    { codigo: "011", descripcion: "ITV" },
    { codigo: "012", descripcion: "TAREAS ADMINISTRATIVAS" },
    { codigo: "999", descripcion: "" },
  ], nextBeforeId: null, nextCursor: null }) };
const date = new Date();
const order = {
  otId: "DEMO-104",
  numeroLinea: 10000,
  fecha:
    [
      date.getFullYear(),
      String(date.getMonth() + 1).padStart(2, "0"),
      String(date.getDate()).padStart(2, "0"),
    ].join("-") + "T00:00:00",
  servicioId: null,
  obra: "OB-012",
  obraNombre: "Montaje de estructura",
  cliente: "DEMO",
  clienteNombre: "Construcciones de ejemplo",
  maquina: "M-42",
  estado: "Abierta",
  horaInicio: "08:00",
  horaFin: "17:00",
};
export const cachedWorkOrders = async () => [
    order,
    { ...order, otId: "DEMO-105", horaInicio: "17:30", horaFin: "18:30" },
  ],
  syncWorkOrders = cachedWorkOrders,
  activeWorkOrders = (items) => items,
  syncInfo = async () => ({ lastSyncAt: date });
export const listPendingClosures = async () => [
  {
    otId: "DEMO-103",
    line: 10000,
    status: "queued",
    snapshot: { ...order, otId: "DEMO-103" },
  },
];
export const props = {
  session: {
    permissions: ["deca"],
    usuario: "Demo",
    user: { id: "demo", username: "Demo", employeeId: "001" },
    company: { id: "demo", code: "RAIDESA", name: "RAIDESA" },
  },
  navigation: { navigate: noop, goBack: noop, setOptions: noop },
  route: { params: { workOrder: order } },
  onLogout: noop,
  onPasswordChanged: noop,
};
export const randomUUID = () => "demo",
  readAsStringAsync = noop,
  EncodingType = {};
export default () => null;
export { View as SafeAreaView } from "react-native-web";
export const maxIncidentCommentLength = 80,
  maxIncidentPhotos = 6,
  validateIncidentComment = () => null;
