import React, { useEffect, useRef, useState } from 'react';
import {
  Bell,
  Cloud,
  CloudDownload,
  CloudUpload,
  Download,
  HardDrive,
  Server,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import {
  downloadPortableBackupFile,
  getLatestCloudBackupMeta,
  getSignedInGoogleEmail,
  restoreCompanyBackupFromCloud,
  restorePortableBackupFile,
  uploadCompanyBackupToCloud,
  type CloudBackupMeta,
} from '../lib/cloudBackup';
import { syncCompanyToCloud } from '../lib/cloudMirror';
import { hasConfiguredFirestore } from '../lib/firebase';
import { googleSignIn } from '../lib/googleAuth';
import type { DesktopSettings } from '../lib/notifications';
import {
  getCustomServerBaseUrl,
  getEffectiveServerOrigin,
  getTunnelHeaders,
  isElectronApp,
  setCustomServerBaseUrl,
  testServerConnection,
} from '../lib/serverConnection';
import {
  DEFAULT_ALERT_SOUND_ID,
  DEFAULT_CALENDAR_SOUND_ID,
  DEFAULT_CHAT_SOUND_ID,
  DEFAULT_NOTIF_DURATION_SEC,
  SOUND_CATALOG,
  playCatalogSound,
  readAudioFileAsDataUrl,
} from '../lib/soundCatalog';
import type { CustomSoundEntry, PublicCompany, UserPreferences, UserRole } from '../types/erp';

interface PreferencesModalProps {
  open: boolean;
  prefs: UserPreferences;
  company?: PublicCompany;
  username?: string;
  role?: UserRole;
  onSave: (prefs: UserPreferences) => Promise<void>;
  onBackupRestored?: () => void;
  notify?: (title: string, msg: string) => void;
  onClose: () => void;
}

export const PreferencesModal: React.FC<PreferencesModalProps> = ({
  open,
  prefs,
  company,
  username,
  role,
  onSave,
  onBackupRestored,
  notify,
  onClose,
}) => {
  const [tema, setTema] = useState<'dark' | 'light'>(prefs.tema || 'dark');
  const [layout, setLayout] = useState<'layout-left' | 'layout-right' | 'layout-bottom'>(
    prefs.layout || 'layout-left'
  );
  const [chatSize, setChatSize] = useState<number>(prefs.chat_size || 13);
  const [formatoHora, setFormatoHora] = useState<'12' | '24'>(prefs.formato_hora || '12');

  const [notifDuration, setNotifDuration] = useState<number>(
    prefs.notif_duration ?? DEFAULT_NOTIF_DURATION_SEC
  );
  const [alertSound, setAlertSound] = useState<string>(
    prefs.alert_sound || DEFAULT_ALERT_SOUND_ID
  );
  const [calendarSound, setCalendarSound] = useState<string>(
    prefs.calendar_sound || DEFAULT_CALENDAR_SOUND_ID
  );
  const [chatSound, setChatSound] = useState<string>(prefs.chat_sound || DEFAULT_CHAT_SOUND_ID);
  const [customSounds, setCustomSounds] = useState<Record<string, CustomSoundEntry>>(
    prefs.custom_sounds || {}
  );
  const [soundError, setSoundError] = useState('');

  // Multi-device real-time sync URL
  const [serverUrl, setServerUrl] = useState(() => getCustomServerBaseUrl());
  const [lanInfo, setLanInfo] = useState<string[]>([]);
  const [serverMsg, setServerMsg] = useState('');
  const [serverMsgOk, setServerMsgOk] = useState(true);
  const [testingServer, setTestingServer] = useState(false);

  const [saving, setSaving] = useState(false);

  // Desktop server settings & Google/portable backup
  const isDesktop = isElectronApp();
  const canManageBackup = Boolean(company && (role === 'admin' || role === 'creador'));
  const [desktopSettings, setDesktopSettings] = useState<DesktopSettings>({
    minimizeToTray: true,
    autoStart: false,
    backupOnQuit: true,
  });
  const [googleEmail, setGoogleEmail] = useState<string | null>(null);
  const [backupMeta, setBackupMeta] = useState<CloudBackupMeta | null>(null);
  const [backupBusy, setBackupBusy] = useState<string | null>(null);
  const [backupMsg, setBackupMsg] = useState('');
  const [backupMsgOk, setBackupMsgOk] = useState(true);
  const [confirmCloudRestore, setConfirmCloudRestore] = useState(false);
  const [pendingJsonFile, setPendingJsonFile] = useState<File | null>(null);
  const jsonInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setTema(prefs.tema || 'dark');
    setLayout(prefs.layout || 'layout-left');
    setChatSize(prefs.chat_size || 13);
    setFormatoHora(prefs.formato_hora || '12');
    setNotifDuration(prefs.notif_duration ?? DEFAULT_NOTIF_DURATION_SEC);
    setAlertSound(prefs.alert_sound || DEFAULT_ALERT_SOUND_ID);
    setCalendarSound(prefs.calendar_sound || DEFAULT_CALENDAR_SOUND_ID);
    setChatSound(prefs.chat_sound || DEFAULT_CHAT_SOUND_ID);
    setCustomSounds(prefs.custom_sounds || {});
    setServerUrl(getCustomServerBaseUrl());
    setSoundError('');
    setServerMsg('');
    setServerMsgOk(true);
    setBackupMsg('');
    setBackupMsgOk(true);
    setConfirmCloudRestore(false);
    setPendingJsonFile(null);

    const origin = getEffectiveServerOrigin();
    fetch(`${origin}/api/server-info`, { headers: getTunnelHeaders(origin) })
      .then((r) =>
        r.ok && (r.headers.get('content-type') || '').includes('application/json') ? r.json() : null
      )
      .then((d: { lanUrls?: string[] } | null) => {
        if (d?.lanUrls) setLanInfo(d.lanUrls);
      })
      .catch(() => {});

    if (isDesktop && window.cistekDesktop?.getDesktopSettings) {
      void window.cistekDesktop
        .getDesktopSettings()
        .then((s) => setDesktopSettings(s))
        .catch(() => {});
    }

    if (canManageBackup && company) {
      const email = getSignedInGoogleEmail();
      setGoogleEmail(email);
      if (email && hasConfiguredFirestore) {
        void getLatestCloudBackupMeta(company.id)
          .then((meta) => setBackupMeta(meta))
          .catch(() => setBackupMeta(null));
      } else {
        setBackupMeta(null);
      }
    }
  }, [open, prefs, isDesktop, canManageBackup, company]);

  if (!open) return null;

  const handleUploadCustomSound = async (
    slot: 'alert' | 'calendar' | 'chat',
    file: File | undefined
  ) => {
    if (!file) return;
    setSoundError('');
    try {
      const dataUrl = await readAudioFileAsDataUrl(file);
      const entry: CustomSoundEntry = {
        name: file.name,
        filename: file.name,
        dataUrl,
      };
      const nextMap = { ...customSounds, [slot]: entry };
      setCustomSounds(nextMap);
      const val = `custom:${slot}`;
      if (slot === 'alert') setAlertSound(val);
      if (slot === 'calendar') setCalendarSound(val);
      if (slot === 'chat') setChatSound(val);
      playCatalogSound(val, nextMap);
    } catch (err) {
      setSoundError((err as Error).message);
    }
  };

  const renderSoundRow = (
    label: string,
    slot: 'alert' | 'calendar' | 'chat',
    value: string,
    onChange: (val: string) => void
  ) => {
    const customEntry = customSounds[slot];
    return (
      <div className="space-y-1.5 rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">{label}</span>
          {customEntry && (
            <span className="max-w-[160px] truncate text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
              PC: {customEntry.name}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          <select
            value={value}
            onChange={(e) => onChange(e.target.value)}
            className="min-h-[40px] min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-900"
          >
            {customEntry && (
              <option value={`custom:${slot}`}>Audio Propio ({customEntry.name})</option>
            )}
            {SOUND_CATALOG.map((item) => (
              <option key={item.id} value={item.id}>
                {item.nombre}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => playCatalogSound(value, customSounds)}
            title="Probar sonido"
            className="inline-flex h-[40px] shrink-0 items-center gap-1 rounded-lg border border-blue-500/40 bg-blue-500/10 px-2.5 text-xs font-semibold text-blue-600 hover:bg-blue-500/20 dark:text-blue-400"
          >
            <Volume2 className="h-3.5 w-3.5" />
            <span>Probar</span>
          </button>
          <label
            title="Asignar sonido desde tu ordenador o celular"
            className="inline-flex h-[40px] shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Upload className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Subir</span>
            <input
              type="file"
              accept="audio/*,.mp3,.wav,.ogg,.m4a"
              className="hidden"
              onChange={(e) => void handleUploadCustomSound(slot, e.target.files?.[0])}
            />
          </label>
        </div>
      </div>
    );
  };

  const handleApplyServerUrl = async () => {
    const trimmed = serverUrl.trim();
    setServerMsg('');
    if (!trimmed) {
      setCustomServerBaseUrl(null);
      setServerMsgOk(true);
      setServerMsg('Restaurado a servidor automático. Recarga si cambiaste de servidor.');
      return;
    }
    setTestingServer(true);
    try {
      const result = await testServerConnection(trimmed);
      if (!result.ok) {
        setServerMsgOk(false);
        setServerMsg(result.error || 'No se pudo conectar con ese servidor.');
        return;
      }
      setCustomServerBaseUrl(result.origin);
      setServerUrl(result.origin);
      if (result.lanUrls.length > 0) setLanInfo(result.lanUrls);
      setServerMsgOk(true);
      setServerMsg(`Conectado a ${result.origin}. Recarga la app para sincronizar con ese servidor.`);
    } finally {
      setTestingServer(false);
    }
  };

  const handleToggleDesktopSetting = async (key: keyof DesktopSettings, value: boolean) => {
    setDesktopSettings((prev) => ({ ...prev, [key]: value }));
    if (!window.cistekDesktop?.setDesktopSettings) return;
    try {
      const updated = await window.cistekDesktop.setDesktopSettings({ [key]: value });
      setDesktopSettings(updated);
    } catch {
      // Revert silently if unavailable
    }
  };

  const handleConnectGoogleBackup = async () => {
    if (!company) return;
    setBackupBusy('google');
    setBackupMsg('');
    try {
      await googleSignIn();
      await syncCompanyToCloud(company, { username: username || 'Admin', role: role || 'admin' });
      const email = getSignedInGoogleEmail();
      setGoogleEmail(email);
      if (email && hasConfiguredFirestore) {
        const meta = await getLatestCloudBackupMeta(company.id);
        setBackupMeta(meta);
      }
      setBackupMsgOk(true);
      setBackupMsg(
        email ? `Cuenta de Google conectada (${email}).` : 'Cuenta de Google vinculada.'
      );
    } catch (err) {
      setBackupMsgOk(false);
      setBackupMsg((err as Error).message || 'No se pudo conectar con Google.');
    } finally {
      setBackupBusy(null);
    }
  };

  const handleUploadCloudBackup = async () => {
    if (!company) return;
    setBackupBusy('upload');
    setBackupMsg('');
    try {
      const res = await uploadCompanyBackupToCloud(company, username || 'Admin');
      const meta = await getLatestCloudBackupMeta(company.id);
      setBackupMeta(meta);
      const text = `Respaldo #${res.revision} subido (${res.totalRecords} registros desde ${res.hostName}).`;
      setBackupMsgOk(true);
      setBackupMsg(text);
      notify?.('Respaldo en Google', text);
    } catch (err) {
      setBackupMsgOk(false);
      setBackupMsg((err as Error).message || 'Error al subir respaldo a Google.');
    } finally {
      setBackupBusy(null);
    }
  };

  const handleRestoreCloudBackup = async () => {
    if (!company) return;
    setBackupBusy('restore');
    setBackupMsg('');
    try {
      const res = await restoreCompanyBackupFromCloud(company.id);
      setConfirmCloudRestore(false);
      const text = `Restauración completa (${res.restoredFiles} archivo(s), ${res.restoredUsers} usuario(s)).`;
      setBackupMsgOk(true);
      setBackupMsg(text);
      notify?.('Respaldo Restaurado', text);
      onBackupRestored?.();
    } catch (err) {
      setBackupMsgOk(false);
      setBackupMsg((err as Error).message || 'Error al restaurar desde Google.');
    } finally {
      setBackupBusy(null);
    }
  };

  const handleDownloadJsonBackup = async () => {
    setBackupBusy('export');
    setBackupMsg('');
    try {
      const res = await downloadPortableBackupFile();
      setBackupMsgOk(true);
      setBackupMsg(`Archivo descargado: ${res.fileName} (${res.totalRecords} registros).`);
    } catch (err) {
      setBackupMsgOk(false);
      setBackupMsg((err as Error).message || 'No se pudo exportar el respaldo.');
    } finally {
      setBackupBusy(null);
    }
  };

  const handleConfirmImportJson = async () => {
    if (!pendingJsonFile) return;
    setBackupBusy('import');
    setBackupMsg('');
    try {
      const res = await restorePortableBackupFile(pendingJsonFile);
      setPendingJsonFile(null);
      const text = `Respaldo importado (${res.restoredFiles} archivo(s), ${res.restoredUsers} usuario(s)).`;
      setBackupMsgOk(true);
      setBackupMsg(text);
      notify?.('Respaldo Importado', text);
      onBackupRestored?.();
    } catch (err) {
      setBackupMsgOk(false);
      setBackupMsg((err as Error).message || 'No se pudo importar el archivo.');
    } finally {
      setBackupBusy(null);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSave({
        ...prefs,
        tema,
        layout,
        chat_size: chatSize,
        formato_hora: formatoHora,
        notif_duration: notifDuration,
        alert_sound: alertSound,
        calendar_sound: calendarSound,
        chat_sound: chatSound,
        custom_sounds: customSounds,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
      <form
        onSubmit={handleSubmit}
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="mb-5 flex items-center justify-between">
          <h2 className="text-lg font-bold text-slate-900 dark:text-white">
            Preferencias, Alertas y Sonidos
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="flex h-10 w-10 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-600 dark:text-slate-300">
                Tema Visual
              </label>
              <select
                value={tema}
                onChange={(e) => setTema(e.target.value as 'dark' | 'light')}
                className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="dark">Modo Oscuro</option>
                <option value="light">Modo Claro</option>
              </select>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-600 dark:text-slate-300">
                Formato de Reloj
              </label>
              <select
                value={formatoHora}
                onChange={(e) => setFormatoHora(e.target.value as '12' | '24')}
                className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="12">12 Horas (AM / PM)</option>
                <option value="24">24 Horas</option>
              </select>
            </div>
          </div>

          <div className="hidden lg:block">
            <label className="mb-1.5 block text-xs font-medium text-slate-600 dark:text-slate-300">
              Ubicación del Menú en PC
            </label>
            <select
              value={layout}
              onChange={(e) =>
                setLayout(e.target.value as 'layout-left' | 'layout-right' | 'layout-bottom')
              }
              className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
            >
              <option value="layout-left">Izquierda (Panel Clásico)</option>
              <option value="layout-right">Derecha (Panel Inverso)</option>
              <option value="layout-bottom">Abajo (Barra Horizontal)</option>
            </select>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-600 dark:text-slate-300">
              Tamaño de Texto en Chat ({chatSize}px)
            </label>
            <input
              type="range"
              min={11}
              max={18}
              value={chatSize}
              onChange={(e) => setChatSize(Number(e.target.value))}
              className="w-full accent-blue-600"
            />
          </div>

          {/* NOTIFICACIONES VISIBLES Y CATÁLOGO DE 20 SONIDOS */}
          <div className="space-y-3 border-t border-slate-200 pt-4 dark:border-slate-800">
            <div className="flex items-center gap-2 text-blue-600 dark:text-blue-400">
              <Bell className="h-4 w-4" />
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Notificaciones Visibles y Catálogo (20 Sonidos)
              </h3>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-600 dark:text-slate-300">
                Tiempo Visible en Pantalla (Windows y Android)
              </label>
              <select
                value={String(notifDuration)}
                onChange={(e) => setNotifDuration(Number(e.target.value))}
                className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="5">5 segundos</option>
                <option value="10">10 segundos (Default recomendado)</option>
                <option value="15">15 segundos</option>
                <option value="20">20 segundos</option>
                <option value="30">30 segundos</option>
                <option value="60">60 segundos</option>
                <option value="0">Mantener fija hasta cerrar manualmente</option>
              </select>
            </div>

            {soundError && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
                {soundError}
              </div>
            )}

            {renderSoundRow('Sonido para Alertas y Tareas', 'alert', alertSound, setAlertSound)}
            {renderSoundRow(
              'Sonido para Calendario y Agenda',
              'calendar',
              calendarSound,
              setCalendarSound
            )}
            {renderSoundRow('Sonido para Mensajes y Chat', 'chat', chatSound, setChatSound)}
          </div>

          {/* SINCRONIZACIÓN MULTI-DISPOSITIVO */}
          <div className="space-y-2.5 border-t border-slate-200 pt-4 dark:border-slate-800">
            <div className="flex items-center gap-2 text-emerald-600 dark:text-emerald-400">
              <Server className="h-4 w-4" />
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Sincronización PC EXE + Android en Tiempo Real
              </h3>
            </div>
            {lanInfo.length > 0 && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-[11px] text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300">
                <div className="font-semibold">Direcciones disponibles en tu red local:</div>
                <div className="mt-1 space-y-0.5 font-mono text-blue-600 dark:text-blue-400">
                  {lanInfo.map((u) => (
                    <div key={u}>{u}</div>
                  ))}
                </div>
              </div>
            )}
            <div className="flex gap-2">
              <input
                type="text"
                value={serverUrl}
                onChange={(e) => setServerUrl(e.target.value)}
                placeholder="Ej. http://192.168.1.50:3000 o https://tu-servidor.com"
                className="min-h-[40px] flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
              />
              <button
                type="button"
                disabled={testingServer}
                onClick={() => void handleApplyServerUrl()}
                className="min-h-[40px] rounded-xl border border-slate-300 px-3 text-xs font-semibold hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:hover:bg-slate-800"
              >
                {testingServer ? 'Probando...' : 'Probar y Fijar'}
              </button>
            </div>
            {serverMsg && (
              <p
                className={`text-[11px] font-medium ${
                  serverMsgOk
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-amber-600 dark:text-amber-400'
                }`}
              >
                {serverMsg}
              </p>
            )}
          </div>

          {/* SERVIDOR LOCAL Y RESPALDO EN GOOGLE */}
          {(isDesktop || canManageBackup) && (
            <div className="space-y-3 border-t border-slate-200 pt-4 dark:border-slate-800">
              <div className="flex items-center gap-2 text-indigo-600 dark:text-indigo-400">
                <HardDrive className="h-4 w-4" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Servidor Local y Respaldo en Google
                </h3>
              </div>

              {isDesktop && (
                <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950">
                  <label className="flex cursor-pointer items-center justify-between gap-3 text-xs text-slate-700 dark:text-slate-200">
                    <span>Iniciar automáticamente al encender Windows</span>
                    <input
                      type="checkbox"
                      checked={desktopSettings.autoStart}
                      onChange={(e) => void handleToggleDesktopSetting('autoStart', e.target.checked)}
                      className="h-4 w-4 accent-blue-600"
                    />
                  </label>
                  <label className="flex cursor-pointer items-center justify-between gap-3 text-xs text-slate-700 dark:text-slate-200">
                    <span>Mantener servidor en segundo plano al cerrar la ventana (X)</span>
                    <input
                      type="checkbox"
                      checked={desktopSettings.minimizeToTray}
                      onChange={(e) =>
                        void handleToggleDesktopSetting('minimizeToTray', e.target.checked)
                      }
                      className="h-4 w-4 accent-blue-600"
                    />
                  </label>
                  <label className="flex cursor-pointer items-center justify-between gap-3 text-xs text-slate-700 dark:text-slate-200">
                    <span>Subir respaldo automático a Google al salir por completo</span>
                    <input
                      type="checkbox"
                      checked={desktopSettings.backupOnQuit}
                      onChange={(e) =>
                        void handleToggleDesktopSetting('backupOnQuit', e.target.checked)
                      }
                      className="h-4 w-4 accent-blue-600"
                    />
                  </label>
                </div>
              )}

              {canManageBackup && (
                <div className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs">
                      <Cloud className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                      <span className="font-semibold text-slate-700 dark:text-slate-200">
                        {googleEmail ? `Google: ${googleEmail}` : 'Google no conectado'}
                      </span>
                    </div>
                    {!googleEmail && hasConfiguredFirestore && (
                      <button
                        type="button"
                        disabled={backupBusy !== null}
                        onClick={() => void handleConnectGoogleBackup()}
                        className="rounded-lg bg-blue-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
                      >
                        {backupBusy === 'google' ? 'Conectando...' : 'Conectar cuenta de Google'}
                      </button>
                    )}
                  </div>

                  {hasConfiguredFirestore && backupMeta && (
                    <div className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-[11px] text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
                      Último respaldo: <strong>#{backupMeta.revision}</strong> ·{' '}
                      {backupMeta.totalRecords} registros · Equipo {backupMeta.hostName}
                      {backupMeta.updatedAtIso
                        ? ` · ${new Date(backupMeta.updatedAtIso).toLocaleString('es-MX')}`
                        : ''}
                    </div>
                  )}

                  {hasConfiguredFirestore && (
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <button
                        type="button"
                        disabled={backupBusy !== null || !googleEmail}
                        onClick={() => void handleUploadCloudBackup()}
                        className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                      >
                        <CloudUpload className="h-3.5 w-3.5" />
                        <span>
                          {backupBusy === 'upload' ? 'Subiendo...' : 'Subir respaldo a Google'}
                        </span>
                      </button>
                      <button
                        type="button"
                        disabled={backupBusy !== null || !googleEmail}
                        onClick={() => setConfirmCloudRestore(true)}
                        className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg border border-amber-500/50 bg-amber-500/10 px-3 text-xs font-semibold text-amber-700 hover:bg-amber-500/20 disabled:opacity-50 dark:text-amber-300"
                      >
                        <CloudDownload className="h-3.5 w-3.5" />
                        <span>Restaurar desde Google</span>
                      </button>
                    </div>
                  )}

                  {confirmCloudRestore && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-400 bg-amber-50 px-3 py-2 text-[11px] text-amber-900 dark:border-amber-700 dark:bg-amber-950/50 dark:text-amber-200">
                      <span>
                        Se guardará una copia local de seguridad antes de reemplazar los datos. ¿Continuar?
                      </span>
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => setConfirmCloudRestore(false)}
                          className="rounded-md border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                        >
                          No
                        </button>
                        <button
                          type="button"
                          disabled={backupBusy !== null}
                          onClick={() => void handleRestoreCloudBackup()}
                          className="rounded-md bg-amber-600 px-2.5 py-1 font-semibold text-white hover:bg-amber-700 disabled:opacity-60"
                        >
                          {backupBusy === 'restore' ? 'Restaurando...' : 'Sí, restaurar'}
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-1 gap-2 border-t border-slate-200 pt-2 dark:border-slate-800 sm:grid-cols-2">
                    <button
                      type="button"
                      disabled={backupBusy !== null}
                      onClick={() => void handleDownloadJsonBackup()}
                      className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>{backupBusy === 'export' ? 'Exportando...' : 'Descargar .json'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={backupBusy !== null}
                      onClick={() => jsonInputRef.current?.click()}
                      className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      <Upload className="h-3.5 w-3.5" />
                      <span>Importar .json</span>
                    </button>
                    <input
                      ref={jsonInputRef}
                      type="file"
                      accept=".json,application/json"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0] || null;
                        e.target.value = '';
                        setPendingJsonFile(file);
                      }}
                    />
                  </div>

                  {pendingJsonFile && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-blue-400 bg-blue-50 px-3 py-2 text-[11px] text-blue-900 dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-200">
                      <span className="truncate">Importar {pendingJsonFile.name}?</span>
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => setPendingJsonFile(null)}
                          className="rounded-md border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                        >
                          Cancelar
                        </button>
                        <button
                          type="button"
                          disabled={backupBusy !== null}
                          onClick={() => void handleConfirmImportJson()}
                          className="rounded-md bg-blue-600 px-2.5 py-1 font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
                        >
                          {backupBusy === 'import' ? 'Importando...' : 'Confirmar'}
                        </button>
                      </div>
                    </div>
                  )}

                  {backupMsg && (
                    <p
                      className={`text-[11px] font-medium ${
                        backupMsgOk
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-red-600 dark:text-red-400'
                      }`}
                    >
                      {backupMsg}
                    </p>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="mt-6 flex gap-2">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] flex-1 rounded-xl border border-slate-200 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={saving}
            className="min-h-[44px] flex-1 rounded-xl bg-blue-600 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
          >
            {saving ? 'Guardando...' : 'Aplicar Cambios'}
          </button>
        </div>
      </form>
    </div>
  );
};
