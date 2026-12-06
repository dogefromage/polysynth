import {
  Background,
  BackgroundVariant,
  ConnectionLineType,
  Controls,
  MiniMap,
  ReactFlow,
  useReactFlow,
  type Connection,
  type Edge,
} from '@xyflow/react';
import type { DragEvent } from 'react';

import { isValidProgramConnection } from '../graph/connections';
import type { SynthNode } from '../graph/types';
import { CATEGORY_COLORS, getNodeDef } from '../schema/nodes';
import { useEditorStore } from '../store';
import { BlockNode } from './BlockNode';
import { DRAG_MIME } from './Palette';
import { useTab } from './TabContext';

const nodeTypes = { block: BlockNode };

const minimapColor = (node: SynthNode) => CATEGORY_COLORS[getNodeDef(node.data.defType).category];

export function Canvas() {
  const tab = useTab();
  const graph = useEditorStore((s) => s.patch[tab]);
  const onNodesChange = useEditorStore((s) => s.onNodesChange);
  const onEdgesChange = useEditorStore((s) => s.onEdgesChange);
  const connect = useEditorStore((s) => s.connect);
  const addNode = useEditorStore((s) => s.addNode);
  const setViewport = useEditorStore((s) => s.setViewport);
  const { screenToFlowPosition } = useReactFlow();

  const onDragOver = (e: DragEvent) => {
    if (!e.dataTransfer.types.includes(DRAG_MIME)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
  };

  const onDrop = (e: DragEvent) => {
    const defType = e.dataTransfer.getData(DRAG_MIME);
    if (!defType) return;
    e.preventDefault();
    addNode(tab, defType, screenToFlowPosition({ x: e.clientX, y: e.clientY }));
  };

  return (
    <div className="canvas" onDragOver={onDragOver} onDrop={onDrop}>
      <ReactFlow<SynthNode, Edge>
        nodes={graph.nodes}
        edges={graph.edges}
        nodeTypes={nodeTypes}
        onNodesChange={(changes) => onNodesChange(tab, changes)}
        onEdgesChange={(changes) => onEdgesChange(tab, changes)}
        onConnect={(connection: Connection) => connect(tab, connection)}
        isValidConnection={(c) => isValidProgramConnection(c, graph.nodes, graph.edges)}
        defaultViewport={graph.viewport}
        fitView={!graph.viewport}
        onMoveEnd={(_, viewport) => setViewport(tab, viewport)}
        connectionLineType={ConnectionLineType.Straight}
        deleteKeyCode={['Backspace', 'Delete']}
        minZoom={0.15}
        colorMode="dark"
      >
        <Background variant={BackgroundVariant.Lines} gap={24} />
        <Controls showInteractive={false} />
        <MiniMap pannable zoomable nodeColor={minimapColor} />
      </ReactFlow>
    </div>
  );
}
