const { app, BrowserWindow, Notification, ipcMain, session, shell } = require('electron');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const dgram = require('dgram');
const net = require('net');
const os = require('os');

app.setAppUserModelId('com.cistek.erp');

let mainWindow = null;
let serverProc = null;
let serverLogStream = null;
let isQuitting = false;
let activeServerUrl = 'http://127.0.0.1:3000';
let serverExitInfo = null;
let recentStderr = '';

const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });
}

function getRootDir() {
  return app.isPackaged ? process.resourcesPath : path.join(__dirname, '..');
}

function getDataDir() {
  const dir = path.join(app.getPath('userData'), 'cistek-data');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function getLogPath() {
  const userData = app.getPath('userData');
  fs.mkdirSync(userData, { recursive: true });
  return path.join(userData, 'cistek-server.log');
}

function getAppIconPath() {
  const rootDir = getRootDir();
  const candidates =
    process.platform === 'win32'
      ? [
          path.join(rootDir, 'public', 'icon.ico'),
          path.join(rootDir, 'public', 'pwa-512x512.png'),
          path.join(rootDir, 'public', 'cistek-logo.png'),
        ]
      : [
          path.join(rootDir, 'public', 'pwa-512x512.png'),
          path.join(rootDir, 'public', 'cistek-logo.png'),
        ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return undefined;
}

function httpGetJson(url, timeoutMs = 1500) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        if (body.length < 65536) body += chunk;
      });
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode || 0, json: JSON.parse(body) });
        } catch {
          resolve({ status: res.statusCode || 0, json: null });
        }
      });
    });
    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error('timeout'));
    });
    req.on('error', reject);
  });
}

async function isCistekServerRunning(port) {
  try {
    const res = await httpGetJson(`http://127.0.0.1:${port}/api/server-info`, 1000);
    return res.status === 200 && Boolean(res.json && res.json.ok === true);
  } catch {
    return false;
  }
}

function isPortFree(port) {
  return new Promise((resolve) => {
    const tester = net
      .createServer()
      .once('error', () => resolve(false))
      .once('listening', () => {
        tester.close(() => resolve(true));
      })
      .listen(port, '0.0.0.0');
  });
}

async function resolveTargetPort() {
  const preferred = Number(process.env.CISTEK_PORT || process.env.PORT || 3000);
  if (await isCistekServerRunning(preferred)) {
    return { port: preferred, reuseExisting: true };
  }
  for (let p = preferred; p <= preferred + 20; p++) {
    if (await isPortFree(p)) {
      return { port: p, reuseExisting: false };
    }
  }
  throw new Error(`No hay puertos disponibles entre ${preferred} y ${preferred + 20}.`);
}

function appendLog(line) {
  try {
    if (serverLogStream && !serverLogStream.destroyed) {
      serverLogStream.write(`[${new Date().toISOString()}] ${line}`);
    }
  } catch {
    // Ignore log write failure
  }
}

function stopEmbeddedServer() {
  if (serverProc && !serverProc.killed) {
    try {
      serverProc.kill();
    } catch {
      // Ignore kill failure
    }
  }
  serverProc = null;
  if (serverLogStream) {
    try {
      serverLogStream.end();
    } catch {
      // Ignore
    }
    serverLogStream = null;
  }
}

function startEmbeddedServer(port) {
  const rootDir = getRootDir();
  const bundledServer = path.join(rootDir, 'dist-server', 'server.cjs');
  if (!fs.existsSync(bundledServer)) {
    throw new Error(`No se encontró el servidor empaquetado en:\n${bundledServer}`);
  }

  const dataDir = getDataDir();
  const logPath = getLogPath();
  serverExitInfo = null;
  recentStderr = '';

  try {
    if (fs.existsSync(logPath) && fs.statSync(logPath).size > 2 * 1024 * 1024) {
      fs.truncateSync(logPath, 0);
    }
    serverLogStream = fs.createWriteStream(logPath, { flags: 'a' });
  } catch {
    serverLogStream = null;
  }

  const env = {
    ...process.env,
    NODE_ENV: 'production',
    PORT: String(port),
    CISTEK_APP_ROOT: rootDir,
    CISTEK_DATA_DIR: dataDir,
    CISTEK_DUAL_STACK: '1',
    ELECTRON_RUN_AS_NODE: '1',
  };

  appendLog(`Iniciando servidor embebido en puerto ${port} (dataDir=${dataDir})\n`);

  serverProc = spawn(process.execPath, [bundledServer], {
    cwd: rootDir,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });

  if (serverProc.stdout) {
    serverProc.stdout.on('data', (chunk) => {
      appendLog(`[OUT] ${chunk.toString('utf8')}`);
    });
  }

  if (serverProc.stderr) {
    serverProc.stderr.on('data', (chunk) => {
      const text = chunk.toString('utf8');
      recentStderr = (recentStderr + text).slice(-4000);
      appendLog(`[ERR] ${text}`);
    });
  }

  serverProc.on('error', (err) => {
    recentStderr = (recentStderr + `\n${err.message}`).slice(-4000);
    appendLog(`[SPAWN ERROR] ${err.stack || err.message}\n`);
    serverExitInfo = { code: -1, signal: null, error: err.message };
  });

  serverProc.on('exit', (code, signal) => {
    appendLog(`Servidor finalizado (code=${code}, signal=${signal})\n`);
    serverExitInfo = { code, signal };
    serverProc = null;
  });
}

function waitForServer(port, maxWaitMs = 20000) {
  const deadline = Date.now() + maxWaitMs;
  const checkUrl = `http://127.0.0.1:${port}/api/auth/status`;

  return new Promise((resolve, reject) => {
    const attempt = () => {
      if (serverExitInfo && !isQuitting) {
        reject(
          new Error(
            `El servidor interno se cerró inesperadamente (código ${serverExitInfo.code ?? 'desconocido'}).`
          )
        );
        return;
      }

      const req = http.get(checkUrl, (res) => {
        res.resume();
        if (res.statusCode && res.statusCode < 500) {
          resolve();
        } else if (Date.now() >= deadline) {
          reject(new Error(`El servidor respondió con estado ${res.statusCode}.`));
        } else {
          setTimeout(attempt, 300);
        }
      });

      req.setTimeout(1500, () => req.destroy());
      req.on('error', () => {
        if (Date.now() >= deadline) {
          reject(new Error('El servidor interno no respondió a tiempo.'));
        } else {
          setTimeout(attempt, 300);
        }
      });
    };
    attempt();
  });
}

async function resolveBrowserUrl(port) {
  try {
    const res = await httpGetJson(`http://localhost:${port}/api/auth/status`, 1200);
    if (res.status >= 200 && res.status < 500) {
      return `http://localhost:${port}`;
    }
  } catch {
    // Fallback to IPv4 loopback
  }
  return `http://127.0.0.1:${port}`;
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildErrorHtml(title, detail) {
  const logPath = getLogPath();
  const stderrBlock = recentStderr.trim()
    ? `<pre>${escapeHtml(recentStderr.trim())}</pre>`
    : '';
  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(title)}</title>
<style>
  body { margin: 0; font-family: system-ui, -apple-system, 'Segoe UI', sans-serif; background: #0f172a; color: #f8fafc; display: flex; align-items: center; justify-content: center; min-height: 100vh; padding: 24px; box-sizing: border-box; }
  .card { max-width: 560px; width: 100%; background: #1e293b; border: 1px solid #334155; border-radius: 16px; padding: 28px; box-shadow: 0 20px 50px rgba(0,0,0,.45); }
  h1 { margin: 0 0 10px; font-size: 20px; color: #f87171; }
  p { margin: 0 0 14px; font-size: 14px; line-height: 1.5; color: #cbd5e1; white-space: pre-wrap; }
  .meta { font-size: 12px; color: #94a3b8; word-break: break-all; margin-bottom: 16px; }
  pre { background: #020617; color: #fca5a5; padding: 12px; border-radius: 10px; font-size: 11px; max-height: 180px; overflow: auto; white-space: pre-wrap; word-break: break-word; }
  button { background: #2563eb; color: #fff; border: 0; border-radius: 10px; padding: 10px 18px; font-size: 14px; font-weight: 600; cursor: pointer; }
  button:hover { background: #1d4ed8; }
</style>
</head>
<body>
  <div class="card">
    <h1>${escapeHtml(title)}</h1>
    <p>${escapeHtml(detail)}</p>
    <div class="meta">Archivo de registro: ${escapeHtml(logPath)}</div>
    ${stderrBlock}
    <button onclick="window.cistekDesktop && window.cistekDesktop.retryBoot()">Reintentar</button>
  </div>
</body>
</html>`;
}

function getCleanChromeUserAgent() {
  const raw = app.userAgentFallback || '';
  return raw.replace(/\sElectron\/[^\s]+/g, '').replace(/\s+cistek[^\s]*/gi, '');
}

ipcMain.on('cistek-notify', (_event, opts) => {
  try {
    if (Notification.isSupported()) {
      const notif = new Notification({
        title: String(opts?.title || 'CISTek ERP'),
        body: String(opts?.body || ''),
        icon: getAppIconPath(),
        urgency: opts?.urgent ? 'critical' : 'normal',
        timeoutType: opts?.urgent ? 'never' : 'default',
        silent: true,
      });
      notif.on('click', () => {
        if (mainWindow) {
          if (mainWindow.isMinimized()) mainWindow.restore();
          mainWindow.show();
          mainWindow.focus();
        }
      });
      notif.show();
    }
    if (mainWindow && !mainWindow.isFocused()) {
      mainWindow.flashFrame(true);
    }
  } catch (err) {
    appendLog(`[NOTIFY ERROR] ${err.message}\n`);
  }
});

ipcMain.handle('cistek-open-external', async (_event, url) => {
  if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
    await shell.openExternal(url);
    return true;
  }
  return false;
});

ipcMain.handle('cistek-get-info', () => ({
  serverUrl: activeServerUrl,
  logPath: getLogPath(),
  dataDir: getDataDir(),
  version: app.getVersion(),
  isPackaged: app.isPackaged,
  isPortable: Boolean(process.env.PORTABLE_EXECUTABLE_FILE),
}));

ipcMain.on('cistek-retry-boot', () => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    void bootAndLoad(mainWindow);
  }
});

let updateInProgress = false;
const MAX_DESKTOP_UPDATE_BYTES = 600 * 1024 * 1024;
const PORTABLE_SWAP_PS1 =
  'param() ' +
  '$oldPid = [int]$env:CISTEK_OLD_PID; ' +
  '$src = $env:CISTEK_SRC; ' +
  '$dst = $env:CISTEK_DST; ' +
  'if (-not $src -or -not $dst) { exit 1 }; ' +
  'for ($i = 0; $i -lt 60; $i++) { ' +
  '  if (-not (Get-Process -Id $oldPid -ErrorAction SilentlyContinue)) { break }; ' +
  '  Start-Sleep -Milliseconds 500; ' +
  '}; ' +
  'for ($j = 0; $j -lt 20; $j++) { ' +
  '  try { Copy-Item -LiteralPath $src -Destination $dst -Force; break } ' +
  '  catch { Start-Sleep -Milliseconds 500 } ' +
  '}; ' +
  'if (Test-Path -LiteralPath $dst) { Start-Process -FilePath $dst }';

function sendUpdateProgress(payload) {
  try {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('cistek-update-progress', payload);
    }
  } catch {
    // Ignore renderer disposed
  }
}

function isSafeUpdateUrl(rawUrl, requireDownloadPath) {
  try {
    const parsed = new URL(String(rawUrl || ''));
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (host === '169.254.169.254' || host.startsWith('169.254.') || host === 'metadata.google.internal') {
      return false;
    }
    if (requireDownloadPath && !parsed.pathname.startsWith('/api/updates/download/')) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function downloadFileWithSha256(urlStr, destPath, redirectsLeft = 5) {
  return new Promise((resolve, reject) => {
    if (!isSafeUpdateUrl(urlStr, redirectsLeft === 5)) {
      reject(new Error('URL de actualización no permitida.'));
      return;
    }
    const parsed = new URL(urlStr);
    const client = parsed.protocol === 'https:' ? https : http;
    const req = client.get(
      parsed,
      {
        headers: {
          'User-Agent': `CISTek-ERP-Updater/${app.getVersion()}`,
          Accept: 'application/octet-stream',
        },
        timeout: 60_000,
      },
      (res) => {
        const status = res.statusCode || 0;
        if (status >= 300 && status < 400 && res.headers.location && redirectsLeft > 0) {
          res.resume();
          const nextUrl = new URL(res.headers.location, parsed).toString();
          downloadFileWithSha256(nextUrl, destPath, redirectsLeft - 1).then(resolve, reject);
          return;
        }
        if (status !== 200) {
          res.resume();
          reject(new Error(`El servidor respondió con estado HTTP ${status} al descargar.`));
          return;
        }

        const totalBytes = Number(res.headers['content-length'] || 0) || 0;
        if (totalBytes > MAX_DESKTOP_UPDATE_BYTES) {
          res.resume();
          reject(new Error('El instalador excede el tamaño máximo permitido.'));
          return;
        }

        const hash = crypto.createHash('sha256');
        const out = fs.createWriteStream(destPath);
        let receivedBytes = 0;
        let firstTwoBytes = Buffer.alloc(0);
        let lastEmit = 0;

        const fail = (err) => {
          res.destroy();
          out.destroy();
          try {
            if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
          } catch {
            // Ignore cleanup failure
          }
          reject(err);
        };

        res.on('data', (chunk) => {
          if (firstTwoBytes.length < 2 && chunk.length > 0) {
            firstTwoBytes = Buffer.concat([firstTwoBytes, chunk]).subarray(0, 2);
          }
          receivedBytes += chunk.length;
          if (receivedBytes > MAX_DESKTOP_UPDATE_BYTES) {
            fail(new Error('La descarga superó el límite máximo permitido.'));
            return;
          }
          hash.update(chunk);
          if (!out.write(chunk)) {
            res.pause();
            out.once('drain', () => res.resume());
          }
          const now = Date.now();
          if (now - lastEmit >= 180 || (totalBytes > 0 && receivedBytes === totalBytes)) {
            lastEmit = now;
            const percent = totalBytes > 0 ? Math.min(100, Math.round((receivedBytes / totalBytes) * 100)) : 0;
            sendUpdateProgress({
              stage: 'downloading',
              percent,
              receivedBytes,
              totalBytes,
              message: `Descargando actualización... ${percent}%`,
            });
          }
        });

        res.on('end', () => {
          out.end(() => {
            resolve({
              sha256: hash.digest('hex'),
              receivedBytes,
              isMz: Boolean(firstTwoBytes && firstTwoBytes.length >= 2 && firstTwoBytes[0] === 0x4d && firstTwoBytes[1] === 0x5a),
            });
          });
        });

        res.on('error', fail);
        out.on('error', fail);
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error('Tiempo de espera agotado descargando la actualización.'));
    });
    req.on('error', reject);
  });
}

ipcMain.handle('cistek-install-update', async (_event, opts) => {
  if (updateInProgress) {
    return { ok: false, error: 'Ya hay una actualización en progreso.' };
  }
  const url = String(opts?.url || '');
  const expectedSha256 = String(opts?.sha256 || '').trim().toLowerCase();
  const variant = opts?.variant === 'portable' ? 'portable' : 'setup';
  const silent = opts?.silent !== false;
  const rawName = String(opts?.fileName || 'CISTek-ERP-Update.exe');
  const safeBase = path.basename(rawName).replace(/[^a-zA-Z0-9_.-]/g, '_').slice(0, 80);
  const safeName = safeBase.toLowerCase().endsWith('.exe') ? safeBase : `${safeBase}.exe`;

  if (!isSafeUpdateUrl(url, true)) {
    return { ok: false, error: 'La dirección de descarga no es válida.' };
  }
  if (!/^[a-f0-9]{64}$/.test(expectedSha256)) {
    return { ok: false, error: 'Falta la huella criptográfica SHA-256 de la actualización.' };
  }

  const updatesDir = path.resolve(app.getPath('userData'), 'cistek-updates');
  fs.mkdirSync(updatesDir, { recursive: true });
  const destPath = path.resolve(updatesDir, `upd_${Date.now()}_${safeName}`);
  if (!destPath.startsWith(updatesDir + path.sep)) {
    return { ok: false, error: 'Ruta de destino inválida.' };
  }

  updateInProgress = true;
  try {
    sendUpdateProgress({
      stage: 'downloading',
      percent: 0,
      receivedBytes: 0,
      totalBytes: 0,
      message: 'Iniciando descarga segura...',
    });

    const dl = await downloadFileWithSha256(url, destPath);

    sendUpdateProgress({
      stage: 'verifying',
      percent: 100,
      receivedBytes: dl.receivedBytes,
      totalBytes: dl.receivedBytes,
      message: 'Verificando integridad SHA-256 y firma PE...',
    });

    const a = Buffer.from(dl.sha256, 'hex');
    const b = Buffer.from(expectedSha256, 'hex');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b) || !dl.isMz) {
      try {
        if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
      } catch {
        // Ignore cleanup failure
      }
      sendUpdateProgress({ stage: 'error', percent: 0, message: 'Verificación de integridad fallida.' });
      return {
        ok: false,
        error: 'El archivo descargado no coincide con la verificación SHA-256 o no es un .exe válido. Fue descartado.',
      };
    }

    if (process.platform !== 'win32' || !app.isPackaged) {
      sendUpdateProgress({
        stage: 'done',
        percent: 100,
        message: 'Descargado y verificado (modo desarrollo).',
      });
      return {
        ok: true,
        devMode: true,
        filePath: destPath,
        message: 'Instalador descargado y verificado. En Windows empaquetado se aplica automáticamente.',
      };
    }

    sendUpdateProgress({
      stage: 'installing',
      percent: 100,
      message: 'Aplicando actualización y reiniciando CISTek ERP...',
    });

    isQuitting = true;
    stopEmbeddedServer();

    const portableTarget = process.env.PORTABLE_EXECUTABLE_FILE
      ? path.resolve(process.env.PORTABLE_EXECUTABLE_FILE)
      : '';

    if (
      portableTarget &&
      variant === 'portable' &&
      portableTarget.toLowerCase().endsWith('.exe') &&
      fs.existsSync(portableTarget)
    ) {
      const child = spawn(
        'powershell.exe',
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-Command', PORTABLE_SWAP_PS1],
        {
          detached: true,
          stdio: 'ignore',
          windowsHide: true,
          shell: false,
          env: {
            ...process.env,
            CISTEK_OLD_PID: String(process.pid),
            CISTEK_SRC: destPath,
            CISTEK_DST: portableTarget,
          },
        }
      );
      child.unref();
    } else {
      const args = silent ? ['/S', '--force-run'] : [];
      const child = spawn(destPath, args, {
        detached: true,
        stdio: 'ignore',
        windowsHide: silent,
        shell: false,
      });
      child.unref();
    }

    setTimeout(() => {
      app.exit(0);
    }, 600);

    return { ok: true, installing: true };
  } catch (err) {
    try {
      if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
    } catch {
      // Ignore cleanup failure
    }
    const msg = err && err.message ? err.message : 'Error al instalar la actualización.';
    appendLog(`[UPDATE ERROR] ${msg}\n`);
    sendUpdateProgress({ stage: 'error', percent: 0, message: msg });
    return { ok: false, error: msg };
  } finally {
    updateInProgress = false;
  }
});

ipcMain.handle('cistek-relaunch', () => {
  isQuitting = true;
  stopEmbeddedServer();
  app.relaunch();
  app.exit(0);
  return true;
});

function getLocalIpv4Broadcasts() {
  const selfIps = new Set(['127.0.0.1']);
  const broadcasts = new Set(['255.255.255.255']);
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const ni of nets[name] || []) {
      if (ni.family !== 'IPv4' || ni.internal || ni.address.startsWith('169.254.')) continue;
      selfIps.add(ni.address);
      if (ni.netmask) {
        const ipParts = ni.address.split('.').map(Number);
        const maskParts = ni.netmask.split('.').map(Number);
        if (ipParts.length === 4 && maskParts.length === 4) {
          const bcast = ipParts.map((p, i) => (p | (~maskParts[i] & 255))).join('.');
          broadcasts.add(bcast);
        }
      }
    }
  }
  return { selfIps, broadcasts: Array.from(broadcasts) };
}

ipcMain.handle('cistek-discover-servers', (_event, timeoutMs = 1800) => {
  const clampedMs = Math.max(600, Math.min(4000, Number(timeoutMs) || 1800));
  return new Promise((resolve) => {
    const found = new Map();
    const { selfIps, broadcasts } = getLocalIpv4Broadcasts();
    let sock;
    try {
      sock = dgram.createSocket('udp4');
    } catch {
      resolve([]);
      return;
    }

    const finish = () => {
      try {
        sock.close();
      } catch {
        // Ignore
      }
      resolve(Array.from(found.values()));
    };

    const timer = setTimeout(finish, clampedMs);
    let pingTimer = null;

    sock.on('error', () => {
      clearTimeout(timer);
      if (pingTimer) clearTimeout(pingTimer);
      finish();
    });

    sock.on('message', (msg, rinfo) => {
      try {
        const data = JSON.parse(msg.toString('utf8'));
        if (!data || data.app !== 'cistek-erp') return;
        const port = Number(data.port) || 3000;
        const ip = rinfo.address;
        const url = `http://${ip}:${port}`;
        if (!found.has(url)) {
          found.set(url, {
            url,
            host: String(data.host || ip).slice(0, 64),
            version: String(data.version || '3.0.0').slice(0, 24),
            isSelf: selfIps.has(ip),
          });
        }
      } catch {
        // Ignore malformed UDP replies
      }
    });

    const sendPing = () => {
      const payload = Buffer.from('CISTEK_ERP_DISCOVER', 'utf8');
      for (const addr of broadcasts) {
        try {
          sock.send(payload, 0, payload.length, 41234, addr);
        } catch {
          // Ignore send failure
        }
      }
    };

    sock.bind(0, '0.0.0.0', () => {
      try {
        sock.setBroadcast(true);
        sendPing();
        pingTimer = setTimeout(sendPing, 600);
      } catch {
        clearTimeout(timer);
        if (pingTimer) clearTimeout(pingTimer);
        finish();
      }
    });
  });
});

async function bootAndLoad(win) {
  const remoteTarget = process.env.CISTEK_SERVER_URL && process.env.CISTEK_SERVER_URL.trim();
  if (remoteTarget) {
    activeServerUrl = remoteTarget;
    try {
      await win.loadURL(remoteTarget);
    } catch (err) {
      await win.loadURL(
        `data:text/html;charset=utf-8,${encodeURIComponent(
          buildErrorHtml('No se pudo conectar al servidor remoto', `${remoteTarget}\n${err.message}`)
        )}`
      );
    }
    return;
  }

  try {
    stopEmbeddedServer();
    const { port, reuseExisting } = await resolveTargetPort();
    if (!reuseExisting) {
      startEmbeddedServer(port);
      await waitForServer(port, 20000);
    }
    const targetUrl = await resolveBrowserUrl(port);
    activeServerUrl = targetUrl;
    await win.loadURL(targetUrl);
  } catch (err) {
    appendLog(`[BOOT ERROR] ${err.stack || err.message}\n`);
    await win.loadURL(
      `data:text/html;charset=utf-8,${encodeURIComponent(
        buildErrorHtml('Error al iniciar CISTek ERP', err.message || 'No se pudo iniciar el servidor local.')
      )}`
    );
  }
}

function isAllowedPopupUrl(urlStr) {
  if (!urlStr || urlStr === 'about:blank') return true;
  try {
    const u = new URL(urlStr);
    const host = u.hostname.toLowerCase();
    return (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === 'accounts.google.com' ||
      host.endsWith('.google.com') ||
      host.endsWith('.firebaseapp.com') ||
      host.endsWith('.web.app') ||
      host.endsWith('.googleapis.com')
    );
  } catch {
    return false;
  }
}

async function createWindow() {
  const allowedPermissions = new Set([
    'notifications',
    'media',
    'audioCapture',
    'videoCapture',
    'fullscreen',
    'clipboard-read',
    'clipboard-sanitized-write',
    'openExternal',
  ]);

  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(allowedPermissions.has(permission));
  });

  if (typeof session.defaultSession.setPermissionCheckHandler === 'function') {
    session.defaultSession.setPermissionCheckHandler((_webContents, permission) => {
      return allowedPermissions.has(permission);
    });
  }

  const cleanUa = getCleanChromeUserAgent();
  session.defaultSession.webRequest.onBeforeSendHeaders(
    { urls: ['https://accounts.google.com/*', 'https://*.firebaseapp.com/*', 'https://*.googleapis.com/*'] },
    (details, callback) => {
      details.requestHeaders['User-Agent'] = cleanUa;
      callback({ requestHeaders: details.requestHeaders });
    }
  );

  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 900,
    minHeight: 620,
    backgroundColor: '#0f172a',
    title: "CISTek's ERP Corporativo",
    icon: getAppIconPath(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.setMenuBarVisibility(false);

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedPopupUrl(url)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          autoHideMenuBar: true,
          backgroundColor: '#0f172a',
          icon: getAppIconPath(),
          webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
          },
        },
      };
    }
    if (/^https?:\/\//i.test(url)) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.webContents.on('did-create-window', (childWin) => {
    childWin.webContents.setUserAgent(cleanUa);
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  await mainWindow.loadURL(
    `data:text/html;charset=utf-8,${encodeURIComponent(
      '<!doctype html><html lang="es"><head><meta charset="utf-8"><style>body{margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#0f172a;color:#e2e8f0;font-family:system-ui,-apple-system,sans-serif;font-size:14px;}</style></head><body>Iniciando CISTek ERP...</body></html>'
    )}`
  );

  await bootAndLoad(mainWindow);
}

app.whenReady().then(() => {
  if (!gotTheLock) return;
  void createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      void createWindow();
    }
  });
});

app.on('before-quit', () => {
  isQuitting = true;
  stopEmbeddedServer();
});

app.on('window-all-closed', () => {
  isQuitting = true;
  stopEmbeddedServer();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

process.on('exit', () => {
  stopEmbeddedServer();
});
