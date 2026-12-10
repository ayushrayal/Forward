import { Check, ChevronRight, Crosshair } from 'lucide-react';
import { Link } from 'react-router';
import { StatusDot } from '../../../components/ui/status-dot.jsx';
import { useNow } from '../../../hooks/use-now.js';
import { connectionLabel, connectionTone, deviceTypeLabel, relativeTime, shortDeviceId } from '../../../lib/format.js';
import { DeviceIcon } from './device-icon.jsx';

export function DeviceCard({ device, isSelf, isSelected, onSelect, index = 0 }) {
  const now = useNow(5000);
  const online = device.status === 'online';
  const tone = connectionTone(device);

  return (
    <article
      className={`group relative flex animate-rise flex-col rounded-3xl border bg-ink-850/80 p-5 transition-colors ${
        isSelected ? 'border-brand/40 shadow-[0_0_0_1px_rgb(180_243_92/0.15)]' : 'border-white/[0.07] hover:border-white/[0.12]'
      }`}
      style={{ animationDelay: `${Math.min(index, 8) * 45}ms` }}
      data-testid="device-card"
      data-device-id={device.id}
      data-status={device.status}
    >
      <Link to={`/devices/${device.id}`} className="flex items-start gap-3.5 rounded-2xl outline-offset-4">
        <DeviceIcon type={device.type} online={online} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h3 className="truncate text-[15px] font-semibold text-ink-100">{device.name}</h3>
            {isSelf && (
              <span className="shrink-0 rounded-full bg-white/[0.07] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-ink-200">
                This device
              </span>
            )}
          </div>
          <p className="mt-0.5 flex items-center gap-1.5 text-xs text-ink-300">
            {deviceTypeLabel(device.type)}
            <span aria-hidden>·</span>
            <span className="font-mono text-ink-400" title={device.id}>
              {shortDeviceId(device.id)}
            </span>
          </p>
        </div>
        <ChevronRight className="mt-1 size-4 text-ink-400 transition-transform group-hover:translate-x-0.5" aria-hidden />
      </Link>

      <div className="mt-4 grid grid-cols-2 gap-3 rounded-2xl bg-white/[0.025] p-3 text-xs">
        <div>
          <p className="text-ink-400">Status</p>
          <p className="mt-1 flex items-center gap-2 font-medium text-ink-100" data-testid="device-status">
            <StatusDot tone={tone === 'warn' ? 'warn' : online ? 'online' : 'offline'} />
            {online ? 'Online' : 'Offline'}
          </p>
        </div>
        <div>
          <p className="text-ink-400">Last seen</p>
          <p className="mt-1 font-medium text-ink-100">{online ? 'Now' : relativeTime(device.lastSeenAt, now)}</p>
        </div>
        <div className="col-span-2">
          <p className="text-ink-400">Connection</p>
          <p className="mt-1 font-medium text-ink-100">{connectionLabel(device.connectionStatus)}</p>
          <p className="mt-0.5 leading-relaxed text-ink-300">{device.statusMessage}</p>
        </div>
      </div>

      {!isSelf && (
        <button
          type="button"
          onClick={() => onSelect(isSelected ? null : device.id)}
          aria-pressed={isSelected}
          className={`mt-4 inline-flex h-10 items-center justify-center gap-2 rounded-xl text-sm font-semibold transition-colors ${
            isSelected ? 'bg-brand text-ink-950' : 'border border-white/10 bg-white/[0.04] text-ink-100 hover:bg-white/[0.08]'
          }`}
        >
          {isSelected ? <Check className="size-4" aria-hidden /> : <Crosshair className="size-4" aria-hidden />}
          {isSelected ? 'Selected' : 'Select device'}
        </button>
      )}
    </article>
  );
}
