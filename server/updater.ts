import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import {
  BASE_DIR,
  DATA_DIR,
  ensureDir,
  loadJson,
  resolveInside,
  sanitizeIdentifier,
  saveJson,
} from './storage.ts';

export type ReleasePlatform = 'windows' | 'android' | 'web';
export type ReleaseVariant = 'setup' | 'portable' | 'apk' | 'web-bundle';

export interface ReleaseScanCheck {
  label: string;
  ok: boolean;
  detail: string;
}

export interface ReleaseScanReport {
  valid: boolean;
  scannedAt: string;
  detectedPlatform: ReleasePlatform;
  detectedVariant: ReleaseVariant;
  detectedVersion: string | null;
  detectedVersionCode: number | null;
  detectedPackageId: string | null;
  detectedAppName: string | null;
  architecture: string | null;
  isSigned: boolean;
  signatureInfo: string;
  entryCount?: number;
  serverUrlEmbedded?: string | null;
  warnings: string[];
  checks: ReleaseScanCheck[];
}

export interface SystemReleaseRecord {
  id: string;
  platform: ReleasePlatform;
  variant: ReleaseVariant;
  version: string;
  versionCode: number;
  fileName: string;
  originalName: string;
  sizeBytes: number;
  sha256: string;
  notes: string;
  mandatory: boolean;
  status: 'active' | 'archived' | 'draft';
  uploadedBy: string;
  uploadedAt: string;
  publishedAt: string | null;
  downloadCount: number;
  scan: ReleaseScanReport;
}

export interface UpdateSettings {
  autoCheckIntervalMinutes: number;
  autoApplyDesktop: boolean;
  autoPromptAndroid: boolean;
  autoReloadWeb: boolean;
  allowDowngrade: boolean;
}

export interface ReleasesManifest {
  updatedAt: string;
  settings: UpdateSettings;
  active: {
    windows: string | null;
    android: string | null;
    web: string | null;
  };
  releases: SystemReleaseRecord[];
}

export const RELEASES_DIR = path.resolve(DATA_DIR, 'releases');
export const RELEASES_TMP_DIR = path.resolve(RELEASES_DIR, '.tmp');
export const WEB_RELEASES_DIR = path.resolve(DATA_DIR, 'web-releases');
export const RELEASES_MANIFEST_PATH = path.resolve(RELEASES_DIR, 'manifest.json');
export const MAX_RELEASE_BYTES = 500 * 1024 * 1024; // 500 MB
export const EXPECTED_ANDROID_PACKAGE = 'com.cistek.erp';

const DEFAULT_SETTINGS: UpdateSettings = {
  autoCheckIntervalMinutes: 10,
  autoApplyDesktop: true,
  autoPromptAndroid: true,
  autoReloadWeb: true,
  allowDowngrade: false,
};

const ALLOWED_WEB_BUNDLE_EXT = new Set([
  '.html',
  '.js',
  '.mjs',
  '.css',
  '.map',
  '.json',
  '.webmanifest',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.svg',
  '.ico',
  '.woff',
  '.woff2',
  '.ttf',
  '.otf',
  '.txt',
  '.xml',
  '.mp3',
  '.wav',
  '.ogg',
  '.m4a',
  '.wasm',
]);

const MAX_WEB_BUNDLE_FILES = 600;
const MAX_WEB_BUNDLE_UNCOMPRESSED = 120 * 1024 * 1024;
const MAX_COMPRESSION_RATIO = 120;

let cachedPkgVersion: string | null = null;

export function getAppPackageVersion(): string {
  if (cachedPkgVersion) return cachedPkgVersion;
  const candidates = [
    path.resolve(BASE_DIR, 'package.json'),
    path.resolve(process.cwd(), 'package.json'),
  ];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) {
        const parsed = JSON.parse(fs.readFileSync(p, 'utf8')) as { version?: string };
        if (typeof parsed.version === 'string' && /^\d+\.\d+\.\d+/.test(parsed.version.trim())) {
          cachedPkgVersion = parsed.version.trim();
          return cachedPkgVersion;
        }
      }
    } catch {
      // Try next candidate
    }
  }
  cachedPkgVersion = '3.0.0';
  return cachedPkgVersion;
}

export function ensureReleaseDirs(): void {
  ensureDir(RELEASES_DIR);
  ensureDir(RELEASES_TMP_DIR);
  ensureDir(WEB_RELEASES_DIR);
}

export function loadReleasesManifest(): ReleasesManifest {
  ensureReleaseDirs();
  const raw = loadJson<Partial<ReleasesManifest>>(RELEASES_MANIFEST_PATH, {});
  const manifest: ReleasesManifest = {
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : new Date().toISOString(),
    settings: {
      ...DEFAULT_SETTINGS,
      ...(raw.settings || {}),
    },
    active: {
      windows: raw.active?.windows ?? null,
      android: raw.active?.android ?? null,
      web: raw.active?.web ?? null,
    },
    releases: Array.isArray(raw.releases) ? raw.releases : [],
  };
  return manifest;
}

export function saveReleasesManifest(manifest: ReleasesManifest): void {
  ensureReleaseDirs();
  manifest.updatedAt = new Date().toISOString();
  saveJson(RELEASES_MANIFEST_PATH, manifest);
}

export function normalizeVersion(raw: string | null | undefined): string {
  if (!raw) return '';
  const cleaned = raw.trim().replace(/^v/i, '');
  const match = cleaned.match(/(\d+)\.(\d+)(?:\.(\d+))?/);
  if (!match) return '';
  return `${parseInt(match[1], 10)}.${parseInt(match[2], 10)}.${parseInt(match[3] || '0', 10)}`;
}

export function versionToCode(version: string): number {
  const norm = normalizeVersion(version);
  if (!norm) return 1;
  const [maj = 0, min = 0, pat = 0] = norm.split('.').map((n) => parseInt(n, 10) || 0);
  return Math.max(1, maj * 10000 + min * 100 + pat);
}

export function compareVersions(a: string, b: string): number {
  const na = normalizeVersion(a) || '0.0.0';
  const nb = normalizeVersion(b) || '0.0.0';
  const pa = na.split('.').map((n) => parseInt(n, 10) || 0);
  const pb = nb.split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) {
      return (pa[i] || 0) > (pb[i] || 0) ? 1 : -1;
    }
  }
  return 0;
}

export function extractVersionFromFilename(filename: string): string | null {
  const base = path.basename(filename);
  const match = base.match(/(?:^|[^0-9])v?(\d+\.\d+(?:\.\d+)?)(?:[^0-9]|$)/i);
  if (!match) return null;
  return normalizeVersion(match[1]) || null;
}

export function computeFileSha256(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath, { highWaterMark: 1024 * 1024 });
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

function readRange(fd: number, offset: number, length: number): Buffer {
  const buf = Buffer.alloc(length);
  const bytesRead = fs.readSync(fd, buf, 0, length, offset);
  return bytesRead === length ? buf : buf.subarray(0, bytesRead);
}

// ==========================================
// LIGHTWEIGHT ZIP READER (EOCD + CENTRAL DIR)
// ==========================================
interface ZipEntry {
  name: string;
  compressionMethod: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
  externalAttr: number;
  isDirectory: boolean;
}

function readZipDirectory(fd: number, fileSize: number): {
  entries: ZipEntry[];
  cdOffset: number;
} {
  if (fileSize < 22) {
    throw new Error('El archivo ZIP/APK está incompleto o dañado.');
  }
  const magic = readRange(fd, 0, 4);
  if (
    !(
      magic.length === 4 &&
      magic[0] === 0x50 &&
      magic[1] === 0x4b &&
      (magic[2] === 0x03 || magic[2] === 0x05) &&
      (magic[3] === 0x04 || magic[3] === 0x06)
    )
  ) {
    throw new Error('La firma interna del archivo no corresponde a un paquete ZIP/APK válido.');
  }

  const tailLen = Math.min(fileSize, 65557);
  const tailOffset = fileSize - tailLen;
  const tail = readRange(fd, tailOffset, tailLen);

  let eocdPos = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (
      tail[i] === 0x50 &&
      tail[i + 1] === 0x4b &&
      tail[i + 2] === 0x05 &&
      tail[i + 3] === 0x06
    ) {
      const commentLen = tail.readUInt16LE(i + 20);
      if (i + 22 + commentLen === tail.length) {
        eocdPos = i;
        break;
      }
    }
  }
  if (eocdPos === -1) {
    throw new Error('No se encontró el directorio central del archivo ZIP/APK.');
  }

  const totalEntries = tail.readUInt16LE(eocdPos + 10);
  const cdSize = tail.readUInt32LE(eocdPos + 12);
  const cdOffset = tail.readUInt32LE(eocdPos + 16);

  if (totalEntries === 0xffff || cdOffset === 0xffffffff || cdSize === 0xffffffff) {
    throw new Error('Los archivos ZIP64 mayores a 4 GB no están soportados.');
  }
  if (cdOffset + cdSize > fileSize) {
    throw new Error('El índice del archivo ZIP/APK está corrupto.');
  }
  if (cdSize > 32 * 1024 * 1024) {
    throw new Error('El directorio del paquete es demasiado grande.');
  }

  const cdBuf = readRange(fd, cdOffset, cdSize);
  const entries: ZipEntry[] = [];
  let cursor = 0;

  for (let i = 0; i < totalEntries && cursor + 46 <= cdBuf.length; i++) {
    if (
      cdBuf[cursor] !== 0x50 ||
      cdBuf[cursor + 1] !== 0x4b ||
      cdBuf[cursor + 2] !== 0x01 ||
      cdBuf[cursor + 3] !== 0x02
    ) {
      break;
    }
    const flags = cdBuf.readUInt16LE(cursor + 8);
    const compressionMethod = cdBuf.readUInt16LE(cursor + 10);
    const compressedSize = cdBuf.readUInt32LE(cursor + 20);
    const uncompressedSize = cdBuf.readUInt32LE(cursor + 24);
    const nameLen = cdBuf.readUInt16LE(cursor + 28);
    const extraLen = cdBuf.readUInt16LE(cursor + 30);
    const commentLen = cdBuf.readUInt16LE(cursor + 32);
    const externalAttr = cdBuf.readUInt32LE(cursor + 38);
    const localHeaderOffset = cdBuf.readUInt32LE(cursor + 42);

    const nameBuf = cdBuf.subarray(cursor + 46, cursor + 46 + nameLen);
    const isUtf8 = (flags & 0x0800) !== 0;
    const name = nameBuf.toString(isUtf8 ? 'utf8' : 'latin1');

    entries.push({
      name,
      compressionMethod,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
      externalAttr,
      isDirectory: name.endsWith('/'),
    });

    cursor += 46 + nameLen + extraLen + commentLen;
  }

  return { entries, cdOffset };
}

function readZipEntryBuffer(fd: number, fileSize: number, entry: ZipEntry, maxBytes: number): Buffer {
  if (entry.uncompressedSize > maxBytes) {
    throw new Error(`La entrada ${entry.name} excede el tamaño máximo permitido.`);
  }
  if (entry.localHeaderOffset + 30 > fileSize) {
    throw new Error(`Encabezado inválido para ${entry.name}.`);
  }
  const lh = readRange(fd, entry.localHeaderOffset, 30);
  if (lh[0] !== 0x50 || lh[1] !== 0x4b || lh[2] !== 0x03 || lh[3] !== 0x04) {
    throw new Error(`Firma local inválida para ${entry.name}.`);
  }
  const nameLen = lh.readUInt16LE(26);
  const extraLen = lh.readUInt16LE(28);
  const dataOffset = entry.localHeaderOffset + 30 + nameLen + extraLen;
  if (dataOffset + entry.compressedSize > fileSize) {
    throw new Error(`Datos truncados en ${entry.name}.`);
  }
  const compressed = readRange(fd, dataOffset, entry.compressedSize);
  if (entry.compressionMethod === 0) {
    return compressed;
  }
  if (entry.compressionMethod === 8) {
    return zlib.inflateRawSync(compressed, { maxOutputLength: maxBytes });
  }
  throw new Error(`Método de compresión no soportado (${entry.compressionMethod}) en ${entry.name}.`);
}

// ==========================================
// ANDROID BINARY XML (AXML) MANIFEST PARSER
// ==========================================
function parseAndroidManifestAxml(buf: Buffer): {
  packageName: string | null;
  versionName: string | null;
  versionCode: number | null;
} {
  let packageName: string | null = null;
  let versionName: string | null = null;
  let versionCode: number | null = null;

  if (buf.length < 8) return { packageName, versionName, versionCode };
  const rootType = buf.readUInt16LE(0);
  const rootHeaderSize = buf.readUInt16LE(2);
  if (rootType !== 0x0003) {
    // Plaintext XML fallback (rare / test APKs)
    const text = buf.toString('utf8');
    const pkgM = text.match(/\bpackage="([^"]+)"/);
    const vnM = text.match(/versionName="([^"]+)"/);
    const vcM = text.match(/versionCode="(\d+)"/);
    return {
      packageName: pkgM?.[1] || null,
      versionName: vnM?.[1] ? normalizeVersion(vnM[1]) || vnM[1] : null,
      versionCode: vcM ? parseInt(vcM[1], 10) : null,
    };
  }

  const strings: string[] = [];
  const resIds: number[] = [];
  let offset = rootHeaderSize;

  const readUtf8Len = (pos: number): [number, number] => {
    const first = buf[pos];
    if ((first & 0x80) !== 0) {
      return [((first & 0x7f) << 8) | buf[pos + 1], 2];
    }
    return [first, 1];
  };

  while (offset + 8 <= buf.length) {
    const chunkType = buf.readUInt16LE(offset);
    const headerSize = buf.readUInt16LE(offset + 2);
    const chunkSize = buf.readUInt32LE(offset + 4);
    if (chunkSize < 8 || offset + chunkSize > buf.length) break;

    if (chunkType === 0x0001) {
      // RES_STRING_POOL_TYPE
      const stringCount = buf.readUInt32LE(offset + 8);
      const flags = buf.readUInt32LE(offset + 16);
      const stringsStart = buf.readUInt32LE(offset + 20);
      const isUtf8 = (flags & (1 << 8)) !== 0;
      const offsetsBase = offset + headerSize;
      const poolBase = offset + stringsStart;

      for (let i = 0; i < stringCount && offsetsBase + i * 4 + 4 <= buf.length; i++) {
        const strOff = poolBase + buf.readUInt32LE(offsetsBase + i * 4);
        if (strOff >= buf.length) {
          strings.push('');
          continue;
        }
        if (isUtf8) {
          const [, skipChars] = readUtf8Len(strOff);
          const [byteLen, skipBytes] = readUtf8Len(strOff + skipChars);
          const start = strOff + skipChars + skipBytes;
          strings.push(buf.subarray(start, Math.min(buf.length, start + byteLen)).toString('utf8'));
        } else {
          let charLen = buf.readUInt16LE(strOff);
          let start = strOff + 2;
          if ((charLen & 0x8000) !== 0) {
            charLen = ((charLen & 0x7fff) << 16) | buf.readUInt16LE(strOff + 2);
            start = strOff + 4;
          }
          const end = Math.min(buf.length, start + charLen * 2);
          strings.push(buf.subarray(start, end).toString('utf16le'));
        }
      }
    } else if (chunkType === 0x0180) {
      // RES_XML_RESOURCE_MAP_TYPE
      const count = Math.floor((chunkSize - headerSize) / 4);
      for (let i = 0; i < count; i++) {
        resIds.push(buf.readUInt32LE(offset + headerSize + i * 4));
      }
    } else if (chunkType === 0x0102) {
      // RES_XML_START_ELEMENT_TYPE
      const nameIdx = buf.readInt32LE(offset + 20);
      const tagName = strings[nameIdx] || '';
      const attrStart = buf.readUInt16LE(offset + 24);
      const attrSize = buf.readUInt16LE(offset + 26) || 20;
      const attrCount = buf.readUInt16LE(offset + 28);

      if (tagName === 'manifest') {
        const attrBase = offset + headerSize + attrStart;
        for (let i = 0; i < attrCount; i++) {
          const aOff = attrBase + i * attrSize;
          if (aOff + 20 > offset + chunkSize) break;
          const aNameIdx = buf.readInt32LE(aOff + 4);
          const aRawValIdx = buf.readInt32LE(aOff + 8);
          const aDataType = buf[aOff + 15];
          const aData = buf.readInt32LE(aOff + 16);
          const aName = strings[aNameIdx] || '';
          const aResId = aNameIdx >= 0 && aNameIdx < resIds.length ? resIds[aNameIdx] : 0;

          if (aName === 'package' && !packageName) {
            packageName =
              aRawValIdx >= 0 ? strings[aRawValIdx] : aDataType === 0x03 ? strings[aData] : null;
          } else if (aName === 'versionName' || aResId === 0x0101021c) {
            const raw =
              aRawValIdx >= 0 ? strings[aRawValIdx] : aDataType === 0x03 ? strings[aData] : null;
            if (raw) versionName = normalizeVersion(raw) || raw;
          } else if (aName === 'versionCode' || aResId === 0x0101021b) {
            if (aDataType === 0x10 || aDataType === 0x11) {
              versionCode = aData;
            }
          }
        }
        break;
      }
    }

    offset += chunkSize;
  }

  return { packageName, versionName, versionCode };
}

function scanApkFile(filePath: string, originalName: string): ReleaseScanReport {
  const stat = fs.statSync(filePath);
  const fd = fs.openSync(filePath, 'r');
  const warnings: string[] = [];
  const checks: ReleaseScanCheck[] = [];

  try {
    const { entries, cdOffset } = readZipDirectory(fd, stat.size);
    const byName = new Map(entries.map((e) => [e.name, e]));

    const hasManifest = byName.has('AndroidManifest.xml');
    const hasDex = entries.some((e) => /^classes\d*\.dex$/.test(e.name));
    const hasResources = byName.has('resources.arsc');
    const hasCapacitor =
      byName.has('assets/capacitor.config.json') || byName.has('assets/public/index.html');

    checks.push({
      label: 'Estructura APK válida',
      ok: hasManifest && (hasDex || hasResources),
      detail: hasManifest
        ? `${entries.length.toLocaleString()} archivos internos detectados`
        : 'Falta AndroidManifest.xml',
    });

    if (!hasManifest) {
      throw new Error('El archivo .apk no contiene AndroidManifest.xml.');
    }

    // Parse AndroidManifest.xml
    let parsedManifest: {
      packageName: string | null;
      versionName: string | null;
      versionCode: number | null;
    } = { packageName: null, versionName: null, versionCode: null };
    try {
      const manifestBuf = readZipEntryBuffer(fd, stat.size, byName.get('AndroidManifest.xml')!, 4 * 1024 * 1024);
      parsedManifest = parseAndroidManifestAxml(manifestBuf);
    } catch {
      warnings.push('No se pudo leer el manifiesto binario completo; se usó el nombre del archivo para la versión.');
    }

    // Parse assets/capacitor.config.json if present
    let detectedAppName: string | null = null;
    let serverUrlEmbedded: string | null = null;
    let capAppId: string | null = null;
    const capEntry = byName.get('assets/capacitor.config.json');
    if (capEntry && capEntry.uncompressedSize <= 64 * 1024) {
      try {
        const capJson = JSON.parse(readZipEntryBuffer(fd, stat.size, capEntry, 64 * 1024).toString('utf8')) as {
          appId?: string;
          appName?: string;
          server?: { url?: string };
        };
        capAppId = capJson.appId || null;
        detectedAppName = capJson.appName || null;
        serverUrlEmbedded = capJson.server?.url || null;
      } catch {
        // Ignore malformed capacitor config
      }
    }

    const packageId = parsedManifest.packageName || capAppId;
    const packageMatches = !packageId || packageId === EXPECTED_ANDROID_PACKAGE;
    if (packageId && !packageMatches) {
      warnings.push(
        `El identificador del APK (${packageId}) no coincide con ${EXPECTED_ANDROID_PACKAGE}. Verifica que sea el APK correcto.`
      );
    }
    checks.push({
      label: 'Identificador de app',
      ok: Boolean(packageId && packageMatches),
      detail: packageId || 'No detectado en manifiesto',
    });

    // Check APK signature (v2/v3 APK Sig Block 42 before central directory, or v1 META-INF)
    let hasSigV2 = false;
    if (cdOffset >= 32) {
      const sigMagic = readRange(fd, cdOffset - 16, 16).toString('ascii');
      if (sigMagic === 'APK Sig Block 42') hasSigV2 = true;
    }
    const v1SigEntry = entries.find((e) => /^META-INF\/.+\.(RSA|DSA|EC)$/i.test(e.name));
    const isSigned = hasSigV2 || Boolean(v1SigEntry);
    const signatureInfo = hasSigV2
      ? 'Firma APK v2/v3 detectada'
      : v1SigEntry
      ? `Firma APK v1 (${path.basename(v1SigEntry.name)})`
      : 'Sin firma digital detectada';
    if (!isSigned) {
      warnings.push('El APK no contiene firma digital; Android rechazará instalarlo.');
    }
    checks.push({
      label: 'Firma digital Android',
      ok: isSigned,
      detail: signatureInfo,
    });

    checks.push({
      label: 'Motor Capacitor / Web',
      ok: hasCapacitor,
      detail: hasCapacitor
        ? serverUrlEmbedded
          ? `Apunta a ${serverUrlEmbedded}`
          : 'Incluye interfaz integrada'
        : 'No se detectó carpeta assets/public',
    });

    const detectedVersion = parsedManifest.versionName || extractVersionFromFilename(originalName);
    const detectedVersionCode =
      parsedManifest.versionCode ?? (detectedVersion ? versionToCode(detectedVersion) : null);

    checks.push({
      label: 'Versión escaneada',
      ok: Boolean(detectedVersion),
      detail: detectedVersion
        ? `v${detectedVersion}${detectedVersionCode ? ` (código ${detectedVersionCode})` : ''}`
        : 'Ingresa la versión manualmente',
    });

    return {
      valid: true,
      scannedAt: new Date().toISOString(),
      detectedPlatform: 'android',
      detectedVariant: 'apk',
      detectedVersion,
      detectedVersionCode,
      detectedPackageId: packageId,
      detectedAppName: detectedAppName || "CISTek's ERP",
      architecture: 'Universal (Android)',
      isSigned,
      signatureInfo,
      entryCount: entries.length,
      serverUrlEmbedded,
      warnings,
      checks,
    };
  } finally {
    fs.closeSync(fd);
  }
}

// ==========================================
// WINDOWS PE (.EXE) SCANNER
// ==========================================
function extractUtf16VersionField(buf: Buffer, key: string): string | null {
  const needle = Buffer.from(`${key}\0`, 'utf16le');
  const idx = buf.indexOf(needle);
  if (idx === -1) return null;
  let pos = idx + needle.length;
  // Align to 4-byte boundary (VS_VERSION_INFO String alignment)
  while (pos < buf.length && pos < idx + needle.length + 8 && buf[pos] === 0 && buf[pos + 1] === 0) {
    pos += 2;
  }
  const chars: number[] = [];
  for (let i = pos; i + 1 < buf.length && chars.length < 120; i += 2) {
    const code = buf.readUInt16LE(i);
    if (code === 0) break;
    if (code >= 0x20 && code <= 0x7e) {
      chars.push(code);
    } else if (code >= 0xa0 && code <= 0x024f) {
      chars.push(code);
    } else {
      break;
    }
  }
  const val = String.fromCharCode(...chars).trim();
  return val || null;
}

function scanExeFile(filePath: string, originalName: string): ReleaseScanReport {
  const stat = fs.statSync(filePath);
  const fd = fs.openSync(filePath, 'r');
  const warnings: string[] = [];
  const checks: ReleaseScanCheck[] = [];

  try {
    if (stat.size < 1024) {
      throw new Error('El archivo .exe es demasiado pequeño para ser un ejecutable válido.');
    }

    const dosHeader = readRange(fd, 0, 64);
    if (dosHeader[0] !== 0x4d || dosHeader[1] !== 0x5a) {
      throw new Error('El archivo no tiene encabezado ejecutable Windows válido (MZ).');
    }

    const peOffset = dosHeader.readUInt32LE(0x3c);
    if (peOffset + 180 > stat.size) {
      throw new Error('El encabezado PE del archivo .exe está dañado o incompleto.');
    }

    const peHeader = readRange(fd, peOffset, 264);
    if (
      peHeader[0] !== 0x50 ||
      peHeader[1] !== 0x45 ||
      peHeader[2] !== 0x00 ||
      peHeader[3] !== 0x00
    ) {
      throw new Error('El archivo no tiene firma PE válida de Windows.');
    }

    const machine = peHeader.readUInt16LE(4);
    const numSections = peHeader.readUInt16LE(6);
    const optHeaderSize = peHeader.readUInt16LE(20);
    const optMagic = peHeader.readUInt16LE(24);

    const architecture =
      machine === 0x8664
        ? 'x64 (64-bit)'
        : machine === 0x014c
        ? 'x86 (32-bit)'
        : machine === 0xaa64
        ? 'ARM64'
        : `0x${machine.toString(16)}`;

    checks.push({
      label: 'Ejecutable PE válido',
      ok: true,
      detail: `Windows ${architecture}`,
    });

    // Check Authenticode Certificate Table (DataDirectory[4])
    const dataDirOffset = optMagic === 0x020b ? 24 + 112 : 24 + 96;
    let certSize = 0;
    if (optHeaderSize >= dataDirOffset - 24 + 40 && dataDirOffset + 40 <= peHeader.length) {
      certSize = peHeader.readUInt32LE(dataDirOffset + 36);
    }
    const isSigned = certSize > 0;
    const signatureInfo = isSigned
      ? `Firma Authenticode (${Math.round(certSize / 1024)} KB)`
      : 'Sin certificado Authenticode (normal en compilación GitHub)';
    checks.push({
      label: 'Firma de código Windows',
      ok: true,
      detail: signatureInfo,
    });

    // Inspect .rsrc section for VS_VERSION_INFO and head/sections for NSIS signature
    let detectedVersion: string | null = null;
    let detectedAppName: string | null = null;
    let hasNsisMarker = false;

    const sectionsOffset = peOffset + 24 + optHeaderSize;
    const safeSections = Math.min(numSections, 32);
    if (sectionsOffset + safeSections * 40 <= stat.size) {
      const secBuf = readRange(fd, sectionsOffset, safeSections * 40);
      for (let i = 0; i < safeSections; i++) {
        const sOff = i * 40;
        const secName = secBuf
          .subarray(sOff, sOff + 8)
          .toString('ascii')
          .replace(/\0+$/, '');
        const rawSize = secBuf.readUInt32LE(sOff + 16);
        const rawPtr = secBuf.readUInt32LE(sOff + 20);
        if (secName === '.rsrc' && rawSize > 0 && rawPtr + rawSize <= stat.size) {
          const readLen = Math.min(rawSize, 4 * 1024 * 1024);
          const rsrc = readRange(fd, rawPtr, readLen);
          const prodVer = extractUtf16VersionField(rsrc, 'ProductVersion');
          const fileVer = extractUtf16VersionField(rsrc, 'FileVersion');
          const prodName = extractUtf16VersionField(rsrc, 'ProductName');
          detectedVersion = normalizeVersion(prodVer) || normalizeVersion(fileVer) || null;
          if (prodName) detectedAppName = prodName;
          break;
        }
      }
    }

    // Check NullsoftInst marker (NSIS) inside first 2 MB (overlay header right after PE stub)
    const nsisProbeLen = Math.min(stat.size, 2 * 1024 * 1024);
    const nsisProbe = readRange(fd, 0, nsisProbeLen);
    if (nsisProbe.includes(Buffer.from('NullsoftInst', 'ascii'))) {
      hasNsisMarker = true;
    }

    const lowerName = originalName.toLowerCase();
    const isPortable =
      lowerName.includes('portable') || (!lowerName.includes('setup') && !lowerName.includes('install') && !hasNsisMarker);
    const variant: ReleaseVariant = isPortable ? 'portable' : 'setup';

    if (!detectedVersion) {
      detectedVersion = extractVersionFromFilename(originalName);
    }

    checks.push({
      label: 'Tipo de paquete',
      ok: true,
      detail:
        variant === 'setup'
          ? 'Instalador NSIS (actualización silenciosa automática)'
          : 'Ejecutable Portable (reemplazo y reinicio automático)',
    });

    checks.push({
      label: 'Versión escaneada',
      ok: Boolean(detectedVersion),
      detail: detectedVersion ? `v${detectedVersion}` : 'Ingresa la versión manualmente',
    });

    if (detectedAppName && !detectedAppName.toLowerCase().includes('cistek')) {
      warnings.push(`El nombre interno del ejecutable es "${detectedAppName}". Confirma que corresponda a CISTek ERP.`);
    }

    return {
      valid: true,
      scannedAt: new Date().toISOString(),
      detectedPlatform: 'windows',
      detectedVariant: variant,
      detectedVersion,
      detectedVersionCode: detectedVersion ? versionToCode(detectedVersion) : null,
      detectedPackageId: 'com.cistek.erp',
      detectedAppName: detectedAppName || 'CISTek ERP',
      architecture,
      isSigned,
      signatureInfo,
      warnings,
      checks,
    };
  } finally {
    fs.closeSync(fd);
  }
}

// ==========================================
// WEB BUNDLE (.ZIP) SCANNER & SAFE EXTRACTOR
// ==========================================
function sanitizeZipRelativePath(rawName: string): string | null {
  if (!rawName || rawName.includes('\0') || rawName.includes('\\')) return null;
  const trimmed = rawName.replace(/^\/+/, '');
  if (!trimmed || trimmed.startsWith('__MACOSX/')) return null;
  const parts = trimmed.split('/').filter((p) => p.length > 0 && p !== '.');
  if (parts.some((p) => p === '..')) return null;
  return parts.join('/');
}

function isZipSymlink(entry: ZipEntry): boolean {
  const unixMode = (entry.externalAttr >>> 16) & 0xf000;
  return unixMode === 0xa000;
}

function resolveWebBundleRootPrefix(entries: ZipEntry[]): string | null {
  const fileNames = entries
    .filter((e) => !e.isDirectory)
    .map((e) => sanitizeZipRelativePath(e.name))
    .filter((n): n is string => Boolean(n));

  if (fileNames.includes('index.html')) return '';
  if (fileNames.includes('dist/index.html')) return 'dist/';
  return null;
}

function scanWebZipFile(filePath: string, originalName: string): ReleaseScanReport {
  const stat = fs.statSync(filePath);
  const fd = fs.openSync(filePath, 'r');
  const warnings: string[] = [];
  const checks: ReleaseScanCheck[] = [];

  try {
    const { entries } = readZipDirectory(fd, stat.size);

    // Friendly message if user accidentally dropped a GitHub Actions wrapper ZIP containing APK or EXE
    const nestedBinary = entries.find((e) => !e.isDirectory && /\.(apk|exe)$/i.test(e.name));
    if (nestedBinary) {
      throw new Error(
        `Este archivo ZIP contiene "${path.basename(nestedBinary.name)}". Descomprímelo primero y sube el .apk o .exe directamente.`
      );
    }

    const rootPrefix = resolveWebBundleRootPrefix(entries);
    if (rootPrefix === null) {
      throw new Error(
        'El paquete ZIP web debe contener index.html en la raíz o dentro de la carpeta dist/.'
      );
    }

    let fileCount = 0;
    let totalUncompressed = 0;
    const blockedFiles: string[] = [];
    let hasAssets = false;

    for (const entry of entries) {
      if (entry.isDirectory) continue;
      if (isZipSymlink(entry)) {
        throw new Error('El paquete ZIP contiene enlaces simbólicos no permitidos.');
      }
      const clean = sanitizeZipRelativePath(entry.name);
      if (!clean) {
        if (entry.name.startsWith('__MACOSX/')) continue;
        throw new Error(`Ruta no permitida dentro del ZIP: ${entry.name}`);
      }
      if (!clean.startsWith(rootPrefix)) continue;
      const rel = clean.slice(rootPrefix.length);
      if (!rel) continue;

      fileCount++;
      if (fileCount > MAX_WEB_BUNDLE_FILES) {
        throw new Error(`El paquete web excede el límite de ${MAX_WEB_BUNDLE_FILES} archivos.`);
      }
      totalUncompressed += entry.uncompressedSize;
      if (totalUncompressed > MAX_WEB_BUNDLE_UNCOMPRESSED) {
        throw new Error('El paquete web descomprimido excede el límite de 120 MB.');
      }
      if (entry.compressedSize > 0 && entry.uncompressedSize / entry.compressedSize > MAX_COMPRESSION_RATIO) {
        throw new Error(`Ratio de compresión sospechoso en ${rel}.`);
      }

      const ext = path.extname(rel).toLowerCase();
      if (!ALLOWED_WEB_BUNDLE_EXT.has(ext)) {
        blockedFiles.push(rel);
      }
      if (rel.startsWith('assets/') && /\.(js|css)$/i.test(rel)) {
        hasAssets = true;
      }
    }

    if (blockedFiles.length > 0) {
      throw new Error(
        `El paquete web contiene archivos no permitidos: ${blockedFiles.slice(0, 4).join(', ')}`
      );
    }

    checks.push({
      label: 'Paquete Web válido',
      ok: true,
      detail: `${fileCount} archivos estáticos (${(totalUncompressed / (1024 * 1024)).toFixed(1)} MB)`,
    });
    checks.push({
      label: 'Activos compilados',
      ok: hasAssets,
      detail: hasAssets ? 'index.html + carpeta assets/ listos' : 'Solo index.html detectado',
    });
    if (!hasAssets) {
      warnings.push('No se encontró carpeta assets/ con JS/CSS compilados.');
    }

    const detectedVersion = extractVersionFromFilename(originalName);
    checks.push({
      label: 'Versión escaneada',
      ok: Boolean(detectedVersion),
      detail: detectedVersion ? `v${detectedVersion}` : 'Ingresa la versión manualmente',
    });

    return {
      valid: true,
      scannedAt: new Date().toISOString(),
      detectedPlatform: 'web',
      detectedVariant: 'web-bundle',
      detectedVersion,
      detectedVersionCode: detectedVersion ? versionToCode(detectedVersion) : null,
      detectedPackageId: 'cistek-web',
      detectedAppName: 'CISTek ERP Web',
      architecture: 'Web / PWA Universal',
      isSigned: true,
      signatureInfo: 'Verificado por lista blanca de archivos estáticos y SHA-256',
      entryCount: fileCount,
      warnings,
      checks,
    };
  } finally {
    fs.closeSync(fd);
  }
}

export function extractWebBundleToDir(zipPath: string, releaseId: string): string {
  const safeId = sanitizeIdentifier(releaseId);
  const targetDir = resolveInside(WEB_RELEASES_DIR, safeId);
  if (fs.existsSync(targetDir)) {
    fs.rmSync(targetDir, { recursive: true, force: true });
  }
  const stagingDir = resolveInside(WEB_RELEASES_DIR, `.staging_${safeId}_${Date.now()}`);
  ensureDir(stagingDir);

  const stat = fs.statSync(zipPath);
  const fd = fs.openSync(zipPath, 'r');
  try {
    const { entries } = readZipDirectory(fd, stat.size);
    const rootPrefix = resolveWebBundleRootPrefix(entries);
    if (rootPrefix === null) {
      throw new Error('No se encontró index.html en el paquete web.');
    }

    let count = 0;
    let totalBytes = 0;
    for (const entry of entries) {
      if (entry.isDirectory || isZipSymlink(entry)) continue;
      const clean = sanitizeZipRelativePath(entry.name);
      if (!clean || !clean.startsWith(rootPrefix)) continue;
      const rel = clean.slice(rootPrefix.length);
      if (!rel) continue;

      const ext = path.extname(rel).toLowerCase();
      if (!ALLOWED_WEB_BUNDLE_EXT.has(ext)) {
        throw new Error(`Extensión no permitida: ${rel}`);
      }
      count++;
      if (count > MAX_WEB_BUNDLE_FILES) {
        throw new Error('Demasiados archivos en el paquete web.');
      }
      const data = readZipEntryBuffer(fd, stat.size, entry, 30 * 1024 * 1024);
      totalBytes += data.length;
      if (totalBytes > MAX_WEB_BUNDLE_UNCOMPRESSED) {
        throw new Error('Tamaño descomprimido excedido.');
      }
      const outPath = resolveInside(stagingDir, rel);
      ensureDir(path.dirname(outPath));
      fs.writeFileSync(outPath, data);
    }

    const indexCheck = resolveInside(stagingDir, 'index.html');
    if (!fs.existsSync(indexCheck)) {
      throw new Error('Falta index.html tras la extracción.');
    }

    fs.renameSync(stagingDir, targetDir);
    return targetDir;
  } catch (err) {
    try {
      if (fs.existsSync(stagingDir)) fs.rmSync(stagingDir, { recursive: true, force: true });
    } catch {
      // Ignore staging cleanup error
    }
    throw err;
  } finally {
    fs.closeSync(fd);
  }
}

export function scanReleasePackage(filePath: string, originalName: string): ReleaseScanReport {
  const ext = path.extname(originalName || filePath).toLowerCase();
  if (ext === '.apk') return scanApkFile(filePath, originalName);
  if (ext === '.exe') return scanExeFile(filePath, originalName);
  if (ext === '.zip') return scanWebZipFile(filePath, originalName);
  throw new Error('Formato no soportado. Sube un archivo .apk (Android), .exe (Windows) o .zip (paquete web).');
}

export function getActiveWebDistDir(): { dir: string; releaseId: string | null; version: string | null } {
  const fallback = path.resolve(BASE_DIR, 'dist');
  try {
    const manifest = loadReleasesManifest();
    const activeId = manifest.active.web;
    if (!activeId) return { dir: fallback, releaseId: null, version: null };
    const safeId = sanitizeIdentifier(activeId);
    const candidate = resolveInside(WEB_RELEASES_DIR, safeId);
    if (fs.existsSync(path.join(candidate, 'index.html'))) {
      const rec = manifest.releases.find((r) => r.id === activeId);
      return { dir: candidate, releaseId: activeId, version: rec?.version || null };
    }
  } catch {
    // Fallback to bundled dist
  }
  return { dir: fallback, releaseId: null, version: null };
}

export function cleanupTempUploads(): void {
  try {
    ensureReleaseDirs();
    const entries = fs.readdirSync(RELEASES_TMP_DIR);
    for (const entry of entries) {
      const full = resolveInside(RELEASES_TMP_DIR, entry);
      try {
        fs.rmSync(full, { recursive: true, force: true });
      } catch {
        // Ignore locked temp file
      }
    }
  } catch {
    // Ignore
  }
}

export function toPublicRelease(rec: SystemReleaseRecord) {
  return {
    id: rec.id,
    platform: rec.platform,
    variant: rec.variant,
    version: rec.version,
    versionCode: rec.versionCode,
    originalName: rec.originalName,
    sizeBytes: rec.sizeBytes,
    sha256: rec.sha256,
    notes: rec.notes,
    mandatory: rec.mandatory,
    publishedAt: rec.publishedAt,
    downloadUrl: `/api/updates/download/${encodeURIComponent(rec.id)}`,
  };
}
