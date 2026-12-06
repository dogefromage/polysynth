// Code generation: IR → stack instructions, following §8 of MODULATION_VM_DESIGN.md.
// Each output is emitted post-order. Values used more than once are computed on
// first use, kept with TEE in a register and fetched with LOAD afterwards.

import { CompileError, type IRProgram, type IRValue, type Opcode } from './ir';

export type Instruction =
  | { op: 'CONST'; value: number }
  | { op: 'IN'; name: string }
  | { op: 'OUT'; name: string }
  | { op: 'LOAD' | 'TEE'; register: number }
  | { op: Exclude<Opcode, 'SELECT'>; source?: string }
  | { op: 'SELECT'; count: number; source?: string };

export type CompiledProgram = {
  scope: IRProgram['scope'];
  instructions: Instruction[];
  maxStack: number;
  registers: number;
  constants: number[];
};

// VM limits from the design document
export const MAX_STACK = 16;
export const MAX_REGISTERS = 32;

// number of values an instruction pops; every instruction except OUT and TEE pushes one
function pops(ins: Instruction): number {
  switch (ins.op) {
    case 'CONST':
    case 'IN':
    case 'LOAD':
      return 0;
    case 'TEE':
      return 0;
    case 'OUT':
    case 'FLOG':
    case 'CLAMP01':
      return 1;
    case 'MAC':
    case 'LERP':
      return 3;
    case 'SELECT':
      return ins.count + 1;
    default:
      return 2;
  }
}

const pushes = (ins: Instruction) => (ins.op === 'OUT' || ins.op === 'TEE' ? 0 : 1);

export function generate(ir: IRProgram): CompiledProgram {
  // 1. count uses of each op node over everything reachable from the outputs
  const uses = new Map<IRValue, number>();
  const count = (v: IRValue) => {
    if (v.kind !== 'op') return;
    const n = (uses.get(v) ?? 0) + 1;
    uses.set(v, n);
    if (n === 1) v.args.forEach(count);
  };
  ir.outputs.forEach((o) => count(o.value));

  // 2. emit post-order, caching shared values in registers
  const instructions: Instruction[] = [];
  const registerOf = new Map<IRValue, number>();
  let depth = 0;
  let maxStack = 0;

  const push = (ins: Instruction) => {
    depth -= pops(ins);
    if (depth < 0) throw new CompileError('stack underflow');
    depth += pushes(ins);
    maxStack = Math.max(maxStack, depth);
    instructions.push(ins);
  };

  const emit = (v: IRValue) => {
    if (v.kind === 'const') return push({ op: 'CONST', value: v.value });
    if (v.kind === 'input') return push({ op: 'IN', name: v.name });

    const register = registerOf.get(v);
    if (register !== undefined) return push({ op: 'LOAD', register });

    v.args.forEach(emit);
    push(
      v.op === 'SELECT'
        ? { op: 'SELECT', count: v.args.length - 1, source: v.source }
        : { op: v.op, source: v.source },
    );

    if ((uses.get(v) ?? 0) > 1) {
      const r = registerOf.size;
      registerOf.set(v, r);
      push({ op: 'TEE', register: r });
    }
  };

  for (const output of ir.outputs) {
    emit(output.value);
    push({ op: 'OUT', name: output.name });
  }

  if (maxStack > MAX_STACK) throw new CompileError(`stack depth ${maxStack} exceeds ${MAX_STACK}`);
  if (registerOf.size > MAX_REGISTERS) {
    throw new CompileError(`${registerOf.size} registers exceed ${MAX_REGISTERS}`);
  }

  const constants = [
    ...new Set(instructions.flatMap((ins) => (ins.op === 'CONST' ? [ins.value] : []))),
  ];
  return { scope: ir.scope, instructions, maxStack, registers: registerOf.size, constants };
}
