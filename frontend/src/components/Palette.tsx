import { useReactFlow } from '@xyflow/react';

import { CATEGORY_LABELS, NODE_DEFS } from '../schema/nodes';
import type { NodeCategory } from '../schema/types';
import { useEditorStore } from '../store';
import { useTab } from './TabContext';

export const DRAG_MIME = 'application/x-polysynth-node';

const CATEGORY_ORDER: NodeCategory[] = ['source', 'math', 'shape', 'logic'];

export function Palette() {
  const tab = useTab();
  const addNode = useEditorStore((s) => s.addNode);
  const { screenToFlowPosition } = useReactFlow();

  const addAtCenter = (defType: string) => {
    const canvas = document.querySelector('.react-flow')?.getBoundingClientRect();
    if (!canvas) return;
    const position = screenToFlowPosition({
      x: canvas.left + canvas.width / 2,
      y: canvas.top + canvas.height / 2,
    });
    addNode(tab, defType, position);
  };

  return (
    <aside className="palette">
      {CATEGORY_ORDER.map((category) => {
        const defs = NODE_DEFS.filter(
          (d) => d.category === category && d.placeable && d.scopes.includes(tab),
        );
        if (!defs.length) return null;
        return (
          <section key={category}>
            <h2 className={`palette-heading cat-${category}`}>{CATEGORY_LABELS[category]}</h2>
            {defs.map((def) => (
              <button
                key={def.type}
                className={`palette-item cat-${category}`}
                draggable
                title={def.description}
                onDragStart={(e) => {
                  e.dataTransfer.setData(DRAG_MIME, def.type);
                  e.dataTransfer.effectAllowed = 'move';
                }}
                onClick={() => addAtCenter(def.type)}
              >
                {def.title}
              </button>
            ))}
          </section>
        );
      })}
      <p className="palette-hint">Drag onto the canvas or click to add. Delete with Backspace.</p>
    </aside>
  );
}
