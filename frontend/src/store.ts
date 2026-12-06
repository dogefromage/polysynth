import {
  applyEdgeChanges,
  applyNodeChanges,
  type Connection,
  type EdgeChange,
  type NodeChange,
  type Viewport,
  type XYPosition,
} from '@xyflow/react';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import { isValidProgramConnection } from './graph/connections';
import { createDefaultPatch } from './graph/defaultPatch';
import { createEdge, createNode, createSlot, NEW_SLOT_HANDLE } from './graph/factory';
import { layoutGraph } from './graph/layout';
import type { Patch, ProgramGraph, Slot, SynthNode } from './graph/types';
import { getNodeDef } from './schema/nodes';
import type { ProgramScope } from './schema/types';

type EditorState = {
  activeTab: ProgramScope;
  patch: Patch;

  setActiveTab: (tab: ProgramScope) => void;
  onNodesChange: (tab: ProgramScope, changes: NodeChange<SynthNode>[]) => void;
  onEdgesChange: (tab: ProgramScope, changes: EdgeChange[]) => void;
  connect: (tab: ProgramScope, connection: Connection) => void;
  addNode: (tab: ProgramScope, defType: string, position: XYPosition) => void;
  setParam: (tab: ProgramScope, nodeId: string, param: string, value: number | string) => void;
  setValue: (tab: ProgramScope, nodeId: string, port: string, value: number) => void;
  addSlot: (tab: ProgramScope, nodeId: string) => void;
  updateSlot: (tab: ProgramScope, nodeId: string, slotId: string, update: Partial<Slot>) => void;
  removeSlot: (tab: ProgramScope, nodeId: string, slotId: string) => void;
  setViewport: (tab: ProgramScope, viewport: Viewport) => void;
  autoLayout: (tab: ProgramScope) => void;
  resetPatch: () => void;
};

export const useEditorStore = create<EditorState>()(
  persist(
    (set, get) => {
      const updateGraph = (tab: ProgramScope, update: (graph: ProgramGraph) => ProgramGraph) =>
        set((state) => ({ patch: { ...state.patch, [tab]: update(state.patch[tab]) } }));

      const updateNodeData = (
        tab: ProgramScope,
        nodeId: string,
        update: (node: SynthNode) => SynthNode['data'],
      ) =>
        updateGraph(tab, (graph) => ({
          ...graph,
          nodes: graph.nodes.map((n) => (n.id === nodeId ? { ...n, data: update(n) } : n)),
        }));

      return {
        activeTab: 'voice',
        patch: createDefaultPatch(),

        setActiveTab: (tab) => set({ activeTab: tab }),

        onNodesChange: (tab, changes) =>
          updateGraph(tab, (graph) => ({ ...graph, nodes: applyNodeChanges(changes, graph.nodes) })),

        onEdgesChange: (tab, changes) =>
          updateGraph(tab, (graph) => ({ ...graph, edges: applyEdgeChanges(changes, graph.edges) })),

        connect: (tab, connection) => {
          const { nodes, edges } = get().patch[tab];
          if (!connection.sourceHandle || !connection.targetHandle) return;
          if (!isValidProgramConnection(connection, nodes, edges)) return;

          // connecting to the greyed-out slot appends a new variadic input
          let targetHandle = connection.targetHandle;
          let nextNodes = nodes;
          if (targetHandle === NEW_SLOT_HANDLE) {
            const target = nodes.find((n) => n.id === connection.target);
            const variadic = target && getNodeDef(target.data.defType).variadic;
            if (!target || !variadic) return;
            const slot = createSlot(variadic.slotDefault);
            targetHandle = slot.id;
            nextNodes = nodes.map((n) =>
              n.id === target.id
                ? { ...n, data: { ...n.data, slots: [...(n.data.slots ?? []), slot] } }
                : n,
            );
          }

          // an input takes a single connection, so a new one replaces the old
          const remaining = edges.filter(
            (e) => !(e.target === connection.target && e.targetHandle === targetHandle),
          );
          const edge = createEdge(connection.source, connection.sourceHandle, connection.target, targetHandle);
          updateGraph(tab, (graph) => ({ ...graph, nodes: nextNodes, edges: [...remaining, edge] }));
        },

        addSlot: (tab, nodeId) =>
          updateNodeData(tab, nodeId, (n) => {
            const variadic = getNodeDef(n.data.defType).variadic;
            if (!variadic) return n.data;
            return { ...n.data, slots: [...(n.data.slots ?? []), createSlot(variadic.slotDefault)] };
          }),

        updateSlot: (tab, nodeId, slotId, update) =>
          updateNodeData(tab, nodeId, (n) => ({
            ...n.data,
            slots: n.data.slots?.map((s) => (s.id === slotId ? { ...s, ...update } : s)),
          })),

        removeSlot: (tab, nodeId, slotId) =>
          updateGraph(tab, (graph) => ({
            ...graph,
            nodes: graph.nodes.map((n) =>
              n.id === nodeId
                ? { ...n, data: { ...n.data, slots: n.data.slots?.filter((s) => s.id !== slotId) } }
                : n,
            ),
            edges: graph.edges.filter((e) => !(e.target === nodeId && e.targetHandle === slotId)),
          })),

        addNode: (tab, defType, position) =>
          updateGraph(tab, (graph) => ({
            ...graph,
            nodes: [...graph.nodes, createNode(defType, position)],
          })),

        setParam: (tab, nodeId, param, value) =>
          updateNodeData(tab, nodeId, (n) => ({ ...n.data, params: { ...n.data.params, [param]: value } })),

        setValue: (tab, nodeId, port, value) =>
          updateNodeData(tab, nodeId, (n) => ({ ...n.data, values: { ...n.data.values, [port]: value } })),

        setViewport: (tab, viewport) => updateGraph(tab, (graph) => ({ ...graph, viewport })),

        autoLayout: (tab) =>
          updateGraph(tab, (graph) => ({
            nodes: layoutGraph(graph.nodes, graph.edges),
            edges: graph.edges,
          })),

        resetPatch: () => set({ patch: createDefaultPatch() }),
      };
    },
    {
      name: 'polysynth-editor',
      // bump when the schema changes incompatibly; stored patches are then discarded
      version: 3,
      migrate: () => ({ activeTab: 'voice' as const, patch: createDefaultPatch() }),
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({ activeTab: state.activeTab, patch: state.patch }),
    },
  ),
);
