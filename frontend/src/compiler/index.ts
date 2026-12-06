import type { Patch } from '../graph/types';
import type { ProgramScope } from '../schema/types';
import { generate, type CompiledProgram } from './codegen';
import { buildIR } from './ir';

export { CompileError } from './ir';
export { formatProgram } from './format';

// The global program runs first, so its sends are available to the voices.
const SCOPES: ProgramScope[] = ['global', 'voice'];

export function compilePatch(patch: Patch): Record<ProgramScope, CompiledProgram> {
  const entries = SCOPES.map((scope) => [scope, generate(buildIR(patch[scope], scope))] as const);
  return Object.fromEntries(entries) as Record<ProgramScope, CompiledProgram>;
}
