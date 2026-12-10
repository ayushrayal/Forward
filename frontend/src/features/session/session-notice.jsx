import { Info, X } from 'lucide-react';
import { useSession } from './session-context.js';

export function SessionNotice() {
  const { notice, dismissNotice } = useSession();
  if (!notice) return null;
  return (
    <div className="mb-5 flex animate-rise items-start gap-3 rounded-2xl border border-warn/25 bg-warn/[0.07] p-3.5" role="status">
      <Info className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />
      <p className="flex-1 text-sm text-ink-100">{notice}</p>
      <button type="button" onClick={dismissNotice} className="rounded-lg p-1 text-ink-300 hover:text-ink-100" aria-label="Dismiss">
        <X className="size-4" />
      </button>
    </div>
  );
}
