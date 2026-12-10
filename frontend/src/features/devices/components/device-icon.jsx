import { Monitor, Smartphone } from 'lucide-react';

export function DeviceIcon({ type, online, size = 'md' }) {
  const Icon = type === 'android' ? Smartphone : Monitor;
  const box = size === 'lg' ? 'size-16 rounded-3xl' : 'size-11 rounded-2xl';
  const icon = size === 'lg' ? 'size-7' : 'size-5';
  return (
    <span
      className={`grid shrink-0 place-items-center border transition-colors ${box} ${
        online ? 'border-brand/25 bg-brand/10 text-brand' : 'border-white/[0.07] bg-white/[0.04] text-ink-300'
      }`}
    >
      <Icon className={icon} aria-hidden />
    </span>
  );
}
