# CISTek's ERP Corporativo (PC EXE + Android APK + Web en Tiempo Real)

Sistema ERP multi-empresa completo con sincronización simultánea en tiempo real vía WebSockets entre **PC Windows (.exe)**, **Android (.apk / PWA)** y **navegador Web**.

## Novedades Principales

- **Logo Cuadrado Corporativo**: Identidad `CISTek's` optimizada en formato 1:1 para Web, instalador `.exe` y lanzador `.apk`.
- **Sincronización en Tiempo Real PC EXE + Android**: Todos los usuarios conectados al mismo servidor central o red local (`Conexión Servidor en Tiempo Real` en Login o Preferencias) reciben ventas, comandas, alertas, calendario y chat al instante.
- **Operatividad según Renta Contratada y Pagos Distintos**:
  - **Solo Tienda (POS)**: Permite asignar usuarios exclusivamente a ventas, inventario, compras y caja de tienda.
  - **Solo Restaurante**: Permite asignar usuarios exclusivamente a meseros, cocina KDS y cobro de mesas.
  - **Ambas Actividades (Pagos Distintos)**: Lleva cobro y vigencia independientes para Tienda y Restaurante dentro de la misma empresa, permitiendo asignar empleados separados a cada área.
- **Alertas, Calendario y Mensajes con Sonido Default + Catálogo de 20 Sonidos + Audio Propio**:
  - Sonido por default en **Generador de Alertas** (`alerta_corporativa`), **Calendario** (`calendario_campana`) y **Mensajes** (`chat_burbuja`).
  - **Visibilidad configurable** (por default **10 segundos** en Windows y Android, o fija hasta cerrar).
  - En **Preferencias** y **Configuración** los usuarios pueden elegir entre un **catálogo de 20 sonidos** distintos o **subir su propio sonido desde su ordenador** (`.mp3`, `.wav`, `.ogg`, `.m4a`).
- **Notificaciones en Pantalla Bloqueada (Android)**:
  - Muestra alertas con sonido/vibración, recordatorios de calendario y mensajes generales o privados indicando el **nombre del usuario emisor** incluso con el teléfono bloqueado.

## Generar `.exe` (PC Windows) y `.apk` (Android) en GitHub

Al subir este repositorio a GitHub, la carpeta `.github/workflows/` compila automáticamente:

1. **Windows `.exe` (`Build Windows EXE (Desktop)`)**:
   - En GitHub ve a **Actions** → **Build Windows EXE (Desktop)** → **Run workflow**.
   - Descarga el artefacto **CISTek-ERP-Windows-EXE**:
     - `CISTek-ERP-Setup-3.0.0-x64.exe` (instalador NSIS).
     - `CISTek-ERP-Portable-3.0.0-x64.exe` (versión portátil).
   - Tus datos y archivos se guardan de forma persistente en `%APPDATA%\CISTek ERP\cistek-data` (no se pierden al actualizar o reiniciar, incluso en la versión portátil). El registro de diagnóstico se guarda en `%APPDATA%\CISTek ERP\cistek-server.log`.
   - Para activar las cuentas creadoras (`ckriecss@gmail.com` y `ckriecs@gmail.com`) en un equipo nuevo, usa el formulario **Activación Inicial de Creador** la primera vez que abras la app, o define `MASTER_ADMIN_PASSWORD` en `%APPDATA%\CISTek ERP\cistek-data\.env` (o en los **Secrets** de tu servidor).
   - Para que los teléfonos Android se conecten a tu PC por Wi-Fi/LAN, permite el tráfico entrante TCP en el puerto **3000** en el Firewall de Windows.
2. **Android `.apk` (`Build Android APK`)**:
   - En GitHub ve a **Actions** → **Build Android APK** → **Run workflow**.
   - Puedes indicar `server_url` al ejecutar el workflow o configurar la IP/URL del servidor directamente dentro de la app al abrirla (compatible con Android 7.0+ / API 24–36).
   - Descarga **CISTek-ERP-Android-APK** (`CISTek-ERP-Android.apk`).
   - Al abrir la app por primera vez en Android (si no fijaste `server_url`), se abrirá automáticamente el panel **Conexión Servidor en Tiempo Real** para ingresar la IP de tu PC (ej. `http://192.168.1.50:3000`) o tu URL HTTPS.

## Configuración Local

```bash
npm install
npm run dev
```

Para compilar frontend y backend embebido de escritorio:

```bash
npm run build:desktop
```
