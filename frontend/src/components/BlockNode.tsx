import {
  Handle,
  Position,
  useNodeConnections,
  useUpdateNodeInternals,
  type NodeProps,
} from '@xyflow/react';
import { memo, useEffect, useRef, type ReactNode } from 'react';

import { groupParams, NEW_SLOT_HANDLE } from '../graph/factory';
import type { Slot, SynthNode } from '../graph/types';
import { getNodeDef } from '../schema/nodes';
import type { ParamDef, PortDef } from '../schema/types';
import { useEditorStore } from '../store';
import { Knob } from './Knob';
import { NumberField } from './NumberField';
import { useTab } from './TabContext';

function LockIcon() {
  return (
    <svg className="lock-icon" viewBox="0 0 16 16" aria-label="fixed node">
      <path d="M4 7V5a4 4 0 0 1 8 0v2h1v8H3V7h1zm2 0h4V5a2 2 0 0 0-4 0v2z" fill="currentColor" />
    </svg>
  );
}

function OutputHandle({ port }: { port: PortDef }) {
  const audio = port.kind === 'audio';
  return (
    <Handle
      type="source"
      position={Position.Right}
      id={port.id}
      className={audio ? 'handle-audio' : 'handle-value'}
      isConnectable={!audio}
    />
  );
}

function BlockNodeImpl({ id, data, selected }: NodeProps<SynthNode>) {
  const tab = useTab();
  const setParam = useEditorStore((s) => s.setParam);
  const setValue = useEditorStore((s) => s.setValue);
  const addSlot = useEditorStore((s) => s.addSlot);
  const updateSlot = useEditorStore((s) => s.updateSlot);
  const removeSlot = useEditorStore((s) => s.removeSlot);
  const incoming = useNodeConnections({ handleType: 'target' });
  const updateNodeInternals = useUpdateNodeInternals();

  const def = getNodeDef(data.defType);
  const display = def.display ?? 'block';
  const slots = data.slots ?? [];
  const connected = new Set(incoming.map((c) => c.targetHandle));

  // handles appear and disappear with the slots, so React Flow must re-measure them.
  // Skipped on mount, where it would disturb the initial fitView.
  const slotKey = slots.map((s) => s.id).join(',');
  const measuredSlotKey = useRef(slotKey);
  useEffect(() => {
    if (measuredSlotKey.current === slotKey) return;
    measuredSlotKey.current = slotKey;
    updateNodeInternals(id);
  }, [id, slotKey, updateNodeInternals]);

  const renderParam = (param: ParamDef) => {
    if (param.kind === 'knob') {
      return (
        <Knob
          key={param.id}
          value={Number(data.params[param.id])}
          min={param.min}
          max={param.max}
          neutral={param.default}
          onChange={(value) => setParam(tab, id, param.id, value)}
        />
      );
    }
    if (param.kind === 'number') {
      return (
        <span key={param.id} className="param-number">
          <span className="param-label">{param.label}</span>
          <NumberField
            value={Number(data.params[param.id])}
            onChange={(value) => setParam(tab, id, param.id, value)}
          />
        </span>
      );
    }
    const current = String(data.params[param.id]);
    if (param.options.length <= 3) {
      return (
        <span key={param.id} className="segmented nodrag">
          {param.options.map((o) => (
            <button
              key={o.value}
              className={o.value === current ? 'active' : ''}
              onClick={() => setParam(tab, id, param.id, o.value)}
            >
              {o.label}
            </button>
          ))}
        </span>
      );
    }
    return (
      <select
        key={param.id}
        className="nodrag"
        value={current}
        onChange={(e) => setParam(tab, id, param.id, e.target.value)}
      >
        {param.options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    );
  };

  const renderInput = (port: PortDef) => {
    const audio = port.kind === 'audio';
    const showValue = !audio && !connected.has(port.id) && port.default !== undefined;
    return (
      <div key={port.id} className="port port-in">
        <Handle
          type="target"
          position={Position.Left}
          id={port.id}
          className={audio ? 'handle-audio' : 'handle-value'}
          isConnectable={!audio}
        />
        <span className="port-label">{port.label}</span>
        {showValue && (
          <NumberField
            className="port-value"
            value={data.values[port.id] ?? port.default!}
            onChange={(value) => setValue(tab, id, port.id, value)}
          />
        )}
      </div>
    );
  };

  const renderSlot = (slot: Slot, index: number) => {
    const isConnected = connected.has(slot.id);
    return (
      <div key={slot.id} className="port port-in slot">
        <Handle type="target" position={Position.Left} id={slot.id} className="handle-value" />
        {def.variadic?.numbered && <span className="port-label slot-index">{index}</span>}
        {!isConnected && (
          <NumberField
            className="port-value"
            value={slot.value}
            onChange={(value) => updateSlot(tab, id, slot.id, { value })}
          />
        )}
        {isConnected && def.variadic?.weighted && (
          <>
            <span className="port-label">×</span>
            <NumberField
              className="port-value"
              value={slot.weight}
              title="Weight. Drag to change, Shift for fine steps, click to type"
              onChange={(weight) => updateSlot(tab, id, slot.id, { weight })}
            />
          </>
        )}
        <button
          className="slot-remove nodrag"
          title="Remove input"
          onClick={() => removeSlot(tab, id, slot.id)}
        >
          ×
        </button>
      </div>
    );
  };

  const renderNewSlot = () => (
    <div key={NEW_SLOT_HANDLE} className="port port-in slot-new">
      <Handle type="target" position={Position.Left} id={NEW_SLOT_HANDLE} className="handle-value" />
      <button className="slot-add nodrag" title="Add an input" onClick={() => addSlot(tab, id)}>
        +
      </button>
    </div>
  );

  const inputRows: ReactNode[] = [
    ...def.inputs.map(renderInput),
    ...(def.variadic ? [...slots.map(renderSlot), renderNewSlot()] : []),
  ];

  const className = [
    'node',
    `display-${display}`,
    `cat-${def.category}`,
    def.variadic?.weighted && 'weighted',
    def.frozen && 'frozen',
    selected && 'selected',
  ]
    .filter(Boolean)
    .join(' ');

  if (display === 'chip') {
    return (
      <div className={className} title={def.description}>
        <span className="chip-tag">{def.tag}</span>
        {def.params?.map(renderParam)}
        <OutputHandle port={def.outputs[0]} />
      </div>
    );
  }

  if (display === 'symbol') {
    return (
      <div className={className} title={def.description ?? def.title}>
        <div className="symbol-row">
          <span className="symbol">{def.symbol}</span>
          <OutputHandle port={def.outputs[0]} />
        </div>
        <div className="node-body">
          {inputRows.map((row, i) => (
            <div key={i} className="node-row">
              {row}
            </div>
          ))}
          {groupParams(def.params).map((group, i) => (
            <div key={i} className={group[0].kind === 'knob' ? 'knob-row' : 'param-row'}>
              {group.map(renderParam)}
            </div>
          ))}
        </div>
      </div>
    );
  }

  const rows = Math.max(inputRows.length, def.outputs.length);
  return (
    <div className={className} title={def.description}>
      <div className="node-header">
        <span className="node-title">{def.title}</span>
        {!def.placeable && <LockIcon />}
      </div>
      <div className="node-body">
        {groupParams(def.params).map((group, i) => (
          <div key={i} className={group[0].kind === 'knob' ? 'knob-row' : 'param-row'}>
            {group.map(renderParam)}
          </div>
        ))}
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="node-row">
            {inputRows[i] ?? <div className="port empty" />}
            {def.outputs[i] ? (
              <div className="port port-out">
                <span className="port-label">{def.outputs[i].label}</span>
                <OutputHandle port={def.outputs[i]} />
              </div>
            ) : (
              <div className="port empty" />
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

export const BlockNode = memo(BlockNodeImpl);
