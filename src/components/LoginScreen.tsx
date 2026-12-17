import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  KeyRound,
  Lock,
  Mail,
  RefreshCw,
  Server,
  ShieldCheck,
  Sparkles,
  UserCheck,
  UserPlus,
  Wifi,
} from 'lucide-react';
import { apiRequest, buildUploadUrl, setAuthToken, setCompanyToken } from '../lib/api';
import { syncCompanyToCloud } from '../lib/cloudMirror';
import { googleSignIn } from '../lib/googleAuth';
import { isOfflineNetworkError } from '../lib/offlineSync';
import {
  buildApiUrl,
  canAutoDiscoverLan,
  discoverLanServers,
  getCustomServerBaseUrl,
  getEffectiveServerOrigin,
  getTunnelHeaders,
  isElectronApp,
  isNativeCapacitorApp,
  isNativeCapacitorLocalOrigin,
  MISSING_ANDROID_SERVER_MSG,
  setCustomServerBaseUrl,
  testServerConnection,
  type DiscoveredServer,
} from '../lib/serverConnection';
import type { FiscalData, PublicCompany, PublicUser } from '../types/erp';
import { PWAInstallButton } from './PWAInstallButton';

interface LoginScreenProps {
  onAuthenticated: (token: string, company: PublicCompany, user: PublicUser) => void;
}

type AuthStep =
  | 'google_entry'
  | 'bootstrap_master'
  | 'google_company_setup'
  | 'manual_register'
  | 'company_login'
  | 'first_admin'
  | 'user_login'
  | 'renew';

const REMEMBER_KEY = 'cistek_remembered_company';

function saveRememberedCompany(comp: PublicCompany): void {
  try {
    localStorage.setItem(
      REMEMBER_KEY,
      JSON.stringify({ id: comp.id, nombre: comp.nombre, correo: comp.correo, sys: comp.sys })
    );
  } catch {
    // Ignore storage limit errors
  }
}

function clearRememberedCompany(): void {
  try {
    localStorage.removeItem(REMEMBER_KEY);
  } catch {
    // Ignore
  }
}

function loadRememberedCompany(): PublicCompany | null {
  try {
    const raw = localStorage.getItem(REMEMBER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PublicCompany>;
    if (!parsed.id) return null;
    return parsed as PublicCompany;
  } catch {
    return null;
  }
}

export const LoginScreen: React.FC<LoginScreenProps> = ({ onAuthenticated }) => {
  const [step, setStep] = useState<AuthStep>('google_entry');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [rememberDevice, setRememberDevice] = useState(true);
  const [isNewTrialCompany, setIsNewTrialCompany] = useState(false);

  // Google onboarding state
  const [setupToken, setSetupToken] = useState('');
  const [setupGoogleEmail, setSetupGoogleEmail] = useState('');
  const [setupCompanyName, setSetupCompanyName] = useState('');
  const [setupUsername, setSetupUsername] = useState('');
  const [setupPassword, setSetupPassword] = useState('');
  const [setupActs, setSetupActs] = useState<string[]>(['tienda']);
  const [setupShowFiscal, setSetupShowFiscal] = useState(false);
  const [setupFiscal, setSetupFiscal] = useState<FiscalData>({});

  // Direct email/password login on main entry
  const [directEmail, setDirectEmail] = useState('');
  const [directPass, setDirectPass] = useState('');

  // Account & company creation (Google linking is inside user panel after sign-in)
  const [manNombre, setManNombre] = useState('');
  const [manCorreo, setManCorreo] = useState('');
  const [manAdminName, setManAdminName] = useState('');
  const [manAdminPass, setManAdminPass] = useState('');
  const [manAdminFullname, setManAdminFullname] = useState('');
  const [manAdminTel, setManAdminTel] = useState('');
  const [manActs, setManActs] = useState<string[]>(['tienda']);
  const [manShowFiscal, setManShowFiscal] = useState(false);
  const [manFiscal, setManFiscal] = useState<FiscalData>({});

  // Manual company login
  const [compLoginEmail, setCompLoginEmail] = useState('');
  const [compLoginPass, setCompLoginPass] = useState('');

  // Connected branch state (remembered device for shift workers)
  const [connectedCompany, setConnectedCompany] = useState<PublicCompany | null>(null);
  const [userIdentifier, setUserIdentifier] = useState('');
  const [userPass, setUserPass] = useState('');

  // First admin fallback state
  const [firstAdminName, setFirstAdminName] = useState('');
  const [firstAdminEmail, setFirstAdminEmail] = useState('');
  const [firstAdminPass, setFirstAdminPass] = useState('');

  // Renew license state
  const [renewEmail, setRenewEmail] = useState('');
  const [renewKey, setRenewKey] = useState('');

  // First-run Master Creator bootstrap state (when no env password or claimed hash exists yet)
  const [masterNeedsBootstrap, setMasterNeedsBootstrap] = useState(false);
  const [creatorEmails, setCreatorEmails] = useState<string[]>([
    'ckriecss@gmail.com',
    'ckriecs@gmail.com',
  ]);
  const [bootstrapEmail, setBootstrapEmail] = useState('ckriecss@gmail.com');
  const [bootstrapPass, setBootstrapPass] = useState('');
  const [bootstrapPassConfirm, setBootstrapPassConfirm] = useState('');

  // Real-Time Server connection (for PC EXE & Android APK sync)
  const [serverOpen, setServerOpen] = useState(() => isNativeCapacitorLocalOrigin());
  const [serverUrlInput, setServerUrlInput] = useState(() => getCustomServerBaseUrl());
  const [serverStatusMsg, setServerStatusMsg] = useState(() => {
    if (!isNativeCapacitorLocalOrigin()) return '';
    return canAutoDiscoverLan()
      ? 'Buscando automáticamente tu PC CISTek ERP en el Wi-Fi...'
      : 'Ingresa la IP de tu PC (ej. http://192.168.1.50:3000) o tu URL HTTPS antes de iniciar sesión.';
  });
  const [serverStatusOk, setServerStatusOk] = useState(false);
  const [testingServer, setTestingServer] = useState(false);
  const [lanIps, setLanIps] = useState<string[]>([]);
  const [discoveringLan, setDiscoveringLan] = useState(false);
  const [discoveredServers, setDiscoveredServers] = useState<DiscoveredServer[]>([]);
  const [copiedIp, setCopiedIp] = useState<string | null>(null);
  const autoDiscoveryRanRef = useRef(false);
  const discoveringLanRef = useRef(false);
  const mountedRef = useRef(true);

  const connectToServer = useCallback(async (rawUrl: string) => {
    const trimmed = rawUrl.trim();
    if (trimmed) setServerUrlInput(trimmed);
    setServerStatusMsg('');
    setServerStatusOk(false);
    setTestingServer(true);
    try {
      const result = await testServerConnection(trimmed);
      if (!mountedRef.current) return;
      if (!result.ok) {
        setServerStatusOk(false);
        setServerStatusMsg(
          result.error || 'No se pudo contactar ese servidor. Verifica IP, puerto 3000 o HTTPS.'
        );
        return;
      }
      setCustomServerBaseUrl(trimmed ? result.origin : null);
      setServerUrlInput(trimmed ? result.origin : '');
      setLanIps(result.lanUrls || []);
      setError('');
      setServerStatusOk(true);
      setServerStatusMsg(`Conectado correctamente a ${result.origin}`);
      window.setTimeout(() => window.location.reload(), 300);
    } finally {
      if (mountedRef.current) setTestingServer(false);
    }
  }, []);

  const handleDiscoverLan = useCallback(
    async (autoConnectSingle = false) => {
      if (discoveringLanRef.current || !canAutoDiscoverLan()) return;
      discoveringLanRef.current = true;
      setDiscoveringLan(true);
      setServerOpen(true);
      setServerStatusOk(false);
      setServerStatusMsg('Buscando PC CISTek ERP en tu Wi-Fi...');
      try {
        const raw = await discoverLanServers(1800);
        if (!mountedRef.current) return;
        const results = isElectronApp() ? raw.filter((srv) => !srv.isSelf) : raw;
        setDiscoveredServers(results);
        if (autoConnectSingle && results.length === 1) {
          setServerStatusOk(true);
          setServerStatusMsg(`PC encontrada (${results[0].host}). Conectando...`);
          discoveringLanRef.current = false;
          setDiscoveringLan(false);
          await connectToServer(results[0].url);
          return;
        }
        if (results.length > 0) {
          setServerStatusOk(true);
          setServerStatusMsg(
            results.length === 1
              ? 'Se encontró CISTek ERP en tu Wi-Fi. Tócalo para conectar:'
              : `Se encontraron ${results.length} equipos CISTek ERP en tu Wi-Fi. Elige tu PC:`
          );
        } else {
          setServerStatusOk(false);
          setServerStatusMsg(
            'No se encontró ninguna PC en este Wi-Fi. Abre CISTek ERP en tu PC, verifica que estén en el mismo Wi-Fi y que el Firewall de Windows permita el puerto 3000 y UDP 41234, o escribe la IP/URL abajo.'
          );
        }
      } finally {
        discoveringLanRef.current = false;
        if (mountedRef.current) setDiscoveringLan(false);
      }
    },
    [connectToServer]
  );

  const handleCopyIp = async (ipUrl: string) => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(ipUrl);
      } else {
        const ta = document.createElement('textarea');
        ta.value = ipUrl;
        ta.setAttribute('readonly', '');
        ta.className = 'fixed -left-[9999px] opacity-0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopiedIp(ipUrl);
      window.setTimeout(() => {
        if (mountedRef.current) {
          setCopiedIp((curr) => (curr === ipUrl ? null : curr));
        }
      }, 2000);
    } catch {
      // Ignore clipboard restrictions
    }
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (autoDiscoveryRanRef.current) return;
    autoDiscoveryRanRef.current = true;

    if (isNativeCapacitorLocalOrigin() && canAutoDiscoverLan()) {
      void handleDiscoverLan(true);
    }

    if (!isNativeCapacitorApp()) {
      const origin = getEffectiveServerOrigin();
      fetch(`${origin}/api/server-info`, { headers: getTunnelHeaders(origin) })
        .then((r) =>
          r.ok && (r.headers.get('content-type') || '').includes('application/json') ? r.json() : null
        )
        .then((d: { lanUrls?: string[] } | null) => {
          if (mountedRef.current && Array.isArray(d?.lanUrls) && d.lanUrls.length > 0) {
            setLanIps(d.lanUrls);
          }
        })
        .catch(() => {});
    }
  }, [handleDiscoverLan]);

  useEffect(() => {
    let active = true;
    (async () => {
      let needsSetup = false;
      try {
        if (!isNativeCapacitorLocalOrigin()) {
          try {
            const status = await apiRequest<{
              masterBootstrapped?: boolean;
              envConfigured?: boolean;
              defaultCreatorEmail?: string;
              creatorEmails?: string[];
            }>('/api/auth/status');
            if (!active) return;
            if (Array.isArray(status.creatorEmails) && status.creatorEmails.length > 0) {
              setCreatorEmails(status.creatorEmails);
              const defEmail = status.defaultCreatorEmail?.trim().toLowerCase();
              setBootstrapEmail(
                defEmail && status.creatorEmails.includes(defEmail)
                  ? defEmail
                  : status.creatorEmails[0]
              );
            }
            needsSetup = !status.masterBootstrapped && !status.envConfigured;
            setMasterNeedsBootstrap(needsSetup);
          } catch {
            // Keep default login if server status is temporarily unreachable
          }
        }

        const remembered = loadRememberedCompany();
        if (remembered?.id) {
          try {
            const ctx = await apiRequest<{
              companyToken: string;
              needsFirstAdmin: boolean;
              company: PublicCompany;
            }>(`/api/auth/company-context/${encodeURIComponent(remembered.id)}`);
            if (!active) return;
            setCompanyToken(ctx.companyToken);
            setConnectedCompany(ctx.company);
            saveRememberedCompany(ctx.company);
            setFirstAdminEmail(ctx.company.correo || '');
            setStep(ctx.needsFirstAdmin ? 'first_admin' : 'user_login');
          } catch (ctxErr) {
            const apiErr = ctxErr as Error & { expired?: boolean; correo?: string };
            if (apiErr.expired) {
              setRenewEmail(apiErr.correo || remembered.correo || '');
              setError(apiErr.message);
              setStep('renew');
            } else {
              if (!isOfflineNetworkError(ctxErr)) {
                clearRememberedCompany();
              }
              setStep(needsSetup ? 'bootstrap_master' : 'google_entry');
            }
          }
        } else {
          setStep(needsSetup ? 'bootstrap_master' : 'google_entry');
        }
      } catch {
        if (active) setStep('google_entry');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const toggleActivity = (list: string[], setList: React.Dispatch<React.SetStateAction<string[]>>, key: string) => {
    setList((prev) => {
      if (prev.includes(key)) {
        return prev.length > 1 ? prev.filter((k) => k !== key) : prev;
      }
      return [...prev, key];
    });
  };

  const handleGoogleLogin = async () => {
    setError('');
    setSuccess('');
    setSubmitting(true);
    try {
      if (isNativeCapacitorLocalOrigin()) {
        setServerOpen(true);
        throw new Error(MISSING_ANDROID_SERVER_MSG);
      }
      const { accessToken } = await googleSignIn();
      const googleLoginUrl = buildApiUrl('/api/auth/google-login');
      const rawRes = await fetch(googleLoginUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
          ...getTunnelHeaders(googleLoginUrl),
        },
        body: JSON.stringify({ companyId: connectedCompany?.id }),
      });
      const contentType = rawRes.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        throw new Error(
          'El servidor no respondió con JSON válido. Verifica la dirección en "Conexión Servidor en Tiempo Real".'
        );
      }
      const data = await rawRes.json();
      if (!rawRes.ok) {
        if (data?.expired) {
          setRenewEmail(data.correo || '');
          setStep('renew');
        }
        throw new Error(data?.error || 'Error al iniciar sesión con Google');
      }

      if (data.mode === 'user') {
        if (rememberDevice && data.company?.id !== 'master') {
          saveRememberedCompany(data.company);
        }
        void syncCompanyToCloud(data.company, {
          username: data.user?.nombre,
          role: data.user?.role,
        });
        setAuthToken(data.token);
        onAuthenticated(data.token, data.company, data.user);
      } else if (data.mode === 'needs_company_setup') {
        setSetupToken(data.setupToken || '');
        setSetupGoogleEmail(data.googleEmail || '');
        const suggestedUser = (data.googleName || data.googleEmail?.split('@')[0] || 'Admin')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 40);
        setSetupUsername(suggestedUser);
        setSetupCompanyName('');
        setSetupPassword('');
        setSetupActs(['tienda']);
        setSetupShowFiscal(false);
        setSetupFiscal({});
        setStep('google_company_setup');
      } else if (data.mode === 'company') {
        setCompanyToken(data.companyToken);
        setConnectedCompany(data.company);
        setIsNewTrialCompany(Boolean(data.isNewCompany));
        if (rememberDevice) saveRememberedCompany(data.company);
        void syncCompanyToCloud(data.company, {
          plan: data.company.plan || 'Prueba 30 Días',
          role: 'admin',
        });
        setFirstAdminEmail(data.company?.correo || '');
        setStep(data.needsFirstAdmin ? 'first_admin' : 'user_login');
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleDirectEmailLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    setSubmitting(true);
    try {
      const res = await apiRequest<{
        mode: 'user' | 'company';
        token?: string;
        companyToken?: string;
        needsFirstAdmin?: boolean;
        company: PublicCompany;
        user?: PublicUser;
      }>('/api/auth/direct-email-login', {
        method: 'POST',
        body: JSON.stringify({
          correo: directEmail,
          password: directPass,
        }),
      });
      if (res.mode === 'user' && res.token && res.user) {
        if (rememberDevice && res.company?.id !== 'master') {
          saveRememberedCompany(res.company);
        }
        setAuthToken(res.token);
        onAuthenticated(res.token, res.company, res.user);
      } else if (res.mode === 'company' && res.companyToken) {
        setCompanyToken(res.companyToken);
        setConnectedCompany(res.company);
        if (rememberDevice) saveRememberedCompany(res.company);
        setFirstAdminEmail(res.company?.correo || directEmail);
        setStep(res.needsFirstAdmin ? 'first_admin' : 'user_login');
      }
    } catch (err) {
      const apiErr = err as Error & { expired?: boolean; correo?: string; needsBootstrap?: boolean };
      if (apiErr.needsBootstrap) {
        setMasterNeedsBootstrap(true);
        const entered = directEmail.trim().toLowerCase();
        if (creatorEmails.includes(entered)) {
          setBootstrapEmail(entered);
        }
        setStep('bootstrap_master');
      } else if (apiErr.expired) {
        setRenewEmail(apiErr.correo || directEmail);
        setStep('renew');
      }
      setError(apiErr.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleBootstrapMaster = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    const pass = bootstrapPass.trim();
    if (pass.length < 6) {
      setError('La contraseña de creador debe tener al menos 6 caracteres.');
      return;
    }
    if (pass !== bootstrapPassConfirm.trim()) {
      setError('Las contraseñas no coinciden.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiRequest<{
        token: string;
        company: PublicCompany;
        user: PublicUser;
      }>('/api/auth/bootstrap-master', {
        method: 'POST',
        body: JSON.stringify({
          correo: bootstrapEmail,
          password: pass,
        }),
      });
      setMasterNeedsBootstrap(false);
      setBootstrapPass('');
      setBootstrapPassConfirm('');
      setAuthToken(res.token);
      onAuthenticated(res.token, res.company, res.user);
    } catch (err) {
      const apiErr = err as Error & { status?: number };
      if (apiErr.status === 409) {
        setMasterNeedsBootstrap(false);
        setStep('google_entry');
      }
      setError(apiErr.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleManualRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    setSubmitting(true);
    try {
      const res = await apiRequest<{
        success: boolean;
        token: string;
        company: PublicCompany;
        user: PublicUser;
      }>('/api/auth/company-register', {
        method: 'POST',
        body: JSON.stringify({
          reg_nombre: manNombre,
          reg_correo: manCorreo,
          reg_password: manAdminPass,
          reg_admin: manAdminName,
          reg_admin_pass: manAdminPass,
          reg_admin_fullname: manAdminFullname,
          reg_admin_tel: manAdminTel,
          reg_admin_email: manCorreo,
          reg_actividades: manActs,
          fiscal: manShowFiscal ? manFiscal : undefined,
        }),
      });
      if (rememberDevice && res.company) {
        saveRememberedCompany(res.company);
      }
      void syncCompanyToCloud(res.company, {
        plan: res.company?.plan || 'Prueba 30 Días',
        username: res.user?.nombre,
        role: 'admin',
      });
      setAuthToken(res.token);
      onAuthenticated(res.token, res.company, res.user);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleCompanyLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const data = await apiRequest<{
        companyToken: string;
        needsFirstAdmin: boolean;
        company: PublicCompany;
      }>('/api/auth/company-login', {
        method: 'POST',
        body: JSON.stringify({ correo: compLoginEmail, password: compLoginPass }),
      });
      setCompanyToken(data.companyToken);
      setConnectedCompany(data.company);
      if (rememberDevice) saveRememberedCompany(data.company);
      setFirstAdminEmail(data.company?.correo || '');
      setStep(data.needsFirstAdmin ? 'first_admin' : 'user_login');
    } catch (err) {
      const apiErr = err as Error & { expired?: boolean; correo?: string };
      if (apiErr.expired) {
        setRenewEmail(apiErr.correo || compLoginEmail);
        setStep('renew');
      }
      setError(apiErr.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleCompleteGoogleSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    setSubmitting(true);
    try {
      const googleSetupUrl = buildApiUrl('/api/auth/google-complete-setup');
      const rawRes = await fetch(googleSetupUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${setupToken}`,
          ...getTunnelHeaders(googleSetupUrl),
        },
        body: JSON.stringify({
          companyName: setupCompanyName,
          username: setupUsername,
          password: setupPassword,
          actividades: setupActs,
          fiscal: setupShowFiscal ? setupFiscal : undefined,
        }),
      });
      const contentType = rawRes.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        throw new Error(
          'El servidor no respondió con JSON válido. Verifica la conexión con el servidor ERP.'
        );
      }
      const data = await rawRes.json();
      if (!rawRes.ok) {
        throw new Error(data?.error || 'No se pudo crear la empresa.');
      }
      if (rememberDevice && data.company) {
        saveRememberedCompany(data.company);
      }
      void syncCompanyToCloud(data.company, {
        plan: data.company?.plan || 'Prueba 30 Días',
        username: data.user?.nombre,
        role: 'admin',
      });
      setAuthToken(data.token);
      onAuthenticated(data.token, data.company, data.user);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateFirstAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await apiRequest('/api/auth/create-first-admin', {
        method: 'POST',
        useCompanyToken: true,
        body: JSON.stringify({
          nombre: firstAdminName,
          correo: firstAdminEmail,
          password: firstAdminPass,
        }),
      });
      if (connectedCompany && rememberDevice) {
        saveRememberedCompany(connectedCompany);
      }
      setIsNewTrialCompany(false);
      setSuccess('Administrador inicial creado. Ya puedes iniciar sesión con tu usuario y contraseña.');
      setUserIdentifier(firstAdminName);
      setStep('user_login');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleRenewLicense = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const res = await apiRequest<{ vencimiento: string }>('/api/auth/renew-license', {
        method: 'POST',
        body: JSON.stringify({ correo: renewEmail, key: renewKey }),
      });
      setSuccess(`Licencia renovada exitosamente hasta ${res.vencimiento}. Inicia sesión para entrar.`);
      setStep('google_entry');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleUserLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const res = await apiRequest<{ token: string; company: PublicCompany; user: PublicUser }>(
        '/api/auth/user-login',
        {
          method: 'POST',
          useCompanyToken: true,
          body: JSON.stringify({
            companyId: connectedCompany?.id,
            identifier: userIdentifier,
            password: userPass,
          }),
        }
      );
      if (rememberDevice) saveRememberedCompany(res.company);
      setAuthToken(res.token);
      onAuthenticated(res.token, res.company, res.user);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const renderActivitySelector = (
    selected: string[],
    setSelected: React.Dispatch<React.SetStateAction<string[]>>
  ) => (
    <div>
      <label className="mb-1.5 block text-xs font-medium text-slate-600 dark:text-slate-300">
        Actividades de la Empresa * (puedes elegir una o varias)
      </label>
      <div className="grid grid-cols-3 gap-2">
        {[
          { key: 'tienda', label: 'Tienda POS' },
          { key: 'restaurante', label: 'Restaurante' },
          { key: 'gimnasio', label: 'Gimnasio' },
        ].map((act) => {
          const active = selected.includes(act.key);
          return (
            <button
              key={act.key}
              type="button"
              onClick={() => toggleActivity(selected, setSelected, act.key)}
              className={`min-h-[38px] rounded-xl border px-2 text-xs font-bold transition ${
                active
                  ? 'border-blue-500 bg-blue-600 text-white shadow-xs'
                  : 'border-slate-200 bg-slate-50 text-slate-600 hover:border-slate-300 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300'
              }`}
            >
              {act.label}
            </button>
          );
        })}
      </div>
    </div>
  );

  const renderFiscalSection = (
    open: boolean,
    setOpen: React.Dispatch<React.SetStateAction<boolean>>,
    fiscal: FiscalData,
    setFiscal: React.Dispatch<React.SetStateAction<FiscalData>>
  ) => (
    <div className="rounded-xl border border-slate-200 bg-slate-50/70 dark:border-slate-800 dark:bg-slate-950/60">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-xs font-semibold text-slate-700 dark:text-slate-200"
      >
        <span>Datos Fiscales (Opcional · RFC, Razón Social, Régimen)</span>
        {open ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
      </button>
      {open && (
        <div className="grid grid-cols-1 gap-2 border-t border-slate-200 p-3 dark:border-slate-800 sm:grid-cols-2">
          <input
            type="text"
            value={fiscal.rfc || ''}
            onChange={(e) => setFiscal((p) => ({ ...p, rfc: e.target.value.toUpperCase() }))}
            placeholder="RFC (ej. XAXX010101000)"
            className="min-h-[38px] rounded-lg border border-slate-200 bg-white px-3 text-xs uppercase dark:border-slate-700 dark:bg-slate-900"
          />
          <input
            type="text"
            value={fiscal.codigoPostal || ''}
            onChange={(e) => setFiscal((p) => ({ ...p, codigoPostal: e.target.value }))}
            placeholder="Código Postal Fiscal"
            className="min-h-[38px] rounded-lg border border-slate-200 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-900"
          />
          <input
            type="text"
            value={fiscal.razonSocial || ''}
            onChange={(e) => setFiscal((p) => ({ ...p, razonSocial: e.target.value }))}
            placeholder="Razón Social"
            className="min-h-[38px] rounded-lg border border-slate-200 bg-white px-3 text-xs sm:col-span-2 dark:border-slate-700 dark:bg-slate-900"
          />
          <input
            type="text"
            value={fiscal.regimenFiscal || ''}
            onChange={(e) => setFiscal((p) => ({ ...p, regimenFiscal: e.target.value }))}
            placeholder="Régimen Fiscal (ej. 612 / 601)"
            className="min-h-[38px] rounded-lg border border-slate-200 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-900"
          />
          <input
            type="text"
            value={fiscal.usoCfdi || ''}
            onChange={(e) => setFiscal((p) => ({ ...p, usoCfdi: e.target.value }))}
            placeholder="Uso CFDI (ej. G03)"
            className="min-h-[38px] rounded-lg border border-slate-200 bg-white px-3 text-xs dark:border-slate-700 dark:bg-slate-900"
          />
          <input
            type="text"
            value={fiscal.direccionFiscal || ''}
            onChange={(e) => setFiscal((p) => ({ ...p, direccionFiscal: e.target.value }))}
            placeholder="Dirección Fiscal completa"
            className="min-h-[38px] rounded-lg border border-slate-200 bg-white px-3 text-xs sm:col-span-2 dark:border-slate-700 dark:bg-slate-900"
          />
        </div>
      )}
    </div>
  );

  const renderGoogleButton = (label = 'Iniciar Sesión con Google') => (
    <button
      type="button"
      disabled={submitting}
      onClick={handleGoogleLogin}
      className="flex min-h-[48px] w-full items-center justify-center gap-3 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 shadow-xs transition-colors hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
    >
      <svg className="h-5 w-5 shrink-0" viewBox="0 0 48 48" aria-hidden="true">
        <path
          fill="#EA4335"
          d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
        />
        <path
          fill="#4285F4"
          d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
        />
        <path
          fill="#FBBC05"
          d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
        />
        <path
          fill="#34A853"
          d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
        />
      </svg>
      <span>{submitting ? 'Conectando con Google...' : label}</span>
    </button>
  );

  const handleDisconnectCompany = () => {
    clearRememberedCompany();
    setCompanyToken(null);
    setConnectedCompany(null);
    setIsNewTrialCompany(false);
    setUserIdentifier('');
    setUserPass('');
    setError('');
    setStep('google_entry');
  };

  const handleTestAndSaveServer = async (overrideUrl?: string) => {
    await connectToServer(typeof overrideUrl === 'string' ? overrideUrl : serverUrlInput);
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-950 text-slate-200">
        <div className="text-sm font-medium">Cargando sistema...</div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col justify-between bg-slate-50 px-4 py-6 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <div className="mx-auto flex w-full max-w-md items-center justify-between">
        <div className="flex items-center gap-2.5">
          <img
            src="/cistek-logo.png"
            alt="CISTek's ERP"
            className="h-10 w-10 rounded-xl object-cover shadow-xs"
          />
          <span className="text-lg font-bold tracking-tight">CISTek&apos;s ERP</span>
        </div>
        <PWAInstallButton compact />
      </div>

      <main className="mx-auto my-8 w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:p-8">
        <div className="mb-5 flex justify-center">
          {connectedCompany?.sys?.logo ? (
            <img
              src={buildUploadUrl(connectedCompany.id, connectedCompany.sys.logo)}
              alt={connectedCompany.nombre}
              className="h-20 w-20 rounded-2xl object-contain"
              referrerPolicy="no-referrer"
            />
          ) : (
            <img
              src="/cistek-logo.png"
              alt="CISTek's ERP"
              className="h-24 w-24 rounded-2xl object-cover shadow-md"
            />
          )}
        </div>

        {error && (
          <div className="mb-4 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
            {error}
          </div>
        )}
        {success && (
          <div className="mb-4 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-700 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-300">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{success}</span>
          </div>
        )}

        {step === 'bootstrap_master' && (
          <form onSubmit={handleBootstrapMaster} className="space-y-4">
            <div className="flex items-start gap-2.5 rounded-xl border border-blue-500/40 bg-blue-500/10 p-3 text-xs text-blue-700 dark:text-blue-300">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
              <div>
                <div className="font-bold">Activación Inicial de Creador</div>
                <div className="mt-0.5 opacity-90">
                  Define la contraseña inicial para activar ambos correos creadores (
                  {creatorEmails.join(' y ')}). Este paso se bloquea automáticamente al completarse.
                </div>
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                Correo Creador con el que entrarás
              </label>
              <select
                value={bootstrapEmail}
                onChange={(e) => setBootstrapEmail(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-950"
              >
                {creatorEmails.map((email) => (
                  <option key={email} value={email}>
                    {email}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                Contraseña de Creador (mínimo 6 caracteres)
              </label>
              <input
                type="password"
                required
                minLength={6}
                autoComplete="new-password"
                value={bootstrapPass}
                onChange={(e) => setBootstrapPass(e.target.value)}
                placeholder="Ingresa la contraseña"
                className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-sm outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-950"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                Confirmar Contraseña
              </label>
              <input
                type="password"
                required
                minLength={6}
                autoComplete="new-password"
                value={bootstrapPassConfirm}
                onChange={(e) => setBootstrapPassConfirm(e.target.value)}
                placeholder="Repite la contraseña"
                className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-sm outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-950"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-blue-700 disabled:opacity-60"
            >
              <ShieldCheck className="h-4 w-4" />
              <span>{submitting ? 'Activando cuentas...' : 'Activar Cuentas Creadoras y Entrar'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setError('');
                setStep('google_entry');
              }}
              className="min-h-[40px] w-full rounded-xl border border-slate-200 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              Ir al inicio de sesión normal
            </button>
          </form>
        )}

        {step === 'google_entry' && (
          <div className="space-y-4">
            <div className="text-center">
              <h1 className="text-xl font-bold text-slate-900 dark:text-white">
                Bienvenido a CISTek&apos;s ERP
              </h1>
              <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                Inicia sesión con tu cuenta de Google o entra directamente con tu correo y contraseña.
              </p>
            </div>

            {masterNeedsBootstrap && (
              <button
                type="button"
                onClick={() => {
                  setError('');
                  setStep('bootstrap_master');
                }}
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-blue-500/40 bg-blue-500/10 px-3 py-2.5 text-xs font-semibold text-blue-700 transition hover:bg-blue-500/15 dark:text-blue-300"
              >
                <ShieldCheck className="h-4 w-4 shrink-0" />
                <span>Primera vez: Activar contraseña de creador</span>
              </button>
            )}

            {renderGoogleButton('Iniciar Sesión con Google')}

            <div className="relative flex items-center py-1">
              <div className="flex-grow border-t border-slate-200 dark:border-slate-800" />
              <span className="mx-3 shrink-0 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                o inicia sesión con correo
              </span>
              <div className="flex-grow border-t border-slate-200 dark:border-slate-800" />
            </div>

            <form onSubmit={handleDirectEmailLogin} className="space-y-2.5 text-left">
              <div className="relative">
                <Mail className="pointer-events-none absolute left-3.5 top-3.5 h-4 w-4 text-slate-400" />
                <input
                  type="email"
                  required
                  value={directEmail}
                  onChange={(e) => setDirectEmail(e.target.value)}
                  placeholder="Correo electrónico"
                  className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 pl-10 pr-3.5 text-sm outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-3.5 top-3.5 h-4 w-4 text-slate-400" />
                <input
                  type="password"
                  required
                  value={directPass}
                  onChange={(e) => setDirectPass(e.target.value)}
                  placeholder="Contraseña"
                  className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 pl-10 pr-3.5 text-sm outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              <button
                type="submit"
                disabled={submitting}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-blue-700 disabled:opacity-60"
              >
                <UserCheck className="h-4 w-4" />
                <span>{submitting ? 'Entrando...' : 'Iniciar Sesión'}</span>
              </button>
            </form>

            <div className="border-t border-slate-200 pt-3 text-center dark:border-slate-800">
              <button
                type="button"
                onClick={() => {
                  setError('');
                  setSuccess('');
                  setStep('manual_register');
                }}
                className="flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm font-semibold text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-100 dark:hover:bg-slate-800"
              >
                <UserPlus className="h-4 w-4 text-emerald-500" />
                <span>Crear cuenta</span>
              </button>
            </div>
          </div>
        )}

        {step === 'manual_register' && (
          <form onSubmit={handleManualRegister} className="space-y-3">
            <div>
              <h1 className="text-lg font-bold text-slate-900 dark:text-white">Crear cuenta</h1>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Activa 30 días gratis para tu empresa. Una vez dentro podrás vincular tu cuenta de Google.
              </p>
            </div>

            <input
              type="text"
              required
              minLength={2}
              value={manNombre}
              onChange={(e) => setManNombre(e.target.value)}
              placeholder="Nombre de la Empresa *"
              className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-xs dark:border-slate-700 dark:bg-slate-950"
            />

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <input
                type="email"
                required
                value={manCorreo}
                onChange={(e) => setManCorreo(e.target.value)}
                placeholder="Correo electrónico *"
                className="min-h-[42px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs dark:border-slate-700 dark:bg-slate-950"
              />
              <input
                type="password"
                required
                minLength={6}
                value={manAdminPass}
                onChange={(e) => setManAdminPass(e.target.value)}
                placeholder="Contraseña (6+ caracteres) *"
                className="min-h-[42px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs dark:border-slate-700 dark:bg-slate-950"
              />
            </div>

            {renderActivitySelector(manActs, setManActs)}

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <input
                type="text"
                required
                minLength={2}
                value={manAdminName}
                onChange={(e) => setManAdminName(e.target.value)}
                placeholder="Usuario Administrador *"
                className="min-h-[42px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs dark:border-slate-700 dark:bg-slate-950"
              />
              <input
                type="text"
                value={manAdminTel}
                onChange={(e) => setManAdminTel(e.target.value)}
                placeholder="Teléfono (opcional)"
                className="min-h-[42px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs dark:border-slate-700 dark:bg-slate-950"
              />
              <input
                type="text"
                value={manAdminFullname}
                onChange={(e) => setManAdminFullname(e.target.value)}
                placeholder="Nombre completo (opcional)"
                className="min-h-[38px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs sm:col-span-2 dark:border-slate-700 dark:bg-slate-950"
              />
            </div>

            {renderFiscalSection(manShowFiscal, setManShowFiscal, manFiscal, setManFiscal)}

            <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
              <input
                type="checkbox"
                checked={rememberDevice}
                onChange={(e) => setRememberDevice(e.target.checked)}
              />
              <span>Recordar empresa en este equipo</span>
            </label>

            <button
              type="submit"
              disabled={submitting}
              className="min-h-[44px] w-full rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
            >
              {submitting ? 'Creando cuenta...' : 'Crear Cuenta y Activar 30 Días'}
            </button>
            <button
              type="button"
              onClick={() => {
                setError('');
                setStep('google_entry');
              }}
              className="min-h-[38px] w-full rounded-xl border border-slate-200 text-xs font-medium text-slate-600 dark:border-slate-700 dark:text-slate-300"
            >
              Volver a Iniciar Sesión
            </button>
          </form>
        )}

        {step === 'company_login' && (
          <form onSubmit={handleCompanyLogin} className="space-y-4">
            <div>
              <h1 className="text-lg font-bold text-slate-900 dark:text-white">
                Conectar Empresa Manual
              </h1>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Ingresa el correo y contraseña de tu empresa para acceder a turnos de empleados.
              </p>
            </div>
            <input
              type="email"
              required
              value={compLoginEmail}
              onChange={(e) => setCompLoginEmail(e.target.value)}
              placeholder="Correo de empresa"
              className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
            <input
              type="password"
              required
              value={compLoginPass}
              onChange={(e) => setCompLoginPass(e.target.value)}
              placeholder="Contraseña de empresa"
              className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
            <button
              type="submit"
              disabled={submitting}
              className="min-h-[44px] w-full rounded-xl bg-blue-600 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
            >
              {submitting ? 'Verificando...' : 'Conectar Empresa'}
            </button>
            <button
              type="button"
              onClick={() => {
                setError('');
                setStep('google_entry');
              }}
              className="min-h-[40px] w-full rounded-xl border border-slate-200 text-xs font-medium text-slate-600 dark:border-slate-700 dark:text-slate-300"
            >
              Volver a Iniciar Sesión con Google
            </button>
          </form>
        )}

        {step === 'google_company_setup' && (
          <form onSubmit={handleCompleteGoogleSetup} className="space-y-3.5">
            <div className="flex items-start gap-2.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs text-emerald-700 dark:text-emerald-300">
              <Sparkles className="mt-0.5 h-4 w-4 shrink-0" />
              <div>
                <div className="font-bold">Cuenta nueva · Activa 30 días gratis</div>
                <div className="mt-0.5 font-mono text-[11px] opacity-90">{setupGoogleEmail}</div>
              </div>
            </div>

            <div>
              <h1 className="text-lg font-bold text-slate-900 dark:text-white">
                Datos de tu Empresa
              </h1>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Completa los datos para crear tu primer usuario administrador y activar los 30 días de prueba.
              </p>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                Nombre de la Empresa *
              </label>
              <input
                type="text"
                required
                minLength={2}
                value={setupCompanyName}
                onChange={(e) => setSetupCompanyName(e.target.value)}
                placeholder="Ej. Mi Negocio, Gimnasio o Sucursal Centro"
                className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-sm outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-950"
              />
            </div>

            {renderActivitySelector(setupActs, setSetupActs)}

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                Usuario Principal (Administrador) *
              </label>
              <input
                type="text"
                required
                minLength={2}
                value={setupUsername}
                onChange={(e) => setSetupUsername(e.target.value)}
                placeholder="Ej. Admin"
                className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-sm outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-950"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                Contraseña Principal *
              </label>
              <input
                type="password"
                required
                minLength={6}
                value={setupPassword}
                onChange={(e) => setSetupPassword(e.target.value)}
                placeholder="Mínimo 6 caracteres"
                className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-sm outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-950"
              />
            </div>

            {renderFiscalSection(setupShowFiscal, setSetupShowFiscal, setupFiscal, setSetupFiscal)}

            <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
              <input
                type="checkbox"
                checked={rememberDevice}
                onChange={(e) => setRememberDevice(e.target.checked)}
              />
              <span>Recordar empresa en este equipo para turnos de empleados</span>
            </label>

            <button
              type="submit"
              disabled={submitting}
              className="min-h-[44px] w-full rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-emerald-700 disabled:opacity-60"
            >
              {submitting ? 'Activando empresa...' : 'Crear Empresa y Activar 30 Días'}
            </button>

            <button
              type="button"
              onClick={() => {
                setError('');
                setSetupToken('');
                setStep('google_entry');
              }}
              className="min-h-[40px] w-full rounded-xl border border-slate-200 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              Usar otra cuenta de Google
            </button>
          </form>
        )}

        {step === 'renew' && (
          <form onSubmit={handleRenewLicense} className="space-y-4">
            <div className="flex items-center gap-2 text-amber-600">
              <KeyRound className="h-5 w-5" />
              <h1 className="text-xl font-bold text-slate-900 dark:text-white">Renovar Licencia</h1>
            </div>
            <input
              type="email"
              required
              placeholder="Correo Corporativo"
              value={renewEmail}
              onChange={(e) => setRenewEmail(e.target.value)}
              className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
            <input
              type="text"
              required
              placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"
              value={renewKey}
              onChange={(e) => setRenewKey(e.target.value.toUpperCase())}
              className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-center font-mono text-sm font-bold tracking-wider uppercase dark:border-slate-700 dark:bg-slate-950"
            />
            <button
              type="submit"
              disabled={submitting}
              className="min-h-[44px] w-full rounded-xl bg-amber-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-amber-700"
            >
              Validar Key y Renovar
            </button>
            <button
              type="button"
              onClick={() => {
                setError('');
                setStep('google_entry');
              }}
              className="min-h-[44px] w-full rounded-xl border border-slate-200 text-sm font-medium text-slate-700 dark:border-slate-700 dark:text-slate-300"
            >
              Volver a Iniciar Sesión con Google
            </button>
          </form>
        )}

        {step === 'first_admin' && (
          <form onSubmit={handleCreateFirstAdmin} className="space-y-4">
            {isNewTrialCompany && (
              <div className="flex items-start gap-2.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs text-emerald-700 dark:text-emerald-300">
                <Sparkles className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <div className="font-bold">¡Prueba gratuita de 30 días activada!</div>
                  <div className="mt-0.5 opacity-90">
                    Crea tu primer usuario administrador para comenzar.
                  </div>
                </div>
              </div>
            )}
            <h1 className="text-xl font-bold text-slate-900 dark:text-white">Crear Primer Administrador</h1>
            <input
              type="text"
              required
              placeholder="Nombre de Usuario Administrador"
              value={firstAdminName}
              onChange={(e) => setFirstAdminName(e.target.value)}
              className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
            <input
              type="email"
              placeholder="Correo Gmail del usuario"
              value={firstAdminEmail}
              onChange={(e) => setFirstAdminEmail(e.target.value)}
              className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
            <input
              type="password"
              required
              minLength={6}
              placeholder="Contraseña"
              value={firstAdminPass}
              onChange={(e) => setFirstAdminPass(e.target.value)}
              className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
            <button
              type="submit"
              disabled={submitting}
              className="min-h-[44px] w-full rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700"
            >
              Crear Administrador
            </button>
            <button
              type="button"
              onClick={handleDisconnectCompany}
              className="min-h-[40px] w-full rounded-xl border border-slate-200 text-xs font-medium text-slate-600 dark:border-slate-700 dark:text-slate-300"
            >
              Volver a Iniciar Sesión con Google
            </button>
          </form>
        )}

        {step === 'user_login' && connectedCompany && (
          <form onSubmit={handleUserLogin} className="space-y-4">
            <div>
              <h1 className="text-xl font-bold text-slate-900 dark:text-white">Inicio de Turno</h1>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Sucursal: <strong className="text-slate-800 dark:text-slate-200">{connectedCompany.nombre}</strong>
                {connectedCompany.plan && (
                  <span className="ml-2 font-mono text-[11px] text-emerald-600 dark:text-emerald-400">
                    ({connectedCompany.plan})
                  </span>
                )}
              </p>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                Usuario o Gmail de Empleado / Socio
              </label>
              <input
                type="text"
                required
                value={userIdentifier}
                onChange={(e) => setUserIdentifier(e.target.value)}
                placeholder="usuario o correo@gmail.com"
                className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-sm outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                Contraseña
              </label>
              <input
                type="password"
                required
                value={userPass}
                onChange={(e) => setUserPass(e.target.value)}
                placeholder="••••••••"
                className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-sm outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
            <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
              <input
                type="checkbox"
                checked={rememberDevice}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setRememberDevice(checked);
                  if (checked) saveRememberedCompany(connectedCompany);
                  else clearRememberedCompany();
                }}
              />
              <span>Recordar sucursal en este equipo</span>
            </label>
            <button
              type="submit"
              disabled={submitting}
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-blue-700 disabled:opacity-60"
            >
              <UserCheck className="h-4 w-4" />
              <span>{submitting ? 'Verificando...' : 'Iniciar Sesión'}</span>
            </button>
            {renderGoogleButton('Iniciar Sesión con Google')}
            <button
              type="button"
              onClick={handleDisconnectCompany}
              className="min-h-[44px] w-full rounded-xl border border-red-200 text-xs font-semibold text-red-600 hover:bg-red-50 dark:border-red-900/40 dark:text-red-400 dark:hover:bg-red-950/30"
            >
              Cambiar de Empresa / Volver a Google
            </button>
          </form>
        )}

        {/* REAL-TIME SERVER SYNC CONFIG FOR PC EXE & ANDROID */}
        <div className="mt-5 border-t border-slate-200 pt-4 dark:border-slate-800">
          {isElectronApp() && lanIps.length > 0 && !getCustomServerBaseUrl() && (
            <div className="mb-3 flex items-center justify-between gap-2 rounded-xl border border-blue-200 bg-blue-50/70 px-3 py-2 text-[11px] dark:border-blue-900/50 dark:bg-blue-950/30">
              <div className="min-w-0">
                <div className="font-semibold text-blue-700 dark:text-blue-300">
                  IP para celulares (mismo Wi-Fi)
                </div>
                <div className="truncate font-mono text-slate-700 dark:text-slate-200">
                  {lanIps[0]}
                </div>
              </div>
              <button
                type="button"
                onClick={() => void handleCopyIp(lanIps[0])}
                className="flex shrink-0 items-center gap-1 rounded-lg border border-blue-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-blue-700 hover:bg-blue-50 dark:border-blue-800 dark:bg-slate-900 dark:text-blue-300 dark:hover:bg-slate-800"
              >
                {copiedIp === lanIps[0] ? (
                  <>
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                    <span>Copiado</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    <span>Copiar</span>
                  </>
                )}
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => {
              const next = !serverOpen;
              setServerOpen(next);
              if (next && !isNativeCapacitorLocalOrigin()) {
                const origin = getEffectiveServerOrigin();
                fetch(`${origin}/api/server-info`, { headers: getTunnelHeaders(origin) })
                  .then((r) =>
                    r.ok && (r.headers.get('content-type') || '').includes('application/json')
                      ? r.json()
                      : null
                  )
                  .then((d: { lanUrls?: string[] } | null) => {
                    if (d?.lanUrls) setLanIps(d.lanUrls);
                  })
                  .catch(() => {});
              }
            }}
            className="flex w-full items-center justify-center gap-2 text-xs font-semibold text-slate-500 hover:text-blue-600 dark:text-slate-400 dark:hover:text-blue-400"
          >
            <Server className="h-3.5 w-3.5" />
            <span>Conexión Servidor en Tiempo Real (PC / Android)</span>
          </button>

          {serverOpen && (
            <div className="mt-3 space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs dark:border-slate-800 dark:bg-slate-950">
              <p className="text-[11px] text-slate-600 dark:text-slate-300">
                Para trabajar todos los usuarios en tiempo real entre PC EXE y Android, busca tu PC en el mismo Wi-Fi o ingresa la dirección del servidor:
              </p>

              {canAutoDiscoverLan() && (
                <button
                  type="button"
                  disabled={discoveringLan || testingServer}
                  onClick={() => void handleDiscoverLan(false)}
                  className="flex min-h-[38px] w-full items-center justify-center gap-2 rounded-lg border border-blue-200 bg-blue-50 px-3 text-xs font-semibold text-blue-700 hover:bg-blue-100 disabled:opacity-60 dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-300 dark:hover:bg-blue-950/70"
                >
                  {discoveringLan ? (
                    <>
                      <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                      <span>Buscando PC en mi Wi-Fi...</span>
                    </>
                  ) : (
                    <>
                      <Wifi className="h-3.5 w-3.5" />
                      <span>Buscar PC en mi Wi-Fi</span>
                    </>
                  )}
                </button>
              )}

              {discoveredServers.length > 0 && (
                <div className="space-y-1.5">
                  {discoveredServers.map((srv) => (
                    <button
                      key={srv.url}
                      type="button"
                      disabled={testingServer}
                      onClick={() => void handleTestAndSaveServer(srv.url)}
                      className="flex w-full items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-white px-2.5 py-2 text-left transition hover:border-emerald-400 hover:bg-emerald-50/50 disabled:opacity-60 dark:border-emerald-900/50 dark:bg-slate-900 dark:hover:bg-emerald-950/30"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-xs font-semibold text-slate-800 dark:text-slate-100">
                          {srv.host}
                        </div>
                        <div className="truncate font-mono text-[10px] text-slate-500 dark:text-slate-400">
                          {srv.url} · v{srv.version}
                        </div>
                      </div>
                      <span className="shrink-0 rounded-md bg-emerald-600 px-2 py-1 text-[10px] font-semibold text-white">
                        Conectar
                      </span>
                    </button>
                  ))}
                </div>
              )}

              {lanIps.length > 0 && (
                <div className="space-y-1">
                  <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    IP local de este equipo:
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {lanIps.map((ipUrl) => (
                      <button
                        key={ipUrl}
                        type="button"
                        onClick={() => void handleCopyIp(ipUrl)}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 font-mono text-[11px] text-blue-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-blue-400 dark:hover:bg-slate-800"
                      >
                        <span>{ipUrl}</span>
                        {copiedIp === ipUrl ? (
                          <CheckCircle2 className="h-3 w-3 text-emerald-500" />
                        ) : (
                          <Copy className="h-3 w-3 opacity-70" />
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <input
                type="text"
                value={serverUrlInput}
                onChange={(e) => setServerUrlInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !testingServer) {
                    e.preventDefault();
                    void handleTestAndSaveServer();
                  }
                }}
                placeholder="http://192.168.1.50:3000 o https://tu-erp.com"
                className="min-h-[38px] w-full rounded-lg border border-slate-200 bg-white px-2.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-900"
              />
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={testingServer}
                  onClick={() => void handleTestAndSaveServer()}
                  className="min-h-[36px] flex-1 rounded-lg bg-blue-600 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
                >
                  {testingServer ? 'Probando...' : 'Conectar Servidor'}
                </button>
                <button
                  type="button"
                  disabled={testingServer}
                  onClick={() => {
                    setServerUrlInput('');
                    setCustomServerBaseUrl(null);
                    window.location.reload();
                  }}
                  className="min-h-[36px] rounded-lg border border-slate-300 px-3 text-xs font-semibold disabled:opacity-60 dark:border-slate-700"
                >
                  Local
                </button>
              </div>
              {serverStatusMsg && (
                <div
                  className={`text-[11px] font-medium ${
                    serverStatusOk
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-amber-600 dark:text-amber-400'
                  }`}
                >
                  {serverStatusMsg}
                </div>
              )}
            </div>
          )}
        </div>
      </main>

      <footer className="text-center text-xs text-slate-500 dark:text-slate-500">
        CISTek&apos;s ERP v3.0 · PC EXE &amp; Android en Tiempo Real
      </footer>
    </div>
  );
};
