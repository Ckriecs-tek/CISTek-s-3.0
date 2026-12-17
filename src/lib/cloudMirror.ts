import {
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, hasConfiguredFirestore, OperationType } from './firebase';
import type { ProductItem, PublicCompany, UserRole } from '../types/erp';

function isCreatorCloudEmail(email?: string | null): boolean {
  const clean = (email || '').trim().toLowerCase();
  return clean === 'ckriecss@gmail.com' || clean === 'ckriecs@gmail.com';
}

function safeDocId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  return cleaned || `id_${Date.now()}`;
}

export async function syncCompanyToCloud(
  company: PublicCompany,
  opts?: { plan?: string; rfc?: string; almacenaje?: number; username?: string; role?: UserRole }
): Promise<void> {
  if (!hasConfiguredFirestore) return;
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;

  const companyId = safeDocId(company.id);
  const path = `companies/${companyId}`;
  try {
    const ref = doc(db, 'companies', companyId);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        id: companyId,
        nombre: company.nombre.slice(0, 120),
        correo: company.correo.slice(0, 160),
        rfc: (opts?.rfc ?? company.rfc ?? 'Pendiente').slice(0, 32),
        almacenaje: Number(opts?.almacenaje ?? company.almacenaje ?? 0),
        vencimiento: company.vencimiento.slice(0, 10),
        status: company.status === 'inactivo' ? 'inactivo' : 'activo',
        plan: (opts?.plan ?? company.plan ?? 'Prueba 30 Días').slice(0, 60),
        ownerUid: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const memberRef = doc(db, 'companies', companyId, 'members', user.uid);
      await setDoc(memberRef, {
        uid: user.uid,
        companyId,
        username: (opts?.username || user.displayName || user.email || 'Admin').slice(0, 80),
        email: (user.email || company.correo).slice(0, 160),
        role: opts?.role || 'admin',
        active: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else if (snap.data()?.ownerUid === user.uid) {
      await updateDoc(ref, {
        nombre: company.nombre.slice(0, 120),
        rfc: (opts?.rfc ?? company.rfc ?? 'Pendiente').slice(0, 32),
        almacenaje: Number(opts?.almacenaje ?? company.almacenaje ?? 0),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('insufficient')) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  }
}

export async function syncSubscriptionToCloud(company: PublicCompany): Promise<void> {
  if (!hasConfiguredFirestore) return;
  const user = auth.currentUser;
  if (!user || !user.emailVerified || !isCreatorCloudEmail(user.email)) return;

  const companyId = safeDocId(company.id);
  const path = `companies/${companyId}`;
  try {
    const ref = doc(db, 'companies', companyId);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, {
        vencimiento: company.vencimiento.slice(0, 10),
        status: company.status === 'inactivo' ? 'inactivo' : 'activo',
        plan: (company.plan || 'Personalizado').slice(0, 60),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        id: companyId,
        nombre: company.nombre.slice(0, 120),
        correo: company.correo.slice(0, 160),
        rfc: (company.rfc || 'Pendiente').slice(0, 32),
        almacenaje: Number(company.almacenaje || 0),
        vencimiento: company.vencimiento.slice(0, 10),
        status: company.status === 'inactivo' ? 'inactivo' : 'activo',
        plan: (company.plan || 'Personalizado').slice(0, 60),
        ownerUid: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('insufficient')) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  }
}

export interface CloudTxInput {
  companyId: string;
  clientTxId: string;
  kind: 'sale' | 'cash' | 'payment' | 'purchase' | 'quote' | 'alert' | 'note' | 'calendar' | 'chat';
  folio?: string;
  cliente?: string;
  metodoPago?: string;
  total: number;
  concepto?: string;
  registradoPor: string;
  status: 'synced' | 'pending';
}

export async function syncTransactionToCloud(tx: CloudTxInput): Promise<void> {
  if (!hasConfiguredFirestore) return;
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;

  const companyId = safeDocId(tx.companyId);
  const txId = safeDocId(tx.clientTxId);
  const payload = {
    companyId,
    ownerUid: user.uid,
    clientTxId: txId,
    kind: tx.kind,
    folio: (tx.folio || '').slice(0, 64),
    cliente: (tx.cliente || '').slice(0, 140),
    metodoPago: (tx.metodoPago || '').slice(0, 40),
    total: Number(tx.total || 0),
    concepto: (tx.concepto || '').slice(0, 240),
    registradoPor: (tx.registradoPor || user.email || 'Usuario').slice(0, 80),
    status: tx.status,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  // Try company subcollection if owner/member, otherwise mirror safely under authenticated user scope
  const compRef = doc(db, 'companies', companyId);
  let writeToCompany = isCreatorCloudEmail(user.email);
  if (!writeToCompany) {
    try {
      const compSnap = await getDoc(compRef);
      if (compSnap.exists() && compSnap.data()?.ownerUid === user.uid) {
        writeToCompany = true;
      } else {
        const memSnap = await getDoc(doc(db, 'companies', companyId, 'members', user.uid));
        if (memSnap.exists() && memSnap.data()?.active === true) {
          writeToCompany = true;
        }
      }
    } catch {
      writeToCompany = false;
    }
  }

  const targetPath = writeToCompany
    ? `companies/${companyId}/transactions/${txId}`
    : `users/${user.uid}/transactions/${txId}`;
  const targetRef = writeToCompany
    ? doc(db, 'companies', companyId, 'transactions', txId)
    : doc(db, 'users', user.uid, 'transactions', txId);

  try {
    await setDoc(targetRef, payload);
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('insufficient')) {
      handleFirestoreError(error, OperationType.WRITE, targetPath);
    }
  }
}

export async function syncCatalogProductToCloud(
  companyIdRaw: string,
  product: ProductItem
): Promise<void> {
  if (!hasConfiguredFirestore) return;
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;

  const companyId = safeDocId(companyIdRaw);
  const itemId = safeDocId(product.codigo);
  const path = `companies/${companyId}/catalog/${itemId}`;
  try {
    const compSnap = await getDoc(doc(db, 'companies', companyId));
    const canWrite =
      isCreatorCloudEmail(user.email) ||
      (compSnap.exists() && compSnap.data()?.ownerUid === user.uid);
    if (!canWrite) return;

    await setDoc(doc(db, 'companies', companyId, 'catalog', itemId), {
      companyId,
      ownerUid: user.uid,
      codigo: product.codigo.slice(0, 80),
      descripcion: product.descripcion.slice(0, 200),
      departamento: (product.departamento || 'General').slice(0, 80),
      categoria: (product.categoria || 'General').slice(0, 80),
      precio1: Number(product.precio_1 || 0),
      stock: Number(product.stock || 0),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('insufficient')) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  }
}
