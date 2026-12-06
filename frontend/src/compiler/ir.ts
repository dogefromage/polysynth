// Intermediate representation: the editor graph lowered to an expression DAG of
// primitive operations. Editor conveniences (variadic slots, weights, gain knobs,
// fader remapping, inline values) are expanded here, so code generation only
// deals with constants, program inputs and fixed-arity operations.

import type { Edge } from '@xyflow/react';

import type { ProgramGraph, SynthNode } from '../graph/types';
import { getNodeDef, NODE_DEFS } from '../schema/nodes';
import type { NodeCategory, ProgramScope } from '../schema/types';

export type Opcode =
  | 'ADD'
  | 'SUB'
  | 'MUL'
  | 'DIV'
  | 'MIN'
  | 'MAX'
  | 'MAC' // acc x w → acc + x · w
  | 'LT'
  | 'LERP' // t a b → a + (b − a) · t
  | 'CLAMP01'
  | 'SNAP' // x eps
  | 'FLOG'
  | 'SELECT'; // index opt0 … optN-1

export type IRValue =
  | { kind: 'const'; value: number }
  | { kind: 'input'; name: string }
  // an op node is shared by identity: the same object means the same value
  | { kind: 'op'; op: Opcode; args: IRValue[]; source?: string };

export type IROutput = { name: string; value: IRValue };

export type IRProgram = { scope: ProgramScope; outputs: IROutput[] };

export class CompileError extends Error {}

const constant = (value: number): IRValue => ({ kind: 'const', value });
const op = (code: Opcode, ...args: IRValue[]): IRValue => ({ kind: 'op', op: code, args });

// nodes whose inputs are program outputs
const SINK_CATEGORIES: NodeCategory[] = ['generator', 'analog'];
const isSink = (defType: string) =>
  defType === 'toVoices' || SINK_CATEGORIES.includes(getNodeDef(defType).category);

// node types whose outputs are read as program inputs
const SOURCE_TYPES = ['voice', 'controllers', 'fromGlobal', 'envelope', 'lfo', 'syncedLfo'];

export function buildIR(graph: ProgramGraph, scope: ProgramScope): IRProgram {
  const nodes = new Map(graph.nodes.map((n) => [n.id, n]));
  const incoming = new Map<string, Edge>();
  for (const e of graph.edges) incoming.set(`${e.target}:${e.targetHandle}`, e);

  // one IR value per node output, so shared nodes stay shared
  const memo = new Map<string, IRValue>();
  const visiting = new Set<string>();

  const valueOf = (nodeId: string, port: string): IRValue => {
    const key = `${nodeId}:${port}`;
    const known = memo.get(key);
    if (known) return known;
    if (visiting.has(key)) throw new CompileError(`cycle through ${nodeId}`);
    visiting.add(key);

    const node = nodes.get(nodeId);
    if (!node) throw new CompileError(`edge from missing node ${nodeId}`);
    const value = lower(node, port);
    // pass-through nodes (e.g. a sum with one input) return an upstream value that is already tagged
    if (value.kind === 'op' && !value.source) value.source = nodeId;

    visiting.delete(key);
    memo.set(key, value);
    return value;
  };

  // value of a fixed input or variadic slot: the connected output, else the inline value
  const inputOf = (node: SynthNode, portId: string): IRValue => {
    const edge = incoming.get(`${node.id}:${portId}`);
    if (edge) return valueOf(edge.source, edge.sourceHandle ?? 'out');
    const slot = node.data.slots?.find((s) => s.id === portId);
    if (slot) return constant(slot.value);
    const port = getNodeDef(node.data.defType).inputs.find((p) => p.id === portId);
    return constant(node.data.values[portId] ?? port?.default ?? 0);
  };

  const connectedSlots = (node: SynthNode) =>
    (node.data.slots ?? []).filter((s) => incoming.has(`${node.id}:${s.id}`));
  const constantSlots = (node: SynthNode) =>
    (node.data.slots ?? []).filter((s) => !incoming.has(`${node.id}:${s.id}`));

  // left fold of all slot values (connected and constant) with a binary op
  const foldSlots = (node: SynthNode, code: Opcode, empty: number): IRValue => {
    const values = (node.data.slots ?? []).map((s) => inputOf(node, s.id));
    return values.length ? values.reduce((acc, v) => op(code, acc, v)) : constant(empty);
  };

  const lower = (node: SynthNode, port: string): IRValue => {
    const { defType, params } = node.data;
    if (SOURCE_TYPES.includes(defType)) return { kind: 'input', name: `${defType}.${port}` };

    switch (defType) {
      case 'constant':
        return constant(Number(params.value));
      case 'fader':
        return { kind: 'input', name: `fader.${params.fader}` };
      case 'switch':
        return { kind: 'input', name: `switch.${params.switch}` };

      case 'sum': {
        // Σ wᵢ·xᵢ + Σ constants, using MAC for weighted terms
        let acc: IRValue | null = null;
        for (const slot of connectedSlots(node)) {
          const x = inputOf(node, slot.id);
          if (!acc) acc = slot.weight === 1 ? x : op('MUL', x, constant(slot.weight));
          else acc = slot.weight === 1 ? op('ADD', acc, x) : op('MAC', acc, x, constant(slot.weight));
        }
        const offset = constantSlots(node).reduce((sum, s) => sum + s.value, 0);
        if (!acc) return constant(offset);
        return offset === 0 ? acc : op('ADD', acc, constant(offset));
      }

      case 'product': {
        // gain · Π constants folded into one factor
        const factor = constantSlots(node).reduce((p, s) => p * s.value, Number(params.gain ?? 1));
        let acc: IRValue | null = null;
        for (const slot of connectedSlots(node)) {
          const x = inputOf(node, slot.id);
          acc = acc ? op('MUL', acc, x) : x;
        }
        if (!acc) return constant(factor);
        return factor === 1 ? acc : op('MUL', acc, constant(factor));
      }

      case 'min':
        return foldSlots(node, 'MIN', 0);
      case 'max':
        return foldSlots(node, 'MAX', 0);

      case 'select': {
        const options = (node.data.slots ?? []).map((s) => inputOf(node, s.id));
        if (!options.length) return constant(0);
        if (options.length === 1) return options[0];
        return op('SELECT', inputOf(node, 'index'), ...options);
      }

      case 'remap': {
        // min + (max − min) · curve(x)
        const min = Number(params.min);
        const range = Number(params.max) - min;
        const x = inputOf(node, 'x');
        const y = params.curve === 'log' ? op('FLOG', x) : x;
        if (min === 0) return range === 1 ? y : op('MUL', y, constant(range));
        return op('MAC', constant(min), y, constant(range));
      }

      case 'sub':
        return op('SUB', inputOf(node, 'a'), inputOf(node, 'b'));
      case 'div':
        return op('DIV', inputOf(node, 'a'), inputOf(node, 'b'));
      case 'less':
        return op('LT', inputOf(node, 'a'), inputOf(node, 'b'));
      case 'lerp':
        return op('LERP', inputOf(node, 't'), inputOf(node, 'a'), inputOf(node, 'b'));
      case 'clamp01':
        return op('CLAMP01', inputOf(node, 'x'));
      case 'snap':
        return op('SNAP', inputOf(node, 'x'), inputOf(node, 'eps'));
    }
    throw new CompileError(`node type ${defType} has no outputs to compile`);
  };

  // outputs in a fixed order: by node type as listed in the schema, then by port
  const typeOrder = (n: SynthNode) => NODE_DEFS.findIndex((d) => d.type === n.data.defType);
  const sinks = graph.nodes.filter((n) => isSink(n.data.defType)).sort((a, b) => typeOrder(a) - typeOrder(b));

  const outputs: IROutput[] = [];
  for (const sink of sinks) {
    for (const port of getNodeDef(sink.data.defType).inputs) {
      if (port.kind === 'audio') continue;
      outputs.push({ name: `${sink.data.defType}.${port.id}`, value: inputOf(sink, port.id) });
    }
  }
  return { scope, outputs };
}
