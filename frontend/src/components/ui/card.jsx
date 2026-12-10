export function Card({ as: Tag = 'section', className = '', children, ...props }) {
  return (
    <Tag className={`rounded-3xl border border-white/[0.07] bg-ink-850/80 p-5 backdrop-blur-sm ${className}`} {...props}>
      {children}
    </Tag>
  );
}

export function CardTitle({ icon: Icon, children, action }) {
  return (
    <div className="mb-4 flex items-center justify-between gap-3">
      <h2 className="flex items-center gap-2 text-sm font-semibold tracking-wide text-ink-200">
        {Icon && <Icon className="size-4 text-ink-300" aria-hidden />}
        {children}
      </h2>
      {action}
    </div>
  );
}
