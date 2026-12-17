import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import type { UserPreferences } from '../types/erp';
import {
  DEFAULT_ALERT_SOUND_ID,
  DEFAULT_CALENDAR_SOUND_ID,
  DEFAULT_CHAT_SOUND_ID,
  getOrCreateAudioContext,
  playCatalogSound,
} from './soundCatalog';

export type AlertPriority = 'Alta' | 'Media' | 'Baja' | 'chat' | 'calendario';

interface ExtendedNotificationOptions extends NotificationOptions {
  vibrate?: number[];
  renotify?: boolean;
}

interface WakeLockSentinelLike {
  released: boolean;
  release: () => Promise<void>;
  addEventListener?: (type: string, listener: () => void) => void;
}

let wakeLockSentinel: WakeLockSentinelLike | null = null;
let desiredWakeLock = false;
let channelsInitialized = false;
let nativeNotifSeq = 100;
let cachedAndroidPermission: NotificationPermission = 'default';

export interface DesktopSettings {
  minimizeToTray: boolean;
  autoStart: boolean;
  backupOnQuit: boolean;
}

declare global {
  interface Window {
    cistekDesktop?: {
      isDesktop?: boolean;
      platform?: string;
      notifyNative?: (opts: { title: string; body: string; urgent?: boolean }) => void;
      openExternal?: (url: string) => Promise<boolean> | void;
      getInfo?: () => Promise<{ serverUrl?: string; logPath?: string; dataDir?: string; version?: string }>;
      retryBoot?: () => void;
      getDesktopSettings?: () => Promise<DesktopSettings>;
      setDesktopSettings?: (partial: Partial<DesktopSettings>) => Promise<DesktopSettings>;
      quitApp?: (opts?: { skipBackup?: boolean }) => Promise<{ ok: boolean }>;
      onBeforeQuitBackup?: (callback: () => void) => () => void;
      notifyBeforeQuitDone?: () => void;
    };
  }
}

export function isNativeAndroid(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

export function isElectronDesktop(): boolean {
  return typeof window !== 'undefined' && Boolean(window.cistekDesktop?.isDesktop);
}

export function getVibrationPattern(priority: AlertPriority): number[] {
  if (priority === 'Alta') return [350, 110, 350, 110, 520];
  if (priority === 'calendario') return [260, 90, 260, 90, 320];
  if (priority === 'Media') return [220, 100, 220];
  return [140, 70, 140];
}

export function vibrateDevice(priority: AlertPriority = 'Media'): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(getVibrationPattern(priority));
    }
  } catch {
    // Ignore unsupported vibration hardware
  }
}

export function resolveSoundIdForEvent(
  kind: 'alert' | 'calendar' | 'chat',
  explicitSound?: string,
  prefs?: UserPreferences
): string {
  if (explicitSound && explicitSound.trim()) {
    return explicitSound.trim();
  }
  if (kind === 'calendar') {
    return prefs?.calendar_sound || DEFAULT_CALENDAR_SOUND_ID;
  }
  if (kind === 'chat') {
    return prefs?.chat_sound || DEFAULT_CHAT_SOUND_ID;
  }
  return prefs?.alert_sound || DEFAULT_ALERT_SOUND_ID;
}

export function playAlertTone(
  priority: AlertPriority = 'Media',
  explicitSound?: string,
  prefs?: UserPreferences
): void {
  const kind =
    priority === 'calendario' ? 'calendar' : priority === 'chat' ? 'chat' : 'alert';
  const soundId = resolveSoundIdForEvent(kind, explicitSound, prefs);
  playCatalogSound(soundId, prefs?.custom_sounds);
}

export async function ensureAndroidNotificationChannels(): Promise<void> {
  if (!isNativeAndroid() || channelsInitialized) return;
  try {
    await LocalNotifications.createChannel({
      id: 'cistek_alertas',
      name: 'Alertas Operativas CISTek',
      description: 'Alertas urgentes y asignaciones visibles en pantalla bloqueada',
      importance: 5,
      visibility: 1,
      vibration: true,
      lights: true,
      lightColor: '#2563eb',
    });
    await LocalNotifications.createChannel({
      id: 'cistek_calendario',
      name: 'Recordatorios de Calendario',
      description: 'Alarmas de tareas y eventos programados en calendario',
      importance: 5,
      visibility: 1,
      vibration: true,
      lights: true,
      lightColor: '#f59e0b',
    });
    await LocalNotifications.createChannel({
      id: 'cistek_chat',
      name: 'Mensajes y Chat CISTek',
      description: 'Mensajes generales y privados con nombre de usuario',
      importance: 4,
      visibility: 1,
      vibration: true,
      lights: true,
      lightColor: '#0ea5e9',
    });
    channelsInitialized = true;
  } catch {
    // Ignore channel setup issues on unsupported runtimes
  }
}

export function getNotificationPermissionState(): NotificationPermission | 'unsupported' {
  if (isNativeAndroid()) return cachedAndroidPermission;
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  return Notification.permission;
}

export async function syncNotificationPermissionState(): Promise<NotificationPermission | 'unsupported'> {
  if (isNativeAndroid()) {
    try {
      const check = await LocalNotifications.checkPermissions();
      const mapped: NotificationPermission =
        check.display === 'granted'
          ? 'granted'
          : check.display === 'denied'
          ? 'denied'
          : 'default';
      cachedAndroidPermission = mapped;
      return mapped;
    } catch {
      return cachedAndroidPermission;
    }
  }
  return getNotificationPermissionState();
}

export async function setScreenWakeLock(enabled: boolean): Promise<boolean> {
  desiredWakeLock = enabled;
  if (!enabled) {
    if (wakeLockSentinel) {
      await wakeLockSentinel.release().catch(() => {});
      wakeLockSentinel = null;
    }
    return false;
  }

  try {
    const nav = navigator as unknown as {
      wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinelLike> };
    };
    if (!nav.wakeLock) return false;
    wakeLockSentinel = await nav.wakeLock.request('screen');
    wakeLockSentinel.addEventListener?.('release', () => {
      wakeLockSentinel = null;
    });
    return true;
  } catch {
    return false;
  }
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && desiredWakeLock && !wakeLockSentinel) {
      void setScreenWakeLock(true);
    }
  });
}

export async function requestMobileNotificationAuthorization(
  keepScreenAwake = false,
  prefs?: UserPreferences
): Promise<{
  permission: NotificationPermission | 'unsupported';
  wakeLockActive: boolean;
}> {
  getOrCreateAudioContext();
  vibrateDevice('Baja');

  if (isNativeAndroid()) {
    let displayPerm: NotificationPermission = 'default';
    try {
      const check = await LocalNotifications.checkPermissions();
      const raw =
        check.display === 'granted'
          ? 'granted'
          : (await LocalNotifications.requestPermissions()).display;
      displayPerm = raw === 'granted' ? 'granted' : raw === 'denied' ? 'denied' : 'default';
      cachedAndroidPermission = displayPerm;
      if (displayPerm === 'granted') {
        await ensureAndroidNotificationChannels();
      }
    } catch {
      displayPerm = cachedAndroidPermission;
    }
    const wakeLockActive = keepScreenAwake ? await setScreenWakeLock(true) : false;
    if (displayPerm === 'granted') {
      await dispatchSystemNotification({
        title: 'Alertas Móviles Activadas',
        body: 'Verás mensajes, calendario y alertas en la pantalla de bloqueo.',
        priority: 'Baja',
        tag: 'cistek-auth-ok',
        prefs,
      });
    }
    return { permission: displayPerm, wakeLockActive };
  }

  let permission: NotificationPermission | 'unsupported' = getNotificationPermissionState();
  if (permission !== 'unsupported' && permission !== 'granted') {
    permission = await Notification.requestPermission();
  }

  const wakeLockActive = keepScreenAwake ? await setScreenWakeLock(true) : false;

  if (permission === 'granted') {
    await dispatchSystemNotification({
      title: 'Alertas Activadas',
      body: 'Recibirás avisos con sonido y visibilidad extendida.',
      priority: 'Baja',
      tag: 'cistek-auth-ok',
      silentSound: false,
      prefs,
    });
  }

  return { permission, wakeLockActive };
}

export async function dispatchSystemNotification(opts: {
  title: string;
  body: string;
  priority?: AlertPriority;
  tag?: string;
  silentSound?: boolean;
  soundId?: string;
  prefs?: UserPreferences;
  channel?: 'alertas' | 'calendario' | 'chat';
}): Promise<void> {
  const priority = opts.priority || 'Media';
  vibrateDevice(priority);
  if (!opts.silentSound) {
    playAlertTone(priority, opts.soundId, opts.prefs);
  }

  // 1. Native Android Capacitor LocalNotifications (visible on Lock Screen)
  if (isNativeAndroid()) {
    try {
      await ensureAndroidNotificationChannels();
      const channelId =
        opts.channel === 'calendario' || priority === 'calendario'
          ? 'cistek_calendario'
          : opts.channel === 'chat' || priority === 'chat'
          ? 'cistek_chat'
          : 'cistek_alertas';
      nativeNotifSeq = (nativeNotifSeq + 1) % 900000;
      await LocalNotifications.schedule({
        notifications: [
          {
            id: nativeNotifSeq + 100,
            title: opts.title,
            body: opts.body,
            channelId,
            smallIcon: 'ic_stat_icon_config_sample',
            autoCancel: priority !== 'Alta',
            ongoing: priority === 'Alta',
            foreground: true,
            isExactNotification: false,
            extra: { tag: opts.tag || 'cistek' },
          },
        ],
      });
      return;
    } catch {
      // Fallback to web notifications
    }
  }

  // 2. Native Windows Desktop Electron notification bridge
  if (isElectronDesktop() && window.cistekDesktop?.notifyNative) {
    try {
      window.cistekDesktop.notifyNative({
        title: opts.title,
        body: opts.body,
        urgent: priority === 'Alta' || priority === 'calendario',
      });
      return;
    } catch {
      // Continue to Web Notification API
    }
  }

  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;

  const notifOptions: ExtendedNotificationOptions = {
    body: opts.body,
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag: opts.tag || `cistek-${Date.now()}`,
    renotify: true,
    requireInteraction: priority === 'Alta' || priority === 'calendario',
    vibrate: getVibrationPattern(priority),
  };

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(opts.title, notifOptions);
        return;
      }
    }
  } catch {
    // Fallback to window.Notification
  }

  try {
    new Notification(opts.title, notifOptions);
  } catch {
    // Ignore restricted Notification constructor on some Android browsers (handled by SW above)
  }
}
