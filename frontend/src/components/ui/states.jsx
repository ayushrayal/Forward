import { LoaderCircle, TriangleAlert } from 'lucide-react';
import { Button } from './button.jsx';

export function LoadingState({ label = 'Loading…' }) {
  return (
    <div className="flex animate-fade flex-col items-center justify-center gap-3 py-16 text-ink-300" role="status">
      <LoaderCircle className="size-6 animate-spin text-brand" aria-hidden />
      <span className="text-sm">{label}</span>
    </div>
  );
}

export function SkeletonCard() {
  return (
    <div className="animate-pulse rounded-3xl border border-white/[0.06] bg-ink-850/60 p-5">
      <div className="flex items-center gap-3">
        <div className="size-11 rounded-2xl bg-white/[0.06]" />
        <div className="flex-1 space-y-2">
          <div className="h-3.5 w-1/2 rounded bg-white/[0.07]" />
          <div className="h-3 w-1/3 rounded bg-white/[0.05]" />
        </div>
      </div>
      <div className="mt-5 h-3 w-2/3 rounded bg-white/[0.05]" />
    </div>
  );
}

export function EmptyState({ icon: Icon, title, description, action }) {
  return (
    <div className="flex animate-rise flex-col items-center rounded-3xl border border-dashed border-white/10 px-6 py-12 text-center">
      {Icon && (
        <div className="mb-4 grid size-14 place-items-center rounded-2xl bg-white/[0.04] text-ink-300">
          <Icon className="size-6" aria-hidden />
        </div>
      )}
      <h3 className="text-base font-semibold text-ink-100">{title}</h3>
      {description && <p className="mt-1.5 max-w-sm text-sm text-ink-300">{description}</p>}
      {action && <div className="mt-6">{action}</div>}
    </div>
  );
}

export function ErrorState({ title = 'Something went wrong', description, onRetry }) {
  return (
    <div className="flex animate-rise items-start gap-3 rounded-3xl border border-danger/20 bg-danger/[0.06] p-4" role="alert">
      <TriangleAlert className="mt-0.5 size-5 shrink-0 text-danger" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-ink-100">{title}</p>
        {description && <p className="mt-0.5 text-sm text-ink-300">{description}</p>}
      </div>
      {onRetry && (
        <Button size="sm" variant="secondary" onClick={onRetry}>
          Retry
        </Button>
      )}
    </div>
  );
}
