import type { Edge } from '@xyflow/react';

import { getNodeDef } from '../schema/nodes';
import { estimateNodeHeight, NODE_WIDTH } from './factory';
import type { SynthNode } from './types';

const COLUMN_GAP = 64;
const ROW_GAP = 16;

// Simple layered layout: a node's column is its longest path to a sink, so
// sinks end up on the right. Columns are placed right to left, each node
// aiming for the average height of the nodes it feeds.
export function layoutGraph(nodes: SynthNode[], edges: Edge[]): SynthNode[] {
  const successors = new Map<string, string[]>(nodes.map((n) => [n.id, []]));
  const hasEdge = new Set<string>();
  for (const e of edges) {
    successors.get(e.source)?.push(e.target);
    hasEdge.add(e.source).add(e.target);
  }

  const rank = new Map<string, number>();
  const rankOf = (id: string): number => {
    const known = rank.get(id);
    if (known !== undefined) return known;
    const succ = successors.get(id) ?? [];
    const r = succ.length ? 1 + Math.max(...succ.map(rankOf)) : 0;
    rank.set(id, r);
    return r;
  };
  const maxRank = Math.max(0, ...nodes.map((n) => rankOf(n.id)));

  // unconnected nodes: sources go left, sinks go right
  const columnOf = (n: SynthNode): number => {
    if (!hasEdge.has(n.id)) return getNodeDef(n.data.defType).outputs.length ? 0 : maxRank;
    return maxRank - rankOf(n.id);
  };

  const columns: SynthNode[][] = Array.from({ length: maxRank + 1 }, () => []);
  for (const n of nodes) columns[columnOf(n)].push(n);

  const height = new Map(nodes.map((n) => [n.id, estimateNodeHeight(n.data)]));
  const top = new Map<string, number>();
  const centerOf = (id: string) => (top.get(id) ?? 0) + (height.get(id) ?? 0) / 2;

  for (let col = maxRank; col >= 0; col--) {
    const desired = new Map<string, number>();
    for (const n of columns[col]) {
      const placed = (successors.get(n.id) ?? []).filter((id) => top.has(id));
      if (placed.length) {
        const mean = placed.reduce((sum, id) => sum + centerOf(id), 0) / placed.length;
        desired.set(n.id, mean - (height.get(n.id) ?? 0) / 2);
      }
    }

    // nodes without a target keep their order and go below the others
    const ordered = [...columns[col]].sort(
      (a, b) => (desired.get(a.id) ?? Infinity) - (desired.get(b.id) ?? Infinity),
    );

    let bottom = -Infinity;
    for (const n of ordered) {
      const y = Math.max(desired.get(n.id) ?? -Infinity, bottom + ROW_GAP, 0);
      top.set(n.id, y);
      bottom = y + (height.get(n.id) ?? 0);
    }
  }

  return nodes.map((n) => ({
    ...n,
    position: { x: columnOf(n) * (NODE_WIDTH + COLUMN_GAP), y: top.get(n.id) ?? 0 },
  }));
}
