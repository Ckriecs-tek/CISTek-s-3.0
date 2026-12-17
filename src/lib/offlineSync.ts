import { apiRequest } from './api';
import { syncTransactionToCloud } from './cloudMirror';
import type { BootstrapData } from '../types/erp';

export type OfflineOpKind =
  | 'sale'
  | 'cash'
  | 'payment'
  | 'purchase'
  | 'quote'
  | 'alert'
  | 'note'
  | 'calendar'
  | 'chat';

export interface OfflineQueueItem {
  clientTxId: string;
  companyId: string;
  kind: OfflineOpKind;
  endpoint: string;
  method: 'POST' | 'PATCH';
  payload: Record<string, unknown>;
  summary: string;
  cliente?: string;
  metodoPago?: string;
  total: number;
  registradoPor: string;
  createdAtIso: string;
}

const QUEUE_PREFIX = 'cistek_offline_queue_';
const CACHE_PREFIX = 'cistek_bootstrap_cache_';

export function makeClientTxId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now()}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '_');
}

export function isOfflineNetworkError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return true;
  if (err instanceof TypeError) return true;
  const status = (err as { status?: number })?.status;
  if (status && (status === 502 || status === 503 || status === 504)) return true;
  const msg = err instanceof Error ? err.message.toLowerCase() : '';
  return (
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('load failed') ||
    msg.includes('network request failed')
  );
}

export function saveBootstrapCache(companyId: string, data: BootstrapData): void {
  try {
    localStorage.setItem(`${CACHE_PREFIX}${companyId}`, JSON.stringify(data));
  } catch {
    // Ignore storage quota warnings on large catalogs
  }
}

export function loadBootstrapCache(companyId: string): BootstrapData | null {
  try {
    const raw = localStorage.getItem(`${CACHE_PREFIX}${companyId}`);
    if (!raw) return null;
    return JSON.parse(raw) as BootstrapData;
  } catch {
    return null;
  }
}

export function getOfflineQueue(companyId: string): OfflineQueueItem[] {
  try {
    const raw = localStorage.getItem(`${QUEUE_PREFIX}${companyId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OfflineQueueItem[]) : [];
  } catch {
    return [];
  }
}

function saveOfflineQueue(companyId: string, items: OfflineQueueItem[]): void {
  try {
    localStorage.setItem(`${QUEUE_PREFIX}${companyId}`, JSON.stringify(items));
    window.dispatchEvent(
      new CustomEvent('cistek:offline-queue-changed', {
        detail: { companyId, count: items.length },
      })
    );
  } catch {
    // Ignore storage write error
  }
}

export function enqueueOfflineOp(item: OfflineQueueItem): OfflineQueueItem[] {
  const current = getOfflineQueue(item.companyId);
  if (current.some((x) => x.clientTxId === item.clientTxId)) return current;
  const next = [...current, item];
  saveOfflineQueue(item.companyId, next);
  // Queue a Firestore local-cache write immediately too (persists offline in IndexedDB via SDK)
  void syncTransactionToCloud({
    companyId: item.companyId,
    clientTxId: item.clientTxId,
    kind: item.kind,
    cliente: item.cliente,
    metodoPago: item.metodoPago,
    total: item.total,
    concepto: item.summary,
    registradoPor: item.registradoPor,
    status: 'pending',
  });
  return next;
}

export async function flushOfflineQueue(
  companyId: string
): Promise<{ syncedCount: number; remainingCount: number }> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { syncedCount: 0, remainingCount: getOfflineQueue(companyId).length };
  }

  const queue = getOfflineQueue(companyId);
  if (queue.length === 0) return { syncedCount: 0, remainingCount: 0 };

  let syncedCount = 0;
  const remaining: OfflineQueueItem[] = [];
  let stopForNetwork = false;

  for (let i = 0; i < queue.length; i++) {
    const item = queue[i];
    if (stopForNetwork) {
      remaining.push(item);
      continue;
    }

    try {
      await apiRequest(item.endpoint, {
        method: item.method,
        body: JSON.stringify({
          ...item.payload,
          clientTxId: item.clientTxId,
        }),
      });
      syncedCount += 1;
      void syncTransactionToCloud({
        companyId: item.companyId,
        clientTxId: item.clientTxId,
        kind: item.kind,
        cliente: item.cliente,
        metodoPago: item.metodoPago,
        total: item.total,
        concepto: item.summary,
        registradoPor: item.registradoPor,
        status: 'synced',
      });
    } catch (err) {
      if (isOfflineNetworkError(err)) {
        stopForNetwork = true;
        remaining.push(item);
      } else {
        // Drop non-recoverable 4xx item so it doesn't poison queue forever
        console.warn('Dropped unrecoverable queued op:', item.clientTxId, err);
      }
    }
  }

  saveOfflineQueue(companyId, remaining);
  return { syncedCount, remainingCount: remaining.length };
}
