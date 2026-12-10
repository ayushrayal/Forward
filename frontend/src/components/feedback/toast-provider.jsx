import { CircleCheck, CircleX, Info, X } from 'lucide-react';
import { useCallback, useRef, useState } from 'react';
import { ToastContext } from './toast-context.js';

const ICONS = { success: CircleCheck, error: CircleX, info: Info };
const TONES = { success: 'text-online', error: 'text-danger', info: 'text-brand' };

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const counter = useRef(0);

  const dismiss = useCallback((id) => setToasts((list) => list.filter((t) => t.id !== id)), []);

  const toast = useCallback(
    ({ tone = 'info', title, description }) => {
      counter.current += 1;
      const id = counter.current;
      setToasts((list) => [...list.slice(-2), { id, tone, title, description }]);
      setTimeout(() => dismiss(id), tone === 'error' ? 6000 : 3500);
    },
    [dismiss],
  );

  return (
    <ToastContext value={toast}>
      {children}
      <div
        aria-live="polite"
        className="pointer-events-none fixed inset-x-0 top-3 z-50 flex flex-col items-center gap-2 px-3 md:top-auto md:bottom-6 md:items-end md:pr-6"
      >
        {toasts.map((t) => {
          const Icon = ICONS[t.tone] ?? Info;
          return (
            <div
              key={t.id}
              role="status"
              className="pointer-events-auto flex w-full max-w-sm animate-rise items-start gap-3 rounded-2xl border border-white/10 bg-ink-800/95 p-3.5 shadow-2xl shadow-black/40 backdrop-blur"
            >
              <Icon className={`mt-0.5 size-5 shrink-0 ${TONES[t.tone]}`} aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-ink-100">{t.title}</p>
                {t.description && <p className="mt-0.5 text-sm text-ink-300">{t.description}</p>}
              </div>
              <button
                type="button"
                onClick={() => dismiss(t.id)}
                className="rounded-lg p-1 text-ink-300 hover:bg-white/5 hover:text-ink-100"
                aria-label="Dismiss"
              >
                <X className="size-4" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext>
  );
}
