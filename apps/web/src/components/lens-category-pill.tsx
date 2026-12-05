export function LensCategoryPill({ name, label, onOpen }: { readonly name: string; readonly label: string; readonly onOpen: () => void }) {
  return (
    <button
      type="button"
      data-lens-category=""
      tabIndex={-1}
      aria-haspopup="menu"
      aria-label={`${label} ${name}`}
      onClick={onOpen}
      className="btn-press relative z-10 grid min-h-11 shrink-0 place-items-center focus-visible:outline-2 focus-visible:outline-offset-2"
      style={{ outlineColor: 'var(--accent)' }}
    >
      <span
        aria-hidden="true"
        className="rounded-chip px-1.5 text-check font-semibold whitespace-nowrap"
        style={{ backgroundColor: 'color-mix(in srgb, var(--accent) 18%, transparent)', color: 'var(--accent)' }}
      >
        {name}
      </span>
    </button>
  );
}
