import React, { useEffect, useState } from 'react';
import {
  Bell,
  BellRing,
  BookOpen,
  Calendar,
  Cloud,
  CloudDownload,
  Coffee,
  Dumbbell,
  FolderOpen,
  Headset,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquare,
  Paintbrush,
  Settings,
  ShoppingCart,
  ShieldCheck,
  UserCircle,
  Utensils,
  X,
} from 'lucide-react';
import { buildUploadUrl } from '../lib/api';
import type { ModuleKey, PublicCompany, PublicUser, SystemConfig } from '../types/erp';
import { PWAInstallButton } from './PWAInstallButton';

interface NavItemDef {
  key: ModuleKey;
  label: string;
  shortLabel: string;
  icon: React.FC<{ className?: string }>;
  visible: boolean;
  pcColorClass: string;
}

interface SidebarNavProps {
  activeModule: ModuleKey;
  onSelectModule: (key: ModuleKey) => void;
  company: PublicCompany;
  user: PublicUser;
  sys: SystemConfig;
  unreadTotal: number;
  notifPermission: NotificationPermission | 'unsupported';
  wakeLockActive: boolean;
  onRequestNotifications: () => void;
  onToggleWakeLock: () => void;
  onOpenChat: () => void;
  onOpenPreferences: () => void;
  onOpenBreak: () => void;
  onOpenHelpdesk: () => void;
  onLogout: () => void;
  canManageUpdates?: boolean;
}

const DAYS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
const MONTHS = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
];

export const SidebarNav: React.FC<SidebarNavProps> = ({
  activeModule,
  onSelectModule,
  company,
  user,
  sys,
  unreadTotal,
  notifPermission,
  wakeLockActive,
  onRequestNotifications,
  onToggleWakeLock,
  onOpenChat,
  onOpenPreferences,
  onOpenBreak,
  onOpenHelpdesk,
  onLogout,
  canManageUpdates = false,
}) => {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const [weatherTemp, setWeatherTemp] = useState('--°C');

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    fetch('https://api.open-meteo.com/v1/forecast?latitude=18.8942&longitude=-96.9353&current_weather=true')
      .then((r) => r.json())
      .then((d) => {
        if (d?.current_weather?.temperature !== undefined) {
          setWeatherTemp(`${Math.round(d.current_weather.temperature)} °C`);
        }
      })
      .catch(() => {});
  }, []);

  const isAdmin = user.role === 'admin' || user.role === 'creador';
  const cMods = company.modulos || {
    archivos: true,
    punto_venta: true,
    restaurante: true,
    contabilidad: true,
    configuracion: true,
  };
  const uMods = user.modulos || {
    archivos: true,
    punto_venta: true,
    restaurante: true,
    contabilidad: false,
    configuracion: false,
    ventas: true,
    inventario_compras: false,
  };

  const isGymCompany = Boolean(
    company.id === 'master' || cMods.gimnasio || company.renta?.gimnasio?.activa
  );

  const isPureGymMember = Boolean(
    isGymCompany &&
      !isAdmin &&
      uMods.gimnasio_cliente &&
      !uMods.gimnasio_coach &&
      !uMods.ventas &&
      !uMods.inventario_compras &&
      !uMods.restaurante_meseros &&
      !uMods.restaurante_cocina
  );

  const hasPosAccess =
    !isPureGymMember &&
    cMods.punto_venta &&
    (isAdmin ||
      user.role === 'usuario/ventas' ||
      uMods.punto_venta ||
      uMods.ventas ||
      uMods.inventario_compras);

  const hasRestAccess =
    !isPureGymMember &&
    cMods.restaurante &&
    (isAdmin ||
      uMods.restaurante ||
      uMods.restaurante_meseros ||
      uMods.restaurante_cocina ||
      uMods.restaurante_caja);

  const hasGymAccess =
    isGymCompany &&
    (isAdmin ||
      Boolean(uMods.gimnasio) ||
      Boolean(uMods.gimnasio_coach) ||
      Boolean(uMods.gimnasio_cliente));

  const rawNavItems: NavItemDef[] = [
    {
      key: 'inicio',
      label: 'Dashboard Operativo',
      shortLabel: 'Inicio',
      icon: LayoutDashboard,
      visible: !isPureGymMember,
      pcColorClass: 'text-slate-400',
    },
    {
      key: 'gimnasio',
      label: isPureGymMember ? 'Mi Gimnasio y Rutinas' : 'Gimnasio & Socios',
      shortLabel: 'Gimnasio',
      icon: Dumbbell,
      visible: hasGymAccess,
      pcColorClass: 'text-cyan-400',
    },
    {
      key: 'usuario',
      label: 'Mi Panel Usuario',
      shortLabel: 'Mi Panel',
      icon: UserCircle,
      visible: true,
      pcColorClass: 'text-amber-400',
    },
    {
      key: 'archivos',
      label: 'Almacén Archivos',
      shortLabel: 'Archivos',
      icon: FolderOpen,
      visible: !isPureGymMember && cMods.archivos && (uMods.archivos || isAdmin),
      pcColorClass: 'text-orange-400',
    },
    {
      key: 'punto_venta',
      label: 'Punto de Venta',
      shortLabel: 'Ventas',
      icon: ShoppingCart,
      visible: Boolean(hasPosAccess),
      pcColorClass: 'text-sky-400',
    },
    {
      key: 'restaurante',
      label: 'Restaurante & Menú',
      shortLabel: 'Cocina',
      icon: Utensils,
      visible: Boolean(hasRestAccess),
      pcColorClass: 'text-red-400',
    },
    {
      key: 'calendario',
      label: 'Calendario',
      shortLabel: 'Agenda',
      icon: Calendar,
      visible: true,
      pcColorClass: 'text-slate-400',
    },
    {
      key: 'contabilidad',
      label: 'Contabilidad',
      shortLabel: 'Contab.',
      icon: BookOpen,
      visible: isAdmin && cMods.contabilidad,
      pcColorClass: 'text-emerald-400',
    },
    {
      key: 'admin',
      label: 'Configuración',
      shortLabel: 'Admin',
      icon: Settings,
      visible: isAdmin && cMods.configuracion,
      pcColorClass: 'text-green-400',
    },
    {
      key: 'actualizaciones',
      label: 'Actualizaciones',
      shortLabel: 'Updates',
      icon: CloudDownload,
      visible: canManageUpdates,
      pcColorClass: 'text-sky-400',
    },
  ];
  const navItems = rawNavItems.filter((item) => item.visible);
  const mobilePrimaryTabs = navItems.slice(0, 4);

  const handleSelect = (k: ModuleKey) => {
    onSelectModule(k);
    setMobileDrawerOpen(false);
  };

  const is24h = user.prefs?.formato_hora === '24';
  const rawHour = now.getHours();
  const displayHour = is24h ? rawHour : rawHour % 12 || 12;
  const ampm = is24h ? '' : rawHour >= 12 ? 'PM' : 'AM';
  const timeStr = `${String(displayHour).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const dateStr = `${DAYS[now.getDay()]} ${now.getDate()} ${MONTHS[now.getMonth()]}`;

  const layoutMode = user.prefs?.layout || 'layout-left';
  const isBottomDesktop = layoutMode === 'layout-bottom';

  const renderDesktopNavBtn = (
    key: ModuleKey,
    label: string,
    Icon: React.FC<{ className?: string }>,
    colorClass: string
  ) => {
    const active = activeModule === key;
    return (
      <button
        key={key}
        type="button"
        title={label}
        onClick={() => handleSelect(key)}
        className={`mx-2.5 flex min-h-[40px] w-[calc(100%-1.25rem)] items-center gap-3.5 rounded-lg px-4 py-2 text-[13px] font-bold transition-colors ${
          collapsed ? 'justify-center px-0' : ''
        } ${
          active
            ? 'bg-blue-600 text-white'
            : `${colorClass} hover:bg-blue-600 hover:text-white`
        }`}
      >
        <Icon className="h-4 w-4 shrink-0" />
        {!collapsed && <span className="truncate">{label}</span>}
      </button>
    );
  };

  return (
    <>
      {/* ==================================================
          MOBILE TOP BAR (Android/Smartphone) — PRESERVED
          ================================================== */}
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-slate-200 bg-white/95 px-3 backdrop-blur-md dark:border-slate-800 dark:bg-slate-900/95 lg:hidden">
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            onClick={() => setMobileDrawerOpen(true)}
            aria-label="Abrir menú"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Menu className="h-5 w-5" />
          </button>
          <img
            src={sys.logo ? buildUploadUrl(company.id, sys.logo) : '/cistek-logo.png'}
            alt={company.nombre}
            className="h-9 w-9 shrink-0 rounded-lg object-cover shadow-xs"
            referrerPolicy="no-referrer"
          />
          <span className="truncate text-sm font-bold text-slate-900 dark:text-white">
            {company.nombre}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={onRequestNotifications}
            aria-label="Activar notificaciones y vibración"
            title={
              notifPermission === 'granted'
                ? 'Notificaciones de pantalla bloqueada activas'
                : 'Activar notificaciones y vibración'
            }
            className={`flex h-11 w-11 items-center justify-center rounded-xl border ${
              notifPermission === 'granted'
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                : 'border-amber-500/40 bg-amber-500/15 text-amber-600 dark:text-amber-400'
            }`}
          >
            {notifPermission === 'granted' ? (
              <BellRing className="h-5 w-5" />
            ) : (
              <Bell className="h-5 w-5" />
            )}
          </button>
          <PWAInstallButton compact />
          <button
            type="button"
            onClick={onOpenChat}
            aria-label="Abrir chat"
            className="relative flex h-11 w-11 items-center justify-center rounded-xl bg-blue-600 text-white"
          >
            <MessageSquare className="h-5 w-5" />
            {unreadTotal > 0 && (
              <span className="absolute -right-1 -top-1 rounded-full bg-red-600 px-1.5 text-[10px] font-bold text-white tabular-nums">
                {unreadTotal}
              </span>
            )}
          </button>
        </div>
      </header>

      {/* MOBILE DRAWER OVERLAY */}
      {mobileDrawerOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/50 backdrop-blur-xs"
            onClick={() => setMobileDrawerOpen(false)}
          />
          <div className="relative z-10 flex h-full w-72 max-w-[85vw] flex-col border-r border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-800">
              <div className="min-w-0">
                <div className="truncate text-sm font-bold text-slate-900 dark:text-white">
                  {user.nombre}
                </div>
                <div className="truncate text-xs text-slate-500">
                  {user.role} · {company.nombre}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMobileDrawerOpen(false)}
                className="flex h-10 w-10 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <nav className="flex-1 space-y-1 overflow-y-auto p-3">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = activeModule === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => handleSelect(item.key)}
                    className={`flex min-h-[44px] w-full items-center gap-3 rounded-xl px-3.5 text-sm font-medium transition-colors ${
                      active
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                    }`}
                  >
                    <Icon className="h-5 w-5 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}

              <div className="my-2 border-t border-slate-200 dark:border-slate-800" />

              <button
                type="button"
                onClick={onRequestNotifications}
                className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl px-3.5 text-sm font-medium text-emerald-600 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-950/30"
              >
                <span className="flex items-center gap-3">
                  <BellRing className="h-5 w-5 shrink-0" />
                  <span>Alertas Pantalla Bloqueada</span>
                </span>
                <span className="text-[11px] font-bold">
                  {notifPermission === 'granted' ? 'Activo' : 'Activar'}
                </span>
              </button>

              <button
                type="button"
                onClick={onToggleWakeLock}
                className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl px-3.5 text-sm font-medium text-blue-600 hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-950/30"
              >
                <span className="flex items-center gap-3">
                  <ShieldCheck className="h-5 w-5 shrink-0" />
                  <span>Mantener Pantalla Alerta</span>
                </span>
                <span className="text-[11px] font-bold">{wakeLockActive ? 'ON' : 'OFF'}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMobileDrawerOpen(false);
                  onOpenPreferences();
                }}
                className="flex min-h-[44px] w-full items-center gap-3 rounded-xl px-3.5 text-sm font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <Paintbrush className="h-5 w-5 shrink-0" />
                <span>Personalizar UI</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileDrawerOpen(false);
                  onOpenBreak();
                }}
                className="flex min-h-[44px] w-full items-center gap-3 rounded-xl px-3.5 text-sm font-medium text-amber-600 hover:bg-amber-50 dark:text-amber-400 dark:hover:bg-amber-950/30"
              >
                <Coffee className="h-5 w-5 shrink-0" />
                <span>Tomar Break</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileDrawerOpen(false);
                  onOpenHelpdesk();
                }}
                className="flex min-h-[44px] w-full items-center gap-3 rounded-xl px-3.5 text-sm font-medium text-teal-600 hover:bg-teal-50 dark:text-teal-400 dark:hover:bg-teal-950/30"
              >
                <Headset className="h-5 w-5 shrink-0" />
                <span>{company.id === 'master' ? 'Bandeja HelpDesk' : 'Soporte CISTek'}</span>
              </button>
            </nav>

            <div className="border-t border-slate-200 p-3 dark:border-slate-800">
              <button
                type="button"
                onClick={onLogout}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-red-600 text-sm font-semibold text-white hover:bg-red-700"
              >
                <LogOut className="h-4 w-4" />
                <span>Cerrar Turno</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MOBILE BOTTOM TAB BAR (Thumb-Zone Ergonomics) */}
      <nav className="fixed bottom-0 left-0 right-0 z-30 grid h-16 grid-cols-5 border-t border-slate-200 bg-white/95 pb-safe backdrop-blur-md dark:border-slate-800 dark:bg-slate-900/95 lg:hidden">
        {mobilePrimaryTabs.map((item) => {
          const Icon = item.icon;
          const active = activeModule === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => handleSelect(item.key)}
              className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium ${
                active ? 'text-blue-600 dark:text-blue-400' : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <Icon className="h-5 w-5" />
              <span className="max-w-[60px] truncate">{item.shortLabel}</span>
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => setMobileDrawerOpen(true)}
          className="flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium text-slate-500 dark:text-slate-400"
        >
          <Menu className="h-5 w-5" />
          <span>Más</span>
        </button>
      </nav>

      {/* ==================================================
          ORIGINAL PC DESKTOP SIDEBAR / BOTTOM BAR (lg and up)
          ================================================== */}
      {isBottomDesktop ? (
        <aside className="hidden h-[75px] w-full shrink-0 items-center justify-between gap-4 border-t border-slate-200 bg-white px-4 dark:border-white/10 dark:bg-[#111827] lg:flex">
          <div className="flex items-center gap-2 overflow-x-auto">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeModule === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => handleSelect(item.key)}
                  className={`flex min-h-[44px] shrink-0 flex-col items-center justify-center gap-1 rounded-lg px-3.5 text-[10px] font-bold whitespace-nowrap transition-colors ${
                    active
                      ? 'bg-blue-600 text-white'
                      : `${item.pcColorClass} hover:bg-blue-600 hover:text-white`
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  <span>{item.shortLabel}</span>
                </button>
              );
            })}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <PWAInstallButton compact />
            <button
              type="button"
              onClick={onOpenPreferences}
              className="flex h-10 w-10 items-center justify-center rounded-lg text-purple-400 hover:bg-slate-800"
              title="Personalizar UI"
            >
              <Paintbrush className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={onOpenBreak}
              className="flex h-10 w-10 items-center justify-center rounded-lg text-amber-400 hover:bg-slate-800"
              title="Tomar Break"
            >
              <Coffee className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="flex h-10 items-center gap-1.5 rounded-lg bg-red-600 px-3 text-xs font-bold text-white hover:bg-red-700"
            >
              <LogOut className="h-4 w-4" />
              <span>Salida</span>
            </button>
          </div>
        </aside>
      ) : (
        <aside
          className={`relative hidden h-screen shrink-0 flex-col border-slate-200 bg-white transition-all duration-300 dark:border-white/10 dark:bg-[#111827] lg:flex ${
            layoutMode === 'layout-right' ? 'border-l' : 'border-r'
          } ${collapsed ? 'w-20' : 'w-[250px]'}`}
        >
          {/* Classic edge collapse bar */}
          <div
            onClick={() => setCollapsed((c) => !c)}
            title="Contraer/Expandir Menú"
            className={`absolute top-0 z-20 h-full w-1.5 cursor-pointer bg-slate-400/15 opacity-0 transition-all hover:bg-blue-500 hover:opacity-100 ${
              layoutMode === 'layout-right' ? 'left-0' : 'right-0'
            }`}
          />

          {/* .nav-top */}
          <div className="shrink-0 border-b border-slate-200 px-3 pt-6 pb-4 dark:border-white/10">
            <div className="mb-3 flex min-h-[56px] items-center justify-center">
              {sys.logo ? (
                <img
                  src={buildUploadUrl(company.id, sys.logo)}
                  alt={company.nombre}
                  className={`rounded-xl object-contain drop-shadow-xs ${
                    collapsed ? 'h-11 w-11' : 'h-16 w-16'
                  }`}
                  referrerPolicy="no-referrer"
                />
              ) : (
                <button
                  type="button"
                  onClick={() => setCollapsed((c) => !c)}
                  className="flex flex-col items-center justify-center gap-1.5 text-center"
                >
                  <img
                    src="/cistek-logo.png"
                    alt="CISTek's ERP"
                    className={`rounded-xl object-cover shadow-sm transition-all ${
                      collapsed ? 'h-11 w-11' : 'h-20 w-20'
                    }`}
                  />
                </button>
              )}
            </div>

            {/* Compact sidebar clock shown when not on Inicio & not collapsed (matching original) */}
            {activeModule !== 'inicio' && !collapsed && (
              <div className="mb-3 rounded-lg border border-slate-200 bg-slate-100/70 p-2.5 text-center dark:border-white/10 dark:bg-white/5">
                <div className="text-[10px] font-medium uppercase text-slate-500 dark:text-slate-400">
                  {dateStr}
                </div>
                <div className="font-mono text-xl font-bold tracking-wider text-slate-900 tabular-nums dark:text-white">
                  {timeStr}
                  {ampm && (
                    <small className="ml-1 text-[11px] font-normal text-slate-500 dark:text-slate-400">
                      {ampm}
                    </small>
                  )}
                </div>
                <div className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-semibold text-sky-500">
                  <Cloud className="h-3 w-3" />
                  <span className="tabular-nums">{weatherTemp}</span>
                </div>
              </div>
            )}

            {/* User info box */}
            {!collapsed && (
              <div className="text-center">
                <div className="truncate text-base font-bold text-amber-500 dark:text-yellow-400">
                  {user.nombre}
                </div>
                <small className="block truncate text-[10px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {user.role}
                </small>
              </div>
            )}
          </div>

          {/* .nav-scroll */}
          <nav className="flex-1 space-y-1 overflow-y-auto py-3">
            {!isPureGymMember &&
              renderDesktopNavBtn('inicio', 'Dashboard Operativo', LayoutDashboard, 'text-slate-500 dark:text-slate-300')}
            {hasGymAccess &&
              renderDesktopNavBtn(
                'gimnasio',
                isPureGymMember ? 'Mi Gimnasio y Rutinas' : 'Gimnasio & Socios',
                Dumbbell,
                'text-cyan-500 dark:text-cyan-400'
              )}
            {renderDesktopNavBtn('usuario', 'Mi Panel Usuario', UserCircle, 'text-amber-500 dark:text-yellow-400')}

            <button
              type="button"
              title="Personalizar UI"
              onClick={onOpenPreferences}
              className={`mx-2.5 flex min-h-[40px] w-[calc(100%-1.25rem)] items-center gap-3.5 rounded-lg px-4 py-2 text-[13px] font-bold text-purple-500 transition-colors hover:bg-blue-600 hover:text-white dark:text-purple-400 ${
                collapsed ? 'justify-center px-0' : ''
              }`}
            >
              <Paintbrush className="h-4 w-4 shrink-0" />
              {!collapsed && <span className="truncate">Personalizar UI</span>}
            </button>

            <div className="my-2 border-b border-slate-200 dark:border-white/10" />

            {navItems
              .filter((i) => !['inicio', 'gimnasio', 'usuario', 'contabilidad', 'admin', 'actualizaciones'].includes(i.key))
              .map((item) => renderDesktopNavBtn(item.key, item.label, item.icon, item.pcColorClass))}

            {(isAdmin && (cMods.contabilidad || cMods.configuracion) || canManageUpdates) && (
              <>
                <div className="my-2 border-b border-slate-200 dark:border-white/10" />
                {isAdmin && cMods.contabilidad &&
                  renderDesktopNavBtn('contabilidad', 'Contabilidad', BookOpen, 'text-emerald-500 dark:text-emerald-400')}
                {isAdmin && cMods.configuracion &&
                  renderDesktopNavBtn('admin', 'Configuración', Settings, 'text-green-600 dark:text-green-400')}
                {canManageUpdates &&
                  renderDesktopNavBtn('actualizaciones', 'Actualizaciones', CloudDownload, 'text-sky-500 dark:text-sky-400')}
              </>
            )}

            <div className="my-2 border-b border-slate-200 dark:border-white/10" />

            <button
              type="button"
              title="Soporte HelpDesk"
              onClick={onOpenHelpdesk}
              className={`mx-2.5 flex min-h-[40px] w-[calc(100%-1.25rem)] items-center gap-3.5 rounded-lg px-4 py-2 text-[13px] font-bold text-teal-600 transition-colors hover:bg-blue-600 hover:text-white dark:text-teal-400 ${
                collapsed ? 'justify-center px-0' : ''
              }`}
            >
              <Headset className="h-4 w-4 shrink-0" />
              {!collapsed && (
                <span className="truncate">
                  {company.id === 'master' ? 'Bandeja HelpDesk' : 'Soporte CISTek'}
                </span>
              )}
            </button>
          </nav>

          {/* .nav-footer */}
          <div className="shrink-0 space-y-2 border-t border-slate-200 p-3 dark:border-white/10">
            {!collapsed && <PWAInstallButton />}
            <button
              type="button"
              title="Tomar Break"
              onClick={onOpenBreak}
              className={`flex min-h-[40px] w-full items-center gap-3 rounded-lg px-3 text-[13px] font-bold text-amber-500 transition-colors hover:bg-amber-500/10 ${
                collapsed ? 'justify-center' : ''
              }`}
            >
              <Coffee className="h-4 w-4 shrink-0" />
              {!collapsed && <span>Break</span>}
            </button>
            <button
              type="button"
              title="Cerrar Sesión"
              onClick={onLogout}
              className="flex min-h-[42px] w-full items-center justify-center gap-2 rounded-lg bg-red-600 px-3 text-sm font-bold text-white transition-colors hover:bg-red-700"
            >
              <LogOut className="h-4 w-4 shrink-0" />
              {!collapsed && <span>Salida</span>}
            </button>
          </div>
        </aside>
      )}
    </>
  );
};
