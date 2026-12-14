import { ExternalLink, Monitor, ShieldCheck } from 'lucide-react';
import { Card } from '../../components/ui/card.jsx';
import { agentPageUrl } from '../../lib/local-agent.js';

/**
 * Signed-out browser on a PC: the only way in is the PC Agent's one-time sign-in link.
 * This card never signs anything in by itself — it sends the user to the agent page on this PC
 * (127.0.0.1), where they click "Open Forward dashboard on this PC".
 */
export function PcSignInCard({ pcPaired }) {
  return (
    <Card className="animate-rise [animation-delay:80ms]" data-testid="pc-sign-in">
      <div className="flex items-start gap-4">
        <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-brand/10 text-brand">
          <Monitor className="size-5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-semibold tracking-tight">Open Forward on this PC</h2>
          <p className="mt-1 text-sm text-ink-300">
            {pcPaired === false
              ? 'This PC isn’t paired yet. The PC Agent page shows a pairing code: enter it on your Android phone, allow it on this PC, then open the dashboard from there.'
              : 'This browser isn’t signed in. The Forward PC Agent running on this PC signs it in as this PC with a one-time link.'}
          </p>
        </div>
      </div>

      <a
        href={agentPageUrl()}
        className="mt-6 inline-flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-brand px-5 text-base font-semibold text-ink-950 shadow-[0_8px_30px_-12px_rgb(180_243_92/0.6)] transition-all hover:bg-brand-strong active:scale-[0.98]"
        data-testid="open-pc-dashboard"
      >
        <ExternalLink className="size-4" aria-hidden />
        Open Forward dashboard on this PC
      </a>

      <ul className="mt-5 space-y-2 text-sm text-ink-300">
        <li className="flex gap-2">
          <span className="font-mono text-brand">1</span> The agent page opens ({new URL(agentPageUrl()).origin}). The agent must be running: <code className="rounded bg-white/5 px-1.5 font-mono text-ink-100">npm run agent</code>
        </li>
        <li className="flex gap-2">
          <span className="font-mono text-brand">2</span> Click “Open Forward dashboard on this PC” there. You come back here signed in as this PC.
        </li>
      </ul>
      <p className="mt-4 flex items-start gap-2 text-xs text-ink-400">
        <ShieldCheck className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        Being on this PC or this network signs nothing in; only the agent’s one-time link does. Phones pair with the code instead.
      </p>
    </Card>
  );
}
