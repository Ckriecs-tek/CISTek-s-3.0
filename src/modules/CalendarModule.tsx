import React, { useMemo, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Edit3, Plus, Sparkles, Trash2, Volume2, X } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { enqueueOfflineOp, isOfflineNetworkError, makeClientTxId } from '../lib/offlineSync';
import { DEFAULT_CALENDAR_SOUND_ID, SOUND_CATALOG, playCatalogSound } from '../lib/soundCatalog';
import type { CalendarEvent, UserPreferences, UserRole } from '../types/erp';

interface CalendarModuleProps {
  companyId?: string;
  username?: string;
  events: CalendarEvent[];
  users?: Array<{ nombre: string; correo: string; role: UserRole }>;
  prefs?: UserPreferences;
  onLocalEventAdd?: (ev: CalendarEvent) => void;
  notify: (title: string, msg: string) => void;
}

const MONTH_NAMES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
];
const WEEKDAYS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];

export const CalendarModule: React.FC<CalendarModuleProps> = ({
  companyId,
  username,
  events,
  users = [],
  prefs,
  onLocalEventAdd,
  notify,
}) => {
  const [cursor, setCursor] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });

  const defaultSound = prefs?.calendar_sound || DEFAULT_CALENDAR_SOUND_ID;

  const [formOpen, setFormOpen] = useState(false);
  const [editId, setEditId] = useState('');
  const [fecha, setFecha] = useState('');
  const [hora, setHora] = useState('09:00');
  const [desc, setDesc] = useState('');
  const [sonido, setSonido] = useState(defaultSound);
  const [destinatarios, setDestinatarios] = useState<string[]>(['GENERAL']);

  const [actionEvent, setActionEvent] = useState<CalendarEvent | null>(null);

  const year = cursor.getFullYear();
  const month = cursor.getMonth();

  const days = useMemo(() => {
    const firstDayIdx = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const cells: Array<{ day: number | null; iso: string }> = [];
    for (let i = 0; i < firstDayIdx; i++) cells.push({ day: null, iso: `empty-${i}` });
    for (let d = 1; d <= daysInMonth; d++) {
      const iso = `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      cells.push({ day: d, iso });
    }
    return cells;
  }, [year, month]);

  const toggleRecipient = (val: string) => {
    if (val === 'GENERAL') {
      setDestinatarios(['GENERAL']);
      return;
    }
    setDestinatarios((prev) => {
      const clean = prev.filter((x) => x !== 'GENERAL');
      const next = clean.includes(val) ? clean.filter((x) => x !== val) : [...clean, val];
      return next.length > 0 ? next : ['GENERAL'];
    });
  };

  const openNewOnDate = (iso: string) => {
    setEditId('');
    setFecha(iso);
    setHora('09:00');
    setDesc('');
    setSonido(defaultSound);
    setDestinatarios(['GENERAL']);
    setFormOpen(true);
  };

  const openEdit = (ev: CalendarEvent) => {
    setActionEvent(null);
    setEditId(ev.id);
    const [dPart, hPart] = ev.fecha_hora.split(' ');
    setFecha(dPart || '');
    setHora((hPart || '09:00').slice(0, 5));
    setDesc(ev.descripcion);
    setSonido(ev.sonido || defaultSound);
    setDestinatarios(
      ev.usuarios_asignados && ev.usuarios_asignados.length > 0
        ? ev.usuarios_asignados
        : ['GENERAL']
    );
    setFormOpen(true);
  };

  const saveEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fecha || !hora || !desc.trim()) return;
    const fechaHora = `${fecha} ${hora}`;
    const descripcion = desc.trim();

    if (editId) {
      try {
        await apiRequest(`/api/calendar/${editId}`, {
          method: 'PATCH',
          body: JSON.stringify({
            fecha_hora: fechaHora,
            descripcion,
            sonido,
            usuarios_asignados: destinatarios,
          }),
        });
        setFormOpen(false);
        notify('Calendario', 'Evento y alarma guardados con sonido.');
      } catch (err) {
        notify('Error', (err as Error).message);
      }
      return;
    }

    const clientTxId = makeClientTxId('cal');
    const queueOffline = () => {
      if (!companyId) return false;
      enqueueOfflineOp({
        clientTxId,
        companyId,
        kind: 'calendar',
        endpoint: '/api/calendar',
        method: 'POST',
        payload: {
          fecha_hora: fechaHora,
          descripcion,
          sonido,
          usuarios_asignados: destinatarios,
        },
        summary: `Calendario: ${descripcion}`,
        total: 0,
        registradoPor: username || 'Usuario',
        createdAtIso: new Date().toISOString(),
      });
      onLocalEventAdd?.({
        id: clientTxId,
        clientTxId,
        fecha_hora: fechaHora,
        descripcion,
        usuarios_asignados: destinatarios,
        completada: false,
        creado_por: username || 'Usuario',
        sonido,
        notificado: false,
      });
      setFormOpen(false);
      notify('Evento Guardado Offline', 'Se sincronizará automáticamente al volver el servidor.');
      return true;
    };

    if (!navigator.onLine && queueOffline()) return;

    try {
      await apiRequest('/api/calendar', {
        method: 'POST',
        body: JSON.stringify({
          fecha_hora: fechaHora,
          descripcion,
          sonido,
          usuarios_asignados: destinatarios,
          clientTxId,
        }),
      });
      setFormOpen(false);
      notify('Calendario', 'Evento y alarma guardados con sonido.');
    } catch (err) {
      if (isOfflineNetworkError(err) && queueOffline()) return;
      notify('Error', (err as Error).message);
    }
  };

  const completeEvent = async (id: string) => {
    await apiRequest(`/api/calendar/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ completada: true }),
    });
    setActionEvent(null);
  };

  const deleteEvent = async (id: string) => {
    await apiRequest(`/api/calendar/${id}`, { method: 'DELETE' });
    setActionEvent(null);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setCursor(new Date(year, month - 1, 1))}
            className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <h2 className="min-w-[160px] text-center text-base font-bold text-slate-900 dark:text-white">
            {MONTH_NAMES[month]} {year}
          </h2>
          <button
            type="button"
            onClick={() => setCursor(new Date(year, month + 1, 1))}
            className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>

        <button
          type="button"
          onClick={() => openNewOnDate(new Date().toISOString().slice(0, 10))}
          className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white hover:bg-blue-700"
        >
          <Plus className="h-4 w-4" />
          <span>Agendar Tarea</span>
        </button>
      </div>

      {/* DESKTOP & MOBILE CALENDAR GRID */}
      <div className="rounded-2xl border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900 sm:p-4">
        <div className="mb-2 grid grid-cols-7 gap-1 text-center text-xs font-semibold text-slate-500">
          {WEEKDAYS.map((w) => (
            <div key={w} className="py-1.5">
              {w}
            </div>
          ))}
        </div>
        <div className="grid grid-cols-7 gap-1.5">
          {days.map((cell) => {
            if (cell.day === null) {
              return <div key={cell.iso} className="min-h-[76px] sm:min-h-[100px]" />;
            }
            const dayEvents = events.filter((ev) => ev.fecha_hora.startsWith(cell.iso));
            const isToday = cell.iso === new Date().toISOString().slice(0, 10);
            return (
              <div
                key={cell.iso}
                onClick={() => openNewOnDate(cell.iso)}
                className={`min-h-[76px] cursor-pointer rounded-xl border p-1.5 transition-colors hover:border-blue-500 sm:min-h-[100px] sm:p-2 ${
                  isToday
                    ? 'border-blue-500 bg-blue-50/50 dark:bg-blue-950/20'
                    : 'border-slate-200 bg-slate-50/50 dark:border-slate-800 dark:bg-slate-950/40'
                }`}
              >
                <div className="mb-1 flex items-center justify-between">
                  <span
                    className={`font-mono text-xs font-semibold tabular-nums ${
                      isToday ? 'text-blue-600 dark:text-blue-400' : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {cell.day}
                  </span>
                </div>
                <div className="space-y-1">
                  {dayEvents.map((ev) => (
                    <button
                      key={ev.id}
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setActionEvent(ev);
                      }}
                      className={`block w-full truncate rounded-md px-1.5 py-1 text-left text-[11px] font-medium text-white ${
                        ev.completada ? 'bg-emerald-600' : 'bg-amber-600'
                      }`}
                    >
                      {ev.fecha_hora.slice(11, 16)} {ev.descripcion}
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* EVENT FORM MODAL */}
      {formOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <form
            onSubmit={saveEvent}
            className="w-full max-w-md space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                {editId ? 'Editar Tarea' : 'Programar Tarea'}
              </h3>
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <input
                type="date"
                required
                value={fecha}
                onChange={(e) => setFecha(e.target.value)}
                className="min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
              <input
                type="time"
                required
                value={hora}
                onChange={(e) => setHora(e.target.value)}
                className="min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
            <input
              type="text"
              required
              value={desc}
              onChange={(e) => setDesc(e.target.value)}
              placeholder="Instrucción de la tarea..."
              className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
            />

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-500 dark:text-slate-400">
                Sonido de Alarma de Calendario
              </label>
              <div className="flex items-center gap-1.5">
                <select
                  value={sonido}
                  onChange={(e) => setSonido(e.target.value)}
                  className="min-h-[42px] min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs dark:border-slate-700 dark:bg-slate-950"
                >
                  {prefs?.custom_sounds?.calendar && (
                    <option value="custom:calendar">
                      Audio Propio ({prefs.custom_sounds.calendar.name})
                    </option>
                  )}
                  {SOUND_CATALOG.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.nombre}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => playCatalogSound(sonido, prefs?.custom_sounds)}
                  className="inline-flex h-[42px] items-center gap-1 rounded-xl border border-blue-500/40 bg-blue-500/10 px-3 text-xs font-semibold text-blue-600 dark:text-blue-400"
                >
                  <Volume2 className="h-3.5 w-3.5" />
                  <span>Probar</span>
                </button>
              </div>
            </div>

            {users.length > 0 && (
              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-500 dark:text-slate-400">
                  Notificar a
                </label>
                <div className="flex max-h-24 flex-wrap gap-1.5 overflow-y-auto">
                  <button
                    type="button"
                    onClick={() => toggleRecipient('GENERAL')}
                    className={`min-h-[32px] rounded-lg px-2.5 text-xs font-semibold ${
                      destinatarios.includes('GENERAL')
                        ? 'bg-blue-600 text-white'
                        : 'border border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300'
                    }`}
                  >
                    Todos
                  </button>
                  {users.map((u) => {
                    const selected = destinatarios.includes(u.nombre);
                    return (
                      <button
                        key={u.nombre}
                        type="button"
                        onClick={() => toggleRecipient(u.nombre)}
                        className={`min-h-[32px] rounded-lg px-2.5 text-xs font-semibold ${
                          selected
                            ? 'bg-blue-600 text-white'
                            : 'border border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300'
                        }`}
                      >
                        {u.nombre}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <button
              type="submit"
              className="min-h-[44px] w-full rounded-xl bg-emerald-600 text-sm font-semibold text-white hover:bg-emerald-700"
            >
              {editId ? 'Actualizar Evento' : 'Agendar Tarea'}
            </button>
          </form>
        </div>
      )}

      {/* EVENT ACTION MODAL */}
      {actionEvent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="w-full max-w-sm space-y-2.5 rounded-2xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-start justify-between gap-2">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                {actionEvent.descripcion}
              </h3>
              {actionEvent.origen_ia && (
                <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-indigo-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700 dark:text-indigo-300">
                  <Sparkles className="h-2.5 w-2.5" />
                  IA
                </span>
              )}
            </div>
            <p className="pb-2 font-mono text-xs text-slate-500 tabular-nums">
              {actionEvent.fecha_hora} · Para: {(actionEvent.usuarios_asignados || ['GENERAL']).join(', ')}
            </p>
            <button
              type="button"
              onClick={() => openEdit(actionEvent)}
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-amber-600 text-sm font-semibold text-white hover:bg-amber-700"
            >
              <Edit3 className="h-4 w-4" />
              <span>Editar Tarea</span>
            </button>
            {!actionEvent.completada && (
              <button
                type="button"
                onClick={() => completeEvent(actionEvent.id)}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 text-sm font-semibold text-white hover:bg-emerald-700"
              >
                <Check className="h-4 w-4" />
                <span>Marcar Finalizada</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => deleteEvent(actionEvent.id)}
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-red-600 text-sm font-semibold text-white hover:bg-red-700"
            >
              <Trash2 className="h-4 w-4" />
              <span>Eliminar</span>
            </button>
            <button
              type="button"
              onClick={() => setActionEvent(null)}
              className="min-h-[44px] w-full rounded-xl border border-slate-200 text-sm font-medium text-slate-600 dark:border-slate-700 dark:text-slate-300"
            >
              Cerrar
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
