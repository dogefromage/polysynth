import { useEffect } from 'react';

import type { Patch } from '../graph/types';
import { useEditorStore } from '../store';
import { CompileError, compilePatch, formatProgram } from '.';

const DEBOUNCE_MS = 400;

// Recompiles the patch once edits have settled and logs the listings.
// Edits that do not change the program (moving nodes, panning) log nothing.
export function useAutoCompile() {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let lastListing = '';

    const compile = (patch: Patch) => {
      try {
        const programs = compilePatch(patch);
        const listing = [programs.global, programs.voice].map(formatProgram).join('\n\n');
        if (listing === lastListing) return;
        lastListing = listing;
        console.log(listing);
      } catch (e) {
        if (!(e instanceof CompileError)) throw e;
        lastListing = '';
        console.warn(`compile error: ${e.message}`);
      }
    };

    const schedule = (patch: Patch) => {
      clearTimeout(timer);
      timer = setTimeout(() => compile(patch), DEBOUNCE_MS);
    };

    schedule(useEditorStore.getState().patch);
    const unsubscribe = useEditorStore.subscribe((state, prev) => {
      if (state.patch !== prev.patch) schedule(state.patch);
    });

    return () => {
      unsubscribe();
      clearTimeout(timer);
    };
  }, []);
}
