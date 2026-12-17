import React from 'react';
import type { GymExerciseItem, GymRoutineVisualSpec } from '../types/erp';

interface RoutineVisualPosterProps {
  titulo: string;
  categoria?: string;
  nivel?: string;
  visualSpec: GymRoutineVisualSpec;
  ejercicios?: GymExerciseItem[];
  svgRef?: React.RefObject<SVGSVGElement | null>;
  className?: string;
}

export async function exportPosterSvgToPngDataUrl(svg: SVGSVGElement): Promise<string> {
  const serializer = new XMLSerializer();
  const rawSvg = serializer.serializeToString(svg);
  const svgBlob = new Blob([rawSvg], { type: 'image/svg+xml;charset=utf-8' });
  const blobUrl = URL.createObjectURL(svgBlob);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('No se pudo renderizar la lámina SVG'));
      image.src = blobUrl;
    });

    const canvas = document.createElement('canvas');
    canvas.width = 960;
    canvas.height = 600;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D no disponible');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png');
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
}

function renderPoseIllustration(poseKey: GymRoutineVisualSpec['poseKey'], accent: string) {
  switch (poseKey) {
    case 'bench_press':
      return (
        <g>
          {/* Bench */}
          <rect x="65" y="210" width="170" height="14" rx="5" fill="#334155" />
          <rect x="85" y="224" width="12" height="38" rx="3" fill="#475569" />
          <rect x="200" y="224" width="12" height="38" rx="3" fill="#475569" />
          {/* Athlete lying */}
          <circle cx="96" cy="192" r="14" fill="#e2e8f0" />
          <rect x="112" y="192" width="76" height="18" rx="8" fill={accent} />
          <path d="M188 202 L222 204 L230 245" stroke="#cbd5e1" strokeWidth="10" strokeLinecap="round" fill="none" />
          {/* Arms & Barbell */}
          <path d="M132 195 L132 135 M164 195 L164 135" stroke="#f8fafc" strokeWidth="8" strokeLinecap="round" />
          <line x1="78" y1="130" x2="222" y2="130" stroke="#94a3b8" strokeWidth="6" strokeLinecap="round" />
          <rect x="66" y="108" width="14" height="44" rx="4" fill={accent} />
          <rect x="220" y="108" width="14" height="44" rx="4" fill={accent} />
        </g>
      );
    case 'squat':
      return (
        <g>
          {/* Barbell across shoulders */}
          <line x1="65" y1="114" x2="235" y2="114" stroke="#94a3b8" strokeWidth="6" strokeLinecap="round" />
          <rect x="58" y="94" width="14" height="40" rx="4" fill={accent} />
          <rect x="228" y="94" width="14" height="40" rx="4" fill={accent} />
          {/* Head & Torso */}
          <circle cx="150" cy="92" r="15" fill="#e2e8f0" />
          <path d="M150 110 L138 175" stroke={accent} strokeWidth="20" strokeLinecap="round" />
          {/* Squatting legs */}
          <path d="M138 175 L182 190 L166 250" stroke="#f8fafc" strokeWidth="12" strokeLinecap="round" strokeLinejoin="round" fill="none" />
          <path d="M134 175 L112 200 L122 250" stroke="#cbd5e1" strokeWidth="11" strokeLinecap="round" strokeLinejoin="round" fill="none" />
          <line x1="70" y1="256" x2="230" y2="256" stroke="#334155" strokeWidth="6" strokeLinecap="round" />
        </g>
      );
    case 'deadlift':
      return (
        <g>
          <circle cx="176" cy="118" r="14" fill="#e2e8f0" />
          <path d="M168 134 L125 182" stroke={accent} strokeWidth="18" strokeLinecap="round" />
          <path d="M125 182 L145 216 L138 254" stroke="#f8fafc" strokeWidth="12" strokeLinecap="round" strokeLinejoin="round" fill="none" />
          <path d="M164 142 L166 226" stroke="#cbd5e1" strokeWidth="8" strokeLinecap="round" />
          {/* Barbell low */}
          <line x1="85" y1="230" x2="230" y2="230" stroke="#94a3b8" strokeWidth="6" strokeLinecap="round" />
          <circle cx="96" cy="230" r="24" fill="none" stroke={accent} strokeWidth="10" />
          <circle cx="218" cy="230" r="24" fill="none" stroke={accent} strokeWidth="10" />
        </g>
      );
    case 'pullup':
      return (
        <g>
          {/* Bar */}
          <line x1="65" y1="78" x2="235" y2="78" stroke="#94a3b8" strokeWidth="8" strokeLinecap="round" />
          <line x1="75" y1="78" x2="75" y2="256" stroke="#334155" strokeWidth="6" />
          <line x1="225" y1="78" x2="225" y2="256" stroke="#334155" strokeWidth="6" />
          {/* Athlete */}
          <path d="M120 82 L134 128 M180 82 L166 128" stroke="#f8fafc" strokeWidth="9" strokeLinecap="round" />
          <circle cx="150" cy="108" r="14" fill="#e2e8f0" />
          <rect x="135" y="126" width="30" height="58" rx="10" fill={accent} />
          <path d="M142 184 L138 232 M158 184 L162 232" stroke="#cbd5e1" strokeWidth="10" strokeLinecap="round" />
        </g>
      );
    case 'plank':
      return (
        <g>
          <line x1="55" y1="236" x2="245" y2="236" stroke="#334155" strokeWidth="8" strokeLinecap="round" />
          <circle cx="90" cy="176" r="13" fill="#e2e8f0" />
          <path d="M92 192 L82 226 L108 228" stroke="#f8fafc" strokeWidth="8" strokeLinecap="round" strokeLinejoin="round" fill="none" />
          <path d="M104 184 L182 198 L226 228" stroke={accent} strokeWidth="16" strokeLinecap="round" fill="none" />
          <line x1="115" y1="158" x2="215" y2="176" stroke={accent} strokeWidth="2" strokeDasharray="5 5" opacity="0.7" />
        </g>
      );
    case 'cardio':
      return (
        <g>
          {/* Running figure */}
          <circle cx="166" cy="96" r="14" fill="#e2e8f0" />
          <path d="M162 114 L142 168" stroke={accent} strokeWidth="18" strokeLinecap="round" />
          <path d="M156 126 L192 136 L205 118" stroke="#f8fafc" strokeWidth="8" strokeLinecap="round" strokeLinejoin="round" fill="none" />
          <path d="M150 128 L116 146 L105 168" stroke="#cbd5e1" strokeWidth="8" strokeLinecap="round" strokeLinejoin="round" fill="none" />
          <path d="M142 168 L184 202 L198 246" stroke="#f8fafc" strokeWidth="11" strokeLinecap="round" strokeLinejoin="round" fill="none" />
          <path d="M142 168 L108 205 L84 236" stroke="#cbd5e1" strokeWidth="11" strokeLinecap="round" strokeLinejoin="round" fill="none" />
          <path d="M60 250 Q150 238 240 250" stroke={accent} strokeWidth="4" fill="none" opacity="0.7" />
        </g>
      );
    case 'stretch':
      return (
        <g>
          <line x1="55" y1="246" x2="245" y2="246" stroke="#334155" strokeWidth="6" strokeLinecap="round" />
          <circle cx="150" cy="94" r="14" fill="#e2e8f0" />
          <path d="M150 112 L150 176" stroke={accent} strokeWidth="18" strokeLinecap="round" />
          <path d="M144 118 L116 74 M156 118 L184 74" stroke="#f8fafc" strokeWidth="8" strokeLinecap="round" />
          <path d="M146 176 L112 242 M154 176 L188 242" stroke="#cbd5e1" strokeWidth="11" strokeLinecap="round" />
          <circle cx="150" cy="144" r="46" stroke={accent} strokeWidth="1.5" strokeDasharray="6 6" fill="none" opacity="0.45" />
        </g>
      );
    case 'dumbbell':
    default:
      return (
        <g>
          <circle cx="150" cy="90" r="15" fill="#e2e8f0" />
          <rect x="132" y="110" width="36" height="66" rx="12" fill={accent} />
          <path d="M132 122 L98 152 L98 122 M168 122 L202 152 L202 122" stroke="#f8fafc" strokeWidth="9" strokeLinecap="round" strokeLinejoin="round" fill="none" />
          {/* Left & Right Dumbbells */}
          <rect x="80" y="112" width="36" height="10" rx="4" fill="#94a3b8" />
          <rect x="76" y="102" width="8" height="30" rx="3" fill={accent} />
          <rect x="112" y="102" width="8" height="30" rx="3" fill={accent} />
          <rect x="184" y="112" width="36" height="10" rx="4" fill="#94a3b8" />
          <rect x="180" y="102" width="8" height="30" rx="3" fill={accent} />
          <rect x="216" y="102" width="8" height="30" rx="3" fill={accent} />
          <path d="M142 176 L132 248 M158 176 L168 248" stroke="#cbd5e1" strokeWidth="11" strokeLinecap="round" />
        </g>
      );
  }
}

export const RoutineVisualPoster: React.FC<RoutineVisualPosterProps> = ({
  titulo,
  categoria,
  nivel,
  visualSpec,
  ejercicios = [],
  svgRef,
  className = '',
}) => {
  const accent = visualSpec.accentHex || '#06b6d4';
  const topExercises = ejercicios.slice(0, 4);
  const tips = (visualSpec.coachTips || []).slice(0, 3);

  return (
    <svg
      ref={svgRef}
      viewBox="0 0 960 600"
      xmlns="http://www.w3.org/2000/svg"
      className={`w-full h-auto rounded-2xl shadow-xl border border-slate-700/60 bg-slate-950 ${className}`}
    >
      <defs>
        <linearGradient id="gymBgGrad" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#090d16" />
          <stop offset="55%" stopColor="#0f172a" />
          <stop offset="100%" stopColor="#111827" />
        </linearGradient>
        <radialGradient id="gymGlow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor={accent} stopOpacity="0.28" />
          <stop offset="100%" stopColor={accent} stopOpacity="0" />
        </radialGradient>
      </defs>

      <rect width="960" height="600" fill="url(#gymBgGrad)" />
      <rect x="20" y="20" width="920" height="560" rx="22" fill="none" stroke={accent} strokeOpacity="0.35" strokeWidth="2" />

      {/* Header bar */}
      <rect x="44" y="42" width="180" height="30" rx="8" fill={accent} fillOpacity="0.18" stroke={accent} strokeOpacity="0.6" />
      <text x="134" y="62" textAnchor="middle" fill={accent} fontSize="13" fontWeight="700" fontFamily="system-ui, sans-serif">
        {(categoria || visualSpec.muscleFocus || 'GIMNASIO').toUpperCase().slice(0, 22)}
      </text>

      <rect x="756" y="42" width="160" height="30" rx="8" fill="#1e293b" stroke="#334155" />
      <text x="836" y="62" textAnchor="middle" fill="#e2e8f0" fontSize="13" fontWeight="700" fontFamily="system-ui, sans-serif">
        NIVEL: {(nivel || 'INTERMEDIO').toUpperCase()}
      </text>

      <text x="44" y="114" fill="#ffffff" fontSize="34" fontWeight="800" fontFamily="system-ui, sans-serif">
        {titulo.slice(0, 42)}
      </text>
      <text x="44" y="142" fill="#94a3b8" fontSize="15" fontFamily="system-ui, sans-serif">
        {(visualSpec.visualSummary || '').slice(0, 92)}
      </text>

      {/* Left Visual Illustration Panel */}
      <rect x="44" y="168" width="320" height="310" rx="20" fill="#0b1120" stroke="#1e293b" strokeWidth="2" />
      <circle cx="204" cy="318" r="130" fill="url(#gymGlow)" />
      <g transform="translate(54, 152)">
        {renderPoseIllustration(visualSpec.poseKey, accent)}
      </g>
      <rect x="72" y="432" width="264" height="32" rx="10" fill={accent} fillOpacity="0.16" />
      <text x="204" y="453" textAnchor="middle" fill="#f8fafc" fontSize="14" fontWeight="700" fontFamily="system-ui, sans-serif">
        Enfoque: {visualSpec.muscleFocus.slice(0, 28)}
      </text>

      {/* Right Exercises & Tips */}
      <text x="394" y="192" fill={accent} fontSize="15" fontWeight="800" fontFamily="system-ui, sans-serif">
        PLAN DE EJERCICIOS
      </text>

      {topExercises.length > 0 ? (
        topExercises.map((ex, idx) => {
          const y = 210 + idx * 62;
          return (
            <g key={idx}>
              <rect x="394" y={y} width="522" height="52" rx="12" fill="#131c2e" stroke="#24324a" />
              <circle cx="422" cy={y + 26} r="14" fill={accent} fillOpacity="0.22" />
              <text x="422" y={y + 31} textAnchor="middle" fill={accent} fontSize="14" fontWeight="800" fontFamily="system-ui, sans-serif">
                {idx + 1}
              </text>
              <text x="448" y={y + 23} fill="#f8fafc" fontSize="15" fontWeight="700" fontFamily="system-ui, sans-serif">
                {ex.nombre.slice(0, 34)}
              </text>
              <text x="448" y={y + 41} fill="#94a3b8" fontSize="12" fontFamily="system-ui, sans-serif">
                {ex.grupoMuscular.slice(0, 28)}
              </text>
              <text x="898" y={y + 25} textAnchor="end" fill={accent} fontSize="14" fontWeight="800" fontFamily="system-ui, sans-serif">
                {ex.series} x {ex.repeticiones}
              </text>
              <text x="898" y={y + 42} textAnchor="end" fill="#64748b" fontSize="11" fontFamily="system-ui, sans-serif">
                Descanso: {ex.descanso}
              </text>
            </g>
          );
        })
      ) : (
        <g>
          <rect x="394" y="210" width="522" height="110" rx="14" fill="#131c2e" stroke="#24324a" />
          <text x="655" y="262" textAnchor="middle" fill="#cbd5e1" fontSize="15" fontWeight="600" fontFamily="system-ui, sans-serif">
            Lámina de presentación lista para acompañar tus ejercicios
          </text>
          <text x="655" y="286" textAnchor="middle" fill="#64748b" fontSize="13" fontFamily="system-ui, sans-serif">
            Agrega series y repeticiones en la rutina para mostrarlas aquí
          </text>
        </g>
      )}

      {/* Coach Tips Box */}
      <rect x="394" y="468" width="522" height="90" rx="14" fill="#0d1729" stroke={accent} strokeOpacity="0.35" />
      <text x="412" y="490" fill={accent} fontSize="13" fontWeight="800" fontFamily="system-ui, sans-serif">
        INDICACIONES DEL COACH
      </text>
      {tips.map((tip, i) => (
        <text key={i} x="412" y={511 + i * 17} fill="#cbd5e1" fontSize="12.5" fontFamily="system-ui, sans-serif">
          • {tip.slice(0, 72)}
        </text>
      ))}

      {/* Footer brand */}
      <text x="44" y="556" fill="#475569" fontSize="12" fontWeight="700" fontFamily="system-ui, sans-serif">
        CISTek&apos;s GYM · GUÍA VISUAL PARA SOCIOS
      </text>
    </svg>
  );
};
