export function PageHeader({ eyebrow, title, description, action }) {
  return (
    <div className="mb-6 flex animate-rise flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        {eyebrow && <p className="mb-1 text-xs font-semibold uppercase tracking-[0.14em] text-brand">{eyebrow}</p>}
        <h1 className="text-2xl font-bold tracking-tight text-ink-100 md:text-3xl">{title}</h1>
        {description && <p className="mt-1.5 max-w-xl text-sm text-ink-300">{description}</p>}
      </div>
      {action}
    </div>
  );
}
