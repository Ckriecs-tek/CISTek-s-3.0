import { Capacitor, registerPlugin } from '@capacitor/core';
import { apiRequest, getAuthToken } from './api';
import { buildApiUrl, getTunnelHeaders, isElectronApp, isNativeCapacitorApp } from './serverConnection';

export type ReleasePlatform = 'windows' | 'android' | 'web';
export type ReleaseVariant = 'setup' | 'portable' | 'apk' | 'web-bundle';

export interface ReleaseScanCheck {
  label: string;
  ok: boolean;
  detail: string;
}

export interface ReleaseScanReport {
  valid: boolean;
  scannedAt: string;
  detectedPlatform: ReleasePlatform;
  detectedVariant: ReleaseVariant;
  detectedVersion: string | null;
  detectedVersionCode: number | null;
  detectedPackageId: string | null;
  detectedAppName: string | null;
  architecture: string | null;
  isSigned: boolean;
  signatureInfo: string;
  entryCount?: number;
  serverUrlEmbedded?: string | null;
  warnings: string[];
  checks: ReleaseScanCheck[];
}

export interface SystemReleaseRecord {
  id: string;
  platform: ReleasePlatform;
  variant: ReleaseVariant;
  version: string;
  versionCode: number;
  fileName: string;
  originalName: string;
  sizeBytes: number;
  sha256: string;
  notes: string;
  mandatory: boolean;
  status: 'active' | 'archived' | 'draft';
  uploadedBy: string;
  uploadedAt: string;
  publishedAt: string | null;
  downloadCount: number;
  scan: ReleaseScanReport;
}

export interface PublicReleaseInfo {
  id: string;
  platform: ReleasePlatform;
  variant: ReleaseVariant;
  version: string;
  versionCode: number;
  originalName: string;
  sizeBytes: number;
  sha256: string;
  notes: string;
  mandatory: boolean;
  publishedAt: string | null;
  downloadUrl: string;
}

export interface UpdateSettings {
  autoCheckIntervalMinutes: number;
  autoApplyDesktop: boolean;
  autoPromptAndroid: boolean;
  autoReloadWeb: boolean;
  allowDowngrade: boolean;
}

export interface ReleasesManifest {
  updatedAt: string;
  settings: UpdateSettings;
  active: {
    windows: string | null;
    android: string | null;
    web: string | null;
  };
  releases: SystemReleaseRecord[];
}

export interface LatestUpdatesResponse {
  serverVersion: string;
  activeWebVersion: string | null;
  activeWebReleaseId: string | null;
  updatedAt: string;
  settings: UpdateSettings;
  latest: {
    windows: PublicReleaseInfo | null;
    android: PublicReleaseInfo | null;
    web: PublicReleaseInfo | null;
  };
  canManage?: boolean;
  triggeredPlatform?: ReleasePlatform;
  triggeredRelease?: PublicReleaseInfo | null;
}

export interface AdminReleasesResponse {
  serverVersion: string;
  isProduction: boolean;
  activeWebVersion: string | null;
  activeWebReleaseId: string | null;
  maxUploadMb: number;
  connectedClients: number;
  manifest: ReleasesManifest;
}

export interface UpdateProgressEvent {
  stage: 'downloading' | 'verifying' | 'installing' | 'permission' | 'done' | 'error';
  percent: number;
  receivedBytes?: number;
  totalBytes?: number;
  message: string;
}

export interface ClientRuntimeInfo {
  platform: ReleasePlatform;
  version: string;
  versionCode: number;
  isPackagedDesktop: boolean;
  isPortableDesktop: boolean;
  hasNativeAndroidUpdater: boolean;
}

interface CistekDesktopBridge {
  isDesktop: boolean;
  platform: string;
  openExternal?: (url: string) => Promise<boolean>;
  getInfo?: () => Promise<{
    serverUrl: string;
    logPath: string;
    dataDir: string;
    version: string;
    isPackaged?: boolean;
    isPortable?: boolean;
  }>;
  downloadAndInstallUpdate?: (opts: {
    url: string;
    sha256: string;
    version: string;
    variant: ReleaseVariant;
    fileName: string;
    silent?: boolean;
  }) => Promise<{
    ok: boolean;
    installing?: boolean;
    devMode?: boolean;
    filePath?: string;
    message?: string;
    error?: string;
  }>;
  onUpdateProgress?: (cb: (payload: UpdateProgressEvent) => void) => () => void;
  relaunchApp?: () => Promise<boolean>;
}

interface CistekUpdaterPlugin {
  getAppInfo(): Promise<{ packageName: string; versionName: string; versionCode: number }>;
  canInstallPackages(): Promise<{ granted: boolean }>;
  openInstallSettings(): Promise<{ ok: boolean }>;
  downloadAndInstall(opts: {
    url: string;
    sha256: string;
    fileName: string;
  }): Promise<{ ok: boolean; installing?: boolean; needsPermission?: boolean; filePath?: string }>;
  addListener(
    eventName: 'updateProgress',
    listenerFunc: (data: UpdateProgressEvent) => void
  ): Promise<{ remove: () => Promise<void> }>;
}

const CistekUpdater = registerPlugin<CistekUpdaterPlugin>('CistekUpdater');

function getDesktopBridge(): CistekDesktopBridge | null {
  if (typeof window === 'undefined') return null;
  const b = (window as unknown as { cistekDesktop?: CistekDesktopBridge }).cistekDesktop;
  return b && b.isDesktop ? b : null;
}

export function getBundledAppVersion(): string {
  try {
    return typeof __APP_VERSION__ === 'string' && __APP_VERSION__ ? __APP_VERSION__ : '3.0.0';
  } catch {
    return '3.0.0';
  }
}

export function normalizeVersion(raw: string | null | undefined): string {
  if (!raw) return '';
  const cleaned = raw.trim().replace(/^v/i, '');
  const match = cleaned.match(/(\d+)\.(\d+)(?:\.(\d+))?/);
  if (!match) return '';
  return `${parseInt(match[1], 10)}.${parseInt(match[2], 10)}.${parseInt(match[3] || '0', 10)}`;
}

export function versionToCode(version: string): number {
  const norm = normalizeVersion(version);
  if (!norm) return 1;
  const [maj = 0, min = 0, pat = 0] = norm.split('.').map((n) => parseInt(n, 10) || 0);
  return Math.max(1, maj * 10000 + min * 100 + pat);
}

export function compareVersions(a: string, b: string): number {
  const na = normalizeVersion(a) || '0.0.0';
  const nb = normalizeVersion(b) || '0.0.0';
  const pa = na.split('.').map((n) => parseInt(n, 10) || 0);
  const pb = nb.split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) {
      return (pa[i] || 0) > (pb[i] || 0) ? 1 : -1;
    }
  }
  return 0;
}

export function guessVersionFromFileName(name: string): string {
  const match = name.match(/(?:^|[^0-9])v?(\d+\.\d+(?:\.\d+)?)(?:[^0-9]|$)/i);
  return match ? normalizeVersion(match[1]) : '';
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export async function getClientRuntimeInfo(): Promise<ClientRuntimeInfo> {
  const bundled = getBundledAppVersion();
  const desktop = getDesktopBridge();
  if (desktop && isElectronApp()) {
    try {
      const info = desktop.getInfo ? await desktop.getInfo() : null;
      const version = normalizeVersion(info?.version) || bundled;
      return {
        platform: 'windows',
        version,
        versionCode: versionToCode(version),
        isPackagedDesktop: Boolean(info?.isPackaged),
        isPortableDesktop: Boolean(info?.isPortable),
        hasNativeAndroidUpdater: false,
      };
    } catch {
      return {
        platform: 'windows',
        version: bundled,
        versionCode: versionToCode(bundled),
        isPackagedDesktop: false,
        isPortableDesktop: false,
        hasNativeAndroidUpdater: false,
      };
    }
  }

  if (isNativeCapacitorApp()) {
    const available = Capacitor.isPluginAvailable('CistekUpdater');
    if (available) {
      try {
        const info = await CistekUpdater.getAppInfo();
        const version = normalizeVersion(info.versionName) || bundled;
        return {
          platform: 'android',
          version,
          versionCode: Number(info.versionCode) || versionToCode(version),
          isPackagedDesktop: false,
          isPortableDesktop: false,
          hasNativeAndroidUpdater: true,
        };
      } catch {
        // Fall through
      }
    }
    return {
      platform: 'android',
      version: bundled,
      versionCode: versionToCode(bundled),
      isPackagedDesktop: false,
      isPortableDesktop: false,
      hasNativeAndroidUpdater: false,
    };
  }

  return {
    platform: 'web',
    version: bundled,
    versionCode: versionToCode(bundled),
    isPackagedDesktop: false,
    isPortableDesktop: false,
    hasNativeAndroidUpdater: false,
  };
}

export function fetchLatestUpdates(): Promise<LatestUpdatesResponse> {
  return apiRequest<LatestUpdatesResponse>('/api/updates/latest');
}

export function fetchAdminReleases(): Promise<AdminReleasesResponse> {
  return apiRequest<AdminReleasesResponse>('/api/updates/releases');
}

export interface UploadReleaseOptions {
  file: File;
  version?: string;
  notes?: string;
  variant?: ReleaseVariant;
  mandatory?: boolean;
  publishNow?: boolean;
  onProgress?: (percent: number, loaded: number, total: number) => void;
}

export function uploadSystemRelease(opts: UploadReleaseOptions): Promise<{
  release: SystemReleaseRecord;
  manifest: ReleasesManifest;
  activeWebVersion: string | null;
  activeWebReleaseId: string | null;
  notifiedClients: number;
}> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const url = buildApiUrl('/api/updates/upload');
    const form = new FormData();
    form.append('file', opts.file);
    if (opts.version?.trim()) form.append('version', opts.version.trim());
    if (opts.notes?.trim()) form.append('notes', opts.notes.trim());
    if (opts.variant) form.append('variant', opts.variant);
    form.append('mandatory', opts.mandatory ? 'true' : 'false');
    form.append('publishNow', opts.publishNow === false ? 'false' : 'true');

    xhr.open('POST', url, true);
    const token = getAuthToken();
    if (token) {
      xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    }
    for (const [k, v] of Object.entries(getTunnelHeaders(url))) {
      xhr.setRequestHeader(k, v);
    }

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && opts.onProgress) {
        const pct = Math.min(100, Math.round((ev.loaded / ev.total) * 100));
        opts.onProgress(pct, ev.loaded, ev.total);
      }
    };

    xhr.onload = () => {
      let parsed: unknown = null;
      try {
        parsed = JSON.parse(xhr.responseText || '{}');
      } catch {
        parsed = null;
      }
      if (xhr.status >= 200 && xhr.status < 300 && parsed && typeof parsed === 'object') {
        resolve(
          parsed as {
            release: SystemReleaseRecord;
            manifest: ReleasesManifest;
            activeWebVersion: string | null;
            activeWebReleaseId: string | null;
            notifiedClients: number;
          }
        );
      } else {
        const errObj = (parsed && typeof parsed === 'object' ? parsed : {}) as {
          error?: string;
          scan?: ReleaseScanReport;
        };
        const err = new Error(errObj.error || `Error ${xhr.status} al subir el paquete.`) as Error & {
          scan?: ReleaseScanReport;
        };
        err.scan = errObj.scan;
        reject(err);
      }
    };

    xhr.onerror = () => {
      reject(new Error('Error de red al subir la actualización. Verifica tu conexión con el servidor.'));
    };
    xhr.onabort = () => {
      reject(new Error('Subida cancelada.'));
    };

    xhr.send(form);
  });
}

export function activateRelease(id: string) {
  return apiRequest<{
    ok: boolean;
    release: SystemReleaseRecord;
    manifest: ReleasesManifest;
    activeWebVersion: string | null;
    activeWebReleaseId: string | null;
    notifiedClients: number;
  }>(`/api/updates/${encodeURIComponent(id)}/activate`, { method: 'POST' });
}

export function rescanRelease(id: string) {
  return apiRequest<{
    ok: boolean;
    integrityOk: boolean;
    release: SystemReleaseRecord;
    manifest: ReleasesManifest;
  }>(`/api/updates/${encodeURIComponent(id)}/rescan`, { method: 'POST' });
}

export function updateReleaseMeta(
  id: string,
  patch: { notes?: string; mandatory?: boolean; version?: string }
) {
  return apiRequest<{ ok: boolean; release: SystemReleaseRecord; manifest: ReleasesManifest }>(
    `/api/updates/${encodeURIComponent(id)}`,
    { method: 'PATCH', body: JSON.stringify(patch) }
  );
}

export function deleteRelease(id: string) {
  return apiRequest<{
    ok: boolean;
    manifest: ReleasesManifest;
    activeWebVersion: string | null;
    activeWebReleaseId: string | null;
  }>(`/api/updates/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export function rollbackWebToBase() {
  return apiRequest<{
    ok: boolean;
    manifest: ReleasesManifest;
    activeWebVersion: null;
    activeWebReleaseId: null;
  }>('/api/updates/web/rollback-base', { method: 'POST' });
}

export function saveUpdateSettings(settings: Partial<UpdateSettings>) {
  return apiRequest<{ ok: boolean; settings: UpdateSettings; manifest: ReleasesManifest }>(
    '/api/updates/settings',
    { method: 'PATCH', body: JSON.stringify(settings) }
  );
}

export function resolveAbsoluteDownloadUrl(downloadPath: string): string {
  const rel = buildApiUrl(downloadPath);
  if (/^https?:\/\//i.test(rel)) return rel;
  if (typeof window !== 'undefined' && /^https?:$/i.test(window.location.protocol)) {
    return `${window.location.origin}${rel.startsWith('/') ? rel : `/${rel}`}`;
  }
  return `http://127.0.0.1:3000${rel.startsWith('/') ? rel : `/${rel}`}`;
}

export function triggerDirectDownload(downloadPath: string, fileName?: string): void {
  const url = resolveAbsoluteDownloadUrl(downloadPath);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName || '';
  a.rel = 'noopener noreferrer';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export async function applyClientUpdate(
  release: PublicReleaseInfo,
  runtime: ClientRuntimeInfo,
  onProgress: (ev: UpdateProgressEvent) => void,
  silentDesktop = true
): Promise<{
  ok: boolean;
  needsPermission?: boolean;
  devMode?: boolean;
  message?: string;
  error?: string;
}> {
  const absoluteUrl = resolveAbsoluteDownloadUrl(release.downloadUrl);

  if (release.platform === 'web' || runtime.platform === 'web') {
    onProgress({ stage: 'installing', percent: 90, message: 'Aplicando nueva interfaz web...' });
    try {
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.update().catch(() => {})));
      }
      if (typeof caches !== 'undefined') {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k).catch(() => false)));
      }
    } catch {
      // Ignore cache clear issues
    }
    onProgress({ stage: 'done', percent: 100, message: 'Recargando CISTek ERP...' });
    window.setTimeout(() => window.location.reload(), 400);
    return { ok: true };
  }

  if (runtime.platform === 'windows') {
    const desktop = getDesktopBridge();
    if (desktop?.downloadAndInstallUpdate) {
      const unsubscribe = desktop.onUpdateProgress ? desktop.onUpdateProgress(onProgress) : () => {};
      try {
        const res = await desktop.downloadAndInstallUpdate({
          url: absoluteUrl,
          sha256: release.sha256,
          version: release.version,
          variant: release.variant,
          fileName: release.originalName,
          silent: silentDesktop,
        });
        return res;
      } finally {
        unsubscribe();
      }
    }
    triggerDirectDownload(release.downloadUrl, release.originalName);
    return { ok: true, message: 'Descarga iniciada. Ejecuta el instalador cuando termine.' };
  }

  if (runtime.platform === 'android') {
    if (runtime.hasNativeAndroidUpdater && Capacitor.isPluginAvailable('CistekUpdater')) {
      const handle = await CistekUpdater.addListener('updateProgress', onProgress);
      try {
        const res = await CistekUpdater.downloadAndInstall({
          url: absoluteUrl,
          sha256: release.sha256,
          fileName: release.originalName,
        });
        return res;
      } catch (err) {
        return { ok: false, error: (err as Error).message || 'No se pudo descargar el APK.' };
      } finally {
        void handle.remove().catch(() => {});
      }
    }
    triggerDirectDownload(release.downloadUrl, release.originalName);
    onProgress({
      stage: 'done',
      percent: 100,
      message: 'Descarga iniciada. Abre el archivo APK descargado para instalar.',
    });
    return { ok: true, message: 'Descarga iniciada en Android. Toca el APK para instalar.' };
  }

  return { ok: false, error: 'Plataforma no compatible.' };
}
