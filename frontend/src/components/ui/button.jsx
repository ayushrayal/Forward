import { LoaderCircle } from 'lucide-react';

const VARIANTS = {
  primary: 'bg-brand text-ink-950 hover:bg-brand-strong shadow-[0_8px_30px_-12px_rgb(180_243_92/0.6)]',
  secondary: 'bg-white/[0.06] text-ink-100 hover:bg-white/[0.1] border border-white/10',
  ghost: 'text-ink-200 hover:bg-white/[0.06] hover:text-ink-100',
  danger: 'bg-danger/10 text-danger hover:bg-danger/15 border border-danger/20',
};

const SIZES = {
  sm: 'h-9 px-3 text-sm gap-1.5 rounded-xl',
  md: 'h-11 px-4 text-sm gap-2 rounded-xl',
  lg: 'h-12 px-5 text-base gap-2 rounded-2xl',
};

export function Button({ variant = 'primary', size = 'md', loading = false, icon: Icon, className = '', children, disabled, ...props }) {
  return (
    <button
      type="button"
      disabled={disabled || loading}
      className={`inline-flex items-center justify-center font-semibold transition-all duration-150 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50 ${VARIANTS[variant]} ${SIZES[size]} ${className}`}
      {...props}
    >
      {loading ? <LoaderCircle className="size-4 animate-spin" aria-hidden /> : Icon ? <Icon className="size-4" aria-hidden /> : null}
      {children}
    </button>
  );
}
