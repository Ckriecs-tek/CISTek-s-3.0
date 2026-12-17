import dotenv from 'dotenv';
import 'dotenv/config';
import crypto from 'crypto';
import dgram from 'dgram';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import express from 'express';
import multer from 'multer';
import { GoogleGenAI } from '@google/genai';
import { WebSocketServer, WebSocket } from 'ws';
import {
  BASE_DIR,
  DATA_DIR,
  bootstrapDataDirs,
  loadCompanies,
  saveCompanies,
  loadCompanyUsers,
  findUserByIdentifier,
  saveUser,
  deleteUserFile,
  getCompanyFile,
  getCompanyDir,
  getCompanyUploadsDir,
  loadJson,
  saveJson,
  appendAudit,
  validateStorageQuota,
  resolveInside,
  sanitizeIdentifier,
  loadKeys,
  saveKeys,
  loadHelpdesk,
  saveHelpdesk,
  formatDate10,
  formatTime12h,
  formatDateTime12h,
  runMaintenanceCleanup,
} from './server/storage.ts';
import {
  hashPassword,
  verifyPassword,
  verifyConstantTimeText,
  signToken,
  verifyToken,
  extractBearerToken,
  requireCompanyAuth,
  requireUserAuth,
  requireAdmin,
  requireMasterCreator,
  requireCkriecsSuperAdmin,
  isMasterBootstrapped,
  ensureMasterCompanyRecord,
  sanitizeUserPublic,
  getCreatorEmails,
  isCreatorEmail,
} from './server/auth.ts';
import type { AuthedRequest } from './server/auth.ts';
import {
  MAX_RELEASE_BYTES,
  RELEASES_DIR,
  RELEASES_TMP_DIR,
  WEB_RELEASES_DIR,
  cleanupTempUploads,
  compareVersions,
  computeFileSha256,
  ensureReleaseDirs,
  extractWebBundleToDir,
  getActiveWebDistDir,
  getAppPackageVersion,
  loadReleasesManifest,
  normalizeVersion,
  saveReleasesManifest,
  scanReleasePackage,
  toPublicRelease,
  versionToCode,
} from './server/updater.ts';
import type {
  ReleasePlatform,
  ReleaseVariant,
  SystemReleaseRecord,
} from './server/updater.ts';
import type {
  AccountLedgerEntry,
  AccountingExpense,
  AlertItem,
  BreakStatus,
  CalendarEvent,
  CashMovement,
  ChatAiActionSummary,
  ChatMessage,
  ClientItem,
  CompanyRecord,
  CustomAlertButton,
  DayMenu,
  FiscalData,
  GymMembership,
  GymPromotion,
  GymRoutine,
  GymRoutineVisualSpec,
  GymVisitRecord,
  HelpdeskTicket,
  ProductItem,
  PurchaseRecord,
  QuoteRecord,
  RentActivityMode,
  RestaurantOrder,
  RestaurantTable,
  SaleRecord,
  StorageFolder,
  SupplierItem,
  SystemConfig,
  UserRecord,
  UserRole,
} from './server/types.ts';
import { analyzeChatMessageForPlan } from './server/chatPlanner.ts';

function getServerGemini(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

const userDataEnvPath = path.join(DATA_DIR, '.env');
if (fs.existsSync(userDataEnvPath)) {
  dotenv.config({ path: userDataEnvPath, override: false });
}

function getFirebaseWebApiKey(): string {
  const candidates = [
    path.join(DATA_DIR, 'firebase-applet-config.json'),
    path.join(BASE_DIR, 'firebase-applet-config.json'),
    path.join(process.cwd(), 'firebase-applet-config.json'),
  ];
  for (const cfgPath of candidates) {
    try {
      if (fs.existsSync(cfgPath)) {
        const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as { apiKey?: string };
        const key = (cfg.apiKey || '').trim();
        if (key) return key;
      }
    } catch {
      // Ignore read error
    }
  }
  return '';
}

async function verifyGoogleTokenOnServer(
  token: string
): Promise<{ email: string; name: string } | null> {
  const clean = token.trim();
  if (!clean) return null;

  try {
    const userInfoRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${clean}` },
    });
    if (userInfoRes.ok) {
      const profile = (await userInfoRes.json()) as {
        email?: string;
        email_verified?: boolean;
        name?: string;
      };
      const email = (profile.email || '').trim().toLowerCase();
      if (email && profile.email_verified !== false) {
        return { email, name: (profile.name || '').trim() };
      }
    }
  } catch {
    // Fallback to Firebase ID token verification
  }

  const fbApiKey = getFirebaseWebApiKey();
  if (fbApiKey && clean.includes('.')) {
    try {
      const lookupRes = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(fbApiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ idToken: clean }),
        }
      );
      if (lookupRes.ok) {
        const payload = (await lookupRes.json()) as {
          users?: { email?: string; emailVerified?: boolean; displayName?: string }[];
        };
        const fbUser = payload.users?.[0];
        const email = (fbUser?.email || '').trim().toLowerCase();
        if (email && fbUser?.emailVerified !== false) {
          return { email, name: (fbUser?.displayName || '').trim() };
        }
      }
    } catch {
      // Ignore lookup error
    }
  }

  return null;
}

function addMonthsAndYears(startDate: string, months: number, years: number): string {
  const base = /^\d{4}-\d{2}-\d{2}$/.test(startDate)
    ? new Date(`${startDate}T12:00:00`)
    : new Date();
  if (Number.isNaN(base.getTime())) return formatDate10(new Date());
  const d = new Date(base);
  const totalMonths = Math.max(0, Math.round(months || 0)) + Math.max(0, Math.round(years || 0)) * 12;
  if (totalMonths > 0) {
    d.setMonth(d.getMonth() + totalMonths);
  }
  return formatDate10(d);
}

function buildRentaAndModules(
  rawActividad: string | undefined,
  rawActividades: string[] | undefined,
  trialEndStr: string
): {
  renta: NonNullable<CompanyRecord['renta']>;
  modulos: CompanyRecord['modulos'];
  planLabel: string;
} {
  const acts = new Set<string>(
    Array.isArray(rawActividades) ? rawActividades.map((a) => String(a).toLowerCase()) : []
  );
  if (acts.size === 0) {
    if (rawActividad === 'ambas') {
      acts.add('tienda');
      acts.add('restaurante');
    } else if (rawActividad === 'restaurante') {
      acts.add('restaurante');
    } else if (rawActividad === 'gimnasio') {
      acts.add('gimnasio');
    } else {
      acts.add('tienda');
    }
  }

  const tiendaActiva = acts.has('tienda');
  const restActiva = acts.has('restaurante');
  const gymActiva = acts.has('gimnasio');
  if (!tiendaActiva && !restActiva && !gymActiva) {
    acts.add('tienda');
  }

  const finalTienda = acts.has('tienda');
  const finalRest = acts.has('restaurante');
  const finalGym = acts.has('gimnasio');

  let modo: RentActivityMode = 'tienda';
  if (finalTienda && finalRest && !finalGym) modo = 'ambas';
  else if (!finalTienda && finalRest && !finalGym) modo = 'restaurante';
  else if (!finalTienda && !finalRest && finalGym) modo = 'gimnasio';
  else if (finalTienda && !finalRest && !finalGym) modo = 'tienda';
  else modo = 'personalizada';

  const parts: string[] = [];
  if (finalTienda) parts.push('Tienda POS');
  if (finalRest) parts.push('Restaurante');
  if (finalGym) parts.push('Gimnasio');

  return {
    planLabel: `Prueba 30 Días (${parts.join(' + ')})`,
    renta: {
      modo,
      tienda: {
        activa: finalTienda,
        monto: finalTienda ? 499 : 0,
        pagado: finalTienda,
        vencimiento: trialEndStr,
      },
      restaurante: {
        activa: finalRest,
        monto: finalRest ? 499 : 0,
        pagado: finalRest,
        vencimiento: trialEndStr,
      },
      gimnasio: {
        activa: finalGym,
        monto: finalGym ? 499 : 0,
        pagado: finalGym,
        vencimiento: trialEndStr,
      },
    },
    modulos: {
      archivos: true,
      punto_venta: finalTienda,
      restaurante: finalRest,
      gimnasio: finalGym,
      contabilidad: true,
      configuracion: true,
      ventas: finalTienda,
      inventario_compras: finalTienda,
      restaurante_meseros: finalRest,
      restaurante_cocina: finalRest,
      restaurante_caja: finalRest,
      gimnasio_coach: finalGym,
      gimnasio_cliente: false,
    },
  };
}

bootstrapDataDirs();
cleanupTempUploads();
ensureMasterCompanyRecord();

const CREATOR_MODULES = {
  archivos: true,
  punto_venta: true,
  restaurante: true,
  gimnasio: true,
  contabilidad: true,
  configuracion: true,
  ventas: true,
  inventario_compras: true,
  restaurante_meseros: true,
  restaurante_cocina: true,
  restaurante_caja: true,
  gimnasio_coach: true,
  gimnasio_cliente: false,
};

const defaultCreatorEmail = (process.env.MASTER_ADMIN_EMAIL || 'ckriecss@gmail.com').trim().toLowerCase();

function getCreatorProfileDefaults(email: string): { id: string; nombre: string } {
  const clean = email.trim().toLowerCase();
  if (clean === 'ckriecss@gmail.com') {
    return { id: 'creador_general', nombre: 'Ckriecs' };
  }
  if (clean === 'ckriecs@gmail.com') {
    return { id: 'creador_ckriecs', nombre: 'Ckriecs Principal' };
  }
  return {
    id: `creador_${sanitizeIdentifier(clean)}`,
    nombre: clean.split('@')[0] || 'Creador',
  };
}

function syncMasterCreatorAccounts(passwordHash: string, forceOverwrite: boolean): UserRecord[] {
  const masterCompany = ensureMasterCompanyRecord(defaultCreatorEmail, passwordHash);
  if (passwordHash && (forceOverwrite || !masterCompany.passwordHash)) {
    const companies = loadCompanies();
    const idx = companies.findIndex((c) => c.id === 'master');
    if (idx >= 0) {
      companies[idx].passwordHash = passwordHash;
      saveCompanies(companies);
    }
  }

  const masterUsers = loadCompanyUsers('master');
  const creatorEmails = getCreatorEmails();
  const synced: UserRecord[] = [];

  for (const email of creatorEmails) {
    const defaults = getCreatorProfileDefaults(email);
    let existing = masterUsers.find(
      (u) => u.role === 'creador' && u.correo?.trim().toLowerCase() === email
    );
    if (!existing && email === defaultCreatorEmail) {
      existing = masterUsers.find((u) => u.id === 'creador_general' && u.role === 'creador');
    }
    if (!existing) {
      existing = masterUsers.find((u) => u.id === defaults.id);
    }

    if (!existing) {
      const created: UserRecord = {
        id: defaults.id,
        nombre: defaults.nombre,
        nombreCompleto: 'Ckriecs · Administrador General',
        correo: email,
        passwordHash,
        role: 'creador',
        status: 'activo',
        modulos: { ...CREATOR_MODULES },
        notas: [],
        prefs: { tema: 'dark', layout: 'layout-left', chat_size: 13, formato_hora: '12' },
      };
      saveUser('master', created);
      masterUsers.push(created);
      synced.push(created);
    } else {
      let changed = false;
      if (existing.role !== 'creador') {
        existing.role = 'creador';
        changed = true;
      }
      if (existing.correo?.trim().toLowerCase() !== email) {
        existing.correo = email;
        changed = true;
      }
      if (existing.nombre === 'Admin General') {
        existing.nombre = defaults.nombre;
        changed = true;
      }
      if (passwordHash && (forceOverwrite || !existing.passwordHash)) {
        existing.passwordHash = passwordHash;
        changed = true;
      }
      if (!existing.modulos?.gimnasio || !existing.modulos?.gimnasio_coach) {
        existing.modulos = {
          ...CREATOR_MODULES,
          ...existing.modulos,
          gimnasio: true,
          gimnasio_coach: true,
          gimnasio_cliente: false,
        };
        changed = true;
      }
      if (changed) {
        saveUser('master', existing);
      }
      synced.push(existing);
    }
  }

  return synced;
}

const startupEnvMasterPassword = process.env.MASTER_ADMIN_PASSWORD?.trim();
if (startupEnvMasterPassword) {
  syncMasterCreatorAccounts(hashPassword(startupEnvMasterPassword), true);
} else {
  const existingMasterUsers = loadCompanyUsers('master');
  const existingMasterComp = loadCompanies().find((c) => c.id === 'master');
  const existingCreatorWithHash = existingMasterUsers.find(
    (u) => u.role === 'creador' && Boolean(u.passwordHash)
  );
  const existingHash = existingMasterComp?.passwordHash || existingCreatorWithHash?.passwordHash || '';
  if (existingHash) {
    syncMasterCreatorAccounts(existingHash, false);
  } else {
    const legacyAdmin = existingMasterUsers.find(
      (u) => (u.id === 'creador_general' || u.role === 'creador') && u.nombre === 'Admin General'
    );
    if (legacyAdmin) {
      legacyAdmin.nombre = 'Ckriecs';
      saveUser('master', legacyAdmin);
      ensureMasterCompanyRecord(defaultCreatorEmail);
    }
  }
}

const app = express();
app.set('trust proxy', 1);
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  } else {
    res.setHeader('Access-Control-Allow-Origin', '*');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,PUT,DELETE,OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type,Authorization,Accept,X-Requested-With,ngrok-skip-browser-warning'
  );
  if (req.headers['access-control-request-private-network'] === 'true') {
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
  }
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
});
app.use(express.json({ limit: '30mb' }));

app.get('/api/server-info', (_req, res) => {
  const nets = os.networkInterfaces();
  const port = Number(process.env.PORT || 3000);
  const lanUrls: string[] = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal && !net.address.startsWith('169.254.')) {
        lanUrls.push(`http://${net.address}:${port}`);
      }
    }
  }
  const activeWeb = getActiveWebDistDir();
  res.json({
    ok: true,
    port,
    host: os.hostname(),
    lanUrls,
    connectedClients: wss.clients.size,
    version: getAppPackageVersion(),
    activeWebVersion: activeWeb.version,
  });
});

const server = http.createServer(app);
server.requestTimeout = 15 * 60 * 1000;
const wss = new WebSocketServer({ noServer: true });

server.on('upgrade', (req, socket, head) => {
  try {
    const pathname = new URL(req.url || '/', 'http://localhost').pathname;
    if (pathname === '/ws') {
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req);
      });
    }
  } catch {
    socket.destroy();
  }
});

interface ClientSocket extends WebSocket {
  companyId?: string;
  username?: string;
  isAlive?: boolean;
}

const activeBreaks = new Map<string, Record<string, BreakStatus>>();
const onlineUsers = new Map<string, Set<string>>();

function broadcastToCompany(companyId: string, event: string, payload: unknown): void {
  const msg = JSON.stringify({ event, payload });
  for (const client of wss.clients) {
    const cs = client as ClientSocket;
    if (cs.readyState === WebSocket.OPEN && cs.companyId === companyId) {
      cs.send(msg);
    }
  }
}

function broadcastToUser(companyId: string, username: string, event: string, payload: unknown): void {
  const msg = JSON.stringify({ event, payload });
  for (const client of wss.clients) {
    const cs = client as ClientSocket;
    if (cs.readyState === WebSocket.OPEN && cs.companyId === companyId && cs.username === username) {
      cs.send(msg);
    }
  }
}

function broadcastToAll(event: string, payload: unknown): void {
  const msg = JSON.stringify({ event, payload });
  for (const client of wss.clients) {
    const cs = client as ClientSocket;
    if (cs.readyState === WebSocket.OPEN) {
      cs.send(msg);
    }
  }
}

function emitOnlinePresence(companyId: string): void {
  const set = onlineUsers.get(companyId);
  broadcastToCompany(companyId, 'personal_online', set ? Array.from(set) : []);
}

function sameUser(a?: string | null, b?: string | null): boolean {
  return Boolean(a && b && a.trim().toLowerCase() === b.trim().toLowerCase());
}

function isAlertGeneral(a: AlertItem): boolean {
  return (a.destinatarios || []).some((d) => d.trim().toLowerCase() === 'general');
}

function canUserSeeAlert(a: AlertItem, username?: string | null): boolean {
  if (!username) return false;
  if (isAlertGeneral(a)) return true;
  if (sameUser(a.emisor, username)) return true;
  return (a.destinatarios || []).some((d) => sameUser(d, username));
}

function isCalendarGeneral(ev: CalendarEvent): boolean {
  const list = ev.usuarios_asignados || [];
  if (list.length === 0) return false;
  return list.some((u) => u.trim().toLowerCase() === 'general');
}

function canUserSeeCalendarEvent(ev: CalendarEvent, username?: string | null): boolean {
  if (!username) return false;
  if (isCalendarGeneral(ev)) return true;
  if (sameUser(ev.creado_por, username)) return true;
  return (ev.usuarios_asignados || []).some((u) => sameUser(u, username));
}

function canUserSeeChatMessage(m: ChatMessage, username?: string | null): boolean {
  if (!username) return false;
  if ((m.oculto_para || []).some((u) => sameUser(u, username))) return false;
  if (m.destino === 'GENERAL') return true;
  return sameUser(m.emisor, username) || sameUser(m.destino, username);
}

function canUserSeeAiAction(act: ChatAiActionSummary, username?: string | null): boolean {
  if (!username) return false;
  if (!act.privateOnly) return true;
  if (sameUser(act.createdBy, username)) return true;
  if ((act.targetUsers || []).some((u) => u.trim().toLowerCase() === 'general')) return true;
  return (act.targetUsers || []).some((u) => sameUser(u, username));
}

function filterChatMessageForUser(m: ChatMessage, username?: string | null): ChatMessage {
  if (!m.aiActions || m.aiActions.length === 0) return m;
  const visibleActions = m.aiActions.filter((act) => canUserSeeAiAction(act, username));
  if (visibleActions.length === m.aiActions.length) return m;
  return { ...m, aiActions: visibleActions.length > 0 ? visibleActions : undefined };
}

function broadcastAlertsFiltered(companyId: string, allAlerts: AlertItem[]): void {
  for (const client of wss.clients) {
    const cs = client as ClientSocket;
    if (cs.readyState === WebSocket.OPEN && cs.companyId === companyId && cs.username) {
      const visible = allAlerts.filter((a) => canUserSeeAlert(a, cs.username));
      cs.send(JSON.stringify({ event: 'actualizar_alertas', payload: visible }));
    }
  }
}

function broadcastAlertSoundFiltered(companyId: string, alert: AlertItem): void {
  const msg = JSON.stringify({ event: 'recibir_alerta_sonido', payload: alert });
  for (const client of wss.clients) {
    const cs = client as ClientSocket;
    if (
      cs.readyState === WebSocket.OPEN &&
      cs.companyId === companyId &&
      canUserSeeAlert(alert, cs.username)
    ) {
      cs.send(msg);
    }
  }
}

function broadcastCalendarFiltered(companyId: string, allEvents: CalendarEvent[]): void {
  for (const client of wss.clients) {
    const cs = client as ClientSocket;
    if (cs.readyState === WebSocket.OPEN && cs.companyId === companyId && cs.username) {
      const visible = allEvents.filter((ev) => canUserSeeCalendarEvent(ev, cs.username));
      cs.send(JSON.stringify({ event: 'actualizar_calendario', payload: visible }));
    }
  }
}

function broadcastCalendarAlarmFiltered(companyId: string, ev: CalendarEvent): void {
  const msg = JSON.stringify({ event: 'recibir_alerta_calendario', payload: ev });
  for (const client of wss.clients) {
    const cs = client as ClientSocket;
    if (
      cs.readyState === WebSocket.OPEN &&
      cs.companyId === companyId &&
      canUserSeeCalendarEvent(ev, cs.username)
    ) {
      cs.send(msg);
    }
  }
}

function broadcastChatEventFiltered(
  companyId: string,
  event: 'recibir_mensaje_chat' | 'chat_mensaje_actualizado',
  msg: ChatMessage
): void {
  for (const client of wss.clients) {
    const cs = client as ClientSocket;
    if (
      cs.readyState === WebSocket.OPEN &&
      cs.companyId === companyId &&
      canUserSeeChatMessage(msg, cs.username)
    ) {
      cs.send(JSON.stringify({ event, payload: filterChatMessageForUser(msg, cs.username) }));
    }
  }
}

wss.on('connection', (ws: ClientSocket, req) => {
  try {
    const url = new URL(req.url || '/', 'http://localhost');
    const token = url.searchParams.get('token') || undefined;
    const auth = verifyToken(token);
    if (!auth || auth.type !== 'user' || !auth.username) {
      ws.close(1008, 'No autorizado');
      return;
    }

    ws.companyId = auth.companyId;
    ws.username = auth.username;
    ws.isAlive = true;

    let set = onlineUsers.get(auth.companyId);
    if (!set) {
      set = new Set<string>();
      onlineUsers.set(auth.companyId, set);
    }
    set.add(auth.username);
    emitOnlinePresence(auth.companyId);

    ws.on('pong', () => {
      ws.isAlive = true;
    });

    ws.on('close', () => {
      if (!ws.companyId || !ws.username) return;
      // Check if user still has another open tab/device
      let stillConnected = false;
      for (const client of wss.clients) {
        const cs = client as ClientSocket;
        if (cs !== ws && cs.readyState === WebSocket.OPEN && cs.companyId === ws.companyId && cs.username === ws.username) {
          stillConnected = true;
          break;
        }
      }
      if (!stillConnected) {
        onlineUsers.get(ws.companyId)?.delete(ws.username);
        emitOnlinePresence(ws.companyId);
      }
    });
  } catch {
    ws.close(1011, 'Error de conexión');
  }
});

setInterval(() => {
  for (const client of wss.clients) {
    const cs = client as ClientSocket;
    if (cs.isAlive === false) {
      cs.terminate();
      continue;
    }
    cs.isAlive = false;
    cs.ping();
  }
}, 30_000);

runMaintenanceCleanup(
  (companyId, alerts) => broadcastAlertsFiltered(companyId, alerts),
  (companyId, folders) => broadcastToCompany(companyId, 'actualizar_almacen_global', folders)
);

// ==========================================
// FILE UPLOAD & SAFE SERVING
// ==========================================
const ALLOWED_UPLOAD_EXT = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.pdf',
  '.txt',
  '.csv',
  '.xlsx',
  '.docx',
  '.webm',
  '.ogg',
  '.mp3',
  '.wav',
  '.m4a',
  '.aac',
  '.apk',
]);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 },
});

app.post('/api/upload', requireUserAuth, upload.single('file'), (req: AuthedRequest, res) => {
  const file = req.file;
  const companyId = req.auth!.companyId;
  if (!file) {
    res.status(400).json({ error: 'Archivo faltante' });
    return;
  }

  const ext = path.extname(file.originalname).toLowerCase();
  if (!ALLOWED_UPLOAD_EXT.has(ext)) {
    res.status(400).json({ error: 'Tipo de archivo no permitido' });
    return;
  }

  if (!validateStorageQuota(companyId, file.size)) {
    res.status(413).json({ error: 'Límite de almacenamiento de la empresa excedido' });
    return;
  }

  const safeBase = sanitizeIdentifier(path.basename(file.originalname, ext));
  const filename = `${Date.now()}_${safeBase}${ext}`;
  const targetDir = getCompanyUploadsDir(companyId);
  const targetPath = resolveInside(targetDir, filename);
  fs.writeFileSync(targetPath, file.buffer);

  res.json({
    filename,
    originalName: file.originalname,
    url: `/api/uploads/${encodeURIComponent(companyId)}/${encodeURIComponent(filename)}`,
    sizeBytes: file.size,
  });
});

app.post('/api/upload-camera', requireUserAuth, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  const { image, codigo } = req.body as { image?: string; codigo?: string };
  if (!image || !image.startsWith('data:image/')) {
    res.status(400).json({ error: 'Imagen base64 inválida' });
    return;
  }
  const commaIdx = image.indexOf(',');
  if (commaIdx === -1) {
    res.status(400).json({ error: 'Formato inválido' });
    return;
  }
  const buffer = Buffer.from(image.slice(commaIdx + 1), 'base64');
  if (buffer.length > 10 * 1024 * 1024) {
    res.status(413).json({ error: 'Imagen demasiado grande' });
    return;
  }
  if (!validateStorageQuota(companyId, buffer.length)) {
    res.status(413).json({ error: 'Límite de almacenamiento excedido' });
    return;
  }

  const safeCode = sanitizeIdentifier(codigo || 'platillo');
  const filename = `prod_${safeCode}_${Date.now()}.jpg`;
  const targetPath = resolveInside(getCompanyUploadsDir(companyId), filename);
  fs.writeFileSync(targetPath, buffer);

  const invPath = getCompanyFile(companyId, 'config/inventario.json');
  const inv = loadJson<ProductItem[]>(invPath, []);
  for (const p of inv) {
    if (p.codigo === codigo) {
      p.fotos = p.fotos || [];
      p.fotos.push(filename);
      break;
    }
  }
  saveJson(invPath, inv);
  broadcastToCompany(companyId, 'actualizar_inventario', inv);

  res.json({
    filename,
    url: `/api/uploads/${encodeURIComponent(companyId)}/${encodeURIComponent(filename)}`,
  });
});

app.get('/api/uploads/:companyId/:filename', (req, res) => {
  try {
    const companyId = sanitizeIdentifier(req.params.companyId);
    const filename = path.basename(req.params.filename);
    const targetPath = resolveInside(getCompanyUploadsDir(companyId), filename);
    if (!fs.existsSync(targetPath)) {
      res.status(404).send('No encontrado');
      return;
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.sendFile(targetPath);
  } catch {
    res.status(400).send('Solicitud inválida');
  }
});

// ==========================================
// AUTHENTICATION & BOOTSTRAP
// ==========================================
let masterBootstrapInFlight = false;

app.get('/api/auth/status', (_req, res) => {
  res.json({
    masterBootstrapped: isMasterBootstrapped(),
    envConfigured: Boolean(process.env.MASTER_ADMIN_PASSWORD?.trim()),
    defaultCreatorEmail,
    creatorEmails: getCreatorEmails(),
    version: getAppPackageVersion(),
  });
});

app.post('/api/auth/bootstrap-master', (req, res) => {
  if (masterBootstrapInFlight || isMasterBootstrapped()) {
    res.status(409).json({ error: 'Las cuentas creadoras ya fueron inicializadas.' });
    return;
  }

  const body = (req.body || {}) as {
    correo?: unknown;
    password?: unknown;
    nombre?: unknown;
  };
  if (
    (body.correo !== undefined && typeof body.correo !== 'string') ||
    typeof body.password !== 'string' ||
    (body.nombre !== undefined && typeof body.nombre !== 'string')
  ) {
    res.status(400).json({ error: 'Datos de activación inválidos.' });
    return;
  }

  const cleanEmail = (body.correo || defaultCreatorEmail).trim().toLowerCase();
  const cleanPass = body.password.trim();
  if (!cleanEmail || !cleanEmail.includes('@') || cleanPass.length < 6) {
    res.status(400).json({ error: 'Ingresa un correo creador válido y una contraseña de al menos 6 caracteres.' });
    return;
  }
  if (!isCreatorEmail(cleanEmail)) {
    res.status(403).json({ error: 'Solo los correos creadores autorizados pueden activar el acceso maestro.' });
    return;
  }

  masterBootstrapInFlight = true;
  try {
    if (isMasterBootstrapped()) {
      res.status(409).json({ error: 'Las cuentas creadoras ya fueron inicializadas.' });
      return;
    }

    const pwdHash = hashPassword(cleanPass);
    const syncedCreators = syncMasterCreatorAccounts(pwdHash, true);
    const creatorUser =
      syncedCreators.find((u) => u.correo?.trim().toLowerCase() === cleanEmail) || syncedCreators[0];
    if (body.nombre && body.nombre.trim()) {
      creatorUser.nombre = body.nombre.trim();
      saveUser('master', creatorUser);
    }

    const masterCompany =
      loadCompanies().find((c) => c.id === 'master') || ensureMasterCompanyRecord(defaultCreatorEmail, pwdHash);
    const sysCfg = loadJson<SystemConfig>(getCompanyFile('master', 'config/sistema.json'), {});

    const userToken = signToken({
      type: 'user',
      companyId: 'master',
      userId: creatorUser.id,
      username: creatorUser.nombre,
      email: creatorUser.correo,
      role: 'creador',
    });

    res.json({
      token: userToken,
      company: {
        id: masterCompany.id,
        nombre: masterCompany.nombre,
        correo: masterCompany.correo,
        rfc: masterCompany.rfc,
        vencimiento: masterCompany.vencimiento,
        status: masterCompany.status,
        plan: masterCompany.plan || 'Corporativo',
        modulos: masterCompany.modulos,
        sys: sysCfg,
      },
      user: sanitizeUserPublic(creatorUser),
    });
  } finally {
    masterBootstrapInFlight = false;
  }
});

app.post('/api/auth/company-login', (req, res) => {
  const { correo, password } = (req.body || {}) as { correo?: unknown; password?: unknown };
  if (typeof correo !== 'string' || typeof password !== 'string') {
    res.status(400).json({ error: 'Correo y contraseña requeridos' });
    return;
  }
  const cleanEmail = correo.trim().toLowerCase();
  const cleanPass = password.trim();
  if (!cleanEmail || !cleanPass) {
    res.status(400).json({ error: 'Correo y contraseña requeridos' });
    return;
  }

  const companies = loadCompanies();
  const company = companies.find((c) =>
    c.id === 'master' ? isCreatorEmail(cleanEmail) : c.correo.toLowerCase() === cleanEmail
  );
  const envMasterPass = process.env.MASTER_ADMIN_PASSWORD?.trim();
  const passwordValid =
    Boolean(company) &&
    (company!.id === 'master' && envMasterPass
      ? verifyConstantTimeText(cleanPass, envMasterPass)
      : verifyPassword(cleanPass, company!.passwordHash));
  if (!company || !passwordValid) {
    res.status(401).json({ error: 'Correo o contraseña de empresa incorrectos' });
    return;
  }

  if (company.status === 'inactivo') {
    res.status(403).json({
      error: 'Empresa suspendida o pendiente de aprobación por el administrador general.',
    });
    return;
  }

  const today = formatDate10(new Date());
  if (company.vencimiento && company.vencimiento < today) {
    res.status(403).json({
      error: 'Prueba terminada o Licencia Expirada',
      expired: true,
      correo: company.correo,
    });
    return;
  }

  const companyToken = signToken({
    type: 'company',
    companyId: company.id,
    email: company.correo,
  });

  const sysCfg = loadJson<SystemConfig>(getCompanyFile(company.id, 'config/sistema.json'), {});
  const users = loadCompanyUsers(company.id);

  res.json({
    companyToken,
    needsFirstAdmin: users.length === 0,
    company: {
      id: company.id,
      nombre: company.nombre,
      correo: company.correo,
      vencimiento: company.vencimiento,
      status: company.status,
      plan: company.plan || 'Corporativo',
      modulos: company.modulos,
      sys: sysCfg,
    },
  });
});

app.get('/api/auth/company-context/:companyId', (req, res) => {
  const companyId = sanitizeIdentifier(req.params.companyId);
  const companies = loadCompanies();
  const company = companies.find((c) => c.id === companyId);
  if (!company) {
    res.status(404).json({ error: 'Sucursal recordada no encontrada' });
    return;
  }
  if (company.status === 'inactivo') {
    res.status(403).json({
      error: 'Sucursal suspendida o inactiva. Contacta al administrador general.',
    });
    return;
  }
  const today = formatDate10(new Date());
  if (company.vencimiento && company.vencimiento < today) {
    res.status(403).json({
      error: 'Prueba terminada o Licencia Expirada',
      expired: true,
      correo: company.correo,
    });
    return;
  }

  const sysCfg = loadJson<SystemConfig>(getCompanyFile(company.id, 'config/sistema.json'), {});
  const users = loadCompanyUsers(company.id);
  const companyToken = signToken({
    type: 'company',
    companyId: company.id,
    email: company.correo,
  });

  res.json({
    companyToken,
    needsFirstAdmin: users.length === 0,
    company: {
      id: company.id,
      nombre: company.nombre,
      correo: company.correo,
      vencimiento: company.vencimiento,
      status: company.status,
      plan: company.plan || 'Corporativo',
      modulos: company.modulos,
      sys: sysCfg,
    },
  });
});

app.post('/api/auth/verify-google-email', async (req, res) => {
  const authHeader = req.headers.authorization;
  const googleToken =
    authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!googleToken) {
    res.status(401).json({ error: 'Token de Google requerido para vincular Gmail' });
    return;
  }
  try {
    const profile = await verifyGoogleTokenOnServer(googleToken);
    if (!profile) {
      res.status(401).json({ error: 'Sesión de Google inválida o sin correo verificado' });
      return;
    }
    const googleEmail = profile.email;
    const linkToken = signToken(
      {
        type: 'google_setup',
        companyId: 'pending',
        email: googleEmail,
        username: profile.name.slice(0, 80),
      },
      900
    );
    res.json({
      googleEmail,
      googleName: profile.name,
      linkToken,
    });
  } catch {
    res.status(500).json({ error: 'Error al verificar correo Gmail con Google' });
  }
});

app.post('/api/auth/link-my-google', requireUserAuth, async (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  const userId = req.auth!.userId;
  const username = req.auth!.username!;
  const { googleAccessToken } = (req.body || {}) as { googleAccessToken?: string };
  if (!googleAccessToken?.trim()) {
    res.status(400).json({ error: 'Token de acceso de Google requerido' });
    return;
  }
  try {
    const profile = await verifyGoogleTokenOnServer(googleAccessToken);
    if (!profile) {
      res.status(401).json({ error: 'Token de Google inválido, expirado o sin correo verificado' });
      return;
    }
    const googleEmail = profile.email;
    const users = loadCompanyUsers(companyId);
    const me =
      (userId ? users.find((u) => u.id === userId) : undefined) ||
      users.find((u) => u.nombre === username);
    if (!me) {
      res.status(404).json({ error: 'Usuario no encontrado' });
      return;
    }
    if (users.some((u) => u.id !== me.id && u.correo?.trim().toLowerCase() === googleEmail)) {
      res.status(409).json({ error: 'Ese correo Gmail ya está vinculado a otro usuario de esta empresa.' });
      return;
    }
    me.correo = googleEmail;
    saveUser(companyId, me);
    res.json({ ok: true, user: sanitizeUserPublic(me) });
  } catch {
    res.status(500).json({ error: 'No se pudo vincular el correo Gmail' });
  }
});

app.post('/api/auth/company-register', (req, res) => {
  const {
    reg_nombre,
    reg_correo,
    reg_password,
    reg_admin,
    reg_admin_pass,
    reg_admin_fullname,
    reg_admin_tel,
    reg_admin_email,
    reg_admin_dir,
    reg_actividad,
    reg_actividades,
    linkToken,
    fiscal,
  } = req.body as {
    reg_nombre?: string;
    reg_correo?: string;
    reg_password?: string;
    reg_admin?: string;
    reg_admin_pass?: string;
    reg_admin_fullname?: string;
    reg_admin_tel?: string;
    reg_admin_email?: string;
    reg_admin_dir?: string;
    reg_actividad?: string;
    reg_actividades?: string[];
    linkToken?: string;
    fiscal?: FiscalData;
  };

  let verifiedGmail = '';
  if (linkToken) {
    const linkPayload = verifyToken(linkToken);
    if (linkPayload?.type === 'google_setup' && linkPayload.email) {
      verifiedGmail = linkPayload.email.trim().toLowerCase();
    }
  }

  const nombre = (reg_nombre || '').trim();
  const linkedOrAssignedGmail = (verifiedGmail || reg_admin_email || '').trim().toLowerCase();
  const correo = (reg_correo || linkedOrAssignedGmail).trim().toLowerCase();
  const adminName = (reg_admin || '').trim();
  const adminPass = (reg_admin_pass || '').trim();
  const password = (reg_password || adminPass).trim();

  if (!nombre || !correo || !password || !adminName || !adminPass) {
    res.status(400).json({ error: 'Faltan campos obligatorios de empresa o administrador' });
    return;
  }
  if (adminPass.length < 6 || password.length < 4) {
    res.status(400).json({ error: 'La contraseña de usuario debe tener al menos 6 caracteres' });
    return;
  }

  const companies = loadCompanies();
  if (
    companies.some(
      (c) =>
        c.correo.toLowerCase() === correo ||
        (linkedOrAssignedGmail && c.correo.toLowerCase() === linkedOrAssignedGmail)
    )
  ) {
    res.status(409).json({ error: 'El correo corporativo o Gmail ya está registrado' });
    return;
  }

  const cleanFiscal: FiscalData | undefined =
    fiscal &&
    (fiscal.rfc?.trim() ||
      fiscal.razonSocial?.trim() ||
      fiscal.regimenFiscal?.trim() ||
      fiscal.codigoPostal?.trim() ||
      fiscal.direccionFiscal?.trim() ||
      fiscal.usoCfdi?.trim())
      ? {
          rfc: (fiscal.rfc || '').trim().toUpperCase(),
          razonSocial: (fiscal.razonSocial || '').trim(),
          regimenFiscal: (fiscal.regimenFiscal || '').trim(),
          codigoPostal: (fiscal.codigoPostal || '').trim(),
          direccionFiscal: (fiscal.direccionFiscal || '').trim(),
          usoCfdi: (fiscal.usoCfdi || '').trim(),
        }
      : undefined;

  const newId = `emp_${Date.now()}`;
  const trialEnd = new Date();
  trialEnd.setDate(trialEnd.getDate() + 30);
  const trialEndStr = formatDate10(trialEnd);
  const { renta, modulos, planLabel } = buildRentaAndModules(reg_actividad, reg_actividades, trialEndStr);

  const newCompany: CompanyRecord = {
    id: newId,
    nombre,
    rfc: cleanFiscal?.rfc || 'Pendiente',
    fiscal: cleanFiscal,
    correo,
    passwordHash: hashPassword(password),
    almacenaje: 0,
    vencimiento: trialEndStr,
    status: 'activo',
    plan: planLabel,
    renta,
    modulos,
  };
  companies.push(newCompany);
  saveCompanies(companies);
  getCompanyDir(newId);
  getCompanyUploadsDir(newId);

  const adminUser: UserRecord = {
    id: sanitizeIdentifier(adminName) || `usr_${Date.now()}`,
    nombre: adminName,
    nombreCompleto: (reg_admin_fullname || adminName).trim(),
    correo: linkedOrAssignedGmail || correo,
    passwordHash: hashPassword(adminPass),
    role: 'admin',
    telefono: (reg_admin_tel || '').trim(),
    direccion: (reg_admin_dir || '').trim(),
    status: 'activo',
    modulos: { ...modulos },
    notas: [],
    prefs: { tema: 'dark', layout: 'layout-left', chat_size: 13, formato_hora: '12' },
  };
  saveUser(newId, adminUser);

  const userToken = signToken({
    type: 'user',
    companyId: newId,
    userId: adminUser.id,
    username: adminUser.nombre,
    email: adminUser.correo,
    role: adminUser.role,
  });

  res.json({
    success: true,
    token: userToken,
    company: {
      id: newCompany.id,
      nombre: newCompany.nombre,
      correo: newCompany.correo,
      rfc: newCompany.rfc,
      fiscal: newCompany.fiscal,
      vencimiento: newCompany.vencimiento,
      status: newCompany.status,
      plan: newCompany.plan,
      renta: newCompany.renta,
      modulos: newCompany.modulos,
      sys: {},
    },
    user: sanitizeUserPublic(adminUser),
    message: 'Empresa y administrador creados exitosamente (30 días de prueba gratis).',
  });
});

app.post('/api/auth/create-first-admin', requireCompanyAuth, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  const users = loadCompanyUsers(companyId);
  if (users.length > 0) {
    res.status(409).json({ error: 'La empresa ya tiene usuarios configurados' });
    return;
  }

  const { nombre, password, correo } = req.body as { nombre?: string; password?: string; correo?: string };
  if (!nombre?.trim() || !password?.trim()) {
    res.status(400).json({ error: 'Usuario y contraseña requeridos' });
    return;
  }

  const comp = loadCompanies().find((c) => c.id === companyId);
  const adminUser: UserRecord = {
    id: sanitizeIdentifier(nombre.trim()) || `usr_${Date.now()}`,
    nombre: nombre.trim(),
    correo: (correo || comp?.correo || '').trim().toLowerCase(),
    passwordHash: hashPassword(password.trim()),
    role: 'admin',
    status: 'activo',
    modulos: {
      archivos: true,
      punto_venta: true,
      restaurante: true,
      contabilidad: true,
      configuracion: true,
      ventas: true,
      inventario_compras: true,
    },
    notas: [],
    prefs: { tema: 'dark', layout: 'layout-left', chat_size: 13, formato_hora: '12' },
  };
  saveUser(companyId, adminUser);
  res.json({ success: true, user: sanitizeUserPublic(adminUser) });
});

app.post('/api/auth/renew-license', (req, res) => {
  const { correo, key } = req.body as { correo?: string; key?: string };
  const cleanEmail = (correo || '').trim().toLowerCase();
  const cleanKey = (key || '').trim().toUpperCase();

  const keys = loadKeys();
  const foundIdx = keys.findIndex((k) => k.key === cleanKey && k.correo === cleanEmail);
  if (foundIdx === -1) {
    res.status(400).json({ error: 'Key inválida o no corresponde al correo ingresado' });
    return;
  }

  const companies = loadCompanies();
  const comp = companies.find((c) => c.correo.toLowerCase() === cleanEmail);
  if (!comp) {
    res.status(404).json({ error: 'Empresa no encontrada' });
    return;
  }

  const foundKey = keys[foundIdx];
  const now = new Date();
  let baseDate = comp.vencimiento ? new Date(`${comp.vencimiento}T00:00:00`) : now;
  if (Number.isNaN(baseDate.getTime()) || baseDate < now) baseDate = now;
  baseDate.setDate(baseDate.getDate() + 30 * Number(foundKey.meses || 1));

  comp.vencimiento = formatDate10(baseDate);
  comp.status = 'activo';
  comp.plan = `${foundKey.meses} Mes(es) (Key)`;
  saveCompanies(companies);
  keys.splice(foundIdx, 1);
  saveKeys(keys);

  res.json({ success: true, vencimiento: comp.vencimiento });
});

app.post('/api/auth/user-login', (req, res) => {
  const tokenPayload = verifyToken(extractBearerToken(req));
  const { identifier, password, companyId: bodyCompanyId } = (req.body || {}) as {
    identifier?: unknown;
    password?: unknown;
    companyId?: unknown;
  };
  const companyId =
    tokenPayload?.companyId || (typeof bodyCompanyId === 'string' ? sanitizeIdentifier(bodyCompanyId) : '');
  if (!companyId) {
    res.status(401).json({ error: 'Sesión de empresa requerida' });
    return;
  }
  if (typeof identifier !== 'string' || typeof password !== 'string' || !identifier.trim() || !password.trim()) {
    res.status(400).json({ error: 'Usuario o correo Gmail y contraseña requeridos' });
    return;
  }

  const companies = loadCompanies();
  const comp = companies.find((c) => c.id === companyId);
  if (!comp) {
    res.status(404).json({ error: 'Empresa no encontrada' });
    return;
  }
  if (comp.status === 'inactivo') {
    res.status(403).json({ error: 'Empresa suspendida o inactiva.' });
    return;
  }
  const today = formatDate10(new Date());
  if (comp.vencimiento && comp.vencimiento < today) {
    res.status(403).json({
      error: 'Prueba terminada o Licencia Expirada',
      expired: true,
      correo: comp.correo,
    });
    return;
  }

  const cleanPass = password.trim();
  const user = findUserByIdentifier(companyId, identifier);
  const envMasterPass = process.env.MASTER_ADMIN_PASSWORD?.trim();
  const validPass =
    Boolean(user) &&
    (companyId === 'master' && user!.role === 'creador' && envMasterPass
      ? verifyConstantTimeText(cleanPass, envMasterPass)
      : verifyPassword(cleanPass, user!.passwordHash));
  if (!user || user.status === 'baja' || !validPass) {
    res.status(401).json({ error: 'Credenciales de empleado incorrectas' });
    return;
  }

  const userToken = signToken({
    type: 'user',
    companyId,
    userId: user.id,
    username: user.nombre,
    email: user.correo,
    role: user.role,
  });

  res.json({
    token: userToken,
    company: {
      id: comp.id,
      nombre: comp.nombre,
      correo: comp.correo,
      vencimiento: comp.vencimiento,
      status: comp.status,
      plan: comp.plan || 'Corporativo',
      modulos: comp.modulos,
    },
    user: sanitizeUserPublic(user),
  });
});

app.post('/api/auth/direct-email-login', (req, res) => {
  const { correo, password } = (req.body || {}) as { correo?: unknown; password?: unknown };
  if (typeof correo !== 'string' || typeof password !== 'string') {
    res.status(400).json({ error: 'Ingresa tu correo y contraseña.' });
    return;
  }
  const cleanEmail = correo.trim().toLowerCase();
  const cleanPass = password.trim();
  if (!cleanEmail || !cleanPass) {
    res.status(400).json({ error: 'Ingresa tu correo y contraseña.' });
    return;
  }

  // 0. Dedicated direct login path for authorized Master Creator emails
  if (isCreatorEmail(cleanEmail)) {
    const envMasterPass = process.env.MASTER_ADMIN_PASSWORD?.trim();
    if (envMasterPass) {
      if (!verifyConstantTimeText(cleanPass, envMasterPass)) {
        res.status(401).json({ error: 'Correo o contraseña incorrectos.' });
        return;
      }
      const synced = syncMasterCreatorAccounts(hashPassword(envMasterPass), true);
      const creator = synced.find((u) => u.correo?.trim().toLowerCase() === cleanEmail) || synced[0];
      const masterComp = loadCompanies().find((c) => c.id === 'master') || ensureMasterCompanyRecord(defaultCreatorEmail);
      const sysCfg = loadJson<SystemConfig>(getCompanyFile('master', 'config/sistema.json'), {});
      const userToken = signToken({
        type: 'user',
        companyId: 'master',
        userId: creator.id,
        username: creator.nombre,
        email: creator.correo,
        role: 'creador',
      });
      res.json({
        mode: 'user',
        token: userToken,
        company: {
          id: masterComp.id,
          nombre: masterComp.nombre,
          correo: masterComp.correo,
          rfc: masterComp.rfc,
          fiscal: masterComp.fiscal,
          vencimiento: masterComp.vencimiento,
          status: masterComp.status,
          plan: masterComp.plan || 'Corporativo',
          renta: masterComp.renta,
          modulos: masterComp.modulos,
          sys: sysCfg,
        },
        user: sanitizeUserPublic(creator),
      });
      return;
    }

    if (!isMasterBootstrapped()) {
      res.status(401).json({
        error:
          'Las cuentas creadoras aún no tienen contraseña activada en este servidor. Configúrala una sola vez para activar ambos correos.',
        needsBootstrap: true,
      });
      return;
    }

    const masterComp = loadCompanies().find((c) => c.id === 'master') || ensureMasterCompanyRecord(defaultCreatorEmail);
    let masterUsers = loadCompanyUsers('master');
    let creator = masterUsers.find(
      (u) => u.role === 'creador' && u.correo?.trim().toLowerCase() === cleanEmail
    );
    if (!creator || !creator.passwordHash) {
      const siblingHash =
        masterComp.passwordHash ||
        masterUsers.find((u) => u.role === 'creador' && Boolean(u.passwordHash))?.passwordHash ||
        '';
      if (siblingHash) {
        syncMasterCreatorAccounts(siblingHash, false);
        masterUsers = loadCompanyUsers('master');
        creator = masterUsers.find(
          (u) => u.role === 'creador' && u.correo?.trim().toLowerCase() === cleanEmail
        );
      }
    }
    if (!creator || creator.status === 'baja') {
      res.status(403).json({ error: 'Cuenta creadora inactiva.' });
      return;
    }
    if (!verifyPassword(cleanPass, creator.passwordHash || masterComp.passwordHash)) {
      res.status(401).json({ error: 'Correo o contraseña incorrectos.' });
      return;
    }

    const sysCfg = loadJson<SystemConfig>(getCompanyFile('master', 'config/sistema.json'), {});
    const userToken = signToken({
      type: 'user',
      companyId: 'master',
      userId: creator.id,
      username: creator.nombre,
      email: creator.correo,
      role: 'creador',
    });
    res.json({
      mode: 'user',
      token: userToken,
      company: {
        id: masterComp.id,
        nombre: masterComp.nombre,
        correo: masterComp.correo,
        rfc: masterComp.rfc,
        fiscal: masterComp.fiscal,
        vencimiento: masterComp.vencimiento,
        status: masterComp.status,
        plan: masterComp.plan || 'Corporativo',
        renta: masterComp.renta,
        modulos: masterComp.modulos,
        sys: sysCfg,
      },
      user: sanitizeUserPublic(creator),
    });
    return;
  }

  const companies = loadCompanies();
  const today = formatDate10(new Date());

  // 1. Search matching user across all companies (including master)
  for (const comp of companies) {
    const users = loadCompanyUsers(comp.id);
    const matchedUser = users.find(
      (u) =>
        u.status !== 'baja' &&
        u.correo?.trim().toLowerCase() === cleanEmail &&
        verifyPassword(cleanPass, u.passwordHash)
    );
    if (matchedUser) {
      if (comp.status === 'inactivo') {
        res.status(403).json({ error: 'Tu empresa está suspendida o inactiva.' });
        return;
      }
      if (comp.id !== 'master' && comp.vencimiento && comp.vencimiento < today) {
        res.status(403).json({
          error: 'Prueba terminada o Licencia Expirada',
          expired: true,
          correo: comp.correo,
        });
        return;
      }
      const userToken = signToken({
        type: 'user',
        companyId: comp.id,
        userId: matchedUser.id,
        username: matchedUser.nombre,
        email: matchedUser.correo,
        role: matchedUser.role,
      });
      const sysCfg = loadJson<SystemConfig>(getCompanyFile(comp.id, 'config/sistema.json'), {});
      res.json({
        mode: 'user',
        token: userToken,
        company: {
          id: comp.id,
          nombre: comp.nombre,
          correo: comp.correo,
          rfc: comp.rfc,
          fiscal: comp.fiscal,
          vencimiento: comp.vencimiento,
          status: comp.status,
          plan: comp.plan || 'Corporativo',
          renta: comp.renta,
          modulos: comp.modulos,
          sys: sysCfg,
        },
        user: sanitizeUserPublic(matchedUser),
      });
      return;
    }
  }

  // 2. Fallback: match corporate company email & company password
  const compMatch = companies.find(
    (c) => c.correo.trim().toLowerCase() === cleanEmail && verifyPassword(cleanPass, c.passwordHash)
  );
  if (compMatch) {
    if (compMatch.status === 'inactivo') {
      res.status(403).json({ error: 'Tu empresa está suspendida o pendiente de aprobación.' });
      return;
    }
    if (compMatch.id !== 'master' && compMatch.vencimiento && compMatch.vencimiento < today) {
      res.status(403).json({
        error: 'Prueba terminada o Licencia Expirada',
        expired: true,
        correo: compMatch.correo,
      });
      return;
    }
    const companyToken = signToken({
      type: 'company',
      companyId: compMatch.id,
      email: compMatch.correo,
    });
    const sysCfg = loadJson<SystemConfig>(getCompanyFile(compMatch.id, 'config/sistema.json'), {});
    const users = loadCompanyUsers(compMatch.id);
    res.json({
      mode: 'company',
      companyToken,
      needsFirstAdmin: users.length === 0,
      company: {
        id: compMatch.id,
        nombre: compMatch.nombre,
        correo: compMatch.correo,
        rfc: compMatch.rfc,
        fiscal: compMatch.fiscal,
        vencimiento: compMatch.vencimiento,
        status: compMatch.status,
        plan: compMatch.plan || 'Corporativo',
        renta: compMatch.renta,
        modulos: compMatch.modulos,
        sys: sysCfg,
      },
    });
    return;
  }

  res.status(401).json({ error: 'Correo o contraseña incorrectos.' });
});

app.post('/api/auth/google-login', async (req, res) => {
  const authHeader = req.headers.authorization;
  const googleToken =
    authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!googleToken) {
    res.status(401).json({ error: 'Token de Google requerido' });
    return;
  }

  try {
    const profile = await verifyGoogleTokenOnServer(googleToken);
    if (!profile) {
      res.status(401).json({ error: 'Sesión de Google inválida, expirada o sin correo verificado' });
      return;
    }
    const googleEmail = profile.email;

    const { companyId: preferredCompanyId, companyName } = (req.body || {}) as {
      companyId?: string;
      companyName?: string;
    };

    // 1. Automatic Master Creator sign-in for ckriecss@gmail.com and ckriecs@gmail.com
    if (isCreatorEmail(googleEmail)) {
      const masterComp = ensureMasterCompanyRecord(defaultCreatorEmail);
      const masterUsers = loadCompanyUsers('master');
      let creator = masterUsers.find(
        (u) => u.role === 'creador' && u.correo?.trim().toLowerCase() === googleEmail
      );
      if (!creator && googleEmail === defaultCreatorEmail) {
        creator = masterUsers.find((u) => u.id === 'creador_general');
      }
      if (!creator) {
        const defaults = getCreatorProfileDefaults(googleEmail);
        const envMasterPass = process.env.MASTER_ADMIN_PASSWORD?.trim();
        const inheritedHash = envMasterPass
          ? hashPassword(envMasterPass)
          : masterComp.passwordHash ||
            masterUsers.find((u) => u.role === 'creador' && Boolean(u.passwordHash))?.passwordHash ||
            '';
        creator = {
          id: defaults.id,
          nombre: defaults.nombre,
          nombreCompleto: profile.name || 'Ckriecs · Administrador General',
          correo: googleEmail,
          passwordHash: inheritedHash,
          role: 'creador',
          status: 'activo',
          modulos: { ...CREATOR_MODULES },
          notas: [],
          prefs: { tema: 'dark', layout: 'layout-left', chat_size: 13, formato_hora: '12' },
        };
        saveUser('master', creator);
      }

      const token = signToken({
        type: 'user',
        companyId: 'master',
        userId: creator.id,
        username: creator.nombre,
        email: creator.correo,
        role: creator.role,
      });

      res.json({
        mode: 'user',
        token,
        company: {
          id: masterComp.id,
          nombre: masterComp.nombre,
          correo: masterComp.correo,
          vencimiento: masterComp.vencimiento,
          status: masterComp.status,
          plan: masterComp.plan || 'Master Ilimitado',
          modulos: masterComp.modulos,
        },
        user: sanitizeUserPublic(creator),
      });
      return;
    }

    const companies = loadCompanies();
    const today = formatDate10(new Date());

    // 2. If user is inside a selected company, match internal user by Gmail
    if (preferredCompanyId) {
      const comp = companies.find((c) => c.id === preferredCompanyId);
      if (comp && comp.status !== 'inactivo' && (!comp.vencimiento || comp.vencimiento >= today)) {
        const users = loadCompanyUsers(comp.id);
        const matched = users.find(
          (u) => u.status !== 'baja' && u.correo?.trim().toLowerCase() === googleEmail
        );
        if (matched) {
          const token = signToken({
            type: 'user',
            companyId: comp.id,
            userId: matched.id,
            username: matched.nombre,
            email: matched.correo,
            role: matched.role,
          });
          res.json({
            mode: 'user',
            token,
            company: {
              id: comp.id,
              nombre: comp.nombre,
              correo: comp.correo,
              vencimiento: comp.vencimiento,
              status: comp.status,
              plan: comp.plan || 'Corporativo',
              modulos: comp.modulos,
            },
            user: sanitizeUserPublic(matched),
          });
          return;
        }
      }
    }

    // 3. Search across all active companies for an employee assigned this Gmail
    for (const comp of companies) {
      if (comp.status === 'inactivo') continue;
      if (comp.vencimiento && comp.vencimiento < today) continue;
      const users = loadCompanyUsers(comp.id);
      const matchedUser = users.find(
        (u) => u.status !== 'baja' && u.correo?.trim().toLowerCase() === googleEmail
      );
      if (matchedUser) {
        const token = signToken({
          type: 'user',
          companyId: comp.id,
          userId: matchedUser.id,
          username: matchedUser.nombre,
          email: matchedUser.correo,
          role: matchedUser.role,
        });
        res.json({
          mode: 'user',
          token,
          company: {
            id: comp.id,
            nombre: comp.nombre,
            correo: comp.correo,
            vencimiento: comp.vencimiento,
            status: comp.status,
            plan: comp.plan || 'Corporativo',
            modulos: comp.modulos,
          },
          user: sanitizeUserPublic(matchedUser),
        });
        return;
      }
    }

    // 4. Match corporate email of a registered company
    const compMatch = companies.find((c) => c.correo.trim().toLowerCase() === googleEmail);
    if (compMatch) {
      if (compMatch.status === 'inactivo') {
        res.status(403).json({
          error: 'Tu empresa está suspendida o pendiente de aprobación.',
        });
        return;
      }
      if (compMatch.vencimiento && compMatch.vencimiento < today) {
        res.status(403).json({
          error: 'Prueba terminada o Licencia Expirada',
          expired: true,
          correo: compMatch.correo,
        });
        return;
      }
      const companyToken = signToken({
        type: 'company',
        companyId: compMatch.id,
        email: compMatch.correo,
      });
      const sysCfg = loadJson<SystemConfig>(getCompanyFile(compMatch.id, 'config/sistema.json'), {});
      const users = loadCompanyUsers(compMatch.id);
      res.json({
        mode: 'company',
        isNewCompany: false,
        companyToken,
        needsFirstAdmin: users.length === 0,
        company: {
          id: compMatch.id,
          nombre: compMatch.nombre,
          correo: compMatch.correo,
          vencimiento: compMatch.vencimiento,
          status: compMatch.status,
          plan: compMatch.plan || 'Corporativo',
          modulos: compMatch.modulos,
          sys: sysCfg,
        },
      });
      return;
    }

    // 5. Account does not exist yet: ask the user to fill company name, main user & password to activate 30-day trial
    const setupToken = signToken(
      {
        type: 'google_setup',
        companyId: 'pending',
        email: googleEmail,
        username: (profile.name || '').trim().slice(0, 80),
      },
      900
    );

    res.json({
      mode: 'needs_company_setup',
      setupToken,
      googleEmail,
      googleName: (profile.name || '').trim(),
    });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message || 'Error al validar cuenta de Google' });
  }
});

app.post('/api/auth/google-complete-setup', (req, res) => {
  const setupPayload = verifyToken(extractBearerToken(req));
  if (!setupPayload || setupPayload.type !== 'google_setup' || !setupPayload.email) {
    res.status(401).json({ error: 'Sesión de registro con Google expirada. Vuelve a iniciar sesión con Google.' });
    return;
  }

  const googleEmail = setupPayload.email.trim().toLowerCase();
  const { companyName, username, password, actividad: rawActividad, actividades, fiscal } = (req.body || {}) as {
    companyName?: string;
    username?: string;
    password?: string;
    actividad?: string;
    actividades?: string[];
    fiscal?: FiscalData;
  };

  const cleanCompany = (companyName || '').trim().slice(0, 120);
  const cleanUser = (username || '').trim().slice(0, 60);
  const cleanPass = (password || '').trim();

  if (cleanCompany.length < 2) {
    res.status(400).json({ error: 'Ingresa el nombre de tu empresa (mínimo 2 caracteres).' });
    return;
  }
  if (cleanUser.length < 2) {
    res.status(400).json({ error: 'Ingresa el nombre de usuario principal (mínimo 2 caracteres).' });
    return;
  }
  if (cleanPass.length < 6) {
    res.status(400).json({ error: 'La contraseña principal debe tener al menos 6 caracteres.' });
    return;
  }
  if (isCreatorEmail(googleEmail)) {
    res.status(409).json({ error: 'Esta cuenta pertenece al Creador General.' });
    return;
  }

  const companies = loadCompanies();
  if (companies.some((c) => c.correo.trim().toLowerCase() === googleEmail)) {
    res.status(409).json({ error: 'Ya existe una empresa registrada con este correo Google.' });
    return;
  }

  const cleanFiscal: FiscalData | undefined =
    fiscal &&
    (fiscal.rfc?.trim() ||
      fiscal.razonSocial?.trim() ||
      fiscal.regimenFiscal?.trim() ||
      fiscal.codigoPostal?.trim() ||
      fiscal.direccionFiscal?.trim() ||
      fiscal.usoCfdi?.trim())
      ? {
          rfc: (fiscal.rfc || '').trim().toUpperCase(),
          razonSocial: (fiscal.razonSocial || '').trim(),
          regimenFiscal: (fiscal.regimenFiscal || '').trim(),
          codigoPostal: (fiscal.codigoPostal || '').trim(),
          direccionFiscal: (fiscal.direccionFiscal || '').trim(),
          usoCfdi: (fiscal.usoCfdi || '').trim(),
        }
      : undefined;

  const newId = `emp_${Date.now()}`;
  const trialEnd = new Date();
  trialEnd.setDate(trialEnd.getDate() + 30);
  const trialEndStr = formatDate10(trialEnd);
  const { renta, modulos, planLabel } = buildRentaAndModules(rawActividad, actividades, trialEndStr);

  const newCompany: CompanyRecord = {
    id: newId,
    nombre: cleanCompany,
    rfc: cleanFiscal?.rfc || 'Pendiente',
    fiscal: cleanFiscal,
    correo: googleEmail,
    passwordHash: hashPassword(crypto.randomBytes(24).toString('hex')),
    almacenaje: 0,
    vencimiento: trialEndStr,
    status: 'activo',
    plan: planLabel,
    createdViaGoogle: true,
    renta,
    modulos,
  };

  companies.push(newCompany);
  saveCompanies(companies);
  getCompanyDir(newId);
  getCompanyUploadsDir(newId);

  const adminUser: UserRecord = {
    id: sanitizeIdentifier(cleanUser) || `usr_${Date.now()}`,
    nombre: cleanUser,
    nombreCompleto: setupPayload.username || cleanUser,
    correo: googleEmail,
    passwordHash: hashPassword(cleanPass),
    role: 'admin',
    status: 'activo',
    modulos: { ...modulos },
    notas: [],
    prefs: { tema: 'dark', layout: 'layout-left', chat_size: 13, formato_hora: '12' },
  };
  saveUser(newId, adminUser);

  const token = signToken({
    type: 'user',
    companyId: newId,
    userId: adminUser.id,
    username: adminUser.nombre,
    email: adminUser.correo,
    role: adminUser.role,
  });

  res.json({
    mode: 'user',
    isNewCompany: true,
    token,
    company: {
      id: newCompany.id,
      nombre: newCompany.nombre,
      correo: newCompany.correo,
      rfc: newCompany.rfc,
      fiscal: newCompany.fiscal,
      vencimiento: newCompany.vencimiento,
      status: newCompany.status,
      plan: newCompany.plan,
      createdViaGoogle: true,
      renta: newCompany.renta,
      modulos: newCompany.modulos,
      sys: {},
    },
    user: sanitizeUserPublic(adminUser),
  });
});

// ==========================================
// BOOTSTRAP FULL ERP STATE
// ==========================================
app.get('/api/bootstrap', requireUserAuth, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  const username = req.auth!.username!;
  const role = req.auth!.role!;

  const companies = loadCompanies();
  const comp = companies.find((c) => c.id === companyId);
  const users = loadCompanyUsers(companyId);
  const me =
    (req.auth!.userId ? users.find((u) => u.id === req.auth!.userId) : undefined) ||
    users.find((u) => u.nombre === username) ||
    findUserByIdentifier(companyId, username);

  // Sync internal employees as eligible POS clients automatically (like original on_join)
  const clientesPath = getCompanyFile(companyId, 'config/clientes.json');
  const clientes = loadJson<ClientItem[]>(clientesPath, []);
  let clientesChanged = false;
  for (const u of users) {
    if (u.status !== 'baja' && !clientes.some((c) => c.nombre === u.nombre)) {
      clientes.push({
        clave: `EMP-${u.nombre.slice(0, 3).toUpperCase()}-${Math.floor(100 + Math.random() * 900)}`,
        nombre: u.nombre,
        alias: 'Empleado Interno',
        correos: u.correo ? [u.correo] : [],
        telefonos: u.telefono ? [u.telefono] : [],
        domicilios: [],
        num_precio: 1,
        limite_credito: 5000,
        dias_credito: 30,
      });
      clientesChanged = true;
    }
  }
  if (clientesChanged) saveJson(clientesPath, clientes);

  const allChat = loadJson<ChatMessage[]>(getCompanyFile(companyId, 'chat_logs/memoria.json'), []);
  const visibleChat = allChat
    .filter((m) => canUserSeeChatMessage(m, username))
    .map((m) => filterChatMessageForUser(m, username));
  const chatSidebar: ChatMessage[] = [];
  const seenConvos = new Set<string>();
  const noLeidos: Record<string, number> = {};

  for (let i = visibleChat.length - 1; i >= 0; i--) {
    const m = visibleChat[i];
    const convo = m.destino === 'GENERAL' ? 'GENERAL' : m.emisor === username ? m.destino : m.emisor;
    if (!seenConvos.has(convo)) {
      chatSidebar.push(m);
      seenConvos.add(convo);
    }
    if (m.emisor !== username && !m.leido && (m.destino === 'GENERAL' || m.destino === username)) {
      noLeidos[convo] = (noLeidos[convo] || 0) + 1;
    }
  }
  chatSidebar.reverse();

  const canAdmin = role === 'admin' || role === 'creador';
  const allHelpdesk = loadHelpdesk();
  const helpdesk =
    companyId === 'master' ? allHelpdesk : allHelpdesk.filter((t) => t.empresaId === companyId);

  const gymEnabled = Boolean(comp?.modulos?.gimnasio || comp?.renta?.gimnasio?.activa || companyId === 'master');
  const isGymStaff =
    canAdmin ||
    Boolean(me?.modulos?.gimnasio_coach) ||
    (Boolean(me?.modulos?.gimnasio) && !me?.modulos?.gimnasio_cliente);

  const allGymMembers = gymEnabled ? loadJson<GymMembership[]>(getCompanyFile(companyId, 'gym/members.json'), []) : [];
  const allGymPromos = gymEnabled ? loadJson<GymPromotion[]>(getCompanyFile(companyId, 'gym/promos.json'), []) : [];
  const allGymRoutines = gymEnabled ? loadJson<GymRoutine[]>(getCompanyFile(companyId, 'gym/routines.json'), []) : [];
  const allGymVisits = gymEnabled ? loadJson<GymVisitRecord[]>(getCompanyFile(companyId, 'gym/visits.json'), []) : [];

  const gymMembers = isGymStaff
    ? allGymMembers
    : allGymMembers.filter(
        (m) =>
          (m.usuarioVinculado && m.usuarioVinculado.toLowerCase() === username.toLowerCase()) ||
          m.nombre.toLowerCase() === username.toLowerCase() ||
          (me?.correo && m.correo && m.correo.toLowerCase() === me.correo.toLowerCase())
      );

  const myMemberIds = new Set(gymMembers.map((m) => m.id));
  const myAssignedRoutineIds = new Set(gymMembers.flatMap((m) => m.rutinaIds || []));
  const gymRoutines = isGymStaff
    ? allGymRoutines
    : myAssignedRoutineIds.size > 0
    ? allGymRoutines.filter((r) => myAssignedRoutineIds.has(r.id))
    : allGymRoutines;
  const gymVisits = isGymStaff
    ? allGymVisits
    : allGymVisits.filter(
        (v) =>
          myMemberIds.has(v.memberId) ||
          (v.usuarioVinculado && v.usuarioVinculado.toLowerCase() === username.toLowerCase()) ||
          v.registradoPor.toLowerCase() === username.toLowerCase()
      );

  res.json({
    company: comp
      ? {
          id: comp.id,
          nombre: comp.nombre,
          correo: comp.correo,
          rfc: comp.rfc,
          fiscal: comp.fiscal,
          vencimiento: comp.vencimiento,
          status: comp.status,
          plan: comp.plan || 'Corporativo',
          almacenaje: comp.almacenaje,
          renta: comp.renta,
          modulos: comp.modulos,
        }
      : null,
    me: me ? sanitizeUserPublic(me) : null,
    sys: loadJson<SystemConfig>(getCompanyFile(companyId, 'config/sistema.json'), {}),
    usuarios: users.filter((u) => u.status !== 'baja').map((u) => ({
      nombre: u.nombre,
      correo: u.correo,
      role: u.role,
      modulos: u.modulos,
    })),
    onlineUsers: Array.from(onlineUsers.get(companyId) || []),
    breaks: activeBreaks.get(companyId) || {},
    alertas: loadJson<AlertItem[]>(getCompanyFile(companyId, 'config/alertas.json'), []).filter((a) =>
      canUserSeeAlert(a, username)
    ),
    botones: loadJson<CustomAlertButton[]>(getCompanyFile(companyId, 'config/botones.json'), []),
    chatSidebar,
    noLeidos,
    tareasCal: loadJson<CalendarEvent[]>(getCompanyFile(companyId, 'scheduled/prog.json'), []).filter((ev) =>
      canUserSeeCalendarEvent(ev, username)
    ),
    almacen: loadJson<StorageFolder[]>(getCompanyFile(companyId, 'config/almacen.json'), []),
    inventario: loadJson<ProductItem[]>(getCompanyFile(companyId, 'config/inventario.json'), []),
    ventas: loadJson<SaleRecord[]>(getCompanyFile(companyId, 'logs/ventas.json'), []),
    clientes,
    proveedores: loadJson<SupplierItem[]>(getCompanyFile(companyId, 'config/proveedores.json'), []),
    compras: loadJson<PurchaseRecord[]>(getCompanyFile(companyId, 'config/compras.json'), []),
    caja: loadJson<CashMovement[]>(getCompanyFile(companyId, 'logs/caja.json'), []),
    cotizaciones: loadJson<QuoteRecord[]>(getCompanyFile(companyId, 'logs/cotizaciones.json'), []),
    cuentasClientes: loadJson<AccountLedgerEntry[]>(
      getCompanyFile(companyId, 'logs/cuentas_clientes.json'),
      []
    ),
    cuentasEmp: loadJson<AccountLedgerEntry[]>(
      getCompanyFile(companyId, 'logs/cuentas_empleados.json'),
      []
    ),
    contabilidad: canAdmin
      ? loadJson<AccountingExpense[]>(getCompanyFile(companyId, 'logs/contabilidad.json'), [])
      : [],
    auditoria: canAdmin ? loadJson(getCompanyFile(companyId, 'logs/auditoria.json'), []) : [],
    mesasRestaurante: loadJson<RestaurantTable[]>(
      getCompanyFile(companyId, 'logs/restaurante_mesas.json'),
      []
    ),
    pedidosRestaurante: loadJson<RestaurantOrder[]>(
      getCompanyFile(companyId, 'logs/restaurante_pedidos.json'),
      []
    ),
    menuDia: loadJson<DayMenu>(getCompanyFile(companyId, 'config/menu_dia.json'), {
      costo: 0,
      sopa: '',
      fuerte: '',
      bebida: '',
      postre: '',
    }),
    helpdesk,
    gymMembers,
    gymPromos: allGymPromos,
    gymRoutines,
    gymVisits,
  });
});

// ==========================================
// ALERTS, CUSTOM BUTTONS, POST-ITS & PREFS
// ==========================================
app.post('/api/alerts', requireUserAuth, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  const username = req.auth!.username!;
  const role = req.auth!.role!;
  const { asunto, prioridad, destinatarios, sonido, adjunto, fecha_limite, clientTxId } =
    req.body as Partial<AlertItem>;
  if (!asunto?.trim()) {
    res.status(400).json({ error: 'Asunto requerido' });
    return;
  }

  const p = getCompanyFile(companyId, 'config/alertas.json');
  const alertas = loadJson<AlertItem[]>(p, []);
  if (clientTxId) {
    const existingAlert = alertas.find(
      (a) => a.clientTxId === clientTxId && canUserSeeAlert(a, username)
    );
    if (existingAlert) {
      res.json(existingAlert);
      return;
    }
  }

  const now = new Date();
  const resolvedDest =
    destinatarios && destinatarios.length > 0
      ? destinatarios
      : role === 'admin' || role === 'creador'
      ? ['GENERAL']
      : [username];

  const alert: AlertItem = {
    id: `${Date.now()}_${Math.floor(Math.random() * 1000)}`,
    clientTxId,
    emisor: username,
    destinatarios: resolvedDest,
    asunto: asunto.trim(),
    prioridad: prioridad || 'Media',
    sonido: sonido || 'alerta_corporativa',
    adjunto: adjunto || '',
    hora: formatTime12h(now),
    fecha_creacion: formatDate10(now),
    fecha_limite: fecha_limite?.trim() || undefined,
    aceptado_por: null,
    atendido: false,
  };

  alertas.push(alert);
  saveJson(p, alertas);
  broadcastAlertsFiltered(companyId, alertas);
  broadcastAlertSoundFiltered(companyId, alert);
  res.json(alert);
});

app.patch('/api/alerts/:id/accept', requireUserAuth, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  const username = req.auth!.username!;
  const p = getCompanyFile(companyId, 'config/alertas.json');
  const alertas = loadJson<AlertItem[]>(p, []);
  const now = new Date();
  const target = alertas.find((a) => a.id === req.params.id);
  if (!target) {
    res.status(404).json({ error: 'Tarea no encontrada' });
    return;
  }
  if (!canUserSeeAlert(target, username)) {
    res.status(403).json({ error: 'No tienes acceso a esta tarea privada' });
    return;
  }
  if (!target.aceptado_por) {
    target.aceptado_por = username;
    target.hora_aceptado = formatTime12h(now);
    target.fecha_aceptado = formatDate10(now);
    saveJson(p, alertas);
    broadcastAlertsFiltered(companyId, alertas);
  }
  res.json({ ok: true });
});

app.patch('/api/alerts/:id/finish', requireUserAuth, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  const username = req.auth!.username!;
  const p = getCompanyFile(companyId, 'config/alertas.json');
  const alertas = loadJson<AlertItem[]>(p, []);
  const now = new Date();
  const target = alertas.find((a) => a.id === req.params.id);
  if (!target) {
    res.status(404).json({ error: 'Tarea no encontrada' });
    return;
  }
  if (!canUserSeeAlert(target, username)) {
    res.status(403).json({ error: 'No tienes acceso a esta tarea privada' });
    return;
  }
  target.atendido = true;
  target.hora_fin = formatTime12h(now);
  target.fecha_fin = formatDate10(now);
  saveJson(p, alertas);
  broadcastAlertsFiltered(companyId, alertas);
  res.json({ ok: true });
});

app.patch('/api/alerts/:id', requireUserAuth, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  const username = req.auth!.username!;
  const role = req.auth!.role!;
  const { asunto } = req.body as { asunto?: string };
  const p = getCompanyFile(companyId, 'config/alertas.json');
  const alertas = loadJson<AlertItem[]>(p, []);
  const target = alertas.find((a) => a.id === req.params.id);
  if (!target) {
    res.status(404).json({ error: 'Tarea no encontrada' });
    return;
  }
  if (!canUserSeeAlert(target, username)) {
    res.status(403).json({ error: 'No tienes acceso a esta tarea privada' });
    return;
  }
  const canEdit =
    sameUser(target.emisor, username) ||
    (isAlertGeneral(target) && (role === 'admin' || role === 'creador'));
  if (!canEdit) {
    res.status(403).json({ error: 'Solo quien asignó la tarea puede editarla' });
    return;
  }
  if (asunto?.trim()) {
    target.asunto = asunto.trim();
    saveJson(p, alertas);
    broadcastAlertsFiltered(companyId, alertas);
  }
  res.json({ ok: true });
});

app.delete('/api/alerts/:id', requireUserAuth, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  const username = req.auth!.username!;
  const role = req.auth!.role!;
  const p = getCompanyFile(companyId, 'config/alertas.json');
  const alertas = loadJson<AlertItem[]>(p, []);
  const target = alertas.find((a) => a.id === req.params.id);
  if (!target) {
    res.status(404).json({ error: 'Tarea no encontrada' });
    return;
  }
  if (!canUserSeeAlert(target, username)) {
    res.status(403).json({ error: 'No tienes acceso a esta tarea privada' });
    return;
  }
  const canDelete =
    sameUser(target.emisor, username) ||
    (isAlertGeneral(target) && (role === 'admin' || role === 'creador'));
  if (!canDelete) {
    res.status(403).json({ error: 'Solo quien asignó la tarea puede eliminarla' });
    return;
  }
  const filtered = alertas.filter((a) => a.id !== req.params.id);
  saveJson(p, filtered);
  broadcastAlertsFiltered(companyId, filtered);
  res.json({ ok: true });
});

app.post('/api/alert-buttons', requireAdmin, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  const { id, nombre, prioridad, color, sonido } = req.body as Partial<CustomAlertButton>;
  if (!nombre?.trim()) {
    res.status(400).json({ error: 'Nombre requerido' });
    return;
  }
  const p = getCompanyFile(companyId, 'config/botones.json');
  const btns = loadJson<CustomAlertButton[]>(p, []);
  const existing = id ? btns.find((b) => b.id === id) : undefined;
  if (existing) {
    existing.nombre = nombre.trim();
    existing.prioridad = prioridad || 'Media';
    existing.color = color || '#2563eb';
    existing.sonido = sonido || '';
  } else {
    btns.push({
      id: id || `${Date.now()}`,
      nombre: nombre.trim(),
      prioridad: prioridad || 'Media',
      color: color || '#2563eb',
      sonido: sonido || '',
    });
  }
  saveJson(p, btns);
  broadcastToCompany(companyId, 'actualizar_botones', btns);
  res.json(btns);
});

app.delete('/api/alert-buttons/:id', requireAdmin, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  const p = getCompanyFile(companyId, 'config/botones.json');
  const btns = loadJson<CustomAlertButton[]>(p, []).filter((b) => b.id !== req.params.id);
  saveJson(p, btns);
  broadcastToCompany(companyId, 'actualizar_botones', btns);
  res.json(btns);
});

app.post('/api/notes', requireUserAuth, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  const username = req.auth!.username!;
  const { asunto, info, clientTxId } = req.body as {
    asunto?: string;
    info?: string;
    clientTxId?: string;
  };
  if (!asunto?.trim() || !info?.trim()) {
    res.status(400).json({ error: 'Asunto e información requeridos' });
    return;
  }
  const user = findUserByIdentifier(companyId, username);
  if (!user) {
    res.status(404).json({ error: 'Usuario no encontrado' });
    return;
  }
  user.notas = user.notas || [];
  if (clientTxId && user.notas.some((n) => n.clientTxId === clientTxId)) {
    res.json(user.notas);
    return;
  }
  user.notas.push({
    id: `${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
    clientTxId: clientTxId?.trim() || undefined,
    asunto: asunto.trim(),
    info: info.trim(),
    fecha: formatDateTime12h(new Date()),
  });
  saveUser(companyId, user);
  broadcastToUser(companyId, username, 'actualizar_notas', user.notas);
  res.json(user.notas);
});

app.delete('/api/notes/:id', requireUserAuth, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  const username = req.auth!.username!;
  const user = findUserByIdentifier(companyId, username);
  if (!user) {
    res.status(404).json({ error: 'Usuario no encontrado' });
    return;
  }
  user.notas = (user.notas || []).filter((n) => n.id !== req.params.id);
  saveUser(companyId, user);
  broadcastToUser(companyId, username, 'actualizar_notas', user.notas);
  res.json(user.notas);
});

app.post('/api/preferences', requireUserAuth, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  const username = req.auth!.username!;
  const user = findUserByIdentifier(companyId, username);
  if (!user) {
    res.status(404).json({ error: 'Usuario no encontrado' });
    return;
  }
  user.prefs = { ...(user.prefs || {}), ...(req.body as UserRecord['prefs']) };
  saveUser(companyId, user);
  broadcastToUser(companyId, username, 'prefs_actualizadas', user.prefs);
  res.json(user.prefs);
});

app.post('/api/breaks/start', requireUserAuth, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  const username = req.auth!.username!;
  const motivo = (req.body as { motivo?: string }).motivo || 'Salida Corta';
  const companyBreaks = activeBreaks.get(companyId) || {};
  companyBreaks[username] = { motivo, hora_salida: formatTime12h(new Date()) };
  activeBreaks.set(companyId, companyBreaks);

  const p = getCompanyFile(companyId, 'logs/breaks.json');
  const hist = loadJson<Array<Record<string, string>>>(p, []);
  hist.push({
    usuario: username,
    motivo,
    accion: 'Salida',
    fecha_hora: formatDateTime12h(new Date()),
  });
  saveJson(p, hist);
  const audit = appendAudit(companyId, username, 'Estado Break', `Salió a break: ${motivo}`);
  broadcastToCompany(companyId, 'actualizar_breaks_global', companyBreaks);
  broadcastToCompany(companyId, 'actualizar_auditoria', audit);
  res.json(companyBreaks);
});

app.post('/api/breaks/end', requireUserAuth, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  const username = req.auth!.username!;
  const companyBreaks = activeBreaks.get(companyId) || {};
  delete companyBreaks[username];
  activeBreaks.set(companyId, companyBreaks);

  const p = getCompanyFile(companyId, 'logs/breaks.json');
  const hist = loadJson<Array<Record<string, string>>>(p, []);
  hist.push({
    usuario: username,
    accion: 'Regreso',
    fecha_hora: formatDateTime12h(new Date()),
  });
  saveJson(p, hist);
  const audit = appendAudit(companyId, username, 'Estado Activo', 'Regresó de su break.');
  broadcastToCompany(companyId, 'actualizar_breaks_global', companyBreaks);
  broadcastToCompany(companyId, 'actualizar_auditoria', audit);
  res.json(companyBreaks);
});

// ==========================================
// AI CHAT PLANNER HELPERS & BACKUP ENDPOINTS
// ==========================================
const BACKUP_SECTION_FILES = new Set<string>([
  'chat_logs/memoria.json',
  'config/alertas.json',
  'config/almacen.json',
  'config/botones.json',
  'config/clientes.json',
  'config/compras.json',
  'config/inventario.json',
  'config/menu_dia.json',
  'config/proveedores.json',
  'config/sistema.json',
  'gym/members.json',
  'gym/promos.json',
  'gym/routines.json',
  'gym/visits.json',
  'logs/auditoria.json',
  'logs/breaks.json',
  'logs/caja.json',
  'logs/contabilidad.json',
  'logs/cotizaciones.json',
  'logs/cuentas_clientes.json',
  'logs/cuentas_empleados.json',
  'logs/restaurante_historial.json',
  'logs/restaurante_mesas.json',
  'logs/restaurante_pedidos.json',
  'logs/ventas.json',
  'scheduled/prog.json',
]);

function isUserCoachOnly(u?: UserRecord | null): boolean {
  if (!u || u.role === 'admin' || u.role === 'creador') return false;
  const m = u.modulos;
  if (!m?.gimnasio_coach) return false;
  return !m.punto_venta && !m.restaurante && !m.contabilidad && !m.ventas && !m.inventario_compras;
}

function isUserGymStaffRecord(u?: UserRecord | null): boolean {
  if (!u) return false;
  if (u.role === 'admin' || u.role === 'creador') return true;
  if (u.modulos?.gimnasio_coach) return true;
  if (u.modulos?.gimnasio && !u.modulos?.gimnasio_cliente) return true;
  return false;
}

function isChatGymOnlyMode(
  company: CompanyRecord | undefined,
  sender: UserRecord | undefined | null,
  target: UserRecord | undefined | null
): boolean {
  if (sender?.modulos?.gimnasio_cliente || target?.modulos?.gimnasio_cliente) return true;
  if (isUserCoachOnly(sender)) return true;
  if (
    company &&
    company.id !== 'master' &&
    (company.modulos?.gimnasio || company.renta?.gimnasio?.activa) &&
    !company.modulos?.punto_venta &&
    !company.modulos?.restaurante
  ) {
    return true;
  }
  return false;
}

const aiNoticeSentAt = new Map<string, number>();

async function applyAiChatPlanForMessage(
  companyId: string,
  messageId: string
): Promise<{
  actions: ChatAiActionSummary[];
  gymOnlyMode: boolean;
  message: ChatMessage;
}> {
  const ai = getServerGemini();
  if (!ai) {
    const err = new Error('El planificador IA no está disponible en este servidor.') as Error & {
      code?: string;
    };
    err.code = 'NO_GEMINI_KEY';
    throw err;
  }

  const chatPath = getCompanyFile(companyId, 'chat_logs/memoria.json');
  const initialHistory = loadJson<ChatMessage[]>(chatPath, []);
  const sourceMsg = initialHistory.find((m) => m.id === messageId);
  if (!sourceMsg || sourceMsg.tipo !== 'text' || !sourceMsg.mensaje.trim()) {
    const err = new Error('Mensaje de texto no encontrado.') as Error & { code?: string };
    err.code = 'NOT_FOUND';
    throw err;
  }

  const companies = loadCompanies();
  const company = companies.find((c) => c.id === companyId);
  const users = loadCompanyUsers(companyId).filter((u) => u.status !== 'baja');
  const sender = users.find((u) => sameUser(u.nombre, sourceMsg.emisor)) || null;
  const dmTarget =
    sourceMsg.destino === 'GENERAL'
      ? null
      : users.find((u) => sameUser(u.nombre, sourceMsg.destino)) || null;

  const gymOnlyMode = isChatGymOnlyMode(company, sender, dmTarget);
  const gymEnabled = isCompanyGymEnabled(companyId);

  const recentMessages = initialHistory
    .filter((m) => {
      if (m.id === sourceMsg.id || m.tipo !== 'text') return false;
      if (sourceMsg.destino === 'GENERAL') return m.destino === 'GENERAL';
      return (
        (sameUser(m.emisor, sourceMsg.emisor) && sameUser(m.destino, sourceMsg.destino)) ||
        (sameUser(m.emisor, sourceMsg.destino) && sameUser(m.destino, sourceMsg.emisor))
      );
    })
    .slice(-6)
    .map((m) => ({
      emisor: m.emisor,
      destino: m.destino,
      mensaje: m.mensaje,
      hora: m.hora,
    }));

  const routinesPath = getCompanyFile(companyId, 'gym/routines.json');
  const existingRoutines = gymEnabled ? loadJson<GymRoutine[]>(routinesPath, []) : [];

  const now = new Date();
  const weekdays = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const nowLocal = `${formatDate10(now)} ${hh}:${mm}`;

  const planned = await analyzeChatMessageForPlan({
    ai,
    sender: sourceMsg.emisor,
    channel: sourceMsg.destino,
    message: sourceMsg.mensaje,
    nowLocal,
    weekdayName: weekdays[now.getDay()],
    users: users.map((u) => ({
      nombre: u.nombre,
      role: u.role,
      isGymClient: Boolean(u.modulos?.gimnasio_cliente),
      isGymCoach: Boolean(u.modulos?.gimnasio_coach),
    })),
    recentMessages,
    existingRoutines: existingRoutines.map((r) => ({
      id: r.id,
      titulo: r.titulo,
      categoria: r.categoria,
    })),
    gymOnlyMode,
  });

  if (planned.length === 0) {
    return { actions: [], gymOnlyMode, message: sourceMsg };
  }

  const summaries: ChatAiActionSummary[] = [];
  const alertsPath = getCompanyFile(companyId, 'config/alertas.json');
  const calPath = getCompanyFile(companyId, 'scheduled/prog.json');
  const membersPath = getCompanyFile(companyId, 'gym/members.json');
  const senderIsGymStaff = isUserGymStaffRecord(sender);

  let alertsDirty = false;
  let calDirty = false;
  let gymDirty = false;
  const alerts = loadJson<AlertItem[]>(alertsPath, []);
  const events = loadJson<CalendarEvent[]>(calPath, []);
  const newAlertsToRing: AlertItem[] = [];
  const notificationsToSend: Array<{ users: string[]; summary: string; kind: 'alert' | 'calendar' | 'info' }> = [];

  for (const act of planned) {
    if (gymOnlyMode && act.kind !== 'gym_routine' && act.kind !== 'gym_schedule') {
      continue;
    }

    const validTargets: string[] = [];
    for (const t of act.targetUsers) {
      if (t === 'GENERAL') {
        if (sourceMsg.destino === 'GENERAL' && !gymOnlyMode && act.kind !== 'postit') {
          validTargets.push('GENERAL');
        }
        continue;
      }
      const match = users.find((u) => sameUser(u.nombre, t));
      if (match) validTargets.push(match.nombre);
    }

    const uniqueTargets = Array.from(new Set(validTargets));
    if (uniqueTargets.length === 0) continue;
    const isPrivate = !uniqueTargets.includes('GENERAL');
    const actionId = `ai_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;

    if (act.kind === 'task') {
      const alert: AlertItem = {
        id: `${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
        emisor: sourceMsg.emisor,
        destinatarios: uniqueTargets,
        asunto: act.title,
        prioridad: act.priority,
        sonido: 'alerta_corporativa',
        hora: formatTime12h(now),
        fecha_creacion: formatDate10(now),
        fecha_limite: act.dueDateTime || undefined,
        origen_ia: true,
        aceptado_por: null,
        atendido: false,
      };
      alerts.push(alert);
      newAlertsToRing.push(alert);
      alertsDirty = true;

      if (act.dueDateTime) {
        events.push({
          id: `${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
          fecha_hora: act.dueDateTime,
          descripcion: act.title,
          usuarios_asignados: uniqueTargets,
          completada: false,
          creado_por: sourceMsg.emisor,
          sonido: 'calendario_campana',
          notificado: false,
          origen_ia: true,
        });
        calDirty = true;
      }

      summaries.push({
        id: actionId,
        kind: 'task',
        title: act.title,
        targetUsers: uniqueTargets,
        createdBy: sourceMsg.emisor,
        when: act.dueDateTime || undefined,
        privateOnly: isPrivate,
      });
      notificationsToSend.push({
        users: isPrivate ? Array.from(new Set([sourceMsg.emisor, ...uniqueTargets])) : ['GENERAL'],
        summary: `Tarea "${act.title}" asignada a ${uniqueTargets.join(', ')}${act.dueDateTime ? ` (${act.dueDateTime})` : ''}.`,
        kind: 'alert',
      });
    } else if (act.kind === 'postit') {
      const recipients = uniqueTargets.filter((t) => t !== 'GENERAL');
      if (recipients.length === 0) continue;
      for (const targetName of recipients) {
        const freshUser = findUserByIdentifier(companyId, targetName);
        if (!freshUser) continue;
        freshUser.notas = freshUser.notas || [];
        freshUser.notas.push({
          id: `${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
          asunto: act.title,
          info: act.dueDateTime ? `${act.details}\n(${act.dueDateTime})` : act.details,
          fecha: formatDateTime12h(now),
          creado_por: sourceMsg.emisor,
          origen_ia: true,
        });
        saveUser(companyId, freshUser);
        broadcastToUser(companyId, freshUser.nombre, 'actualizar_notas', freshUser.notas);
      }
      summaries.push({
        id: actionId,
        kind: 'postit',
        title: act.title,
        targetUsers: recipients,
        createdBy: sourceMsg.emisor,
        when: act.dueDateTime || undefined,
        privateOnly: true,
      });
      notificationsToSend.push({
        users: Array.from(new Set([sourceMsg.emisor, ...recipients])),
        summary: `Post-it "${act.title}" guardado para ${recipients.join(', ')}.`,
        kind: 'info',
      });
    } else if (act.kind === 'calendar') {
      if (!act.dueDateTime) continue;
      events.push({
        id: `${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
        fecha_hora: act.dueDateTime,
        descripcion: act.title,
        usuarios_asignados: uniqueTargets,
        completada: false,
        creado_por: sourceMsg.emisor,
        sonido: 'calendario_campana',
        notificado: false,
        origen_ia: true,
      });
      calDirty = true;
      summaries.push({
        id: actionId,
        kind: 'calendar',
        title: act.title,
        targetUsers: uniqueTargets,
        createdBy: sourceMsg.emisor,
        when: act.dueDateTime,
        privateOnly: isPrivate,
      });
      notificationsToSend.push({
        users: isPrivate ? Array.from(new Set([sourceMsg.emisor, ...uniqueTargets])) : ['GENERAL'],
        summary: `Evento "${act.title}" agendado para ${act.dueDateTime}.`,
        kind: 'calendar',
      });
    } else if (act.kind === 'gym_routine' && gymEnabled && senderIsGymStaff) {
      const recipients = uniqueTargets.filter((t) => t !== 'GENERAL');
      if (recipients.length === 0) continue;
      const routines = loadJson<GymRoutine[]>(routinesPath, []);
      const desiredName = act.routineName || act.title;
      let routine = routines.find(
        (r) => r.titulo.trim().toLowerCase() === desiredName.trim().toLowerCase()
      );
      if (!routine) {
        routine = {
          id: `grut_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
          titulo: desiredName,
          categoria: act.routineCategory || 'Fuerza',
          nivel: act.routineLevel || 'Intermedio',
          descripcion: act.details || desiredName,
          ejercicios: act.exercises || [],
          imagenes: [],
          creadoPor: sourceMsg.emisor,
          fechaCreacion: formatDate10(now),
        };
        routines.push(routine);
        saveJson(routinesPath, routines);
        gymDirty = true;
      }

      const members = loadJson<GymMembership[]>(membersPath, []);
      let membersChanged = false;
      for (const targetName of recipients) {
        const member = members.find(
          (m) =>
            sameUser(m.usuarioVinculado, targetName) || sameUser(m.nombre, targetName)
        );
        if (member) {
          member.rutinaIds = Array.isArray(member.rutinaIds) ? member.rutinaIds : [];
          if (!member.rutinaIds.includes(routine.id)) {
            member.rutinaIds.push(routine.id);
            membersChanged = true;
          }
        }
      }
      if (membersChanged) {
        saveJson(membersPath, members);
        gymDirty = true;
      }

      if (act.dueDateTime) {
        events.push({
          id: `${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
          fecha_hora: act.dueDateTime,
          descripcion: `Rutina: ${routine.titulo}`,
          usuarios_asignados: recipients,
          completada: false,
          creado_por: sourceMsg.emisor,
          sonido: 'calendario_campana',
          notificado: false,
          origen_ia: true,
          rutina_id: routine.id,
        });
        calDirty = true;
      }

      const alert: AlertItem = {
        id: `${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
        emisor: sourceMsg.emisor,
        destinatarios: recipients,
        asunto: `RUTINA: ${routine.titulo}`,
        prioridad: 'Media',
        sonido: 'alerta_corporativa',
        hora: formatTime12h(now),
        fecha_creacion: formatDate10(now),
        fecha_limite: act.dueDateTime || undefined,
        origen_ia: true,
        aceptado_por: null,
        atendido: false,
      };
      alerts.push(alert);
      newAlertsToRing.push(alert);
      alertsDirty = true;

      summaries.push({
        id: actionId,
        kind: 'gym_routine',
        title: routine.titulo,
        targetUsers: recipients,
        createdBy: sourceMsg.emisor,
        when: act.dueDateTime || undefined,
        privateOnly: true,
      });
      notificationsToSend.push({
        users: Array.from(new Set([sourceMsg.emisor, ...recipients])),
        summary: `Rutina "${routine.titulo}" asignada a ${recipients.join(', ')}.`,
        kind: 'info',
      });
    } else if (act.kind === 'gym_schedule' && gymEnabled && act.dueDateTime) {
      const recipients = uniqueTargets.filter((t) => t !== 'GENERAL');
      if (recipients.length === 0) continue;
      if (!senderIsGymStaff && !recipients.every((r) => sameUser(r, sourceMsg.emisor))) {
        continue;
      }
      const routines = loadJson<GymRoutine[]>(routinesPath, []);
      const desiredName = act.routineName || act.title;
      const routine = routines.find(
        (r) => r.titulo.trim().toLowerCase() === desiredName.trim().toLowerCase()
      );
      events.push({
        id: `${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
        fecha_hora: act.dueDateTime,
        descripcion: `Rutina: ${routine?.titulo || desiredName}`,
        usuarios_asignados: recipients,
        completada: false,
        creado_por: sourceMsg.emisor,
        sonido: 'calendario_campana',
        notificado: false,
        origen_ia: true,
        rutina_id: routine?.id,
      });
      calDirty = true;
      summaries.push({
        id: actionId,
        kind: 'gym_schedule',
        title: routine?.titulo || desiredName,
        targetUsers: recipients,
        createdBy: sourceMsg.emisor,
        when: act.dueDateTime,
        privateOnly: true,
      });
      notificationsToSend.push({
        users: Array.from(new Set([sourceMsg.emisor, ...recipients])),
        summary: `Horario de rutina "${routine?.titulo || desiredName}" agendado para ${act.dueDateTime}.`,
        kind: 'calendar',
      });
    }
  }

  if (alertsDirty) {
    saveJson(alertsPath, alerts);
    broadcastAlertsFiltered(companyId, alerts);
    for (const al of newAlertsToRing) {
      broadcastAlertSoundFiltered(companyId, al);
    }
  }
  if (calDirty) {
    saveJson(calPath, events);
    broadcastCalendarFiltered(companyId, events);
  }
  if (gymDirty) {
    broadcastGymState(companyId);
  }

  let updatedMsg = sourceMsg;
  if (summaries.length > 0) {
    const freshHistory = loadJson<ChatMessage[]>(chatPath, []);
    const targetMsg = freshHistory.find((m) => m.id === messageId);
    if (targetMsg) {
      targetMsg.aiActions = [...(targetMsg.aiActions || []), ...summaries];
      saveJson(chatPath, freshHistory);
      updatedMsg = targetMsg;
      broadcastChatEventFiltered(companyId, 'chat_mensaje_actualizado', targetMsg);
    }
    for (const note of notificationsToSend) {
      if (note.users.includes('GENERAL')) {
        broadcastToCompany(companyId, 'chat_ia_creado', {
          summary: note.summary,
          kind: note.kind,
        });
      } else {
        for (const u of note.users) {
          broadcastToUser(companyId, u, 'chat_ia_creado', {
            summary: note.summary,
            kind: note.kind,
          });
        }
      }
    }
  }

  return { actions: summaries, gymOnlyMode, message: updatedMsg };
}

app.get('/api/backup/export', requireAdmin, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  const companies = loadCompanies();
  const comp = companies.find((c) => c.id === companyId) || null;
  const users = loadCompanyUsers(companyId);
  const files: Record<string, unknown> = {};
  let totalRecords = users.length;
  let fileCount = 0;

  for (const relPath of BACKUP_SECTION_FILES) {
    try {
      const fullPath = getCompanyFile(companyId, relPath);
      if (!fs.existsSync(fullPath)) continue;
      const data = loadJson<unknown>(fullPath, null);
      if (data === null) continue;
      files[relPath] = data;
      fileCount += 1;
      if (Array.isArray(data)) {
        totalRecords += data.length;
      } else if (typeof data === 'object') {
        totalRecords += 1;
      }
    } catch {
      // Skip unreadable file
    }
  }

  res.json({
    ok: true,
    format: 'cistek-backup-v1',
    exportedAt: new Date().toISOString(),
    host: os.hostname(),
    appVersion: getAppPackageVersion(),
    companyId,
    company: comp,
    users,
    files,
    stats: { fileCount, totalRecords },
  });
});

app.post('/api/backup/restore', requireAdmin, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  const username = req.auth!.username!;
  const role = req.auth!.role!;
  const body = req.body as {
    format?: string;
    company?: Record<string, unknown> | null;
    users?: unknown[];
    files?: Record<string, unknown>;
  };

  if (!body || body.format !== 'cistek-backup-v1') {
    res.status(400).json({ error: 'Formato de respaldo no válido.' });
    return;
  }

  const incomingFiles =
    body.files && typeof body.files === 'object' && !Array.isArray(body.files)
      ? body.files
      : {};

  for (const relPath of Object.keys(incomingFiles)) {
    if (!BACKUP_SECTION_FILES.has(relPath)) {
      res.status(400).json({ error: `Archivo de respaldo no permitido: ${relPath}` });
      return;
    }
  }

  // Save a safety copy of current state before overwriting
  const preRestoreName = `.pre_restore_${Date.now()}.json`;
  const preRestorePath = getCompanyFile(companyId, `logs/${preRestoreName}`);
  try {
    const prevFiles: Record<string, unknown> = {};
    for (const relPath of BACKUP_SECTION_FILES) {
      const fp = getCompanyFile(companyId, relPath);
      if (fs.existsSync(fp)) prevFiles[relPath] = loadJson<unknown>(fp, null);
    }
    saveJson(preRestorePath, {
      format: 'cistek-backup-v1',
      exportedAt: new Date().toISOString(),
      companyId,
      company: loadCompanies().find((c) => c.id === companyId) || null,
      users: loadCompanyUsers(companyId),
      files: prevFiles,
    });
  } catch {
    // Continue even if safety snapshot fails
  }

  if (body.company && typeof body.company === 'object' && !Array.isArray(body.company)) {
    const companies = loadCompanies();
    const idx = companies.findIndex((c) => c.id === companyId);
    if (idx >= 0) {
      const current = companies[idx];
      const src = body.company as Partial<CompanyRecord>;
      companies[idx] = {
        ...current,
        nombre: typeof src.nombre === 'string' && src.nombre.trim() ? src.nombre.trim() : current.nombre,
        rfc: typeof src.rfc === 'string' ? src.rfc : current.rfc,
        fiscal: src.fiscal && typeof src.fiscal === 'object' ? src.fiscal : current.fiscal,
        correo: typeof src.correo === 'string' && src.correo.trim() ? src.correo.trim() : current.correo,
        // Never allow non-master restores to alter billing/license status or modules
        vencimiento: companyId === 'master' && role === 'creador' && typeof src.vencimiento === 'string' ? src.vencimiento : current.vencimiento,
        status: companyId === 'master' && role === 'creador' && (src.status === 'activo' || src.status === 'inactivo') ? src.status : current.status,
      };
      saveCompanies(companies);
    }
  }

  let restoredUsers = 0;
  if (Array.isArray(body.users)) {
    const canRestoreCreator = companyId === 'master' && role === 'creador';
    for (const rawUser of body.users) {
      if (!rawUser || typeof rawUser !== 'object' || Array.isArray(rawUser)) continue;
      const u = rawUser as Partial<UserRecord>;
      if (typeof u.nombre !== 'string' || !u.nombre.trim()) continue;
      if (typeof u.passwordHash !== 'string' || !u.passwordHash.trim()) continue;
      const safeRole: UserRole =
        u.role === 'creador'
          ? canRestoreCreator
            ? 'creador'
            : 'admin'
          : u.role === 'admin' || u.role === 'usuario/ventas' || u.role === 'user'
          ? u.role
          : 'user';
      const normalizedUser: UserRecord = {
        id: typeof u.id === 'string' && u.id.trim() ? u.id : `usr_${Date.now()}_${restoredUsers}`,
        nombre: u.nombre.trim(),
        nombreCompleto: typeof u.nombreCompleto === 'string' ? u.nombreCompleto : undefined,
        correo: typeof u.correo === 'string' ? u.correo.trim() : '',
        passwordHash: u.passwordHash,
        role: safeRole,
        telefono: typeof u.telefono === 'string' ? u.telefono : undefined,
        direccion: typeof u.direccion === 'string' ? u.direccion : undefined,
        status: u.status === 'baja' ? 'baja' : 'activo',
        modulos: u.modulos && typeof u.modulos === 'object' ? u.modulos : {
          archivos: false,
          punto_venta: false,
          restaurante: false,
          contabilidad: false,
          configuracion: false,
        },
        notas: Array.isArray(u.notas) ? u.notas : [],
        prefs: u.prefs && typeof u.prefs === 'object' ? u.prefs : {},
      };
      saveUser(companyId, normalizedUser);
      restoredUsers += 1;
    }
  }

  let restoredFiles = 0;
  for (const [relPath, data] of Object.entries(incomingFiles)) {
    if (data === null || data === undefined) continue;
    saveJson(getCompanyFile(companyId, relPath), data);
    restoredFiles += 1;
  }

  appendAudit(
    companyId,
    username,
    'Restauración de Respaldo',
    `Restauró ${restoredFiles} archivo(s) y ${restoredUsers} usuario(s). Copia previa: ${preRestoreName}`
  );
  broadcastToCompany(companyId, 'backup_restaurado', {
    restoredBy: username,
    restoredAt: new Date().toISOString(),
  });

  res.json({
    ok: true,
    restoredFiles,
    restoredUsers,
    preRestoreBackup: preRestoreName,
  });
});

// ==========================================
// CHAT
// ==========================================
app.get('/api/chat/history', requireUserAuth, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  const username = req.auth!.username!;
  const conv = String(req.query.conversacion || 'GENERAL');
  const offset = Math.max(0, Number(req.query.offset || 0));
  const limit = 20;

  const history = loadJson<ChatMessage[]>(getCompanyFile(companyId, 'chat_logs/memoria.json'), []);
  const msgs = history
    .filter((m) => {
      if ((m.oculto_para || []).some((u) => sameUser(u, username))) return false;
      if (conv === 'GENERAL') return m.destino === 'GENERAL';
      return (
        (sameUser(m.emisor, username) && sameUser(m.destino, conv)) ||
        (sameUser(m.emisor, conv) && sameUser(m.destino, username))
      );
    })
    .map((m) => filterChatMessageForUser(m, username));
  const total = msgs.length;
  const sliceStart = Math.max(0, total - offset - limit);
  const sliceEnd = Math.max(0, total - offset);
  res.json({ conversacion: conv, mensajes: msgs.slice(sliceStart, sliceEnd), offset, total });
});

app.post('/api/chat/send', requireUserAuth, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  const username = req.auth!.username!;
  const { destino, mensaje, tipo, audioUrl, clientTxId, enableAi } = req.body as {
    destino?: string;
    mensaje?: string;
    tipo?: 'text' | 'audio';
    audioUrl?: string;
    clientTxId?: string;
    enableAi?: boolean;
  };
  if (!destino || (!mensaje?.trim() && !audioUrl)) {
    res.status(400).json({ error: 'Mensaje vacío' });
    return;
  }

  const p = getCompanyFile(companyId, 'chat_logs/memoria.json');
  const history = loadJson<ChatMessage[]>(p, []);
  if (clientTxId) {
    const existing = history.find(
      (m) => m.clientTxId === clientTxId && sameUser(m.emisor, username)
    );
    if (existing) {
      res.json(filterChatMessageForUser(existing, username));
      return;
    }
  }

  const now = new Date();
  const msg: ChatMessage = {
    id: `${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    clientTxId: clientTxId?.trim() || undefined,
    ts: Math.floor(Date.now() / 1000),
    emisor: username,
    destino,
    mensaje: tipo === 'audio' ? 'Nota de voz' : (mensaje || '').trim(),
    tipo: tipo === 'audio' ? 'audio' : 'text',
    audioUrl: tipo === 'audio' ? audioUrl : undefined,
    hora: formatTime12h(now),
    fecha: formatDate10(now),
    leido: false,
    oculto_para: [],
  };

  history.push(msg);
  saveJson(p, history);
  broadcastChatEventFiltered(companyId, 'recibir_mensaje_chat', msg);
  res.json(msg);

  const trimmed = msg.mensaje.trim();
  if (
    msg.tipo === 'text' &&
    enableAi !== false &&
    trimmed.length >= 8 &&
    trimmed.split(/\s+/).length >= 2
  ) {
    void applyAiChatPlanForMessage(companyId, msg.id).catch((err: unknown) => {
      const code = (err as { code?: string })?.code;
      const noticeKey = `${companyId}:${username}:${code === 'NO_GEMINI_KEY' ? 'nokey' : 'err'}`;
      const last = aiNoticeSentAt.get(noticeKey) || 0;
      const cooldownMs = code === 'NO_GEMINI_KEY' ? 30 * 60_000 : 60_000;
      if (Date.now() - last > cooldownMs) {
        aiNoticeSentAt.set(noticeKey, Date.now());
        broadcastToUser(companyId, username, 'chat_ia_aviso', {
          message:
            code === 'NO_GEMINI_KEY'
              ? 'El planificador automático de chat con IA no está disponible en este servidor.'
              : 'No se pudo analizar el mensaje con IA en este momento.',
        });
      }
    });
  }
});

app.post('/api/chat/analyze-message', requireUserAuth, async (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  const username = req.auth!.username!;
  const { messageId } = req.body as { messageId?: string };
  if (!messageId?.trim()) {
    res.status(400).json({ error: 'messageId requerido' });
    return;
  }

  const history = loadJson<ChatMessage[]>(getCompanyFile(companyId, 'chat_logs/memoria.json'), []);
  const target = history.find((m) => m.id === messageId.trim());
  if (!target) {
    res.status(404).json({ error: 'Mensaje no encontrado' });
    return;
  }
  if (!canUserSeeChatMessage(target, username)) {
    res.status(403).json({ error: 'No tienes acceso a este mensaje' });
    return;
  }

  try {
    const result = await applyAiChatPlanForMessage(companyId, target.id);
    res.json({
      ok: true,
      actions: result.actions,
      gymOnlyMode: result.gymOnlyMode,
      message: filterChatMessageForUser(result.message, username),
    });
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code;
    if (code === 'NO_GEMINI_KEY') {
      res.status(503).json({ error: 'El planificador IA no está disponible en este servidor.' });
      return;
    }
    res.status(502).json({
      error: err instanceof Error ? err.message : 'No se pudo analizar el mensaje con IA.',
    });
  }
});

app.post('/api/chat/read', requireUserAuth, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  const username = req.auth!.username!;
  const { conversacion } = req.body as { conversacion?: string };
  if (!conversacion) {
    res.json({ ok: true });
    return;
  }
  const p = getCompanyFile(companyId, 'chat_logs/memoria.json');
  const history = loadJson<ChatMessage[]>(p, []);
  let mod = false;
  for (const m of history) {
    if (conversacion === 'GENERAL') {
      if (m.destino === 'GENERAL' && m.emisor !== username && !m.leido) {
        m.leido = true;
        mod = true;
      }
    } else if (m.emisor === conversacion && m.destino === username && !m.leido) {
      m.leido = true;
      mod = true;
    }
  }
  if (mod) saveJson(p, history);
  res.json({ ok: true });
});

app.delete('/api/chat/message/:id', requireUserAuth, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  const username = req.auth!.username!;
  const p = getCompanyFile(companyId, 'chat_logs/memoria.json');
  const history = loadJson<ChatMessage[]>(p, []);
  const target = history.find((m) => m.id === req.params.id);
  if (!target) {
    res.status(404).json({ error: 'Mensaje no encontrado' });
    return;
  }
  if (target.emisor !== username) {
    res.status(403).json({ error: 'Solo puedes eliminar tus propios mensajes' });
    return;
  }
  const updated = history.filter((m) => m.id !== req.params.id);
  saveJson(p, updated);
  if (target.destino === 'GENERAL') {
    broadcastToCompany(companyId, 'fuerza_recarga_chat', { conversacion: 'GENERAL' });
  } else {
    broadcastToUser(companyId, target.emisor, 'fuerza_recarga_chat', { conversacion: target.destino });
    broadcastToUser(companyId, target.destino, 'fuerza_recarga_chat', { conversacion: target.emisor });
  }
  res.json({ ok: true });
});

app.post('/api/chat/clear-private', requireUserAuth, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  const username = req.auth!.username!;
  const { otro_usuario } = req.body as { otro_usuario?: string };
  const p = getCompanyFile(companyId, 'chat_logs/memoria.json');
  const history = loadJson<ChatMessage[]>(p, []);
  const updated: ChatMessage[] = [];
  for (const m of history) {
    if (
      (m.emisor === username && m.destino === otro_usuario) ||
      (m.emisor === otro_usuario && m.destino === username)
    ) {
      const hidden = new Set(m.oculto_para || []);
      hidden.add(username);
      m.oculto_para = Array.from(hidden);
      if (!otro_usuario || !hidden.has(otro_usuario)) updated.push(m);
    } else {
      updated.push(m);
    }
  }
  saveJson(p, updated);
  res.json({ ok: true });
});

app.post('/api/chat/clear-general', requireAdmin, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  const username = req.auth!.username!;
  const p = getCompanyFile(companyId, 'chat_logs/memoria.json');
  const history = loadJson<ChatMessage[]>(p, []).filter((m) => m.destino !== 'GENERAL');
  saveJson(p, history);
  const audit = appendAudit(companyId, username, 'Mantenimiento Chat', 'Vació el historial del Chat General.');
  broadcastToCompany(companyId, 'fuerza_recarga_chat', { conversacion: 'GENERAL' });
  broadcastToCompany(companyId, 'actualizar_auditoria', audit);
  res.json({ ok: true });
});

// ==========================================
// CALENDAR
// ==========================================
app.post('/api/calendar', requireUserAuth, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  const username = req.auth!.username!;
  const { fecha_hora, descripcion, usuarios_asignados, sonido, clientTxId } =
    req.body as Partial<CalendarEvent>;
  if (!fecha_hora || !descripcion?.trim()) {
    res.status(400).json({ error: 'Fecha y descripción requeridas' });
    return;
  }
  const p = getCompanyFile(companyId, 'scheduled/prog.json');
  const events = loadJson<CalendarEvent[]>(p, []);
  if (clientTxId && events.some((e) => e.clientTxId === clientTxId)) {
    res.json(events.filter((e) => canUserSeeCalendarEvent(e, username)));
    return;
  }
  events.push({
    id: `${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
    clientTxId: clientTxId?.trim() || undefined,
    fecha_hora,
    descripcion: descripcion.trim(),
    usuarios_asignados:
      usuarios_asignados && usuarios_asignados.length > 0 ? usuarios_asignados : [username],
    completada: false,
    creado_por: username,
    sonido: sonido || 'calendario_campana',
    notificado: false,
  });
  saveJson(p, events);
  broadcastCalendarFiltered(companyId, events);
  res.json(events.filter((e) => canUserSeeCalendarEvent(e, username)));
});

app.patch('/api/calendar/:id', requireUserAuth, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  const username = req.auth!.username!;
  const { fecha_hora, descripcion, completada, sonido, usuarios_asignados } =
    req.body as Partial<CalendarEvent>;
  const p = getCompanyFile(companyId, 'scheduled/prog.json');
  const events = loadJson<CalendarEvent[]>(p, []);
  const target = events.find((e) => e.id === req.params.id);
  if (!target) {
    res.status(404).json({ error: 'Evento no encontrado' });
    return;
  }
  if (!canUserSeeCalendarEvent(target, username)) {
    res.status(403).json({ error: 'No tienes acceso a este evento privado' });
    return;
  }
  if (fecha_hora !== undefined) {
    target.fecha_hora = fecha_hora;
    target.notificado = false;
  }
  if (descripcion !== undefined) target.descripcion = descripcion.trim();
  if (completada !== undefined) target.completada = completada;
  if (sonido !== undefined) target.sonido = sonido;
  if (usuarios_asignados !== undefined && usuarios_asignados.length > 0) {
    target.usuarios_asignados = usuarios_asignados;
  }
  saveJson(p, events);
  broadcastCalendarFiltered(companyId, events);
  res.json(events.filter((e) => canUserSeeCalendarEvent(e, username)));
});

app.delete('/api/calendar/:id', requireUserAuth, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  const username = req.auth!.username!;
  const p = getCompanyFile(companyId, 'scheduled/prog.json');
  const all = loadJson<CalendarEvent[]>(p, []);
  const target = all.find((e) => e.id === req.params.id);
  if (!target) {
    res.status(404).json({ error: 'Evento no encontrado' });
    return;
  }
  if (!canUserSeeCalendarEvent(target, username)) {
    res.status(403).json({ error: 'No tienes acceso a este evento privado' });
    return;
  }
  const events = all.filter((e) => e.id !== req.params.id);
  saveJson(p, events);
  broadcastCalendarFiltered(companyId, events);
  res.json(events.filter((e) => canUserSeeCalendarEvent(e, username)));
});

// ==========================================
// FILES STORAGE (ALMACÉN)
// ==========================================
app.post('/api/files/folders', requireAdmin, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  const { id, nombre, descripcion } = req.body as { id?: string; nombre?: string; descripcion?: string };
  if (!nombre?.trim()) {
    res.status(400).json({ error: 'Nombre de carpeta requerido' });
    return;
  }
  const p = getCompanyFile(companyId, 'config/almacen.json');
  const folders = loadJson<StorageFolder[]>(p, []);
  const existing = id ? folders.find((f) => f.id === id) : undefined;
  if (existing) {
    existing.nombre = nombre.trim();
    existing.descripcion = (descripcion || '').trim();
  } else {
    folders.push({
      id: `fld_${Date.now()}`,
      nombre: nombre.trim(),
      descripcion: (descripcion || '').trim(),
      archivos: [],
    });
  }
  saveJson(p, folders);
  broadcastToCompany(companyId, 'actualizar_almacen_global', folders);
  res.json(folders);
});

app.delete('/api/files/folders/:id', requireAdmin, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  const p = getCompanyFile(companyId, 'config/almacen.json');
  const folders = loadJson<StorageFolder[]>(p, []);
  const target = folders.find((f) => f.id === req.params.id);
  if (target) {
    for (const f of target.archivos) {
      try {
        const disk = resolveInside(getCompanyUploadsDir(companyId), path.basename(f.filename));
        if (fs.existsSync(disk)) fs.unlinkSync(disk);
      } catch {
        // Ignore missing files
      }
    }
  }
  const updated = folders.filter((f) => f.id !== req.params.id);
  saveJson(p, updated);
  broadcastToCompany(companyId, 'actualizar_almacen_global', updated);
  res.json(updated);
});

app.post('/api/files/folders/:id/link', requireUserAuth, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  const username = req.auth!.username!;
  const { filename, originalName, descripcion, expiracion, sizeBytes } = req.body as {
    filename?: string;
    originalName?: string;
    descripcion?: string;
    expiracion?: string;
    sizeBytes?: number;
  };
  if (!filename) {
    res.status(400).json({ error: 'Archivo requerido' });
    return;
  }

  let expDateStr: string | null = null;
  if (expiracion && expiracion !== 'perm') {
    const exp = new Date();
    if (expiracion === '12h') exp.setHours(exp.getHours() + 12);
    else if (expiracion === '1d') exp.setDate(exp.getDate() + 1);
    else if (expiracion === '1w') exp.setDate(exp.getDate() + 7);
    else if (expiracion === '1m') exp.setMonth(exp.getMonth() + 1);
    expDateStr = `${formatDate10(exp)} ${String(exp.getHours()).padStart(2, '0')}:${String(
      exp.getMinutes()
    ).padStart(2, '0')}:00`;
  }

  const p = getCompanyFile(companyId, 'config/almacen.json');
  const folders = loadJson<StorageFolder[]>(p, []);
  const folder = folders.find((f) => f.id === req.params.id);
  if (!folder) {
    res.status(404).json({ error: 'Carpeta no encontrada' });
    return;
  }
  folder.archivos = folder.archivos || [];
  folder.archivos.push({
    filename,
    originalName: originalName || filename,
    descripcion: (descripcion || '').trim(),
    fecha: formatDateTime12h(new Date()),
    fecha_expiracion: expDateStr,
    subido_por: username,
    sizeBytes,
  });
  saveJson(p, folders);
  broadcastToCompany(companyId, 'actualizar_almacen_global', folders);
  res.json(folders);
});

app.delete('/api/files/folders/:folderId/files/:filename', requireAdmin, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  const targetName = path.basename(req.params.filename);
  const p = getCompanyFile(companyId, 'config/almacen.json');
  const folders = loadJson<StorageFolder[]>(p, []);
  const folder = folders.find((f) => f.id === req.params.folderId);
  if (folder) {
    folder.archivos = folder.archivos.filter((a) => a.filename !== targetName);
    saveJson(p, folders);
    try {
      const disk = resolveInside(getCompanyUploadsDir(companyId), targetName);
      if (fs.existsSync(disk)) fs.unlinkSync(disk);
    } catch {
      // Ignore
    }
    broadcastToCompany(companyId, 'actualizar_almacen_global', folders);
  }
  res.json(folders);
});

// ==========================================
// POINT OF SALE (POS)
// ==========================================
app.post('/api/pos/products', requireUserAuth, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  const username = req.auth!.username!;
  const comp = loadCompanies().find((c) => c.id === companyId);
  if (comp && !comp.modulos?.punto_venta && !comp.modulos?.restaurante) {
    res.status(403).json({ error: 'Tu empresa no tiene renta activa para Punto de Venta' });
    return;
  }
  const actor = findUserByIdentifier(companyId, username);
  const isAdm = actor?.role === 'admin' || actor?.role === 'creador';
  const canInv = isAdm || (actor?.modulos?.punto_venta !== false && actor?.modulos?.inventario_compras !== false);
  if (!canInv) {
    res.status(403).json({ error: 'No tienes permiso para ingresar o editar inventario' });
    return;
  }
  const item = req.body as ProductItem;
  if (!item.codigo?.trim() || !item.descripcion?.trim()) {
    res.status(400).json({ error: 'Código principal y descripción son obligatorios' });
    return;
  }
  const p = getCompanyFile(companyId, 'config/inventario.json');
  const inv = loadJson<ProductItem[]>(p, []);
  const idx = inv.findIndex((x) => x.codigo === item.codigo);
  if (idx >= 0) {
    inv[idx] = { ...inv[idx], ...item, stock: inv[idx].stock ?? 0 };
    const audit = appendAudit(companyId, username, 'Modifica Producto', `${item.codigo} - ${item.descripcion}`);
    broadcastToCompany(companyId, 'actualizar_auditoria', audit);
  } else {
    inv.push({ ...item, stock: item.stock ?? 0 });
    const audit = appendAudit(companyId, username, 'Crea Producto', `${item.codigo} - ${item.descripcion}`);
    broadcastToCompany(companyId, 'actualizar_auditoria', audit);
  }
  saveJson(p, inv);
  broadcastToCompany(companyId, 'actualizar_inventario', inv);
  res.json(inv);
});

app.delete('/api/pos/products/:codigo', requireUserAuth, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  const username = req.auth!.username!;
  const actor = findUserByIdentifier(companyId, username);
  const isAdm = actor?.role === 'admin' || actor?.role === 'creador';
  const canInv = isAdm || (actor?.modulos?.punto_venta !== false && actor?.modulos?.inventario_compras !== false);
  if (!canInv) {
    res.status(403).json({ error: 'No tienes permiso para eliminar artículos del inventario' });
    return;
  }
  const p = getCompanyFile(companyId, 'config/inventario.json');
  const inv = loadJson<ProductItem[]>(p, []).filter((x) => x.codigo !== req.params.codigo);
  saveJson(p, inv);
  const audit = appendAudit(companyId, username, 'Elimina Producto', `Código: ${req.params.codigo}`);
  broadcastToCompany(companyId, 'actualizar_inventario', inv);
  broadcastToCompany(companyId, 'actualizar_auditoria', audit);
  res.json(inv);
});

app.post('/api/pos/clients', requireUserAuth, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  const client = req.body as ClientItem;
  if (!client.clave?.trim() || !client.nombre?.trim()) {
    res.status(400).json({ error: 'Clave y nombre requeridos' });
    return;
  }
  const p = getCompanyFile(companyId, 'config/clientes.json');
  const clients = loadJson<ClientItem[]>(p, []);
  const idx = clients.findIndex((c) => c.clave === client.clave);
  if (idx >= 0) clients[idx] = client;
  else clients.push(client);
  saveJson(p, clients);
  broadcastToCompany(companyId, 'actualizar_clientes', clients);
  res.json(clients);
});

app.delete('/api/pos/clients/:clave', requireUserAuth, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  const p = getCompanyFile(companyId, 'config/clientes.json');
  const clients = loadJson<ClientItem[]>(p, []).filter((c) => c.clave !== req.params.clave);
  saveJson(p, clients);
  broadcastToCompany(companyId, 'actualizar_clientes', clients);
  res.json(clients);
});

app.post('/api/pos/clients/:clave/payment', requireUserAuth, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  const username = req.auth!.username!;
  const { cliente, monto, metodo, referencia, clientTxId } = req.body as {
    cliente: string;
    monto: number;
    metodo: string;
    referencia?: string;
    clientTxId?: string;
  };
  if (!cliente || !monto || monto <= 0) {
    res.status(400).json({ error: 'Monto inválido' });
    return;
  }
  const nowStr = formatDateTime12h(new Date());
  const ccPath = getCompanyFile(companyId, 'logs/cuentas_clientes.json');
  const cc = loadJson<AccountLedgerEntry[]>(ccPath, []);
  const cajaPath = getCompanyFile(companyId, 'logs/caja.json');
  const caja = loadJson<CashMovement[]>(cajaPath, []);

  if (clientTxId && cc.some((entry) => entry.clientTxId === clientTxId)) {
    res.json({ cuentasClientes: cc, caja });
    return;
  }

  cc.push({
    id: `${Date.now()}`,
    clientTxId,
    fecha_hora: nowStr,
    cliente,
    tipo: 'Abono',
    monto: Number(monto),
    concepto: `Abono (${metodo}${referencia ? ` Ref:${referencia}` : ''})`,
    metodo,
    referencia,
    usuario: username,
  });
  saveJson(ccPath, cc);

  caja.push({
    id: `${Date.now()}`,
    clientTxId,
    fecha_hora: nowStr,
    tipo: 'Entrada',
    monto: Number(monto),
    concepto: `Abono Cliente: ${cliente}`,
    metodo_pago: metodo || 'Efectivo',
    usuario: username,
  });
  saveJson(cajaPath, caja);

  broadcastToCompany(companyId, 'actualizar_cuentas_clientes', cc);
  broadcastToCompany(companyId, 'actualizar_caja', caja);
  res.json({ cuentasClientes: cc, caja });
});

app.post('/api/pos/suppliers', requireUserAuth, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  const sup = req.body as SupplierItem;
  if (!sup.nombre?.trim()) {
    res.status(400).json({ error: 'Razón social requerida' });
    return;
  }
  const p = getCompanyFile(companyId, 'config/proveedores.json');
  const sups = loadJson<SupplierItem[]>(p, []);
  const idx = sups.findIndex((s) => s.nombre === sup.nombre);
  if (idx >= 0) sups[idx] = sup;
  else sups.push(sup);
  saveJson(p, sups);
  broadcastToCompany(companyId, 'actualizar_proveedores', sups);
  res.json(sups);
});

app.delete('/api/pos/suppliers/:nombre', requireUserAuth, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  const p = getCompanyFile(companyId, 'config/proveedores.json');
  const sups = loadJson<SupplierItem[]>(p, []).filter((s) => s.nombre !== req.params.nombre);
  saveJson(p, sups);
  broadcastToCompany(companyId, 'actualizar_proveedores', sups);
  res.json(sups);
});

app.post('/api/pos/sales', requireUserAuth, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  const username = req.auth!.username!;
  const comp = loadCompanies().find((c) => c.id === companyId);
  if (comp && !comp.modulos?.punto_venta) {
    res.status(403).json({ error: 'Esta empresa solo tiene renta de Restaurante; Punto de Venta Tienda no está contratado.' });
    return;
  }
  const actor = findUserByIdentifier(companyId, username);
  const isAdm = actor?.role === 'admin' || actor?.role === 'creador' || actor?.role === 'usuario/ventas';
  const canSell = isAdm || (actor?.modulos?.punto_venta !== false && actor?.modulos?.ventas !== false);
  if (!canSell) {
    res.status(403).json({ error: 'No tienes permiso para registrar ventas' });
    return;
  }
  const body = req.body as Omit<SaleRecord, 'id' | 'fecha_registro' | 'registrado_por'>;
  if (!body.productos || body.productos.length === 0) {
    res.status(400).json({ error: 'Carrito vacío' });
    return;
  }

  const ventasPath = getCompanyFile(companyId, 'logs/ventas.json');
  const ventas = loadJson<SaleRecord[]>(ventasPath, []);
  if (body.clientTxId) {
    const existingSale = ventas.find((v) => v.clientTxId === body.clientTxId);
    if (existingSale) {
      res.json(existingSale);
      return;
    }
  }

  const nowStr = formatDateTime12h(new Date());
  const nextId = ventas.length > 0 ? Math.max(...ventas.map((v) => v.id)) + 1 : 1001;

  const sale: SaleRecord = {
    id: nextId,
    clientTxId: body.clientTxId,
    fecha_registro: nowStr,
    cliente: body.cliente || 'Mostrador',
    metodo_pago: body.metodo_pago || 'Efectivo',
    referencia: body.referencia || '',
    origen: body.origen || 'Local',
    gastos_adicionales: body.gastos_adicionales || [],
    comentario: body.comentario || '',
    productos: body.productos,
    total: Number(body.total || 0),
    registrado_por: username,
  };
  ventas.push(sale);
  saveJson(ventasPath, ventas);

  // Deduct stock if controlled
  const invPath = getCompanyFile(companyId, 'config/inventario.json');
  const inv = loadJson<ProductItem[]>(invPath, []);
  for (const line of sale.productos) {
    const prod = inv.find((p) => p.codigo === line.codigo);
    if (prod && prod.control_inventario !== false) {
      prod.stock = Number(((prod.stock || 0) - Number(line.cantidad)).toFixed(3));
    }
  }
  saveJson(invPath, inv);

  if (sale.metodo_pago === 'Crédito') {
    const ccPath = getCompanyFile(companyId, 'logs/cuentas_clientes.json');
    const cc = loadJson<AccountLedgerEntry[]>(ccPath, []);
    cc.push({
      id: `${Date.now()}`,
      clientTxId: body.clientTxId,
      fecha_hora: nowStr,
      cliente: sale.cliente,
      tipo: 'Cargo',
      monto: sale.total,
      concepto: `Venta Folio #${sale.id}`,
      usuario: username,
    });
    saveJson(ccPath, cc);
    broadcastToCompany(companyId, 'actualizar_cuentas_clientes', cc);
  } else {
    const cajaPath = getCompanyFile(companyId, 'logs/caja.json');
    const caja = loadJson<CashMovement[]>(cajaPath, []);
    caja.push({
      id: `${Date.now()}`,
      clientTxId: body.clientTxId,
      fecha_hora: nowStr,
      tipo: 'Entrada',
      monto: sale.total,
      concepto: `Venta Folio #${sale.id}`,
      metodo_pago: sale.metodo_pago,
      usuario: username,
    });
    saveJson(cajaPath, caja);
    broadcastToCompany(companyId, 'actualizar_caja', caja);
  }

  broadcastToCompany(companyId, 'actualizar_ventas', ventas);
  broadcastToCompany(companyId, 'actualizar_inventario', inv);
  res.json(sale);
});

app.post('/api/pos/sales/:id/return', requireUserAuth, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  const username = req.auth!.username!;
  const folio = Number(req.params.id);
  const { items } = req.body as { items: Array<{ codigo: string; cantidad: number }> };

  const ventasPath = getCompanyFile(companyId, 'logs/ventas.json');
  const ventas = loadJson<SaleRecord[]>(ventasPath, []);
  const sale = ventas.find((v) => v.id === folio);
  if (!sale) {
    res.status(404).json({ error: 'Ticket no encontrado' });
    return;
  }

  const invPath = getCompanyFile(companyId, 'config/inventario.json');
  const inv = loadJson<ProductItem[]>(invPath, []);

  let refund = 0;
  let allReturned = true;

  for (const line of sale.productos) {
    const reqItem = items.find((i) => i.codigo === line.codigo);
    const alreadyDev = line.devuelta || 0;
    const maxCanReturn = Math.max(0, line.cantidad - alreadyDev);
    const qty = reqItem ? Math.min(maxCanReturn, Math.max(0, Number(reqItem.cantidad))) : 0;
    if (qty > 0) {
      refund += qty * line.precio_venta;
      line.devuelta = alreadyDev + qty;
      const prod = inv.find((p) => p.codigo === line.codigo);
      if (prod && prod.control_inventario !== false) {
        prod.stock = Number(((prod.stock || 0) + qty).toFixed(3));
      }
    }
    if ((line.devuelta || 0) < line.cantidad) {
      allReturned = false;
    }
  }

  if (refund <= 0) {
    res.status(400).json({ error: 'No hay cantidades válidas por devolver' });
    return;
  }

  if (allReturned) sale.devuelta_totalmente = true;
  sale.procesado_por = username;
  saveJson(ventasPath, ventas);
  saveJson(invPath, inv);

  const nowStr = formatDateTime12h(new Date());
  if (sale.metodo_pago === 'Crédito') {
    const ccPath = getCompanyFile(companyId, 'logs/cuentas_clientes.json');
    const cc = loadJson<AccountLedgerEntry[]>(ccPath, []);
    cc.push({
      id: `${Date.now()}`,
      fecha_hora: nowStr,
      cliente: sale.cliente,
      tipo: 'Abono',
      monto: refund,
      concepto: `Devolución Folio #${sale.id}`,
      usuario: username,
    });
    saveJson(ccPath, cc);
    broadcastToCompany(companyId, 'actualizar_cuentas_clientes', cc);
  } else {
    const cajaPath = getCompanyFile(companyId, 'logs/caja.json');
    const caja = loadJson<CashMovement[]>(cajaPath, []);
    caja.push({
      id: `${Date.now()}`,
      fecha_hora: nowStr,
      tipo: 'Salida',
      monto: refund,
      concepto: `Devolución Folio #${sale.id}`,
      metodo_pago: sale.metodo_pago,
      usuario: username,
    });
    saveJson(cajaPath, caja);
    broadcastToCompany(companyId, 'actualizar_caja', caja);
  }

  const audit = appendAudit(
    companyId,
    username,
    'Devolución Venta',
    `Folio #${folio} - Reembolso $${refund.toFixed(2)}`
  );
  broadcastToCompany(companyId, 'actualizar_ventas', ventas);
  broadcastToCompany(companyId, 'actualizar_inventario', inv);
  broadcastToCompany(companyId, 'actualizar_auditoria', audit);

  res.json({ folio, reembolso: refund });
});

app.post('/api/pos/quotes', requireUserAuth, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  const username = req.auth!.username!;
  const body = req.body as Omit<QuoteRecord, 'id' | 'fecha_registro' | 'estado' | 'registrado_por'>;
  const p = getCompanyFile(companyId, 'logs/cotizaciones.json');
  const quotes = loadJson<QuoteRecord[]>(p, []);
  if (body.clientTxId && quotes.some((q) => q.clientTxId === body.clientTxId)) {
    res.json(quotes);
    return;
  }
  const nextId = quotes.length > 0 ? Math.max(...quotes.map((q) => q.id)) + 1 : 5001;
  quotes.push({
    id: nextId,
    clientTxId: body.clientTxId,
    fecha_registro: formatDateTime12h(new Date()),
    cliente: body.cliente || 'Público General',
    vigencia: body.vigencia || '',
    productos: body.productos || [],
    total: Number(body.total || 0),
    estado: 'Pendiente',
    registrado_por: username,
  });
  saveJson(p, quotes);
  broadcastToCompany(companyId, 'actualizar_cotizaciones', quotes);
  res.json(quotes);
});

app.patch('/api/pos/quotes/:id', requireUserAuth, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  const id = Number(req.params.id);
  const { estado } = req.body as { estado: QuoteRecord['estado'] };
  const p = getCompanyFile(companyId, 'logs/cotizaciones.json');
  const quotes = loadJson<QuoteRecord[]>(p, []);
  const q = quotes.find((x) => x.id === id);
  if (q && estado) {
    q.estado = estado;
    saveJson(p, quotes);
    broadcastToCompany(companyId, 'actualizar_cotizaciones', quotes);
  }
  res.json(quotes);
});

app.post('/api/pos/purchases', requireUserAuth, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  const username = req.auth!.username!;
  const actor = findUserByIdentifier(companyId, username);
  const isAdm = actor?.role === 'admin' || actor?.role === 'creador';
  const canPur = isAdm || (actor?.modulos?.punto_venta !== false && actor?.modulos?.inventario_compras !== false);
  if (!canPur) {
    res.status(403).json({ error: 'No tienes permiso para registrar compras e ingresos de inventario' });
    return;
  }
  const body = req.body as Omit<PurchaseRecord, 'id' | 'fecha_registro' | 'registrado_por'>;
  if (!body.productos || body.productos.length === 0) {
    res.status(400).json({ error: 'Compra sin productos' });
    return;
  }

  const p = getCompanyFile(companyId, 'config/compras.json');
  const purchases = loadJson<PurchaseRecord[]>(p, []);
  if (body.clientTxId) {
    const existingPur = purchases.find((c) => c.clientTxId === body.clientTxId);
    if (existingPur) {
      res.json(existingPur);
      return;
    }
  }

  const nowStr = formatDateTime12h(new Date());
  const nextId = purchases.length > 0 ? Math.max(...purchases.map((c) => c.id)) + 1 : 2001;

  const rec: PurchaseRecord = {
    id: nextId,
    clientTxId: body.clientTxId,
    fecha_registro: nowStr,
    proveedor: body.proveedor || 'General',
    folio_factura: body.folio_factura || '',
    fecha_factura: body.fecha_factura || '',
    fecha_entrega: body.fecha_entrega || '',
    estado: body.estado || 'Pendiente',
    fecha_pago: body.fecha_pago || '',
    metodo_pago: body.metodo_pago || 'Efectivo',
    productos: body.productos,
    total: Number(body.total || 0),
    registrado_por: username,
  };
  purchases.push(rec);
  saveJson(p, purchases);

  // Update inventory stock and cost
  const invPath = getCompanyFile(companyId, 'config/inventario.json');
  const inv = loadJson<ProductItem[]>(invPath, []);
  for (const line of rec.productos) {
    const existing = inv.find((item) => item.codigo === line.codigo);
    if (existing) {
      existing.stock = Number(((existing.stock || 0) + Number(line.cantidad)).toFixed(3));
      existing.costo_neto = Number(line.precio_compra);
    } else {
      inv.push({
        codigo: line.codigo,
        codigos: [line.codigo],
        fotos: [],
        descripcion: line.descripcion,
        departamento: 'General',
        categoria: 'General',
        unidad: 'PZA',
        control_inventario: true,
        impuestos: 16,
        proveedores_costos: [
          {
            prov: rec.proveedor,
            costo_sin_impuesto: Number(line.precio_compra),
            costo_con_impuesto: Number((line.precio_compra * 1.16).toFixed(2)),
          },
        ],
        costo_neto: Number(line.precio_compra),
        precios: [Number((line.precio_compra * 1.3).toFixed(2))],
        precios_con_impuesto: [Number((line.precio_compra * 1.3 * 1.16).toFixed(2))],
        utilidades: [30],
        precio_1: Number((line.precio_compra * 1.3 * 1.16).toFixed(2)),
        stock: Number(line.cantidad),
      });
    }
  }
  saveJson(invPath, inv);

  if (rec.estado === 'Pagada' && rec.metodo_pago === 'Efectivo') {
    const cajaPath = getCompanyFile(companyId, 'logs/caja.json');
    const caja = loadJson<CashMovement[]>(cajaPath, []);
    caja.push({
      id: `${Date.now()}`,
      clientTxId: body.clientTxId,
      fecha_hora: nowStr,
      tipo: 'Salida',
      monto: rec.total,
      concepto: `Pago Compra #${rec.id} (${rec.proveedor})`,
      metodo_pago: 'Efectivo',
      usuario: username,
    });
    saveJson(cajaPath, caja);
    broadcastToCompany(companyId, 'actualizar_caja', caja);
  }

  broadcastToCompany(companyId, 'actualizar_compras', purchases);
  broadcastToCompany(companyId, 'actualizar_inventario', inv);
  res.json(rec);
});

app.post('/api/pos/cash', requireUserAuth, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  const username = req.auth!.username!;
  const { tipo, monto, concepto, metodo_pago, clientTxId } = req.body as Partial<CashMovement>;
  if (!tipo || monto === undefined || !concepto?.trim()) {
    res.status(400).json({ error: 'Datos de caja incompletos' });
    return;
  }
  const p = getCompanyFile(companyId, 'logs/caja.json');
  const caja = loadJson<CashMovement[]>(p, []);
  if (clientTxId && caja.some((m) => m.clientTxId === clientTxId)) {
    res.json(caja);
    return;
  }
  caja.push({
    id: `${Date.now()}`,
    clientTxId,
    fecha_hora: formatDateTime12h(new Date()),
    tipo,
    monto: Number(monto),
    concepto: concepto.trim(),
    metodo_pago: metodo_pago || 'Efectivo',
    usuario: username,
  });
  saveJson(p, caja);
  broadcastToCompany(companyId, 'actualizar_caja', caja);
  res.json(caja);
});

// ==========================================
// RESTAURANT & KDS
// ==========================================
app.post('/api/restaurant/tables', requireUserAuth, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  const username = req.auth!.username!;
  const comp = loadCompanies().find((c) => c.id === companyId);
  if (comp && !comp.modulos?.restaurante) {
    res.status(403).json({ error: 'La empresa no tiene renta activa para Restaurante' });
    return;
  }
  const actor = findUserByIdentifier(companyId, username);
  const isAdm = actor?.role === 'admin' || actor?.role === 'creador';
  if (!isAdm && actor?.modulos?.restaurante === false) {
    res.status(403).json({ error: 'Tu usuario no tiene asignada operatividad de Restaurante' });
    return;
  }
  const { nombre } = req.body as { nombre?: string };
  if (!nombre?.trim()) {
    res.status(400).json({ error: 'Nombre de mesa requerido' });
    return;
  }
  const p = getCompanyFile(companyId, 'logs/restaurante_mesas.json');
  const mesas = loadJson<RestaurantTable[]>(p, []);
  mesas.push({
    id: `mesa_${Date.now()}`,
    nombre: nombre.trim(),
    abierta_por: username,
    fecha_apertura: formatDateTime12h(new Date()),
    platillos: [],
    total: 0,
  });
  saveJson(p, mesas);
  broadcastToCompany(companyId, 'actualizar_mesas_restaurante', mesas);
  res.json(mesas);
});

app.post('/api/restaurant/orders', requireUserAuth, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  const username = req.auth!.username!;
  const comp = loadCompanies().find((c) => c.id === companyId);
  if (comp && !comp.modulos?.restaurante) {
    res.status(403).json({ error: 'La empresa no tiene renta activa para Restaurante' });
    return;
  }
  const { mesa_id, platillos, total } = req.body as {
    mesa_id: string;
    platillos: RestaurantOrder['platillos'];
    total: number;
  };
  const mesasPath = getCompanyFile(companyId, 'logs/restaurante_mesas.json');
  const mesas = loadJson<RestaurantTable[]>(mesasPath, []);
  const mesa = mesas.find((m) => m.id === mesa_id);
  if (!mesa || !platillos || platillos.length === 0) {
    res.status(400).json({ error: 'Mesa o platillos inválidos' });
    return;
  }

  mesa.platillos = [...(mesa.platillos || []), ...platillos];
  mesa.total = mesa.platillos.reduce((sum, item) => sum + Number(item.precio || 0), 0);
  saveJson(mesasPath, mesas);

  const pedPath = getCompanyFile(companyId, 'logs/restaurante_pedidos.json');
  const pedidos = loadJson<RestaurantOrder[]>(pedPath, []);
  pedidos.push({
    id: `ord_${Date.now()}`,
    mesa_id: mesa.id,
    mesa_nombre: mesa.nombre,
    platillos,
    total: Number(total || 0),
    estado: 'Recepcion',
    fecha_hora: formatTime12h(new Date()),
    atendido_por: username,
  });
  saveJson(pedPath, pedidos);

  broadcastToCompany(companyId, 'actualizar_mesas_restaurante', mesas);
  broadcastToCompany(companyId, 'actualizar_pedidos_restaurante', pedidos);
  broadcastToCompany(companyId, 'recibir_alerta_restaurante', {
    titulo: `Nueva Comanda · ${mesa.nombre}`,
    mensaje: `${username} envió ${platillos.length} platillo(s) a cocina`,
    sonido: 'campana_cocina',
  });
  res.json({ mesas, pedidos });
});

app.patch('/api/restaurant/orders/:id', requireUserAuth, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  const { estado } = req.body as { estado: RestaurantOrder['estado'] };
  const pedPath = getCompanyFile(companyId, 'logs/restaurante_pedidos.json');
  let pedidos = loadJson<RestaurantOrder[]>(pedPath, []);
  const targetRef = pedidos.find((p) => p.id === req.params.id);
  if (estado === 'Entregado') {
    pedidos = pedidos.filter((p) => p.id !== req.params.id);
  } else if (targetRef) {
    targetRef.estado = estado;
  }
  saveJson(pedPath, pedidos);
  broadcastToCompany(companyId, 'actualizar_pedidos_restaurante', pedidos);
  if (targetRef && estado === 'Terminado') {
    broadcastToCompany(companyId, 'recibir_alerta_restaurante', {
      titulo: `Orden Lista · ${targetRef.mesa_nombre}`,
      mensaje: `Comanda terminada en cocina (Mesero: ${targetRef.atendido_por})`,
      sonido: 'campana_cocina',
    });
  }
  res.json(pedidos);
});

app.post('/api/restaurant/tables/:id/close', requireUserAuth, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  const username = req.auth!.username!;
  const { metodo_pago } = req.body as { metodo_pago?: string };

  const mesasPath = getCompanyFile(companyId, 'logs/restaurante_mesas.json');
  const mesas = loadJson<RestaurantTable[]>(mesasPath, []);
  const mesa = mesas.find((m) => m.id === req.params.id);
  if (!mesa) {
    res.status(404).json({ error: 'Mesa no encontrada' });
    return;
  }

  const nowStr = formatDateTime12h(new Date());
  if (mesa.total > 0) {
    const cajaPath = getCompanyFile(companyId, 'logs/caja.json');
    const caja = loadJson<CashMovement[]>(cajaPath, []);
    caja.push({
      id: `${Date.now()}`,
      fecha_hora: nowStr,
      tipo: 'Entrada',
      monto: mesa.total,
      concepto: `Cuenta Mesa: ${mesa.nombre}`,
      metodo_pago: metodo_pago || 'Efectivo',
      usuario: username,
    });
    saveJson(cajaPath, caja);
    broadcastToCompany(companyId, 'actualizar_caja', caja);

    const histPath = getCompanyFile(companyId, 'logs/restaurante_historial.json');
    const hist = loadJson<Array<Record<string, unknown>>>(histPath, []);
    hist.push({
      mesa: mesa.nombre,
      platillos: mesa.platillos,
      total: mesa.total,
      metodo_pago: metodo_pago || 'Efectivo',
      cobro_por: username,
      fecha_cierre: nowStr,
    });
    saveJson(histPath, hist);
  }

  const remaining = mesas.filter((m) => m.id !== req.params.id);
  saveJson(mesasPath, remaining);
  broadcastToCompany(companyId, 'actualizar_mesas_restaurante', remaining);
  res.json(remaining);
});

app.post('/api/restaurant/day-menu', requireAdmin, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  const menu = req.body as DayMenu;
  const p = getCompanyFile(companyId, 'config/menu_dia.json');
  saveJson(p, menu);
  broadcastToCompany(companyId, 'actualizar_menu_dia', menu);
  res.json(menu);
});

// ==========================================
// GYM (GIMNASIO): MEMBERSHIPS, PROMOS, ROUTINES, AI VISUALS & VISITS
// ==========================================
function isCompanyGymEnabled(companyId: string): boolean {
  if (companyId === 'master') return true;
  const comp = loadCompanies().find((c) => c.id === companyId);
  return Boolean(comp?.modulos?.gimnasio || comp?.renta?.gimnasio?.activa);
}

function getAuthedUserRecord(req: AuthedRequest): UserRecord | undefined {
  const companyId = req.auth!.companyId;
  const users = loadCompanyUsers(companyId);
  return (
    (req.auth!.userId ? users.find((u) => u.id === req.auth!.userId) : undefined) ||
    users.find((u) => u.nombre === req.auth!.username)
  );
}

function isGymStaffUser(req: AuthedRequest): boolean {
  const role = req.auth?.role;
  if (role === 'admin' || role === 'creador') return true;
  const me = getAuthedUserRecord(req);
  if (!me) return false;
  if (me.modulos?.gimnasio_coach) return true;
  if (me.modulos?.gimnasio && !me.modulos?.gimnasio_cliente) return true;
  return false;
}

function buildGymStatePayload(companyId: string, req: AuthedRequest) {
  const membersAll = loadJson<GymMembership[]>(getCompanyFile(companyId, 'gym/members.json'), []);
  const promos = loadJson<GymPromotion[]>(getCompanyFile(companyId, 'gym/promos.json'), []);
  const routinesAll = loadJson<GymRoutine[]>(getCompanyFile(companyId, 'gym/routines.json'), []);
  const visitsAll = loadJson<GymVisitRecord[]>(getCompanyFile(companyId, 'gym/visits.json'), []);

  if (isGymStaffUser(req)) {
    return { members: membersAll, promos, routines: routinesAll, visits: visitsAll };
  }

  const me = getAuthedUserRecord(req);
  const username = req.auth!.username || '';
  const members = membersAll.filter(
    (m) =>
      (m.usuarioVinculado && m.usuarioVinculado.toLowerCase() === username.toLowerCase()) ||
      m.nombre.toLowerCase() === username.toLowerCase() ||
      (me?.correo && m.correo && m.correo.toLowerCase() === me.correo.toLowerCase())
  );
  const memberIds = new Set(members.map((m) => m.id));
  const assignedIds = new Set(members.flatMap((m) => m.rutinaIds || []));
  const routines = assignedIds.size > 0 ? routinesAll.filter((r) => assignedIds.has(r.id)) : routinesAll;
  const visits = visitsAll.filter(
    (v) =>
      memberIds.has(v.memberId) ||
      (v.usuarioVinculado && v.usuarioVinculado.toLowerCase() === username.toLowerCase()) ||
      v.registradoPor.toLowerCase() === username.toLowerCase()
  );
  return { members, promos, routines, visits };
}

function broadcastGymState(companyId: string) {
  const members = loadJson<GymMembership[]>(getCompanyFile(companyId, 'gym/members.json'), []);
  const promos = loadJson<GymPromotion[]>(getCompanyFile(companyId, 'gym/promos.json'), []);
  const routines = loadJson<GymRoutine[]>(getCompanyFile(companyId, 'gym/routines.json'), []);
  const visits = loadJson<GymVisitRecord[]>(getCompanyFile(companyId, 'gym/visits.json'), []);
  broadcastToCompany(companyId, 'actualizar_gym', { members, promos, routines, visits });
}

app.get('/api/gym/state', requireUserAuth, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  if (!isCompanyGymEnabled(companyId)) {
    res.status(403).json({ error: 'El módulo de Gimnasio no está activo en esta empresa' });
    return;
  }
  res.json(buildGymStatePayload(companyId, req));
});

app.post('/api/gym/members', requireUserAuth, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  if (!isCompanyGymEnabled(companyId) || !isGymStaffUser(req)) {
    res.status(403).json({ error: 'Permisos de staff de Gimnasio requeridos' });
    return;
  }
  const actor = req.auth!.username!;
  const body = req.body as Partial<GymMembership> & {
    pagoInicial?: number;
    metodoPago?: string;
  };
  if (!body.nombre?.trim()) {
    res.status(400).json({ error: 'El nombre del socio o titular es obligatorio' });
    return;
  }

  const membersPath = getCompanyFile(companyId, 'gym/members.json');
  const members = loadJson<GymMembership[]>(membersPath, []);
  const promos = loadJson<GymPromotion[]>(getCompanyFile(companyId, 'gym/promos.json'), []);

  const planTipo = body.planTipo || 'Mensual';
  const mesesPagados = Math.max(0, Math.round(Number(body.mesesPagados ?? (planTipo === 'Mensual' ? 1 : 0))));
  const aniosPagados = Math.max(0, Math.round(Number(body.aniosPagados ?? (planTipo === 'Anual' ? 1 : 0))));
  const fechaInicio =
    body.fechaInicio && /^\d{4}-\d{2}-\d{2}$/.test(body.fechaInicio)
      ? body.fechaInicio
      : formatDate10(new Date());
  const computedVenc =
    body.fechaVencimiento && /^\d{4}-\d{2}-\d{2}$/.test(body.fechaVencimiento) && mesesPagados === 0 && aniosPagados === 0
      ? body.fechaVencimiento
      : addMonthsAndYears(fechaInicio, mesesPagados, aniosPagados);

  const promo = body.promocionId ? promos.find((p) => p.id === body.promocionId) : undefined;
  const montoTotal = Math.max(0, Number(body.montoTotal || 0));
  const initialPay = Math.max(0, Number(body.pagoInicial || 0));

  const existing = body.id ? members.find((m) => m.id === body.id) : undefined;
  if (existing) {
    existing.nombre = body.nombre.trim();
    existing.usuarioVinculado = (body.usuarioVinculado || '').trim();
    existing.telefono = (body.telefono || '').trim();
    existing.correo = (body.correo || '').trim().toLowerCase();
    existing.coachAsignado = (body.coachAsignado || '').trim();
    existing.planTipo = planTipo;
    existing.mesesPagados = mesesPagados;
    existing.aniosPagados = aniosPagados;
    existing.fechaInicio = fechaInicio;
    existing.fechaVencimiento = computedVenc;
    existing.promocionId = promo?.id || body.promocionId || '';
    existing.promocionNombre = promo?.nombre || body.promocionNombre || '';
    existing.personasTeam = Array.isArray(body.personasTeam)
      ? body.personasTeam.map((x) => String(x).trim()).filter(Boolean)
      : existing.personasTeam;
    existing.montoTotal = montoTotal;
    existing.rutinaIds = Array.isArray(body.rutinaIds) ? body.rutinaIds : existing.rutinaIds;
    existing.notas = body.notas ?? existing.notas ?? '';
    saveJson(membersPath, members);
    broadcastGymState(companyId);
    res.json(existing);
    return;
  }

  const pagos = [];
  if (initialPay > 0) {
    const nowStr = formatDateTime12h(new Date());
    pagos.push({
      id: `gpay_${Date.now()}`,
      fecha: nowStr,
      monto: initialPay,
      metodoPago: body.metodoPago || 'Efectivo',
      concepto: `Inscripción / Plan ${planTipo} (${body.nombre.trim()})`,
      cobradoPor: actor,
    });
    const cajaPath = getCompanyFile(companyId, 'logs/caja.json');
    const caja = loadJson<CashMovement[]>(cajaPath, []);
    caja.push({
      id: `${Date.now()}`,
      fecha_hora: nowStr,
      tipo: 'Entrada',
      monto: initialPay,
      concepto: `Gimnasio · ${body.nombre.trim()} (${planTipo})`,
      metodo_pago: body.metodoPago || 'Efectivo',
      usuario: actor,
    });
    saveJson(cajaPath, caja);
    broadcastToCompany(companyId, 'actualizar_caja', caja);
  }

  const created: GymMembership = {
    id: `gymm_${Date.now()}`,
    nombre: body.nombre.trim(),
    usuarioVinculado: (body.usuarioVinculado || '').trim(),
    telefono: (body.telefono || '').trim(),
    correo: (body.correo || '').trim().toLowerCase(),
    coachAsignado: (body.coachAsignado || '').trim(),
    planTipo,
    mesesPagados,
    aniosPagados,
    fechaInicio,
    fechaVencimiento: computedVenc,
    promocionId: promo?.id || body.promocionId || '',
    promocionNombre: promo?.nombre || body.promocionNombre || '',
    personasTeam: Array.isArray(body.personasTeam)
      ? body.personasTeam.map((x) => String(x).trim()).filter(Boolean)
      : [],
    montoTotal,
    montoPagado: initialPay,
    pagos,
    rutinaIds: Array.isArray(body.rutinaIds) ? body.rutinaIds : [],
    notas: (body.notas || '').trim(),
  };

  members.push(created);
  saveJson(membersPath, members);
  broadcastGymState(companyId);
  res.json(created);
});

app.post('/api/gym/members/:id/payment', requireUserAuth, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  if (!isCompanyGymEnabled(companyId) || !isGymStaffUser(req)) {
    res.status(403).json({ error: 'Permisos de staff de Gimnasio requeridos' });
    return;
  }
  const actor = req.auth!.username!;
  const { monto, metodoPago, concepto, mesesExtra, aniosExtra } = req.body as {
    monto?: number;
    metodoPago?: string;
    concepto?: string;
    mesesExtra?: number;
    aniosExtra?: number;
  };
  const payAmount = Number(monto || 0);
  if (payAmount <= 0) {
    res.status(400).json({ error: 'El monto del abono o pago debe ser mayor a 0' });
    return;
  }

  const membersPath = getCompanyFile(companyId, 'gym/members.json');
  const members = loadJson<GymMembership[]>(membersPath, []);
  const member = members.find((m) => m.id === req.params.id);
  if (!member) {
    res.status(404).json({ error: 'Membresía no encontrada' });
    return;
  }

  const extraM = Math.max(0, Math.round(Number(mesesExtra || 0)));
  const extraY = Math.max(0, Math.round(Number(aniosExtra || 0)));
  if (extraM > 0 || extraY > 0) {
    const todayStr = formatDate10(new Date());
    const baseDate = member.fechaVencimiento >= todayStr ? member.fechaVencimiento : todayStr;
    member.fechaVencimiento = addMonthsAndYears(baseDate, extraM, extraY);
    member.mesesPagados += extraM;
    member.aniosPagados += extraY;
  }

  const nowStr = formatDateTime12h(new Date());
  const payEntry = {
    id: `gpay_${Date.now()}`,
    fecha: nowStr,
    monto: payAmount,
    metodoPago: metodoPago || 'Efectivo',
    concepto: (concepto || `Abono / Renovación Gimnasio`).trim(),
    cobradoPor: actor,
  };
  member.pagos = [...(member.pagos || []), payEntry];
  member.montoPagado = Number((member.montoPagado + payAmount).toFixed(2));
  if (member.montoPagado > member.montoTotal && (extraM > 0 || extraY > 0)) {
    member.montoTotal = member.montoPagado;
  }
  saveJson(membersPath, members);

  const cajaPath = getCompanyFile(companyId, 'logs/caja.json');
  const caja = loadJson<CashMovement[]>(cajaPath, []);
  caja.push({
    id: `${Date.now()}`,
    fecha_hora: nowStr,
    tipo: 'Entrada',
    monto: payAmount,
    concepto: `Gimnasio (${member.nombre}): ${payEntry.concepto}`,
    metodo_pago: payEntry.metodoPago,
    usuario: actor,
  });
  saveJson(cajaPath, caja);
  broadcastToCompany(companyId, 'actualizar_caja', caja);
  broadcastGymState(companyId);
  res.json(member);
});

app.delete('/api/gym/members/:id', requireUserAuth, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  if (!isCompanyGymEnabled(companyId) || !isGymStaffUser(req)) {
    res.status(403).json({ error: 'Permisos insuficientes' });
    return;
  }
  const membersPath = getCompanyFile(companyId, 'gym/members.json');
  const members = loadJson<GymMembership[]>(membersPath, []).filter((m) => m.id !== req.params.id);
  saveJson(membersPath, members);
  broadcastGymState(companyId);
  res.json({ success: true });
});

app.post('/api/gym/promos', requireAdmin, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  if (!isCompanyGymEnabled(companyId)) {
    res.status(403).json({ error: 'Módulo de Gimnasio no activo' });
    return;
  }
  const body = req.body as Partial<GymPromotion>;
  if (!body.nombre?.trim()) {
    res.status(400).json({ error: 'Nombre de promoción obligatorio' });
    return;
  }

  const p = getCompanyFile(companyId, 'gym/promos.json');
  const promos = loadJson<GymPromotion[]>(p, []);
  const item: GymPromotion = {
    id: body.id || `gpromo_${Date.now()}`,
    nombre: body.nombre.trim(),
    tipo: body.tipo || 'general',
    personasIncluidas: Math.max(1, Number(body.personasIncluidas || 1)),
    mesesIncluidos: Math.max(0, Number(body.mesesIncluidos || 0)),
    aniosIncluidos: Math.max(0, Number(body.aniosIncluidos || 0)),
    descuentoPorcentaje: Math.max(0, Math.min(100, Number(body.descuentoPorcentaje || 0))),
    precioPromocional: Math.max(0, Number(body.precioPromocional || 0)),
    numeroPagosPermitidos: Math.max(1, Number(body.numeroPagosPermitidos || 1)),
    descripcion: (body.descripcion || '').trim(),
    activa: body.activa !== false,
  };
  const idx = promos.findIndex((x) => x.id === item.id);
  if (idx >= 0) promos[idx] = item;
  else promos.push(item);
  saveJson(p, promos);
  broadcastGymState(companyId);
  res.json(item);
});

app.delete('/api/gym/promos/:id', requireAdmin, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  const p = getCompanyFile(companyId, 'gym/promos.json');
  const promos = loadJson<GymPromotion[]>(p, []).filter((x) => x.id !== req.params.id);
  saveJson(p, promos);
  broadcastGymState(companyId);
  res.json({ success: true });
});

app.post('/api/gym/routines', requireUserAuth, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  if (!isCompanyGymEnabled(companyId) || !isGymStaffUser(req)) {
    res.status(403).json({ error: 'Permisos de staff de Gimnasio requeridos' });
    return;
  }
  const actor = req.auth!.username!;
  const body = req.body as Partial<GymRoutine>;
  if (!body.titulo?.trim()) {
    res.status(400).json({ error: 'El título de la rutina es obligatorio' });
    return;
  }

  const p = getCompanyFile(companyId, 'gym/routines.json');
  const routines = loadJson<GymRoutine[]>(p, []);
  const existing = body.id ? routines.find((r) => r.id === body.id) : undefined;
  const item: GymRoutine = {
    id: existing?.id || `grut_${Date.now()}`,
    titulo: body.titulo.trim(),
    categoria: (body.categoria || 'Fuerza').trim(),
    nivel: body.nivel || 'Intermedio',
    descripcion: (body.descripcion || '').trim(),
    ejercicios: Array.isArray(body.ejercicios) ? body.ejercicios : existing?.ejercicios || [],
    imagenes: Array.isArray(body.imagenes) ? body.imagenes : existing?.imagenes || [],
    visualSpec: body.visualSpec ?? existing?.visualSpec,
    creadoPor: existing?.creadoPor || actor,
    fechaCreacion: existing?.fechaCreacion || formatDate10(new Date()),
  };
  if (existing) {
    const idx = routines.findIndex((r) => r.id === existing.id);
    routines[idx] = item;
  } else {
    routines.push(item);
  }
  saveJson(p, routines);
  broadcastGymState(companyId);
  res.json(item);
});

app.delete('/api/gym/routines/:id', requireUserAuth, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  if (!isCompanyGymEnabled(companyId) || !isGymStaffUser(req)) {
    res.status(403).json({ error: 'Permisos insuficientes' });
    return;
  }
  const p = getCompanyFile(companyId, 'gym/routines.json');
  const routines = loadJson<GymRoutine[]>(p, []).filter((r) => r.id !== req.params.id);
  saveJson(p, routines);
  broadcastGymState(companyId);
  res.json({ success: true });
});

app.post('/api/gym/visits', requireUserAuth, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  if (!isCompanyGymEnabled(companyId)) {
    res.status(403).json({ error: 'Módulo de Gimnasio no activo' });
    return;
  }
  const actor = req.auth!.username!;
  const me = getAuthedUserRecord(req);
  const staff = isGymStaffUser(req);
  const { memberId, rutinaId, rutinaTitulo, notas } = req.body as {
    memberId?: string;
    rutinaId?: string;
    rutinaTitulo?: string;
    notas?: string;
  };

  const members = loadJson<GymMembership[]>(getCompanyFile(companyId, 'gym/members.json'), []);
  const routines = loadJson<GymRoutine[]>(getCompanyFile(companyId, 'gym/routines.json'), []);

  let targetMember: GymMembership | undefined;
  if (staff && memberId) {
    targetMember = members.find((m) => m.id === memberId);
  } else {
    targetMember = members.find(
      (m) =>
        (memberId && m.id === memberId && m.usuarioVinculado?.toLowerCase() === actor.toLowerCase()) ||
        m.usuarioVinculado?.toLowerCase() === actor.toLowerCase() ||
        m.nombre.toLowerCase() === actor.toLowerCase() ||
        (me?.correo && m.correo && m.correo.toLowerCase() === me.correo.toLowerCase())
    );
  }

  const resolvedRoutine = rutinaId ? routines.find((r) => r.id === rutinaId) : undefined;
  const now = new Date();
  const visit: GymVisitRecord = {
    id: `gvis_${Date.now()}`,
    memberId: targetMember?.id || `usr_${actor}`,
    memberName: targetMember?.nombre || actor,
    usuarioVinculado: targetMember?.usuarioVinculado || actor,
    fecha: formatDate10(now),
    hora: formatTime12h(now),
    rutinaId: resolvedRoutine?.id || rutinaId || '',
    rutinaTitulo: resolvedRoutine?.titulo || rutinaTitulo || 'Entrenamiento libre',
    notas: (notas || '').trim(),
    registradoPor: actor,
  };

  const visitsPath = getCompanyFile(companyId, 'gym/visits.json');
  const visits = loadJson<GymVisitRecord[]>(visitsPath, []);
  visits.unshift(visit);
  saveJson(visitsPath, visits);
  broadcastGymState(companyId);
  res.json(visit);
});

app.post('/api/gym/generate-routine-visual', requireUserAuth, async (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  if (!isCompanyGymEnabled(companyId) || !isGymStaffUser(req)) {
    res.status(403).json({ error: 'Permisos de staff de Gimnasio requeridos' });
    return;
  }
  const { titulo, categoria, nivel, descripcion } = req.body as {
    titulo?: string;
    categoria?: string;
    nivel?: string;
    descripcion?: string;
  };
  if (!titulo?.trim()) {
    res.status(400).json({ error: 'Ingresa el título o enfoque de la rutina para generar la lámina visual' });
    return;
  }

  const lower = `${titulo} ${categoria || ''} ${descripcion || ''}`.toLowerCase();
  const inferPose = (): GymRoutineVisualSpec['poseKey'] => {
    if (lower.includes('pecho') || lower.includes('bench') || lower.includes('press')) return 'bench_press';
    if (lower.includes('pierna') || lower.includes('sentadilla') || lower.includes('squat') || lower.includes('glute'))
      return 'squat';
    if (lower.includes('peso muerto') || lower.includes('deadlift') || lower.includes('femoral')) return 'deadlift';
    if (lower.includes('espalda') || lower.includes('dominada') || lower.includes('pull')) return 'pullup';
    if (lower.includes('abdom') || lower.includes('core') || lower.includes('plancha')) return 'plank';
    if (lower.includes('cardio') || lower.includes('hiit') || lower.includes('correr') || lower.includes('bici'))
      return 'cardio';
    if (lower.includes('estir') || lower.includes('movil') || lower.includes('yoga')) return 'stretch';
    return 'dumbbell';
  };

  const fallbackSpec: GymRoutineVisualSpec = {
    poseKey: inferPose(),
    muscleFocus: categoria?.trim() || 'Cuerpo Completo',
    accentHex: '#06b6d4',
    coachTips: [
      'Controla la respiración: inhala al bajar, exhala al empujar.',
      'Mantén la espalda neutra y el abdomen firme en todo el recorrido.',
      'Completa 5 min de movilidad articular antes de iniciar.',
    ],
    visualSummary: `Guía visual técnica para ${titulo.trim()} (${nivel || 'Intermedio'}).`,
  };

  const ai = getServerGemini();
  if (!ai) {
    res.status(503).json({ error: 'La generación con IA requiere configurar GEMINI_API_KEY en el servidor.' });
    return;
  }

  try {
    const prompt = `Eres un entrenador profesional de gimnasio y diseñador de láminas técnicas fitness.
Genera una especificación visual en español para una lámina/infografía de entrenamiento con estos datos:
- Título: ${titulo.trim()}
- Categoría / Grupo muscular: ${categoria || 'General'}
- Nivel: ${nivel || 'Intermedio'}
- Descripción: ${descripcion || 'Rutina de gimnasio'}

Devuelve JSON estricto con:
- poseKey: uno de ["bench_press","squat","deadlift","pullup","plank","cardio","dumbbell","stretch"]
- muscleFocus: texto corto del grupo muscular principal (max 30 chars)
- accentHex: color hex vibrante acorde (ej. "#06b6d4", "#10b981", "#f59e0b", "#ef4444", "#8b5cf6")
- coachTips: arreglo de exactamente 3 consejos técnicos breves y claros para el socio
- visualSummary: resumen motivacional y técnico de 1 frase
- suggestedExercises: arreglo de 3 a 4 ejercicios sugeridos ({ nombre, grupoMuscular, series, repeticiones, descanso })`;

    const interaction = await ai.interactions.create({
      model: 'gemini-4-hydrogen',
      input: prompt,
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            poseKey: {
              type: 'string',
              enum: ['bench_press', 'squat', 'deadlift', 'pullup', 'plank', 'cardio', 'dumbbell', 'stretch'],
            },
            muscleFocus: { type: 'string' },
            accentHex: { type: 'string' },
            coachTips: { type: 'array', items: { type: 'string' } },
            visualSummary: { type: 'string' },
            suggestedExercises: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  nombre: { type: 'string' },
                  grupoMuscular: { type: 'string' },
                  series: { type: 'string' },
                  repeticiones: { type: 'string' },
                  descanso: { type: 'string' },
                },
                required: ['nombre', 'grupoMuscular', 'series', 'repeticiones', 'descanso'],
              },
            },
          },
          required: ['poseKey', 'muscleFocus', 'accentHex', 'coachTips', 'visualSummary', 'suggestedExercises'],
        },
      },
    });

    const textOut = interaction.output_text?.trim() || '{}';
    const parsed = JSON.parse(textOut);
    const validPoses = ['bench_press', 'squat', 'deadlift', 'pullup', 'plank', 'cardio', 'dumbbell', 'stretch'];
    const visualSpec: GymRoutineVisualSpec = {
      poseKey: validPoses.includes(parsed.poseKey) ? parsed.poseKey : inferPose(),
      muscleFocus: String(parsed.muscleFocus || fallbackSpec.muscleFocus).slice(0, 40),
      accentHex: /^#[0-9a-fA-F]{6}$/.test(String(parsed.accentHex || '')) ? parsed.accentHex : '#06b6d4',
      coachTips:
        Array.isArray(parsed.coachTips) && parsed.coachTips.length > 0
          ? parsed.coachTips.slice(0, 4).map((t: unknown) => String(t))
          : fallbackSpec.coachTips,
      visualSummary: String(parsed.visualSummary || fallbackSpec.visualSummary),
    };
    res.json({
      visualSpec,
      suggestedExercises: Array.isArray(parsed.suggestedExercises) ? parsed.suggestedExercises.slice(0, 6) : [],
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Error al generar lámina con Gemini';
    res.status(502).json({ error: message });
  }
});

app.post('/api/gym/save-routine-poster', requireUserAuth, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  if (!isCompanyGymEnabled(companyId) || !isGymStaffUser(req)) {
    res.status(403).json({ error: 'Permisos insuficientes' });
    return;
  }
  const { routineId, imageDataUrl } = req.body as { routineId?: string; imageDataUrl?: string };
  if (!imageDataUrl || typeof imageDataUrl !== 'string') {
    res.status(400).json({ error: 'Imagen requerida' });
    return;
  }
  const match = imageDataUrl.match(/^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/);
  if (!match) {
    res.status(400).json({ error: 'Formato de imagen inválido (usa PNG/JPG/WEBP)' });
    return;
  }
  const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
  const buffer = Buffer.from(match[2], 'base64');
  if (!validateStorageQuota(companyId, buffer.length)) {
    res.status(413).json({ error: 'Límite de almacenamiento excedido' });
    return;
  }

  const uploadsDir = getCompanyUploadsDir(companyId);
  const filename = `gym_poster_${Date.now()}_${Math.floor(Math.random() * 1000)}.${ext}`;
  const fullPath = resolveInside(uploadsDir, filename);
  fs.writeFileSync(fullPath, buffer);
  const url = `/api/uploads/${encodeURIComponent(companyId)}/${encodeURIComponent(filename)}`;

  if (routineId) {
    const p = getCompanyFile(companyId, 'gym/routines.json');
    const routines = loadJson<GymRoutine[]>(p, []);
    const target = routines.find((r) => r.id === routineId);
    if (target) {
      target.imagenes = [...(target.imagenes || []), url];
      saveJson(p, routines);
      broadcastGymState(companyId);
    }
  }

  res.json({ url });
});

// ==========================================
// ACCOUNTING
// ==========================================
app.post('/api/accounting/expenses', requireAdmin, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  const username = req.auth!.username!;
  const { categoria, monto, concepto } = req.body as Partial<AccountingExpense>;
  if (!categoria || !monto || !concepto?.trim()) {
    res.status(400).json({ error: 'Datos de gasto requeridos' });
    return;
  }
  const p = getCompanyFile(companyId, 'logs/contabilidad.json');
  const expenses = loadJson<AccountingExpense[]>(p, []);
  expenses.push({
    id: `${Date.now()}`,
    fecha_hora: formatDateTime12h(new Date()),
    categoria,
    monto: Number(monto),
    concepto: concepto.trim(),
    usuario: username,
  });
  saveJson(p, expenses);
  broadcastToCompany(companyId, 'actualizar_contabilidad', expenses);
  res.json(expenses);
});

app.post('/api/accounting/employee-accounts', requireAdmin, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  const username = req.auth!.username!;
  const { empleado, monto, tipo, concepto } = req.body as {
    empleado: string;
    monto: number;
    tipo: 'Cargo' | 'Abono';
    concepto: string;
  };
  if (!empleado || !monto || !concepto?.trim()) {
    res.status(400).json({ error: 'Datos incompletos' });
    return;
  }
  const p = getCompanyFile(companyId, 'logs/cuentas_empleados.json');
  const accounts = loadJson<AccountLedgerEntry[]>(p, []);
  accounts.push({
    id: `${Date.now()}`,
    fecha_hora: formatDateTime12h(new Date()),
    empleado,
    monto: Number(monto),
    tipo,
    concepto: concepto.trim(),
    usuario: username,
  });
  saveJson(p, accounts);
  broadcastToCompany(companyId, 'actualizar_cuentas_emp', accounts);
  res.json(accounts);
});

// ==========================================
// ADMIN, USERS (WITH GMAIL), BRANDING, MASTER & HELPDESK
// ==========================================
app.get('/api/admin/users', requireAdmin, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  const users = loadCompanyUsers(companyId).map(sanitizeUserPublic);
  res.json(users);
});

app.post('/api/admin/users', requireAdmin, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  const actor = req.auth!.username!;
  const { idOriginal, nombre, password, role, telefono, correo, direccion, modulos } = req.body as {
    idOriginal?: string;
    nombre: string;
    password?: string;
    role: UserRole;
    telefono?: string;
    correo?: string;
    direccion?: string;
    modulos?: UserRecord['modulos'];
  };

  if (!nombre?.trim()) {
    res.status(400).json({ error: 'Nombre de usuario obligatorio' });
    return;
  }

  let assignedRole: UserRole = role || 'user';
  if (assignedRole === 'creador' && companyId !== 'master') {
    assignedRole = 'admin';
  }

  const users = loadCompanyUsers(companyId);
  const comp = loadCompanies().find((c) => c.id === companyId);
  const allowPos = comp ? Boolean(comp.modulos?.punto_venta) : true;
  const allowRest = comp ? Boolean(comp.modulos?.restaurante) : true;
  const allowGym = comp ? Boolean(comp.modulos?.gimnasio || comp.renta?.gimnasio?.activa) : true;

  const clampModulos = (raw?: UserRecord['modulos']): UserRecord['modulos'] => {
    const base: UserRecord['modulos'] = raw || {
      archivos: true,
      punto_venta: allowPos,
      restaurante: allowRest,
      gimnasio: allowGym,
      contabilidad: false,
      configuracion: false,
      ventas: allowPos,
      inventario_compras: allowPos,
      restaurante_meseros: allowRest,
      restaurante_cocina: allowRest,
      restaurante_caja: allowRest,
      gimnasio_coach: allowGym,
      gimnasio_cliente: false,
    };
    const gymCoach = allowGym && Boolean(base.gimnasio_coach);
    const gymClient = allowGym && Boolean(base.gimnasio_cliente) && !gymCoach;
    return {
      ...base,
      punto_venta: allowPos && Boolean(base.punto_venta),
      ventas: allowPos && Boolean(base.ventas ?? base.punto_venta),
      inventario_compras: allowPos && Boolean(base.inventario_compras),
      restaurante: allowRest && Boolean(base.restaurante),
      restaurante_meseros: allowRest && Boolean(base.restaurante_meseros ?? base.restaurante),
      restaurante_cocina: allowRest && Boolean(base.restaurante_cocina ?? base.restaurante),
      restaurante_caja: allowRest && Boolean(base.restaurante_caja ?? base.restaurante),
      gimnasio: allowGym && Boolean(base.gimnasio || gymCoach || gymClient),
      gimnasio_coach: gymCoach,
      gimnasio_cliente: gymClient,
    };
  };

  const existing = idOriginal ? users.find((u) => u.id === idOriginal || u.nombre === idOriginal) : undefined;

  if (existing) {
    existing.nombre = nombre.trim();
    existing.role = assignedRole;
    existing.telefono = telefono ?? existing.telefono ?? '';
    existing.correo = (correo ?? existing.correo ?? '').trim().toLowerCase();
    existing.direccion = direccion ?? existing.direccion ?? '';
    if (modulos) existing.modulos = clampModulos(modulos);
    if (password?.trim()) existing.passwordHash = hashPassword(password.trim());
    saveUser(companyId, existing);
    broadcastToUser(companyId, existing.nombre, 'usuario_actualizado', sanitizeUserPublic(existing));
    const audit = appendAudit(companyId, actor, 'Gestión Usuarios', `Editó perfil/permisos de: ${existing.nombre}`);
    broadcastToCompany(companyId, 'actualizar_auditoria', audit);
  } else {
    if (!password?.trim()) {
      res.status(400).json({ error: 'Contraseña obligatoria para usuario nuevo' });
      return;
    }
    const cleanEmail = (correo || '').trim().toLowerCase();
    if (
      users.some(
        (u) =>
          u.nombre.toLowerCase() === nombre.trim().toLowerCase() ||
          (cleanEmail && u.correo?.toLowerCase() === cleanEmail)
      )
    ) {
      res.status(409).json({ error: 'El nombre o correo Gmail ya pertenece a otro usuario' });
      return;
    }
    const newUser: UserRecord = {
      id: `usr_${Date.now()}`,
      nombre: nombre.trim(),
      correo: cleanEmail,
      passwordHash: hashPassword(password.trim()),
      role: assignedRole,
      telefono: (telefono || '').trim(),
      direccion: (direccion || '').trim(),
      status: 'activo',
      modulos: clampModulos(modulos),
      notas: [],
      prefs: {
        tema: 'dark',
        layout: 'layout-left',
        chat_size: 13,
        formato_hora: '12',
        notif_duration: 10,
        alert_sound: 'alerta_corporativa',
        calendar_sound: 'calendario_campana',
        chat_sound: 'chat_burbuja',
      },
    };
    saveUser(companyId, newUser);
    const audit = appendAudit(companyId, actor, 'Gestión Usuarios', `Creó al usuario: ${newUser.nombre}`);
    broadcastToCompany(companyId, 'actualizar_auditoria', audit);
  }

  const updated = loadCompanyUsers(companyId).filter((u) => u.status !== 'baja');
  broadcastToCompany(
    companyId,
    'usuarios_chat_actualizados',
    updated.map((u) => ({ nombre: u.nombre, correo: u.correo, role: u.role, modulos: u.modulos }))
  );
  res.json(updated.map(sanitizeUserPublic));
});

app.delete('/api/admin/users/:id', requireAdmin, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  const actor = req.auth!.username!;
  const users = loadCompanyUsers(companyId);
  const target = users.find((u) => u.id === req.params.id || u.nombre === req.params.id);
  if (!target) {
    res.status(404).json({ error: 'Usuario no encontrado' });
    return;
  }
  if (target.role === 'creador' || target.id === req.auth?.userId) {
    res.status(400).json({ error: 'No puedes eliminar tu propia cuenta activa ni al Creador General' });
    return;
  }

  deleteUserFile(companyId, target.id || target.nombre);
  const audit = appendAudit(companyId, actor, 'Gestión Usuarios', `Eliminó al usuario: ${target.nombre}`);
  broadcastToCompany(companyId, 'actualizar_auditoria', audit);

  const updated = loadCompanyUsers(companyId).filter((u) => u.status !== 'baja');
  broadcastToCompany(
    companyId,
    'usuarios_chat_actualizados',
    updated.map((u) => ({ nombre: u.nombre, correo: u.correo, role: u.role, modulos: u.modulos }))
  );
  res.json(updated.map(sanitizeUserPublic));
});

app.post('/api/admin/system-config', requireAdmin, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  const body = req.body as SystemConfig;
  const p = getCompanyFile(companyId, 'config/sistema.json');
  const current = loadJson<SystemConfig>(p, {});
  const updated: SystemConfig = { ...current, ...body };
  if (req.auth!.role !== 'creador' || companyId !== 'master') {
    updated.fondo_estacional = current.fondo_estacional;
  }
  saveJson(p, updated);
  broadcastToCompany(companyId, 'sys_actualizado', updated);
  res.json(updated);
});

app.post('/api/admin/renew-internal', requireAdmin, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  const { key } = req.body as { key?: string };
  const cleanKey = (key || '').trim().toUpperCase();
  const companies = loadCompanies();
  const comp = companies.find((c) => c.id === companyId);
  if (!comp) {
    res.status(404).json({ error: 'Empresa no encontrada' });
    return;
  }

  const keys = loadKeys();
  const idx = keys.findIndex((k) => k.key === cleanKey && k.correo === comp.correo.toLowerCase());
  if (idx === -1) {
    res.status(400).json({ error: 'Key inválida o no corresponde a esta empresa' });
    return;
  }
  const foundKey = keys[idx];
  const now = new Date();
  let base = comp.vencimiento ? new Date(`${comp.vencimiento}T00:00:00`) : now;
  if (Number.isNaN(base.getTime()) || base < now) base = now;
  base.setDate(base.getDate() + 30 * Number(foundKey.meses || 1));
  comp.vencimiento = formatDate10(base);
  comp.status = 'activo';
  comp.plan = `${foundKey.meses} Mes(es) (Key)`;
  saveCompanies(companies);
  keys.splice(idx, 1);
  saveKeys(keys);
  res.json({ vencimiento: comp.vencimiento });
});

function sanitizeCompanyList(companies: CompanyRecord[]) {
  return companies.map((c) => ({
    id: c.id,
    nombre: c.nombre,
    rfc: c.rfc,
    fiscal: c.fiscal,
    correo: c.correo,
    almacenaje: c.almacenaje,
    vencimiento: c.vencimiento,
    status: c.status,
    plan: c.plan || (c.id === 'master' ? 'Master Ilimitado' : 'Corporativo'),
    createdViaGoogle: Boolean(c.createdViaGoogle),
    renta: c.renta,
    modulos: c.modulos,
  }));
}

// MASTER SUPERADMIN ENDPOINTS
app.get('/api/master/companies', requireMasterCreator, (_req, res) => {
  res.json(sanitizeCompanyList(loadCompanies()));
});

app.post('/api/master/companies', requireMasterCreator, (req, res) => {
  const { id, nombre, rfc, fiscal, correo, password, almacenaje, vencimiento, status, plan, renta, modulos } = req.body as {
    id?: string;
    nombre: string;
    rfc?: string;
    fiscal?: FiscalData;
    correo: string;
    password?: string;
    almacenaje?: number;
    vencimiento?: string;
    status?: 'activo' | 'inactivo';
    plan?: string;
    renta?: CompanyRecord['renta'];
    modulos?: CompanyRecord['modulos'];
  };
  const cleanEmail = (correo || '').trim().toLowerCase();
  if (!nombre?.trim() || !cleanEmail) {
    res.status(400).json({ error: 'Nombre y correo son obligatorios' });
    return;
  }

  const syncModsWithRenta = (baseMods: CompanyRecord['modulos'], r?: CompanyRecord['renta']): CompanyRecord['modulos'] => {
    if (!r) return baseMods;
    const posAct = Boolean(r.tienda?.activa);
    const restAct = Boolean(r.restaurante?.activa);
    const gymAct = Boolean(r.gimnasio?.activa);
    return {
      ...baseMods,
      punto_venta: posAct,
      ventas: posAct,
      inventario_compras: posAct,
      restaurante: restAct,
      restaurante_meseros: restAct,
      restaurante_cocina: restAct,
      restaurante_caja: restAct,
      gimnasio: gymAct,
      gimnasio_coach: gymAct,
    };
  };

  const companies = loadCompanies();
  const existing = id ? companies.find((c) => c.id === id) : undefined;
  if (existing) {
    if (companies.some((c) => c.correo.toLowerCase() === cleanEmail && c.id !== existing.id)) {
      res.status(409).json({ error: 'El correo ya pertenece a otra empresa' });
      return;
    }
    existing.nombre = nombre.trim();
    existing.rfc = fiscal?.rfc || rfc || existing.rfc;
    if (fiscal) existing.fiscal = fiscal;
    existing.correo = cleanEmail;
    if (password?.trim()) existing.passwordHash = hashPassword(password.trim());
    existing.almacenaje = Number(almacenaje ?? existing.almacenaje ?? 0);
    existing.vencimiento = vencimiento || existing.vencimiento;
    if (status) existing.status = status;
    if (plan) existing.plan = plan;
    if (renta) existing.renta = renta;
    if (modulos) existing.modulos = syncModsWithRenta(modulos, renta || existing.renta);
    else if (renta) existing.modulos = syncModsWithRenta(existing.modulos, renta);
  } else {
    if (!password?.trim()) {
      res.status(400).json({ error: 'Contraseña requerida para empresa nueva' });
      return;
    }
    if (companies.some((c) => c.correo.toLowerCase() === cleanEmail)) {
      res.status(409).json({ error: 'El correo ya está registrado' });
      return;
    }
    const newId = `emp_${Date.now()}`;
    const defaultMods: CompanyRecord['modulos'] = modulos || {
      archivos: true,
      punto_venta: true,
      restaurante: true,
      gimnasio: Boolean(renta?.gimnasio?.activa),
      contabilidad: true,
      configuracion: true,
      ventas: true,
      inventario_compras: true,
    };
    const syncedMods = syncModsWithRenta(defaultMods, renta);
    companies.push({
      id: newId,
      nombre: nombre.trim(),
      rfc: fiscal?.rfc || rfc || 'Pendiente',
      fiscal,
      correo: cleanEmail,
      passwordHash: hashPassword(password.trim()),
      almacenaje: Number(almacenaje || 0),
      vencimiento: vencimiento || '2099-12-31',
      status: status || 'activo',
      plan: plan || 'Corporativo',
      renta,
      modulos: syncedMods,
    });
    getCompanyDir(newId);
    getCompanyUploadsDir(newId);
  }
  saveCompanies(companies);
  if (existing) {
    broadcastToCompany(existing.id, 'compania_actualizada', {
      renta: existing.renta,
      modulos: existing.modulos,
      plan: existing.plan,
      status: existing.status,
      vencimiento: existing.vencimiento,
    });
  }
  res.json(sanitizeCompanyList(companies));
});

// Exclusive subscription approval & time assignment endpoint (ckriecss@gmail.com only)
app.post('/api/master/companies/:id/subscription', requireCkriecsSuperAdmin, (req, res) => {
  const companies = loadCompanies();
  const target = companies.find((c) => c.id === req.params.id);
  if (!target) {
    res.status(404).json({ error: 'Empresa no encontrada' });
    return;
  }
  if (target.id === 'master') {
    res.status(400).json({ error: 'La empresa Master no requiere cambios de vigencia' });
    return;
  }

  const { status, meses, dias, vencimiento, plan, resetFromToday, renta } = req.body as {
    status?: 'activo' | 'inactivo';
    meses?: number;
    dias?: number;
    vencimiento?: string;
    plan?: string;
    resetFromToday?: boolean;
    renta?: CompanyRecord['renta'];
  };

  const now = new Date();
  let baseDate =
    !resetFromToday && target.vencimiento ? new Date(`${target.vencimiento}T00:00:00`) : now;
  if (Number.isNaN(baseDate.getTime()) || baseDate < now) {
    baseDate = now;
  }

  if (vencimiento && /^\d{4}-\d{2}-\d{2}$/.test(vencimiento)) {
    target.vencimiento = vencimiento;
  } else if (meses && Number(meses) > 0) {
    const nextDate = new Date(baseDate.getTime());
    nextDate.setMonth(nextDate.getMonth() + Number(meses));
    target.vencimiento = formatDate10(nextDate);
    target.plan =
      plan ||
      (Number(meses) >= 12
        ? 'Anualidad (12 Meses)'
        : Number(meses) === 6
        ? 'Semestral (6 Meses)'
        : Number(meses) === 3
        ? 'Trimestral (3 Meses)'
        : 'Mensualidad (1 Mes)');
  } else if (dias && Number(dias) > 0) {
    const nextDate = new Date(baseDate.getTime());
    nextDate.setDate(nextDate.getDate() + Number(dias));
    target.vencimiento = formatDate10(nextDate);
    target.plan = plan || `+${Number(dias)} Días`;
  } else if (plan) {
    target.plan = plan;
  }

  if (renta) {
    target.renta = renta;
    const posAct = Boolean(renta.tienda?.activa);
    const restAct = Boolean(renta.restaurante?.activa);
    const gymAct = Boolean(renta.gimnasio?.activa);
    target.modulos = {
      ...target.modulos,
      punto_venta: posAct,
      ventas: posAct,
      inventario_compras: posAct,
      restaurante: restAct,
      restaurante_meseros: restAct,
      restaurante_cocina: restAct,
      restaurante_caja: restAct,
      gimnasio: gymAct,
      gimnasio_coach: gymAct,
    };
  }

  if (status) {
    target.status = status;
  } else if (meses || dias || vencimiento) {
    target.status = 'activo';
  }

  saveCompanies(companies);
  broadcastToCompany(target.id, 'compania_actualizada', {
    renta: target.renta,
    modulos: target.modulos,
    plan: target.plan,
    status: target.status,
    vencimiento: target.vencimiento,
  });
  res.json({
    updated: {
      id: target.id,
      nombre: target.nombre,
      correo: target.correo,
      rfc: target.rfc,
      almacenaje: target.almacenaje,
      vencimiento: target.vencimiento,
      status: target.status,
      plan: target.plan,
      renta: target.renta,
      modulos: target.modulos,
    },
    companies: sanitizeCompanyList(companies),
  });
});

app.delete('/api/master/companies/:id', requireMasterCreator, (req, res) => {
  if (req.params.id === 'master') {
    res.status(400).json({ error: 'No se puede eliminar la empresa Master' });
    return;
  }
  const companies = loadCompanies().filter((c) => c.id !== req.params.id);
  saveCompanies(companies);
  const cdir = getCompanyDir(req.params.id);
  if (fs.existsSync(cdir)) fs.rmSync(cdir, { recursive: true, force: true });
  const udir = getCompanyUploadsDir(req.params.id);
  if (fs.existsSync(udir)) fs.rmSync(udir, { recursive: true, force: true });
  res.json({ ok: true });
});

app.post('/api/master/generate-key', requireMasterCreator, (req, res) => {
  const { correo, meses } = req.body as { correo?: string; meses?: number };
  const cleanEmail = (correo || '').trim().toLowerCase();
  if (!cleanEmail || !meses || meses < 1) {
    res.status(400).json({ error: 'Correo y meses válidos requeridos' });
    return;
  }
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  const groups: string[] = [];
  for (let g = 0; g < 6; g++) {
    let seg = '';
    for (let i = 0; i < 4; i++) {
      seg += chars[crypto.randomInt(chars.length)];
    }
    groups.push(seg);
  }
  const key = groups.join('-');
  const keys = loadKeys();
  keys.push({
    key,
    correo: cleanEmail,
    meses: Number(meses),
    fecha_generacion: formatDateTime12h(new Date()),
  });
  saveKeys(keys);
  res.json({ key });
});

// ==========================================
// SYSTEM UPDATES & AUTO-DEPLOY (CREATOR ONLY)
// ==========================================
const ALLOWED_RELEASE_EXT = new Set(['.apk', '.exe', '.zip']);
const RELEASE_ID_REGEX = /^rel_[a-zA-Z0-9_-]{6,64}$/;

const releaseStorage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    try {
      ensureReleaseDirs();
      cb(null, RELEASES_TMP_DIR);
    } catch (err) {
      cb(err as Error, RELEASES_TMP_DIR);
    }
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const safeExt = ALLOWED_RELEASE_EXT.has(ext) ? ext : '.bin';
    const token = crypto.randomBytes(8).toString('hex');
    cb(null, `upload_${Date.now()}_${token}${safeExt}`);
  },
});

const releaseMulter = multer({
  storage: releaseStorage,
  limits: { fileSize: MAX_RELEASE_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (!ALLOWED_RELEASE_EXT.has(ext)) {
      cb(new Error('Formato no permitido. Solo se aceptan .apk (Android), .exe (Windows) o .zip (paquete web).'));
      return;
    }
    cb(null, true);
  },
});

function handleReleaseUpload(req: AuthedRequest, res: express.Response, next: express.NextFunction): void {
  releaseMulter.single('file')(req, res, (err: unknown) => {
    if (!err) {
      next();
      return;
    }
    const e = err as { code?: string; message?: string };
    if (e.code === 'LIMIT_FILE_SIZE') {
      res.status(413).json({
        error: `El archivo supera el límite permitido de ${Math.round(MAX_RELEASE_BYTES / (1024 * 1024))} MB.`,
      });
      return;
    }
    res.status(400).json({ error: e.message || 'No se pudo recibir el archivo de actualización.' });
  });
}

let cachedStaticDist: { dir: string; handler: express.RequestHandler } | null = null;
function invalidateStaticDistCache(): void {
  cachedStaticDist = null;
}

function buildPublicLatestPayload() {
  const manifest = loadReleasesManifest();
  const findActive = (platform: ReleasePlatform) => {
    const id = manifest.active[platform];
    if (!id) return null;
    const rec = manifest.releases.find((r) => r.id === id && r.platform === platform);
    if (!rec) return null;
    try {
      const diskPath = resolveInside(RELEASES_DIR, path.basename(rec.fileName));
      if (!fs.existsSync(diskPath)) return null;
    } catch {
      return null;
    }
    return toPublicRelease(rec);
  };
  const activeWeb = getActiveWebDistDir();
  return {
    serverVersion: getAppPackageVersion(),
    activeWebVersion: activeWeb.version,
    activeWebReleaseId: activeWeb.releaseId,
    updatedAt: manifest.updatedAt,
    settings: manifest.settings,
    latest: {
      windows: findActive('windows'),
      android: findActive('android'),
      web: findActive('web'),
    },
  };
}

function activateReleaseRecord(
  manifest: ReturnType<typeof loadReleasesManifest>,
  target: SystemReleaseRecord
): void {
  if (target.platform === 'web') {
    const zipPath = resolveInside(RELEASES_DIR, path.basename(target.fileName));
    if (!fs.existsSync(zipPath)) {
      throw new Error('El archivo ZIP de esta versión ya no existe en el servidor.');
    }
    extractWebBundleToDir(zipPath, target.id);
    invalidateStaticDistCache();
  }
  const nowIso = new Date().toISOString();
  for (const r of manifest.releases) {
    if (r.platform === target.platform && r.id !== target.id && r.status === 'active') {
      r.status = 'archived';
    }
  }
  target.status = 'active';
  target.publishedAt = target.publishedAt || nowIso;
  manifest.active[target.platform] = target.id;
}

app.get('/api/updates/latest', (req, res) => {
  const payload = buildPublicLatestPayload();
  const auth = verifyToken(extractBearerToken(req));
  const canManage = Boolean(
    auth &&
      auth.type === 'user' &&
      auth.companyId === 'master' &&
      auth.role === 'creador' &&
      isCreatorEmail(auth.email)
  );
  res.setHeader('Cache-Control', 'no-store');
  res.json({ ...payload, canManage });
});

app.get('/api/updates/releases', requireCkriecsSuperAdmin, (_req, res) => {
  const manifest = loadReleasesManifest();
  const activeWeb = getActiveWebDistDir();
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    serverVersion: getAppPackageVersion(),
    isProduction: process.env.NODE_ENV === 'production',
    activeWebVersion: activeWeb.version,
    activeWebReleaseId: activeWeb.releaseId,
    maxUploadMb: Math.round(MAX_RELEASE_BYTES / (1024 * 1024)),
    connectedClients: wss.clients.size,
    manifest,
  });
});

app.post(
  '/api/updates/upload',
  requireCkriecsSuperAdmin,
  handleReleaseUpload,
  async (req: AuthedRequest, res) => {
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'Selecciona un archivo .apk, .exe o .zip para subir.' });
      return;
    }
    const tmpPath = file.path;
    const cleanupTmp = () => {
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {
        // Ignore cleanup failure
      }
    };

    try {
      const originalName = path.basename(file.originalname || 'actualizacion');
      const scan = scanReleasePackage(tmpPath, originalName);
      const sha256 = await computeFileSha256(tmpPath);

      const body = (req.body || {}) as {
        version?: string;
        versionCode?: string;
        notes?: string;
        variant?: string;
        mandatory?: string | boolean;
        publishNow?: string | boolean;
      };

      const manualVersion = normalizeVersion(body.version);
      const finalVersion = manualVersion || scan.detectedVersion || '';
      if (!finalVersion) {
        cleanupTmp();
        res.status(400).json({
          error:
            'No se pudo detectar automáticamente la versión dentro del archivo. Escribe la versión (ej. 3.1.0) e inténtalo de nuevo.',
          scan,
        });
        return;
      }

      const parsedCode = body.versionCode ? parseInt(String(body.versionCode), 10) : NaN;
      const finalVersionCode =
        Number.isFinite(parsedCode) && parsedCode > 0
          ? parsedCode
          : scan.detectedVersionCode && !manualVersion
          ? scan.detectedVersionCode
          : versionToCode(finalVersion);

      const allowedVariants: ReleaseVariant[] =
        scan.detectedPlatform === 'windows'
          ? ['setup', 'portable']
          : scan.detectedPlatform === 'android'
          ? ['apk']
          : ['web-bundle'];
      const requestedVariant = body.variant as ReleaseVariant | undefined;
      const finalVariant: ReleaseVariant =
        requestedVariant && allowedVariants.includes(requestedVariant)
          ? requestedVariant
          : scan.detectedVariant;

      const mandatory = body.mandatory === true || body.mandatory === 'true' || body.mandatory === '1';
      const publishNow =
        body.publishNow === undefined ||
        body.publishNow === true ||
        body.publishNow === 'true' ||
        body.publishNow === '1';
      const notes = String(body.notes || '').trim().slice(0, 2000);

      const manifest = loadReleasesManifest();
      const prevActiveId = manifest.active[scan.detectedPlatform];
      const prevActive = prevActiveId
        ? manifest.releases.find((r) => r.id === prevActiveId)
        : undefined;
      if (prevActive && compareVersions(finalVersion, prevActive.version) <= 0) {
        scan.warnings.push(
          `La versión subida (v${finalVersion}) no es mayor que la activa actual (v${prevActive.version}). Los equipos que ya tengan v${prevActive.version} no se degradarán salvo que actives permitir downgrade.`
        );
      }

      ensureReleaseDirs();
      const releaseId = `rel_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
      const ext = path.extname(originalName).toLowerCase();
      const safeFileName = `${releaseId}_${sanitizeIdentifier(path.basename(originalName, ext)).slice(0, 40)}${ext}`;
      const finalPath = resolveInside(RELEASES_DIR, safeFileName);
      try {
        fs.renameSync(tmpPath, finalPath);
      } catch {
        fs.copyFileSync(tmpPath, finalPath);
        cleanupTmp();
      }

      const record: SystemReleaseRecord = {
        id: releaseId,
        platform: scan.detectedPlatform,
        variant: finalVariant,
        version: finalVersion,
        versionCode: finalVersionCode,
        fileName: safeFileName,
        originalName,
        sizeBytes: file.size,
        sha256,
        notes,
        mandatory,
        status: 'draft',
        uploadedBy: req.auth?.username || req.auth?.email || 'Creador',
        uploadedAt: new Date().toISOString(),
        publishedAt: null,
        downloadCount: 0,
        scan,
      };

      manifest.releases.unshift(record);
      if (publishNow) {
        activateReleaseRecord(manifest, record);
      }
      saveReleasesManifest(manifest);

      const audit = appendAudit(
        'master',
        record.uploadedBy,
        publishNow ? 'ACTUALIZACION_PUBLICADA' : 'ACTUALIZACION_SUBIDA',
        `${record.platform.toUpperCase()} v${record.version} (${originalName}, ${(file.size / (1024 * 1024)).toFixed(1)} MB) · SHA-256 ${sha256.slice(0, 12)}`
      );
      broadcastToCompany('master', 'actualizar_auditoria', audit);

      if (publishNow) {
        const latestPayload = buildPublicLatestPayload();
        broadcastToAll('sistema_actualizacion_disponible', {
          ...latestPayload,
          triggeredPlatform: record.platform,
          triggeredRelease: toPublicRelease(record),
        });
      }

      const activeWeb = getActiveWebDistDir();
      res.status(201).json({
        release: record,
        manifest,
        activeWebVersion: activeWeb.version,
        activeWebReleaseId: activeWeb.releaseId,
        notifiedClients: publishNow ? wss.clients.size : 0,
      });
    } catch (err) {
      cleanupTmp();
      res.status(400).json({ error: (err as Error).message || 'El archivo no pasó el escaneo automático.' });
    }
  }
);

app.post('/api/updates/:id/activate', requireCkriecsSuperAdmin, (req: AuthedRequest, res) => {
  const id = String(req.params.id || '');
  if (!RELEASE_ID_REGEX.test(id)) {
    res.status(400).json({ error: 'Identificador de versión inválido.' });
    return;
  }
  const manifest = loadReleasesManifest();
  const target = manifest.releases.find((r) => r.id === id);
  if (!target) {
    res.status(404).json({ error: 'Versión no encontrada.' });
    return;
  }
  try {
    activateReleaseRecord(manifest, target);
    saveReleasesManifest(manifest);
    const audit = appendAudit(
      'master',
      req.auth?.username || 'Creador',
      'ACTUALIZACION_ACTIVADA',
      `${target.platform.toUpperCase()} v${target.version} activada como versión vigente`
    );
    broadcastToCompany('master', 'actualizar_auditoria', audit);
    const latestPayload = buildPublicLatestPayload();
    broadcastToAll('sistema_actualizacion_disponible', {
      ...latestPayload,
      triggeredPlatform: target.platform,
      triggeredRelease: toPublicRelease(target),
    });
    const activeWeb = getActiveWebDistDir();
    res.json({
      ok: true,
      release: target,
      manifest,
      activeWebVersion: activeWeb.version,
      activeWebReleaseId: activeWeb.releaseId,
      notifiedClients: wss.clients.size,
    });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message || 'No se pudo activar la versión.' });
  }
});

app.post('/api/updates/:id/rescan', requireCkriecsSuperAdmin, async (req, res) => {
  const id = String(req.params.id || '');
  if (!RELEASE_ID_REGEX.test(id)) {
    res.status(400).json({ error: 'Identificador de versión inválido.' });
    return;
  }
  const manifest = loadReleasesManifest();
  const target = manifest.releases.find((r) => r.id === id);
  if (!target) {
    res.status(404).json({ error: 'Versión no encontrada.' });
    return;
  }
  try {
    const diskPath = resolveInside(RELEASES_DIR, path.basename(target.fileName));
    if (!fs.existsSync(diskPath)) {
      res.status(404).json({ error: 'El archivo ya no existe en disco.' });
      return;
    }
    const freshHash = await computeFileSha256(diskPath);
    const integrityOk = freshHash === target.sha256;
    const scan = scanReleasePackage(diskPath, target.originalName);
    scan.checks.unshift({
      label: 'Integridad SHA-256',
      ok: integrityOk,
      detail: integrityOk
        ? `Coincide (${freshHash.slice(0, 16)}…)`
        : '¡El archivo cambió en disco respecto al hash original!',
    });
    if (!integrityOk) {
      scan.valid = false;
      scan.warnings.unshift('Alerta: el hash SHA-256 en disco no coincide con el registrado al subir.');
    }
    target.scan = scan;
    saveReleasesManifest(manifest);
    res.json({ ok: integrityOk, integrityOk, release: target, manifest });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message || 'Error al re-escanear el paquete.' });
  }
});

app.patch('/api/updates/:id', requireCkriecsSuperAdmin, (req, res) => {
  const id = String(req.params.id || '');
  if (!RELEASE_ID_REGEX.test(id)) {
    res.status(400).json({ error: 'Identificador de versión inválido.' });
    return;
  }
  const manifest = loadReleasesManifest();
  const target = manifest.releases.find((r) => r.id === id);
  if (!target) {
    res.status(404).json({ error: 'Versión no encontrada.' });
    return;
  }
  const body = (req.body || {}) as { notes?: string; mandatory?: boolean; version?: string };
  if (typeof body.notes === 'string') target.notes = body.notes.trim().slice(0, 2000);
  if (typeof body.mandatory === 'boolean') target.mandatory = body.mandatory;
  if (typeof body.version === 'string' && normalizeVersion(body.version)) {
    target.version = normalizeVersion(body.version);
    target.versionCode = versionToCode(target.version);
  }
  saveReleasesManifest(manifest);
  res.json({ ok: true, release: target, manifest });
});

app.delete('/api/updates/:id', requireCkriecsSuperAdmin, (req: AuthedRequest, res) => {
  const id = String(req.params.id || '');
  if (!RELEASE_ID_REGEX.test(id)) {
    res.status(400).json({ error: 'Identificador de versión inválido.' });
    return;
  }
  const manifest = loadReleasesManifest();
  const idx = manifest.releases.findIndex((r) => r.id === id);
  if (idx === -1) {
    res.status(404).json({ error: 'Versión no encontrada.' });
    return;
  }
  const [removed] = manifest.releases.splice(idx, 1);
  if (manifest.active[removed.platform] === removed.id) {
    manifest.active[removed.platform] = null;
    if (removed.platform === 'web') invalidateStaticDistCache();
  }
  try {
    const diskPath = resolveInside(RELEASES_DIR, path.basename(removed.fileName));
    if (fs.existsSync(diskPath)) fs.unlinkSync(diskPath);
  } catch {
    // Ignore file removal error
  }
  if (removed.platform === 'web') {
    try {
      const webDir = resolveInside(WEB_RELEASES_DIR, sanitizeIdentifier(removed.id));
      if (fs.existsSync(webDir)) fs.rmSync(webDir, { recursive: true, force: true });
    } catch {
      // Ignore web dir cleanup error
    }
  }
  saveReleasesManifest(manifest);
  const audit = appendAudit(
    'master',
    req.auth?.username || 'Creador',
    'ACTUALIZACION_ELIMINADA',
    `${removed.platform.toUpperCase()} v${removed.version} (${removed.originalName})`
  );
  broadcastToCompany('master', 'actualizar_auditoria', audit);
  const activeWeb = getActiveWebDistDir();
  res.json({
    ok: true,
    manifest,
    activeWebVersion: activeWeb.version,
    activeWebReleaseId: activeWeb.releaseId,
  });
});

app.post('/api/updates/web/rollback-base', requireCkriecsSuperAdmin, (req: AuthedRequest, res) => {
  const manifest = loadReleasesManifest();
  manifest.active.web = null;
  for (const r of manifest.releases) {
    if (r.platform === 'web' && r.status === 'active') {
      r.status = 'archived';
    }
  }
  saveReleasesManifest(manifest);
  invalidateStaticDistCache();
  const audit = appendAudit(
    'master',
    req.auth?.username || 'Creador',
    'WEB_RESTAURADA_BASE',
    `Interfaz web restaurada a la versión base v${getAppPackageVersion()}`
  );
  broadcastToCompany('master', 'actualizar_auditoria', audit);
  broadcastToAll('sistema_actualizacion_disponible', {
    ...buildPublicLatestPayload(),
    triggeredPlatform: 'web',
    triggeredRelease: null,
  });
  res.json({
    ok: true,
    manifest,
    activeWebVersion: null,
    activeWebReleaseId: null,
  });
});

app.patch('/api/updates/settings', requireCkriecsSuperAdmin, (req, res) => {
  const body = (req.body || {}) as Partial<{
    autoCheckIntervalMinutes: number;
    autoApplyDesktop: boolean;
    autoPromptAndroid: boolean;
    autoReloadWeb: boolean;
    allowDowngrade: boolean;
  }>;
  const manifest = loadReleasesManifest();
  if (body.autoCheckIntervalMinutes !== undefined) {
    const mins = Math.round(Number(body.autoCheckIntervalMinutes));
    if (Number.isFinite(mins) && mins >= 1 && mins <= 1440) {
      manifest.settings.autoCheckIntervalMinutes = mins;
    }
  }
  if (typeof body.autoApplyDesktop === 'boolean') manifest.settings.autoApplyDesktop = body.autoApplyDesktop;
  if (typeof body.autoPromptAndroid === 'boolean') manifest.settings.autoPromptAndroid = body.autoPromptAndroid;
  if (typeof body.autoReloadWeb === 'boolean') manifest.settings.autoReloadWeb = body.autoReloadWeb;
  if (typeof body.allowDowngrade === 'boolean') manifest.settings.allowDowngrade = body.allowDowngrade;
  saveReleasesManifest(manifest);
  broadcastToAll('sistema_actualizacion_disponible', buildPublicLatestPayload());
  res.json({ ok: true, settings: manifest.settings, manifest });
});

app.get('/api/updates/download/:id', (req, res) => {
  try {
    const id = String(req.params.id || '');
    if (!RELEASE_ID_REGEX.test(id)) {
      res.status(400).json({ error: 'Identificador de descarga inválido.' });
      return;
    }
    const manifest = loadReleasesManifest();
    const rec = manifest.releases.find((r) => r.id === id);
    if (!rec) {
      res.status(404).json({ error: 'Actualización no encontrada.' });
      return;
    }
    if (rec.status === 'draft') {
      const auth = verifyToken(extractBearerToken(req));
      const isCreator = Boolean(
        auth &&
          auth.type === 'user' &&
          auth.companyId === 'master' &&
          auth.role === 'creador' &&
          isCreatorEmail(auth.email)
      );
      if (!isCreator) {
        res.status(403).json({ error: 'Esta versión aún es un borrador.' });
        return;
      }
    }
    const diskPath = resolveInside(RELEASES_DIR, path.basename(rec.fileName));
    if (!fs.existsSync(diskPath)) {
      res.status(404).json({ error: 'Archivo de actualización no disponible en disco.' });
      return;
    }
    const stat = fs.statSync(diskPath);
    const ext = path.extname(rec.originalName).toLowerCase();
    const safeDownloadName = sanitizeIdentifier(rec.originalName) || `CISTek-ERP-${rec.version}${ext}`;
    const mime =
      ext === '.apk'
        ? 'application/vnd.android.package-archive'
        : ext === '.exe'
        ? 'application/vnd.microsoft.portable-executable'
        : 'application/zip';

    rec.downloadCount = (rec.downloadCount || 0) + 1;
    try {
      saveReleasesManifest(manifest);
    } catch {
      // Non-fatal download counter failure
    }

    res.setHeader('Content-Type', mime);
    res.setHeader('Content-Length', String(stat.size));
    res.setHeader('Content-Disposition', `attachment; filename="${safeDownloadName}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Cistek-Sha256', rec.sha256);
    res.setHeader('Cache-Control', 'no-store');
    const stream = fs.createReadStream(diskPath);
    stream.on('error', () => {
      if (!res.headersSent) res.status(500).end();
      else res.end();
    });
    res.on('close', () => {
      if (!stream.destroyed) stream.destroy();
    });
    stream.pipe(res);
  } catch {
    res.status(400).json({ error: 'Solicitud de descarga inválida.' });
  }
});

// HELPDESK
app.post('/api/helpdesk', requireUserAuth, (req: AuthedRequest, res) => {
  const companyId = req.auth!.companyId;
  const username = req.auth!.username!;
  const { asunto } = req.body as { asunto?: string };
  if (!asunto?.trim()) {
    res.status(400).json({ error: 'Describe el problema' });
    return;
  }
  const comp = loadCompanies().find((c) => c.id === companyId);
  const tickets = loadHelpdesk();
  const ticket: HelpdeskTicket = {
    id: `tkt_${Date.now()}`,
    empresaId: companyId,
    empresa: comp?.nombre || companyId,
    usuario: username,
    asunto: asunto.trim(),
    fecha_hora: formatDateTime12h(new Date()),
    estado: 'Abierto',
  };
  tickets.push(ticket);
  saveHelpdesk(tickets);
  broadcastToCompany('master', 'actualizar_helpdesk', tickets);
  res.json(ticket);
});

app.patch('/api/helpdesk/:id', requireUserAuth, (req: AuthedRequest, res) => {
  const username = req.auth!.username!;
  const { estado } = req.body as { estado: HelpdeskTicket['estado'] };
  const tickets = loadHelpdesk();
  const t = tickets.find((x) => x.id === req.params.id);
  if (t) {
    if (estado === 'En Proceso' && req.auth!.companyId === 'master') {
      t.estado = 'En Proceso';
      t.atendido_por = username;
    } else if (estado === 'Resuelto') {
      t.estado = 'Resuelto';
      t.fecha_cierre = formatDateTime12h(new Date());
    }
    saveHelpdesk(tickets);
    broadcastToCompany('master', 'actualizar_helpdesk', tickets);
  }
  res.json(tickets);
});

// ==========================================
// CALENDAR REAL-TIME ALARM WATCHER
// ==========================================
setInterval(() => {
  try {
    const now = new Date();
    const todayPrefix = formatDate10(now);
    const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    const currentKey = `${todayPrefix} ${hhmm}`;
    const companies = loadCompanies();
    for (const comp of companies) {
      const calPath = getCompanyFile(comp.id, 'scheduled/prog.json');
      if (!fs.existsSync(calPath)) continue;
      const events = loadJson<CalendarEvent[]>(calPath, []);
      let changed = false;
      for (const ev of events) {
        if (!ev.completada && !ev.notificado && ev.fecha_hora && ev.fecha_hora.slice(0, 16) === currentKey) {
          ev.notificado = true;
          changed = true;
          broadcastCalendarAlarmFiltered(comp.id, ev);
        }
      }
      if (changed) {
        saveJson(calPath, events);
        broadcastCalendarFiltered(comp.id, events);
      }
    }
  } catch {
    // Keep calendar scheduler resilient
  }
}, 15_000);

// ==========================================
// VITE / STATIC SPA SERVING
// ==========================================
async function start() {
  if (process.env.NODE_ENV !== 'production') {
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: { server },
        hmr: hmrDisabled ? false : true,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use('/api', (_req, res) => {
      res.status(404).json({ error: 'Ruta API no encontrada' });
    });
    const getStaticHandler = () => {
      const { dir } = getActiveWebDistDir();
      if (!cachedStaticDist || cachedStaticDist.dir !== dir) {
        cachedStaticDist = {
          dir,
          handler: express.static(dir, {
            setHeaders: (res, filePath) => {
              if (filePath.endsWith('index.html') || filePath.endsWith('sw.js')) {
                res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
              }
            },
          }),
        };
      }
      return cachedStaticDist;
    };
    app.use((req, res, next) => {
      getStaticHandler().handler(req, res, next);
    });
    app.get('*', (_req, res) => {
      const { dir } = getStaticHandler();
      const indexPath = path.join(dir, 'index.html');
      if (fs.existsSync(indexPath)) {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.sendFile(indexPath);
      } else {
        res.status(503).send('Aplicación no compilada. Ejecuta npm run build.');
      }
    });
  }

  const PORT = Number(process.env.PORT || 3000);
  const useDualStack = process.env.CISTEK_DUAL_STACK === '1';

  const startLanDiscoveryResponder = (httpPort: number) => {
    if (
      process.env.CISTEK_DISABLE_DISCOVERY === '1' ||
      process.env.K_SERVICE ||
      process.env.RENDER ||
      process.env.RAILWAY_ENVIRONMENT
    ) {
      return;
    }
    try {
      const DISCOVERY_PORT = 41234;
      const udp = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      udp.on('error', () => {
        try {
          udp.close();
        } catch {
          // Ignore close error
        }
      });
      udp.on('message', (msg, rinfo) => {
        if (msg.length > 64) return;
        if (msg.toString('utf8').trim() !== 'CISTEK_ERP_DISCOVER') return;
        try {
          const nets = os.networkInterfaces();
          const lanUrls: string[] = [];
          for (const name of Object.keys(nets)) {
            for (const net of nets[name] || []) {
              if (net.family === 'IPv4' && !net.internal && !net.address.startsWith('169.254.')) {
                lanUrls.push(`http://${net.address}:${httpPort}`);
              }
            }
          }
          const reply = Buffer.from(
            JSON.stringify({
              app: 'cistek-erp',
              port: httpPort,
              host: os.hostname().slice(0, 64),
              version: getAppPackageVersion(),
              lanUrls: lanUrls.slice(0, 6),
            }),
            'utf8'
          );
          udp.send(reply, 0, reply.length, rinfo.port, rinfo.address);
        } catch {
          // Ignore transient UDP send error
        }
      });
      udp.bind(DISCOVERY_PORT, '0.0.0.0', () => {
        try {
          udp.setBroadcast(true);
          udp.unref();
        } catch {
          // Ignore
        }
      });
    } catch {
      // LAN discovery is optional; never block HTTP server
    }
  };

  const onListening = () => {
    console.log(`CISTek ERP servidor escuchando en http://0.0.0.0:${PORT}`);
    startLanDiscoveryResponder(PORT);
  };

  if (useDualStack) {
    const onInitialError = (err: NodeJS.ErrnoException) => {
      if (err.code === 'EAFNOSUPPORT' || err.code === 'EADDRNOTAVAIL' || err.code === 'EINVAL') {
        server.off('error', onInitialError);
        server.on('error', (fatalErr) => {
          console.error('Error en servidor HTTP:', fatalErr);
          process.exit(1);
        });
        server.listen(PORT, '0.0.0.0', onListening);
        return;
      }
      console.error('Error en servidor HTTP:', err);
      process.exit(1);
    };
    server.once('error', onInitialError);
    server.listen({ port: PORT, host: '::', ipv6Only: false }, () => {
      server.off('error', onInitialError);
      server.on('error', (fatalErr) => {
        console.error('Error en servidor HTTP:', fatalErr);
        process.exit(1);
      });
      onListening();
    });
  } else {
    server.on('error', (err) => {
      console.error('Error en servidor HTTP:', err);
      process.exit(1);
    });
    server.listen(PORT, '0.0.0.0', onListening);
  }
}

start().catch((err) => {
  console.error('Error fatal al iniciar CISTek ERP:', err);
  process.exit(1);
});
