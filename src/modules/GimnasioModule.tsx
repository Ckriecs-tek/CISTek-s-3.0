import React, { useMemo, useRef, useState } from 'react';
import {
  Dumbbell,
  Users,
  Tag,
  Sparkles,
  CalendarCheck,
  Smartphone,
  Plus,
  Trash2,
  CreditCard,
  CheckCircle2,
  MessageCircle,
  Download,
  Upload,
  Clock,
  Image as ImageIcon,
  ShieldCheck,
  Edit3,
  ExternalLink,
} from 'lucide-react';
import { apiRequest, uploadFile } from '../lib/api';
import { buildApiUrl } from '../lib/serverConnection';
import { RoutineVisualPoster, exportPosterSvgToPngDataUrl } from '../components/RoutineVisualPoster';
import type {
  GymExerciseItem,
  GymMembership,
  GymPromotion,
  GymRoutine,
  GymRoutineVisualSpec,
  GymVisitRecord,
  ModulePermissions,
  PublicCompany,
  PublicUser,
  SystemConfig,
  UserRole,
} from '../types/erp';

interface GimnasioModuleProps {
  me: PublicUser;
  company: PublicCompany;
  sys: SystemConfig;
  usuarios: Array<{ nombre: string; correo: string; role: UserRole; modulos?: ModulePermissions }>;
  members: GymMembership[];
  promos: GymPromotion[];
  routines: GymRoutine[];
  visits: GymVisitRecord[];
  onRefresh: () => void;
  onNotify: (msg: string, type?: 'success' | 'error' | 'info') => void;
  onOpenCoachChat: (targetUser: string) => void;
  onInstallPwa?: () => void;
  canInstallPwa?: boolean;
}

type AdminGymTab = 'socios' | 'promos' | 'rutinas' | 'visitas' | 'apk';

function computeEndDate(startStr: string, months: number, years: number): string {
  const base = /^\d{4}-\d{2}-\d{2}$/.test(startStr) ? new Date(`${startStr}T12:00:00`) : new Date();
  if (Number.isNaN(base.getTime())) return startStr;
  const d = new Date(base);
  const totalMonths = Math.max(0, months) + Math.max(0, years) * 12;
  if (totalMonths > 0) d.setMonth(d.getMonth() + totalMonths);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const EMPTY_EXERCISE: GymExerciseItem = {
  nombre: '',
  grupoMuscular: 'General',
  series: '4',
  repeticiones: '12',
  descanso: '60 seg',
};

export const GimnasioModule: React.FC<GimnasioModuleProps> = ({
  me,
  company,
  sys,
  usuarios,
  members,
  promos,
  routines,
  visits,
  onRefresh,
  onNotify,
  onOpenCoachChat,
  onInstallPwa,
  canInstallPwa,
}) => {
  const isAdmin = me.role === 'admin' || me.role === 'creador';
  const isStaff =
    isAdmin ||
    Boolean(me.modulos?.gimnasio_coach) ||
    (Boolean(me.modulos?.gimnasio) && !me.modulos?.gimnasio_cliente);

  const [activeTab, setActiveTab] = useState<AdminGymTab>('socios');
  const [busy, setBusy] = useState(false);

  // Member form state
  const [editingMemberId, setEditingMemberId] = useState<string | null>(null);
  const [mNombre, setMNombre] = useState('');
  const [mUsuario, setMUsuario] = useState('');
  const [mTel, setMTel] = useState('');
  const [mCorreo, setMCorreo] = useState('');
  const [mCoach, setMCoach] = useState('');
  const [mPlanTipo, setMPlanTipo] = useState<'Mensual' | 'Anual' | 'Personalizado'>('Mensual');
  const [mMeses, setMMeses] = useState(1);
  const [mAnios, setMAnios] = useState(0);
  const [mInicio, setMInicio] = useState(todayIso());
  const [mPromoId, setMPromoId] = useState('');
  const [mTeamText, setMTeamText] = useState('');
  const [mMontoTotal, setMMontoTotal] = useState(500);
  const [mPagoInicial, setMPagoInicial] = useState(500);
  const [mMetodo, setMMetodo] = useState('Efectivo');
  const [mRutinaIds, setMRutinaIds] = useState<string[]>([]);
  const [mNotas, setMNotas] = useState('');

  // Installment payment modal/panel state
  const [payMember, setPayMember] = useState<GymMembership | null>(null);
  const [abonoMonto, setAbonoMonto] = useState(0);
  const [abonoMetodo, setAbonoMetodo] = useState('Efectivo');
  const [abonoConcepto, setAbonoConcepto] = useState('Abono parcialidad / Mensualidad');
  const [abonoMesesExtra, setAbonoMesesExtra] = useState(0);
  const [abonoAniosExtra, setAbonoAniosExtra] = useState(0);

  // Promo form state
  const [pNombre, setPNombre] = useState('');
  const [pTipo, setPTipo] = useState<'team' | 'multi_pago' | 'descuento_plazo' | 'general'>('team');
  const [pPersonas, setPPersonas] = useState(2);
  const [pMeses, setPMeses] = useState(1);
  const [pAnios, setPAnios] = useState(0);
  const [pDescPct, setPDescPct] = useState(0);
  const [pPrecio, setPPrecio] = useState(800);
  const [pNumPagos, setPNumPagos] = useState(1);
  const [pDesc, setPDesc] = useState('');

  // Routine builder state
  const [rEditId, setREditId] = useState<string | null>(null);
  const [rTitulo, setRTitulo] = useState('');
  const [rCategoria, setRCategoria] = useState('Fuerza e Hipertrofia');
  const [rNivel, setRNivel] = useState<'Principiante' | 'Intermedio' | 'Avanzado'>('Intermedio');
  const [rDesc, setRDesc] = useState('');
  const [rEjercicios, setREjercicios] = useState<GymExerciseItem[]>([{ ...EMPTY_EXERCISE }]);
  const [rImagenes, setRImagenes] = useState<string[]>([]);
  const [rVisualSpec, setRVisualSpec] = useState<GymRoutineVisualSpec | undefined>(undefined);
  const [aiGenerating, setAiGenerating] = useState(false);
  const posterSvgRef = useRef<SVGSVGElement | null>(null);

  // Visit check-in state (both Staff and Member)
  const [vMemberId, setVMemberId] = useState('');
  const [vRutinaId, setVRutinaId] = useState('');
  const [vNotas, setVNotas] = useState('');

  // APK config state (Admin only)
  const [apkUrlInput, setApkUrlInput] = useState(sys.gym_apk_url || '');

  // Image lightbox
  const [previewImg, setPreviewImg] = useState<string | null>(null);

  const coachesList = useMemo(
    () =>
      usuarios.filter(
        (u) =>
          u.role === 'admin' ||
          u.role === 'creador' ||
          u.modulos?.gimnasio_coach ||
          (u.modulos?.gimnasio && !u.modulos?.gimnasio_cliente)
      ),
    [usuarios]
  );

  const clientUsersList = useMemo(
    () => usuarios.filter((u) => u.modulos?.gimnasio_cliente || u.role === 'user'),
    [usuarios]
  );

  const ownerOrDefaultCoach = useMemo(() => {
    const adminUser = usuarios.find((u) => u.role === 'admin' || u.role === 'creador');
    return coachesList[0]?.nombre || adminUser?.nombre || 'GENERAL';
  }, [usuarios, coachesList]);

  // Member's own membership when in Member Portal view
  const myMembership = useMemo(() => {
    if (isStaff) return null;
    return (
      members.find(
        (m) =>
          m.usuarioVinculado?.toLowerCase() === me.nombre.toLowerCase() ||
          m.nombre.toLowerCase() === me.nombre.toLowerCase() ||
          (me.correo && m.correo?.toLowerCase() === me.correo.toLowerCase())
      ) || members[0] || null
    );
  }, [members, me, isStaff]);

  const myRoutines = useMemo(() => {
    if (!myMembership) return routines;
    if (!myMembership.rutinaIds || myMembership.rutinaIds.length === 0) return routines;
    const assigned = routines.filter((r) => myMembership.rutinaIds.includes(r.id));
    return assigned.length > 0 ? assigned : routines;
  }, [myMembership, routines]);

  const previewEndDate = useMemo(
    () => computeEndDate(mInicio, mMeses, mAnios),
    [mInicio, mMeses, mAnios]
  );

  const handleApplyPromoToMember = (promoId: string) => {
    setMPromoId(promoId);
    const found = promos.find((p) => p.id === promoId);
    if (!found) return;
    if (found.mesesIncluidos > 0 || found.aniosIncluidos > 0) {
      setMMeses(found.mesesIncluidos);
      setMAnios(found.aniosIncluidos);
      setMPlanTipo(found.aniosIncluidos > 0 && found.mesesIncluidos === 0 ? 'Anual' : 'Personalizado');
    }
    if (found.precioPromocional > 0) {
      setMMontoTotal(found.precioPromocional);
      const suggestedFirst =
        found.numeroPagosPermitidos > 1
          ? Math.ceil(found.precioPromocional / found.numeroPagosPermitidos)
          : found.precioPromocional;
      setMPagoInicial(suggestedFirst);
    }
  };

  const resetMemberForm = () => {
    setEditingMemberId(null);
    setMNombre('');
    setMUsuario('');
    setMTel('');
    setMCorreo('');
    setMCoach('');
    setMPlanTipo('Mensual');
    setMMeses(1);
    setMAnios(0);
    setMInicio(todayIso());
    setMPromoId('');
    setMTeamText('');
    setMMontoTotal(500);
    setMPagoInicial(500);
    setMRutinaIds([]);
    setMNotas('');
  };

  const handleEditMember = (m: GymMembership) => {
    setEditingMemberId(m.id);
    setMNombre(m.nombre);
    setMUsuario(m.usuarioVinculado || '');
    setMTel(m.telefono || '');
    setMCorreo(m.correo || '');
    setMCoach(m.coachAsignado || '');
    setMPlanTipo(m.planTipo);
    setMMeses(m.mesesPagados);
    setMAnios(m.aniosPagados);
    setMInicio(m.fechaInicio);
    setMPromoId(m.promocionId || '');
    setMTeamText((m.personasTeam || []).join(', '));
    setMMontoTotal(m.montoTotal);
    setMPagoInicial(0);
    setMRutinaIds(m.rutinaIds || []);
    setMNotas(m.notas || '');
  };

  const handleSaveMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mNombre.trim()) {
      onNotify('Escribe el nombre del socio', 'error');
      return;
    }
    setBusy(true);
    try {
      await apiRequest('/api/gym/members', {
        method: 'POST',
        body: JSON.stringify({
          id: editingMemberId || undefined,
          nombre: mNombre.trim(),
          usuarioVinculado: mUsuario.trim(),
          telefono: mTel.trim(),
          correo: mCorreo.trim(),
          coachAsignado: mCoach.trim(),
          planTipo: mPlanTipo,
          mesesPagados: mMeses,
          aniosPagados: mAnios,
          fechaInicio: mInicio,
          promocionId: mPromoId || undefined,
          personasTeam: mTeamText
            .split(',')
            .map((x) => x.trim())
            .filter(Boolean),
          montoTotal: Number(mMontoTotal || 0),
          pagoInicial: editingMemberId ? 0 : Number(mPagoInicial || 0),
          metodoPago: mMetodo,
          rutinaIds: mRutinaIds,
          notas: mNotas,
        }),
      });
      onNotify(editingMemberId ? 'Membresía actualizada' : 'Socio y membresía registrados en tiempo real', 'success');
      resetMemberForm();
      onRefresh();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleRecordInstallment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payMember) return;
    if (abonoMonto <= 0) {
      onNotify('Ingresa un monto mayor a 0', 'error');
      return;
    }
    setBusy(true);
    try {
      await apiRequest(`/api/gym/members/${encodeURIComponent(payMember.id)}/payment`, {
        method: 'POST',
        body: JSON.stringify({
          monto: Number(abonoMonto),
          metodoPago: abonoMetodo,
          concepto: abonoConcepto,
          mesesExtra: Number(abonoMesesExtra || 0),
          aniosExtra: Number(abonoAniosExtra || 0),
        }),
      });
      onNotify('Pago registrado e ingresado a Caja', 'success');
      setPayMember(null);
      setAbonoMonto(0);
      setAbonoMesesExtra(0);
      setAbonoAniosExtra(0);
      onRefresh();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteMember = async (id: string) => {
    try {
      await apiRequest(`/api/gym/members/${encodeURIComponent(id)}`, { method: 'DELETE' });
      onNotify('Membresía eliminada', 'info');
      onRefresh();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const handleSavePromo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pNombre.trim()) {
      onNotify('Nombre de promoción requerido', 'error');
      return;
    }
    setBusy(true);
    try {
      await apiRequest('/api/gym/promos', {
        method: 'POST',
        body: JSON.stringify({
          nombre: pNombre.trim(),
          tipo: pTipo,
          personasIncluidas: Number(pPersonas || 1),
          mesesIncluidos: Number(pMeses || 0),
          aniosIncluidos: Number(pAnios || 0),
          descuentoPorcentaje: Number(pDescPct || 0),
          precioPromocional: Number(pPrecio || 0),
          numeroPagosPermitidos: Number(pNumPagos || 1),
          descripcion: pDesc.trim(),
          activa: true,
        }),
      });
      onNotify('Promoción guardada', 'success');
      setPNombre('');
      setPDesc('');
      onRefresh();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleDeletePromo = async (id: string) => {
    try {
      await apiRequest(`/api/gym/promos/${encodeURIComponent(id)}`, { method: 'DELETE' });
      onNotify('Promoción eliminada', 'info');
      onRefresh();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const handleUploadRoutineImage = async (file: File) => {
    setBusy(true);
    try {
      const uploaded = await uploadFile(file);
      setRImagenes((prev) => [...prev, uploaded.url]);
      onNotify('Imagen agregada a la rutina', 'success');
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleGenerateVisualAI = async () => {
    if (!rTitulo.trim()) {
      onNotify('Escribe primero el título de la rutina', 'error');
      return;
    }
    setAiGenerating(true);
    try {
      const resp = await apiRequest<{
        visualSpec: GymRoutineVisualSpec;
        suggestedExercises?: GymExerciseItem[];
      }>('/api/gym/generate-routine-visual', {
        method: 'POST',
        body: JSON.stringify({
          titulo: rTitulo.trim(),
          categoria: rCategoria.trim(),
          nivel: rNivel,
          descripcion: rDesc.trim(),
        }),
      });
      setRVisualSpec(resp.visualSpec);
      if (
        Array.isArray(resp.suggestedExercises) &&
        resp.suggestedExercises.length > 0 &&
        rEjercicios.length === 1 &&
        !rEjercicios[0].nombre.trim()
      ) {
        setREjercicios(resp.suggestedExercises);
      }
      onNotify('Lámina visual IA generada. Puedes guardarla como imagen en la rutina.', 'success');
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setAiGenerating(false);
    }
  };

  const handleSavePosterAsImage = async () => {
    if (!posterSvgRef.current) {
      onNotify('Primero genera una lámina visual con IA', 'error');
      return;
    }
    setBusy(true);
    try {
      const dataUrl = await exportPosterSvgToPngDataUrl(posterSvgRef.current);
      const saved = await apiRequest<{ url: string }>('/api/gym/save-routine-poster', {
        method: 'POST',
        body: JSON.stringify({
          routineId: rEditId || undefined,
          imageDataUrl: dataUrl,
        }),
      });
      setRImagenes((prev) => (prev.includes(saved.url) ? prev : [...prev, saved.url]));
      onNotify('Lámina guardada como imagen PNG en la rutina', 'success');
      if (rEditId) onRefresh();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const resetRoutineForm = () => {
    setREditId(null);
    setRTitulo('');
    setRCategoria('Fuerza e Hipertrofia');
    setRNivel('Intermedio');
    setRDesc('');
    setREjercicios([{ ...EMPTY_EXERCISE }]);
    setRImagenes([]);
    setRVisualSpec(undefined);
  };

  const handleSaveRoutine = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rTitulo.trim()) {
      onNotify('El título de la rutina es obligatorio', 'error');
      return;
    }
    const cleanExercises = rEjercicios.filter((ex) => ex.nombre.trim());
    setBusy(true);
    try {
      await apiRequest('/api/gym/routines', {
        method: 'POST',
        body: JSON.stringify({
          id: rEditId || undefined,
          titulo: rTitulo.trim(),
          categoria: rCategoria.trim(),
          nivel: rNivel,
          descripcion: rDesc.trim(),
          ejercicios: cleanExercises,
          imagenes: rImagenes,
          visualSpec: rVisualSpec,
        }),
      });
      onNotify(rEditId ? 'Rutina actualizada' : 'Rutina creada y compartida', 'success');
      resetRoutineForm();
      onRefresh();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleEditRoutine = (r: GymRoutine) => {
    setREditId(r.id);
    setRTitulo(r.titulo);
    setRCategoria(r.categoria);
    setRNivel(r.nivel);
    setRDesc(r.descripcion);
    setREjercicios(r.ejercicios.length > 0 ? r.ejercicios : [{ ...EMPTY_EXERCISE }]);
    setRImagenes(r.imagenes || []);
    setRVisualSpec(r.visualSpec);
  };

  const handleDeleteRoutine = async (id: string) => {
    try {
      await apiRequest(`/api/gym/routines/${encodeURIComponent(id)}`, { method: 'DELETE' });
      onNotify('Rutina eliminada', 'info');
      onRefresh();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    }
  };

  const handleCheckInVisit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await apiRequest('/api/gym/visits', {
        method: 'POST',
        body: JSON.stringify({
          memberId: isStaff ? vMemberId || undefined : myMembership?.id,
          rutinaId: vRutinaId || undefined,
          notas: vNotas.trim(),
        }),
      });
      onNotify('Visita y rutina del día registradas', 'success');
      setVNotas('');
      onRefresh();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveApkUrl = async () => {
    setBusy(true);
    try {
      await apiRequest('/api/admin/system-config', {
        method: 'POST',
        body: JSON.stringify({ gym_apk_url: apkUrlInput.trim() }),
      });
      onNotify('Enlace de APK Android actualizado para socios y personal', 'success');
      onRefresh();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleUploadApkFile = async (file: File) => {
    if (!file.name.toLowerCase().endsWith('.apk')) {
      onNotify('Selecciona un archivo .apk válido', 'error');
      return;
    }
    setBusy(true);
    try {
      const up = await uploadFile(file);
      setApkUrlInput(up.url);
      await apiRequest('/api/admin/system-config', {
        method: 'POST',
        body: JSON.stringify({ gym_apk_url: up.url }),
      });
      onNotify('Archivo APK subido y publicado para descarga de socios', 'success');
      onRefresh();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const activeApkUrl = sys.gym_apk_url?.trim() || apkUrlInput.trim();
  const resolvedApkDownload = activeApkUrl ? buildApiUrl(activeApkUrl) : '';

  const renderApkCard = (compact = false) => (
    <div className="bg-gradient-to-br from-slate-900/90 to-emerald-950/40 border border-emerald-500/30 rounded-2xl p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-emerald-500/20 border border-emerald-400/40 flex items-center justify-center text-emerald-300">
            <Smartphone className="w-6 h-6" />
          </div>
          <div>
            <h3 className="text-base font-bold text-white">App Android (APK) · {company.nombre}</h3>
            <p className="text-xs text-slate-300">
              Exclusiva para empresas con módulo de Gimnasio. Al iniciar sesión: el Dueño/Admin ve todo el ERP; el Socio ve su rutina, visitas y chat con coach.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {resolvedApkDownload && (
            <a
              href={resolvedApkDownload}
              download
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow-lg transition"
            >
              <Download className="w-4 h-4" /> Descargar APK Android
            </a>
          )}
          {canInstallPwa && onInstallPwa && (
            <button
              type="button"
              onClick={onInstallPwa}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold transition"
            >
              <Smartphone className="w-4 h-4" /> Instalar App en Android
            </button>
          )}
        </div>
      </div>

      {!resolvedApkDownload && (
        <div className="rounded-xl bg-slate-950/60 border border-slate-800 p-3 text-xs text-slate-300 flex flex-wrap items-center justify-between gap-2">
          <span>
            {isAdmin
              ? 'Sube tu archivo .apk compilado o pega el enlace de descarga de GitHub Releases abajo para habilitar el botón directo.'
              : 'Usa "Instalar App en Android" desde Chrome o solicita al administrador el enlace .apk directo.'}
          </span>
          <a
            href="https://github.com/ckriecss-creator/CISTek-s-ERP/actions"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-emerald-300 hover:underline font-semibold"
          >
            Compilador Android APK <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>
      )}

      {!compact && isAdmin && (
        <div className="pt-2 border-t border-slate-800/80 grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="space-y-2">
            <label className="text-xs font-semibold text-slate-300 block">URL directa del APK (GitHub / servidor)</label>
            <div className="flex gap-2">
              <input
                type="text"
                value={apkUrlInput}
                onChange={(e) => setApkUrlInput(e.target.value)}
                placeholder="https://.../cistek-gym.apk"
                className="flex-1 bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
              />
              <button
                type="button"
                disabled={busy}
                onClick={handleSaveApkUrl}
                className="px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold"
              >
                Guardar
              </button>
            </div>
          </div>
          <div className="space-y-2">
            <label className="text-xs font-semibold text-slate-300 block">O subir archivo .apk directamente</label>
            <label className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs text-slate-200 cursor-pointer">
              <Upload className="w-4 h-4 text-emerald-400" />
              <span>Seleccionar archivo .apk</span>
              <input
                type="file"
                accept=".apk"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleUploadApkFile(f);
                }}
              />
            </label>
          </div>
        </div>
      )}
    </div>
  );

  // =========================================================
  // MEMBER PORTAL VIEW (Socio / Cliente del Gimnasio)
  // =========================================================
  if (!isStaff) {
    const today = todayIso();
    const expired = myMembership ? myMembership.fechaVencimiento < today : false;
    const balance = myMembership ? Math.max(0, myMembership.montoTotal - myMembership.montoPagado) : 0;
    const coachTarget = myMembership?.coachAsignado || ownerOrDefaultCoach;

    return (
      <div className="space-y-6 max-w-6xl mx-auto">
        <div className="flex flex-wrap items-center justify-between gap-4 bg-slate-900/80 border border-slate-800 rounded-2xl p-5">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-cyan-500/20 border border-cyan-500/40 flex items-center justify-center text-cyan-300">
              <Dumbbell className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-xl font-bold text-white">Portal de Socio · {me.nombre}</h2>
              <p className="text-xs text-slate-400">
                {company.nombre} · Consulta tus rutinas, registra tu visita del día y chatea con tu coach o dueño.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onOpenCoachChat(coachTarget)}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-sm font-bold shadow-lg transition"
          >
            <MessageCircle className="w-4 h-4" />
            Chat con {myMembership?.coachAsignado ? `Coach (${myMembership.coachAsignado})` : 'Dueño / Coach'}
          </button>
        </div>

        {/* Membership status */}
        {myMembership ? (
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-4">
              <p className="text-xs text-slate-400">Estado de Membresía</p>
              <p className={`text-lg font-bold mt-1 ${expired ? 'text-rose-400' : 'text-emerald-400'}`}>
                {expired ? 'Vencida' : 'Activa'} · {myMembership.planTipo}
              </p>
              {myMembership.promocionNombre && (
                <p className="text-xs text-cyan-300 mt-1">Promo: {myMembership.promocionNombre}</p>
              )}
            </div>
            <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-4">
              <p className="text-xs text-slate-400">Vigencia</p>
              <p className="text-sm font-bold text-white mt-1">Inicio: {myMembership.fechaInicio}</p>
              <p className="text-sm font-bold text-amber-300">Vence: {myMembership.fechaVencimiento}</p>
            </div>
            <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-4">
              <p className="text-xs text-slate-400">Pagos / Saldo</p>
              <p className="text-lg font-bold text-white mt-1">
                ${myMembership.montoPagado.toFixed(2)} / ${myMembership.montoTotal.toFixed(2)}
              </p>
              <p className={`text-xs mt-1 ${balance > 0 ? 'text-amber-300' : 'text-emerald-400'}`}>
                {balance > 0 ? `Saldo pendiente: $${balance.toFixed(2)}` : 'Pagado completo'}
              </p>
            </div>
            <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-4">
              <p className="text-xs text-slate-400">Coach / Team</p>
              <p className="text-sm font-bold text-white mt-1">Coach: {coachTarget}</p>
              {myMembership.personasTeam.length > 0 && (
                <p className="text-xs text-slate-300 mt-1">Team: {myMembership.personasTeam.join(', ')}</p>
              )}
            </div>
          </div>
        ) : (
          <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-4 text-sm text-slate-300">
            Tu cuenta aún no tiene una membresía individual ligada; puedes explorar las rutinas disponibles y registrar tus visitas hoy.
          </div>
        )}

        {/* Register Today's Visit */}
        <form
          onSubmit={handleCheckInVisit}
          className="bg-slate-900/80 border border-cyan-500/30 rounded-2xl p-5 space-y-3"
        >
          <div className="flex items-center gap-2 text-cyan-300 font-bold text-sm">
            <CalendarCheck className="w-5 h-5" /> Registrar mi visita y rutina de hoy
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <select
              value={vRutinaId}
              onChange={(e) => setVRutinaId(e.target.value)}
              className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2.5 text-sm text-white"
            >
              <option value="">-- Elegir rutina realizada hoy --</option>
              {myRoutines.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.titulo} ({r.categoria})
                </option>
              ))}
            </select>
            <input
              type="text"
              value={vNotas}
              onChange={(e) => setVNotas(e.target.value)}
              placeholder="Notas o peso levantado hoy (opcional)"
              className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2.5 text-sm text-white"
            />
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold transition"
            >
              Registrar Asistencia Hoy
            </button>
          </div>
        </form>

        {/* My Routines */}
        <div className="space-y-4">
          <h3 className="text-lg font-bold text-white flex items-center gap-2">
            <Dumbbell className="w-5 h-5 text-cyan-400" /> Mis Rutinas Asignadas
          </h3>
          {myRoutines.length === 0 ? (
            <div className="bg-slate-900/70 border border-slate-800 rounded-2xl p-6 text-sm text-slate-400">
              Tu coach o administrador aún no ha publicado rutinas.
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              {myRoutines.map((r) => (
                <div key={r.id} className="bg-slate-900/80 border border-slate-800 rounded-2xl p-5 space-y-4">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h4 className="text-base font-bold text-white">{r.titulo}</h4>
                      <p className="text-xs text-cyan-300">
                        {r.categoria} · Nivel {r.nivel}
                      </p>
                      {r.descripcion && <p className="text-xs text-slate-400 mt-1">{r.descripcion}</p>}
                    </div>
                  </div>

                  {r.visualSpec && (
                    <RoutineVisualPoster
                      titulo={r.titulo}
                      categoria={r.categoria}
                      nivel={r.nivel}
                      visualSpec={r.visualSpec}
                      ejercicios={r.ejercicios}
                    />
                  )}

                  {r.imagenes.length > 0 && (
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      {r.imagenes.map((imgUrl, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => setPreviewImg(buildApiUrl(imgUrl))}
                          className="rounded-xl overflow-hidden border border-slate-700 hover:border-cyan-400 transition"
                        >
                          <img
                            src={buildApiUrl(imgUrl)}
                            alt={`${r.titulo} ${idx + 1}`}
                            className="w-full h-28 object-cover"
                          />
                        </button>
                      ))}
                    </div>
                  )}

                  <div className="space-y-2">
                    {r.ejercicios.map((ex, i) => (
                      <div
                        key={i}
                        className="flex items-center justify-between bg-slate-950/70 border border-slate-800 rounded-xl px-3 py-2 text-xs"
                      >
                        <div>
                          <p className="font-bold text-white">{ex.nombre}</p>
                          <p className="text-slate-400">{ex.grupoMuscular}</p>
                        </div>
                        <div className="text-right">
                          <p className="font-bold text-cyan-300">
                            {ex.series} x {ex.repeticiones}
                          </p>
                          <p className="text-slate-500">Descanso: {ex.descanso}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Visit History */}
        <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-5 space-y-3">
          <h3 className="text-sm font-bold text-white flex items-center gap-2">
            <Clock className="w-4 h-4 text-emerald-400" /> Historial de Mis Visitas ({visits.length})
          </h3>
          {visits.length === 0 ? (
            <p className="text-xs text-slate-400">Aún no registras asistencias.</p>
          ) : (
            <div className="space-y-2 max-h-60 overflow-y-auto">
              {visits.map((v) => (
                <div
                  key={v.id}
                  className="flex flex-wrap items-center justify-between gap-2 bg-slate-950/60 border border-slate-800 rounded-xl px-3 py-2 text-xs"
                >
                  <div>
                    <span className="font-bold text-white">{v.fecha}</span> ·{' '}
                    <span className="text-slate-400">{v.hora}</span>
                  </div>
                  <div className="text-cyan-300 font-semibold">{v.rutinaTitulo || 'Entrenamiento'}</div>
                  {v.notas && <div className="text-slate-400 w-full sm:w-auto">{v.notas}</div>}
                </div>
              ))}
            </div>
          )}
        </div>

        {renderApkCard(true)}

        {previewImg && (
          <div
            onClick={() => setPreviewImg(null)}
            className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4"
          >
            <img src={previewImg} alt="Vista previa rutina" className="max-h-[90vh] max-w-full rounded-2xl shadow-2xl" />
          </div>
        )}
      </div>
    );
  }

  // =========================================================
  // ADMIN / OWNER / COACH FULL MANAGEMENT VIEW
  // =========================================================
  return (
    <div className="space-y-5">
      {/* Header & Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-900/80 border border-slate-800 rounded-2xl p-4">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-cyan-500/20 border border-cyan-500/40 flex items-center justify-center text-cyan-300">
            <Dumbbell className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-white">Gimnasio · Control Integral</h2>
            <p className="text-xs text-slate-400">
              Membresías (meses/años), promociones team y multipagos, rutinas con IA, visitas y APK para socios.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {[
            { id: 'socios' as const, label: 'Socios y Membresías', icon: <Users className="w-4 h-4" /> },
            { id: 'promos' as const, label: 'Promociones', icon: <Tag className="w-4 h-4" /> },
            { id: 'rutinas' as const, label: 'Rutinas e Imágenes IA', icon: <Sparkles className="w-4 h-4" /> },
            { id: 'visitas' as const, label: 'Visitas del Día', icon: <CalendarCheck className="w-4 h-4" /> },
            { id: 'apk' as const, label: 'APK Android', icon: <Smartphone className="w-4 h-4" /> },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold transition ${
                activeTab === t.id
                  ? 'bg-cyan-600 text-white shadow'
                  : 'bg-slate-800/80 text-slate-300 hover:bg-slate-700'
              }`}
            >
              {t.icon} {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* TAB 1: SOCIOS Y MEMBRESÍAS */}
      {activeTab === 'socios' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          <form
            onSubmit={handleSaveMember}
            className="xl:col-span-5 bg-slate-900/80 border border-slate-800 rounded-2xl p-5 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">
                {editingMemberId ? 'Editar Membresía' : 'Nueva Membresía / Inscripción'}
              </h3>
              {editingMemberId && (
                <button
                  type="button"
                  onClick={resetMemberForm}
                  className="text-xs text-slate-400 hover:text-white"
                >
                  Cancelar edición
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="text-[11px] text-slate-400 block mb-1">Nombre del Socio / Titular *</label>
                <input
                  type="text"
                  required
                  value={mNombre}
                  onChange={(e) => setMNombre(e.target.value)}
                  placeholder="Ej. Carlos Mendoza"
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
                />
              </div>
              <div>
                <label className="text-[11px] text-slate-400 block mb-1">Usuario ERP / App APK (opcional)</label>
                <select
                  value={mUsuario}
                  onChange={(e) => setMUsuario(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
                >
                  <option value="">-- Sin usuario ligado --</option>
                  {clientUsersList.map((u) => (
                    <option key={u.nombre} value={u.nombre}>
                      {u.nombre} {u.correo ? `(${u.correo})` : ''}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-[11px] text-slate-400 block mb-1">Teléfono</label>
                <input
                  type="text"
                  value={mTel}
                  onChange={(e) => setMTel(e.target.value)}
                  placeholder="10 dígitos"
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
                />
              </div>
              <div>
                <label className="text-[11px] text-slate-400 block mb-1">Correo / Gmail</label>
                <input
                  type="email"
                  value={mCorreo}
                  onChange={(e) => setMCorreo(e.target.value)}
                  placeholder="socio@gmail.com"
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="text-[11px] text-slate-400 block mb-1">Coach / Entrenador Asignado</label>
                <select
                  value={mCoach}
                  onChange={(e) => setMCoach(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
                >
                  <option value="">-- Dueño / General --</option>
                  {coachesList.map((c) => (
                    <option key={c.nombre} value={c.nombre}>
                      {c.nombre}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-[11px] text-slate-400 block mb-1">Aplicar Promoción</label>
                <select
                  value={mPromoId}
                  onChange={(e) => handleApplyPromoToMember(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
                >
                  <option value="">-- Tarifa normal --</option>
                  {promos.filter((p) => p.activa).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.nombre} ({p.tipo === 'team' ? `Team ${p.personasIncluidas}p` : `$${p.precioPromocional}`})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Flexible dates & terms */}
            <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-3 space-y-2.5">
              <div className="flex flex-wrap gap-2">
                {(['Mensual', 'Anual', 'Personalizado'] as const).map((pt) => (
                  <button
                    key={pt}
                    type="button"
                    onClick={() => {
                      setMPlanTipo(pt);
                      if (pt === 'Mensual') {
                        setMMeses(1);
                        setMAnios(0);
                      } else if (pt === 'Anual') {
                        setMMeses(0);
                        setMAnios(1);
                      }
                    }}
                    className={`px-3 py-1 rounded-lg text-xs font-bold ${
                      mPlanTipo === pt ? 'bg-cyan-600 text-white' : 'bg-slate-800 text-slate-300'
                    }`}
                  >
                    {pt}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="text-[11px] text-slate-400 block mb-1">Fecha Inicio</label>
                  <input
                    type="date"
                    value={mInicio}
                    onChange={(e) => setMInicio(e.target.value)}
                    className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-slate-400 block mb-1">Meses</label>
                  <input
                    type="number"
                    min={0}
                    max={60}
                    value={mMeses}
                    onChange={(e) => setMMeses(Math.max(0, Number(e.target.value)))}
                    className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-slate-400 block mb-1">Años</label>
                  <input
                    type="number"
                    min={0}
                    max={20}
                    value={mAnios}
                    onChange={(e) => setMAnios(Math.max(0, Number(e.target.value)))}
                    className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-white"
                  />
                </div>
              </div>
              <p className="text-[11px] text-emerald-400 font-semibold">
                Vencimiento calculado: {previewEndDate}
              </p>
            </div>

            <div>
              <label className="text-[11px] text-slate-400 block mb-1">
                Integrantes de Team (opcional, separados por coma para pago grupal)
              </label>
              <input
                type="text"
                value={mTeamText}
                onChange={(e) => setMTeamText(e.target.value)}
                placeholder="Ej. Ana López, Luis Pérez"
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
              />
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="text-[11px] text-slate-400 block mb-1">Costo Total ($)</label>
                <input
                  type="number"
                  min={0}
                  value={mMontoTotal}
                  onChange={(e) => setMMontoTotal(Number(e.target.value))}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-2.5 py-2 text-xs text-white"
                />
              </div>
              {!editingMemberId && (
                <>
                  <div>
                    <label className="text-[11px] text-slate-400 block mb-1">Pago Inicial ($)</label>
                    <input
                      type="number"
                      min={0}
                      value={mPagoInicial}
                      onChange={(e) => setMPagoInicial(Number(e.target.value))}
                      className="w-full bg-slate-950 border border-slate-700 rounded-xl px-2.5 py-2 text-xs text-white"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-400 block mb-1">Método</label>
                    <select
                      value={mMetodo}
                      onChange={(e) => setMMetodo(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-700 rounded-xl px-2 py-2 text-xs text-white"
                    >
                      <option>Efectivo</option>
                      <option>Tarjeta</option>
                      <option>Transferencia</option>
                    </select>
                  </div>
                </>
              )}
            </div>

            {routines.length > 0 && (
              <div>
                <label className="text-[11px] text-slate-400 block mb-1">Rutinas asignadas al socio</label>
                <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto p-2 bg-slate-950 rounded-xl border border-slate-800">
                  {routines.map((r) => {
                    const checked = mRutinaIds.includes(r.id);
                    return (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() =>
                          setMRutinaIds((prev) =>
                            checked ? prev.filter((id) => id !== r.id) : [...prev, r.id]
                          )
                        }
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition ${
                          checked
                            ? 'bg-cyan-600/30 border-cyan-400 text-cyan-200'
                            : 'bg-slate-900 border-slate-700 text-slate-400'
                        }`}
                      >
                        {r.titulo}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              className="w-full py-2.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold shadow-lg transition"
            >
              {editingMemberId ? 'Guardar Cambios' : 'Registrar Membresía y Cobrar'}
            </button>
          </form>

          {/* Members List */}
          <div className="xl:col-span-7 space-y-3">
            {members.length === 0 ? (
              <div className="bg-slate-900/70 border border-slate-800 rounded-2xl p-8 text-center text-sm text-slate-400">
                No hay socios registrados todavía. Crea el primero desde el formulario.
              </div>
            ) : (
              members.map((m) => {
                const expired = m.fechaVencimiento < todayIso();
                const saldo = Math.max(0, m.montoTotal - m.montoPagado);
                return (
                  <div
                    key={m.id}
                    className="bg-slate-900/80 border border-slate-800 rounded-2xl p-4 space-y-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <h4 className="text-sm font-bold text-white">{m.nombre}</h4>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              expired
                                ? 'bg-rose-500/20 text-rose-300'
                                : 'bg-emerald-500/20 text-emerald-300'
                            }`}
                          >
                            {expired ? 'Vencida' : 'Vigente'} · {m.planTipo}
                          </span>
                          {m.promocionNombre && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/20 text-amber-300">
                              {m.promocionNombre}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-400 mt-1">
                          Inicio: {m.fechaInicio} · Vence: <strong className="text-white">{m.fechaVencimiento}</strong> · Coach:{' '}
                          <strong className="text-cyan-300">{m.coachAsignado || 'General'}</strong>
                          {m.usuarioVinculado ? ` · Usuario APK: @${m.usuarioVinculado}` : ''}
                        </p>
                        {m.personasTeam.length > 0 && (
                          <p className="text-xs text-slate-300 mt-1">Team: {m.personasTeam.join(', ')}</p>
                        )}
                      </div>
                      <div className="text-right">
                        <p className="text-xs text-slate-400">Pagado / Total</p>
                        <p className="text-sm font-bold text-white">
                          ${m.montoPagado.toFixed(2)} / ${m.montoTotal.toFixed(2)}
                        </p>
                        {saldo > 0 && (
                          <p className="text-[11px] font-bold text-amber-400">Resta: ${saldo.toFixed(2)}</p>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800/80">
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setPayMember(m);
                            setAbonoMonto(saldo > 0 ? saldo : 500);
                            setAbonoConcepto(saldo > 0 ? 'Abono / Parcialidad' : 'Renovación mensualidad');
                          }}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-emerald-300 text-xs font-bold"
                        >
                          <CreditCard className="w-3.5 h-3.5" /> Registrar Pago / Renovar
                        </button>
                        <button
                          type="button"
                          onClick={() => handleEditMember(m)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold"
                        >
                          <Edit3 className="w-3.5 h-3.5" /> Editar
                        </button>
                        {m.usuarioVinculado && (
                          <button
                            type="button"
                            onClick={() => onOpenCoachChat(m.usuarioVinculado!)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-cyan-600/20 hover:bg-cyan-600/30 border border-cyan-500/40 text-cyan-300 text-xs font-semibold"
                          >
                            <MessageCircle className="w-3.5 h-3.5" /> Chat
                          </button>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDeleteMember(m.id)}
                        className="p-1.5 rounded-lg text-rose-400 hover:bg-rose-500/20"
                        title="Eliminar socio"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* Installment / Renewal Modal */}
      {payMember && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <form
            onSubmit={handleRecordInstallment}
            className="w-full max-w-md bg-slate-900 border border-slate-700 rounded-2xl p-5 space-y-3 shadow-2xl"
          >
            <h3 className="text-base font-bold text-white">Registrar Pago · {payMember.nombre}</h3>
            <p className="text-xs text-slate-400">
              Vencimiento actual: {payMember.fechaVencimiento} · Pagado: ${payMember.montoPagado.toFixed(2)} / $
              {payMember.montoTotal.toFixed(2)}
            </p>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="text-[11px] text-slate-400 block mb-1">Monto a cobrar ($)</label>
                <input
                  type="number"
                  min={1}
                  step="0.01"
                  required
                  value={abonoMonto}
                  onChange={(e) => setAbonoMonto(Number(e.target.value))}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
                />
              </div>
              <div>
                <label className="text-[11px] text-slate-400 block mb-1">Método</label>
                <select
                  value={abonoMetodo}
                  onChange={(e) => setAbonoMetodo(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
                >
                  <option>Efectivo</option>
                  <option>Tarjeta</option>
                  <option>Transferencia</option>
                </select>
              </div>
            </div>
            <div>
              <label className="text-[11px] text-slate-400 block mb-1">Concepto</label>
              <input
                type="text"
                value={abonoConcepto}
                onChange={(e) => setAbonoConcepto(e.target.value)}
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
              />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="text-[11px] text-slate-400 block mb-1">Extender Meses (+)</label>
                <input
                  type="number"
                  min={0}
                  max={60}
                  value={abonoMesesExtra}
                  onChange={(e) => setAbonoMesesExtra(Number(e.target.value))}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
                />
              </div>
              <div>
                <label className="text-[11px] text-slate-400 block mb-1">Extender Años (+)</label>
                <input
                  type="number"
                  min={0}
                  max={20}
                  value={abonoAniosExtra}
                  onChange={(e) => setAbonoAniosExtra(Number(e.target.value))}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPayMember(null)}
                className="px-4 py-2 rounded-xl bg-slate-800 text-xs text-slate-300 font-semibold"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs text-white font-bold"
              >
                Cobrar y Guardar en Caja
              </button>
            </div>
          </form>
        </div>
      )}

      {/* TAB 2: PROMOCIONES */}
      {activeTab === 'promos' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {isAdmin && (
            <form
              onSubmit={handleSavePromo}
              className="lg:col-span-5 bg-slate-900/80 border border-slate-800 rounded-2xl p-5 space-y-3"
            >
              <h3 className="text-sm font-bold text-white">Crear Promoción de Pago / Team</h3>
              <div>
                <label className="text-[11px] text-slate-400 block mb-1">Nombre de la Promoción *</label>
                <input
                  type="text"
                  required
                  value={pNombre}
                  onChange={(e) => setPNombre(e.target.value)}
                  placeholder="Ej. Team 3 Amigos / 2 Pagos Semestral"
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
                />
              </div>
              <div>
                <label className="text-[11px] text-slate-400 block mb-1">Modalidad</label>
                <select
                  value={pTipo}
                  onChange={(e) => setPTipo(e.target.value as typeof pTipo)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
                >
                  <option value="team">Pago por Team (múltiples personas)</option>
                  <option value="multi_pago">Múltiples pagos / Parcialidades</option>
                  <option value="descuento_plazo">Descuento por varios meses o años</option>
                  <option value="general">Promoción general</option>
                </select>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="text-[11px] text-slate-400 block mb-1">Personas</label>
                  <input
                    type="number"
                    min={1}
                    value={pPersonas}
                    onChange={(e) => setPPersonas(Number(e.target.value))}
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-2.5 py-2 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-slate-400 block mb-1">Meses</label>
                  <input
                    type="number"
                    min={0}
                    value={pMeses}
                    onChange={(e) => setPMeses(Number(e.target.value))}
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-2.5 py-2 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-slate-400 block mb-1">Años</label>
                  <input
                    type="number"
                    min={0}
                    value={pAnios}
                    onChange={(e) => setPAnios(Number(e.target.value))}
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-2.5 py-2 text-xs text-white"
                  />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="text-[11px] text-slate-400 block mb-1">Precio Promo ($)</label>
                  <input
                    type="number"
                    min={0}
                    value={pPrecio}
                    onChange={(e) => setPPrecio(Number(e.target.value))}
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-2.5 py-2 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-slate-400 block mb-1">Núm. Pagos</label>
                  <input
                    type="number"
                    min={1}
                    value={pNumPagos}
                    onChange={(e) => setPNumPagos(Number(e.target.value))}
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-2.5 py-2 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-slate-400 block mb-1">Desc. (%)</label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={pDescPct}
                    onChange={(e) => setPDescPct(Number(e.target.value))}
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-2.5 py-2 text-xs text-white"
                  />
                </div>
              </div>
              <textarea
                rows={2}
                value={pDesc}
                onChange={(e) => setPDesc(e.target.value)}
                placeholder="Condiciones de la promoción..."
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
              />
              <button
                type="submit"
                disabled={busy}
                className="w-full py-2.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold"
              >
                Publicar Promoción
              </button>
            </form>
          )}

          <div className={`${isAdmin ? 'lg:col-span-7' : 'lg:col-span-12'} grid grid-cols-1 md:grid-cols-2 gap-3`}>
            {promos.length === 0 ? (
              <div className="col-span-full bg-slate-900/70 border border-slate-800 rounded-2xl p-6 text-center text-sm text-slate-400">
                No hay promociones configuradas. El dueño puede crear paquetes por Team o en múltiples pagos.
              </div>
            ) : (
              promos.map((p) => (
                <div key={p.id} className="bg-slate-900/80 border border-slate-800 rounded-2xl p-4 space-y-2">
                  <div className="flex items-start justify-between">
                    <div>
                      <h4 className="text-sm font-bold text-white">{p.nombre}</h4>
                      <span className="text-[11px] font-semibold text-amber-300 uppercase">{p.tipo}</span>
                    </div>
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => handleDeletePromo(p.id)}
                        className="p-1 rounded-lg text-rose-400 hover:bg-rose-500/20"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                  <div className="text-xs text-slate-300 space-y-0.5">
                    <p>Precio: <strong className="text-emerald-400">${p.precioPromocional}</strong> · Hasta {p.numeroPagosPermitidos} pago(s)</p>
                    <p>Incluye: {p.personasIncluidas} persona(s) · {p.mesesIncluidos} mes(es) / {p.aniosIncluidos} año(s)</p>
                    {p.descuentoPorcentaje > 0 && <p>Descuento: {p.descuentoPorcentaje}%</p>}
                    {p.descripcion && <p className="text-slate-400 pt-1">{p.descripcion}</p>}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* TAB 3: RUTINAS E IMÁGENES IA */}
      {activeTab === 'rutinas' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          <form
            onSubmit={handleSaveRoutine}
            className="xl:col-span-6 bg-slate-900/80 border border-slate-800 rounded-2xl p-5 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">
                {rEditId ? 'Editar Rutina' : 'Crear Rutina Manual + Lámina Visual IA'}
              </h3>
              {rEditId && (
                <button type="button" onClick={resetRoutineForm} className="text-xs text-slate-400 hover:text-white">
                  Nueva rutina
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div className="sm:col-span-2">
                <label className="text-[11px] text-slate-400 block mb-1">Título de la Rutina *</label>
                <input
                  type="text"
                  required
                  value={rTitulo}
                  onChange={(e) => setRTitulo(e.target.value)}
                  placeholder="Ej. Pecho y Tríceps Hipertrofia"
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
                />
              </div>
              <div>
                <label className="text-[11px] text-slate-400 block mb-1">Nivel</label>
                <select
                  value={rNivel}
                  onChange={(e) => setRNivel(e.target.value as typeof rNivel)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
                >
                  <option>Principiante</option>
                  <option>Intermedio</option>
                  <option>Avanzado</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="text-[11px] text-slate-400 block mb-1">Enfoque / Categoría</label>
                <input
                  type="text"
                  value={rCategoria}
                  onChange={(e) => setRCategoria(e.target.value)}
                  placeholder="Ej. Pierna, Pecho, Cardio HIIT"
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
                />
              </div>
              <div>
                <label className="text-[11px] text-slate-400 block mb-1">Descripción / Objetivo</label>
                <input
                  type="text"
                  value={rDesc}
                  onChange={(e) => setRDesc(e.target.value)}
                  placeholder="Notas generales para el socio"
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
                />
              </div>
            </div>

            {/* AI Visual & Manual Image Controls */}
            <div className="bg-slate-950/70 border border-cyan-500/30 rounded-xl p-3 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-cyan-300 flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4" /> Presentación Visual para Socios
                </span>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={aiGenerating}
                    onClick={handleGenerateVisualAI}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-gradient-to-r from-cyan-600 to-indigo-600 hover:from-cyan-500 hover:to-indigo-500 text-white text-xs font-bold"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    {aiGenerating ? 'Generando...' : 'Generar Imagen/Lámina con IA'}
                  </button>
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold cursor-pointer">
                    <ImageIcon className="w-3.5 h-3.5" /> Subir Foto
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) handleUploadRoutineImage(f);
                      }}
                    />
                  </label>
                </div>
              </div>

              {rVisualSpec && (
                <div className="space-y-2">
                  <RoutineVisualPoster
                    svgRef={posterSvgRef}
                    titulo={rTitulo || 'Rutina de Gimnasio'}
                    categoria={rCategoria}
                    nivel={rNivel}
                    visualSpec={rVisualSpec}
                    ejercicios={rEjercicios.filter((x) => x.nombre.trim())}
                  />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleSavePosterAsImage}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold"
                  >
                    <Download className="w-3.5 h-3.5" /> Guardar Lámina como Imagen PNG
                  </button>
                </div>
              )}

              {rImagenes.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {rImagenes.map((url, idx) => (
                    <div key={idx} className="relative group">
                      <img
                        src={buildApiUrl(url)}
                        alt="Rutina"
                        className="w-20 h-16 object-cover rounded-lg border border-slate-700"
                      />
                      <button
                        type="button"
                        onClick={() => setRImagenes((prev) => prev.filter((_, i) => i !== idx))}
                        className="absolute -top-1.5 -right-1.5 bg-rose-600 text-white rounded-full w-5 h-5 text-[10px] font-bold"
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Exercises list */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-slate-300">Ejercicios de la Rutina</label>
                <button
                  type="button"
                  onClick={() => setREjercicios((prev) => [...prev, { ...EMPTY_EXERCISE }])}
                  className="inline-flex items-center gap-1 text-xs text-cyan-400 hover:text-cyan-300 font-bold"
                >
                  <Plus className="w-3.5 h-3.5" /> Agregar ejercicio
                </button>
              </div>
              {rEjercicios.map((ex, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-1.5 bg-slate-950/60 p-2 rounded-xl border border-slate-800">
                  <input
                    type="text"
                    value={ex.nombre}
                    onChange={(e) => {
                      const next = [...rEjercicios];
                      next[idx] = { ...ex, nombre: e.target.value };
                      setREjercicios(next);
                    }}
                    placeholder="Ejercicio"
                    className="col-span-4 bg-slate-900 border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-white"
                  />
                  <input
                    type="text"
                    value={ex.grupoMuscular}
                    onChange={(e) => {
                      const next = [...rEjercicios];
                      next[idx] = { ...ex, grupoMuscular: e.target.value };
                      setREjercicios(next);
                    }}
                    placeholder="Músculo"
                    className="col-span-3 bg-slate-900 border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-white"
                  />
                  <input
                    type="text"
                    value={ex.series}
                    onChange={(e) => {
                      const next = [...rEjercicios];
                      next[idx] = { ...ex, series: e.target.value };
                      setREjercicios(next);
                    }}
                    placeholder="Series"
                    className="col-span-2 bg-slate-900 border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-white"
                  />
                  <input
                    type="text"
                    value={ex.repeticiones}
                    onChange={(e) => {
                      const next = [...rEjercicios];
                      next[idx] = { ...ex, repeticiones: e.target.value };
                      setREjercicios(next);
                    }}
                    placeholder="Reps"
                    className="col-span-2 bg-slate-900 border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-white"
                  />
                  <button
                    type="button"
                    onClick={() => setREjercicios((prev) => prev.filter((_, i) => i !== idx))}
                    className="col-span-1 flex items-center justify-center text-rose-400 hover:text-rose-300"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>

            <button
              type="submit"
              disabled={busy}
              className="w-full py-2.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold"
            >
              {rEditId ? 'Actualizar Rutina' : 'Guardar Rutina'}
            </button>
          </form>

          {/* Existing routines */}
          <div className="xl:col-span-6 space-y-3">
            {routines.length === 0 ? (
              <div className="bg-slate-900/70 border border-slate-800 rounded-2xl p-8 text-center text-sm text-slate-400">
                Crea rutinas manuales y genera láminas visuales con IA para presentarlas a tus socios.
              </div>
            ) : (
              routines.map((r) => (
                <div key={r.id} className="bg-slate-900/80 border border-slate-800 rounded-2xl p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h4 className="text-sm font-bold text-white">{r.titulo}</h4>
                      <p className="text-xs text-cyan-300">
                        {r.categoria} · {r.nivel} · {r.ejercicios.length} ejercicio(s)
                      </p>
                    </div>
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleEditRoutine(r)}
                        className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 font-semibold"
                      >
                        Editar
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteRoutine(r.id)}
                        className="p-1.5 rounded-lg text-rose-400 hover:bg-rose-500/20"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                  {r.visualSpec && (
                    <RoutineVisualPoster
                      titulo={r.titulo}
                      categoria={r.categoria}
                      nivel={r.nivel}
                      visualSpec={r.visualSpec}
                      ejercicios={r.ejercicios}
                    />
                  )}
                  {r.imagenes.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {r.imagenes.map((u, idx) => (
                        <img
                          key={idx}
                          src={buildApiUrl(u)}
                          alt={r.titulo}
                          onClick={() => setPreviewImg(buildApiUrl(u))}
                          className="w-24 h-16 object-cover rounded-lg border border-slate-700 cursor-pointer"
                        />
                      ))}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* TAB 4: VISITAS DEL DÍA */}
      {activeTab === 'visitas' && (
        <div className="space-y-4">
          <form
            onSubmit={handleCheckInVisit}
            className="bg-slate-900/80 border border-slate-800 rounded-2xl p-4 grid grid-cols-1 md:grid-cols-4 gap-3"
          >
            <select
              value={vMemberId}
              onChange={(e) => setVMemberId(e.target.value)}
              className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
            >
              <option value="">-- Socio / Visitante --</option>
              {members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.nombre}
                </option>
              ))}
            </select>
            <select
              value={vRutinaId}
              onChange={(e) => setVRutinaId(e.target.value)}
              className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
            >
              <option value="">-- Rutina del día --</option>
              {routines.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.titulo}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={vNotas}
              onChange={(e) => setVNotas(e.target.value)}
              placeholder="Notas de entrada / observación"
              className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
            />
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center justify-center gap-1.5"
            >
              <CheckCircle2 className="w-4 h-4" /> Registrar Visita
            </button>
          </form>

          <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-4 space-y-2">
            <h3 className="text-sm font-bold text-white">Registro de Asistencias ({visits.length})</h3>
            {visits.length === 0 ? (
              <p className="text-xs text-slate-400">Sin visitas registradas.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="text-slate-400 border-b border-slate-800">
                    <tr>
                      <th className="py-2 pr-3">Fecha / Hora</th>
                      <th className="py-2 pr-3">Socio</th>
                      <th className="py-2 pr-3">Rutina</th>
                      <th className="py-2 pr-3">Notas</th>
                      <th className="py-2">Registró</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {visits.map((v) => (
                      <tr key={v.id}>
                        <td className="py-2 pr-3 text-slate-300">
                          {v.fecha} · {v.hora}
                        </td>
                        <td className="py-2 pr-3 font-bold text-white">{v.memberName}</td>
                        <td className="py-2 pr-3 text-cyan-300">{v.rutinaTitulo || 'Libre'}</td>
                        <td className="py-2 pr-3 text-slate-400">{v.notas || '-'}</td>
                        <td className="py-2 text-slate-400">{v.registradoPor}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 5: APK ANDROID GIMNASIO */}
      {activeTab === 'apk' && (
        <div className="space-y-4">
          {renderApkCard(false)}
          <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-5 flex items-start gap-3">
            <ShieldCheck className="w-5 h-5 text-cyan-400 shrink-0 mt-0.5" />
            <div className="text-xs text-slate-300 space-y-1">
              <p className="font-bold text-white">Comportamiento automático por usuario en la APK</p>
              <p>
                • Si inicia sesión un <strong>Administrador o Dueño</strong> (o cuenta Google administradora), la app desbloquea el <strong>ERP completo</strong> (POS, Caja, Contabilidad, Administración y Gimnasio).
              </p>
              <p>
                • Si inicia sesión un <strong>Socio / Cliente de Gimnasio</strong>, entra directo a su portal personal con sus rutinas, láminas visuales, registro de visitas y chat directo con su coach asignado o dueño.
              </p>
            </div>
          </div>
        </div>
      )}

      {previewImg && (
        <div
          onClick={() => setPreviewImg(null)}
          className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4"
        >
          <img src={previewImg} alt="Vista previa" className="max-h-[90vh] max-w-full rounded-2xl shadow-2xl" />
        </div>
      )}
    </div>
  );
};
