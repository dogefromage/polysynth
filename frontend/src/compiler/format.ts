import type { CompiledProgram, Instruction } from './codegen';

function operand(ins: Instruction): string {
  switch (ins.op) {
    case 'CONST':
      return String(ins.value);
    case 'IN':
    case 'OUT':
      return ins.name;
    case 'LOAD':
    case 'TEE':
      return `r${ins.register}`;
    case 'SELECT':
      return String(ins.count);
    default:
      return '';
  }
}

// Human-readable listing, one instruction per line, e.g.
//   12  MAC                  ; sum-31
//   13  TEE      r2
//   14  OUT      vcf.cutoff
export function formatProgram(program: CompiledProgram): string {
  const header =
    `; ${program.scope} program: ${program.instructions.length} instructions, ` +
    `max stack ${program.maxStack}, ${program.registers} registers, ` +
    `${program.constants.length} distinct constants`;

  const indexWidth = String(program.instructions.length - 1).length;
  const lines = program.instructions.map((ins, i) => {
    const source = 'source' in ins && ins.source ? `; ${ins.source}` : '';
    const text = `${String(i).padStart(indexWidth)}  ${ins.op.padEnd(8)} ${operand(ins)}`;
    return source ? `${text.padEnd(indexWidth + 32)}${source}` : text;
  });

  return [header, ...lines].join('\n');
}
