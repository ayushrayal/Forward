import { Monitor } from 'lucide-react';
import { Link } from 'react-router';
import { Card } from '../../components/ui/card.jsx';
import { StatusDot } from '../../components/ui/status-dot.jsx';
import { useNow } from '../../hooks/use-now.js';
import { connectionLabel, connectionTone, relativeTime, shortDeviceId } from '../../lib/format.js';

/** Signed-in PC browser: who "this device" is, and its live status (driven by its PC Agent). */
export function ThisPcCard({ device }) {
  const now = useNow(5000);
  const online = device.status === 'online';
  const tone = connectionTone(device);
  return (
    <Card className="animate-rise [animation-delay:60ms]" data-testid="this-pc">
      <div className="flex items-start gap-4">
        <span
          className={`grid size-12 shrink-0 place-items-center rounded-2xl border ${
            online ? 'border-brand/25 bg-brand/10 text-brand' : 'border-white/[0.07] bg-white/[0.04] text-ink-300'
          }`}
        >
          <Monitor className="size-5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-ink-400">This PC</p>
          <Link to={`/devices/${device.id}`} className="mt-0.5 block truncate text-lg font-semibold tracking-tight hover:underline" data-testid="this-pc-name">
            {device.name}
          </Link>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-ink-300">
            <span className="inline-flex items-center gap-2" data-testid="this-pc-status">
              <StatusDot tone={tone === 'warn' ? 'warn' : online ? 'online' : 'offline'} />
              {online ? 'Online' : 'Offline'} · {connectionLabel(device.connectionStatus)}
            </span>
            <span className="font-mono text-xs text-ink-400" title={device.id}>
              {shortDeviceId(device.id)}
            </span>
          </p>
          <p className="mt-1 text-xs text-ink-400">
            {online ? device.statusMessage : `Last seen ${relativeTime(device.lastSeenAt, now).toLowerCase()}. ${device.statusMessage}`}
          </p>
        </div>
      </div>
    </Card>
  );
}
