// Schema describing every node type the editor knows about.
// The same definitions will later drive the compiler's opcode table.

export type ProgramScope = 'global' | 'voice';

// 'value' ports carry modulation values and are user-connectable.
// 'audio' ports only illustrate the fixed analog signal path.
export type PortKind = 'value' | 'audio';

export type PortDef = {
  id: string;
  label: string;
  kind?: PortKind;
  // value used when the input is left unconnected, editable inline
  default?: number;
};

export type NodeCategory =
  | 'source' // constants, faders, switches
  | 'io' // fixed program inputs/outputs (voice, controllers, global sends)
  | 'math'
  | 'shape'
  | 'logic'
  | 'generator' // native envelope / LFO, parameters set by the program
  | 'analog'; // frozen placeholder of the analog hardware

export type SelectOption = { value: string; label: string };

export type ParamDef =
  | { id: string; kind: 'number'; label: string; default: number }
  | { id: string; kind: 'select'; label: string; options: SelectOption[]; default: string }
  // rotary knob over [min, max] with the default pointing straight up, shown in percent
  | { id: string; kind: 'knob'; label: string; default: number; min: number; max: number };

// block: header with title and port rows
// symbol: compact operator showing a symbol instead of a header
// chip: single row with one control and one output (sources)
export type NodeDisplay = 'block' | 'symbol' | 'chip';

// Variable list of inputs ("slots") following the fixed inputs.
// An unconnected slot acts as a constant with its own value.
export type VariadicDef = {
  // connected slots get a weight field (weighted sum)
  weighted?: boolean;
  // value of a newly added unconnected slot
  slotDefault: number;
  // label prefix, slots are numbered when set
  numbered?: boolean;
};

export type NodeDef = {
  type: string;
  title: string;
  category: NodeCategory;
  description?: string;
  display?: NodeDisplay;
  symbol?: string;
  // short tag shown on chips
  tag?: string;
  inputs: PortDef[];
  variadic?: VariadicDef;
  outputs: PortDef[];
  params?: ParamDef[];
  // which program tabs this node may appear in
  scopes: ProgramScope[];
  // false: node is part of the fixed structure and cannot be added or removed
  placeable: boolean;
  // true: node cannot be moved either (analog placeholders)
  frozen?: boolean;
};
