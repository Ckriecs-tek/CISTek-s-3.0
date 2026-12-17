import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  FileArchive,
  Globe,
  HardDriveUpload,
  Monitor,
  RefreshCw,
  Rocket,
  RotateCcw,
  ScanSearch,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  activateRelease,
  compareVersions,
  deleteRelease,
  fetchAdminReleases,
  formatBytes,
  getClientRuntimeInfo,
  guessVersionFromFileName,
  rescanRelease,
  resolveAbsoluteDownloadUrl,
  rollbackWebToBase,
  saveUpdateSettings,
  triggerDirectDownload,
  uploadSystemRelease,
} from '../lib/updater';
import type {
  AdminReleasesResponse,
  ClientRuntimeInfo,
  ReleasePlatform,
  ReleaseScanReport,
  ReleaseVariant,
  SystemReleaseRecord,
  UpdateSettings,
} from '../lib/updater';

interface UpdatesModuleProps {
  notify: (title: string, message: string, kind?: 'info' | 'alert') => void;
  onRefreshLatest: () => Promise<void>;
}

const PLATFORM_META: Record<
  ReleasePlatform,
  {
    label: string;
    ext: string;
    icon: React.FC<{ className?: string }>;
    accentText: string;
    accentBg: string;
    border: string;
  }
> = {
  windows: {
    label: 'Windows PC',
    ext: '.exe',
    icon: Monitor,
    accentText: 'text-blue-600 dark:text-blue-400',
    accentBg: 'bg-blue-600/10',
    border: 'border-blue-500/30',
  },
  android: {
    label: 'Android APK',
    ext: '.apk',
    icon: Smartphone,
    accentText: 'text-emerald-600 dark:text-emerald-400',
    accentBg: 'bg-emerald-600/10',
    border: 'border-emerald-500/30',
  },
  web: {
    label: 'Web / Sistema',
    ext: '.zip (dist)',
    icon: Globe,
    accentText: 'text-cyan-600 dark:text-cyan-400',
    accentBg: 'bg-cyan-600/10',
    border: 'border-cyan-500/30',
  },
};

function formatDateShort(iso: string | null): string {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString('es-MX', {
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

function variantLabel(variant: ReleaseVariant): string {
  switch (variant) {
    case 'setup':
      return 'Instalador NSIS';
    case 'portable':
      return 'Portable';
    case 'apk':
      return 'APK';
    case 'web-bundle':
      return 'Paquete Web';
  }
}

export const UpdatesModule: React.FC<UpdatesModuleProps> = ({ notify, onRefreshLatest }) => {
  const [data, setData] = useState<AdminReleasesResponse | null>(null);
  const [runtime, setRuntime] = useState<ClientRuntimeInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Upload form
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [versionInput, setVersionInput] = useState('');
  const [variantInput, setVariantInput] = useState<ReleaseVariant>('setup');
  const [notesInput, setNotesInput] = useState('');
  const [mandatoryInput, setMandatoryInput] = useState(false);
  const [publishNowInput, setPublishNowInput] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [uploadPercent, setUploadPercent] = useState(0);
  const [uploadLoaded, setUploadLoaded] = useState(0);
  const [uploadStage, setUploadStage] = useState<'idle' | 'uploading' | 'scanning'>('idle');
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [lastUploaded, setLastUploaded] = useState<SystemReleaseRecord | null>(null);

  // History controls
  const [filterPlatform, setFilterPlatform] = useState<'all' | ReleasePlatform>('all');
  const [expandedScanId, setExpandedScanId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [savingSettings, setSavingSettings] = useState(false);

  const loadReleases = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchAdminReleases();
      setData(res);
    } catch (err) {
      setError((err as Error).message || 'No se pudo cargar el centro de actualizaciones.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadReleases();
    void getClientRuntimeInfo().then(setRuntime);
  }, [loadReleases]);

  const selectedExt = useMemo(() => {
    if (!selectedFile) return '';
    const idx = selectedFile.name.lastIndexOf('.');
    return idx >= 0 ? selectedFile.name.slice(idx).toLowerCase() : '';
  }, [selectedFile]);

  const selectedPlatform: ReleasePlatform | null = useMemo(() => {
    if (selectedExt === '.exe') return 'windows';
    if (selectedExt === '.apk') return 'android';
    if (selectedExt === '.zip') return 'web';
    return null;
  }, [selectedExt]);

  const pickFile = (file: File | null) => {
    setUploadError(null);
    if (!file) {
      setSelectedFile(null);
      return;
    }
    const lower = file.name.toLowerCase();
    if (!lower.endsWith('.apk') && !lower.endsWith('.exe') && !lower.endsWith('.zip')) {
      setUploadError('Formato no permitido. Sube un archivo .apk (Android), .exe (Windows) o .zip (paquete web).');
      return;
    }
    setSelectedFile(file);
    const guessed = guessVersionFromFileName(file.name);
    if (guessed) setVersionInput(guessed);
    else setVersionInput('');

    if (lower.endsWith('.exe')) {
      setVariantInput(lower.includes('portable') ? 'portable' : 'setup');
    } else if (lower.endsWith('.apk')) {
      setVariantInput('apk');
    } else {
      setVariantInput('web-bundle');
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files?.[0] || null;
    pickFile(file);
  };

  const handleUploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile || uploading) return;
    setUploading(true);
    setUploadPercent(0);
    setUploadLoaded(0);
    setUploadStage('uploading');
    setUploadError(null);

    try {
      const res = await uploadSystemRelease({
        file: selectedFile,
        version: versionInput.trim() || undefined,
        notes: notesInput.trim() || undefined,
        variant: selectedPlatform === 'windows' ? variantInput : undefined,
        mandatory: mandatoryInput,
        publishNow: publishNowInput,
        onProgress: (pct, loaded) => {
          setUploadPercent(pct);
          setUploadLoaded(loaded);
          if (pct >= 100) {
            setUploadStage('scanning');
          }
        },
      });

      setData((prev) =>
        prev
          ? {
              ...prev,
              manifest: res.manifest,
              activeWebVersion: res.activeWebVersion,
              activeWebReleaseId: res.activeWebReleaseId,
            }
          : prev
      );
      setLastUploaded(res.release);
      setExpandedScanId(res.release.id);
      setSelectedFile(null);
      setVersionInput('');
      setNotesInput('');
      setMandatoryInput(false);
      if (fileInputRef.current) fileInputRef.current.value = '';

      const pLabel = PLATFORM_META[res.release.platform].label;
      notify(
        publishNowInput ? 'Actualización publicada' : 'Paquete escaneado y guardado',
        publishNowInput
          ? `${pLabel} v${res.release.version} pasó el escaneo y se notificó a ${res.notifiedClients} equipo(s) conectado(s).`
          : `${pLabel} v${res.release.version} guardado como borrador tras pasar el escaneo.`
      );
      await onRefreshLatest();
    } catch (err) {
      const msg = (err as Error).message || 'No se pudo subir la actualización.';
      setUploadError(msg);
      notify('Error al subir paquete', msg, 'alert');
    } finally {
      setUploading(false);
      setUploadStage('idle');
    }
  };

  const handleActivate = async (rec: SystemReleaseRecord) => {
    setBusyId(rec.id);
    try {
      const res = await activateRelease(rec.id);
      setData((prev) =>
        prev
          ? {
              ...prev,
              manifest: res.manifest,
              activeWebVersion: res.activeWebVersion,
              activeWebReleaseId: res.activeWebReleaseId,
            }
          : prev
      );
      notify(
        'Versión activada',
        `${PLATFORM_META[rec.platform].label} v${rec.version} está activa y se envió aviso a ${res.notifiedClients} equipo(s).`
      );
      await onRefreshLatest();
    } catch (err) {
      notify('Error al activar', (err as Error).message, 'alert');
    } finally {
      setBusyId(null);
    }
  };

  const handleRescan = async (rec: SystemReleaseRecord) => {
    setBusyId(rec.id);
    try {
      const res = await rescanRelease(rec.id);
      setData((prev) => (prev ? { ...prev, manifest: res.manifest } : prev));
      setExpandedScanId(rec.id);
      notify(
        res.integrityOk ? 'Escaneo verificado' : 'Alerta de integridad',
        res.integrityOk
          ? `v${rec.version} mantiene su huella SHA-256 intacta.`
          : `El archivo de v${rec.version} cambió en disco respecto a su firma original.`,
        res.integrityOk ? 'info' : 'alert'
      );
    } catch (err) {
      notify('Error al re-escanear', (err as Error).message, 'alert');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (rec: SystemReleaseRecord) => {
    setBusyId(rec.id);
    try {
      const res = await deleteRelease(rec.id);
      setData((prev) =>
        prev
          ? {
              ...prev,
              manifest: res.manifest,
              activeWebVersion: res.activeWebVersion,
              activeWebReleaseId: res.activeWebReleaseId,
            }
          : prev
      );
      if (lastUploaded?.id === rec.id) setLastUploaded(null);
      setConfirmDeleteId(null);
      notify('Versión eliminada', `${PLATFORM_META[rec.platform].label} v${rec.version} fue borrada.`);
      await onRefreshLatest();
    } catch (err) {
      notify('Error al eliminar', (err as Error).message, 'alert');
    } finally {
      setBusyId(null);
    }
  };

  const handleRollbackWeb = async () => {
    setBusyId('web_base');
    try {
      const res = await rollbackWebToBase();
      setData((prev) =>
        prev
          ? {
              ...prev,
              manifest: res.manifest,
              activeWebVersion: null,
              activeWebReleaseId: null,
            }
          : prev
      );
      notify('Web restaurada', `Se restauró la interfaz web base v${data?.serverVersion || '3.0.0'}.`);
      await onRefreshLatest();
    } catch (err) {
      notify('Error', (err as Error).message, 'alert');
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleSetting = async (patch: Partial<UpdateSettings>) => {
    setSavingSettings(true);
    try {
      const res = await saveUpdateSettings(patch);
      setData((prev) => (prev ? { ...prev, manifest: res.manifest } : prev));
      await onRefreshLatest();
    } catch (err) {
      notify('Error', (err as Error).message, 'alert');
    } finally {
      setSavingSettings(false);
    }
  };

  const copyDownloadLink = async (rec: SystemReleaseRecord) => {
    const url = resolveAbsoluteDownloadUrl(`/api/updates/download/${encodeURIComponent(rec.id)}`);
    try {
      await navigator.clipboard.writeText(url);
      notify('Enlace copiado', `Listo para compartir ${rec.originalName}.`);
    } catch {
      notify('Enlace de descarga', url);
    }
  };

  const activeByPlatform = useMemo(() => {
    const out: Record<ReleasePlatform, SystemReleaseRecord | null> = {
      windows: null,
      android: null,
      web: null,
    };
    if (!data) return out;
    for (const p of ['windows', 'android', 'web'] as ReleasePlatform[]) {
      const id = data.manifest.active[p];
      if (id) {
        out[p] = data.manifest.releases.find((r) => r.id === id) || null;
      }
    }
    return out;
  }, [data]);

  const filteredReleases = useMemo(() => {
    if (!data) return [];
    if (filterPlatform === 'all') return data.manifest.releases;
    return data.manifest.releases.filter((r) => r.platform === filterPlatform);
  }, [data, filterPlatform]);

  const renderScanDetails = (scan: ReleaseScanReport, sha256: string) => (
    <div className="mt-3 space-y-2.5 rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs dark:border-slate-800 dark:bg-slate-950/70">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-bold text-slate-800 dark:text-slate-100">
          {scan.valid ? (
            <ShieldCheck className="h-4 w-4 text-emerald-500" />
          ) : (
            <ShieldAlert className="h-4 w-4 text-red-500" />
          )}
          <span>Resultado del escaneo automático</span>
        </div>
        <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
          SHA-256: {sha256.slice(0, 16)}…{sha256.slice(-8)}
        </span>
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {scan.checks.map((c, idx) => (
          <div
            key={`${c.label}_${idx}`}
            className="flex items-start gap-2 rounded-lg border border-slate-200/80 bg-white px-2.5 py-2 dark:border-slate-800 dark:bg-slate-900"
          >
            {c.ok ? (
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" />
            ) : (
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-500" />
            )}
            <div className="min-w-0">
              <div className="font-semibold text-slate-800 dark:text-slate-200">{c.label}</div>
              <div className="truncate text-[11px] text-slate-500 dark:text-slate-400" title={c.detail}>
                {c.detail}
              </div>
            </div>
          </div>
        ))}
      </div>

      {scan.warnings.length > 0 && (
        <div className="space-y-1">
          {scan.warnings.map((w, idx) => (
            <div
              key={idx}
              className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-[11px] text-amber-800 dark:text-amber-300"
            >
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{w}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );

  if (loading && !data) {
    return (
      <div className="flex min-h-[320px] items-center justify-center rounded-2xl border border-slate-200 bg-white p-8 text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
        Cargando centro de actualizaciones...
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="rounded-2xl border border-red-500/30 bg-red-500/10 p-6 text-sm text-red-700 dark:text-red-300">
        <div className="font-bold">No se pudo abrir Actualizaciones</div>
        <p className="mt-1">{error}</p>
        <button
          type="button"
          onClick={() => void loadReleases()}
          className="mt-3 rounded-xl bg-red-600 px-4 py-2 text-xs font-bold text-white hover:bg-red-700"
        >
          Reintentar
        </button>
      </div>
    );
  }

  const settings = data?.manifest.settings;

  return (
    <div className="space-y-6">
      {/* HEADER */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">
            Actualizaciones del Sistema
          </h1>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Sube el instalador actual (.exe, .apk o paquete web .zip). Se escanea automáticamente y se distribuye a los equipos conectados.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900">
            <span className="text-slate-500 dark:text-slate-400">Servidor base: </span>
            <span className="font-mono font-bold text-slate-900 dark:text-white">
              v{data?.serverVersion || '3.0.0'}
            </span>
          </div>
          {runtime && (
            <div className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900">
              <span className="text-slate-500 dark:text-slate-400">Este equipo: </span>
              <span className="font-mono font-bold text-blue-600 dark:text-blue-400">
                v{runtime.version}
              </span>
            </div>
          )}
          <div className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900">
            <span className="text-slate-500 dark:text-slate-400">Conectados: </span>
            <span className="font-mono font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
              {data?.connectedClients ?? 0}
            </span>
          </div>
          <button
            type="button"
            onClick={() => void loadReleases()}
            disabled={loading}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-60 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Actualizar</span>
          </button>
        </div>
      </div>

      {/* ACTIVE CHANNELS */}
      <section className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {(['windows', 'android', 'web'] as ReleasePlatform[]).map((platform) => {
          const meta = PLATFORM_META[platform];
          const Icon = meta.icon;
          const active = activeByPlatform[platform];
          const isNewerThanHere =
            Boolean(active && runtime && runtime.platform === platform) &&
            compareVersions(active!.version, runtime!.version) > 0;

          return (
            <div
              key={platform}
              className={`rounded-2xl border bg-white p-4 dark:bg-slate-900 ${
                active ? meta.border : 'border-slate-200 dark:border-slate-800'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className={`flex h-10 w-10 items-center justify-center rounded-xl ${meta.accentBg} ${meta.accentText}`}>
                    <Icon className="h-5 w-5" />
                  </div>
                  <div>
                    <div className="text-sm font-bold text-slate-900 dark:text-white">
                      {meta.label}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      Canal activo ({meta.ext})
                    </div>
                  </div>
                </div>
                {active ? (
                  <span className="rounded-md bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                    ACTIVA
                  </span>
                ) : (
                  <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                    {platform === 'web' ? 'BASE' : 'SIN PUBLICAR'}
                  </span>
                )}
              </div>

              {active ? (
                <div className="mt-3 space-y-2">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="font-mono text-2xl font-bold text-slate-900 tabular-nums dark:text-white">
                      v{active.version}
                    </span>
                    <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      {variantLabel(active.variant)} · {formatBytes(active.sizeBytes)}
                    </span>
                  </div>
                  <div className="truncate text-[11px] text-slate-500 dark:text-slate-400" title={active.originalName}>
                    {active.originalName}
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                    <span>{formatDateShort(active.publishedAt)}</span>
                    <span className="tabular-nums">{active.downloadCount} descarga(s)</span>
                  </div>
                  {isNewerThanHere && (
                    <div className="rounded-lg bg-blue-600/10 px-2.5 py-1.5 text-[11px] font-semibold text-blue-700 dark:text-blue-300">
                      Hay una versión más nueva que la de este equipo.
                    </div>
                  )}
                  <div className="flex items-center gap-2 pt-1">
                    {platform !== 'web' && (
                      <button
                        type="button"
                        onClick={() =>
                          triggerDirectDownload(
                            `/api/updates/download/${encodeURIComponent(active.id)}`,
                            active.originalName
                          )
                        }
                        className="inline-flex min-h-[34px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-3 text-xs font-bold text-white hover:bg-blue-700"
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span>Descargar</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void copyDownloadLink(active)}
                      className="inline-flex min-h-[34px] items-center justify-center gap-1 rounded-xl border border-slate-200 px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                      title="Copiar enlace directo"
                    >
                      <Copy className="h-3.5 w-3.5" />
                      {platform === 'web' && <span>Copiar ZIP</span>}
                    </button>
                    {platform === 'web' && (
                      <button
                        type="button"
                        disabled={busyId === 'web_base'}
                        onClick={() => void handleRollbackWeb()}
                        className="inline-flex min-h-[34px] flex-1 items-center justify-center gap-1 rounded-xl border border-amber-500/40 px-2.5 text-xs font-semibold text-amber-700 hover:bg-amber-500/10 disabled:opacity-60 dark:text-amber-300"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        <span>Volver a base</span>
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <div className="mt-4 text-xs text-slate-500 dark:text-slate-400">
                  {platform === 'web'
                    ? `Sirviendo la versión integrada v${data?.serverVersion || '3.0.0'}.`
                    : `Sube un archivo ${meta.ext} abajo para activar actualizaciones automáticas.`}
                </div>
              )}
            </div>
          );
        })}
      </section>

      {/* UPLOAD & AUTO-SCAN */}
      <section className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        <form
          onSubmit={handleUploadSubmit}
          className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 xl:col-span-8"
        >
          <div className="mb-4 flex items-center gap-2 text-blue-600 dark:text-blue-400">
            <HardDriveUpload className="h-5 w-5" />
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Subir y escanear nueva actualización
            </h2>
          </div>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={handleDrop}
            onClick={() => !uploading && fileInputRef.current?.click()}
            className={`cursor-pointer rounded-2xl border-2 border-dashed p-6 text-center transition-colors ${
              dragOver
                ? 'border-blue-500 bg-blue-500/10'
                : selectedFile
                ? 'border-emerald-500/50 bg-emerald-500/5'
                : 'border-slate-300 bg-slate-50 hover:border-blue-400 dark:border-slate-700 dark:bg-slate-950/60 dark:hover:border-blue-500'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".apk,.exe,.zip"
              className="hidden"
              onChange={(e) => pickFile(e.target.files?.[0] || null)}
            />

            {selectedFile && selectedPlatform ? (
              <div className="flex flex-col items-center gap-2">
                <div className={`flex h-12 w-12 items-center justify-center rounded-xl ${PLATFORM_META[selectedPlatform].accentBg} ${PLATFORM_META[selectedPlatform].accentText}`}>
                  {React.createElement(PLATFORM_META[selectedPlatform].icon, { className: 'h-6 w-6' })}
                </div>
                <div className="max-w-full truncate text-sm font-bold text-slate-900 dark:text-white">
                  {selectedFile.name}
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  {PLATFORM_META[selectedPlatform].label} · {formatBytes(selectedFile.size)} · Toca para cambiar archivo
                </div>
              </div>
            ) : (
              <div className="flex flex-col items-center gap-2">
                <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-blue-600/10 text-blue-600 dark:text-blue-400">
                  <Upload className="h-6 w-6" />
                </div>
                <div className="text-sm font-bold text-slate-900 dark:text-white">
                  Arrastra tu archivo aquí o haz clic para seleccionarlo
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Acepta <span className="font-semibold">.exe</span> (Windows),{' '}
                  <span className="font-semibold">.apk</span> (Android) o{' '}
                  <span className="font-semibold">.zip</span> (carpeta compilada dist/) · Máximo{' '}
                  {data?.maxUploadMb || 500} MB
                </div>
              </div>
            )}
          </div>

          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Versión (opcional — se escanea sola)
              </label>
              <input
                type="text"
                value={versionInput}
                onChange={(e) => setVersionInput(e.target.value)}
                placeholder="Ej. 3.1.0 (vacío = autodetección)"
                disabled={uploading}
                className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 font-mono text-sm text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </div>

            {selectedPlatform === 'windows' ? (
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Tipo de ejecutable Windows
                </label>
                <select
                  value={variantInput}
                  onChange={(e) => setVariantInput(e.target.value as ReleaseVariant)}
                  disabled={uploading}
                  className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                >
                  <option value="setup">Instalador NSIS (actualización silenciosa)</option>
                  <option value="portable">Portable (reemplazo y reinicio)</option>
                </select>
              </div>
            ) : (
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Plataforma detectada
                </label>
                <div className="flex min-h-[42px] items-center gap-2 rounded-xl border border-slate-200 bg-slate-100/70 px-3 text-sm text-slate-600 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300">
                  <FileArchive className="h-4 w-4 shrink-0" />
                  <span>
                    {selectedPlatform ? PLATFORM_META[selectedPlatform].label : 'Selecciona un archivo'}
                  </span>
                </div>
              </div>
            )}
          </div>

          <div className="mt-4">
            <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Qué incluye esta actualización
            </label>
            <textarea
              rows={2}
              value={notesInput}
              onChange={(e) => setNotesInput(e.target.value)}
              disabled={uploading}
              placeholder="Ej. Correcciones en punto de venta, mejoras en gimnasio y optimización de chat..."
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-5">
            <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
              <input
                type="checkbox"
                checked={publishNowInput}
                onChange={(e) => setPublishNowInput(e.target.checked)}
                disabled={uploading}
                className="h-4 w-4 rounded border-slate-300 text-blue-600"
              />
              <span>Publicar y activar automáticamente al pasar el escaneo</span>
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
              <input
                type="checkbox"
                checked={mandatoryInput}
                onChange={(e) => setMandatoryInput(e.target.checked)}
                disabled={uploading}
                className="h-4 w-4 rounded border-slate-300 text-amber-600"
              />
              <span>Actualización obligatoria (sin posponer)</span>
            </label>
          </div>

          {uploading && (
            <div className="mt-4 space-y-1.5 rounded-xl border border-blue-500/30 bg-blue-500/10 p-3">
              <div className="flex items-center justify-between text-xs font-semibold text-blue-700 dark:text-blue-300">
                <span className="inline-flex items-center gap-1.5">
                  <ScanSearch className="h-4 w-4 animate-pulse" />
                  {uploadStage === 'scanning'
                    ? 'Escaneando encabezados, firma, versión y SHA-256...'
                    : `Subiendo archivo (${formatBytes(uploadLoaded)} / ${formatBytes(selectedFile?.size || 0)})...`}
                </span>
                <span className="font-mono tabular-nums">{uploadPercent}%</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-blue-200 dark:bg-slate-800">
                <div
                  className="h-full rounded-full bg-blue-600 transition-all duration-150"
                  style={{ width: `${Math.max(3, uploadPercent)}%` }}
                />
              </div>
            </div>
          )}

          {uploadError && (
            <div className="mt-4 flex items-start gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs font-medium text-red-700 dark:text-red-300">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{uploadError}</span>
            </div>
          )}

          <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
            {selectedFile && !uploading && (
              <button
                type="button"
                onClick={() => pickFile(null)}
                className="min-h-[42px] rounded-xl border border-slate-200 px-4 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                Limpiar
              </button>
            )}
            <button
              type="submit"
              disabled={!selectedFile || uploading}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-blue-600 px-5 text-sm font-bold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {uploading ? (
                <RefreshCw className="h-4 w-4 animate-spin" />
              ) : (
                <Rocket className="h-4 w-4" />
              )}
              <span>
                {uploading
                  ? uploadStage === 'scanning'
                    ? 'Escaneando...'
                    : 'Subiendo...'
                  : publishNowInput
                  ? 'Subir, escanear y publicar'
                  : 'Subir y solo escanear'}
              </span>
            </button>
          </div>

          {lastUploaded && renderScanDetails(lastUploaded.scan, lastUploaded.sha256)}
        </form>

        {/* AUTO-UPDATE SETTINGS */}
        <div className="flex flex-col justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 xl:col-span-4">
          <div className="space-y-4">
            <div className="flex items-center gap-2 text-emerald-600 dark:text-emerald-400">
              <ShieldCheck className="h-5 w-5" />
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Actualización automática
              </h2>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Frecuencia de escaneo en equipos
              </label>
              <select
                value={settings?.autoCheckIntervalMinutes ?? 10}
                disabled={savingSettings}
                onChange={(e) =>
                  void handleToggleSetting({ autoCheckIntervalMinutes: Number(e.target.value) })
                }
                className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              >
                <option value={1}>Cada 1 minuto (pruebas)</option>
                <option value={5}>Cada 5 minutos</option>
                <option value={10}>Cada 10 minutos (recomendado)</option>
                <option value={30}>Cada 30 minutos</option>
                <option value={60}>Cada 1 hora</option>
              </select>
              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                Además, al publicar se envía aviso inmediato en tiempo real a todos los equipos conectados.
              </p>
            </div>

            <div className="space-y-2.5">
              <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-slate-200 p-3 dark:border-slate-800">
                <input
                  type="checkbox"
                  checked={Boolean(settings?.autoApplyDesktop)}
                  disabled={savingSettings}
                  onChange={(e) => void handleToggleSetting({ autoApplyDesktop: e.target.checked })}
                  className="mt-0.5 h-4 w-4 rounded text-blue-600"
                />
                <span className="text-xs">
                  <strong className="block text-slate-900 dark:text-white">PC Windows automático</strong>
                  <span className="text-slate-500 dark:text-slate-400">
                    Tras 10 s de aviso, descarga, verifica SHA-256 e instala el .exe reiniciando solo.
                  </span>
                </span>
              </label>

              <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-slate-200 p-3 dark:border-slate-800">
                <input
                  type="checkbox"
                  checked={Boolean(settings?.autoPromptAndroid)}
                  disabled={savingSettings}
                  onChange={(e) => void handleToggleSetting({ autoPromptAndroid: e.target.checked })}
                  className="mt-0.5 h-4 w-4 rounded text-emerald-600"
                />
                <span className="text-xs">
                  <strong className="block text-slate-900 dark:text-white">Android APK automático</strong>
                  <span className="text-slate-500 dark:text-slate-400">
                    Descarga el APK, valida SHA-256 y abre el instalador de Android para confirmar con 1 toque.
                  </span>
                </span>
              </label>

              <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-slate-200 p-3 dark:border-slate-800">
                <input
                  type="checkbox"
                  checked={Boolean(settings?.autoReloadWeb)}
                  disabled={savingSettings}
                  onChange={(e) => void handleToggleSetting({ autoReloadWeb: e.target.checked })}
                  className="mt-0.5 h-4 w-4 rounded text-cyan-600"
                />
                <span className="text-xs">
                  <strong className="block text-slate-900 dark:text-white">Web / PWA automático</strong>
                  <span className="text-slate-500 dark:text-slate-400">
                    Recarga el navegador tras 10 s al activar un nuevo paquete web .zip.
                  </span>
                </span>
              </label>

              <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-slate-200 p-3 dark:border-slate-800">
                <input
                  type="checkbox"
                  checked={Boolean(settings?.allowDowngrade)}
                  disabled={savingSettings}
                  onChange={(e) => void handleToggleSetting({ allowDowngrade: e.target.checked })}
                  className="mt-0.5 h-4 w-4 rounded text-amber-600"
                />
                <span className="text-xs">
                  <strong className="block text-slate-900 dark:text-white">Permitir bajar de versión</strong>
                  <span className="text-slate-500 dark:text-slate-400">
                    Útil solo si necesitas regresar a una versión anterior en los equipos.
                  </span>
                </span>
              </label>
            </div>
          </div>

          <div className="rounded-xl bg-slate-100 p-3 text-[11px] leading-relaxed text-slate-600 dark:bg-slate-950 dark:text-slate-400">
            Tus datos de empresas, ventas, gimnasio y usuarios nunca se borran al actualizar.
            {data && !data.isProduction && (
              <span className="mt-1 block text-amber-600 dark:text-amber-400">
                Nota: los paquetes web .zip se activan en vivo cuando el servidor corre en modo producción (EXE o servidor publicado).
              </span>
            )}
          </div>
        </div>
      </section>

      {/* RELEASE HISTORY */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            Historial de versiones ({data?.manifest.releases.length ?? 0})
          </h2>
          <div className="flex flex-wrap gap-1.5">
            {(['all', 'windows', 'android', 'web'] as const).map((tab) => {
              const active = filterPlatform === tab;
              const label =
                tab === 'all' ? 'Todas' : PLATFORM_META[tab].label;
              return (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setFilterPlatform(tab)}
                  className={`min-h-[34px] rounded-lg px-3 text-xs font-bold transition-colors ${
                    active
                      ? 'bg-blue-600 text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>

        {filteredReleases.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 py-10 text-center text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
            Aún no hay versiones subidas en esta categoría.
          </div>
        ) : (
          <div className="space-y-3">
            {filteredReleases.map((rec) => {
              const meta = PLATFORM_META[rec.platform];
              const Icon = meta.icon;
              const isExpanded = expandedScanId === rec.id;
              const isBusy = busyId === rec.id;
              const isActive = rec.status === 'active';

              return (
                <div
                  key={rec.id}
                  className={`rounded-xl border p-4 transition-colors ${
                    isActive
                      ? `${meta.border} bg-slate-50/70 dark:bg-slate-950/50`
                      : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex min-w-0 items-start gap-3">
                      <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${meta.accentBg} ${meta.accentText}`}>
                        <Icon className="h-5 w-5" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-sm font-bold text-slate-900 dark:text-white">
                            v{rec.version}
                          </span>
                          <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                            {meta.label} · {variantLabel(rec.variant)}
                          </span>
                          {rec.status === 'active' && (
                            <span className="rounded-md bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                              ACTIVA
                            </span>
                          )}
                          {rec.status === 'draft' && (
                            <span className="rounded-md bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300">
                              BORRADOR
                            </span>
                          )}
                          {rec.status === 'archived' && (
                            <span className="rounded-md bg-slate-200/80 px-2 py-0.5 text-[10px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-400">
                              ARCHIVADA
                            </span>
                          )}
                          {rec.mandatory && (
                            <span className="rounded-md bg-red-500/15 px-2 py-0.5 text-[10px] font-bold text-red-700 dark:text-red-300">
                              OBLIGATORIA
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                          <span className="max-w-[260px] truncate" title={rec.originalName}>
                            {rec.originalName}
                          </span>
                          <span className="tabular-nums">{formatBytes(rec.sizeBytes)}</span>
                          <span>Subida {formatDateShort(rec.uploadedAt)}</span>
                          <span className="tabular-nums">{rec.downloadCount} descarga(s)</span>
                        </div>
                        {rec.notes && (
                          <p className="mt-1.5 whitespace-pre-line text-xs text-slate-700 dark:text-slate-300">
                            {rec.notes}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {!isActive && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleActivate(rec)}
                          className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-emerald-600 px-3 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-60"
                        >
                          <Rocket className="h-3.5 w-3.5" />
                          <span>Activar</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setExpandedScanId(isExpanded ? null : rec.id)}
                        className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                      >
                        <ScanSearch className="h-3.5 w-3.5" />
                        <span>Escaneo</span>
                        {isExpanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleRescan(rec)}
                        title="Re-escanear e inspeccionar SHA-256"
                        className="flex h-[34px] w-[34px] items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 disabled:opacity-60 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                      >
                        <RefreshCw className={`h-3.5 w-3.5 ${isBusy ? 'animate-spin' : ''}`} />
                      </button>
                      {rec.status !== 'draft' && (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              triggerDirectDownload(
                                `/api/updates/download/${encodeURIComponent(rec.id)}`,
                                rec.originalName
                              )
                            }
                            title="Descargar archivo"
                            className="flex h-[34px] w-[34px] items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                          >
                            <Download className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void copyDownloadLink(rec)}
                            title="Copiar enlace de descarga"
                            className="flex h-[34px] w-[34px] items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                          >
                            <Copy className="h-3.5 w-3.5" />
                          </button>
                        </>
                      )}
                      {confirmDeleteId === rec.id ? (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleDelete(rec)}
                            className="min-h-[34px] rounded-lg bg-red-600 px-2.5 text-xs font-bold text-white hover:bg-red-700"
                          >
                            Confirmar
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="min-h-[34px] rounded-lg border border-slate-200 px-2 text-xs text-slate-600 dark:border-slate-700 dark:text-slate-300"
                          >
                            No
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(rec.id)}
                          title="Eliminar versión"
                          className="flex h-[34px] w-[34px] items-center justify-center rounded-lg border border-red-500/30 text-red-600 hover:bg-red-500/10 dark:text-red-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {isExpanded && renderScanDetails(rec.scan, rec.sha256)}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
