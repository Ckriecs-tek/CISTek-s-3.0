import { GoogleGenAI } from '@google/genai';

export type PlannedChatActionKind =
  | 'task'
  | 'postit'
  | 'calendar'
  | 'gym_routine'
  | 'gym_schedule';

export interface PlannedGymExercise {
  nombre: string;
  grupoMuscular: string;
  series: string;
  repeticiones: string;
  descanso: string;
  notas?: string;
}

export interface PlannedChatAction {
  kind: PlannedChatActionKind;
  title: string;
  details: string;
  targetUsers: string[];
  priority: 'Baja' | 'Media' | 'Alta';
  dueDateTime: string;
  routineName: string;
  routineCategory: string;
  routineLevel: 'Principiante' | 'Intermedio' | 'Avanzado';
  exercises: PlannedGymExercise[];
}

export interface ChatPlannerInput {
  ai: GoogleGenAI;
  sender: string;
  channel: string;
  message: string;
  nowLocal: string;
  weekdayName: string;
  users: Array<{
    nombre: string;
    role: string;
    isGymClient: boolean;
    isGymCoach: boolean;
  }>;
  recentMessages: Array<{
    emisor: string;
    destino: string;
    mensaje: string;
    hora: string;
  }>;
  existingRoutines: Array<{
    id: string;
    titulo: string;
    categoria: string;
  }>;
  gymOnlyMode: boolean;
}

function normalizeDateTime(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const cleaned = raw.trim().replace('T', ' ');
  const match = cleaned.match(/^(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})/);
  if (!match) return '';
  const [, datePart, timePart] = match;
  const [y, m, d] = datePart.split('-').map(Number);
  const [hh, mm] = timePart.split(':').map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31 || hh < 0 || hh > 23 || mm < 0 || mm > 59 || y < 2020 || y > 2100) {
    return '';
  }
  return `${datePart} ${timePart}`;
}

function stripAccents(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

function resolveUserName(raw: string, knownNames: string[]): string | null {
  const cleaned = raw.trim().replace(/^@+/, '');
  if (!cleaned) return null;
  if (cleaned.toLowerCase() === 'general' || cleaned.toLowerCase() === 'todos') {
    return 'GENERAL';
  }
  const needle = stripAccents(cleaned);
  const exact = knownNames.find((n) => stripAccents(n) === needle);
  if (exact) return exact;
  const starts = knownNames.find((n) => stripAccents(n).startsWith(needle));
  if (starts) return starts;
  const firstToken = knownNames.find((n) => stripAccents(n).split(/\s+/)[0] === needle);
  if (firstToken) return firstToken;
  return null;
}

export async function analyzeChatMessageForPlan(
  params: ChatPlannerInput
): Promise<PlannedChatAction[]> {
  const {
    ai,
    sender,
    channel,
    message,
    nowLocal,
    weekdayName,
    users,
    recentMessages,
    existingRoutines,
    gymOnlyMode,
  } = params;

  const allowedKinds: PlannedChatActionKind[] = gymOnlyMode
    ? ['gym_routine', 'gym_schedule']
    : ['task', 'postit', 'calendar', 'gym_routine', 'gym_schedule'];

  const systemInstruction = gymOnlyMode
    ? [
        'Eres el analizador en tiempo real del chat de CISTek ERP en MODO SOLO GIMNASIO.',
        'Tu ÚNICA función es detectar asignaciones de rutinas de entrenamiento (gym_routine) u horarios/sesiones de rutina (gym_schedule).',
        'REGLA ESTRICTA: Nunca generes tareas generales, post-its, notas, recordatorios de oficina ni eventos generales de calendario. Si el mensaje no trata claramente sobre asignar una rutina o programar el horario de una rutina, devuelve { "actions": [] }.',
        'Si es un chat privado (canal != GENERAL), "tú" o "te" se refiere al destinatario del canal. Si menciona @usuario o un nombre de la lista, usa ese nombre exacto.',
        'Si el mensaje dice "mañana", "hoy", "pasado mañana" o un día de la semana, calcula dueDateTime en formato exacto YYYY-MM-DD HH:MM (24 horas) tomando como referencia la fecha/hora local proporcionada.',
        'Si no menciona hora exacta para un gym_schedule pero sí día, usa 08:00; si tampoco menciona fecha/hora, deja dueDateTime vacío.',
        'Si se asigna una rutina que ya existe en el catálogo, coloca su título exacto en routineName y deja exercises vacío. Solo llena exercises (3 a 6 ejercicios) si el usuario describe o pide crear una rutina nueva.',
        'Responde únicamente con JSON válido acorde al esquema. Sé conservador: no inventes acciones a partir de saludos o preguntas casuales.',
      ].join('\n')
    : [
        'Eres el analizador en tiempo real del chat de CISTek ERP.',
        'Detecta si el mensaje contiene una solicitud real para crear o asignar:',
        '- task: una tarea o pendiente asignado a alguien (ej. "Necesito que @Mirian haga el inventario mañana a las 12").',
        '- postit: una nota adhesiva / recordatorio breve para alguien o para el propio emisor (ej. "Necesito que recuerdes que mañana pasan a las 12", "Recuérdame llamar al proveedor").',
        '- calendar: un evento, cita o junta agendada con fecha y hora (ej. "Agendar reunión con @Luis el viernes a las 10").',
        '- gym_routine / gym_schedule: solo cuando el mensaje trate explícitamente de asignar una rutina de gimnasio o programar su horario.',
        'Si el mensaje es una tarea CON fecha/hora, basta con devolver una sola acción kind="task" con dueDateTime (el servidor creará automáticamente su alarma de calendario privada).',
        'En un chat privado (canal != GENERAL), "tú" o "necesito que recuerdes" se refiere al otro participante; "recuérdame" o "tengo que" se refiere al emisor.',
        'En el canal GENERAL, asigna únicamente a los usuarios mencionados con @ o por nombre exacto de la lista. Solo usa "GENERAL" si el mensaje pide explícitamente "a todos" o "todo el equipo".',
        'Calcula dueDateTime en formato exacto YYYY-MM-DD HH:MM (24 horas) a partir de la fecha/hora local proporcionada. Si dice "a las 12" en contexto laboral sin especificar AM/PM, interpreta 12:00 (mediodía); "a las 3" -> 15:00.',
        'Si el mensaje es charla normal, saludo, pregunta simple o agradecimiento sin acción concreta, devuelve { "actions": [] }.',
        'Responde únicamente con JSON válido acorde al esquema y en español.',
      ].join('\n');

  const userLines = users
    .slice(0, 80)
    .map((u) => {
      const tag = u.isGymClient
        ? 'cliente_gimnasio'
        : u.isGymCoach
        ? 'coach_gimnasio'
        : u.role;
      return `- ${u.nombre} (${tag})`;
    })
    .join('\n');

  const routineLines =
    existingRoutines.length > 0
      ? existingRoutines
          .slice(0, 60)
          .map((r) => `- ${r.titulo} [${r.categoria}]`)
          .join('\n')
      : '(sin rutinas registradas)';

  const contextLines =
    recentMessages.length > 0
      ? recentMessages.map((m) => `[${m.hora}] ${m.emisor}: ${m.mensaje}`).join('\n')
      : '(sin contexto previo)';

  const prompt = [
    `Fecha/hora local actual: ${nowLocal} (${weekdayName})`,
    `Modo: ${gymOnlyMode ? 'SOLO_GIMNASIO' : 'CORPORATIVO'}`,
    `Canal: ${channel === 'GENERAL' ? 'GENERAL (chat de empresa)' : `PRIVADO con ${channel}`}`,
    `Emisor del mensaje: ${sender}`,
    '',
    'Usuarios activos:',
    userLines || '(ninguno)',
    '',
    ...(existingRoutines.length > 0 || gymOnlyMode
      ? ['Rutinas de gimnasio existentes:', routineLines, '']
      : []),
    'Mensajes recientes del mismo canal (solo contexto, NO crees acciones repetidas de estos):',
    contextLines,
    '',
    `Mensaje NUEVO a analizar (de ${sender}):`,
    message,
  ].join('\n');

  const interaction = await ai.interactions.create({
    model: 'gemini-4-hydrogen',
    input: prompt,
    system_instruction: systemInstruction,
    generation_config: { thinking_level: 'low' },
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          actions: {
            type: 'array',
            description: 'Acciones concretas a crear a partir del mensaje nuevo.',
            items: {
              type: 'object',
              properties: {
                kind: {
                  type: 'string',
                  enum: allowedKinds,
                },
                title: {
                  type: 'string',
                  description: 'Título corto y claro en español (máximo 100 caracteres).',
                },
                details: {
                  type: 'string',
                  description: 'Descripción o instrucciones completas en español.',
                },
                targetUsers: {
                  type: 'array',
                  items: { type: 'string' },
                  description: 'Nombres exactos de los usuarios destinatarios.',
                },
                priority: {
                  type: 'string',
                  enum: ['Baja', 'Media', 'Alta'],
                },
                dueDateTime: {
                  type: 'string',
                  description: 'YYYY-MM-DD HH:MM en formato 24h o cadena vacía.',
                },
                routineName: {
                  type: 'string',
                  description: 'Nombre de la rutina existente o nueva.',
                },
                routineCategory: {
                  type: 'string',
                  description: 'Categoría de la rutina (Fuerza, Cardio, Pierna, Full Body, etc.).',
                },
                routineLevel: {
                  type: 'string',
                  enum: ['Principiante', 'Intermedio', 'Avanzado'],
                },
                exercises: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      nombre: { type: 'string' },
                      grupoMuscular: { type: 'string' },
                      series: { type: 'string' },
                      repeticiones: { type: 'string' },
                      descanso: { type: 'string' },
                      notas: { type: 'string' },
                    },
                    required: ['nombre', 'grupoMuscular', 'series', 'repeticiones', 'descanso'],
                  },
                },
              },
              required: ['kind', 'title', 'targetUsers', 'priority', 'dueDateTime'],
            },
          },
        },
        required: ['actions'],
      },
    },
  });

  const rawText = (interaction.output_text || '').trim();
  if (!rawText) return [];

  let parsed: { actions?: unknown[] };
  try {
    parsed = JSON.parse(rawText) as { actions?: unknown[] };
  } catch {
    throw new Error('La respuesta de planificación IA no tuvo un formato JSON válido.');
  }

  if (!Array.isArray(parsed.actions)) return [];

  const knownNames = users.map((u) => u.nombre);
  const allowedSet = new Set<string>(allowedKinds);
  const results: PlannedChatAction[] = [];

  for (const item of parsed.actions.slice(0, 5)) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const kindRaw = String(rec.kind || '').trim();
    if (!allowedSet.has(kindRaw)) continue;
    const kind = kindRaw as PlannedChatActionKind;

    const title = String(rec.title || '').trim().slice(0, 140);
    if (!title) continue;

    const details = String(rec.details || title).trim().slice(0, 600);
    const priRaw = String(rec.priority || 'Media');
    const priority: 'Baja' | 'Media' | 'Alta' =
      priRaw === 'Alta' || priRaw === 'Baja' ? priRaw : 'Media';

    const rawTargets = Array.isArray(rec.targetUsers) ? rec.targetUsers.map(String) : [];
    const resolvedSet = new Set<string>();
    for (const candidate of rawTargets) {
      const match = resolveUserName(candidate, knownNames);
      if (match) resolvedSet.add(match);
    }

    if (resolvedSet.size === 0 && channel !== 'GENERAL') {
      const peerMatch = resolveUserName(channel, knownNames);
      if (peerMatch && peerMatch !== 'GENERAL') {
        resolvedSet.add(peerMatch);
      }
    }

    if (resolvedSet.size === 0) continue;

    const lvlRaw = String(rec.routineLevel || 'Intermedio');
    const routineLevel: 'Principiante' | 'Intermedio' | 'Avanzado' =
      lvlRaw === 'Principiante' || lvlRaw === 'Avanzado' ? lvlRaw : 'Intermedio';

    const exercises: PlannedGymExercise[] = [];
    if (Array.isArray(rec.exercises)) {
      for (const ex of rec.exercises.slice(0, 12)) {
        if (!ex || typeof ex !== 'object') continue;
        const e = ex as Record<string, unknown>;
        const nombre = String(e.nombre || '').trim().slice(0, 100);
        if (!nombre) continue;
        exercises.push({
          nombre,
          grupoMuscular: String(e.grupoMuscular || 'General').trim().slice(0, 60),
          series: String(e.series || '3').trim().slice(0, 20),
          repeticiones: String(e.repeticiones || '12').trim().slice(0, 30),
          descanso: String(e.descanso || '60s').trim().slice(0, 30),
          notas: typeof e.notas === 'string' && e.notas.trim() ? e.notas.trim().slice(0, 200) : undefined,
        });
      }
    }

    results.push({
      kind,
      title,
      details,
      targetUsers: Array.from(resolvedSet),
      priority,
      dueDateTime: normalizeDateTime(rec.dueDateTime),
      routineName: String(rec.routineName || '').trim().slice(0, 120),
      routineCategory: String(rec.routineCategory || 'Fuerza').trim().slice(0, 60),
      routineLevel,
      exercises,
    });
  }

  return results;
}
