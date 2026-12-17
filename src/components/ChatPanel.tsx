import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  CheckCheck,
  History,
  Mic,
  Search,
  Send,
  Smile,
  Square,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { apiRequest, buildUploadUrl, uploadFile } from '../lib/api';
import type { ChatMessage, UserRole } from '../types/erp';

interface ChatPanelProps {
  open: boolean;
  companyId: string;
  currentUser: string;
  currentRole: UserRole;
  users: Array<{ nombre: string; correo: string; role: UserRole }>;
  onlineUsers: string[];
  chatSidebar: ChatMessage[];
  noLeidos: Record<string, number>;
  activeChat: string | null;
  chatFontSize: number;
  incomingMessages: ChatMessage[];
  onClose: () => void;
  onSelectChat: (conv: string | null) => void;
  onClearUnread: (conv: string) => void;
  notify: (title: string, msg: string) => void;
}

const EMOJIS = [
  '😀', '😂', '😊', '😍', '😎', '🤔', '👍', '👏', '🙏', '🔥', '✅', '⚠️',
  '📦', '🛒', '💳', '🧾', '🍽️', '☕', '🎉', '🚀', '📌', '⏰', '💡', '👋',
];

function getInitials(name: string): string {
  return name.slice(0, 2).toUpperCase();
}

export const ChatPanel: React.FC<ChatPanelProps> = ({
  open,
  companyId,
  currentUser,
  currentRole,
  users,
  onlineUsers,
  chatSidebar,
  noLeidos,
  activeChat,
  chatFontSize,
  incomingMessages,
  onClose,
  onSelectChat,
  onClearUnread,
  notify,
}) => {
  const [search, setSearch] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [totalMsgs, setTotalMsgs] = useState(0);
  const [offset, setOffset] = useState(0);
  const [loadingHist, setLoadingHist] = useState(false);
  const [draft, setDraft] = useState('');
  const [showEmojis, setShowEmojis] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const loadHistory = async (conv: string, newOffset: number, appendOlder: boolean) => {
    setLoadingHist(true);
    try {
      const res = await apiRequest<{
        conversacion: string;
        mensajes: ChatMessage[];
        offset: number;
        total: number;
      }>(`/api/chat/history?conversacion=${encodeURIComponent(conv)}&offset=${newOffset}`);
      setTotalMsgs(res.total);
      setOffset(newOffset);
      if (appendOlder) {
        setMessages((prev) => [...res.mensajes, ...prev]);
      } else {
        setMessages(res.mensajes);
        setTimeout(() => {
          if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
        }, 50);
      }
      await apiRequest('/api/chat/read', {
        method: 'POST',
        body: JSON.stringify({ conversacion: conv }),
      });
      onClearUnread(conv);
    } catch {
      // Keep UI responsive
    } finally {
      setLoadingHist(false);
    }
  };

  useEffect(() => {
    if (open && activeChat) {
      loadHistory(activeChat, 0, false);
    }
  }, [open, activeChat]);

  useEffect(() => {
    if (!open || !activeChat || incomingMessages.length === 0) return;
    const last = incomingMessages[incomingMessages.length - 1];
    const convo =
      last.destino === 'GENERAL'
        ? 'GENERAL'
        : last.emisor === currentUser
        ? last.destino
        : last.emisor;
    if (convo === activeChat) {
      setMessages((prev) => (prev.some((m) => m.id === last.id) ? prev : [...prev, last]));
      setTotalMsgs((t) => t + 1);
      setTimeout(() => {
        if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
      }, 30);
      if (last.emisor !== currentUser) {
        apiRequest('/api/chat/read', {
          method: 'POST',
          body: JSON.stringify({ conversacion: activeChat }),
        }).catch(() => {});
        onClearUnread(activeChat);
      }
    }
  }, [incomingMessages]);

  if (!open) return null;

  const sendMessage = async () => {
    if (!draft.trim() || !activeChat) return;
    const text = draft.trim();
    setDraft('');
    setShowEmojis(false);
    try {
      await apiRequest('/api/chat/send', {
        method: 'POST',
        body: JSON.stringify({ destino: activeChat, mensaje: text, tipo: 'text' }),
      });
    } catch (err) {
      notify('Error al enviar', (err as Error).message);
    }
  };

  const toggleRecording = async () => {
    if (isRecording && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      setIsRecording(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      audioChunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) audioChunksRef.current.push(e.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(audioChunksRef.current, { type: 'audio/webm' });
        const file = new File([blob], `voice_${Date.now()}.webm`, { type: 'audio/webm' });
        try {
          const uploaded = await uploadFile(file);
          if (activeChat) {
            await apiRequest('/api/chat/send', {
              method: 'POST',
              body: JSON.stringify({
                destino: activeChat,
                mensaje: 'Nota de voz',
                tipo: 'audio',
                audioUrl: uploaded.filename,
              }),
            });
          }
        } catch (err) {
          notify('Error de audio', (err as Error).message);
        }
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecording(true);
    } catch {
      notify('Micrófono', 'Verifica los permisos de micrófono en tu dispositivo.');
    }
  };

  const deleteMessage = async (id: string) => {
    try {
      await apiRequest(`/api/chat/message/${id}`, { method: 'DELETE' });
      setMessages((prev) => prev.filter((m) => m.id !== id));
    } catch (err) {
      notify('Error', (err as Error).message);
    }
  };

  const clearCurrentChat = async () => {
    if (!activeChat) return;
    if (activeChat === 'GENERAL') {
      if (currentRole !== 'admin' && currentRole !== 'creador') {
        notify('Permisos', 'Solo los administradores pueden vaciar el Chat General.');
        return;
      }
      await apiRequest('/api/chat/clear-general', { method: 'POST' });
    } else {
      await apiRequest('/api/chat/clear-private', {
        method: 'POST',
        body: JSON.stringify({ otro_usuario: activeChat }),
      });
    }
    setMessages([]);
  };

  const otherUsers = users.filter((u) => u.nombre !== currentUser);
  const convList = [
    { id: 'GENERAL', name: 'Chat General', correo: 'Todos los miembros' },
    ...otherUsers.map((u) => ({ id: u.nombre, name: u.nombre, correo: u.correo })),
  ].filter(
    (c) =>
      !search.trim() ||
      c.name.toLowerCase().includes(search.toLowerCase()) ||
      (c.correo && c.correo.toLowerCase().includes(search.toLowerCase()))
  );

  const getLastSnippet = (id: string) => {
    const found = [...chatSidebar].reverse().find((m) => {
      const c = m.destino === 'GENERAL' ? 'GENERAL' : m.emisor === currentUser ? m.destino : m.emisor;
      return c === id;
    });
    if (!found) return 'Sin mensajes aún';
    const prefix = found.emisor === currentUser ? 'Tú: ' : '';
    return prefix + (found.tipo === 'audio' ? 'Nota de voz' : found.mensaje);
  };

  return (
    <aside className="fixed inset-y-0 right-0 z-50 flex w-full flex-col border-l border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900 sm:w-96">
      {!activeChat ? (
        <div className="flex h-full flex-col">
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3.5 dark:border-slate-800">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">Mensajería</h2>
            <button
              type="button"
              onClick={onClose}
              className="flex h-10 w-10 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
          <div className="p-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar usuario o Gmail..."
                className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 pl-9 pr-3 text-sm outline-none focus:border-blue-500 dark:border-slate-800 dark:bg-slate-950"
              />
            </div>
          </div>
          <div className="flex-1 space-y-1 overflow-y-auto px-2 pb-4">
            {convList.map((item) => {
              const unread = noLeidos[item.id] || 0;
              const isOnline = item.id !== 'GENERAL' && onlineUsers.includes(item.id);
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectChat(item.id)}
                  className="flex min-h-[58px] w-full items-center gap-3 rounded-xl px-3 py-2 text-left transition-colors hover:bg-slate-100 dark:hover:bg-slate-800/70"
                >
                  <div className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-blue-600 text-sm font-bold text-white">
                    {item.id === 'GENERAL' ? <Users className="h-5 w-5" /> : getInitials(item.name)}
                    {isOnline && (
                      <span
                        title="En línea"
                        className="absolute bottom-0 right-0 h-3 w-3 rounded-full border-2 border-white bg-emerald-500 dark:border-slate-900"
                      />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                        {item.name}
                      </span>
                      {unread > 0 && (
                        <span className="font-mono text-xs font-bold text-blue-600 tabular-nums dark:text-blue-400">
                          {unread}
                        </span>
                      )}
                    </div>
                    <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                      {getLastSnippet(item.id)}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="flex h-full flex-col">
          <div className="flex items-center gap-2 border-b border-slate-200 px-3 py-3 dark:border-slate-800">
            <button
              type="button"
              onClick={() => onSelectChat(null)}
              className="flex h-10 w-10 items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-bold text-slate-900 dark:text-white">
                {activeChat === 'GENERAL' ? 'Chat General' : activeChat}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                {activeChat === 'GENERAL'
                  ? 'Canal de empresa'
                  : onlineUsers.includes(activeChat)
                  ? 'Conectado ahora'
                  : 'Desconectado'}
              </div>
            </div>
            <button
              type="button"
              onClick={clearCurrentChat}
              title="Limpiar conversación"
              className="flex h-10 w-10 items-center justify-center rounded-xl text-red-500 hover:bg-red-50 dark:hover:bg-red-950/40"
            >
              <Trash2 className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="flex h-10 w-10 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <div
            ref={scrollRef}
            className="flex-1 space-y-2.5 overflow-y-auto bg-slate-50 p-3 dark:bg-slate-950"
          >
            {messages.length < totalMsgs && (
              <button
                type="button"
                disabled={loadingHist}
                onClick={() => loadHistory(activeChat, offset + 20, true)}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white py-2 text-xs font-medium text-blue-600 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-blue-400"
              >
                <History className="h-3.5 w-3.5" />
                <span>{loadingHist ? 'Cargando...' : 'Cargar mensajes anteriores'}</span>
              </button>
            )}

            {messages.length === 0 && !loadingHist && (
              <p className="py-12 text-center text-xs text-slate-500">Sin mensajes en esta conversación.</p>
            )}

            {messages.map((m) => {
              const isMe = m.emisor === currentUser;
              const canDelete = isMe && Math.abs(Date.now() / 1000 - m.ts) < 120;
              return (
                <div key={m.id} className={`flex flex-col ${isMe ? 'items-end' : 'items-start'}`}>
                  <div
                    style={{ fontSize: `${chatFontSize}px` }}
                    className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 ${
                      isMe
                        ? 'rounded-br-sm bg-blue-600 text-white'
                        : 'rounded-bl-sm border border-slate-200 bg-white text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100'
                    }`}
                  >
                    {!isMe && (
                      <div className="mb-0.5 text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                        {m.emisor}
                      </div>
                    )}
                    {m.tipo === 'audio' && m.audioUrl ? (
                      <audio
                        controls
                        className="h-9 w-52 max-w-full"
                        src={buildUploadUrl(companyId, m.audioUrl)}
                      />
                    ) : (
                      <p className="whitespace-pre-wrap break-words">{m.mensaje}</p>
                    )}
                    <div
                      className={`mt-1 flex items-center justify-end gap-1.5 text-[10px] tabular-nums ${
                        isMe ? 'text-blue-100' : 'text-slate-400'
                      }`}
                    >
                      <span>{m.hora}</span>
                      {canDelete && (
                        <button
                          type="button"
                          onClick={() => deleteMessage(m.id)}
                          className="hover:text-red-300"
                          title="Eliminar mensaje"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      )}
                      {isMe &&
                        (m.leido ? (
                          <CheckCheck className="h-3 w-3 text-emerald-300" />
                        ) : (
                          <Check className="h-3 w-3" />
                        ))}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {showEmojis && (
            <div className="grid grid-cols-8 gap-1 border-t border-slate-200 bg-white p-2 dark:border-slate-800 dark:bg-slate-900">
              {EMOJIS.map((em) => (
                <button
                  key={em}
                  type="button"
                  onClick={() => setDraft((d) => d + em)}
                  className="flex h-9 items-center justify-center rounded-lg text-lg hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  {em}
                </button>
              ))}
            </div>
          )}

          <div className="flex items-center gap-1.5 border-t border-slate-200 bg-white p-2.5 pb-safe dark:border-slate-800 dark:bg-slate-900">
            <button
              type="button"
              onClick={() => setShowEmojis((s) => !s)}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Smile className="h-5 w-5" />
            </button>
            <input
              type="text"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') sendMessage();
              }}
              placeholder="Escribe un mensaje..."
              className="min-h-[44px] flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm outline-none focus:border-blue-500 dark:border-slate-800 dark:bg-slate-950"
            />
            <button
              type="button"
              onClick={toggleRecording}
              title={isRecording ? 'Detener grabación' : 'Grabar nota de voz'}
              className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl transition-colors ${
                isRecording
                  ? 'bg-red-600 text-white'
                  : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {isRecording ? <Square className="h-4 w-4" /> : <Mic className="h-5 w-5" />}
            </button>
            <button
              type="button"
              onClick={sendMessage}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-blue-600 text-white hover:bg-blue-700"
            >
              <Send className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}
    </aside>
  );
};
