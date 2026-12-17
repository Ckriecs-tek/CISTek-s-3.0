import {
  buildApiUrl,
  getTunnelHeaders,
  isNativeCapacitorLocalOrigin,
  MISSING_ANDROID_SERVER_MSG,
} from './serverConnection';

let memoryToken: string | null = null;
let memoryCompanyToken: string | null = null;

export function setAuthToken(token: string | null): void {
  memoryToken = token;
}

export function getAuthToken(): string | null {
  return memoryToken;
}

export function setCompanyToken(token: string | null): void {
  memoryCompanyToken = token;
}

export function getCompanyToken(): string | null {
  return memoryCompanyToken;
}

export async function apiRequest<T>(
  url: string,
  options: RequestInit & { useCompanyToken?: boolean } = {}
): Promise<T> {
  if (isNativeCapacitorLocalOrigin() && !/^https?:\/\//i.test(url)) {
    throw new Error(MISSING_ANDROID_SERVER_MSG);
  }

  const { useCompanyToken, headers, ...rest } = options;
  const token = useCompanyToken ? memoryCompanyToken : memoryToken || memoryCompanyToken;
  const mergedHeaders = new Headers(headers);
  if (token) {
    mergedHeaders.set('Authorization', `Bearer ${token}`);
  }
  if (!(rest.body instanceof FormData) && !mergedHeaders.has('Content-Type')) {
    mergedHeaders.set('Content-Type', 'application/json');
  }

  const targetUrl = buildApiUrl(url);
  for (const [k, v] of Object.entries(getTunnelHeaders(targetUrl))) {
    if (!mergedHeaders.has(k)) mergedHeaders.set(k, v);
  }

  let res: Response;
  try {
    res = await fetch(targetUrl, {
      ...rest,
      headers: mergedHeaders,
    });
  } catch (err) {
    if (isNativeCapacitorLocalOrigin()) {
      throw new Error(MISSING_ANDROID_SERVER_MSG);
    }
    throw err;
  }

  const contentType = res.headers.get('content-type') || '';
  const isJson = contentType.includes('application/json');
  const data = isJson ? await res.json() : await res.text();

  if (!res.ok) {
    const errObj =
      typeof data === 'object' && data !== null
        ? (data as { error?: string; expired?: boolean; correo?: string; needsBootstrap?: boolean })
        : {};
    const fallbackMsg =
      !isJson && res.status === 404
        ? 'No se encontró el servidor CISTek ERP en la dirección configurada. Verifica la IP o URL.'
        : `Error ${res.status}`;
    const err = new Error(errObj.error || fallbackMsg) as Error & {
      expired?: boolean;
      correo?: string;
      status?: number;
      needsBootstrap?: boolean;
    };
    err.expired = errObj.expired;
    err.correo = errObj.correo;
    err.status = res.status;
    err.needsBootstrap = errObj.needsBootstrap;
    throw err;
  }

  if (!isJson && typeof data === 'string' && contentType.includes('text/html')) {
    throw new Error(
      'El servidor respondió con una página HTML en lugar de datos API. Verifica la dirección en "Conexión Servidor en Tiempo Real".'
    );
  }

  return data as T;
}

export async function uploadFile(file: File): Promise<{
  filename: string;
  originalName: string;
  url: string;
  sizeBytes: number;
}> {
  const form = new FormData();
  form.append('file', file);
  return apiRequest('/api/upload', {
    method: 'POST',
    body: form,
  });
}

export function buildUploadUrl(companyId: string, filename: string): string {
  return buildApiUrl(`/api/uploads/${encodeURIComponent(companyId)}/${encodeURIComponent(filename)}`);
}
