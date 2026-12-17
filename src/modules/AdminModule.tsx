import React, { useEffect, useState } from 'react';
import {
  Activity,
  Bell,
  Building2,
  CalendarClock,
  CheckCircle2,
  Copy,
  Dumbbell,
  Edit3,
  KeyRound,
  Mail,
  Palette,
  PauseCircle,
  Plus,
  Shield,
  Store,
  Trash2,
  Upload,
  UserPlus,
  Users,
  Utensils,
  Volume2,
} from 'lucide-react';
import { apiRequest, buildUploadUrl, uploadFile } from '../lib/api';
import { syncSubscriptionToCloud } from '../lib/cloudMirror';
import {
  DEFAULT_ALERT_SOUND_ID,
  DEFAULT_CALENDAR_SOUND_ID,
  DEFAULT_CHAT_SOUND_ID,
  DEFAULT_NOTIF_DURATION_SEC,
  SOUND_CATALOG,
  playCatalogSound,
  readAudioFileAsDataUrl,
} from '../lib/soundCatalog';
import type {
  AuditEntry,
  CompanyRentConfig,
  CustomSoundEntry,
  ModulePermissions,
  PublicCompany,
  PublicUser,
  RentActivityMode,
  SystemConfig,
  UserPreferences,
  UserRole,
} from '../types/erp';

interface AdminModuleProps {
  company: PublicCompany;
  user: PublicUser;
  sys: SystemConfig;
  auditoria: AuditEntry[];
  onSavePrefs?: (prefs: UserPreferences) => Promise<void>;
  onCompanyUpdated: (partial: Partial<PublicCompany>) => void;
  notify: (title: string, msg: string) => void;
}

const DEFAULT_MODS: ModulePermissions = {
  archivos: true,
  punto_venta: true,
  restaurante: true,
  gimnasio: false,
  contabilidad: false,
  configuracion: false,
  ventas: true,
  inventario_compras: false,
  restaurante_meseros: true,
  restaurante_cocina: false,
  restaurante_caja: true,
  gimnasio_coach: false,
  gimnasio_cliente: false,
};

export const AdminModule: React.FC<AdminModuleProps> = ({
  company,
  user,
  sys,
  auditoria,
  onSavePrefs,
  onCompanyUpdated,
  notify,
}) => {
  const isMasterCreator = company.id === 'master' && user.role === 'creador';
  const isCkriecsSuperAdmin =
    isMasterCreator &&
    ['ckriecss@gmail.com', 'ckriecs@gmail.com'].includes(user.correo?.trim().toLowerCase() || '');

  const allowPos = Boolean(company.modulos?.punto_venta);
  const allowRest = Boolean(company.modulos?.restaurante);
  const allowGym = Boolean(company.modulos?.gimnasio || company.renta?.gimnasio?.activa);
  const companyRentMode: RentActivityMode =
    company.renta?.modo ||
    (allowPos && allowRest && allowGym
      ? 'personalizada'
      : allowPos && allowRest
      ? 'ambas'
      : allowGym && !allowPos && !allowRest
      ? 'gimnasio'
      : allowRest
      ? 'restaurante'
      : 'tienda');

  // Users CRUD
  const [usersList, setUsersList] = useState<PublicUser[]>([]);
  const [uEditId, setUEditId] = useState('');
  const [uName, setUName] = useState('');
  const [uEmail, setUEmail] = useState('');
  const [uPass, setUPass] = useState('');
  const [uRole, setURole] = useState<UserRole>('usuario/ventas');
  const [uPhone, setUPhone] = useState('');
  const [uAddress, setUAddress] = useState('');
  const [uMods, setUMods] = useState<ModulePermissions>(() => ({
    ...DEFAULT_MODS,
    punto_venta: allowPos,
    ventas: allowPos,
    inventario_compras: false,
    restaurante: allowRest,
    restaurante_meseros: allowRest,
    restaurante_cocina: false,
    restaurante_caja: allowRest,
    gimnasio: allowGym,
    gimnasio_coach: allowGym,
    gimnasio_cliente: false,
  }));

  // Notification Duration & 20-Sound Catalog Configuration
  const [notifDuration, setNotifDuration] = useState<number>(
    user.prefs?.notif_duration ?? DEFAULT_NOTIF_DURATION_SEC
  );
  const [alertSound, setAlertSound] = useState<string>(
    user.prefs?.alert_sound || DEFAULT_ALERT_SOUND_ID
  );
  const [calendarSound, setCalendarSound] = useState<string>(
    user.prefs?.calendar_sound || DEFAULT_CALENDAR_SOUND_ID
  );
  const [chatSound, setChatSound] = useState<string>(
    user.prefs?.chat_sound || DEFAULT_CHAT_SOUND_ID
  );
  const [customSounds, setCustomSounds] = useState<Record<string, CustomSoundEntry>>(
    user.prefs?.custom_sounds || {}
  );
  const [savingSounds, setSavingSounds] = useState(false);

  // Branding & Sys Config
  const [colorBg, setColorBg] = useState(sys.color_bg || '#0f172a');
  const [colorPanel, setColorPanel] = useState(sys.color_panel || '#1e293b');
  const [colorAccent, setColorAccent] = useState(sys.color_accent || '#2563eb');
  const [cleanHour, setCleanHour] = useState(sys.hora_limpieza || '23:59');

  // Internal renewal key
  const [renewKey, setRenewKey] = useState('');

  // Master SuperAdmin: Keys & Companies & Subscriptions
  const [masterCompanies, setMasterCompanies] = useState<PublicCompany[]>([]);
  const [customSubDays, setCustomSubDays] = useState<Record<string, string>>({});
  const [customSubDate, setCustomSubDate] = useState<Record<string, string>>({});
  const [keyEmail, setKeyEmail] = useState('');
  const [keyMonths, setKeyMonths] = useState('1');
  const [generatedKey, setGeneratedKey] = useState('');

  const [compEditId, setCompEditId] = useState('');
  const [compName, setCompName] = useState('');
  const [compRfc, setCompRfc] = useState('');
  const [compEmail, setCompEmail] = useState('');
  const [compPass, setCompPass] = useState('');
  const [compStorageMb, setCompStorageMb] = useState('500');
  const [compExpiry, setCompExpiry] = useState('2027-12-31');
  const [compRentMode, setCompRentMode] = useState<RentActivityMode>('ambas');
  const [compTiendaMonto, setCompTiendaMonto] = useState('499');
  const [compTiendaPagado, setCompTiendaPagado] = useState(true);
  const [compRestMonto, setCompRestMonto] = useState('499');
  const [compRestPagado, setCompRestPagado] = useState(true);
  const [compGymActiva, setCompGymActiva] = useState(false);
  const [compGymMonto, setCompGymMonto] = useState('499');
  const [compGymPagado, setCompGymPagado] = useState(true);
  const [compMods, setCompMods] = useState<ModulePermissions>({
    archivos: true,
    punto_venta: true,
    restaurante: true,
    gimnasio: false,
    contabilidad: true,
    configuracion: true,
  });

  // Audit filter
  const [auditSearch, setAuditSearch] = useState('');

  const loadAdminData = async () => {
    try {
      const list = await apiRequest<PublicUser[]>('/api/admin/users');
      setUsersList(list);
      if (isMasterCreator) {
        const comps = await apiRequest<PublicCompany[]>('/api/master/companies');
        setMasterCompanies(comps);
      }
    } catch {
      // Ignore initial load error
    }
  };

  useEffect(() => {
    loadAdminData();
  }, []);

  const resetUserForm = () => {
    setUEditId('');
    setUName('');
    setUEmail('');
    setUPass('');
    setURole(allowPos ? 'usuario/ventas' : 'user');
    setUPhone('');
    setUAddress('');
    setUMods({
      ...DEFAULT_MODS,
      punto_venta: allowPos,
      ventas: allowPos,
      inventario_compras: false,
      restaurante: allowRest,
      restaurante_meseros: allowRest,
      restaurante_cocina: false,
      restaurante_caja: allowRest,
      gimnasio: allowGym,
      gimnasio_coach: allowGym,
      gimnasio_cliente: false,
    });
  };

  const saveEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const updated = await apiRequest<PublicUser[]>('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify({
          idOriginal: uEditId || undefined,
          nombre: uName,
          correo: uEmail,
          password: uPass || undefined,
          role: uRole,
          telefono: uPhone,
          direccion: uAddress,
          modulos: uMods,
        }),
      });
      setUsersList(updated);
      resetUserForm();
      notify('Personal Actualizado', 'Usuario y permisos guardados correctamente.');
    } catch (err) {
      notify('Error', (err as Error).message);
    }
  };

  const handleUploadLogo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const up = await uploadFile(file);
      await apiRequest('/api/admin/system-config', {
        method: 'POST',
        body: JSON.stringify({ logo: up.filename }),
      });
      notify('Logo Actualizado', 'Se actualizó el logotipo corporativo.');
    } catch (err) {
      notify('Error', (err as Error).message);
    }
  };

  const handleUploadSeasonal = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const up = await uploadFile(file);
      await apiRequest('/api/admin/system-config', {
        method: 'POST',
        body: JSON.stringify({ fondo_estacional: up.filename }),
      });
      notify('Fondo Estacional', 'Fondo actualizado para la empresa.');
    } catch (err) {
      notify('Error', (err as Error).message);
    }
  };

  const saveBranding = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/admin/system-config', {
        method: 'POST',
        body: JSON.stringify({
          color_bg: colorBg,
          color_panel: colorPanel,
          color_accent: colorAccent,
          hora_limpieza: cleanHour,
        }),
      });
      notify('Configuración Guardada', 'Preferencias del sistema actualizadas.');
    } catch (err) {
      notify('Error', (err as Error).message);
    }
  };

  const submitInternalRenewal = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiRequest<{ vencimiento: string }>('/api/admin/renew-internal', {
        method: 'POST',
        body: JSON.stringify({ key: renewKey }),
      });
      onCompanyUpdated({ vencimiento: res.vencimiento });
      setRenewKey('');
      notify('Licencia Renovada', `Nueva vigencia hasta ${res.vencimiento}`);
    } catch (err) {
      notify('Error de Licencia', (err as Error).message);
    }
  };

  const generateMasterKey = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiRequest<{ key: string }>('/api/master/generate-key', {
        method: 'POST',
        body: JSON.stringify({ correo: keyEmail, meses: Number(keyMonths) }),
      });
      setGeneratedKey(res.key);
      notify('Key Generada', 'Licencia lista para entregar al cliente.');
    } catch (err) {
      notify('Error', (err as Error).message);
    }
  };

  const buildRentPayload = (
    modo: RentActivityMode,
    tMonto: number,
    tPagado: boolean,
    rMonto: number,
    rPagado: boolean,
    vencimiento: string,
    gActiva = false,
    gMonto = 499,
    gPagado = true
  ): CompanyRentConfig => {
    const tiendaAct = modo === 'tienda' || modo === 'ambas' || (modo === 'personalizada' && compMods.punto_venta);
    const restAct = modo === 'restaurante' || modo === 'ambas' || (modo === 'personalizada' && compMods.restaurante);
    const gymAct = modo === 'gimnasio' || gActiva;
    return {
      modo: gymAct && (tiendaAct || restAct) ? 'personalizada' : modo,
      tienda: {
        activa: tiendaAct,
        monto: tiendaAct ? tMonto : 0,
        pagado: tiendaAct ? tPagado : false,
        vencimiento,
      },
      restaurante: {
        activa: restAct,
        monto: restAct ? rMonto : 0,
        pagado: restAct ? rPagado : false,
        vencimiento,
      },
      gimnasio: {
        activa: gymAct,
        monto: gymAct ? gMonto : 0,
        pagado: gymAct ? gPagado : false,
        vencimiento,
      },
    };
  };

  const saveMasterCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const renta = buildRentPayload(
        compRentMode,
        Number(compTiendaMonto || 0),
        compTiendaPagado,
        Number(compRestMonto || 0),
        compRestPagado,
        compExpiry,
        compGymActiva || compRentMode === 'gimnasio',
        Number(compGymMonto || 0),
        compGymPagado
      );
      const updated = await apiRequest<PublicCompany[]>('/api/master/companies', {
        method: 'POST',
        body: JSON.stringify({
          id: compEditId || undefined,
          nombre: compName,
          rfc: compRfc,
          correo: compEmail,
          password: compPass || undefined,
          almacenaje: Number(compStorageMb || 0),
          vencimiento: compExpiry,
          renta,
          modulos: {
            ...compMods,
            punto_venta: renta.tienda.activa,
            restaurante: renta.restaurante.activa,
            gimnasio: Boolean(renta.gimnasio?.activa),
            gimnasio_coach: Boolean(renta.gimnasio?.activa),
          },
        }),
      });
      setMasterCompanies(updated);
      setCompEditId('');
      setCompName('');
      setCompRfc('');
      setCompEmail('');
      setCompPass('');
      notify('Empresa Guardada', 'Catálogo y modalidad de renta actualizados.');
    } catch (err) {
      notify('Error', (err as Error).message);
    }
  };

  const updateCompanySubscription = async (
    targetCompanyId: string,
    payload: {
      status?: 'activo' | 'inactivo';
      meses?: number;
      dias?: number;
      vencimiento?: string;
      plan?: string;
      renta?: CompanyRentConfig;
    }
  ) => {
    try {
      const res = await apiRequest<{ updated: PublicCompany; companies: PublicCompany[] }>(
        `/api/master/companies/${encodeURIComponent(targetCompanyId)}/subscription`,
        {
          method: 'POST',
          body: JSON.stringify(payload),
        }
      );
      setMasterCompanies(res.companies);
      void syncSubscriptionToCloud(res.updated);
      notify(
        'Suscripción Actualizada',
        `${res.updated.nombre}: ${res.updated.status === 'activo' ? 'Activa' : 'Suspendida'} · Vence ${res.updated.vencimiento}`
      );
    } catch (err) {
      notify('Error de Suscripción', (err as Error).message);
    }
  };

  const handleUploadSoundConfig = async (
    slot: 'alert' | 'calendar' | 'chat',
    file: File | undefined
  ) => {
    if (!file) return;
    try {
      const dataUrl = await readAudioFileAsDataUrl(file);
      const nextMap = {
        ...customSounds,
        [slot]: { name: file.name, filename: file.name, dataUrl },
      };
      setCustomSounds(nextMap);
      const val = `custom:${slot}`;
      if (slot === 'alert') setAlertSound(val);
      if (slot === 'calendar') setCalendarSound(val);
      if (slot === 'chat') setChatSound(val);
      playCatalogSound(val, nextMap);
      notify('Audio Cargado', `${file.name} asignado correctamente.`);
    } catch (err) {
      notify('Audio no válido', (err as Error).message);
    }
  };

  const saveSoundAndDurationConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSounds(true);
    try {
      const nextPrefs: UserPreferences = {
        ...(user.prefs || {}),
        notif_duration: notifDuration,
        alert_sound: alertSound,
        calendar_sound: calendarSound,
        chat_sound: chatSound,
        custom_sounds: customSounds,
      };
      if (onSavePrefs) {
        await onSavePrefs(nextPrefs);
      } else {
        await apiRequest('/api/preferences', {
          method: 'POST',
          body: JSON.stringify(nextPrefs),
        });
        notify('Sonidos Guardados', 'Catálogo y duración visible de alertas guardados.');
      }
      await apiRequest('/api/admin/system-config', {
        method: 'POST',
        body: JSON.stringify({
          default_notif_duration: notifDuration,
          default_alert_sound: alertSound,
          default_calendar_sound: calendarSound,
          default_chat_sound: chatSound,
        }),
      });
    } catch (err) {
      notify('Error', (err as Error).message);
    } finally {
      setSavingSounds(false);
    }
  };

  const deleteEmployee = async (targetUser: PublicUser) => {
    try {
      const updated = await apiRequest<PublicUser[]>(
        `/api/admin/users/${encodeURIComponent(targetUser.id)}`,
        { method: 'DELETE' }
      );
      setUsersList(updated);
      if (uEditId === targetUser.id) resetUserForm();
      notify('Usuario Eliminado', `${targetUser.nombre} fue removido de la empresa.`);
    } catch (err) {
      notify('Error al eliminar', (err as Error).message);
    }
  };

  return (
    <div className="space-y-6">
      {/* ==========================================
          1. PERSONAL & GMAIL + PERMISSIONS
          ========================================== */}
      <section className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 xl:col-span-5">
          <div className="mb-4 flex items-center justify-between">
            <div className="flex items-center gap-2 text-blue-600 dark:text-blue-400">
              <UserPlus className="h-5 w-5" />
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                {uEditId ? 'Editar Usuario' : 'Alta de Personal'}
              </h2>
            </div>
            {uEditId && (
              <button type="button" onClick={resetUserForm} className="text-xs font-semibold text-blue-600">
                + Nuevo
              </button>
            )}
          </div>

          <form onSubmit={saveEmployee} className="space-y-3">
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <input
                type="text"
                required
                placeholder="Usuario *"
                value={uName}
                onChange={(e) => setUName(e.target.value)}
                className="min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
              <input
                type="password"
                placeholder={uEditId ? 'Nueva contraseña (opcional)' : 'Contraseña *'}
                required={!uEditId}
                value={uPass}
                onChange={(e) => setUPass(e.target.value)}
                className="min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
            </div>

            <div className="relative">
              <Mail className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-slate-400" />
              <input
                type="email"
                placeholder="Correo Gmail (permite iniciar sesión con Gmail)"
                value={uEmail}
                onChange={(e) => setUEmail(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 pl-9 pr-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <select
                value={uRole}
                onChange={(e) => setURole(e.target.value as UserRole)}
                className="min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="usuario/ventas">Usuario / Ventas</option>
                <option value="user">Usuario General</option>
                <option value="admin">Administrador</option>
                {isMasterCreator && <option value="creador">Creador Master</option>}
              </select>
              <input
                type="text"
                placeholder="Teléfono"
                value={uPhone}
                onChange={(e) => setUPhone(e.target.value)}
                className="min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
            </div>

            <input
              type="text"
              placeholder="Dirección"
              value={uAddress}
              onChange={(e) => setUAddress(e.target.value)}
              className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
            />

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Operatividad según Renta de la Empresa
                  </span>
                  <div className="text-[11px] font-medium text-blue-600 dark:text-blue-400">
                    {companyRentMode === 'ambas'
                      ? 'Ambas Actividades Activas (Tienda POS + Restaurante)'
                      : companyRentMode === 'gimnasio'
                      ? 'Solo Gimnasio Rentado (Socios, Rutinas, Coach y APK)'
                      : companyRentMode === 'personalizada'
                      ? 'Múltiples Actividades Activas (Tienda / Rest. / Gimnasio)'
                      : companyRentMode === 'restaurante'
                      ? 'Solo Restaurante Rentado (Meseros, Cocina y Caja Restaurante)'
                      : 'Solo Tienda Rentada (Punto de Venta e Inventario)'}
                  </div>
                </div>
              </div>

              <div className="mb-2.5 flex flex-wrap gap-1.5">
                {allowPos && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setURole('usuario/ventas');
                        setUMods({
                          archivos: true,
                          punto_venta: true,
                          restaurante: false,
                          gimnasio: false,
                          contabilidad: false,
                          configuracion: false,
                          ventas: true,
                          inventario_compras: false,
                          restaurante_meseros: false,
                          restaurante_cocina: false,
                          restaurante_caja: false,
                          gimnasio_coach: false,
                          gimnasio_cliente: false,
                        });
                      }}
                      className="rounded-lg border border-blue-500/40 bg-blue-500/10 px-2 py-1 text-[11px] font-semibold text-blue-600 hover:bg-blue-500/20 dark:text-blue-400"
                    >
                      Tienda: Solo Ventas
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setURole('user');
                        setUMods({
                          archivos: true,
                          punto_venta: true,
                          restaurante: false,
                          gimnasio: false,
                          contabilidad: false,
                          configuracion: false,
                          ventas: false,
                          inventario_compras: true,
                          restaurante_meseros: false,
                          restaurante_cocina: false,
                          restaurante_caja: false,
                          gimnasio_coach: false,
                          gimnasio_cliente: false,
                        });
                      }}
                      className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-[11px] font-semibold text-amber-700 hover:bg-amber-500/20 dark:text-amber-300"
                    >
                      Tienda: Inventario
                    </button>
                  </>
                )}

                {allowRest && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setURole('user');
                        setUMods({
                          archivos: false,
                          punto_venta: false,
                          restaurante: true,
                          gimnasio: false,
                          contabilidad: false,
                          configuracion: false,
                          ventas: false,
                          inventario_compras: false,
                          restaurante_meseros: true,
                          restaurante_cocina: false,
                          restaurante_caja: true,
                          gimnasio_coach: false,
                          gimnasio_cliente: false,
                        });
                      }}
                      className="rounded-lg border border-red-500/40 bg-red-500/10 px-2 py-1 text-[11px] font-semibold text-red-600 hover:bg-red-500/20 dark:text-red-400"
                    >
                      Restaurante: Mesero
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setURole('user');
                        setUMods({
                          archivos: false,
                          punto_venta: false,
                          restaurante: true,
                          gimnasio: false,
                          contabilidad: false,
                          configuracion: false,
                          ventas: false,
                          inventario_compras: false,
                          restaurante_meseros: false,
                          restaurante_cocina: true,
                          restaurante_caja: false,
                          gimnasio_coach: false,
                          gimnasio_cliente: false,
                        });
                      }}
                      className="rounded-lg border border-orange-500/40 bg-orange-500/10 px-2 py-1 text-[11px] font-semibold text-orange-600 hover:bg-orange-500/20 dark:text-orange-400"
                    >
                      Restaurante: Cocina
                    </button>
                  </>
                )}

                {allowGym && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setURole('user');
                        setUMods({
                          archivos: true,
                          punto_venta: false,
                          restaurante: false,
                          gimnasio: true,
                          contabilidad: false,
                          configuracion: false,
                          ventas: false,
                          inventario_compras: false,
                          restaurante_meseros: false,
                          restaurante_cocina: false,
                          restaurante_caja: false,
                          gimnasio_coach: true,
                          gimnasio_cliente: false,
                        });
                      }}
                      className="rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-2 py-1 text-[11px] font-semibold text-cyan-600 hover:bg-cyan-500/20 dark:text-cyan-400"
                    >
                      Gimnasio: Coach
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setURole('user');
                        setUMods({
                          archivos: false,
                          punto_venta: false,
                          restaurante: false,
                          gimnasio: true,
                          contabilidad: false,
                          configuracion: false,
                          ventas: false,
                          inventario_compras: false,
                          restaurante_meseros: false,
                          restaurante_cocina: false,
                          restaurante_caja: false,
                          gimnasio_coach: false,
                          gimnasio_cliente: true,
                        });
                      }}
                      className="rounded-lg border border-teal-500/40 bg-teal-500/10 px-2 py-1 text-[11px] font-semibold text-teal-600 hover:bg-teal-500/20 dark:text-teal-400"
                    >
                      Gimnasio: Socio (APK)
                    </button>
                  </>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setURole('admin');
                    setUMods({
                      archivos: true,
                      punto_venta: allowPos,
                      restaurante: allowRest,
                      gimnasio: allowGym,
                      contabilidad: true,
                      configuracion: true,
                      ventas: allowPos,
                      inventario_compras: allowPos,
                      restaurante_meseros: allowRest,
                      restaurante_cocina: allowRest,
                      restaurante_caja: allowRest,
                      gimnasio_coach: allowGym,
                      gimnasio_cliente: false,
                    });
                  }}
                  className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2 py-1 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300"
                >
                  Admin General
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs">
                {allowPos && (
                  <>
                    <label className="flex min-h-[32px] items-center gap-2">
                      <input
                        type="checkbox"
                        checked={Boolean(uMods.ventas)}
                        onChange={(e) =>
                          setUMods((p) => ({
                            ...p,
                            ventas: e.target.checked,
                            punto_venta: e.target.checked || Boolean(p.inventario_compras),
                          }))
                        }
                      />
                      <span>Tienda: Realizar Ventas</span>
                    </label>
                    <label className="flex min-h-[32px] items-center gap-2">
                      <input
                        type="checkbox"
                        checked={Boolean(uMods.inventario_compras)}
                        onChange={(e) =>
                          setUMods((p) => ({
                            ...p,
                            inventario_compras: e.target.checked,
                            punto_venta: e.target.checked || Boolean(p.ventas),
                          }))
                        }
                      />
                      <span>Tienda: Inventario / Compras</span>
                    </label>
                  </>
                )}

                {allowRest && (
                  <>
                    <label className="flex min-h-[32px] items-center gap-2">
                      <input
                        type="checkbox"
                        checked={Boolean(uMods.restaurante_meseros ?? uMods.restaurante)}
                        onChange={(e) =>
                          setUMods((p) => ({
                            ...p,
                            restaurante_meseros: e.target.checked,
                            restaurante:
                              e.target.checked ||
                              Boolean(p.restaurante_cocina) ||
                              Boolean(p.restaurante_caja),
                          }))
                        }
                      />
                      <span>Restaurante: Meseros</span>
                    </label>
                    <label className="flex min-h-[32px] items-center gap-2">
                      <input
                        type="checkbox"
                        checked={Boolean(uMods.restaurante_cocina)}
                        onChange={(e) =>
                          setUMods((p) => ({
                            ...p,
                            restaurante_cocina: e.target.checked,
                            restaurante:
                              e.target.checked ||
                              Boolean(p.restaurante_meseros) ||
                              Boolean(p.restaurante_caja),
                          }))
                        }
                      />
                      <span>Restaurante: Cocina KDS</span>
                    </label>
                    <label className="flex min-h-[32px] items-center gap-2">
                      <input
                        type="checkbox"
                        checked={Boolean(uMods.restaurante_caja ?? uMods.restaurante)}
                        onChange={(e) =>
                          setUMods((p) => ({
                            ...p,
                            restaurante_caja: e.target.checked,
                            restaurante:
                              e.target.checked ||
                              Boolean(p.restaurante_meseros) ||
                              Boolean(p.restaurante_cocina),
                          }))
                        }
                      />
                      <span>Restaurante: Cobro Mesa</span>
                    </label>
                  </>
                )}

                {allowGym && (
                  <>
                    <label className="flex min-h-[32px] items-center gap-2">
                      <input
                        type="checkbox"
                        checked={Boolean(uMods.gimnasio_coach)}
                        onChange={(e) =>
                          setUMods((p) => ({
                            ...p,
                            gimnasio_coach: e.target.checked,
                            gimnasio_cliente: e.target.checked ? false : p.gimnasio_cliente,
                            gimnasio: e.target.checked || Boolean(p.gimnasio_cliente),
                          }))
                        }
                      />
                      <span>Gimnasio: Coach / Staff</span>
                    </label>
                    <label className="flex min-h-[32px] items-center gap-2">
                      <input
                        type="checkbox"
                        checked={Boolean(uMods.gimnasio_cliente)}
                        onChange={(e) =>
                          setUMods((p) => ({
                            ...p,
                            gimnasio_cliente: e.target.checked,
                            gimnasio_coach: e.target.checked ? false : p.gimnasio_coach,
                            gimnasio: e.target.checked || Boolean(p.gimnasio_coach),
                          }))
                        }
                      />
                      <span>Gimnasio: Socio (APK)</span>
                    </label>
                  </>
                )}

                <label className="flex min-h-[32px] items-center gap-2">
                  <input
                    type="checkbox"
                    checked={Boolean(uMods.archivos)}
                    onChange={(e) => setUMods((p) => ({ ...p, archivos: e.target.checked }))}
                  />
                  <span>Archivos</span>
                </label>
                <label className="flex min-h-[32px] items-center gap-2">
                  <input
                    type="checkbox"
                    checked={Boolean(uMods.contabilidad)}
                    onChange={(e) => setUMods((p) => ({ ...p, contabilidad: e.target.checked }))}
                  />
                  <span>Contabilidad</span>
                </label>
                <label className="flex min-h-[32px] items-center gap-2">
                  <input
                    type="checkbox"
                    checked={Boolean(uMods.configuracion)}
                    onChange={(e) => setUMods((p) => ({ ...p, configuracion: e.target.checked }))}
                  />
                  <span>Admin / Configuración</span>
                </label>
              </div>
            </div>

            <button
              type="submit"
              className="min-h-[44px] w-full rounded-xl bg-blue-600 text-sm font-semibold text-white hover:bg-blue-700"
            >
              {uEditId ? 'Guardar Cambios de Usuario' : 'Crear Usuario'}
            </button>
          </form>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 xl:col-span-7">
          <div className="mb-4 flex items-center gap-2 text-slate-900 dark:text-white">
            <Users className="h-5 w-5 text-blue-600 dark:text-blue-400" />
            <h2 className="text-base font-bold">Personal Activo ({usersList.length})</h2>
          </div>

          <div className="space-y-2.5 max-h-[440px] overflow-y-auto">
            {usersList.map((u) => (
              <div
                key={u.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-950"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-slate-900 dark:text-white">{u.nombre}</span>
                    <span className="font-mono text-xs text-blue-600 dark:text-blue-400">{u.role}</span>
                  </div>
                  <div className="text-xs text-slate-500">
                    {u.correo ? (
                      <span className="text-emerald-600 dark:text-emerald-400">
                        {u.correo} (Acceso Google activo)
                      </span>
                    ) : (
                      'Sin Gmail asignado'
                    )}{' '}
                    {u.telefono ? `· ${u.telefono}` : ''}
                  </div>
                  <div className="mt-1 flex flex-wrap gap-2 text-[11px] font-medium text-slate-500">
                    {u.role === 'creador' || u.role === 'admin' ? (
                      <span className="text-emerald-600 dark:text-emerald-400">Admin General</span>
                    ) : (
                      <>
                        {allowPos && u.modulos?.ventas && (
                          <span className="text-blue-600 dark:text-blue-400">Tienda POS</span>
                        )}
                        {allowPos && u.modulos?.inventario_compras && (
                          <span className="text-amber-600 dark:text-amber-400">Inventario</span>
                        )}
                        {allowRest && u.modulos?.restaurante_meseros && (
                          <span className="text-red-600 dark:text-red-400">Mesero</span>
                        )}
                        {allowRest && u.modulos?.restaurante_cocina && (
                          <span className="text-orange-600 dark:text-orange-400">Cocina</span>
                        )}
                        {allowGym && u.modulos?.gimnasio_coach && (
                          <span className="text-cyan-600 dark:text-cyan-400">Coach Gym</span>
                        )}
                        {allowGym && u.modulos?.gimnasio_cliente && (
                          <span className="text-teal-600 dark:text-teal-400">Socio Gym APK</span>
                        )}
                      </>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setUEditId(u.id);
                      setUName(u.nombre);
                      setUEmail(u.correo || '');
                      setUPass('');
                      setURole(u.role);
                      setUPhone(u.telefono || '');
                      setUAddress(u.direccion || '');
                      setUMods({
                        ...DEFAULT_MODS,
                        ...(u.modulos || {}),
                        ventas: u.modulos?.ventas ?? true,
                        inventario_compras: u.modulos?.inventario_compras ?? (u.role === 'admin' || u.role === 'creador'),
                      });
                    }}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold hover:border-blue-500 dark:border-slate-700 dark:bg-slate-900"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                    <span>Editar</span>
                  </button>
                  {u.role !== 'creador' && u.id !== user.id && (
                    <button
                      type="button"
                      onClick={() => deleteEmployee(u)}
                      title="Eliminar usuario"
                      className="flex h-[38px] w-[38px] items-center justify-center rounded-xl border border-red-200 bg-white text-red-500 hover:bg-red-50 dark:border-red-900/40 dark:bg-slate-900 dark:hover:bg-red-950/30"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ==========================================
          2. BRANDING, LOGO & LICENSE RENEWAL
          ========================================== */}
      <section className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 lg:col-span-7">
          <div className="mb-4 flex items-center gap-2 text-blue-600 dark:text-blue-400">
            <Palette className="h-5 w-5" />
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Identidad Corporativa y Sistema
            </h2>
          </div>

          <div className="mb-4 flex flex-wrap items-center gap-4 rounded-xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-950">
            {sys.logo ? (
              <img
                src={buildUploadUrl(company.id, sys.logo)}
                alt={company.nombre}
                className="h-12 max-w-[140px] object-contain"
              />
            ) : (
              <span className="text-xs text-slate-500">Sin logotipo cargado</span>
            )}
            <label className="inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-xl bg-blue-600 px-3.5 text-xs font-semibold text-white hover:bg-blue-700">
              <Upload className="h-4 w-4" />
              <span>Subir Logotipo</span>
              <input type="file" accept="image/*" className="hidden" onChange={handleUploadLogo} />
            </label>
            {isMasterCreator && (
              <label className="inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-xl border border-slate-300 px-3.5 text-xs font-semibold dark:border-slate-700">
                <Upload className="h-4 w-4" />
                <span>Fondo Estacional</span>
                <input type="file" accept="image/*" className="hidden" onChange={handleUploadSeasonal} />
              </label>
            )}
          </div>

          <form onSubmit={saveBranding} className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-500">Fondo</label>
              <input
                type="color"
                value={colorBg}
                onChange={(e) => setColorBg(e.target.value)}
                className="h-11 w-full cursor-pointer rounded-xl border border-slate-200 bg-transparent p-1 dark:border-slate-700"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-500">Paneles</label>
              <input
                type="color"
                value={colorPanel}
                onChange={(e) => setColorPanel(e.target.value)}
                className="h-11 w-full cursor-pointer rounded-xl border border-slate-200 bg-transparent p-1 dark:border-slate-700"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-500">Acento</label>
              <input
                type="color"
                value={colorAccent}
                onChange={(e) => setColorAccent(e.target.value)}
                className="h-11 w-full cursor-pointer rounded-xl border border-slate-200 bg-transparent p-1 dark:border-slate-700"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-500">Limpieza Alertas</label>
              <input
                type="time"
                value={cleanHour}
                onChange={(e) => setCleanHour(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
            <button
              type="submit"
              className="col-span-2 min-h-[44px] rounded-xl bg-blue-600 text-sm font-semibold text-white hover:bg-blue-700 sm:col-span-4"
            >
              Guardar Apariencia y Horario
            </button>
          </form>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 lg:col-span-5">
          <div className="mb-3 flex items-center gap-2 text-amber-600 dark:text-amber-400">
            <KeyRound className="h-5 w-5" />
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Estado de Licencia y Actividades
            </h2>
          </div>
          <div className="mb-4 space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950">
            <div className="text-xs text-slate-500">Empresa: {company.nombre}</div>
            <div className="font-mono text-lg font-bold text-emerald-600 tabular-nums dark:text-emerald-400">
              Vence: {company.vencimiento}
            </div>
            <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Actividad:{' '}
              <strong>
                {companyRentMode === 'ambas'
                  ? 'Tienda + Restaurante (Pagos Distintos)'
                  : companyRentMode === 'gimnasio'
                  ? 'Solo Gimnasio'
                  : companyRentMode === 'personalizada'
                  ? 'Múltiples Actividades (Pagos Distintos)'
                  : companyRentMode === 'restaurante'
                  ? 'Solo Restaurante'
                  : 'Solo Tienda (POS)'}
              </strong>
            </div>
            {company.fiscal && (company.fiscal.rfc || company.fiscal.razonSocial) && (
              <div className="rounded-lg border border-slate-200 bg-white p-2 text-[11px] dark:border-slate-800 dark:bg-slate-900">
                <div className="font-bold text-slate-700 dark:text-slate-200">Datos Fiscales</div>
                {company.fiscal.razonSocial && <div>Razón Social: {company.fiscal.razonSocial}</div>}
                {company.fiscal.rfc && <div className="font-mono">RFC: {company.fiscal.rfc}</div>}
                {company.fiscal.regimenFiscal && <div>Régimen: {company.fiscal.regimenFiscal}</div>}
              </div>
            )}
            {company.renta && (
              <div className="grid grid-cols-2 gap-2 pt-1 text-[11px]">
                {company.renta.tienda?.activa && (
                  <div className="rounded-lg border border-blue-500/30 bg-blue-500/5 p-2">
                    <div className="font-bold text-blue-600 dark:text-blue-400">Renta Tienda</div>
                    <div className="font-mono tabular-nums">
                      ${company.renta.tienda.monto} · {company.renta.tienda.pagado ? 'Pagado' : 'Pendiente'}
                    </div>
                  </div>
                )}
                {company.renta.restaurante?.activa && (
                  <div className="rounded-lg border border-red-500/30 bg-red-500/5 p-2">
                    <div className="font-bold text-red-600 dark:text-red-400">Renta Restaurante</div>
                    <div className="font-mono tabular-nums">
                      ${company.renta.restaurante.monto} · {company.renta.restaurante.pagado ? 'Pagado' : 'Pendiente'}
                    </div>
                  </div>
                )}
                {company.renta.gimnasio?.activa && (
                  <div className="rounded-lg border border-cyan-500/30 bg-cyan-500/5 p-2">
                    <div className="font-bold text-cyan-600 dark:text-cyan-400">Renta Gimnasio</div>
                    <div className="font-mono tabular-nums">
                      ${company.renta.gimnasio.monto} · {company.renta.gimnasio.pagado ? 'Pagado' : 'Pendiente'}
                    </div>
                  </div>
                )}
              </div>
            )}
            <div className="text-xs text-slate-500">
              Almacenamiento límite: {company.almacenaje ? `${company.almacenaje} MB` : 'Ilimitado'}
            </div>
          </div>

          {!isMasterCreator && (
            <form onSubmit={submitInternalRenewal} className="space-y-3">
              <input
                type="text"
                required
                placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"
                value={renewKey}
                onChange={(e) => setRenewKey(e.target.value.toUpperCase())}
                className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-center font-mono text-sm font-bold uppercase dark:border-slate-700 dark:bg-slate-950"
              />
              <button
                type="submit"
                className="min-h-[44px] w-full rounded-xl bg-amber-600 text-sm font-semibold text-white hover:bg-amber-700"
              >
                Canjear Key de Renovación
              </button>
            </form>
          )}
        </div>
      </section>

      {/* ==========================================
          2B. ALERTAS VISIBLES (10s DEFAULT) Y CATÁLOGO DE 20 SONIDOS
          ========================================== */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-blue-600 dark:text-blue-400">
            <Bell className="h-5 w-5" />
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Sonidos de Alertas (Catálogo de 20 Sonidos) y Visibilidad Windows / Android
            </h2>
          </div>
          <span className="font-mono text-xs text-slate-500 tabular-nums">
            Default visible: 10 seg
          </span>
        </div>

        <form onSubmit={saveSoundAndDurationConfig} className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-950">
            <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-200">
              Tiempo Visible de Notificaciones en Windows y Android
            </label>
            <select
              value={String(notifDuration)}
              onChange={(e) => setNotifDuration(Number(e.target.value))}
              className="min-h-[42px] w-full rounded-lg border border-slate-200 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-900"
            >
              <option value="5">5 segundos</option>
              <option value="10">10 segundos (Default para todas las notificaciones)</option>
              <option value="15">15 segundos</option>
              <option value="20">20 segundos</option>
              <option value="30">30 segundos</option>
              <option value="60">60 segundos</option>
              <option value="0">Mantener fija hasta cerrar manualmente</option>
            </select>
            <p className="mt-1.5 text-[11px] text-slate-500">
              Aplica a banners visibles en Windows EXE, Web y notificaciones en pantalla bloqueada Android.
            </p>
          </div>

          {(
            [
              ['alert', 'Sonido Default: Generador de Alertas', alertSound, setAlertSound],
              ['calendar', 'Sonido Default: Alertas de Calendario', calendarSound, setCalendarSound],
              ['chat', 'Sonido Default: Mensajes y Chat', chatSound, setChatSound],
            ] as const
          ).map(([slot, title, val, setter]) => (
            <div
              key={slot}
              className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-950"
            >
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  {title}
                </label>
                {customSounds[slot] && (
                  <span className="max-w-[140px] truncate text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                    PC: {customSounds[slot].name}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                <select
                  value={val}
                  onChange={(e) => setter(e.target.value)}
                  className="min-h-[42px] min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                >
                  {customSounds[slot] && (
                    <option value={`custom:${slot}`}>
                      Audio Propio ({customSounds[slot].name})
                    </option>
                  )}
                  {SOUND_CATALOG.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.nombre}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => playCatalogSound(val, customSounds)}
                  className="inline-flex h-[42px] shrink-0 items-center gap-1 rounded-lg border border-blue-500/40 bg-blue-500/10 px-2.5 text-xs font-semibold text-blue-600 dark:text-blue-400"
                >
                  <Volume2 className="h-3.5 w-3.5" />
                  <span>Probar</span>
                </button>
                <label className="inline-flex h-[42px] shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200">
                  <Upload className="h-3.5 w-3.5" />
                  <span>PC</span>
                  <input
                    type="file"
                    accept="audio/*,.mp3,.wav,.ogg,.m4a"
                    className="hidden"
                    onChange={(e) => void handleUploadSoundConfig(slot, e.target.files?.[0])}
                  />
                </label>
              </div>
            </div>
          ))}

          <div className="md:col-span-2">
            <button
              type="submit"
              disabled={savingSounds}
              className="min-h-[44px] w-full rounded-xl bg-blue-600 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
            >
              {savingSounds ? 'Guardando Configuración...' : 'Guardar Sonidos y Tiempo Visible'}
            </button>
          </div>
        </form>
      </section>

      {/* ==========================================
          3. MASTER SUPERADMIN PANEL
          ========================================== */}
      {isMasterCreator && (
        <section className="space-y-6 rounded-2xl border border-amber-500/40 bg-amber-50/30 p-5 dark:bg-amber-950/10">
          <div className="flex items-center gap-2 text-amber-600 dark:text-amber-400">
            <Shield className="h-5 w-5" />
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">
              Panel Maestro Multi-Empresa (Creador General)
            </h2>
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Key Generator */}
            <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 lg:col-span-5">
              <h3 className="mb-3 text-sm font-bold">Generador de Keys de Licencia</h3>
              <form onSubmit={generateMasterKey} className="space-y-3">
                <input
                  type="email"
                  required
                  placeholder="Correo de la empresa destino"
                  value={keyEmail}
                  onChange={(e) => setKeyEmail(e.target.value)}
                  className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
                <input
                  type="number"
                  min="1"
                  required
                  placeholder="Meses de vigencia"
                  value={keyMonths}
                  onChange={(e) => setKeyMonths(e.target.value)}
                  className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
                />
                <button
                  type="submit"
                  className="min-h-[44px] w-full rounded-xl bg-amber-600 text-sm font-semibold text-white hover:bg-amber-700"
                >
                  Generar Licencia Única
                </button>
              </form>
              {generatedKey && (
                <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-emerald-500/40 bg-emerald-50 p-3 dark:bg-emerald-950/30">
                  <span className="truncate font-mono text-xs font-bold text-emerald-700 dark:text-emerald-300">
                    {generatedKey}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(generatedKey);
                      notify('Copiada', 'Key copiada al portapapeles.');
                    }}
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-600 text-white"
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>

            {/* Companies CRUD */}
            <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 lg:col-span-7">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="text-sm font-bold">Empresas Registradas ({masterCompanies.length})</h3>
                {compEditId && (
                  <button
                    type="button"
                    onClick={() => {
                      setCompEditId('');
                      setCompName('');
                      setCompEmail('');
                      setCompPass('');
                    }}
                    className="text-xs font-semibold text-blue-600"
                  >
                    + Nueva Empresa
                  </button>
                )}
              </div>

              <form onSubmit={saveMasterCompany} className="mb-4 grid grid-cols-1 gap-2 sm:grid-cols-3">
                <input
                  type="text"
                  required
                  placeholder="Nombre Empresa *"
                  value={compName}
                  onChange={(e) => setCompName(e.target.value)}
                  className="min-h-[40px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs dark:border-slate-700 dark:bg-slate-950"
                />
                <input
                  type="email"
                  required
                  placeholder="Correo Gmail *"
                  value={compEmail}
                  onChange={(e) => setCompEmail(e.target.value)}
                  className="min-h-[40px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs dark:border-slate-700 dark:bg-slate-950"
                />
                <input
                  type="password"
                  required={!compEditId}
                  placeholder={compEditId ? 'Clave (opcional)' : 'Clave Empresa *'}
                  value={compPass}
                  onChange={(e) => setCompPass(e.target.value)}
                  className="min-h-[40px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs dark:border-slate-700 dark:bg-slate-950"
                />
                <input
                  type="text"
                  placeholder="RFC"
                  value={compRfc}
                  onChange={(e) => setCompRfc(e.target.value)}
                  className="min-h-[40px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs dark:border-slate-700 dark:bg-slate-950"
                />
                <input
                  type="number"
                  placeholder="Cuota MB (0=ilimitado)"
                  value={compStorageMb}
                  onChange={(e) => setCompStorageMb(e.target.value)}
                  className="min-h-[40px] rounded-xl border border-slate-200 bg-slate-50 px-3 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                />
                <input
                  type="date"
                  value={compExpiry}
                  onChange={(e) => setCompExpiry(e.target.value)}
                  className="min-h-[40px] rounded-xl border border-slate-200 bg-slate-50 px-3 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                />
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs sm:col-span-3 dark:border-slate-800 dark:bg-slate-950">
                  <div className="mb-2 font-semibold text-slate-700 dark:text-slate-200">
                    Actividad Rentada y Pagos Distintos por Área
                  </div>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {(
                      [
                        ['tienda', 'Solo Tienda'],
                        ['restaurante', 'Solo Restaurante'],
                        ['gimnasio', 'Solo Gimnasio'],
                        ['ambas', 'Tienda + Rest.'],
                      ] as const
                    ).map(([m, lbl]) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => {
                          setCompRentMode(m);
                          setCompGymActiva(m === 'gimnasio');
                          setCompMods((p) => ({
                            ...p,
                            punto_venta: m === 'tienda' || m === 'ambas',
                            restaurante: m === 'restaurante' || m === 'ambas',
                            gimnasio: m === 'gimnasio',
                          }));
                        }}
                        className={`min-h-[36px] rounded-lg border px-2.5 text-xs font-semibold transition-colors ${
                          compRentMode === m && !(m !== 'gimnasio' && compGymActiva)
                            ? 'border-blue-600 bg-blue-600 text-white'
                            : 'border-slate-200 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                  <label className="mt-2 inline-flex items-center gap-2 text-xs font-semibold text-cyan-600 dark:text-cyan-400">
                    <input
                      type="checkbox"
                      checked={compGymActiva || compRentMode === 'gimnasio'}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setCompGymActiva(checked);
                        setCompMods((p) => ({ ...p, gimnasio: checked }));
                      }}
                    />
                    <span>Habilitar también módulo Gimnasio (con APK Android para socios)</span>
                  </label>
                  <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {(compRentMode === 'tienda' || compRentMode === 'ambas' || compMods.punto_venta) && (
                      <div className="flex items-center gap-2 rounded-lg border border-blue-500/30 bg-white p-2 dark:bg-slate-900">
                        <Store className="h-4 w-4 shrink-0 text-blue-600" />
                        <input
                          type="number"
                          value={compTiendaMonto}
                          onChange={(e) => setCompTiendaMonto(e.target.value)}
                          placeholder="$ Tienda"
                          className="h-8 w-24 rounded border border-slate-200 bg-slate-50 px-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                        />
                        <label className="flex items-center gap-1.5 text-[11px]">
                          <input
                            type="checkbox"
                            checked={compTiendaPagado}
                            onChange={(e) => setCompTiendaPagado(e.target.checked)}
                          />
                          <span>Tienda Pagada</span>
                        </label>
                      </div>
                    )}
                    {(compRentMode === 'restaurante' || compRentMode === 'ambas' || compMods.restaurante) && (
                      <div className="flex items-center gap-2 rounded-lg border border-red-500/30 bg-white p-2 dark:bg-slate-900">
                        <Utensils className="h-4 w-4 shrink-0 text-red-600" />
                        <input
                          type="number"
                          value={compRestMonto}
                          onChange={(e) => setCompRestMonto(e.target.value)}
                          placeholder="$ Restaurante"
                          className="h-8 w-24 rounded border border-slate-200 bg-slate-50 px-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                        />
                        <label className="flex items-center gap-1.5 text-[11px]">
                          <input
                            type="checkbox"
                            checked={compRestPagado}
                            onChange={(e) => setCompRestPagado(e.target.checked)}
                          />
                          <span>Restaurante Pagado</span>
                        </label>
                      </div>
                    )}
                    {(compGymActiva || compRentMode === 'gimnasio' || compMods.gimnasio) && (
                      <div className="flex items-center gap-2 rounded-lg border border-cyan-500/30 bg-white p-2 dark:bg-slate-900">
                        <Dumbbell className="h-4 w-4 shrink-0 text-cyan-500" />
                        <input
                          type="number"
                          value={compGymMonto}
                          onChange={(e) => setCompGymMonto(e.target.value)}
                          placeholder="$ Gimnasio"
                          className="h-8 w-24 rounded border border-slate-200 bg-slate-50 px-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
                        />
                        <label className="flex items-center gap-1.5 text-[11px]">
                          <input
                            type="checkbox"
                            checked={compGymPagado}
                            onChange={(e) => setCompGymPagado(e.target.checked)}
                          />
                          <span>Gimnasio Pagado</span>
                        </label>
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3 text-xs sm:col-span-3">
                  {(
                    [
                      ['archivos', 'Archivos'],
                      ['contabilidad', 'Contabilidad'],
                      ['configuracion', 'Admin'],
                    ] as const
                  ).map(([k, lbl]) => (
                    <label key={k} className="flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={compMods[k]}
                        onChange={(e) => setCompMods((p) => ({ ...p, [k]: e.target.checked }))}
                      />
                      <span>{lbl}</span>
                    </label>
                  ))}
                  <button
                    type="submit"
                    className="ml-auto inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>{compEditId ? 'Actualizar' : 'Crear Empresa'}</span>
                  </button>
                </div>
              </form>

              <div className="max-h-52 space-y-2 overflow-y-auto">
                {masterCompanies.map((c) => (
                  <div
                    key={c.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-950"
                  >
                    <div>
                      <div className="flex items-center gap-2 font-bold">
                        <Building2 className="h-3.5 w-3.5 text-blue-600" />
                        <span>{c.nombre}</span>
                        <span className="font-mono text-[10px] font-medium text-blue-600 dark:text-blue-400">
                          {[
                            c.modulos?.punto_venta || c.renta?.tienda?.activa ? 'Tienda' : null,
                            c.modulos?.restaurante || c.renta?.restaurante?.activa ? 'Rest.' : null,
                            c.modulos?.gimnasio || c.renta?.gimnasio?.activa ? 'Gimnasio' : null,
                          ]
                            .filter(Boolean)
                            .join(' + ') || 'Tienda POS'}
                        </span>
                      </div>
                      <div className="font-mono text-[11px] text-slate-500">
                        {c.correo} · Vence: {c.vencimiento}
                      </div>
                    </div>
                    <div className="flex gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setCompEditId(c.id);
                          setCompName(c.nombre);
                          setCompRfc(c.rfc || '');
                          setCompEmail(c.correo);
                          setCompStorageMb(String(c.almacenaje || 0));
                          setCompExpiry(c.vencimiento);
                          setCompMods(c.modulos);
                          const mode =
                            c.renta?.modo ||
                            (c.modulos?.punto_venta && c.modulos?.restaurante
                              ? 'ambas'
                              : c.modulos?.gimnasio
                              ? 'gimnasio'
                              : c.modulos?.restaurante
                              ? 'restaurante'
                              : 'tienda');
                          setCompRentMode(mode);
                          setCompTiendaMonto(String(c.renta?.tienda?.monto ?? 499));
                          setCompTiendaPagado(c.renta?.tienda?.pagado ?? Boolean(c.modulos?.punto_venta));
                          setCompRestMonto(String(c.renta?.restaurante?.monto ?? 499));
                          setCompRestPagado(c.renta?.restaurante?.pagado ?? Boolean(c.modulos?.restaurante));
                          setCompGymActiva(Boolean(c.modulos?.gimnasio || c.renta?.gimnasio?.activa));
                          setCompGymMonto(String(c.renta?.gimnasio?.monto ?? 499));
                          setCompGymPagado(c.renta?.gimnasio?.pagado ?? Boolean(c.modulos?.gimnasio));
                        }}
                        className="flex h-8 w-8 items-center justify-center rounded-lg text-blue-600 hover:bg-blue-50"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                      {c.id !== 'master' && (
                        <button
                          type="button"
                          onClick={async () => {
                            await apiRequest(`/api/master/companies/${c.id}`, { method: 'DELETE' });
                            setMasterCompanies((p) => p.filter((x) => x.id !== c.id));
                          }}
                          className="flex h-8 w-8 items-center justify-center rounded-lg text-red-500 hover:bg-red-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* EXCLUSIVE SUBSCRIPTION APPROVAL & TIME CONTROL FOR CREATOR SUPERADMINS */}
          {isCkriecsSuperAdmin && (
            <div className="rounded-2xl border border-emerald-500/40 bg-white p-5 dark:bg-slate-900">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-emerald-600 dark:text-emerald-400">
                  <CalendarClock className="h-5 w-5" />
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">
                    Aprobación y Asignación de Tiempos (Creador Master)
                  </h3>
                </div>
                <span className="font-mono text-xs text-slate-500">
                  {masterCompanies.filter((c) => c.id !== 'master').length} empresa(s) cliente
                </span>
              </div>

              {masterCompanies.filter((c) => c.id !== 'master').length === 0 ? (
                <p className="py-6 text-center text-xs text-slate-500">
                  Aún no hay empresas externas o pruebas Google registradas.
                </p>
              ) : (
                <div className="space-y-3">
                  {masterCompanies
                    .filter((c) => c.id !== 'master')
                    .map((c) => {
                      const todayMs = new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00`).getTime();
                      const expMs = c.vencimiento ? new Date(`${c.vencimiento}T00:00:00`).getTime() : todayMs;
                      const daysLeft = Math.ceil((expMs - todayMs) / (1000 * 60 * 60 * 24));
                      const isSuspended = c.status === 'inactivo';
                      return (
                        <div
                          key={`sub-${c.id}`}
                          className="rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div>
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-bold text-slate-900 dark:text-white">{c.nombre}</span>
                                <span
                                  className={`font-mono text-xs font-bold ${
                                    isSuspended
                                      ? 'text-red-600 dark:text-red-400'
                                      : daysLeft < 0
                                      ? 'text-amber-600 dark:text-amber-400'
                                      : 'text-emerald-600 dark:text-emerald-400'
                                  }`}
                                >
                                  {isSuspended ? 'SUSPENDIDA' : daysLeft < 0 ? 'VENCIDA' : 'ACTIVA'}
                                </span>
                                {c.plan && (
                                  <span className="font-mono text-xs text-blue-600 dark:text-blue-400">
                                    · {c.plan}
                                  </span>
                                )}
                              </div>
                              <div className="mt-0.5 font-mono text-xs text-slate-500">
                                {c.correo} · Vence: <strong>{c.vencimiento}</strong> (
                                {daysLeft >= 0 ? `${daysLeft} días restantes` : `hace ${Math.abs(daysLeft)} días`})
                              </div>
                            </div>

                            <div className="flex flex-wrap gap-1.5">
                              {isSuspended ? (
                                <button
                                  type="button"
                                  onClick={() => updateCompanySubscription(c.id, { status: 'activo' })}
                                  className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-700"
                                >
                                  <CheckCircle2 className="h-3.5 w-3.5" />
                                  <span>Aceptar / Activar</span>
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => updateCompanySubscription(c.id, { status: 'inactivo' })}
                                  className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-red-500/40 bg-red-500/10 px-3 text-xs font-semibold text-red-600 hover:bg-red-500/20 dark:text-red-400"
                                >
                                  <PauseCircle className="h-3.5 w-3.5" />
                                  <span>Suspender</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  updateCompanySubscription(c.id, {
                                    meses: 1,
                                    plan: 'Mensualidad (1 Mes)',
                                    status: 'activo',
                                  })
                                }
                                className="min-h-[34px] rounded-lg bg-blue-600/10 px-2.5 text-xs font-semibold text-blue-600 hover:bg-blue-600/20 dark:text-blue-400"
                              >
                                +1 Mes
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  updateCompanySubscription(c.id, {
                                    meses: 3,
                                    plan: 'Trimestral (3 Meses)',
                                    status: 'activo',
                                  })
                                }
                                className="min-h-[34px] rounded-lg bg-blue-600/10 px-2.5 text-xs font-semibold text-blue-600 hover:bg-blue-600/20 dark:text-blue-400"
                              >
                                +3 Meses
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  updateCompanySubscription(c.id, {
                                    meses: 6,
                                    plan: 'Semestral (6 Meses)',
                                    status: 'activo',
                                  })
                                }
                                className="min-h-[34px] rounded-lg bg-blue-600/10 px-2.5 text-xs font-semibold text-blue-600 hover:bg-blue-600/20 dark:text-blue-400"
                              >
                                +6 Meses
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  updateCompanySubscription(c.id, {
                                    meses: 12,
                                    plan: 'Anualidad (12 Meses)',
                                    status: 'activo',
                                  })
                                }
                                className="min-h-[34px] rounded-lg bg-amber-600/15 px-2.5 text-xs font-semibold text-amber-700 hover:bg-amber-600/25 dark:text-amber-300"
                              >
                                +1 Año (Anual)
                              </button>
                            </div>
                          </div>

                          <div className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-slate-200 pt-2.5 text-xs dark:border-slate-800">
                            <span className="font-semibold text-slate-600 dark:text-slate-300">
                              Modalidad y Pagos Distintos:
                            </span>
                            {(
                              [
                                ['tienda', 'Solo Tienda'],
                                ['restaurante', 'Solo Restaurante'],
                                ['gimnasio', 'Solo Gimnasio'],
                                ['ambas', 'Tienda + Rest.'],
                              ] as const
                            ).map(([m, lbl]) => {
                              const posAct = Boolean(c.renta?.tienda?.activa ?? c.modulos?.punto_venta);
                              const restAct = Boolean(c.renta?.restaurante?.activa ?? c.modulos?.restaurante);
                              const gymAct = Boolean(c.renta?.gimnasio?.activa ?? c.modulos?.gimnasio);
                              const currentMode: RentActivityMode =
                                c.renta?.modo ||
                                (posAct && restAct && gymAct
                                  ? 'personalizada'
                                  : posAct && restAct
                                  ? 'ambas'
                                  : gymAct && !posAct && !restAct
                                  ? 'gimnasio'
                                  : restAct
                                  ? 'restaurante'
                                  : 'tienda');
                              return (
                                <button
                                  key={m}
                                  type="button"
                                  onClick={() => {
                                    const nextRenta = buildRentPayload(
                                      m,
                                      c.renta?.tienda?.monto ?? 499,
                                      c.renta?.tienda?.pagado ?? true,
                                      c.renta?.restaurante?.monto ?? 499,
                                      c.renta?.restaurante?.pagado ?? true,
                                      c.vencimiento,
                                      m === 'gimnasio',
                                      c.renta?.gimnasio?.monto ?? 499,
                                      c.renta?.gimnasio?.pagado ?? true
                                    );
                                    void updateCompanySubscription(c.id, { renta: nextRenta });
                                  }}
                                  className={`h-7 rounded-lg px-2 text-[11px] font-semibold ${
                                    currentMode === m
                                      ? 'bg-blue-600 text-white'
                                      : 'border border-slate-200 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                                  }`}
                                >
                                  {lbl}
                                </button>
                              );
                            })}
                            <button
                              type="button"
                              onClick={() => {
                                const posAct = Boolean(c.renta?.tienda?.activa ?? c.modulos?.punto_venta);
                                const restAct = Boolean(c.renta?.restaurante?.activa ?? c.modulos?.restaurante);
                                const gymAct = !Boolean(c.renta?.gimnasio?.activa ?? c.modulos?.gimnasio);
                                const nextModo: RentActivityMode =
                                  gymAct && (posAct || restAct)
                                    ? 'personalizada'
                                    : gymAct
                                    ? 'gimnasio'
                                    : posAct && restAct
                                    ? 'ambas'
                                    : restAct
                                    ? 'restaurante'
                                    : 'tienda';
                                const nextRenta: CompanyRentConfig = {
                                  modo: nextModo,
                                  tienda: {
                                    activa: posAct,
                                    monto: posAct ? (c.renta?.tienda?.monto ?? 499) : 0,
                                    pagado: posAct ? (c.renta?.tienda?.pagado ?? true) : false,
                                    vencimiento: c.vencimiento,
                                  },
                                  restaurante: {
                                    activa: restAct,
                                    monto: restAct ? (c.renta?.restaurante?.monto ?? 499) : 0,
                                    pagado: restAct ? (c.renta?.restaurante?.pagado ?? true) : false,
                                    vencimiento: c.vencimiento,
                                  },
                                  gimnasio: {
                                    activa: gymAct,
                                    monto: gymAct ? (c.renta?.gimnasio?.monto ?? 499) : 0,
                                    pagado: gymAct ? (c.renta?.gimnasio?.pagado ?? true) : false,
                                    vencimiento: c.vencimiento,
                                  },
                                };
                                void updateCompanySubscription(c.id, { renta: nextRenta });
                              }}
                              className={`h-7 rounded-lg px-2 text-[11px] font-semibold ${
                                c.renta?.gimnasio?.activa || c.modulos?.gimnasio
                                  ? 'bg-emerald-600 text-white'
                                  : 'border border-slate-200 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                              }`}
                            >
                              {c.renta?.gimnasio?.activa || c.modulos?.gimnasio ? 'Gym: Activo' : '+ Gimnasio'}
                            </button>
                            {c.renta?.tienda?.activa && (
                              <button
                                type="button"
                                onClick={() => {
                                  const nextRenta = {
                                    ...c.renta!,
                                    tienda: { ...c.renta!.tienda, pagado: !c.renta!.tienda.pagado },
                                  };
                                  void updateCompanySubscription(c.id, { renta: nextRenta });
                                }}
                                className={`h-7 rounded-lg px-2 font-mono text-[11px] font-bold ${
                                  c.renta.tienda.pagado
                                    ? 'bg-emerald-600/15 text-emerald-700 dark:text-emerald-300'
                                    : 'bg-amber-600/15 text-amber-700 dark:text-amber-300'
                                }`}
                              >
                                Tienda ${c.renta.tienda.monto}: {c.renta.tienda.pagado ? 'Pagada' : 'Pendiente'}
                              </button>
                            )}
                            {c.renta?.restaurante?.activa && (
                              <button
                                type="button"
                                onClick={() => {
                                  const nextRenta = {
                                    ...c.renta!,
                                    restaurante: {
                                      ...c.renta!.restaurante,
                                      pagado: !c.renta!.restaurante.pagado,
                                    },
                                  };
                                  void updateCompanySubscription(c.id, { renta: nextRenta });
                                }}
                                className={`h-7 rounded-lg px-2 font-mono text-[11px] font-bold ${
                                  c.renta.restaurante.pagado
                                    ? 'bg-emerald-600/15 text-emerald-700 dark:text-emerald-300'
                                    : 'bg-amber-600/15 text-amber-700 dark:text-amber-300'
                                }`}
                              >
                                Rest. ${c.renta.restaurante.monto}:{' '}
                                {c.renta.restaurante.pagado ? 'Pagado' : 'Pendiente'}
                              </button>
                            )}
                            {c.renta?.gimnasio?.activa && (
                              <button
                                type="button"
                                onClick={() => {
                                  const nextRenta = {
                                    ...c.renta!,
                                    gimnasio: {
                                      ...c.renta!.gimnasio!,
                                      pagado: !c.renta!.gimnasio!.pagado,
                                    },
                                  };
                                  void updateCompanySubscription(c.id, { renta: nextRenta });
                                }}
                                className={`h-7 rounded-lg px-2 font-mono text-[11px] font-bold ${
                                  c.renta.gimnasio.pagado
                                    ? 'bg-emerald-600/15 text-emerald-700 dark:text-emerald-300'
                                    : 'bg-amber-600/15 text-amber-700 dark:text-amber-300'
                                }`}
                              >
                                Gimnasio ${c.renta.gimnasio.monto}:{' '}
                                {c.renta.gimnasio.pagado ? 'Pagado' : 'Pendiente'}
                              </button>
                            )}
                          </div>

                          <div className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-slate-200 pt-2.5 text-xs dark:border-slate-800">
                            <input
                              type="number"
                              min="1"
                              placeholder="Días (+N)"
                              value={customSubDays[c.id] || ''}
                              onChange={(e) =>
                                setCustomSubDays((prev) => ({ ...prev, [c.id]: e.target.value }))
                              }
                              className="h-8 w-24 rounded-lg border border-slate-200 bg-white px-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                const d = Number(customSubDays[c.id] || 0);
                                if (d > 0) {
                                  void updateCompanySubscription(c.id, { dias: d, status: 'activo' });
                                  setCustomSubDays((prev) => ({ ...prev, [c.id]: '' }));
                                }
                              }}
                              className="h-8 rounded-lg bg-slate-800 px-2.5 text-xs font-semibold text-white dark:bg-slate-700"
                            >
                              Sumar Días
                            </button>
                            <input
                              type="date"
                              value={customSubDate[c.id] || c.vencimiento}
                              onChange={(e) =>
                                setCustomSubDate((prev) => ({ ...prev, [c.id]: e.target.value }))
                              }
                              className="h-8 rounded-lg border border-slate-200 bg-white px-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                const dt = customSubDate[c.id] || c.vencimiento;
                                if (dt) {
                                  void updateCompanySubscription(c.id, {
                                    vencimiento: dt,
                                    plan: 'Vigencia Personalizada',
                                    status: 'activo',
                                  });
                                }
                              }}
                              className="h-8 rounded-lg bg-emerald-600 px-2.5 text-xs font-semibold text-white"
                            >
                              Fijar Fecha
                            </button>
                          </div>
                        </div>
                      );
                    })}
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* ==========================================
          4. AUDITORÍA & MANTENIMIENTO
          ========================================== */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-blue-600 dark:text-blue-400">
            <Activity className="h-5 w-5" />
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Bitácora de Auditoría Operativa
            </h2>
          </div>
          <div className="flex flex-wrap gap-2">
            <input
              type="text"
              placeholder="Filtrar auditoría..."
              value={auditSearch}
              onChange={(e) => setAuditSearch(e.target.value)}
              className="min-h-[38px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs dark:border-slate-700 dark:bg-slate-950"
            />
            <button
              type="button"
              onClick={async () => {
                await apiRequest('/api/chat/clear-general', { method: 'POST' });
                notify('Chat General Vaciado', 'Se eliminó el historial público.');
              }}
              className="min-h-[38px] rounded-xl bg-red-600/10 px-3 text-xs font-semibold text-red-600 hover:bg-red-600/20 dark:text-red-400"
            >
              Vaciar Chat General
            </button>
          </div>
        </div>

        <div className="max-h-72 space-y-2 overflow-y-auto">
          {auditoria.length === 0 ? (
            <p className="py-8 text-center text-xs text-slate-500">Sin eventos registrados.</p>
          ) : (
            [...auditoria]
              .reverse()
              .filter(
                (a) =>
                  !auditSearch.trim() ||
                  a.usuario.toLowerCase().includes(auditSearch.toLowerCase()) ||
                  a.accion.toLowerCase().includes(auditSearch.toLowerCase()) ||
                  a.detalle.toLowerCase().includes(auditSearch.toLowerCase())
              )
              .map((a, idx) => (
                <div
                  key={idx}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs dark:border-slate-800 dark:bg-slate-950"
                >
                  <div>
                    <span className="font-bold text-slate-900 dark:text-white">{a.usuario}</span> ·{' '}
                    <span className="font-semibold text-blue-600 dark:text-blue-400">{a.accion}</span> —{' '}
                    <span className="text-slate-600 dark:text-slate-300">{a.detalle}</span>
                  </div>
                  <span className="font-mono text-[11px] text-slate-500 tabular-nums">{a.fecha_hora}</span>
                </div>
              ))
          )}
        </div>
      </section>
    </div>
  );
};
