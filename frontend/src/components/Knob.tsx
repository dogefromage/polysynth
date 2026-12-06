import { useRef, type PointerEvent } from 'react';

import { NumberField } from './NumberField';

type Props = {
  value: number;
  min: number;
  max: number;
  // value pointing straight up, restored on double click
  neutral: number;
  onChange: (value: number) => void;
};

// rotation of the indicator at min and max, in degrees from straight up
const SWEEP = 135;
// pixels of vertical drag for the full range
const DRAG_RANGE = 200;

const SIZE = 30;
const CENTER = SIZE / 2;
const RADIUS = 13;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

// Linear knob over [min, max], dragged vertically (Shift for fine steps),
// with a percent field below that also accepts values outside the range.
export function Knob({ value, min, max, neutral, onChange }: Props) {
  const drag = useRef<{ y: number; start: number } | null>(null);

  // the neutral value sits at 0°, the rest of the range is linear on both sides
  const shown = clamp(value, min, max);
  const angle =
    shown >= neutral
      ? ((shown - neutral) / (max - neutral)) * SWEEP
      : -((neutral - shown) / (neutral - min)) * SWEEP;

  const onPointerDown = (e: PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { y: e.clientY, start: shown };
  };

  const onPointerMove = (e: PointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    if (!d) return;
    const fine = e.shiftKey ? 0.1 : 1;
    const delta = ((d.y - e.clientY) / DRAG_RANGE) * (max - min) * fine;
    const next = Number(clamp(d.start + delta, min, max).toFixed(e.shiftKey ? 3 : 2));
    if (next !== value) onChange(next);
  };

  return (
    <div className="knob nodrag">
      <svg
        width={SIZE}
        height={SIZE}
        viewBox={`0 0 ${SIZE} ${SIZE}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
        onDoubleClick={() => onChange(neutral)}
      >
        <title>Drag up or down, Shift for fine steps, double-click to reset</title>
        <circle className="knob-body" cx={CENTER} cy={CENTER} r={RADIUS} />
        <line
          className="knob-indicator"
          x1={CENTER}
          y1={CENTER}
          x2={CENTER}
          y2={CENTER - RADIUS + 2}
          transform={`rotate(${angle} ${CENTER} ${CENTER})`}
        />
      </svg>
      <span className="knob-value">
        <NumberField value={Number((value * 100).toFixed(3))} onChange={(p) => onChange(p / 100)} />
        <span className="param-label">%</span>
      </span>
    </div>
  );
}
