import type { CustomSoundEntry } from '../types/erp';

export interface SoundCatalogItem {
  id: string;
  nombre: string;
  categoria: 'Alertas' | 'Calendario' | 'Mensajes' | 'Operativo';
  descripcion: string;
}

export const DEFAULT_ALERT_SOUND_ID = 'alerta_corporativa';
export const DEFAULT_CALENDAR_SOUND_ID = 'calendario_campana';
export const DEFAULT_CHAT_SOUND_ID = 'chat_burbuja';
export const DEFAULT_NOTIF_DURATION_SEC = 10;

export const SOUND_CATALOG: SoundCatalogItem[] = [
  {
    id: 'alerta_corporativa',
    nombre: '01. Campana Corporativa (Default Alertas)',
    categoria: 'Alertas',
    descripcion: 'Doble tono ejecutivo firme y claro',
  },
  {
    id: 'calendario_campana',
    nombre: '02. Campana Agenda (Default Calendario)',
    categoria: 'Calendario',
    descripcion: 'Tres notas armónicas ascendentes de recordatorio',
  },
  {
    id: 'chat_burbuja',
    nombre: '03. Burbuja Mensajería (Default Chat)',
    categoria: 'Mensajes',
    descripcion: 'Toque corto amigable de mensaje entrante',
  },
  {
    id: 'sirena_urgente',
    nombre: '04. Sirena Urgente Doble',
    categoria: 'Alertas',
    descripcion: 'Aviso de alta prioridad imposible de ignorar',
  },
  {
    id: 'cristal_suave',
    nombre: '05. Cristal Suave',
    categoria: 'Calendario',
    descripcion: 'Timbre cristalino limpio con resonancia suave',
  },
  {
    id: 'marimba_brisa',
    nombre: '06. Marimba Brisa',
    categoria: 'Mensajes',
    descripcion: 'Percusión cálida de tres golpes rápidos',
  },
  {
    id: 'pulso_radar',
    nombre: '07. Pulso Radar',
    categoria: 'Alertas',
    descripcion: 'Ping de radar profesional con eco breve',
  },
  {
    id: 'timbre_recepcion',
    nombre: '08. Timbre de Recepción',
    categoria: 'Operativo',
    descripcion: 'Clásico ding metálico de mostrador',
  },
  {
    id: 'campana_cocina',
    nombre: '09. Campana de Cocina',
    categoria: 'Operativo',
    descripcion: 'Doble timbre brillante para comandas listas',
  },
  {
    id: 'acorde_exito',
    nombre: '10. Acorde Positivo',
    categoria: 'Operativo',
    descripcion: 'Acorde mayor luminoso de confirmación',
  },
  {
    id: 'eco_digital',
    nombre: '11. Eco Digital',
    categoria: 'Mensajes',
    descripcion: 'Pulso electrónico moderno con repetición',
  },
  {
    id: 'xilofono_alegre',
    nombre: '12. Xilófono Alegre',
    categoria: 'Calendario',
    descripcion: 'Secuencia rápida de 4 notas brillantes',
  },
  {
    id: 'pulso_grave',
    nombre: '13. Pulso Grave Ejecutivo',
    categoria: 'Alertas',
    descripcion: 'Tono profundo y sobrio para oficinas',
  },
  {
    id: 'gong_zen',
    nombre: '14. Gong Zen',
    categoria: 'Calendario',
    descripcion: 'Resonancia armónica prolongada y relajada',
  },
  {
    id: 'beep_tactico',
    nombre: '15. Beep Táctico Triple',
    categoria: 'Alertas',
    descripcion: 'Tres pitidos precisos de alta atención',
  },
  {
    id: 'arpegio_ascendente',
    nombre: '16. Arpegio Ascendente',
    categoria: 'Calendario',
    descripcion: 'Escala ascendente ideal para eventos próximos',
  },
  {
    id: 'chime_espacial',
    nombre: '17. Chime Espacial',
    categoria: 'Mensajes',
    descripcion: 'Modulación suave de estudio',
  },
  {
    id: 'caja_registradora',
    nombre: '18. Caja Registradora POS',
    categoria: 'Operativo',
    descripcion: 'Doble chasquido agudo tipo caja',
  },
  {
    id: 'nota_clara',
    nombre: '19. Nota Clara Dual',
    categoria: 'Mensajes',
    descripcion: 'Dos tonos puros equilibrados',
  },
  {
    id: 'fanfarria_corta',
    nombre: '20. Fanfarria Corta',
    categoria: 'Operativo',
    descripcion: 'Toque triunfal breve de 4 notas',
  },
];

let sharedAudioCtx: AudioContext | null = null;
let audioUnlocked = false;

export function getOrCreateAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new Ctx();
  }
  if (sharedAudioCtx.state === 'suspended') {
    sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

export function installAudioUnlockListener(): void {
  if (typeof window === 'undefined' || audioUnlocked) return;
  const unlock = () => {
    audioUnlocked = true;
    getOrCreateAudioContext();
    window.removeEventListener('pointerdown', unlock);
    window.removeEventListener('keydown', unlock);
  };
  window.addEventListener('pointerdown', unlock, { passive: true });
  window.addEventListener('keydown', unlock, { passive: true });
}

function scheduleTone(
  ctx: AudioContext,
  freq: number,
  offsetSec: number,
  durationSec: number,
  type: OscillatorType = 'sine',
  peakGain = 0.22,
  slideToFreq?: number
): void {
  const now = ctx.currentTime + offsetSec;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);
  if (slideToFreq) {
    osc.frequency.exponentialRampToValueAtTime(slideToFreq, now + durationSec);
  }
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(peakGain, now + Math.min(0.02, durationSec * 0.25));
  gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + durationSec + 0.03);
}

export function playCatalogSound(
  soundId: string = DEFAULT_ALERT_SOUND_ID,
  customSounds?: Record<string, CustomSoundEntry>
): void {
  try {
    if (soundId.startsWith('custom:')) {
      const slot = soundId.slice(7);
      const custom = customSounds?.[slot];
      if (custom?.dataUrl) {
        const audio = new Audio(custom.dataUrl);
        audio.volume = 0.9;
        void audio.play().catch(() => {
          playCatalogSound(DEFAULT_ALERT_SOUND_ID);
        });
        return;
      }
    }

    if (soundId.startsWith('data:audio/')) {
      const audio = new Audio(soundId);
      audio.volume = 0.9;
      void audio.play().catch(() => {
        playCatalogSound(DEFAULT_ALERT_SOUND_ID);
      });
      return;
    }

    const ctx = getOrCreateAudioContext();
    if (!ctx) return;

    switch (soundId) {
      case 'alerta_corporativa':
        scheduleTone(ctx, 783.99, 0, 0.16, 'triangle', 0.26);
        scheduleTone(ctx, 1046.5, 0.17, 0.26, 'triangle', 0.28);
        scheduleTone(ctx, 783.99, 0.46, 0.14, 'sine', 0.22);
        scheduleTone(ctx, 1046.5, 0.62, 0.3, 'sine', 0.25);
        break;
      case 'calendario_campana':
        scheduleTone(ctx, 523.25, 0, 0.14, 'sine', 0.22);
        scheduleTone(ctx, 659.25, 0.14, 0.14, 'sine', 0.24);
        scheduleTone(ctx, 783.99, 0.28, 0.34, 'triangle', 0.26);
        break;
      case 'chat_burbuja':
        scheduleTone(ctx, 659.25, 0, 0.09, 'sine', 0.18, 880);
        scheduleTone(ctx, 987.77, 0.1, 0.14, 'sine', 0.18);
        break;
      case 'sirena_urgente':
        scheduleTone(ctx, 880, 0, 0.18, 'sawtooth', 0.18, 1318.5);
        scheduleTone(ctx, 1318.5, 0.2, 0.18, 'sawtooth', 0.18, 880);
        scheduleTone(ctx, 880, 0.42, 0.18, 'sawtooth', 0.18, 1318.5);
        scheduleTone(ctx, 1318.5, 0.62, 0.26, 'sawtooth', 0.18, 880);
        break;
      case 'cristal_suave':
        scheduleTone(ctx, 1318.5, 0, 0.45, 'sine', 0.2);
        scheduleTone(ctx, 1975.5, 0.05, 0.42, 'sine', 0.12);
        break;
      case 'marimba_brisa':
        scheduleTone(ctx, 440, 0, 0.11, 'triangle', 0.25);
        scheduleTone(ctx, 554.37, 0.11, 0.11, 'triangle', 0.25);
        scheduleTone(ctx, 659.25, 0.22, 0.22, 'triangle', 0.25);
        break;
      case 'pulso_radar':
        scheduleTone(ctx, 1200, 0, 0.22, 'sine', 0.24);
        scheduleTone(ctx, 1200, 0.3, 0.22, 'sine', 0.14);
        scheduleTone(ctx, 1200, 0.6, 0.22, 'sine', 0.08);
        break;
      case 'timbre_recepcion':
        scheduleTone(ctx, 1567.98, 0, 0.6, 'sine', 0.28);
        scheduleTone(ctx, 3135.96, 0, 0.32, 'sine', 0.1);
        break;
      case 'campana_cocina':
        scheduleTone(ctx, 1396.91, 0, 0.25, 'triangle', 0.28);
        scheduleTone(ctx, 1760, 0.18, 0.42, 'triangle', 0.28);
        break;
      case 'acorde_exito':
        scheduleTone(ctx, 523.25, 0, 0.35, 'sine', 0.18);
        scheduleTone(ctx, 659.25, 0.04, 0.35, 'sine', 0.18);
        scheduleTone(ctx, 783.99, 0.08, 0.4, 'sine', 0.2);
        break;
      case 'eco_digital':
        scheduleTone(ctx, 740, 0, 0.1, 'square', 0.12);
        scheduleTone(ctx, 987.77, 0.12, 0.1, 'square', 0.1);
        scheduleTone(ctx, 740, 0.24, 0.14, 'square', 0.07);
        break;
      case 'xilofono_alegre':
        scheduleTone(ctx, 587.33, 0, 0.1, 'sine', 0.22);
        scheduleTone(ctx, 739.99, 0.09, 0.1, 'sine', 0.22);
        scheduleTone(ctx, 880, 0.18, 0.1, 'sine', 0.22);
        scheduleTone(ctx, 1174.66, 0.27, 0.25, 'sine', 0.25);
        break;
      case 'pulso_grave':
        scheduleTone(ctx, 220, 0, 0.2, 'triangle', 0.32);
        scheduleTone(ctx, 277.18, 0.22, 0.32, 'triangle', 0.3);
        break;
      case 'gong_zen':
        scheduleTone(ctx, 329.63, 0, 0.85, 'sine', 0.26);
        scheduleTone(ctx, 493.88, 0.02, 0.7, 'sine', 0.14);
        break;
      case 'beep_tactico':
        scheduleTone(ctx, 1046.5, 0, 0.08, 'square', 0.14);
        scheduleTone(ctx, 1046.5, 0.14, 0.08, 'square', 0.14);
        scheduleTone(ctx, 1318.5, 0.28, 0.14, 'square', 0.16);
        break;
      case 'arpegio_ascendente':
        scheduleTone(ctx, 440, 0, 0.11, 'sine', 0.2);
        scheduleTone(ctx, 523.25, 0.08, 0.11, 'sine', 0.2);
        scheduleTone(ctx, 659.25, 0.16, 0.11, 'sine', 0.2);
        scheduleTone(ctx, 880, 0.24, 0.28, 'sine', 0.24);
        break;
      case 'chime_espacial':
        scheduleTone(ctx, 622.25, 0, 0.26, 'sine', 0.2, 932.33);
        scheduleTone(ctx, 932.33, 0.18, 0.32, 'sine', 0.18);
        break;
      case 'caja_registradora':
        scheduleTone(ctx, 1975.53, 0, 0.07, 'square', 0.15);
        scheduleTone(ctx, 2637.02, 0.08, 0.32, 'triangle', 0.24);
        break;
      case 'nota_clara':
        scheduleTone(ctx, 587.33, 0, 0.15, 'sine', 0.22);
        scheduleTone(ctx, 880, 0.17, 0.24, 'sine', 0.22);
        break;
      case 'fanfarria_corta':
        scheduleTone(ctx, 523.25, 0, 0.1, 'triangle', 0.22);
        scheduleTone(ctx, 659.25, 0.1, 0.1, 'triangle', 0.22);
        scheduleTone(ctx, 783.99, 0.2, 0.1, 'triangle', 0.22);
        scheduleTone(ctx, 1046.5, 0.3, 0.34, 'triangle', 0.26);
        break;
      default:
        scheduleTone(ctx, 783.99, 0, 0.16, 'triangle', 0.24);
        scheduleTone(ctx, 1046.5, 0.18, 0.24, 'triangle', 0.26);
        break;
    }
  } catch {
    // Ignore Web Audio restriction
  }
}

export function readAudioFileAsDataUrl(file: File, maxBytes = 1_500_000): Promise<string> {
  return new Promise((resolve, reject) => {
    if (file.size > maxBytes) {
      reject(new Error('El archivo de audio debe pesar menos de 1.5 MB para sincronizarse en PC y Android.'));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('No se pudo leer el archivo de audio.'));
      }
    };
    reader.onerror = () => reject(new Error('Error leyendo archivo de audio.'));
    reader.readAsDataURL(file);
  });
}
