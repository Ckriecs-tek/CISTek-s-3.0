import { Capacitor, registerPlugin } from '@capacitor/core';

const SERVER_URL_STORAGE_KEY = 'cistek_sync_server_url';

export function normalizeBaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `http://${trimmed}`;
}

export function isNativeCapacitorApp(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function isElectronApp(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean((window as unknown as { cistekDesktop?: { isDesktop?: boolean } }).cistekDesktop?.isDesktop)
  );
}

export function isNativeCapacitorLocalOrigin(): boolean {
  if (!isNativeCapacitorApp()) return false;
  if (getCustomServerBaseUrl()) return false;
  if (typeof window === 'undefined') return true;
  const host = window.location.hostname.toLowerCase();
  return host === 'localhost' || host === '127.0.0.1' || host === '';
}

export function getCustomServerBaseUrl(): string {
  try {
    const stored = localStorage.getItem(SERVER_URL_STORAGE_KEY);
    if (stored && stored.trim()) {
      return normalizeBaseUrl(stored);
    }
  } catch {
    // Ignore storage restriction
  }
  const envUrl =
    (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_API_URL || '';
  return envUrl ? normalizeBaseUrl(envUrl) : '';
}

export function setCustomServerBaseUrl(url: string | null): void {
  try {
    if (!url || !url.trim()) {
      localStorage.removeItem(SERVER_URL_STORAGE_KEY);
    } else {
      localStorage.setItem(SERVER_URL_STORAGE_KEY, normalizeBaseUrl(url));
    }
  } catch {
    // Ignore storage restriction
  }
}

export function getEffectiveServerOrigin(): string {
  const custom = getCustomServerBaseUrl();
  if (custom) return custom;
  if (typeof window !== 'undefined' && /^https?:$/i.test(window.location.protocol)) {
    return window.location.origin;
  }
  return 'http://127.0.0.1:3000';
}

export function buildApiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  const custom = getCustomServerBaseUrl();
  if (custom) {
    return `${custom}${cleanPath}`;
  }
  if (typeof window !== 'undefined' && /^https?:$/i.test(window.location.protocol)) {
    return cleanPath;
  }
  return `http://127.0.0.1:3000${cleanPath}`;
}

export function buildWsUrl(token: string): string {
  const origin = getEffectiveServerOrigin();
  const parsed = new URL(origin);
  const wsProto = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${wsProto}//${parsed.host}/ws?token=${encodeURIComponent(token)}`;
}

export function isNgrokUrl(rawUrl: string): boolean {
  try {
    const base =
      typeof window !== 'undefined' && /^https?:$/i.test(window.location.protocol)
        ? window.location.origin
        : getEffectiveServerOrigin();
    const host = new URL(rawUrl, base).hostname.toLowerCase();
    return (
      host.endsWith('.ngrok-free.dev') ||
      host.endsWith('.ngrok-free.app') ||
      host.endsWith('.ngrok.dev') ||
      host.endsWith('.ngrok.app') ||
      host.endsWith('.ngrok.io')
    );
  } catch {
    return false;
  }
}

export function getTunnelHeaders(rawUrl: string): Record<string, string> {
  return isNgrokUrl(rawUrl) ? { 'ngrok-skip-browser-warning': 'true' } : {};
}

export interface ServerTestResult {
  ok: boolean;
  origin: string;
  lanUrls: string[];
  host?: string;
  error?: string;
}

export interface DiscoveredServer {
  url: string;
  host: string;
  version: string;
  isSelf?: boolean;
}

interface CistekDiscoveryPlugin {
  discoverServers(options?: { timeoutMs?: number }): Promise<{ servers?: DiscoveredServer[] }>;
}

const CistekDiscovery = registerPlugin<CistekDiscoveryPlugin>('CistekDiscovery');

export function canAutoDiscoverLan(): boolean {
  if (isNativeCapacitorApp()) return true;
  if (isElectronApp()) {
    const bridge = (
      window as unknown as {
        cistekDesktop?: { discoverServers?: (timeoutMs?: number) => Promise<DiscoveredServer[]> };
      }
    ).cistekDesktop;
    return typeof bridge?.discoverServers === 'function';
  }
  return false;
}

function sanitizeDiscoveredServers(items: unknown): DiscoveredServer[] {
  if (!Array.isArray(items)) return [];
  const seen = new Set<string>();
  const result: DiscoveredServer[] = [];
  for (const entry of items) {
    if (!entry || typeof entry !== 'object') continue;
    const raw = entry as Record<string, unknown>;
    const rawUrl = typeof raw.url === 'string' ? normalizeBaseUrl(raw.url) : '';
    if (!rawUrl) continue;
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
      if (!/^https?:$/i.test(parsed.protocol)) continue;
    } catch {
      continue;
    }
    if (seen.has(parsed.origin)) continue;
    seen.add(parsed.origin);
    const host =
      typeof raw.host === 'string' && raw.host.trim()
        ? raw.host.trim().slice(0, 64)
        : parsed.hostname;
    const version =
      typeof raw.version === 'string' && raw.version.trim()
        ? raw.version.trim().slice(0, 24)
        : '3.0.0';
    result.push({
      url: parsed.origin,
      host,
      version,
      isSelf: Boolean(raw.isSelf),
    });
  }
  return result;
}

export async function discoverLanServers(timeoutMs = 1800): Promise<DiscoveredServer[]> {
  const clampedMs = Math.max(700, Math.min(4000, Number(timeoutMs) || 1800));
  try {
    if (isNativeCapacitorApp()) {
      const res = await CistekDiscovery.discoverServers({ timeoutMs: clampedMs });
      return sanitizeDiscoveredServers(res?.servers);
    }
    if (isElectronApp()) {
      const bridge = (
        window as unknown as {
          cistekDesktop?: { discoverServers?: (ms?: number) => Promise<DiscoveredServer[]> };
        }
      ).cistekDesktop;
      if (typeof bridge?.discoverServers === 'function') {
        const res = await bridge.discoverServers(clampedMs);
        return sanitizeDiscoveredServers(res);
      }
    }
  } catch {
    // Ignore discovery failure; caller displays manual IP option
  }
  return [];
}

export async function testServerConnection(rawUrl: string, timeoutMs = 8000): Promise<ServerTestResult> {
  const normalized = normalizeBaseUrl(rawUrl);
  const origin =
    normalized ||
    (typeof window !== 'undefined' && /^https?:$/i.test(window.location.protocol)
      ? window.location.origin
      : 'http://127.0.0.1:3000');

  let parsed: URL;
  try {
    parsed = new URL(origin);
    if (!/^https?:$/i.test(parsed.protocol)) {
      throw new Error('Protocolo inválido');
    }
  } catch {
    return {
      ok: false,
      origin,
      lanUrls: [],
      error: 'Dirección inválida. Usa un formato como http://192.168.1.50:3000 o https://tu-erp.com',
    };
  }

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${parsed.origin}/api/server-info`, {
      method: 'GET',
      headers: { Accept: 'application/json', ...getTunnelHeaders(parsed.origin) },
      signal: controller.signal,
    });
    const contentType = res.headers.get('content-type') || '';
    if (!res.ok || !contentType.includes('application/json')) {
      return {
        ok: false,
        origin: parsed.origin,
        lanUrls: [],
        error: `No se encontró un servidor CISTek ERP en ${parsed.origin}. Verifica la IP, el puerto 3000 o la URL HTTPS.`,
      };
    }
    const data = (await res.json()) as { ok?: boolean; lanUrls?: string[]; host?: string };
    if (!data || data.ok !== true) {
      return {
        ok: false,
        origin: parsed.origin,
        lanUrls: [],
        error: `El equipo en ${parsed.origin} no respondió como servidor CISTek ERP.`,
      };
    }
    return {
      ok: true,
      origin: parsed.origin,
      lanUrls: Array.isArray(data.lanUrls) ? data.lanUrls : [],
      host: typeof data.host === 'string' ? data.host : undefined,
    };
  } catch (err) {
    const isAbort = err instanceof DOMException && err.name === 'AbortError';
    return {
      ok: false,
      origin: parsed.origin,
      lanUrls: [],
      error: isAbort
        ? `Tiempo agotado al conectar con ${parsed.origin}. Verifica que la PC esté encendida, en la misma red Wi-Fi y con el puerto 3000 permitido en el Firewall de Windows.`
        : `No se pudo contactar ${parsed.origin}. Verifica IP, puerto 3000, Wi-Fi o certificado HTTPS.`,
    };
  } finally {
    window.clearTimeout(timer);
  }
}

export const MISSING_ANDROID_SERVER_MSG =
  'No hay servidor conectado. Abre "Conexión Servidor en Tiempo Real" abajo e ingresa la IP de tu PC (ej. http://192.168.1.50:3000) o la URL HTTPS de tu servidor.';
