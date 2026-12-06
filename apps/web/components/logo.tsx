import clsx from 'clsx';

export function Logo({ compact = false, light = false }: { compact?: boolean; light?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <div className="relative grid h-9 w-9 place-items-center overflow-hidden rounded-xl bg-ember-500 shadow-lg shadow-ember-950/20">
        <svg viewBox="0 0 32 32" className="h-6 w-6" fill="none" aria-hidden>
          <path d="M8 10.5 16 6l8 4.5v10.8L16 26l-8-4.7V10.5Z" stroke="white" strokeWidth="2" />
          <path d="M8 10.5 16 15l8-4.5M16 15v11" stroke="white" strokeWidth="2" />
          <circle cx="16" cy="15" r="2.2" fill="white" />
        </svg>
      </div>
      {!compact ? (
        <div>
          <p className={clsx('text-sm font-extrabold tracking-tight', light ? 'text-white' : 'text-ink-950')}>
            SupplySphere
          </p>
          <p className={clsx('text-[10px] font-semibold uppercase tracking-[0.18em]', light ? 'text-white/50' : 'text-steel-400')}>
            Operations command
          </p>
        </div>
      ) : null}
    </div>
  );
}
