import React, { useState } from 'react';
import { Delete, X } from 'lucide-react';

interface CalculatorModalProps {
  open: boolean;
  onClose: () => void;
}

function evaluateSafeExpression(expr: string): string {
  const cleaned = expr.replace(/\s+/g, '');
  if (!cleaned) return '0';
  if (!/^[0-9+\-*/().]+$/.test(cleaned)) return 'Error';

  // Recursive descent parser supporting +, -, *, / and parentheses (no eval)
  let pos = 0;
  function peek(): string {
    return cleaned[pos] || '';
  }
  function parseExpr(): number {
    let val = parseTerm();
    while (peek() === '+' || peek() === '-') {
      const op = cleaned[pos++];
      const right = parseTerm();
      val = op === '+' ? val + right : val - right;
    }
    return val;
  }
  function parseTerm(): number {
    let val = parseFactor();
    while (peek() === '*' || peek() === '/') {
      const op = cleaned[pos++];
      const right = parseFactor();
      if (op === '/' && right === 0) throw new Error('Div0');
      val = op === '*' ? val * right : val / right;
    }
    return val;
  }
  function parseFactor(): number {
    if (peek() === '+') {
      pos++;
      return parseFactor();
    }
    if (peek() === '-') {
      pos++;
      return -parseFactor();
    }
    if (peek() === '(') {
      pos++;
      const inner = parseExpr();
      if (cleaned[pos] !== ')') throw new Error('Paren');
      pos++;
      return inner;
    }
    const start = pos;
    while ((peek() >= '0' && peek() <= '9') || peek() === '.') pos++;
    if (start === pos) throw new Error('Num');
    const num = Number(cleaned.slice(start, pos));
    if (!Number.isFinite(num)) throw new Error('NaN');
    return num;
  }

  try {
    const result = parseExpr();
    if (pos !== cleaned.length || !Number.isFinite(result)) return 'Error';
    return String(Number(result.toFixed(6)));
  } catch {
    return 'Error';
  }
}

export const CalculatorModal: React.FC<CalculatorModalProps> = ({ open, onClose }) => {
  const [display, setDisplay] = useState('');

  if (!open) return null;

  const press = (val: string) => {
    if (val === 'C') {
      setDisplay('');
    } else if (val === 'DEL') {
      setDisplay((prev) => prev.slice(0, -1));
    } else if (val === '=') {
      setDisplay((prev) => evaluateSafeExpression(prev));
    } else {
      setDisplay((prev) => (prev === 'Error' ? val : prev + val));
    }
  };

  const keys = [
    ['7', '8', '9', '/'],
    ['4', '5', '6', '*'],
    ['1', '2', '3', '-'],
    ['0', '.', '=', '+'],
  ];

  return (
    <div className="fixed bottom-20 right-4 z-50 w-64 rounded-2xl border border-slate-200 bg-white p-4 shadow-xl dark:border-slate-800 dark:bg-slate-900 sm:bottom-24 sm:right-6">
      <div className="mb-3 flex items-center justify-between">
        <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">Calculadora</span>
        <button
          type="button"
          onClick={onClose}
          className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="mb-3 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-right font-mono text-xl font-bold text-emerald-600 tabular-nums dark:border-slate-800 dark:bg-slate-950 dark:text-emerald-400">
        {display || '0'}
      </div>
      <div className="mb-2 grid grid-cols-2 gap-1.5">
        <button
          type="button"
          onClick={() => press('C')}
          className="min-h-[42px] rounded-xl bg-red-500/15 font-semibold text-red-600 hover:bg-red-500/25 dark:text-red-400"
        >
          Limpiar
        </button>
        <button
          type="button"
          onClick={() => press('DEL')}
          className="flex min-h-[42px] items-center justify-center rounded-xl bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200"
        >
          <Delete className="h-4 w-4" />
        </button>
      </div>
      <div className="grid grid-cols-4 gap-1.5">
        {keys.flat().map((k) => {
          const isOp = ['/', '*', '-', '+'].includes(k);
          const isEq = k === '=';
          return (
            <button
              key={k}
              type="button"
              onClick={() => press(k)}
              className={`min-h-[44px] rounded-xl font-mono text-base font-semibold transition-colors ${
                isEq
                  ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                  : isOp
                  ? 'bg-amber-500/15 text-amber-600 hover:bg-amber-500/25 dark:text-amber-400'
                  : 'bg-slate-100 text-slate-900 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700'
              }`}
            >
              {k}
            </button>
          );
        })}
      </div>
    </div>
  );
};
