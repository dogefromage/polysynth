import type { Edge } from '@xyflow/react';

import { createEdge, createNode, createSlot, isAudioHandle } from './factory';
import { layoutGraph } from './layout';
import type { BlockData, Patch, ProgramGraph, Slot, SynthNode } from './types';

// Output port of a node, used as the source of a connection.
type Ref = { node: string; port: string };

// Either a connection or an inline value for an input.
type Arg = Ref | number;

// A variadic slot: a constant, a connection, or a connection with a weight.
type Term = Arg | [Ref, number];

class GraphBuilder {
  nodes: SynthNode[] = [];
  edges: Edge[] = [];

  // Adds a node with stable ids, so the default patch is deterministic.
  node(defType: string, overrides: Partial<BlockData> = {}): string {
    const id = `${defType}-${this.nodes.length}`;
    this.nodes.push(createNode(defType, { x: 0, y: 0 }, overrides, id));
    return id;
  }

  connect(from: Ref, node: string, port: string) {
    const defType = this.nodes.find((n) => n.id === node)!.data.defType;
    this.edges.push(createEdge(from.node, from.port, node, port, isAudioHandle(defType, port)));
  }

  // Adds an operator node; numbers become inline values, refs become edges.
  // Terms fill the variadic slots.
  op(defType: string, args: Record<string, Arg>, terms: Term[] = [], params = {}): Ref {
    const values: Record<string, number> = {};
    for (const [port, arg] of Object.entries(args)) {
      if (typeof arg === 'number') values[port] = arg;
    }

    const id = `${defType}-${this.nodes.length}`;
    const slots: Slot[] = terms.map((term, i) => {
      const slot = createSlot(typeof term === 'number' ? term : 0, `${id}-s${i}`);
      if (Array.isArray(term)) slot.weight = term[1];
      return slot;
    });
    this.node(defType, { values, slots, params });

    for (const [port, arg] of Object.entries(args)) {
      if (typeof arg !== 'number') this.connect(arg, id, port);
    }
    terms.forEach((term, i) => {
      if (typeof term === 'number') return;
      this.connect(Array.isArray(term) ? term[0] : term, id, slots[i].id);
    });
    return { node: id, port: 'out' };
  }

  sum(...terms: Term[]): Ref {
    return this.op('sum', {}, terms);
  }

  product(...terms: Arg[]): Ref {
    return this.op('product', {}, terms);
  }

  scaledProduct(gain: number, ...terms: Arg[]): Ref {
    return this.op('product', {}, terms, { gain });
  }

  select(index: Ref, ...options: Arg[]): Ref {
    return this.op('select', { index }, options);
  }

  remap(x: Ref, min: number, max: number, curve: 'lin' | 'log'): Ref {
    return this.op('remap', { x }, [], { min, max, curve });
  }

  fader(fader: string): Ref {
    return { node: this.node('fader', { params: { fader } }), port: 'out' };
  }

  switch(sw: string): Ref {
    return { node: this.node('switch', { params: { switch: sw } }), port: 'out' };
  }

  // k * faderLog(fader), the most common fader mapping in instrument.cpp
  logFader(fader: string, k: number): Ref {
    return this.remap(this.fader(fader), 0, k, 'log');
  }

  build(): ProgramGraph {
    return { nodes: layoutGraph(this.nodes, this.edges), edges: this.edges };
  }
}

const out = (node: string, port: string): Ref => ({ node, port });

// Mirrors Voice::update in src/instrument.cpp.
function buildVoiceProgram(): ProgramGraph {
  const g = new GraphBuilder();

  // analog signal path, listed first so it anchors the right side of the layout
  const vco = g.node('vco');
  const vcf = g.node('vcf');
  const vca = g.node('vca');
  const mix = g.node('voiceOut');
  g.connect(out(vco, 'audioOut'), vcf, 'audioIn');
  g.connect(out(vcf, 'audioOut'), vca, 'audioIn');
  g.connect(out(vca, 'audioOut'), mix, 'audioIn');

  const voice = g.node('voice');
  const ctrl = g.node('controllers');
  const global = g.node('fromGlobal');
  const env = g.node('envelope');
  const lfo = g.node('lfo');

  const note = out(voice, 'note');
  const modWheel = out(ctrl, 'modWheel');
  const pitchBend = out(ctrl, 'pitchBend');
  const envLevel = out(env, 'level');

  // envelope and LFO parameters
  g.connect(g.logFader('attack', 10), env, 'attack');
  g.connect(g.logFader('decay', 10), env, 'decay');
  g.connect(g.fader('sustain'), env, 'sustain');
  g.connect(g.logFader('release', 10), env, 'release');
  g.connect(g.logFader('lfoRate', 20), lfo, 'rate');
  g.connect(g.logFader('lfoDelay', 5), lfo, 'delay');

  // lfoVoltage = lfoSync ? voice LFO : synced LFO
  const lfoLevel = g.select(g.switch('lfoSync'), out(global, 'syncedLfo'), out(lfo, 'level'));

  // vibrato = vcoLfo + modVibratoFactor * modWheel
  const vibrato = g.sum(g.logFader('vibrato', 30), g.product(g.logFader('modVco', 25), modWheel));

  // pitch bend range: 2 semis, or 12 up / 36 down with bend octave on
  const octaveRange = g.select(g.op('less', { a: pitchBend, b: 0 }), 12, 36);
  const bendRange = g.select(g.switch('bendOctave'), 2, octaveRange);

  // out_pitch = note + vibrato * lfoVoltage + pitchBendPitch
  const pitch = g.sum(note, g.product(vibrato, lfoLevel), g.product(pitchBend, bendRange));
  g.connect(pitch, vco, 'pitch');

  // out_pulse = choose(0.5 + 0.5 * lfo * pwm, 0.5 + 0.5 * env * pwm, pwm)
  const pwm = g.fader('pulseWidth');
  const pulse = g.select(
    g.switch('pwmSource'),
    g.sum(g.scaledProduct(0.5, lfoLevel, pwm), 0.5),
    g.sum(g.scaledProduct(0.5, envLevel, pwm), 0.5),
    pwm,
  );
  g.connect(pulse, vco, 'pulseWidth');

  g.connect(g.fader('subOsc'), vco, 'subLevel');

  // out_cutoff = vcfFreq + vcfKybd * note + tremolo * lfoVoltage + vcfEnv * env
  const tremolo = g.sum(g.logFader('filterLfo', 30), g.product(g.logFader('modVcf', 60), modWheel));
  const cutoff = g.sum(
    g.remap(g.fader('cutoff'), -20, 60, 'lin'),
    g.product(g.op('snap', { x: g.fader('keytrack'), eps: 0.05 }), note),
    g.product(tremolo, lfoLevel),
    [g.product(g.fader('filterEnv'), envLevel), 80],
  );
  g.connect(cutoff, vcf, 'cutoff');

  // out_resonance = 0.6 * resonance
  g.connect(g.remap(g.fader('resonance'), 0, 0.6, 'lin'), vcf, 'resonance');

  // out_amp = 0.4 * choose(gate, env, 0)
  const ampShape = g.select(g.switch('ampShape'), out(voice, 'gate'), envLevel, 0);
  g.connect(g.scaledProduct(0.4, ampShape), vca, 'amp');

  return g.build();
}

// Mirrors Instrument::update in src/instrument.cpp.
function buildGlobalProgram(): ProgramGraph {
  const g = new GraphBuilder();

  const voices = g.node('voices');
  const chorus = g.node('chorus');
  const master = g.node('master');
  const output = g.node('output');
  g.connect(out(voices, 'audioOut'), chorus, 'audioIn');
  g.connect(out(chorus, 'audioOut'), master, 'audioIn');
  g.connect(out(master, 'audioOut'), output, 'audioIn');

  const waveforms = g.node('waveforms');
  g.node('toVoices');
  g.node('controllers');
  const syncedLfo = g.node('syncedLfo');

  g.connect(g.logFader('lfoRate', 20), syncedLfo, 'rate');
  g.connect(g.logFader('lfoDelay', 5), syncedLfo, 'delay');

  g.connect(g.switch('vcoSaw'), waveforms, 'saw');
  g.connect(g.switch('vcoSquare'), waveforms, 'square');

  // chorusType = (chorusII << 1) | chorusI, then a table per type
  const chorusI = g.switch('chorusI');
  const chorusII = g.switch('chorusII');
  const chorusType = g.sum(chorusI, [chorusII, 2]);

  g.connect(g.op('max', {}, [chorusI, chorusII]), chorus, 'enable');
  g.connect(g.select(chorusType, 0, 0.8, 0.6, 0.1), chorus, 'mix');
  g.connect(g.select(chorusType, 0.2, 0.2, 0.4, 2.7), chorus, 'rate');

  // mainVolume = 0.75 * chorusVolumeFactor * volume + 0.25
  const volumeFactor = g.select(chorusType, 1, 0.89, 0.89, 0.87);
  const volume = g.sum(g.scaledProduct(0.75, volumeFactor, g.fader('volume')), 0.25);
  g.connect(volume, master, 'volume');

  return g.build();
}

export function createDefaultPatch(): Patch {
  return { global: buildGlobalProgram(), voice: buildVoiceProgram() };
}
