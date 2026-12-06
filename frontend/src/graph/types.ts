import type { Edge, Node, Viewport } from '@xyflow/react';

import type { ProgramScope } from '../schema/types';

// One entry of a variadic input list. The slot id doubles as the handle id.
export type Slot = {
  id: string;
  // used while unconnected
  value: number;
  // factor applied to a connected input (weighted nodes only)
  weight: number;
};

export type BlockData = {
  defType: string;
  // node parameters, e.g. which fader a fader node reads
  params: Record<string, number | string>;
  // inline values of unconnected fixed inputs, keyed by port id
  values: Record<string, number>;
  // variadic inputs, only for node types with `variadic`
  slots?: Slot[];
};

export type SynthNode = Node<BlockData, 'block'>;

export type ProgramGraph = {
  nodes: SynthNode[];
  edges: Edge[];
  viewport?: Viewport;
};

export type Patch = Record<ProgramScope, ProgramGraph>;
