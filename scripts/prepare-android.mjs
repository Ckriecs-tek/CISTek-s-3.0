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
  'android.permission.REQUEST_INSTALL_PACKAGES',
  'android.permission.ACCESS_WIFI_STATE',
  'android.permission.CHANGE_WIFI_MULTICAST_STATE',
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

// 2b. file_paths.xml (ensure FileProvider exposes cache/cistek-updates for APK installer)
const filePathsPath = path.join(xmlDir, 'file_paths.xml');
if (fs.existsSync(filePathsPath)) {
  let fpXml = fs.readFileSync(filePathsPath, 'utf8');
  if (!fpXml.includes('cistek-updates')) {
    fpXml = fpXml.replace(
      '</paths>',
      '    <cache-path name="cistek_updates" path="cistek-updates/" />\n</paths>'
    );
    fs.writeFileSync(filePathsPath, fpXml, 'utf8');
  }
} else {
  fs.writeFileSync(
    filePathsPath,
    `<?xml version="1.0" encoding="utf-8"?>
<paths xmlns:android="http://schemas.android.com/apk/res/android">
    <external-path name="my_images" path="." />
    <cache-path name="my_cache_images" path="." />
    <cache-path name="cistek_updates" path="cistek-updates/" />
</paths>
`,
    'utf8'
  );
}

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
        registerPlugin(CistekUpdaterPlugin.class);
        registerPlugin(CistekDiscoveryPlugin.class);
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

// 3b. Native CistekUpdaterPlugin.java (downloads APK, verifies SHA-256, opens Android installer)
const updaterPluginSource = `package ${pkgName};

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "CistekUpdater")
public class CistekUpdaterPlugin extends Plugin {
    private static final long MAX_APK_BYTES = 500L * 1024L * 1024L;
    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private volatile boolean busy = false;

    @PluginMethod
    public void getAppInfo(PluginCall call) {
        try {
            Context ctx = getContext();
            PackageInfo info = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0);
            long code = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                ? info.getLongVersionCode()
                : info.versionCode;
            JSObject ret = new JSObject();
            ret.put("packageName", ctx.getPackageName());
            ret.put("versionName", info.versionName != null ? info.versionName : "3.0.0");
            ret.put("versionCode", code);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("No se pudo leer la información de la app: " + e.getMessage());
        }
    }

    @PluginMethod
    public void canInstallPackages(PluginCall call) {
        boolean granted = Build.VERSION.SDK_INT < Build.VERSION_CODES.O
            || getContext().getPackageManager().canRequestPackageInstalls();
        JSObject ret = new JSObject();
        ret.put("granted", granted);
        call.resolve(ret);
    }

    @PluginMethod
    public void openInstallSettings(PluginCall call) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                Intent intent = new Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + getContext().getPackageName())
                );
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(intent);
            }
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("No se pudo abrir la configuración de instalación: " + e.getMessage());
        }
    }

    private void emitProgress(String stage, int percent, long received, long total, String message) {
        JSObject data = new JSObject();
        data.put("stage", stage);
        data.put("percent", percent);
        data.put("receivedBytes", received);
        data.put("totalBytes", total);
        data.put("message", message);
        notifyListeners("updateProgress", data, true);
    }

    private static byte[] hexToBytes(String hex) {
        int len = hex.length();
        byte[] out = new byte[len / 2];
        for (int i = 0; i < len; i += 2) {
            int hi = Character.digit(hex.charAt(i), 16);
            int lo = Character.digit(hex.charAt(i + 1), 16);
            if (hi < 0 || lo < 0) return null;
            out[i / 2] = (byte) ((hi << 4) + lo);
        }
        return out;
    }

    @PluginMethod
    public void downloadAndInstall(PluginCall call) {
        if (busy) {
            call.reject("Ya hay una descarga de actualización en progreso.");
            return;
        }
        final String rawUrl = call.getString("url", "");
        final String expectedHex = call.getString("sha256", "").trim().toLowerCase(Locale.ROOT);
        final String rawFileName = call.getString("fileName", "CISTek-ERP-update.apk");

        if (expectedHex.length() != 64 || hexToBytes(expectedHex) == null) {
            call.reject("Falta la huella SHA-256 válida del APK.");
            return;
        }

        final URL targetUrl;
        try {
            targetUrl = new URL(rawUrl);
            String proto = targetUrl.getProtocol().toLowerCase(Locale.ROOT);
            String path = targetUrl.getPath();
            String host = targetUrl.getHost().toLowerCase(Locale.ROOT);
            if ((!"http".equals(proto) && !"https".equals(proto))
                || path == null
                || !path.startsWith("/api/updates/download/")
                || "169.254.169.254".equals(host)) {
                call.reject("URL de descarga no permitida.");
                return;
            }
        } catch (Exception e) {
            call.reject("URL de descarga inválida.");
            return;
        }

        final String baseName = new File(rawFileName).getName().replaceAll("[^a-zA-Z0-9_.-]", "_");
        final String safeFileName = baseName.toLowerCase(Locale.ROOT).endsWith(".apk")
            ? baseName
            : baseName + ".apk";

        busy = true;
        executor.execute(() -> {
            File apkFile = null;
            HttpURLConnection conn = null;
            try {
                Context ctx = getContext();
                File updatesDir = new File(ctx.getCacheDir(), "cistek-updates");
                if (!updatesDir.exists() && !updatesDir.mkdirs()) {
                    throw new Exception("No se pudo crear la carpeta temporal de actualizaciones.");
                }
                apkFile = new File(updatesDir, "upd_" + System.currentTimeMillis() + "_" + safeFileName);
                String canonicalDir = updatesDir.getCanonicalPath() + File.separator;
                if (!apkFile.getCanonicalPath().startsWith(canonicalDir)) {
                    throw new Exception("Ruta de archivo inválida.");
                }

                emitProgress("downloading", 0, 0, 0, "Descargando APK verificado...");

                URL current = targetUrl;
                int status = 0;
                for (int r = 0; r < 5; r++) {
                    conn = (HttpURLConnection) current.openConnection();
                    conn.setInstanceFollowRedirects(false);
                    conn.setConnectTimeout(20000);
                    conn.setReadTimeout(60000);
                    conn.setRequestProperty("Accept", "application/vnd.android.package-archive");
                    conn.setRequestProperty("User-Agent", "CISTek-ERP-Android-Updater");
                    String reqHost = current.getHost() != null ? current.getHost().toLowerCase(Locale.ROOT) : "";
                    if (reqHost.endsWith(".ngrok-free.dev")
                        || reqHost.endsWith(".ngrok-free.app")
                        || reqHost.endsWith(".ngrok.dev")
                        || reqHost.endsWith(".ngrok.app")
                        || reqHost.endsWith(".ngrok.io")) {
                        conn.setRequestProperty("ngrok-skip-browser-warning", "true");
                    }
                    status = conn.getResponseCode();
                    if (status >= 300 && status < 400) {
                        String loc = conn.getHeaderField("Location");
                        conn.disconnect();
                        if (loc == null || loc.isEmpty()) break;
                        current = new URL(current, loc);
                        String p = current.getProtocol().toLowerCase(Locale.ROOT);
                        String rh = current.getHost().toLowerCase(Locale.ROOT);
                        if ((!"http".equals(p) && !"https".equals(p))
                            || rh.startsWith("169.254.")
                            || "metadata.google.internal".equals(rh)) {
                            throw new Exception("Redirección no permitida.");
                        }
                        continue;
                    }
                    break;
                }
                if (conn == null || status != 200) {
                    throw new Exception("El servidor respondió con estado HTTP " + status);
                }

                long total = conn.getContentLengthLong();
                if (total > MAX_APK_BYTES) {
                    throw new Exception("El archivo APK excede el tamaño máximo permitido.");
                }

                MessageDigest digest = MessageDigest.getInstance("SHA-256");
                long received = 0;
                long lastEmit = 0;
                byte[] buffer = new byte[32768];
                try (InputStream in = conn.getInputStream();
                     FileOutputStream out = new FileOutputStream(apkFile)) {
                    int n;
                    while ((n = in.read(buffer)) != -1) {
                        received += n;
                        if (received > MAX_APK_BYTES) {
                            throw new Exception("La descarga superó el tamaño máximo permitido.");
                        }
                        digest.update(buffer, 0, n);
                        out.write(buffer, 0, n);
                        long now = System.currentTimeMillis();
                        if (now - lastEmit >= 200 || (total > 0 && received == total)) {
                            lastEmit = now;
                            int pct = total > 0 ? (int) Math.min(100, (received * 100) / total) : 0;
                            emitProgress("downloading", pct, received, Math.max(total, 0),
                                "Descargando actualización... " + pct + "%");
                        }
                    }
                }

                emitProgress("verifying", 100, received, received, "Verificando integridad SHA-256...");
                byte[] actual = digest.digest();
                byte[] expected = hexToBytes(expectedHex);
                if (expected == null || !MessageDigest.isEqual(actual, expected)) {
                    throw new Exception("La verificación SHA-256 falló. El APK fue descartado.");
                }

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                    && !ctx.getPackageManager().canRequestPackageInstalls()) {
                    emitProgress("permission", 100, received, received,
                        "Activa 'Permitir desde esta fuente' y toca Instalar.");
                    Intent permIntent = new Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + ctx.getPackageName())
                    );
                    permIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    ctx.startActivity(permIntent);
                    JSObject ret = new JSObject();
                    ret.put("ok", true);
                    ret.put("needsPermission", true);
                    ret.put("filePath", apkFile.getAbsolutePath());
                    call.resolve(ret);
                    return;
                }

                emitProgress("installing", 100, received, received, "Abriendo instalador de Android...");
                Uri contentUri = FileProvider.getUriForFile(
                    ctx,
                    ctx.getPackageName() + ".fileprovider",
                    apkFile
                );
                Intent installIntent = new Intent(Intent.ACTION_VIEW);
                installIntent.setDataAndType(contentUri, "application/vnd.android.package-archive");
                installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(installIntent);

                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("installing", true);
                call.resolve(ret);
            } catch (Exception e) {
                if (apkFile != null && apkFile.exists()) {
                    apkFile.delete();
                }
                String msg = e.getMessage() != null ? e.getMessage() : "Error al actualizar.";
                emitProgress("error", 0, 0, 0, msg);
                call.reject(msg);
            } finally {
                if (conn != null) conn.disconnect();
                busy = false;
            }
        });
    }
}
`;

const updaterPluginPath = path.join(path.dirname(mainActivityPath), 'CistekUpdaterPlugin.java');
fs.writeFileSync(updaterPluginPath, updaterPluginSource, 'utf8');

// 3c. Native CistekDiscoveryPlugin.java (auto-finds CISTek ERP PC on the same Wi-Fi via UDP 41234)
const discoveryPluginSource = `package ${pkgName};

import android.content.Context;
import android.net.wifi.WifiManager;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;
import java.util.Enumeration;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONObject;

@CapacitorPlugin(name = "CistekDiscovery")
public class CistekDiscoveryPlugin extends Plugin {
    private static final int DISCOVERY_PORT = 41234;
    private static final String PROBE = "CISTEK_ERP_DISCOVER";
    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    private Set<InetAddress> collectBroadcasts() {
        Set<InetAddress> set = new HashSet<>();
        try {
            set.add(InetAddress.getByName("255.255.255.255"));
            Enumeration<NetworkInterface> ifaces = NetworkInterface.getNetworkInterfaces();
            while (ifaces != null && ifaces.hasMoreElements()) {
                NetworkInterface ni = ifaces.nextElement();
                if (!ni.isUp() || ni.isLoopback()) continue;
                for (InterfaceAddress ia : ni.getInterfaceAddresses()) {
                    InetAddress bcast = ia.getBroadcast();
                    if (bcast != null) set.add(bcast);
                }
            }
        } catch (Exception ignored) {
        }
        return set;
    }

    @PluginMethod
    public void discoverServers(PluginCall call) {
        int rawTimeout = call.getInt("timeoutMs", 1800);
        final int timeoutMs = Math.max(700, Math.min(4000, rawTimeout));

        executor.execute(() -> {
            WifiManager.MulticastLock lock = null;
            DatagramSocket socket = null;
            Map<String, JSObject> found = new LinkedHashMap<>();
            try {
                Context ctx = getContext();
                WifiManager wm = (WifiManager) ctx.getApplicationContext().getSystemService(Context.WIFI_SERVICE);
                if (wm != null) {
                    lock = wm.createMulticastLock("cistek_erp_discovery");
                    lock.setReferenceCounted(false);
                    lock.acquire();
                }

                socket = new DatagramSocket();
                socket.setBroadcast(true);
                socket.setSoTimeout(350);

                byte[] probeBytes = PROBE.getBytes(StandardCharsets.UTF_8);
                Set<InetAddress> targets = collectBroadcasts();
                long start = System.currentTimeMillis();
                long deadline = start + timeoutMs;
                boolean secondPingSent = false;

                for (InetAddress addr : targets) {
                    try {
                        socket.send(new DatagramPacket(probeBytes, probeBytes.length, addr, DISCOVERY_PORT));
                    } catch (Exception ignored) {
                    }
                }

                byte[] recvBuf = new byte[2048];
                while (System.currentTimeMillis() < deadline) {
                    if (!secondPingSent && System.currentTimeMillis() - start >= 600) {
                        secondPingSent = true;
                        for (InetAddress addr : targets) {
                            try {
                                socket.send(new DatagramPacket(probeBytes, probeBytes.length, addr, DISCOVERY_PORT));
                            } catch (Exception ignored) {
                            }
                        }
                    }
                    try {
                        DatagramPacket packet = new DatagramPacket(recvBuf, recvBuf.length);
                        socket.receive(packet);
                        String text = new String(packet.getData(), packet.getOffset(), packet.getLength(), StandardCharsets.UTF_8);
                        JSONObject json = new JSONObject(text);
                        if (!"cistek-erp".equals(json.optString("app"))) continue;
                        int port = json.optInt("port", 3000);
                        String ip = packet.getAddress() != null ? packet.getAddress().getHostAddress() : "";
                        if (ip == null || ip.isEmpty()) continue;
                        String url = "http://" + ip + ":" + port;
                        if (!found.containsKey(url)) {
                            JSObject item = new JSObject();
                            item.put("url", url);
                            item.put("host", json.optString("host", ip));
                            item.put("version", json.optString("version", "3.0.0"));
                            found.put(url, item);
                        }
                    } catch (SocketTimeoutException ignored) {
                    } catch (Exception ignored) {
                    }
                }
            } catch (Exception ignored) {
            } finally {
                if (socket != null) {
                    try { socket.close(); } catch (Exception ignored) {}
                }
                if (lock != null && lock.isHeld()) {
                    try { lock.release(); } catch (Exception ignored) {}
                }
            }

            JSArray arr = new JSArray();
            for (JSObject item : found.values()) {
                arr.put(item);
            }
            JSObject ret = new JSObject();
            ret.put("servers", arr);
            call.resolve(ret);
        });
    }
}
`;

const discoveryPluginPath = path.join(path.dirname(mainActivityPath), 'CistekDiscoveryPlugin.java');
fs.writeFileSync(discoveryPluginPath, discoveryPluginSource, 'utf8');
console.log(`[prepare-android] MainActivity, CistekUpdaterPlugin y CistekDiscoveryPlugin actualizados (${pkgName}).`);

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
