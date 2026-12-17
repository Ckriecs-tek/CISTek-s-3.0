import React, { useEffect, useState } from 'react';
import {
  Bell,
  Check,
  CheckCheck,
  ChevronDown,
  Cloud,
  Crown,
  Edit3,
  ListTodo,
  Paperclip,
  Pin,
  Plus,
  Sparkles,
  StickyNote,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import { apiRequest, buildUploadUrl, uploadFile } from '../lib/api';
import { syncTransactionToCloud } from '../lib/cloudMirror';
import { enqueueOfflineOp, isOfflineNetworkError, makeClientTxId } from '../lib/offlineSync';
import { DEFAULT_ALERT_SOUND_ID, SOUND_CATALOG, playCatalogSound } from '../lib/soundCatalog';
import type {
  AlertItem,
  CustomAlertButton,
  PostItNote,
  UserPreferences,
  UserRole,
} from '../types/erp';

interface DashboardModuleProps {
  companyId: string;
  username: string;
  role: UserRole;
  users: Array<{ nombre: string; correo: string; role: UserRole }>;
  alertas: AlertItem[];
  botones: CustomAlertButton[];
  notas: PostItNote[];
  prefs: UserPreferences;
  onLocalAlertAdd?: (al: AlertItem) => void;
  onLocalNoteAdd?: (note: PostItNote) => void;
  notify: (title: string, msg: string) => void;
}

const DAYS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
const MONTHS = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
];

export const DashboardModule: React.FC<DashboardModuleProps> = ({
  companyId,
  username,
  role,
  users,
  alertas,
  botones,
  notas,
  prefs,
  onLocalAlertAdd,
  onLocalNoteAdd,
  notify,
}) => {
  const isAdmin = role === 'admin' || role === 'creador';
  const [now, setNow] = useState(() => new Date());
  const [weatherTemp, setWeatherTemp] = useState<string>('-- °C');

  // Recipients & custom alert button modal
  const [quickDest, setQuickDest] = useState<string[]>(['GENERAL']);
  const [adminDest, setAdminDest] = useState<string[]>(['GENERAL']);
  const [btnModalOpen, setBtnModalOpen] = useState(false);
  const [btnEditId, setBtnEditId] = useState('');
  const [btnName, setBtnName] = useState('');
  const [btnPriority, setBtnPriority] = useState<'Baja' | 'Media' | 'Alta'>('Media');
  const [btnColor, setBtnColor] = useState('#2563eb');
  const [btnSound, setBtnSound] = useState(prefs.alert_sound || DEFAULT_ALERT_SOUND_ID);

  // Personal & Admin tasks
  const [ownDesc, setOwnDesc] = useState('');
  const [ownPri, setOwnPri] = useState<'Baja' | 'Media' | 'Alta'>('Media');
  const [adminDesc, setAdminDesc] = useState('');
  const [adminPri, setAdminPri] = useState<'Baja' | 'Media' | 'Alta'>('Media');
  const [adminFile, setAdminFile] = useState<File | null>(null);

  // Post-it
  const [noteTitle, setNoteTitle] = useState('');
  const [noteBody, setNoteBody] = useState('');

  // Operational history filter & inline edit
  const [filterMode, setFilterMode] = useState<'todas' | 'pendientes' | 'finalizadas'>('todas');
  const [filterDate, setFilterDate] = useState('');
  const [editingAlertId, setEditingAlertId] = useState<string | null>(null);
  const [editingAlertText, setEditingAlertText] = useState('');

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    fetch('https://api.open-meteo.com/v1/forecast?latitude=18.8942&longitude=-96.9353&current_weather=true')
      .then((r) => r.json())
      .then((d) => {
        if (d?.current_weather?.temperature !== undefined) {
          setWeatherTemp(`${Math.round(d.current_weather.temperature)} °C`);
        }
      })
      .catch(() => {});
  }, []);

  const toggleRecipient = (list: string[], setList: (v: string[]) => void, value: string) => {
    if (list.includes(value)) {
      const next = list.filter((x) => x !== value);
      setList(next.length > 0 ? next : ['GENERAL']);
    } else {
      setList([...list, value]);
    }
  };

  const sendAlert = async (payload: {
    asunto: string;
    prioridad: 'Baja' | 'Media' | 'Alta';
    destinatarios: string[];
    sonido?: string;
    adjunto?: string;
  }) => {
    const resolvedSonido = payload.sonido || prefs.alert_sound || DEFAULT_ALERT_SOUND_ID;
    const payloadWithSound = { ...payload, sonido: resolvedSonido };
    const clientTxId = makeClientTxId('alert');
    const queueOffline = () => {
      const nowD = new Date();
      const fecha = nowD.toISOString().slice(0, 10);
      const hora = nowD.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' });
      enqueueOfflineOp({
        clientTxId,
        companyId,
        kind: 'alert',
        endpoint: '/api/alerts',
        method: 'POST',
        payload: payloadWithSound,
        summary: `Alerta: ${payload.asunto}`,
        total: 0,
        registradoPor: username,
        createdAtIso: nowD.toISOString(),
      });
      onLocalAlertAdd?.({
        id: clientTxId,
        emisor: username,
        destinatarios: payload.destinatarios,
        asunto: payload.asunto,
        prioridad: payload.prioridad,
        sonido: resolvedSonido,
        adjunto: payload.adjunto,
        hora,
        fecha_creacion: fecha,
        aceptado_por: null,
        atendido: false,
      });
      notify('Alerta Guardada Offline', 'Se enviará al equipo automáticamente al volver la señal.');
    };

    if (!navigator.onLine) {
      queueOffline();
      return;
    }

    try {
      await apiRequest('/api/alerts', {
        method: 'POST',
        body: JSON.stringify({ ...payloadWithSound, clientTxId }),
      });
      void syncTransactionToCloud({
        companyId,
        clientTxId,
        kind: 'alert',
        total: 0,
        concepto: payload.asunto,
        registradoPor: username,
        status: 'synced',
      });
      notify('Alerta', 'Enviada al equipo.');
    } catch (err) {
      if (isOfflineNetworkError(err)) {
        queueOffline();
      } else {
        notify('Error', (err as Error).message);
      }
    }
  };

  const saveCustomButton = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!btnName.trim()) return;
    try {
      await apiRequest('/api/alert-buttons', {
        method: 'POST',
        body: JSON.stringify({
          id: btnEditId || undefined,
          nombre: btnName,
          prioridad: btnPriority,
          color: btnColor,
          sonido: btnSound || DEFAULT_ALERT_SOUND_ID,
        }),
      });
      setBtnModalOpen(false);
      setBtnEditId('');
      setBtnName('');
      setBtnSound(prefs.alert_sound || DEFAULT_ALERT_SOUND_ID);
    } catch (err) {
      notify('Error', (err as Error).message);
    }
  };

  const deleteCustomButton = async (id: string) => {
    await apiRequest(`/api/alert-buttons/${id}`, { method: 'DELETE' });
  };

  const handleOwnTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ownDesc.trim()) return;
    await sendAlert({
      asunto: `TAREA: ${ownDesc.trim()}`,
      prioridad: ownPri,
      destinatarios: [username],
    });
    setOwnDesc('');
  };

  const handleAdminTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminDesc.trim()) return;
    let adjunto = '';
    if (adminFile) {
      const up = await uploadFile(adminFile);
      adjunto = up.filename;
    }
    await sendAlert({
      asunto: `ASIGNACIÓN: ${adminDesc.trim()}`,
      prioridad: adminPri,
      destinatarios: adminDest,
      adjunto,
    });
    setAdminDesc('');
    setAdminFile(null);
  };

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteTitle.trim() || !noteBody.trim()) return;
    const asunto = noteTitle.trim();
    const info = noteBody.trim();
    const clientTxId = makeClientTxId('note');
    const queueOffline = () => {
      const nowD = new Date();
      enqueueOfflineOp({
        clientTxId,
        companyId,
        kind: 'note',
        endpoint: '/api/notes',
        method: 'POST',
        payload: { asunto, info },
        summary: `Post-it: ${asunto}`,
        total: 0,
        registradoPor: username,
        createdAtIso: nowD.toISOString(),
      });
      onLocalNoteAdd?.({
        id: clientTxId,
        clientTxId,
        asunto,
        info,
        fecha: nowD.toLocaleString('es-MX'),
      });
      setNoteTitle('');
      setNoteBody('');
      notify('Nota Guardada Offline', 'Tu post-it se sincronizará cuando regrese el servidor.');
    };

    if (!navigator.onLine) {
      queueOffline();
      return;
    }

    try {
      await apiRequest('/api/notes', {
        method: 'POST',
        body: JSON.stringify({ asunto, info, clientTxId }),
      });
      setNoteTitle('');
      setNoteBody('');
    } catch (err) {
      if (isOfflineNetworkError(err)) {
        queueOffline();
      } else {
        notify('Error', (err as Error).message);
      }
    }
  };

  const handleDeleteNote = async (id: string) => {
    await apiRequest(`/api/notes/${id}`, { method: 'DELETE' });
  };

  const visibleAlerts = [...alertas].reverse().filter((a) => {
    if (a.oculta_dashboard) return false;
    if (filterMode === 'pendientes' && a.atendido) return false;
    if (filterMode === 'finalizadas') {
      if (!a.atendido) return false;
      if (filterDate && a.fecha_fin !== filterDate) return false;
    }
    const destLower = (a.destinatarios || []).map((d) => d.toLowerCase());
    const isDest = destLower.includes(username.toLowerCase()) || destLower.includes('general');
    const isEmisor = a.emisor.toLowerCase() === username.toLowerCase();
    return isDest || isEmisor;
  });

  const is24h = prefs.formato_hora === '24';
  const rawHour = now.getHours();
  const displayHour = is24h ? rawHour : rawHour % 12 || 12;
  const ampm = is24h ? '' : rawHour >= 12 ? 'PM' : 'AM';
  const timeStr = `${String(displayHour).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const dateStr = `${DAYS[now.getDay()]} ${now.getDate()} de ${MONTHS[now.getMonth()]}`;

  const recipientOptions = ['GENERAL', ...users.filter((u) => u.nombre !== username).map((u) => u.nombre)];

  const renderAlertCard = (a: AlertItem) => {
    const destLower = (a.destinatarios || []).map((d) => d.toLowerCase());
    const isGeneral = destLower.includes('general');
    const isDest = destLower.includes(username.toLowerCase()) || isGeneral;
    const isEmisor = a.emisor.toLowerCase() === username.toLowerCase();
    const priColor =
      a.prioridad === 'Alta'
        ? 'text-red-600 dark:text-red-400'
        : a.prioridad === 'Media'
        ? 'text-amber-600 dark:text-amber-400'
        : 'text-emerald-600 dark:text-emerald-400';

    const bgTint =
      a.prioridad === 'Alta'
        ? 'bg-red-500/5 border-red-500/30'
        : a.prioridad === 'Media'
        ? 'bg-amber-500/5 border-amber-500/30'
        : 'bg-emerald-500/5 border-emerald-500/30';

    return (
      <div
        key={a.id}
        className={`rounded-xl border p-3.5 ${
          a.atendido ? 'border-slate-200 opacity-60 dark:border-slate-800' : bgTint
        }`}
      >
        <div className="flex items-start justify-between gap-2">
          {editingAlertId === a.id ? (
            <div className="flex flex-1 gap-2">
              <input
                type="text"
                value={editingAlertText}
                onChange={(e) => setEditingAlertText(e.target.value)}
                className="min-h-[38px] flex-1 rounded-lg border border-blue-500 bg-white px-2.5 text-sm dark:bg-slate-900"
              />
              <button
                type="button"
                onClick={async () => {
                  await apiRequest(`/api/alerts/${a.id}`, {
                    method: 'PATCH',
                    body: JSON.stringify({ asunto: editingAlertText }),
                  });
                  setEditingAlertId(null);
                }}
                className="rounded-lg bg-blue-600 px-3 text-xs font-semibold text-white"
              >
                Guardar
              </button>
            </div>
          ) : (
            <p className="text-sm font-semibold text-slate-900 dark:text-white">{a.asunto}</p>
          )}
          <span className={`shrink-0 text-xs font-semibold ${priColor}`}>{a.prioridad}</span>
        </div>

        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
          <span>De: {a.emisor}</span>
          <span aria-hidden="true">·</span>
          <span>Para: {(a.destinatarios || []).join(', ')}</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono tabular-nums">
            {a.fecha_creacion} {a.hora}
          </span>
          {a.fecha_limite && (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-mono font-semibold text-amber-600 tabular-nums dark:text-amber-400">
                Vence: {a.fecha_limite}
              </span>
            </>
          )}
          {a.origen_ia && (
            <span className="inline-flex items-center gap-0.5 rounded bg-indigo-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700 dark:text-indigo-300">
              <Sparkles className="h-2.5 w-2.5" />
              IA
            </span>
          )}
        </div>

        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
            {a.atendido
              ? `Finalizada por ${a.aceptado_por || 'Sistema'} · ${a.hora_fin || ''}`
              : a.aceptado_por
              ? `En proceso por ${a.aceptado_por} · ${a.hora_aceptado || ''}`
              : 'Pendiente de atención'}
          </span>

          <div className="flex items-center gap-1.5">
            {a.adjunto && (
              <a
                href={buildUploadUrl(companyId, a.adjunto)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-xs font-medium text-blue-600 hover:bg-blue-50 dark:border-slate-800 dark:text-blue-400"
              >
                <Paperclip className="h-3.5 w-3.5" />
                <span>Ver archivo</span>
              </a>
            )}
            {isDest && !a.atendido && !a.aceptado_por && (
              <button
                type="button"
                onClick={() => apiRequest(`/api/alerts/${a.id}/accept`, { method: 'PATCH' })}
                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-blue-700"
              >
                <Check className="h-3.5 w-3.5" />
                <span>Aceptar</span>
              </button>
            )}
            {isDest && !a.atendido && a.aceptado_por === username && (
              <button
                type="button"
                onClick={() => apiRequest(`/api/alerts/${a.id}/finish`, { method: 'PATCH' })}
                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                <CheckCheck className="h-3.5 w-3.5" />
                <span>Finalizar</span>
              </button>
            )}
            {(isEmisor || (isGeneral && isAdmin)) && !a.atendido && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setEditingAlertId(a.id);
                    setEditingAlertText(a.asunto);
                  }}
                  className="flex h-[34px] w-[34px] items-center justify-center rounded-lg border border-slate-200 text-amber-600 hover:bg-amber-50 dark:border-slate-800"
                >
                  <Edit3 className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => apiRequest(`/api/alerts/${a.id}`, { method: 'DELETE' })}
                  className="flex h-[34px] w-[34px] items-center justify-center rounded-lg border border-slate-200 text-red-600 hover:bg-red-50 dark:border-slate-800"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    );
  };

  const renderPostItCard = (n: PostItNote) => (
    <div
      key={n.id}
      className="rounded-xl border border-amber-200 bg-amber-50/95 p-4 text-slate-900 shadow-xs dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-100"
    >
      <div className="flex items-start justify-between gap-2 border-b border-amber-200/70 pb-1.5 dark:border-amber-800/40">
        <h3 className="text-sm font-bold text-amber-800 dark:text-amber-300">{n.asunto}</h3>
        <button
          type="button"
          onClick={() => handleDeleteNote(n.id)}
          className="flex h-7 w-7 items-center justify-center rounded-lg text-red-600 hover:bg-red-100 dark:hover:bg-red-900/40"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <p className="mt-2 whitespace-pre-wrap text-sm">{n.info}</p>
      <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-amber-800/75 dark:text-amber-300/75">
        <span className="inline-flex items-center gap-1.5 truncate">
          {n.creado_por && <span>De: {n.creado_por}</span>}
          {n.origen_ia && (
            <span className="inline-flex items-center gap-0.5 rounded bg-indigo-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700 dark:text-indigo-300">
              <Sparkles className="h-2.5 w-2.5" />
              IA
            </span>
          )}
        </span>
        <span className="shrink-0 font-mono tabular-nums">{n.fecha}</span>
      </div>
    </div>
  );

  return (
    <div>
      {/* ========================================================
          1. ORIGINAL PC DESKTOP DASHBOARD LAYOUT (lg and up)
          ======================================================== */}
      <div className="hidden h-[calc(100vh-3rem)] gap-5 overflow-hidden lg:flex">
        {/* LEFT COLUMN (w-[340px]) — COLLAPSIBLE ACCORDIONS */}
        <div className="flex w-[340px] shrink-0 flex-col gap-3 overflow-y-auto pr-1">
          {/* 1. Generador de Alertas */}
          <details
            open
            className="shrink-0 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900"
          >
            <summary className="flex cursor-pointer items-center justify-between bg-slate-50 px-4 py-3 text-sm font-semibold text-blue-600 select-none hover:bg-slate-100 dark:bg-slate-950/60 dark:text-blue-400 dark:hover:bg-slate-800/60">
              <span className="flex items-center gap-2">
                <Bell className="h-4 w-4" />
                <span>Generador de Alertas</span>
              </span>
              <ChevronDown className="h-4 w-4 opacity-60" />
            </summary>
            <div className="space-y-3 p-4">
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => {
                    setBtnEditId('');
                    setBtnName('');
                    setBtnPriority('Media');
                    setBtnColor('#2563eb');
                    setBtnSound(prefs.alert_sound || DEFAULT_ALERT_SOUND_ID);
                    setBtnModalOpen(true);
                  }}
                  className="flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-lg bg-slate-100 text-xs font-semibold text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Crear Botón Custom</span>
                </button>
              )}
              <div>
                <p className="mb-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Destinatarios Múltiples:
                </p>
                <div className="grid max-h-28 grid-cols-2 gap-1.5 overflow-y-auto rounded-lg bg-slate-50 p-2 dark:bg-slate-950">
                  {recipientOptions.map((opt) => {
                    const selected = quickDest.includes(opt);
                    return (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => toggleRecipient(quickDest, setQuickDest, opt)}
                        className={`min-h-[34px] truncate rounded-md border px-2 text-[11px] font-medium transition-colors ${
                          selected
                            ? 'border-blue-500 bg-blue-500/15 font-bold text-blue-600 dark:text-blue-400'
                            : 'border-transparent bg-slate-200/60 text-slate-600 hover:bg-slate-200 dark:bg-slate-800/70 dark:text-slate-300'
                        }`}
                      >
                        {opt === 'GENERAL' ? 'TODOS' : opt}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="space-y-1.5">
                {botones.length === 0 ? (
                  <p className="text-center text-xs text-slate-500">Sin botones rápidos.</p>
                ) : (
                  botones.map((b) => (
                    <div key={b.id} className="flex items-center gap-1.5">
                      <button
                        type="button"
                        style={{ backgroundColor: b.color || '#2563eb' }}
                        onClick={() =>
                          sendAlert({
                            asunto: b.nombre,
                            prioridad: b.prioridad,
                            destinatarios: quickDest,
                            sonido: b.sonido || prefs.alert_sound || DEFAULT_ALERT_SOUND_ID,
                          })
                        }
                        className="min-h-[38px] flex-1 rounded-lg px-3 text-xs font-bold text-white transition-opacity hover:opacity-90"
                      >
                        {b.nombre}
                      </button>
                      {isAdmin && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setBtnEditId(b.id);
                              setBtnName(b.nombre);
                              setBtnPriority(b.prioridad);
                              setBtnColor(b.color);
                              setBtnSound(b.sonido || prefs.alert_sound || DEFAULT_ALERT_SOUND_ID);
                              setBtnModalOpen(true);
                            }}
                            className="flex h-[38px] w-9 items-center justify-center rounded-lg bg-amber-500 text-white hover:bg-amber-600"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteCustomButton(b.id)}
                            className="flex h-[38px] w-9 items-center justify-center rounded-lg bg-red-600 text-white hover:bg-red-700"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          </details>

          {/* 2. Tarea Propia */}
          <details
            open
            className="shrink-0 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900"
          >
            <summary className="flex cursor-pointer items-center justify-between bg-slate-50 px-4 py-3 text-sm font-semibold text-amber-500 select-none hover:bg-slate-100 dark:bg-slate-950/60 dark:hover:bg-slate-800/60">
              <span className="flex items-center gap-2">
                <ListTodo className="h-4 w-4" />
                <span>Tarea Propia</span>
              </span>
              <ChevronDown className="h-4 w-4 opacity-60" />
            </summary>
            <form onSubmit={handleOwnTask} className="space-y-2.5 p-4">
              <input
                type="text"
                required
                value={ownDesc}
                onChange={(e) => setOwnDesc(e.target.value)}
                placeholder="Descripción..."
                className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm outline-none focus:border-amber-500 dark:border-slate-800 dark:bg-slate-950"
              />
              <select
                value={ownPri}
                onChange={(e) => setOwnPri(e.target.value as 'Baja' | 'Media' | 'Alta')}
                className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm dark:border-slate-800 dark:bg-slate-950"
              >
                <option value="Baja">Baja</option>
                <option value="Media">Media</option>
                <option value="Alta">Alta</option>
              </select>
              <button
                type="submit"
                className="min-h-[40px] w-full rounded-lg bg-amber-500 text-xs font-bold text-slate-950 hover:bg-amber-400"
              >
                GENERAR TAREA
              </button>
            </form>
          </details>

          {/* 3. Crear Post-it */}
          <details
            open
            className="shrink-0 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900"
          >
            <summary className="flex cursor-pointer items-center justify-between bg-slate-50 px-4 py-3 text-sm font-semibold text-yellow-500 select-none hover:bg-slate-100 dark:bg-slate-950/60 dark:hover:bg-slate-800/60">
              <span className="flex items-center gap-2">
                <StickyNote className="h-4 w-4" />
                <span>Crear Post-it</span>
              </span>
              <ChevronDown className="h-4 w-4 opacity-60" />
            </summary>
            <form onSubmit={handleAddNote} className="space-y-2.5 p-4">
              <input
                type="text"
                required
                value={noteTitle}
                onChange={(e) => setNoteTitle(e.target.value)}
                placeholder="Asunto"
                className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm outline-none focus:border-yellow-500 dark:border-slate-800 dark:bg-slate-950"
              />
              <textarea
                rows={2}
                required
                value={noteBody}
                onChange={(e) => setNoteBody(e.target.value)}
                placeholder="Detalles..."
                className="w-full rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-sm outline-none focus:border-yellow-500 dark:border-slate-800 dark:bg-slate-950"
              />
              <button
                type="submit"
                className="min-h-[40px] w-full rounded-lg bg-yellow-400 text-xs font-bold text-slate-950 hover:bg-yellow-300"
              >
                PEGAR NOTA
              </button>
            </form>
          </details>

          {/* 4. Asignar Tarea (Admin) */}
          {isAdmin && (
            <details
              open
              className="shrink-0 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900"
            >
              <summary className="flex cursor-pointer items-center justify-between bg-slate-50 px-4 py-3 text-sm font-semibold text-red-500 select-none hover:bg-slate-100 dark:bg-slate-950/60 dark:hover:bg-slate-800/60">
                <span className="flex items-center gap-2">
                  <Crown className="h-4 w-4" />
                  <span>Asignar Tarea (Admin)</span>
                </span>
                <ChevronDown className="h-4 w-4 opacity-60" />
              </summary>
              <form onSubmit={handleAdminTask} className="space-y-2.5 p-4">
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Asignar a:</p>
                <div className="grid max-h-24 grid-cols-2 gap-1.5 overflow-y-auto rounded-lg bg-slate-50 p-2 dark:bg-slate-950">
                  {recipientOptions.map((opt) => {
                    const selected = adminDest.includes(opt);
                    return (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => toggleRecipient(adminDest, setAdminDest, opt)}
                        className={`min-h-[32px] truncate rounded-md border px-2 text-[11px] font-medium ${
                          selected
                            ? 'border-red-500 bg-red-500/15 font-bold text-red-500'
                            : 'border-transparent bg-slate-200/60 text-slate-600 dark:bg-slate-800/70 dark:text-slate-300'
                        }`}
                      >
                        {opt === 'GENERAL' ? 'TODOS' : opt}
                      </button>
                    );
                  })}
                </div>
                <input
                  type="text"
                  required
                  value={adminDesc}
                  onChange={(e) => setAdminDesc(e.target.value)}
                  placeholder="Instrucción..."
                  className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm dark:border-slate-800 dark:bg-slate-950"
                />
                <select
                  value={adminPri}
                  onChange={(e) => setAdminPri(e.target.value as 'Baja' | 'Media' | 'Alta')}
                  className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm dark:border-slate-800 dark:bg-slate-950"
                >
                  <option value="Baja">Baja</option>
                  <option value="Media">Media</option>
                  <option value="Alta">Alta</option>
                </select>
                <label className="flex min-h-[38px] cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-600 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300">
                  <Paperclip className="h-3.5 w-3.5" />
                  <span className="truncate">{adminFile ? adminFile.name : 'Adjunto (Opcional)'}</span>
                  <input
                    type="file"
                    className="hidden"
                    onChange={(e) => setAdminFile(e.target.files?.[0] || null)}
                  />
                </label>
                <button
                  type="submit"
                  className="min-h-[40px] w-full rounded-lg bg-red-600 text-xs font-bold text-white hover:bg-red-700"
                >
                  ASIGNAR EMPLEADO
                </button>
              </form>
            </details>
          )}
        </div>

        {/* RIGHT COLUMN — BIG CENTERED HERO CLOCK & SPLIT PANELS */}
        <div className="flex min-w-0 flex-1 flex-col gap-4 overflow-hidden">
          <div className="shrink-0 pt-2 pb-1 text-center">
            <div className="text-lg text-slate-500 dark:text-slate-400">{dateStr}</div>
            <div className="mt-1 flex items-baseline justify-center gap-3 leading-none">
              <span className="font-mono text-6xl font-bold tracking-tight text-slate-900 tabular-nums drop-shadow-xs xl:text-7xl dark:text-white">
                {timeStr}
              </span>
              {ampm && (
                <span className="font-mono text-2xl font-normal text-slate-500 opacity-75 dark:text-slate-400">
                  {ampm}
                </span>
              )}
            </div>
            <div className="mt-2 inline-flex items-center gap-2 text-sm font-bold text-blue-600 dark:text-blue-400">
              <Cloud className="h-4 w-4" />
              <span className="tabular-nums">{weatherTemp} Córdoba, Ver.</span>
            </div>
          </div>

          <div className="flex min-h-0 flex-1 gap-4 overflow-hidden">
            {/* Historial Operativo (flex 1.5) */}
            <section className="flex flex-[1.5] flex-col overflow-hidden rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-slate-600 dark:text-slate-300">
                  Historial Operativo
                </h2>
                <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 p-1 dark:border-slate-800 dark:bg-slate-950">
                  {filterMode === 'finalizadas' && (
                    <input
                      type="date"
                      value={filterDate}
                      onChange={(e) => setFilterDate(e.target.value)}
                      className="h-7 rounded border border-slate-200 bg-white px-1.5 text-[11px] dark:border-slate-700 dark:bg-slate-900"
                    />
                  )}
                  {(['todas', 'pendientes', 'finalizadas'] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setFilterMode(mode)}
                      className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                        filterMode === mode
                          ? 'bg-blue-600 text-white'
                          : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                      }`}
                    >
                      {mode === 'todas' ? 'Todo' : mode === 'pendientes' ? 'Activos' : 'Finalizados'}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex-1 space-y-2.5 overflow-y-auto pr-1">
                {visibleAlerts.length === 0 ? (
                  <p className="py-12 text-center text-xs text-slate-500">
                    No hay tareas o alertas en esta vista.
                  </p>
                ) : (
                  visibleAlerts.map(renderAlertCard)
                )}
              </div>
            </section>

            {/* Muro de Post-its (flex 1) */}
            <section className="flex flex-1 flex-col overflow-hidden rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <h2 className="mb-3 flex items-center gap-2 text-sm font-bold text-yellow-500">
                <Pin className="h-4 w-4" />
                <span>Muro de Post-its</span>
              </h2>
              <div className="flex-1 space-y-3 overflow-y-auto pr-1">
                {notas.length === 0 ? (
                  <p className="py-12 text-center text-xs text-slate-500">No tienes notas adheridas.</p>
                ) : (
                  [...notas].reverse().map(renderPostItCard)
                )}
              </div>
            </section>
          </div>
        </div>
      </div>

      {/* ========================================================
          2. ANDROID / MOBILE DASHBOARD LAYOUT (< lg) — UNTOUCHED
          ======================================================== */}
      <div className="space-y-6 lg:hidden">
        {/* HERO CLOCK & WEATHER */}
        <section className="flex flex-col items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900 sm:flex-row">
          <div>
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{dateStr}</p>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="font-mono text-4xl font-bold tracking-tight text-slate-900 tabular-nums dark:text-white sm:text-5xl">
                {timeStr}
              </span>
              {ampm && <span className="font-mono text-lg font-medium text-slate-500">{ampm}</span>}
            </div>
          </div>
          <div className="flex items-center gap-2 text-sm font-medium text-blue-600 dark:text-blue-400">
            <Cloud className="h-4 w-4" />
            <span className="tabular-nums">{weatherTemp}</span>
          </div>
        </section>

        <div className="grid grid-cols-1 gap-6">
          {/* Quick Alerts */}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
                <Bell className="h-4 w-4 text-blue-600" />
                <span>Generador de Alertas</span>
              </h2>
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => {
                    setBtnEditId('');
                    setBtnName('');
                    setBtnPriority('Media');
                    setBtnColor('#2563eb');
                    setBtnSound(prefs.alert_sound || DEFAULT_ALERT_SOUND_ID);
                    setBtnModalOpen(true);
                  }}
                  className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Botón</span>
                </button>
              )}
            </div>

            <p className="mb-2 text-xs text-slate-500 dark:text-slate-400">Destinatarios</p>
            <div className="mb-3 flex max-h-28 flex-wrap gap-1.5 overflow-y-auto">
              {recipientOptions.map((opt) => {
                const selected = quickDest.includes(opt);
                return (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => toggleRecipient(quickDest, setQuickDest, opt)}
                    className={`min-h-[36px] rounded-lg px-2.5 text-xs font-medium transition-colors ${
                      selected
                        ? 'bg-blue-600 text-white'
                        : 'border border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300'
                    }`}
                  >
                    {opt === 'GENERAL' ? 'Todos' : opt}
                  </button>
                );
              })}
            </div>

            <div className="space-y-2">
              {botones.length === 0 ? (
                <p className="text-xs text-slate-500">No hay botones rápidos configurados.</p>
              ) : (
                botones.map((b) => (
                  <div key={b.id} className="flex items-center gap-1.5">
                    <button
                      type="button"
                      style={{ backgroundColor: b.color || '#2563eb' }}
                      onClick={() =>
                        sendAlert({
                          asunto: b.nombre,
                          prioridad: b.prioridad,
                          destinatarios: quickDest,
                          sonido: b.sonido || prefs.alert_sound || DEFAULT_ALERT_SOUND_ID,
                        })
                      }
                      className="min-h-[42px] flex-1 rounded-xl px-3 text-xs font-semibold text-white transition-opacity hover:opacity-90"
                    >
                      {b.nombre}
                    </button>
                    {isAdmin && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setBtnEditId(b.id);
                            setBtnName(b.nombre);
                            setBtnPriority(b.prioridad);
                            setBtnColor(b.color);
                            setBtnSound(b.sonido || prefs.alert_sound || DEFAULT_ALERT_SOUND_ID);
                            setBtnModalOpen(true);
                          }}
                          className="flex h-[42px] w-10 items-center justify-center rounded-xl border border-slate-200 text-amber-600 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800"
                        >
                          <Edit3 className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteCustomButton(b.id)}
                          className="flex h-[42px] w-10 items-center justify-center rounded-xl border border-slate-200 text-red-600 hover:bg-red-50 dark:border-slate-800 dark:hover:bg-red-950/30"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </>
                    )}
                  </div>
                ))
              )}
            </div>
          </section>

          {/* Personal Task */}
          <form
            onSubmit={handleOwnTask}
            className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
          >
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">Tarea Propia</h2>
            <input
              type="text"
              required
              value={ownDesc}
              onChange={(e) => setOwnDesc(e.target.value)}
              placeholder="Descripción de tu tarea..."
              className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm outline-none focus:border-blue-500 dark:border-slate-800 dark:bg-slate-950"
            />
            <div className="flex gap-2">
              <select
                value={ownPri}
                onChange={(e) => setOwnPri(e.target.value as 'Baja' | 'Media' | 'Alta')}
                className="min-h-[44px] flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm dark:border-slate-800 dark:bg-slate-950"
              >
                <option value="Baja">Prioridad Baja</option>
                <option value="Media">Prioridad Media</option>
                <option value="Alta">Prioridad Alta</option>
              </select>
              <button
                type="submit"
                className="min-h-[44px] rounded-xl bg-amber-600 px-4 text-xs font-semibold text-white hover:bg-amber-700"
              >
                Crear
              </button>
            </div>
          </form>

          {/* Post-it Form */}
          <form
            onSubmit={handleAddNote}
            className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
          >
            <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
              <StickyNote className="h-4 w-4 text-amber-500" />
              <span>Nuevo Post-it</span>
            </h2>
            <input
              type="text"
              required
              value={noteTitle}
              onChange={(e) => setNoteTitle(e.target.value)}
              placeholder="Asunto"
              className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm outline-none focus:border-amber-500 dark:border-slate-800 dark:bg-slate-950"
            />
            <textarea
              rows={2}
              required
              value={noteBody}
              onChange={(e) => setNoteBody(e.target.value)}
              placeholder="Detalles de la nota..."
              className="w-full rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm outline-none focus:border-amber-500 dark:border-slate-800 dark:bg-slate-950"
            />
            <button
              type="submit"
              className="min-h-[44px] w-full rounded-xl bg-amber-500 text-xs font-bold text-slate-950 hover:bg-amber-400"
            >
              Pegar Nota
            </button>
          </form>

          {/* Admin Assign Task */}
          {isAdmin && (
            <form
              onSubmit={handleAdminTask}
              className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
            >
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Asignar Tarea a Personal
              </h2>
              <div className="flex max-h-24 flex-wrap gap-1.5 overflow-y-auto">
                {recipientOptions.map((opt) => {
                  const selected = adminDest.includes(opt);
                  return (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => toggleRecipient(adminDest, setAdminDest, opt)}
                      className={`min-h-[34px] rounded-lg px-2.5 text-xs font-medium ${
                        selected
                          ? 'bg-red-600 text-white'
                          : 'border border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300'
                      }`}
                    >
                      {opt === 'GENERAL' ? 'Todos' : opt}
                    </button>
                  );
                })}
              </div>
              <input
                type="text"
                required
                value={adminDesc}
                onChange={(e) => setAdminDesc(e.target.value)}
                placeholder="Instrucción..."
                className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm dark:border-slate-800 dark:bg-slate-950"
              />
              <div className="flex gap-2">
                <select
                  value={adminPri}
                  onChange={(e) => setAdminPri(e.target.value as 'Baja' | 'Media' | 'Alta')}
                  className="min-h-[44px] flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm dark:border-slate-800 dark:bg-slate-950"
                >
                  <option value="Baja">Baja</option>
                  <option value="Media">Media</option>
                  <option value="Alta">Alta</option>
                </select>
                <label className="flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-xl border border-slate-200 px-3 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-800 dark:text-slate-300">
                  <Paperclip className="h-4 w-4" />
                  <span className="max-w-[90px] truncate">{adminFile ? adminFile.name : 'Adjunto'}</span>
                  <input
                    type="file"
                    className="hidden"
                    onChange={(e) => setAdminFile(e.target.files?.[0] || null)}
                  />
                </label>
              </div>
              <button
                type="submit"
                className="min-h-[44px] w-full rounded-xl bg-red-600 text-xs font-semibold text-white hover:bg-red-700"
              >
                Asignar al Personal
              </button>
            </form>
          )}

          {/* Historial Operativo Mobile */}
          <section className="flex flex-col rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Historial Operativo
              </h2>
              <div className="flex items-center gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-950">
                {(['todas', 'pendientes', 'finalizadas'] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setFilterMode(mode)}
                    className={`min-h-[34px] rounded-lg px-2.5 text-xs font-medium capitalize transition-colors ${
                      filterMode === mode
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                        : 'text-slate-500 hover:text-slate-900 dark:text-slate-400'
                    }`}
                  >
                    {mode === 'todas' ? 'Todo' : mode === 'pendientes' ? 'Activos' : 'Finalizados'}
                  </button>
                ))}
              </div>
            </div>

            {filterMode === 'finalizadas' && (
              <input
                type="date"
                value={filterDate}
                onChange={(e) => setFilterDate(e.target.value)}
                className="mb-3 min-h-[40px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs dark:border-slate-800 dark:bg-slate-950"
              />
            )}

            <div className="max-h-[460px] flex-1 space-y-2.5 overflow-y-auto pr-1">
              {visibleAlerts.length === 0 ? (
                <p className="py-12 text-center text-xs text-slate-500">
                  No hay tareas o alertas en esta vista.
                </p>
              ) : (
                visibleAlerts.map(renderAlertCard)
              )}
            </div>
          </section>

          {/* Post-it Wall Mobile */}
          <section className="flex flex-col rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <h2 className="mb-4 text-base font-bold text-slate-900 dark:text-white">
              Muro de Post-its
            </h2>
            <div className="max-h-[460px] flex-1 space-y-3 overflow-y-auto pr-1">
              {notas.length === 0 ? (
                <p className="py-12 text-center text-xs text-slate-500">No tienes notas adheridas.</p>
              ) : (
                [...notas].reverse().map(renderPostItCard)
              )}
            </div>
          </section>
        </div>
      </div>

      {/* CUSTOM ALERT BUTTON MODAL */}
      {btnModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <form
            onSubmit={saveCustomButton}
            className="w-full max-w-sm space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                {btnEditId ? 'Editar Botón' : 'Nuevo Botón de Alerta'}
              </h3>
              <button
                type="button"
                onClick={() => setBtnModalOpen(false)}
                className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <input
              type="text"
              required
              value={btnName}
              onChange={(e) => setBtnName(e.target.value)}
              placeholder="Texto del botón (Ej. Apoyo en Caja)"
              className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
            <select
              value={btnPriority}
              onChange={(e) => setBtnPriority(e.target.value as 'Baja' | 'Media' | 'Alta')}
              className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
            >
              <option value="Baja">Prioridad Baja</option>
              <option value="Media">Prioridad Media</option>
              <option value="Alta">Prioridad Alta</option>
            </select>
            <div>
              <label className="mb-1 block text-xs text-slate-500">Sonido de Alerta</label>
              <div className="flex items-center gap-1.5">
                <select
                  value={btnSound}
                  onChange={(e) => setBtnSound(e.target.value)}
                  className="min-h-[42px] min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs dark:border-slate-700 dark:bg-slate-950"
                >
                  {prefs.custom_sounds?.alert && (
                    <option value="custom:alert">Audio Propio ({prefs.custom_sounds.alert.name})</option>
                  )}
                  {SOUND_CATALOG.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.nombre}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => playCatalogSound(btnSound, prefs.custom_sounds)}
                  className="inline-flex h-[42px] items-center gap-1 rounded-xl border border-blue-500/40 bg-blue-500/10 px-3 text-xs font-semibold text-blue-600 dark:text-blue-400"
                >
                  <Volume2 className="h-3.5 w-3.5" />
                  <span>Probar</span>
                </button>
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-500">Color del botón</label>
              <input
                type="color"
                value={btnColor}
                onChange={(e) => setBtnColor(e.target.value)}
                className="h-11 w-full cursor-pointer rounded-xl border border-slate-200 bg-transparent p-1 dark:border-slate-700"
              />
            </div>
            <button
              type="submit"
              className="min-h-[44px] w-full rounded-xl bg-blue-600 text-sm font-semibold text-white hover:bg-blue-700"
            >
              Guardar Botón
            </button>
          </form>
        </div>
      )}
    </div>
  );
};
