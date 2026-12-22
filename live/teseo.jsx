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
export function QRCode({ size = 160 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 21 21">
      {[
        [0, 0],
        [14, 0],
        [0, 14],
      ].map(([x, y]) => (
        <g key={x + "-" + y}>
          <rect
            x={x + 0.5}
            y={y + 0.5}
            width={6}
            height={6}
            fill="none"
            stroke="#000"
          />
          <rect x={x + 2} y={y + 2} width={3} height={3} fill="#000" />
        </g>
      ))}
      <path
        d="M9 2h2v2H9zM9 9h3v3H9zM15 10h2v2h-2zM10 15h2v3h-2zM16 16h3v2h-3z"
        fill="#000"
      />
    </svg>
  );
}
export const useSafeAreaInsets = () => ({
  top: 0,
  bottom: 0,
  left: 0,
  right: 0,
});
export const useFocusEffect = (fn) => React.useEffect(fn, [fn]);
const navigation = { navigate: noop, goBack: noop, setOptions: noop };
export const useNavigation = () => navigation;
export function noop() {}
export const usePreventRemove = noop;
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
export const documentDirectory = "file:///demo/",
  makeDirectoryAsync = async () => {},
  writeAsStringAsync = makeDirectoryAsync,
  deleteAsync = makeDirectoryAsync,
  getContentUriAsync = async (uri) => uri,
  startActivityAsync = makeDirectoryAsync;
export const listPendingIncidents = async () => [],
  takeExpiringDocumentsBanner = listPendingIncidents;
export const network = {
  fetch: async () => ({ isConnected: true, isInternetReachable: true }),
  addEventListener: () => noop,
};
export class ApiError extends Error {}
const page = async () => ({ items: [], nextBeforeId: null, nextCursor: null });
const date = new Date();
const today = [
  date.getFullYear(),
  String(date.getMonth() + 1).padStart(2, "0"),
  String(date.getDate()).padStart(2, "0"),
].join("-");
const notice = {
  id: 1,
  tipo: "OT_ASIGNADA",
  referencia: "DEMO-104",
  linea: 10000,
  titulo: "Nueva OT asignada",
  cuerpo:
    "Tienes asignada la OT DEMO-104 para el " +
    today.split("-").reverse().join("-") +
    " a las 08:00. Maquina: M-42. Cliente: Construcciones de ejemplo. Obra: Montaje de estructura. Servicio: Montaje.",
  fechaCreacion: today + "T07:30:00",
  leida: false,
  fechaLectura: null,
};
export const api = {
    notifications: async () => ({ items: [notice], nextBeforeId: null }),
    notification: async () => notice,
    markRead: async () => ({
      ...notice,
      leida: true,
      fechaLectura: date.toISOString(),
    }),
    commercialWorkOrders: async (token, month) => ({
      month,
      truncated: false,
      items: [
        order,
        {
          ...order,
          otId: "DEMO-105",
          horaInicio: "15:00",
          horaFin: "18:00",
          estado: "Finalizada",
          tipoGestionOt: "T",
        },
        {
          ...order,
          otId: "DEMO-106",
          fecha: month + "-01T00:00:00",
          estado: "Pendiente",
          operario: null,
          operarioNombre: null,
        },
      ].filter((item) => item.fecha.startsWith(month)),
    }),
    downloadCommercialSignedReport: async () => "file:///demo/parte.pdf",
    login: async () => props.session,
  },
  internalApi = {
    machines: page,
    bases: page,
    workTypes: async () => ({
      items: [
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
      ],
      nextBeforeId: null,
      nextCursor: null,
    }),
  };
const order = {
  otId: "DEMO-104",
  numeroLinea: 10000,
  fecha: today + "T00:00:00",
  servicioId: null,
  obra: "OB-012",
  obraNombre: "Montaje de estructura",
  cliente: "DEMO",
  clienteNombre: "Construcciones de ejemplo",
  maquina: "M-42",
  estado: "Abierta",
  horaInicio: "08:00",
  horaFin: "17:00",
  servicioNombre: "Montaje",
  pedidoVenta: "PV-2201",
  responsableComercialObra: "C-01",
  responsableComercialObraNombre: "Comercial de ejemplo",
  operario: "001",
  operarioNombre: "Operario de ejemplo",
  proveedor: null,
  proveedorNombre: null,
  pedidoCompra: null,
  observaciones: null,
  tipoGestionOt: "E",
  incidencia: false,
  incidenciaMotivo: null,
  fechaActualizacion: null,
};
const record = (id, fechaTransporte, destino) => ({
  id,
  conductor: "Demo",
  fechaTransporte,
  origen: "Base de ejemplo",
  destino,
  naturaleza: "Grua movil",
  url: "https://example.invalid/deca/" + id,
  transportista: "Transportes de ejemplo",
  matricula: "1234ABC",
  remolque: null,
  pesoTransportado: 12000,
});
export const fetchRecords = async () => ({
    records: [
      record("D-1", today, "Montaje de estructura"),
      record("D-2", today, "Nave industrial"),
    ],
    from: today,
    to: today,
    syncedAt: date.toISOString(),
  }),
  sendDeca = async () => {};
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
  navigation,
  route: { params: { workOrder: order, id: 1 } },
  onLogout: noop,
  onPasswordChanged: noop,
  onExpired: async () => {},
  onLogin: async () => {},
};
export const randomUUID = () => "demo",
  readAsStringAsync = noop,
  EncodingType = {};
export default () => null;
export { View as SafeAreaView } from "react-native-web";
export const maxIncidentCommentLength = 80,
  maxIncidentPhotos = 6,
  validateIncidentComment = () => null;
