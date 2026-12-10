export function StatTile({ label, value, tone = 'neutral', icon: Icon, index = 0 }) {
  const accent = { neutral: 'text-ink-100', online: 'text-online', offline: 'text-ink-300' }[tone];
  return (
    <div
      className="animate-rise rounded-3xl border border-white/[0.07] bg-ink-850/80 p-4"
      style={{ animationDelay: `${index * 60}ms` }}
    >
      <div className="flex items-center justify-between text-xs font-medium text-ink-300">
        {label}
        {Icon && <Icon className="size-4 text-ink-400" aria-hidden />}
      </div>
      <p className={`mt-3 font-mono text-3xl font-semibold tabular-nums tracking-tight ${accent}`} data-testid={`stat-${label.toLowerCase()}`}>
        {value}
      </p>
    </div>
  );
}
