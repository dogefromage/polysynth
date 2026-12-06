// Panel controls of the synth, mirroring PatchFaders / PatchSwitches in src/patch.h
// and the instrument settings in src/instrument.h / src/panel.h.

export type FaderDef = { id: string; label: string };
export type SwitchDef = { id: string; label: string; positions: number };

export const FADERS: FaderDef[] = [
  { id: 'lfoRate', label: 'LFO Rate' },
  { id: 'lfoDelay', label: 'LFO Delay' },
  { id: 'vibrato', label: 'Vibrato' },
  { id: 'pulseWidth', label: 'Pulse Width' },
  { id: 'subOsc', label: 'Sub Oscillator' },
  { id: 'cutoff', label: 'Cutoff' },
  { id: 'resonance', label: 'Resonance' },
  { id: 'filterEnv', label: 'Filter Envelope' },
  { id: 'filterLfo', label: 'Filter LFO' },
  { id: 'keytrack', label: 'Filter Keytrack' },
  { id: 'attack', label: 'Attack' },
  { id: 'decay', label: 'Decay' },
  { id: 'sustain', label: 'Sustain' },
  { id: 'release', label: 'Release' },
  { id: 'modVco', label: 'Mod → VCO' },
  { id: 'modVcf', label: 'Mod → VCF' },
  { id: 'volume', label: 'Volume' },
];

export const SWITCHES: SwitchDef[] = [
  { id: 'ampShape', label: 'Amp Shape', positions: 2 },
  { id: 'pwmSource', label: 'PWM Source', positions: 3 },
  { id: 'lfoSync', label: 'LFO Sync', positions: 2 },
  { id: 'vcoSquare', label: 'VCO Square', positions: 2 },
  { id: 'vcoSaw', label: 'VCO Saw', positions: 2 },
  { id: 'chorusI', label: 'Chorus I', positions: 2 },
  { id: 'chorusII', label: 'Chorus II', positions: 2 },
  { id: 'bendOctave', label: 'Bend Octave', positions: 2 },
];
