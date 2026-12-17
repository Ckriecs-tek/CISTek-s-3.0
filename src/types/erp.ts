export type UserRole = 'creador' | 'admin' | 'usuario/ventas' | 'user';

export type RentActivityMode = 'tienda' | 'restaurante' | 'gimnasio' | 'ambas' | 'personalizada';

export interface ActivityBilling {
  activa: boolean;
  monto: number;
  pagado: boolean;
  vencimiento?: string;
}

export interface FiscalData {
  rfc?: string;
  razonSocial?: string;
  regimenFiscal?: string;
  codigoPostal?: string;
  direccionFiscal?: string;
  usoCfdi?: string;
}

export interface CompanyRentConfig {
  modo: RentActivityMode;
  tienda: ActivityBilling;
  restaurante: ActivityBilling;
  gimnasio?: ActivityBilling;
}

export interface ModulePermissions {
  archivos: boolean;
  punto_venta: boolean;
  restaurante: boolean;
  gimnasio?: boolean;
  contabilidad: boolean;
  configuracion: boolean;
  ventas?: boolean;
  inventario_compras?: boolean;
  restaurante_meseros?: boolean;
  restaurante_cocina?: boolean;
  restaurante_caja?: boolean;
  gimnasio_coach?: boolean;
  gimnasio_cliente?: boolean;
}

export interface CustomSoundEntry {
  name: string;
  dataUrl?: string;
  filename?: string;
}

export interface UserPreferences {
  tema?: 'dark' | 'light';
  layout?: 'layout-left' | 'layout-right' | 'layout-bottom';
  chat_size?: number;
  chat_snd?: string;
  font?: string;
  formato_hora?: '12' | '24';
  notif_duration?: number; // seconds, default 10 (0 = hasta cerrar)
  alert_sound?: string; // catalog id or 'custom:alert'
  calendar_sound?: string; // catalog id or 'custom:calendar'
  chat_sound?: string; // catalog id or 'custom:chat'
  custom_sounds?: Record<string, CustomSoundEntry>;
}

export interface PostItNote {
  id: string;
  clientTxId?: string;
  asunto: string;
  info: string;
  fecha: string;
  creado_por?: string;
  origen_ia?: boolean;
}

export interface PublicUser {
  id: string;
  nombre: string;
  nombreCompleto?: string;
  correo: string;
  role: UserRole;
  telefono?: string;
  direccion?: string;
  status: 'activo' | 'baja';
  modulos: ModulePermissions;
  notas: PostItNote[];
  prefs: UserPreferences;
}

export interface PublicCompany {
  id: string;
  nombre: string;
  correo: string;
  rfc?: string;
  fiscal?: FiscalData;
  almacenaje?: number;
  vencimiento: string;
  status?: 'activo' | 'inactivo';
  plan?: string;
  createdViaGoogle?: boolean;
  renta?: CompanyRentConfig;
  modulos: ModulePermissions;
  sys?: SystemConfig;
}

export interface SystemConfig {
  color_bg?: string;
  color_panel?: string;
  color_accent?: string;
  logo?: string;
  fondo_estacional?: string;
  hora_limpieza?: string;
  default_alert_sound?: string;
  default_calendar_sound?: string;
  default_chat_sound?: string;
  default_notif_duration?: number;
  gym_apk_url?: string;
}

export interface AlertItem {
  id: string;
  clientTxId?: string;
  emisor: string;
  destinatarios: string[];
  asunto: string;
  prioridad: 'Baja' | 'Media' | 'Alta';
  sonido?: string;
  adjunto?: string;
  hora: string;
  fecha_creacion: string;
  fecha_limite?: string;
  origen_ia?: boolean;
  aceptado_por: string | null;
  hora_aceptado?: string;
  fecha_aceptado?: string;
  atendido: boolean;
  hora_fin?: string;
  fecha_fin?: string;
  oculta_dashboard?: boolean;
}

export interface CustomAlertButton {
  id: string;
  nombre: string;
  prioridad: 'Baja' | 'Media' | 'Alta';
  color: string;
  sonido?: string;
}

export interface ChatAiActionSummary {
  id: string;
  kind: 'task' | 'postit' | 'calendar' | 'gym_routine' | 'gym_schedule';
  title: string;
  targetUsers: string[];
  createdBy: string;
  when?: string;
  privateOnly: boolean;
}

export interface ChatMessage {
  id: string;
  clientTxId?: string;
  ts: number;
  emisor: string;
  destino: string;
  mensaje: string;
  tipo: 'text' | 'audio';
  audioUrl?: string;
  hora: string;
  fecha: string;
  leido: boolean;
  oculto_para: string[];
  aiActions?: ChatAiActionSummary[];
  pending?: boolean;
}

export interface CalendarEvent {
  id: string;
  clientTxId?: string;
  fecha_hora: string;
  descripcion: string;
  usuarios_asignados: string[];
  completada: boolean;
  creado_por: string;
  sonido?: string;
  notificado?: boolean;
  origen_ia?: boolean;
  rutina_id?: string;
}

export interface StorageFileItem {
  filename: string;
  originalName: string;
  descripcion?: string;
  fecha: string;
  fecha_expiracion?: string | null;
  subido_por: string;
  sizeBytes?: number;
}

export interface StorageFolder {
  id: string;
  nombre: string;
  descripcion: string;
  archivos: StorageFileItem[];
}

export interface SupplierCost {
  prov: string;
  costo_sin_impuesto: number;
  costo_con_impuesto: number;
}

export interface ProductItem {
  codigo: string;
  codigos: string[];
  fotos: string[];
  descripcion: string;
  caracteristicas?: string;
  departamento: string;
  categoria: string;
  unidad: string;
  control_inventario: boolean;
  impuestos: number;
  proveedores_costos: SupplierCost[];
  costo_neto: number;
  precios: number[];
  precios_con_impuesto: number[];
  utilidades: number[];
  precio_1: number;
  stock: number;
}

export interface ClientItem {
  clave: string;
  nombre: string;
  alias?: string;
  num_precio: number;
  telefonos: string[];
  correos: string[];
  domicilios: Array<{ tipo: string; direccion: string }>;
  limite_credito: number;
  dias_credito: number;
}

export interface SupplierItem {
  nombre: string;
  alias?: string;
  logo?: string;
  telefonos: string[];
  correos: string[];
  domicilio?: string;
  comentario?: string;
}

export interface SaleLineItem {
  codigo: string;
  descripcion: string;
  cantidad: number;
  precio_venta: number;
  precio_compra: number;
  fotos?: string[];
  devuelta?: number;
}

export interface SaleRecord {
  id: number;
  fecha_registro: string;
  cliente: string;
  metodo_pago: string;
  referencia?: string;
  origen: 'Local' | 'Linea';
  gastos_adicionales: Array<{ concepto: string; monto: number }>;
  comentario?: string;
  productos: SaleLineItem[];
  total: number;
  registrado_por: string;
  devuelta_totalmente?: boolean;
  procesado_por?: string;
}

export interface QuoteRecord {
  id: number;
  fecha_registro: string;
  cliente: string;
  vigencia?: string;
  productos: Array<{ descripcion: string; cantidad: number; precio_venta: number }>;
  total: number;
  estado: 'Pendiente' | 'Vendida' | 'Cancelada';
  registrado_por: string;
}

export interface PurchaseLineItem {
  codigo: string;
  descripcion: string;
  cantidad: number;
  precio_compra: number;
}

export interface PurchaseRecord {
  id: number;
  fecha_registro: string;
  proveedor: string;
  folio_factura?: string;
  fecha_factura?: string;
  fecha_entrega?: string;
  estado: 'Pendiente' | 'Pagada' | 'Cancelada';
  fecha_pago?: string;
  metodo_pago?: string;
  productos: PurchaseLineItem[];
  total: number;
  registrado_por: string;
}

export interface CashMovement {
  id: string;
  fecha_hora: string;
  tipo: 'Entrada' | 'Salida' | 'Corte';
  monto: number;
  concepto: string;
  metodo_pago: string;
  usuario: string;
}

export interface AccountLedgerEntry {
  id: string;
  fecha_hora: string;
  cliente?: string;
  empleado?: string;
  tipo: 'Cargo' | 'Abono';
  monto: number;
  concepto: string;
  metodo?: string;
  referencia?: string;
  usuario: string;
}

export interface AccountingExpense {
  id: string;
  fecha_hora: string;
  categoria: string;
  monto: number;
  concepto: string;
  usuario: string;
}

export interface DishOrderItem {
  codigo: string;
  descripcion: string;
  precio: number;
  nota?: string;
}

export interface RestaurantTable {
  id: string;
  nombre: string;
  abierta_por: string;
  fecha_apertura: string;
  platillos: DishOrderItem[];
  total: number;
}

export interface RestaurantOrder {
  id: string;
  mesa_id: string;
  mesa_nombre: string;
  platillos: DishOrderItem[];
  total: number;
  estado: 'Recepcion' | 'Preparacion' | 'Terminado' | 'Entregado';
  fecha_hora: string;
  atendido_por: string;
}

export interface DayMenu {
  costo: number;
  sopa: string;
  fuerte: string;
  bebida: string;
  postre: string;
}

export interface AuditEntry {
  fecha_hora: string;
  usuario: string;
  accion: string;
  detalle: string;
}

export interface HelpdeskTicket {
  id: string;
  empresaId: string;
  empresa: string;
  usuario: string;
  asunto: string;
  fecha_hora: string;
  estado: 'Abierto' | 'En Proceso' | 'Resuelto';
  atendido_por?: string;
  fecha_cierre?: string;
}

export interface BreakStatus {
  motivo: string;
  hora_salida: string;
}

export interface GymPromotion {
  id: string;
  nombre: string;
  tipo: 'team' | 'multi_pago' | 'descuento_plazo' | 'general';
  personasIncluidas: number;
  mesesIncluidos: number;
  aniosIncluidos: number;
  descuentoPorcentaje: number;
  precioPromocional: number;
  numeroPagosPermitidos: number;
  descripcion: string;
  activa: boolean;
}

export interface GymExerciseItem {
  nombre: string;
  grupoMuscular: string;
  series: string;
  repeticiones: string;
  descanso: string;
  notas?: string;
}

export interface GymRoutineVisualSpec {
  poseKey: 'bench_press' | 'squat' | 'deadlift' | 'pullup' | 'plank' | 'cardio' | 'dumbbell' | 'stretch';
  muscleFocus: string;
  accentHex: string;
  coachTips: string[];
  visualSummary: string;
}

export interface GymRoutine {
  id: string;
  titulo: string;
  categoria: string;
  nivel: 'Principiante' | 'Intermedio' | 'Avanzado';
  descripcion: string;
  ejercicios: GymExerciseItem[];
  imagenes: string[];
  visualSpec?: GymRoutineVisualSpec;
  creadoPor: string;
  fechaCreacion: string;
}

export interface GymPaymentEntry {
  id: string;
  fecha: string;
  monto: number;
  metodoPago: string;
  concepto: string;
  cobradoPor: string;
}

export interface GymMembership {
  id: string;
  nombre: string;
  usuarioVinculado?: string;
  telefono?: string;
  correo?: string;
  coachAsignado?: string;
  planTipo: 'Mensual' | 'Anual' | 'Personalizado';
  mesesPagados: number;
  aniosPagados: number;
  fechaInicio: string;
  fechaVencimiento: string;
  promocionId?: string;
  promocionNombre?: string;
  personasTeam: string[];
  montoTotal: number;
  montoPagado: number;
  pagos: GymPaymentEntry[];
  rutinaIds: string[];
  notas?: string;
}

export interface GymVisitRecord {
  id: string;
  memberId: string;
  memberName: string;
  usuarioVinculado?: string;
  fecha: string;
  hora: string;
  rutinaId?: string;
  rutinaTitulo?: string;
  notas?: string;
  registradoPor: string;
}

export interface BootstrapData {
  company: PublicCompany;
  me: PublicUser;
  sys: SystemConfig;
  usuarios: Array<{ nombre: string; correo: string; role: UserRole; modulos?: ModulePermissions }>;
  onlineUsers: string[];
  breaks: Record<string, BreakStatus>;
  alertas: AlertItem[];
  botones: CustomAlertButton[];
  chatSidebar: ChatMessage[];
  noLeidos: Record<string, number>;
  tareasCal: CalendarEvent[];
  almacen: StorageFolder[];
  inventario: ProductItem[];
  ventas: SaleRecord[];
  clientes: ClientItem[];
  proveedores: SupplierItem[];
  compras: PurchaseRecord[];
  caja: CashMovement[];
  cotizaciones: QuoteRecord[];
  cuentasClientes: AccountLedgerEntry[];
  cuentasEmp: AccountLedgerEntry[];
  contabilidad: AccountingExpense[];
  auditoria: AuditEntry[];
  mesasRestaurante: RestaurantTable[];
  pedidosRestaurante: RestaurantOrder[];
  menuDia: DayMenu;
  helpdesk: HelpdeskTicket[];
  gymMembers?: GymMembership[];
  gymPromos?: GymPromotion[];
  gymRoutines?: GymRoutine[];
  gymVisits?: GymVisitRecord[];
}

export type ModuleKey =
  | 'inicio'
  | 'usuario'
  | 'archivos'
  | 'punto_venta'
  | 'restaurante'
  | 'gimnasio'
  | 'calendario'
  | 'contabilidad'
  | 'admin'
  | 'actualizaciones';
