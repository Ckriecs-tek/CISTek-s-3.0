import React, { useState } from 'react';
import { Headset, Send, X } from 'lucide-react';
import { apiRequest } from '../lib/api';
import type { HelpdeskTicket } from '../types/erp';

interface HelpdeskModalProps {
  open: boolean;
  isMaster: boolean;
  tickets: HelpdeskTicket[];
  onClose: () => void;
  onTicketsUpdated: (tickets: HelpdeskTicket[]) => void;
  onOpenChatWithUser?: (username: string) => void;
  notify: (title: string, msg: string) => void;
}

export const HelpdeskModal: React.FC<HelpdeskModalProps> = ({
  open,
  isMaster,
  tickets,
  onClose,
  onTicketsUpdated,
  onOpenChatWithUser,
  notify,
}) => {
  const [asunto, setAsunto] = useState('');
  const [sending, setSending] = useState(false);

  if (!open) return null;

  const submitTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!asunto.trim()) return;
    setSending(true);
    try {
      const created = await apiRequest<HelpdeskTicket>('/api/helpdesk', {
        method: 'POST',
        body: JSON.stringify({ asunto }),
      });
      onTicketsUpdated([...tickets, created]);
      setAsunto('');
      notify('Soporte CISTek', 'Tu solicitud fue enviada al equipo maestro.');
    } catch (err) {
      notify('Error', (err as Error).message);
    } finally {
      setSending(false);
    }
  };

  const updateTicketState = async (id: string, estado: HelpdeskTicket['estado'], usuario?: string) => {
    try {
      const updated = await apiRequest<HelpdeskTicket[]>(`/api/helpdesk/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ estado }),
      });
      onTicketsUpdated(updated);
      if (estado === 'En Proceso' && usuario && onOpenChatWithUser) {
        onOpenChatWithUser(usuario);
      }
    } catch (err) {
      notify('Error', (err as Error).message);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
      <div className="w-full max-w-xl rounded-2xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2 text-teal-600 dark:text-teal-400">
            <Headset className="h-5 w-5" />
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">
              {isMaster ? 'Bandeja HelpDesk' : 'Soporte Técnico CISTek'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-10 w-10 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {!isMaster && (
          <form onSubmit={submitTicket} className="mb-5 space-y-3">
            <textarea
              rows={3}
              required
              value={asunto}
              onChange={(e) => setAsunto(e.target.value)}
              placeholder="Describe el problema o solicitud de soporte..."
              className="w-full rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm outline-none focus:border-teal-500 dark:border-slate-700 dark:bg-slate-950"
            />
            <button
              type="submit"
              disabled={sending}
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-teal-600 px-4 text-sm font-semibold text-white hover:bg-teal-700 disabled:opacity-60"
            >
              <Send className="h-4 w-4" />
              <span>{sending ? 'Enviando...' : 'Enviar Solicitud de Soporte'}</span>
            </button>
          </form>
        )}

        <div className="max-h-72 space-y-2.5 overflow-y-auto pr-1">
          {tickets.length === 0 ? (
            <p className="py-8 text-center text-xs text-slate-500">No hay tickets registrados.</p>
          ) : (
            [...tickets].reverse().map((t) => (
              <div
                key={t.id}
                className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-950"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-slate-900 dark:text-white">
                    {t.empresa} · {t.usuario}
                  </span>
                  <span className="font-mono text-slate-500 tabular-nums">
                    {t.estado} · {t.fecha_hora}
                  </span>
                </div>
                <p className="mt-1.5 text-sm text-slate-700 dark:text-slate-300">{t.asunto}</p>
                {isMaster && t.estado !== 'Resuelto' && (
                  <div className="mt-3 flex justify-end gap-2">
                    {t.estado === 'Abierto' && (
                      <button
                        type="button"
                        onClick={() => updateTicketState(t.id, 'En Proceso', t.usuario)}
                        className="min-h-[36px] rounded-lg bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-blue-700"
                      >
                        Aceptar Ticket
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => updateTicketState(t.id, 'Resuelto')}
                      className="min-h-[36px] rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-700"
                    >
                      Marcar Resuelto
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
