const COLORS = {
  online: 'bg-online',
  warn: 'bg-warn',
  offline: 'bg-ink-400',
  danger: 'bg-danger',
  checking: 'bg-ink-300',
};

/** Small status light; pulses softly when online. */
export function StatusDot({ tone = 'offline', className = '' }) {
  return (
    <span className={`relative inline-flex size-2.5 shrink-0 ${className}`} aria-hidden>
      {tone === 'online' && <span className="absolute inset-0 animate-ping-soft rounded-full bg-online" />}
      <span className={`relative inline-flex size-2.5 rounded-full ${COLORS[tone] ?? COLORS.offline}`} />
    </span>
  );
}
