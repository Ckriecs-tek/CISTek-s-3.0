import {
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
  type Timestamp,
} from 'firebase/firestore';
import { apiRequest } from './api';
import { syncCompanyToCloud } from './cloudMirror';
import { auth, db, handleFirestoreError, hasConfiguredFirestore, OperationType } from './firebase';
import type { PublicCompany } from '../types/erp';

const MAX_CHUNK_BYTES = 520_000;
const MAX_PARTS_PER_SECTION = 50;
const MAX_ITEMS_PER_PART = 5000;
const MAX_TOTAL_SECTIONS = 120;

export interface ExportedBackupBundle {
  ok: true;
  format: 'cistek-backup-v1';
  exportedAt: string;
  host: string;
  appVersion: string;
  companyId: string;
  company: Record<string, unknown> | null;
  users: Record<string, unknown>[];
  files: Record<string, unknown>;
  stats: { fileCount: number; totalRecords: number };
}

export interface CloudBackupMeta {
  companyId: string;
  ownerUid: string;
  revision: number;
  snapshotId: string;
  hostName: string;
  appVersion: string;
  sectionCount: number;
  totalRecords: number;
  sectionIds: string[];
  uploadedBy: string;
  uploadedByEmail: string;
  updatedAtIso?: string;
}

export interface BackupUploadResult {
  revision: number;
  sectionCount: number;
  totalRecords: number;
  hostName: string;
  uploadedAtIso: string;
}

export interface BackupRestoreResult {
  ok: boolean;
  restoredFiles: number;
  restoredUsers: number;
  preRestoreBackup?: string;
}

function safeDocId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  return cleaned || `id_${Date.now()}`;
}

function sanitizeForFirestore(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (typeof value === 'boolean' || typeof value === 'string') return value;
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : 0;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeForFirestore(item));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === undefined || typeof v === 'function' || typeof v === 'symbol') continue;
      if (!k || k.startsWith('__')) continue;
      out[k] = sanitizeForFirestore(v);
    }
    return out;
  }
  return String(value);
}

function estimateBytes(value: unknown): number {
  try {
    return new Blob([JSON.stringify(value)]).size;
  } catch {
    return 1024;
  }
}

interface PreparedSection {
  sectionId: string;
  sectionKey: string;
  kind: 'array' | 'object';
  partIndex: number;
  totalParts: number;
  items?: Record<string, unknown>[];
  payload?: Record<string, unknown>;
}

function buildSectionDocuments(bundle: ExportedBackupBundle): PreparedSection[] {
  const sections: PreparedSection[] = [];

  const pushObject = (sectionKey: string, obj: unknown) => {
    const clean =
      obj && typeof obj === 'object' && !Array.isArray(obj)
        ? (sanitizeForFirestore(obj) as Record<string, unknown>)
        : {};
    sections.push({
      sectionId: safeDocId(sectionKey),
      sectionKey: sectionKey.slice(0, 80),
      kind: 'object',
      partIndex: 0,
      totalParts: 1,
      payload: clean,
    });
  };

  const pushArray = (sectionKey: string, arr: unknown[]) => {
    const normalized = arr.map((item) => {
      const clean = sanitizeForFirestore(item);
      return clean && typeof clean === 'object' && !Array.isArray(clean)
        ? (clean as Record<string, unknown>)
        : { value: clean };
    });

    const parts: Record<string, unknown>[][] = [];
    let current: Record<string, unknown>[] = [];
    let currentBytes = 64;

    for (const rec of normalized) {
      const recBytes = estimateBytes(rec) + 16;
      if (
        current.length > 0 &&
        (currentBytes + recBytes > MAX_CHUNK_BYTES || current.length >= MAX_ITEMS_PER_PART)
      ) {
        parts.push(current);
        current = [];
        currentBytes = 64;
      }
      current.push(rec);
      currentBytes += recBytes;
    }
    if (current.length > 0 || parts.length === 0) {
      parts.push(current);
    }

    const totalParts = Math.min(parts.length, MAX_PARTS_PER_SECTION);
    for (let i = 0; i < totalParts; i++) {
      const id = totalParts === 1 ? safeDocId(sectionKey) : safeDocId(`${sectionKey}_p${i}`);
      sections.push({
        sectionId: id,
        sectionKey: sectionKey.slice(0, 80),
        kind: 'array',
        partIndex: i,
        totalParts,
        items: parts[i],
      });
    }
  };

  if (bundle.company) {
    pushObject('company_meta', bundle.company);
  }
  pushArray('users', Array.isArray(bundle.users) ? bundle.users : []);

  for (const [relPath, data] of Object.entries(bundle.files || {})) {
    if (Array.isArray(data)) {
      pushArray(relPath, data);
    } else if (data && typeof data === 'object') {
      pushObject(relPath, data);
    }
  }

  return sections.slice(0, MAX_TOTAL_SECTIONS);
}

function isPermissionError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  return msg.includes('permission') || msg.includes('insufficient');
}

export function getSignedInGoogleEmail(): string | null {
  const user = auth.currentUser;
  if (!user || !user.emailVerified || !user.email) return null;
  return user.email;
}

export async function getLatestCloudBackupMeta(companyIdRaw: string): Promise<CloudBackupMeta | null> {
  if (!hasConfiguredFirestore) return null;
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return null;

  const companyId = safeDocId(companyIdRaw);
  const metaPath = `companies/${companyId}/backupMeta/latest`;
  try {
    const snap = await getDoc(doc(db, 'companies', companyId, 'backupMeta', 'latest'));
    if (!snap.exists()) return null;
    const d = snap.data() as Record<string, unknown>;
    const updatedTs = d.updatedAt as Timestamp | undefined;
    return {
      companyId: String(d.companyId || companyId),
      ownerUid: String(d.ownerUid || ''),
      revision: Number(d.revision || 1),
      snapshotId: String(d.snapshotId || ''),
      hostName: String(d.hostName || ''),
      appVersion: String(d.appVersion || ''),
      sectionCount: Number(d.sectionCount || 0),
      totalRecords: Number(d.totalRecords || 0),
      sectionIds: Array.isArray(d.sectionIds) ? d.sectionIds.map(String) : [],
      uploadedBy: String(d.uploadedBy || ''),
      uploadedByEmail: String(d.uploadedByEmail || ''),
      updatedAtIso:
        updatedTs && typeof updatedTs.toDate === 'function'
          ? updatedTs.toDate().toISOString()
          : undefined,
    };
  } catch (err) {
    if (isPermissionError(err)) {
      handleFirestoreError(err, OperationType.GET, metaPath);
    }
    return null;
  }
}

export async function uploadCompanyBackupToCloud(
  company: PublicCompany,
  username: string
): Promise<BackupUploadResult> {
  if (!hasConfiguredFirestore) {
    throw new Error('Firebase Firestore no está configurado en esta instalación.');
  }
  const user = auth.currentUser;
  if (!user || !user.emailVerified || !user.email) {
    throw new Error('Conecta primero tu cuenta de Google para subir el respaldo a la nube.');
  }

  await syncCompanyToCloud(company, { username, role: 'admin' });
  const bundle = await apiRequest<ExportedBackupBundle>('/api/backup/export');
  const companyId = safeDocId(company.id);

  let existingMeta: CloudBackupMeta | null = null;
  try {
    existingMeta = await getLatestCloudBackupMeta(companyId);
  } catch {
    existingMeta = null;
  }
  const existingSectionIds = new Set(existingMeta?.sectionIds || []);
  const nextRevision = (existingMeta?.revision || 0) + 1;
  const snapshotId = safeDocId(`snap_${Date.now()}_${nextRevision}`).slice(0, 80);

  const sections = buildSectionDocuments(bundle);

  for (const sec of sections) {
    const secPath = `companies/${companyId}/backupSections/${sec.sectionId}`;
    const ref = doc(db, 'companies', companyId, 'backupSections', sec.sectionId);
    const mutableFields: Record<string, unknown> = {
      sectionKey: sec.sectionKey,
      kind: sec.kind,
      partIndex: sec.partIndex,
      totalParts: sec.totalParts,
      snapshotId,
      updatedAt: serverTimestamp(),
    };
    if (sec.kind === 'array') {
      mutableFields.items = sec.items || [];
    } else {
      mutableFields.payload = sec.payload || {};
    }

    const writeCreate = async () => {
      await setDoc(ref, {
        companyId,
        ownerUid: user.uid,
        sectionId: sec.sectionId,
        ...mutableFields,
        createdAt: serverTimestamp(),
      });
    };

    try {
      if (existingSectionIds.has(sec.sectionId)) {
        try {
          await updateDoc(ref, mutableFields);
        } catch (updErr) {
          const code = (updErr as { code?: string })?.code || '';
          if (code === 'not-found') {
            await writeCreate();
          } else {
            throw updErr;
          }
        }
      } else {
        await writeCreate();
      }
    } catch (err) {
      if (isPermissionError(err)) {
        handleFirestoreError(err, OperationType.WRITE, secPath);
      }
      throw err;
    }
  }

  const metaRef = doc(db, 'companies', companyId, 'backupMeta', 'latest');
  const metaPath = `companies/${companyId}/backupMeta/latest`;
  const metaMutable = {
    revision: nextRevision,
    snapshotId,
    hostName: String(bundle.host || 'PC').slice(0, 120),
    appVersion: String(bundle.appVersion || '3.0.0').slice(0, 32),
    sectionCount: sections.length,
    totalRecords: Number(bundle.stats?.totalRecords || 0),
    sectionIds: sections.map((s) => s.sectionId),
    uploadedBy: (username || user.displayName || 'Admin').slice(0, 80),
    uploadedByEmail: user.email.slice(0, 160),
    updatedAt: serverTimestamp(),
  };

  try {
    if (existingMeta) {
      await updateDoc(metaRef, metaMutable);
    } else {
      await setDoc(metaRef, {
        companyId,
        ownerUid: user.uid,
        ...metaMutable,
        createdAt: serverTimestamp(),
      });
    }
  } catch (err) {
    if (isPermissionError(err)) {
      handleFirestoreError(err, OperationType.WRITE, metaPath);
    }
    throw err;
  }

  return {
    revision: nextRevision,
    sectionCount: sections.length,
    totalRecords: Number(bundle.stats?.totalRecords || 0),
    hostName: String(bundle.host || 'PC'),
    uploadedAtIso: new Date().toISOString(),
  };
}

export async function restoreCompanyBackupFromCloud(
  companyIdRaw: string
): Promise<BackupRestoreResult> {
  if (!hasConfiguredFirestore) {
    throw new Error('Firebase Firestore no está configurado en esta instalación.');
  }
  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    throw new Error('Conecta primero tu cuenta de Google para restaurar el respaldo.');
  }

  const companyId = safeDocId(companyIdRaw);
  const meta = await getLatestCloudBackupMeta(companyId);
  if (!meta || meta.sectionIds.length === 0) {
    throw new Error('No se encontró ningún respaldo guardado en Google para esta empresa.');
  }

  const groupedArrays = new Map<string, Array<{ partIndex: number; items: unknown[] }>>();
  let restoredCompany: Record<string, unknown> | null = null;
  const restoredFiles: Record<string, unknown> = {};

  for (const sectionId of meta.sectionIds) {
    const secPath = `companies/${companyId}/backupSections/${sectionId}`;
    try {
      const snap = await getDoc(doc(db, 'companies', companyId, 'backupSections', sectionId));
      if (!snap.exists()) continue;
      const d = snap.data() as Record<string, unknown>;
      const key = String(d.sectionKey || '');
      if (!key) continue;
      if (d.kind === 'object') {
        const payload = (d.payload || {}) as Record<string, unknown>;
        if (key === 'company_meta') {
          restoredCompany = payload;
        } else {
          restoredFiles[key] = payload;
        }
      } else if (d.kind === 'array') {
        const list = groupedArrays.get(key) || [];
        list.push({
          partIndex: Number(d.partIndex || 0),
          items: Array.isArray(d.items) ? d.items : [],
        });
        groupedArrays.set(key, list);
      }
    } catch (err) {
      if (isPermissionError(err)) {
        handleFirestoreError(err, OperationType.GET, secPath);
      }
      throw err;
    }
  }

  let restoredUsers: unknown[] = [];
  for (const [key, parts] of groupedArrays.entries()) {
    parts.sort((a, b) => a.partIndex - b.partIndex);
    const merged = parts.flatMap((p) => p.items);
    if (key === 'users') {
      restoredUsers = merged;
    } else {
      restoredFiles[key] = merged;
    }
  }

  return apiRequest<BackupRestoreResult>('/api/backup/restore', {
    method: 'POST',
    body: JSON.stringify({
      format: 'cistek-backup-v1',
      company: restoredCompany,
      users: restoredUsers,
      files: restoredFiles,
    }),
  });
}

export async function downloadPortableBackupFile(): Promise<{ fileName: string; totalRecords: number }> {
  const bundle = await apiRequest<ExportedBackupBundle>('/api/backup/export');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const fileName = `cistek_backup_${safeDocId(bundle.companyId)}_${stamp}.json`;
  const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return { fileName, totalRecords: Number(bundle.stats?.totalRecords || 0) };
}

export async function restorePortableBackupFile(file: File): Promise<BackupRestoreResult> {
  const text = await file.text();
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new Error('El archivo seleccionado no es un respaldo JSON válido.');
  }
  if (parsed.format !== 'cistek-backup-v1') {
    throw new Error('Formato de respaldo no reconocido.');
  }
  return apiRequest<BackupRestoreResult>('/api/backup/restore', {
    method: 'POST',
    body: JSON.stringify({
      format: 'cistek-backup-v1',
      company: parsed.company ?? null,
      users: Array.isArray(parsed.users) ? parsed.users : [],
      files: parsed.files && typeof parsed.files === 'object' ? parsed.files : {},
    }),
  });
}
