import { getOutgoers, type Connection, type Edge } from '@xyflow/react';

import { isAudioHandle } from './factory';
import type { SynthNode } from './types';

// A connection is valid if it links two value ports and does not create a cycle,
// since the stack programs have no loops.
export function isValidProgramConnection(
  connection: Connection | Edge,
  nodes: SynthNode[],
  edges: Edge[],
): boolean {
  if (connection.source === connection.target) return false;

  const source = nodes.find((n) => n.id === connection.source);
  const target = nodes.find((n) => n.id === connection.target);
  if (!source || !target) return false;

  if (isAudioHandle(source.data.defType, connection.sourceHandle)) return false;
  if (isAudioHandle(target.data.defType, connection.targetHandle)) return false;

  // walk downstream from the target; reaching the source means a cycle
  const visited = new Set<string>();
  const reachesSource = (node: SynthNode): boolean => {
    if (visited.has(node.id)) return false;
    visited.add(node.id);
    return getOutgoers(node, nodes, edges).some(
      (next) => next.id === source.id || reachesSource(next),
    );
  };
  return !reachesSource(target);
}
