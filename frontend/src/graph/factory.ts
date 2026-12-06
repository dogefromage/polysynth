import type { Edge, XYPosition } from '@xyflow/react';

import { getNodeDef } from '../schema/nodes';
import type { ParamDef } from '../schema/types';
import type { BlockData, Slot, SynthNode } from './types';

// handle id of the greyed-out slot that appends a new input when connected
export const NEW_SLOT_HANDLE = '__new';

// keep in sync with the block sizes in App.css
export const NODE_WIDTH = 176;
const HEADER_HEIGHT = 22;
const PARAM_HEIGHT = 24;
const ROW_HEIGHT = 20;
const SYMBOL_HEIGHT = 26;
const CHIP_HEIGHT = 26;
const KNOB_HEIGHT = 58;
const BODY_PADDING = 6;

const paramRowsHeight = (params: ParamDef[] = []) =>
  groupParams(params).reduce((h, row) => h + (row[0].kind === 'knob' ? KNOB_HEIGHT : PARAM_HEIGHT), 0);

// Consecutive number parameters share a row, selects and knobs get their own.
export function groupParams(params: ParamDef[] = []): ParamDef[][] {
  const rows: ParamDef[][] = [];
  for (const p of params) {
    const last = rows[rows.length - 1];
    if (p.kind === 'number' && last?.[0].kind === 'number') last.push(p);
    else rows.push([p]);
  }
  return rows;
}

export function inputRowCount(data: BlockData): number {
  const def = getNodeDef(data.defType);
  const variadicRows = def.variadic ? (data.slots?.length ?? 0) + 1 : 0;
  return def.inputs.length + variadicRows;
}

export function estimateNodeHeight(data: BlockData): number {
  const def = getNodeDef(data.defType);
  switch (def.display ?? 'block') {
    case 'chip':
      return CHIP_HEIGHT;
    case 'symbol':
      return SYMBOL_HEIGHT + inputRowCount(data) * ROW_HEIGHT + paramRowsHeight(def.params) + BODY_PADDING;
    case 'block': {
      const rows = Math.max(inputRowCount(data), def.outputs.length);
      return HEADER_HEIGHT + paramRowsHeight(def.params) + rows * ROW_HEIGHT + BODY_PADDING;
    }
  }
}

export function newId(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}`;
}

export function createSlot(value: number, id = newId('s')): Slot {
  return { id, value, weight: 1 };
}

export function createNode(
  defType: string,
  position: XYPosition,
  overrides: Partial<BlockData> = {},
  id = newId(defType),
): SynthNode {
  const def = getNodeDef(defType);

  const params: BlockData['params'] = {};
  for (const p of def.params ?? []) params[p.id] = p.default;

  const values: BlockData['values'] = {};
  for (const port of def.inputs) {
    if (port.default !== undefined) values[port.id] = port.default;
  }

  return {
    id,
    type: 'block',
    position,
    deletable: def.placeable,
    draggable: !def.frozen,
    data: {
      defType,
      params: { ...params, ...overrides.params },
      values: { ...values, ...overrides.values },
      ...(def.variadic && { slots: overrides.slots ?? [] }),
    },
  };
}

export function isAudioHandle(defType: string, handleId: string | null | undefined): boolean {
  const def = getNodeDef(defType);
  return [...def.inputs, ...def.outputs].some((p) => p.id === handleId && p.kind === 'audio');
}

export function createEdge(
  source: string,
  sourceHandle: string,
  target: string,
  targetHandle: string,
  audio = false,
): Edge {
  return {
    id: `e-${source}.${sourceHandle}-${target}.${targetHandle}`,
    type: 'straight',
    source,
    sourceHandle,
    target,
    targetHandle,
    className: audio ? 'edge-audio' : 'edge-value',
    ...(audio && { deletable: false, selectable: false, focusable: false }),
  };
}
