# Polysynth Patch Editor

Node editor for the programmable modulation described in [../MODULATION_VM_DESIGN.md](../MODULATION_VM_DESIGN.md).
Built with React, TypeScript, Vite, [React Flow](https://reactflow.dev) (`@xyflow/react` 12) and zustand.

```sh
npm install
npm run dev     # development server
npm run build   # type-check and production build
```

## Structure

| Path | Purpose |
|---|---|
| `src/schema/nodes.ts` | Definitions of every node type: ports, defaults, parameters, which tab it belongs to, whether it is fixed |
| `src/schema/panel.ts` | Panel faders and switches, mirroring `src/patch.h` in the firmware |
| `src/graph/defaultPatch.ts` | Default patch, a node-by-node translation of `Voice::update` and `Instrument::update` |
| `src/graph/layout.ts` | Automatic layered layout (used for the default patch and the "Auto layout" button) |
| `src/graph/connections.ts` | Connection rules: value ports only, no cycles |
| `src/store.ts` | zustand store holding both programs, persisted to `localStorage` |
| `src/components/` | Block node, palette and canvas |

## Node kinds

- **Placeable** nodes (sources, math, shaping, logic) come from the palette. Each node type is drawn as a block (header and ports), a symbol (compact operator) or a chip (one-row source); see `display` in the schema.
- **Variable inputs:** Sum, Product, Min, Max and Select have a growing list of inputs. Drop a connection onto the greyed-out slot, or click its `+`, to add one; hover a slot to remove it. An unconnected slot is a constant, and connected Sum inputs have a weight. Product also has a gain knob (0–200%, 100% points straight up; drag vertically, double-click to reset); its field accepts values outside that range.
- **Number fields** change when dragged horizontally (Shift for fine steps) and turn into a text field when clicked.
- **Fixed** nodes (lock icon) are always present and cannot be deleted: program I/O, envelope and LFOs.
- **Analog** placeholders (dashed outline) are also fixed in place. Their inputs are the program's outputs; the dashed links show the analog signal path and cannot be edited.

The edited patch is stored in the browser under the `polysynth-editor` key. Bump `version` in `src/store.ts` after incompatible schema changes, which discards stored patches.

## Compiler

`src/compiler/` turns both programs into stack instructions, following §8 of the design document. The listings are logged to the browser console 400 ms after the last edit, and only when the program actually changed.

1. `ir.ts` lowers the graph to an expression DAG of primitive ops. Variadic slots, Sum weights, the Product gain knob, Fader Remap and inline values are expanded here; constant slots are folded into a single constant.
2. `codegen.ts` emits each output post-order. Values used more than once are stored with `TEE r` on first use and fetched with `LOAD r` afterwards. It tracks stack depth and checks the stack (16) and register (32) limits.
3. `format.ts` prints the readable listing.

Instructions: `CONST v`, `IN name`, `OUT name`, `LOAD r`, `TEE r`, `ADD`, `SUB`, `MUL`, `DIV`, `MIN`, `MAX`, `LT`, `MAC` (acc + x·w), `LERP`, `CLAMP01`, `SNAP`, `FLOG`, `SELECT n`.
