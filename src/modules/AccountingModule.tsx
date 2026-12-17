import React, { useMemo, useState } from 'react';
import { BookOpen, DollarSign, Users } from 'lucide-react';
import { apiRequest } from '../lib/api';
import type { AccountLedgerEntry, AccountingExpense, UserRole } from '../types/erp';

interface AccountingModuleProps {
  users: Array<{ nombre: string; correo: string; role: UserRole }>;
  expenses: AccountingExpense[];
  cuentasEmp: AccountLedgerEntry[];
  notify: (title: string, msg: string) => void;
}

export const AccountingModule: React.FC<AccountingModuleProps> = ({
  users,
  expenses,
  cuentasEmp,
  notify,
}) => {
  const [cat, setCat] = useState('Nómina');
  const [expAmount, setExpAmount] = useState('');
  const [expConcept, setExpConcept] = useState('');

  const [empName, setEmpName] = useState(users[0]?.nombre || '');
  const [empType, setEmpType] = useState<'Cargo' | 'Abono'>('Cargo');
  const [empAmount, setEmpAmount] = useState('');
  const [empConcept, setEmpConcept] = useState('');

  const totalExpenses = useMemo(
    () => expenses.reduce((s, e) => s + Number(e.monto || 0), 0),
    [expenses]
  );

  const employeeBalances = useMemo(() => {
    const map: Record<string, number> = {};
    for (const entry of cuentasEmp) {
      if (!entry.empleado) continue;
      map[entry.empleado] =
        (map[entry.empleado] || 0) + (entry.tipo === 'Cargo' ? entry.monto : -entry.monto);
    }
    return Object.entries(map);
  }, [cuentasEmp]);

  const submitExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/accounting/expenses', {
        method: 'POST',
        body: JSON.stringify({
          categoria: cat,
          monto: Number(expAmount),
          concepto: expConcept,
        }),
      });
      setExpAmount('');
      setExpConcept('');
      notify('Gasto Registrado', 'Egreso guardado en contabilidad.');
    } catch (err) {
      notify('Error', (err as Error).message);
    }
  };

  const submitEmployeeMovement = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/accounting/employee-accounts', {
        method: 'POST',
        body: JSON.stringify({
          empleado: empName,
          tipo: empType,
          monto: Number(empAmount),
          concepto: empConcept,
        }),
      });
      setEmpAmount('');
      setEmpConcept('');
      notify('Movimiento Aplicado', `Estado de cuenta actualizado para ${empName}.`);
    } catch (err) {
      notify('Error', (err as Error).message);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
      <section className="space-y-5 xl:col-span-6">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-4 flex items-center justify-between">
            <div className="flex items-center gap-2 text-blue-600 dark:text-blue-400">
              <BookOpen className="h-5 w-5" />
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Gastos Operativos y Fijos
              </h2>
            </div>
            <span className="font-mono text-sm font-bold text-red-600 tabular-nums dark:text-red-400">
              Total: ${totalExpenses.toFixed(2)}
            </span>
          </div>

          <form onSubmit={submitExpense} className="space-y-3">
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <select
                value={cat}
                onChange={(e) => setCat(e.target.value)}
                className="min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="Nómina">Nómina</option>
                <option value="Renta">Renta</option>
                <option value="Servicios">Servicios (Luz, Agua, Internet)</option>
                <option value="Otros">Otros Gastos</option>
              </select>
              <input
                type="number"
                step="any"
                min="0.01"
                required
                placeholder="Monto ($)"
                value={expAmount}
                onChange={(e) => setExpAmount(e.target.value)}
                className="min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
            <input
              type="text"
              required
              placeholder="Concepto o detalle del gasto..."
              value={expConcept}
              onChange={(e) => setExpConcept(e.target.value)}
              className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
            <button
              type="submit"
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-blue-600 text-sm font-semibold text-white hover:bg-blue-700"
            >
              <DollarSign className="h-4 w-4" />
              <span>Registrar Egreso</span>
            </button>
          </form>

          <div className="mt-5 max-h-80 space-y-2 overflow-y-auto">
            {expenses.length === 0 ? (
              <p className="py-8 text-center text-xs text-slate-500">Sin gastos registrados.</p>
            ) : (
              [...expenses].reverse().map((g) => (
                <div
                  key={g.id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-950"
                >
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                      {g.categoria} · {g.concepto}
                    </div>
                    <div className="font-mono text-[11px] text-slate-500 tabular-nums">
                      {g.fecha_hora} · {g.usuario}
                    </div>
                  </div>
                  <span className="font-mono text-sm font-bold text-red-600 tabular-nums dark:text-red-400">
                    -${g.monto.toFixed(2)}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </section>

      <section className="space-y-5 xl:col-span-6">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-4 flex items-center gap-2 text-amber-600 dark:text-amber-400">
            <Users className="h-5 w-5" />
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Préstamos y Deducciones a Empleados
            </h2>
          </div>

          <form onSubmit={submitEmployeeMovement} className="space-y-3">
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <select
                value={empName}
                onChange={(e) => setEmpName(e.target.value)}
                required
                className="min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              >
                {users.map((u) => (
                  <option key={u.nombre} value={u.nombre}>
                    {u.nombre}
                  </option>
                ))}
              </select>
              <select
                value={empType}
                onChange={(e) => setEmpType(e.target.value as 'Cargo' | 'Abono')}
                className="min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="Cargo">Cargo / Préstamo (+)</option>
                <option value="Abono">Abono / Descuento (-)</option>
              </select>
              <input
                type="number"
                step="any"
                min="0.01"
                required
                placeholder="Monto ($)"
                value={empAmount}
                onChange={(e) => setEmpAmount(e.target.value)}
                className="min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
            <input
              type="text"
              required
              placeholder="Motivo (ej. Adelanto quincena, Descuento faltante)"
              value={empConcept}
              onChange={(e) => setEmpConcept(e.target.value)}
              className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
            <button
              type="submit"
              className="min-h-[44px] w-full rounded-xl bg-amber-600 text-sm font-semibold text-white hover:bg-amber-700"
            >
              Aplicar a Cuenta de Empleado
            </button>
          </form>

          {employeeBalances.length > 0 && (
            <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
              {employeeBalances.map(([name, bal]) => (
                <div
                  key={name}
                  className="rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950"
                >
                  <div className="truncate text-xs font-semibold text-slate-700 dark:text-slate-300">
                    {name}
                  </div>
                  <div
                    className={`mt-0.5 font-mono text-sm font-bold tabular-nums ${
                      bal > 0 ? 'text-red-600 dark:text-red-400' : 'text-emerald-600 dark:text-emerald-400'
                    }`}
                  >
                    ${bal.toFixed(2)}
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="mt-4 max-h-60 space-y-2 overflow-y-auto">
            {[...cuentasEmp].reverse().map((c) => (
              <div
                key={c.id}
                className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-950"
              >
                <div>
                  <div className="font-semibold">
                    {c.empleado} — {c.concepto}
                  </div>
                  <div className="text-[11px] text-slate-500">{c.fecha_hora}</div>
                </div>
                <span className={`font-mono font-bold ${c.tipo === 'Cargo' ? 'text-red-600' : 'text-emerald-600'}`}>
                  {c.tipo === 'Cargo' ? '+' : '-'}${c.monto.toFixed(2)}
                </span>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
};
