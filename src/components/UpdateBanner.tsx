import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Globe,
  Monitor,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  X,
} from 'lucide-react';
import {
  applyClientUpdate,
  compareVersions,
  formatBytes,
  getClientRuntimeInfo,
} from '../lib/updater';
import type {
  ClientRuntimeInfo,
  LatestUpdatesResponse,
  PublicReleaseInfo,
  UpdateProgressEvent,
} from '../lib/updater';

interface UpdateBannerProps {
  latestData: LatestUpdatesResponse | null;
  onRefreshCheck?: () => Promise<void>;
}

const AUTO_COUNTDOWN_SEC = 10;

export const UpdateBanner: React.FC<UpdateBannerProps> = ({ latestData }) => {
  const [runtime, setRuntime] = useState<ClientRuntimeInfo | null>(null);
  const [dismissedId, setDismissedId] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);
  const [progress, setProgress] = useState<UpdateProgressEvent | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [autoCancelledId, setAutoCancelledId] = useState<string | null>(null);

  const initialWebReleaseIdRef = useRef<string | null | undefined>(undefined);
  const autoTriggeredRef = useRef<string | null>(null);

  useEffect(() => {
    let active = true;
    void getClientRuntimeInfo().then((info) => {
      if (active) setRuntime(info);
    });
    return () => {
      active = false;
    };
  }, []);

  // Capture whichever web bundle was already loaded when this browser tab booted
  useEffect(() => {
    if (!latestData) return;
    if (initialWebReleaseIdRef.current === undefined) {
      initialWebReleaseIdRef.current = latestData.activeWebReleaseId ?? null;
    }
  }, [latestData]);

  const candidate: PublicReleaseInfo | null = React.useMemo(() => {
    if (!latestData || !runtime) return null;
    const allowDowngrade = Boolean(latestData.settings?.allowDowngrade);

    if (runtime.platform === 'windows') {
      const win = latestData.latest.windows;
      if (!win) return null;
      const cmp = compareVersions(win.version, runtime.version);
      if (cmp > 0 || (allowDowngrade && cmp !== 0)) return win;
      return null;
    }

    if (runtime.platform === 'android') {
      const andr = latestData.latest.android;
      if (!andr) return null;
      const cmp = compareVersions(andr.version, runtime.version);
      const codeHigher = andr.versionCode > runtime.versionCode;
      if (cmp > 0 || (cmp === 0 && codeHigher) || (allowDowngrade && (cmp !== 0 || codeHigher))) {
        return andr;
      }
      return null;
    }

    // Web / PWA: trigger when active web release changed AFTER this tab booted (or server triggered rollback/update)
    const web = latestData.latest.web;
    const initialId = initialWebReleaseIdRef.current;
    if (initialId === undefined) return null;
    if (web && web.id !== initialId) {
      return web;
    }
    if (!web && initialId !== null && latestData.triggeredPlatform === 'web') {
      return {
        id: 'web_base_rollback',
        platform: 'web',
        variant: 'web-bundle',
        version: latestData.serverVersion || runtime.version,
        versionCode: 0,
        originalName: 'CISTek ERP Web',
        sizeBytes: 0,
        sha256: '',
        notes: 'Se restauró la versión base del sistema web.',
        mandatory: false,
        publishedAt: latestData.updatedAt,
        downloadUrl: '',
      };
    }
    return null;
  }, [latestData, runtime]);

  const shouldAutoApply = React.useMemo(() => {
    if (!candidate || !latestData || !runtime) return false;
    if (autoCancelledId === candidate.id) return false;
    if (dismissedId === candidate.id && !candidate.mandatory) return false;
    if (runtime.platform === 'windows') {
      return Boolean(latestData.settings?.autoApplyDesktop) && runtime.isPackagedDesktop;
    }
    if (runtime.platform === 'android') {
      return Boolean(latestData.settings?.autoPromptAndroid) && runtime.hasNativeAndroidUpdater;
    }
    if (runtime.platform === 'web') {
      return Boolean(latestData.settings?.autoReloadWeb);
    }
    return false;
  }, [candidate, latestData, runtime, autoCancelledId, dismissedId]);

  const handleApply = useCallback(async () => {
    if (!candidate || !runtime || applying) return;
    setApplying(true);
    setCountdown(null);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await applyClientUpdate(candidate, runtime, (ev) => {
        setProgress(ev);
      });
      if (!res.ok) {
        setErrorMsg(res.error || 'No se pudo completar la actualización.');
        setApplying(false);
        return;
      }
      if (res.needsPermission) {
        setStatusMsg(
          'Habilita "Permitir desde esta fuente" en Android y vuelve a tocar "Actualizar ahora".'
        );
        setApplying(false);
        return;
      }
      if (res.devMode || res.message) {
        setStatusMsg(res.message || 'Actualización lista.');
        setApplying(false);
      }
    } catch (err) {
      setErrorMsg((err as Error).message || 'Error al aplicar la actualización.');
      setApplying(false);
    }
  }, [candidate, runtime, applying]);

  // Countdown timer when auto-update is enabled
  useEffect(() => {
    if (!candidate || !shouldAutoApply || applying || errorMsg) {
      setCountdown(null);
      return;
    }
    if (autoTriggeredRef.current === candidate.id) return;
    setCountdown(AUTO_COUNTDOWN_SEC);
    const interval = window.setInterval(() => {
      setCountdown((prev) => {
        if (prev === null) return null;
        if (prev <= 1) {
          window.clearInterval(interval);
          autoTriggeredRef.current = candidate.id;
          void handleApply();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(interval);
  }, [candidate, shouldAutoApply, applying, errorMsg, handleApply]);

  if (!candidate || !runtime) return null;
  if (!candidate.mandatory && dismissedId === candidate.id && !applying) return null;

  const PlatformIcon =
    candidate.platform === 'windows'
      ? Monitor
      : candidate.platform === 'android'
      ? Smartphone
      : Globe;
  const platformLabel =
    candidate.platform === 'windows'
      ? candidate.variant === 'portable'
        ? 'PC Portable'
        : 'PC Windows'
      : candidate.platform === 'android'
      ? 'Android APK'
      : 'Web / Sistema';

  return (
    <div
      className={
        candidate.mandatory
          ? 'fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm'
          : 'mb-4'
      }
    >
      <div
        className={`w-full rounded-2xl border border-blue-500/40 bg-white p-4 shadow-xl dark:border-blue-500/40 dark:bg-slate-900 ${
          candidate.mandatory ? 'max-w-lg p-6' : ''
        }`}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-600 text-white">
              <PlatformIcon className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Nueva actualización disponible · v{candidate.version}
                </h3>
                <span className="rounded-md bg-blue-600/15 px-2 py-0.5 text-[11px] font-bold text-blue-700 dark:text-blue-300">
                  {platformLabel}
                </span>
                {candidate.mandatory && (
                  <span className="rounded-md bg-amber-500/20 px-2 py-0.5 text-[11px] font-bold text-amber-700 dark:text-amber-300">
                    Obligatoria
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
                Tu equipo tiene <span className="font-mono font-semibold">v{runtime.version}</span>
                {candidate.sizeBytes > 0 ? ` · ${formatBytes(candidate.sizeBytes)}` : ''}
                {candidate.sha256 ? (
                  <span className="ml-1.5 inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                    <ShieldCheck className="h-3.5 w-3.5" />
                    SHA-256 verificado
                  </span>
                ) : null}
              </p>
              {candidate.notes && (
                <p className="mt-1.5 whitespace-pre-line text-xs leading-relaxed text-slate-700 dark:text-slate-300">
                  {candidate.notes}
                </p>
              )}
              {countdown !== null && countdown > 0 && !applying && (
                <p className="mt-1.5 text-xs font-semibold text-blue-600 tabular-nums dark:text-blue-400">
                  Actualizando automáticamente en {countdown}s...
                </p>
              )}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {countdown !== null && !candidate.mandatory && !applying && (
              <button
                type="button"
                onClick={() => {
                  setAutoCancelledId(candidate.id);
                  setCountdown(null);
                }}
                className="min-h-[38px] rounded-xl border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                Pausar auto
              </button>
            )}
            <button
              type="button"
              disabled={applying}
              onClick={() => void handleApply()}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-60"
            >
              {applying ? (
                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Download className="h-3.5 w-3.5" />
              )}
              <span>
                {applying
                  ? 'Actualizando...'
                  : candidate.platform === 'web'
                  ? 'Recargar ahora'
                  : 'Actualizar ahora'}
              </span>
            </button>
            {!candidate.mandatory && !applying && (
              <button
                type="button"
                aria-label="Posponer actualización"
                onClick={() => setDismissedId(candidate.id)}
                className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>

        {(applying || progress) && !errorMsg && (
          <div className="mt-3 space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-medium text-slate-600 dark:text-slate-300">
              <span>{progress?.message || 'Preparando actualización...'}</span>
              <span className="font-mono tabular-nums">{progress?.percent ?? 0}%</span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
              <div
                className="h-full rounded-full bg-blue-600 transition-all duration-200"
                style={{ width: `${Math.max(4, Math.min(100, progress?.percent ?? 0))}%` }}
              />
            </div>
          </div>
        )}

        {statusMsg && !errorMsg && (
          <div className="mt-3 flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs font-medium text-emerald-700 dark:text-emerald-300">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{statusMsg}</span>
          </div>
        )}

        {errorMsg && (
          <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs font-medium text-red-700 dark:text-red-300">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
            <button
              type="button"
              onClick={() => {
                setErrorMsg(null);
                setProgress(null);
                void handleApply();
              }}
              className="shrink-0 rounded-lg bg-red-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-red-700"
            >
              Reintentar
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
