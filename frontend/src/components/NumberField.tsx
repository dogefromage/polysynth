import { useRef, useState, type PointerEvent } from 'react';

type Props = {
  value: number;
  onChange: (value: number) => void;
  className?: string;
  title?: string;
};

// pixels the pointer must travel before a press counts as a drag
const DRAG_THRESHOLD = 3;

// Step per pixel, scaled to the value's magnitude: 0.5 → 0.01, 80 → 1.
function stepFor(value: number): number {
  const magnitude = Math.abs(value);
  return magnitude >= 1 ? 10 ** (Math.floor(Math.log10(magnitude)) - 1) : 0.01;
}

function roundToStep(value: number, step: number): number {
  const decimals = Math.max(0, -Math.floor(Math.log10(step)));
  return Number(value.toFixed(decimals));
}

const formatNumber = (value: number) => String(Number(value.toFixed(3)));

// Number field that changes its value when dragged horizontally (hold Shift
// for finer steps) and turns into a text input when clicked.
export function NumberField({ value, onChange, className, title }: Props) {
  const [draft, setDraft] = useState<string | null>(null);
  const drag = useRef<{ x: number; start: number; step: number; moved: boolean } | null>(null);

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, start: value, step: stepFor(value), moved: false };
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    if (!d.moved && Math.abs(dx) < DRAG_THRESHOLD) return;
    d.moved = true;
    const step = e.shiftKey ? d.step / 10 : d.step;
    const next = roundToStep(d.start + Math.round(dx) * step, step);
    if (next !== value) onChange(next);
  };

  const onPointerUp = () => {
    if (drag.current && !drag.current.moved) setDraft(formatNumber(value));
    drag.current = null;
  };

  const commit = () => {
    if (draft === null) return;
    const parsed = Number.parseFloat(draft);
    if (Number.isFinite(parsed) && parsed !== value) onChange(parsed);
    setDraft(null);
  };

  if (draft !== null) {
    return (
      <input
        className={`number-field editing nodrag nowheel ${className ?? ''}`}
        type="text"
        inputMode="decimal"
        autoFocus
        value={draft}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
          if (e.key === 'Escape') setDraft(null);
        }}
      />
    );
  }

  return (
    <div
      className={`number-field nodrag ${className ?? ''}`}
      title={title ?? 'Drag to change, Shift for fine steps, click to type'}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => (drag.current = null)}
    >
      {formatNumber(value)}
    </div>
  );
}
