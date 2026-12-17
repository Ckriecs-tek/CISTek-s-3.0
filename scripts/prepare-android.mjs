import fs from 'fs';
import path from 'path';
import zlib from 'zlib';

const ANDROID_DIR = path.resolve('android');
const APP_DIR = path.join(ANDROID_DIR, 'app');
const MAIN_DIR = path.join(APP_DIR, 'src', 'main');
const RES_DIR = path.join(MAIN_DIR, 'res');

function fail(msg) {
  console.error(`[prepare-android] ERROR: ${msg}`);
  process.exit(1);
}

if (!fs.existsSync(MAIN_DIR)) {
  fail('No se encontró android/app/src/main. Ejecuta primero `npx cap add android`.');
}

// 1. AndroidManifest.xml
const manifestPath = path.join(MAIN_DIR, 'AndroidManifest.xml');
let xml = fs.readFileSync(manifestPath, 'utf8');

const permissions = [
  'android.permission.INTERNET',
  'android.permission.ACCESS_NETWORK_STATE',
  'android.permission.VIBRATE',
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.WAKE_LOCK',
  'android.permission.USE_FULL_SCREEN_INTENT',
  'android.permission.SCHEDULE_EXACT_ALARM',
  'android.permission.RECEIVE_BOOT_COMPLETED',
  'android.permission.CAMERA',
  'android.permission.RECORD_AUDIO',
  'android.permission.MODIFY_AUDIO_SETTINGS',
];

const missingPerms = permissions
  .filter((p) => !xml.includes(`"${p}"`))
  .map((p) => `    <uses-permission android:name="${p}" />`)
  .join('\n');

const features = [
  'android.hardware.camera',
  'android.hardware.camera.autofocus',
  'android.hardware.microphone',
];

const missingFeatures = features
  .filter((f) => !xml.includes(`"${f}"`))
  .map((f) => `    <uses-feature android:name="${f}" android:required="false" />`)
  .join('\n');

const manifestAdditions = [missingPerms, missingFeatures].filter(Boolean).join('\n');
if (manifestAdditions) {
  xml = xml.replace('<application', `${manifestAdditions}\n\n    <application`);
}

if (!xml.includes('android:usesCleartextTraffic')) {
  xml = xml.replace('<application', '<application\n        android:usesCleartextTraffic="true"');
}
if (!xml.includes('android:networkSecurityConfig')) {
  xml = xml.replace(
    '<application',
    '<application\n        android:networkSecurityConfig="@xml/network_security_config"'
  );
}
if (!xml.includes('android:hardwareAccelerated')) {
  xml = xml.replace('<application', '<application\n        android:hardwareAccelerated="true"');
}
if (!xml.includes('android:windowSoftInputMode')) {
  xml = xml.replace(
    'android:name=".MainActivity"',
    'android:name=".MainActivity"\n            android:windowSoftInputMode="adjustResize"'
  );
}

fs.writeFileSync(manifestPath, xml, 'utf8');
console.log('[prepare-android] AndroidManifest.xml actualizado.');

// 2. network_security_config.xml (LAN HTTP + HTTPS)
const xmlDir = path.join(RES_DIR, 'xml');
fs.mkdirSync(xmlDir, { recursive: true });
fs.writeFileSync(
  path.join(xmlDir, 'network_security_config.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
    <base-config cleartextTrafficPermitted="true">
        <trust-anchors>
            <certificates src="system" />
        </trust-anchors>
    </base-config>
</network-security-config>
`,
  'utf8'
);

// 3. MainActivity.java (lock-screen alerts + safe-area & IME insets)
function findMainActivity(dir) {
  if (!fs.existsSync(dir)) return null;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const found = findMainActivity(full);
      if (found) return found;
    } else if (entry.name === 'MainActivity.java') {
      return full;
    }
  }
  return null;
}

const mainActivityPath = findMainActivity(path.join(MAIN_DIR, 'java'));
if (!mainActivityPath) {
  fail('No se encontró MainActivity.java en android/app/src/main/java.');
}

const existingJava = fs.readFileSync(mainActivityPath, 'utf8');
const pkgMatch = existingJava.match(/^\s*package\s+([a-zA-Z0-9_.]+)\s*;/m);
const pkgName = pkgMatch ? pkgMatch[1] : 'com.cistek.erp';

const mainActivitySource = `package ${pkgName};

import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.WindowManager;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        } else {
            @SuppressWarnings("deprecation")
            int lockFlags =
                WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED |
                WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON;
            getWindow().addFlags(lockFlags);
        }

        getWindow().getDecorView().setBackgroundColor(Color.parseColor("#0f172a"));

        View content = findViewById(android.R.id.content);
        if (content != null) {
            ViewCompat.setOnApplyWindowInsetsListener(content, (view, windowInsets) -> {
                Insets bars = windowInsets.getInsets(
                    WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
                );
                Insets ime = windowInsets.getInsets(WindowInsetsCompat.Type.ime());
                int bottom = Math.max(bars.bottom, ime.bottom);
                view.setPadding(bars.left, bars.top, bars.right, bottom);
                return WindowInsetsCompat.CONSUMED;
            });
            ViewCompat.requestApplyInsets(content);
        }
    }
}
`;

fs.writeFileSync(mainActivityPath, mainActivitySource, 'utf8');
console.log(`[prepare-android] MainActivity.java actualizado (${pkgName}).`);

// 4. Gradle alignment (Kotlin 2.2.20 for @capacitor/local-notifications@8.x + proguard-optimize + heap)
const rootGradlePath = path.join(ANDROID_DIR, 'build.gradle');
let rootGradle = fs.readFileSync(rootGradlePath, 'utf8');

if (!rootGradle.includes('kotlin_version')) {
  rootGradle = rootGradle.replace(
    /buildscript\s*\{/,
    "buildscript {\n    ext.kotlin_version = '2.2.20'"
  );
}
if (!rootGradle.includes('kotlin-gradle-plugin')) {
  rootGradle = rootGradle.replace(
    /(classpath\s+['"]com\.android\.tools\.build:gradle:[^'"]+['"])/,
    '$1\n        classpath "org.jetbrains.kotlin:kotlin-gradle-plugin:$kotlin_version"'
  );
}
fs.writeFileSync(rootGradlePath, rootGradle, 'utf8');

const varsGradlePath = path.join(ANDROID_DIR, 'variables.gradle');
if (fs.existsSync(varsGradlePath)) {
  let varsGradle = fs.readFileSync(varsGradlePath, 'utf8');
  if (!varsGradle.includes('kotlin_version')) {
    varsGradle = varsGradle.replace(
      /ext\s*\{/,
      "ext {\n    kotlin_version = '2.2.20'"
    );
    fs.writeFileSync(varsGradlePath, varsGradle, 'utf8');
  }
}

const appGradlePath = path.join(APP_DIR, 'build.gradle');
let appGradle = fs.readFileSync(appGradlePath, 'utf8');
let appVersion = '3.0.0';
try {
  const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
  if (typeof pkg.version === 'string' && pkg.version.trim()) {
    appVersion = pkg.version.trim();
  }
} catch {
  // Keep fallback version
}
const [maj = 3, min = 0, pat = 0] = appVersion.split('.').map((n) => parseInt(n, 10) || 0);
const versionCode = Math.max(1, maj * 10000 + min * 100 + pat);
appGradle = appGradle.replace(/versionCode\s+\d+/, `versionCode ${versionCode}`);
appGradle = appGradle.replace(/versionName\s+["'][^"']*["']/, `versionName "${appVersion}"`);
appGradle = appGradle.replace(
  "getDefaultProguardFile('proguard-android.txt')",
  "getDefaultProguardFile('proguard-android-optimize.txt')"
);
if (!appGradle.includes('kotlin-bom')) {
  appGradle = appGradle.replace(
    /dependencies\s*\{/,
    'dependencies {\n    implementation(platform("org.jetbrains.kotlin:kotlin-bom:2.2.20"))'
  );
}
fs.writeFileSync(appGradlePath, appGradle, 'utf8');

const gradlePropsPath = path.join(ANDROID_DIR, 'gradle.properties');
if (fs.existsSync(gradlePropsPath)) {
  let props = fs.readFileSync(gradlePropsPath, 'utf8');
  if (props.includes('org.gradle.jvmargs=')) {
    props = props.replace(
      /org\.gradle\.jvmargs=.*/,
      'org.gradle.jvmargs=-Xmx2048m -Dfile.encoding=UTF-8'
    );
  } else {
    props += '\norg.gradle.jvmargs=-Xmx2048m -Dfile.encoding=UTF-8\n';
  }
  fs.writeFileSync(gradlePropsPath, props, 'utf8');
}
console.log('[prepare-android] Gradle y Kotlin alineados (2.2.20, -Xmx2048m).');

// 5. Monochrome notification icon & dark adaptive background
const drawableDir = path.join(RES_DIR, 'drawable');
fs.mkdirSync(drawableDir, { recursive: true });
const legacyStatPng = path.join(drawableDir, 'ic_stat_icon_config_sample.png');
if (fs.existsSync(legacyStatPng)) {
  fs.unlinkSync(legacyStatPng);
}
fs.writeFileSync(
  path.join(drawableDir, 'ic_stat_icon_config_sample.xml'),
  `<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24"
    android:tint="#FFFFFF">
    <path
        android:fillColor="#FFFFFF"
        android:pathData="M12,22c1.1,0 2,-0.9 2,-2h-4c0,1.1 0.9,2 2,2zM18,16v-5c0,-3.07 -1.63,-5.64 -4.5,-6.32V4c0,-0.83 -0.67,-1.5 -1.5,-1.5s-1.5,0.67 -1.5,1.5v0.68C7.64,5.36 6,7.92 6,11v5l-2,2v1h16v-1l-2,-2z" />
</vector>
`,
  'utf8'
);

const valuesDir = path.join(RES_DIR, 'values');
fs.mkdirSync(valuesDir, { recursive: true });
fs.writeFileSync(
  path.join(valuesDir, 'ic_launcher_background.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="ic_launcher_background">#0F172A</color>
</resources>
`,
  'utf8'
);

const stylesPath = path.join(valuesDir, 'styles.xml');
if (fs.existsSync(stylesPath)) {
  let styles = fs.readFileSync(stylesPath, 'utf8');
  if (!styles.includes('android:windowBackground')) {
    styles = styles.replace(
      '<item name="android:background">@null</item>',
      '<item name="android:background">@null</item>\n        <item name="android:windowBackground">@color/ic_launcher_background</item>'
    );
    fs.writeFileSync(stylesPath, styles, 'utf8');
  }
}

// 6. Scaled launcher & adaptive foreground icons from public/pwa-512x512.png
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}

function decodePngRgba(filePath) {
  const buf = fs.readFileSync(filePath);
  if (buf.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') {
    throw new Error('No es un PNG válido');
  }
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idats = [];
  while (offset < buf.length) {
    const len = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString('ascii');
    const data = buf.subarray(offset + 8, offset + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === 'IDAT') {
      idats.push(data);
    } else if (type === 'IEND') {
      break;
    }
    offset += 12 + len;
  }
  if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6)) {
    throw new Error(`Formato PNG no soportado: ${bitDepth}/${colorType}`);
  }
  const bpp = colorType === 6 ? 4 : 3;
  const raw = zlib.inflateSync(Buffer.concat(idats));
  const stride = width * bpp;
  const recon = Buffer.alloc(height * stride);
  const paeth = (a, b, c) => {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };
  let pos = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[pos++];
    const rowStart = y * stride;
    for (let x = 0; x < stride; x++) {
      const v = raw[pos++];
      const a = x >= bpp ? recon[rowStart + x - bpp] : 0;
      const b = y > 0 ? recon[rowStart - stride + x] : 0;
      const c = x >= bpp && y > 0 ? recon[rowStart - stride + x - bpp] : 0;
      let out = v;
      if (filter === 1) out = (v + a) & 0xff;
      else if (filter === 2) out = (v + b) & 0xff;
      else if (filter === 3) out = (v + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) out = (v + paeth(a, b, c)) & 0xff;
      recon[rowStart + x] = out;
    }
  }
  const rgba = Buffer.alloc(width * height * 4);
  for (let i = 0, j = 0; i < recon.length; i += bpp, j += 4) {
    rgba[j] = recon[i];
    rgba[j + 1] = recon[i + 1];
    rgba[j + 2] = recon[i + 2];
    rgba[j + 3] = bpp === 4 ? recon[i + 3] : 255;
  }
  return { width, height, rgba };
}

function resizeRgba(src, tw, th) {
  const dst = Buffer.alloc(tw * th * 4);
  const scaleX = src.width / tw;
  const scaleY = src.height / th;
  for (let y = 0; y < th; y++) {
    const y0 = y * scaleY;
    const y1 = (y + 1) * scaleY;
    const iy0 = Math.floor(y0);
    const iy1 = Math.min(src.height - 1, Math.ceil(y1) - 1);
    for (let x = 0; x < tw; x++) {
      const x0 = x * scaleX;
      const x1 = (x + 1) * scaleX;
      const ix0 = Math.floor(x0);
      const ix1 = Math.min(src.width - 1, Math.ceil(x1) - 1);
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let wsum = 0;
      for (let sy = iy0; sy <= iy1; sy++) {
        const wy = Math.min(y1, sy + 1) - Math.max(y0, sy);
        for (let sx = ix0; sx <= ix1; sx++) {
          const wx = Math.min(x1, sx + 1) - Math.max(x0, sx);
          const w = wx * wy;
          const idx = (sy * src.width + sx) * 4;
          r += src.rgba[idx] * w;
          g += src.rgba[idx + 1] * w;
          b += src.rgba[idx + 2] * w;
          a += src.rgba[idx + 3] * w;
          wsum += w;
        }
      }
      const di = (y * tw + x) * 4;
      dst[di] = Math.round(r / wsum);
      dst[di + 1] = Math.round(g / wsum);
      dst[di + 2] = Math.round(b / wsum);
      dst[di + 3] = Math.round(a / wsum);
    }
  }
  return dst;
}

function padOnTransparent(inner, innerSize, canvasSize) {
  const out = Buffer.alloc(canvasSize * canvasSize * 4, 0);
  const pad = Math.floor((canvasSize - innerSize) / 2);
  for (let y = 0; y < innerSize; y++) {
    inner.copy(
      out,
      ((y + pad) * canvasSize + pad) * 4,
      y * innerSize * 4,
      (y + 1) * innerSize * 4
    );
  }
  return out;
}

function encodePngRgba(w, h, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const raw = Buffer.alloc(h * (1 + w * 4));
  for (let y = 0; y < h; y++) {
    raw[y * (1 + w * 4)] = 0;
    rgba.copy(raw, y * (1 + w * 4) + 1, y * w * 4, (y + 1) * w * 4);
  }
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

const iconSrcPath = fs.existsSync('public/pwa-512x512.png')
  ? 'public/pwa-512x512.png'
  : fs.existsSync('public/cistek-logo.png')
  ? 'public/cistek-logo.png'
  : null;

if (iconSrcPath) {
  const srcImg = decodePngRgba(iconSrcPath);
  const densities = [
    { dir: 'mipmap-mdpi', launcher: 48, fg: 108 },
    { dir: 'mipmap-hdpi', launcher: 72, fg: 162 },
    { dir: 'mipmap-xhdpi', launcher: 96, fg: 216 },
    { dir: 'mipmap-xxhdpi', launcher: 144, fg: 324 },
    { dir: 'mipmap-xxxhdpi', launcher: 192, fg: 432 },
  ];
  for (const d of densities) {
    const targetDir = path.join(RES_DIR, d.dir);
    if (!fs.existsSync(targetDir)) continue;
    const launcherPng = encodePngRgba(
      d.launcher,
      d.launcher,
      resizeRgba(srcImg, d.launcher, d.launcher)
    );
    fs.writeFileSync(path.join(targetDir, 'ic_launcher.png'), launcherPng);
    fs.writeFileSync(path.join(targetDir, 'ic_launcher_round.png'), launcherPng);

    const innerSize = Math.round(d.fg * 0.64);
    const fgRgba = padOnTransparent(resizeRgba(srcImg, innerSize, innerSize), innerSize, d.fg);
    fs.writeFileSync(path.join(targetDir, 'ic_launcher_foreground.png'), encodePngRgba(d.fg, d.fg, fgRgba));
  }
  console.log('[prepare-android] Íconos mipmap y adaptive foreground generados.');
}

console.log('[prepare-android] Proyecto Android listo para compilar.');
