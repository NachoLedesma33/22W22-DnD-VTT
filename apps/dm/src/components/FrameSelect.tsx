import { useEffect, useRef, useState } from 'react';

export type FrameOption = {
  id: string;
  name: string;
  url: string | null;
  type?: string;
};

function FrameThumb({ option, className = 'h-16 w-16' }: { option: FrameOption; className?: string }) {
  if (!option.url) {
    return <span className="text-xs text-[var(--text-secondary)]">—</span>;
  }
  if (option.type === 'video') {
    return <video src={option.url} autoPlay loop muted playsInline className={`${className} object-contain`} />;
  }
  return <img src={option.url} alt="" className={`${className} object-contain`} />;
}

/**
 * Selector de marco con preview al hover: el `<select>` nativo no puede
 * mostrar la imagen del marco, así que el desplegable es propio — grid de
 * thumbs y un recuadro flotante que sigue al cursor con la versión grande.
 */
export function FrameSelect({
  options,
  value,
  onChange,
  disabled,
}: {
  options: FrameOption[];
  value: string;
  onChange: (id: string) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [hovered, setHovered] = useState<FrameOption | null>(null);
  const [cursor, setCursor] = useState<{ x: number; y: number } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  const selected = options.find((o) => o.id === value);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
        setHovered(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        setHovered(null);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative flex-1">
      <button
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Marco del token 2D — ${selected?.name ?? value}`}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-2 rounded border border-[var(--bg-tertiary)] bg-[var(--bg-tertiary)] px-2 py-1 text-left text-[11px] text-[var(--text-primary)] disabled:opacity-50"
      >
        <span className="grid h-6 w-6 shrink-0 place-items-center overflow-hidden rounded bg-[var(--bg-secondary)]">
          {selected ? <FrameThumb option={selected} className="h-6 w-6" /> : <span className="text-[10px]">—</span>}
        </span>
        <span className="truncate">{selected?.name ?? value}</span>
        <span className="ml-auto text-[var(--text-secondary)]">▾</span>
      </button>

      {open && (
        <div
          role="listbox"
          className="absolute left-0 top-full z-50 mt-1 max-h-64 w-full min-w-56 overflow-y-auto rounded border border-[var(--bg-tertiary)] bg-[var(--bg-secondary)] p-2 shadow-xl"
        >
          <div className="grid grid-cols-4 gap-1">
            {options.map((option) => (
              <button
                key={option.id}
                type="button"
                role="option"
                aria-selected={option.id === value}
                aria-label={option.name}
                title={option.name}
                onClick={() => {
                  onChange(option.id);
                  setOpen(false);
                  setHovered(null);
                }}
                onMouseEnter={(e) => {
                  setHovered(option);
                  setCursor({ x: e.clientX, y: e.clientY });
                }}
                onMouseMove={(e) => setCursor({ x: e.clientX, y: e.clientY })}
                onMouseLeave={() => setHovered(null)}
                onFocus={() => setHovered(option)}
                onBlur={() => setHovered(null)}
                className={`grid h-14 w-14 place-items-center rounded border p-1 transition-colors ${
                  option.id === value
                    ? 'border-[var(--accent)] bg-[var(--bg-tertiary)]'
                    : 'border-transparent hover:border-[var(--accent)]'
                }`}
              >
                <FrameThumb option={option} className="h-12 w-12" />
              </button>
            ))}
          </div>
        </div>
      )}

      {open && hovered && cursor && (
        <div
          className="pointer-events-none fixed z-[60] flex flex-col items-center gap-1 rounded border border-[var(--bg-tertiary)] bg-[var(--bg-secondary)] p-2 shadow-2xl"
          style={{
            left: Math.min(cursor.x + 16, window.innerWidth - 140),
            top: Math.min(cursor.y + 16, window.innerHeight - 160),
          }}
        >
          <span className="grid h-28 w-28 place-items-center rounded bg-[var(--bg-tertiary)]">
            <FrameThumb option={hovered} className="h-24 w-24" />
          </span>
          <span className="max-w-32 truncate text-center text-[10px] text-[var(--text-secondary)]">
            {hovered.name}
          </span>
        </div>
      )}
    </div>
  );
}
