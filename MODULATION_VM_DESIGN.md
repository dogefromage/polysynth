# Programmable Modulation – Design Notes

This document collects the analysis and design decisions for replacing the fixed modulation formula in `src/instrument.cpp` with user-defined stack programs. The programs are authored in a web-based node editor, uploaded via MIDI SysEx and stored in patches.

## Contents

1. [Goal and overview](#1-goal-and-overview)
2. [Performance analysis](#2-performance-analysis)
3. [Storage (EEPROM) analysis](#3-storage-eeprom-analysis)
4. [Virtual machine design](#4-virtual-machine-design)
5. [Patch format](#5-patch-format)
6. [MIDI / SysEx protocol](#6-midi--sysex-protocol)
7. [Web interface](#7-web-interface)
8. [Compiler (graph → bytecode)](#8-compiler-graph--bytecode)
9. [Testing strategy](#9-testing-strategy)
10. [Alternatives considered](#10-alternatives-considered)
11. [Open questions](#11-open-questions)
12. [Sources](#12-sources)

---

## 1. Goal and overview

Today `Voice::update` and `Instrument::update` hard-code how panel faders, switches, LFOs, envelopes, mod wheel and pitch bend combine into the analog control voltages.

The goal is to make this mapping programmable:

- A **small stack-based VM** in the firmware runs the mapping on every tick.
- Programs are built in a **browser-based node editor** (Web MIDI), compiled to bytecode and sent to the synth as **SysEx**.
- Programs are **stored in patches**, alongside the fader positions.
- The synth reports **fader values and status** back to the browser for visualization.
- Faders can be **reassigned** freely. The program decides what each fader does.

### What the program controls

Per voice (8×):

- The 6 analog outputs: `out_pitch`, `out_cutoff`, `out_pulse`, `out_sub`, `out_resonance`, `out_amp`.
- **The envelope and LFO parameters:** attack, decay, sustain, release, LFO rate and LFO delay. These are easy to forget, but without them faders cannot be remapped to envelope times.

Global (1×):

- Synced LFO parameters.
- Chorus: mix, rate and type. The type uses on/off pins.
- Main volume.
- Oscillator mixer: saw/square enable (on/off).

---

## 2. Performance analysis

### Interpreter cost

The Teensy 4.1 runs a Cortex-M7 at 600 MHz with a single-precision floating-point unit.

- A `switch`-dispatched stack VM costs about **8–15 cycles per instruction**. Dispatch dominates; the float arithmetic itself is about 1 cycle.
- Today's formula from `Voice::update`, including the envelope and LFO parameters, is about **120 instructions per voice**.
- Estimate: 120 instructions × 15 cycles × 8 voices, plus a global program, gives about **30 µs per tick**.
- At 600 Hz the budget is 1667 µs per tick, so the VM uses about **2%**. Even 500-instruction programs stay around 10%.

These numbers are estimates and have not been measured on hardware. Teensy 4 places code in ITCM by default, so dispatch does not suffer from flash wait states.

### Memory

| Item | Size |
|---|---|
| Operand stack (16 floats) | 64 B |
| Temporary registers (32 floats) | 128 B |
| Program buffers (active + incoming, global + voice) | < 2 KB |

This is negligible against the Teensy 4.1's 1 MB of RAM.

### The real bottleneck: the I/O path

The assumed 600 Hz loop rate does not match the current code:

- `src/main.cpp` waits `delayMicroseconds(5000)` every loop, which **caps the loop at 200 Hz**.
- `dacs_write` (`src/dacs.cpp`) uses a 100 kHz SPI clock. That is below the `SPIWrapper` bitbang threshold of 1 MHz, so the DACs are driven with **software SPI**. Each `transfer16` takes about 34 µs.
- `DAC_CS_DELAY_MICROS = 20` is applied around each of 64 transfers, adding about **1.3 ms of pure waiting**.
- Estimated `dacs_write` total: about 3.8 ms. Together with the 5 ms wait, the loop runs at about **100 Hz** (counted from the code, not measured).

**Conclusion:** the VM's cost is irrelevant to smoothness. To raise the update rate, speed up the DAC path: use hardware SPI at a higher clock, reduce the chip-select delays and remove the fixed 5 ms wait. Verify the actual rate with the existing `loopCounter` output by enabling `debugprintf`.

---

## 3. Storage (EEPROM) analysis

### Current budget

The Teensy 4.1 emulates EEPROM in flash. `E2END = 0x10BB` gives **4284 bytes**.

| Item | Bytes |
|---|---|
| `MemoryBlockTuning` (8 × 2 × 3 floats + 2 floats) | 200 |
| `Patch` (14 × int16 + 7 × int8, padded to 36) × 16 | 576 |
| **Free** | **~3500 (≈ 219 per patch)** |

### Estimated program size

| Part | Bytes |
|---|---|
| Voice program bytecode (~120 instructions, 1-byte operands) | ~200 |
| Constant table (~15 floats) | ~60 |
| Global program | ~70 |
| **Total** | **~330** |

**Even the default sound does not fit** into a single patch's 219-byte share.

### Options

1. **Program slots shared between patches.** Recommended if staying on EEPROM.
   - Example: 4 program slots × 600 B plus 16 patches × 40 B (fader values + program index) ≈ 3 KB. This fits.
   - It also matches how the synth is used: the program is the instrument's structure, the patch is its settings.
   - Downside: editing a program changes every patch that references it.
2. **LittleFS on program flash (`LittleFS_Program`).** The Teensy 4.1 has 8 MB of flash and the firmware uses only a small part. This removes the size limit entirely. EEPROM would then hold only tuning data.
3. **Shrinking:** 16-bit float constants, fewer patches. This is fragile and leaves no room to grow. Not recommended.

### Write latency

Both EEPROM emulation and LittleFS write to flash. A sector erase can block for milliseconds and causes a short freeze of the modulation. This already happens today when storing a patch, so it is acceptable, but avoid saving in the middle of playing.

---

## 4. Virtual machine design

### Two programs

- **Global program:** runs once per tick. It computes the synced LFO parameters, chorus, main volume and mixer, and writes **global registers** that the voice program can read.
- **Voice program:** runs 8× per tick, once per voice.

Running global logic inside the voice program would execute it 8 times and duplicate state.

### Stateful generators stay native

`Envelope` and `GatedLfo` hold state (phase, level, envelope stage), so they remain C++ code. The program:

- **writes** their parameters as outputs (attack, decay, sustain, release, rate, delay);
- **reads** their levels as inputs, taken **from the previous tick**.

The one-tick delay (5–10 ms) is inaudible for parameter changes. It avoids splitting the program into a "parameters" phase and an "outputs" phase.

Optionally provide 2 envelopes and 2 LFOs per voice. The cost is negligible.

### Predictable running time

- **No jumps or loops.** Conditional behaviour uses a `SELECT` instruction (like the existing `chooseValue`). Every program then runs in time proportional to its length.
- **Validate once when a program arrives:**
  - every opcode is valid;
  - every operand index (input, constant, register, output) is in range;
  - stack depth is computed in advance and never underflows or exceeds the VM stack.
- After validation, the inner loop needs **no runtime bounds checks**.
- **Double buffering:** a new program is swapped in only after it has been fully received and validated, at the start of a tick. Never run half a program.

### Output sanitising

A division by zero or the log of a negative number produces NaN or Inf. `float_to_char` and `semis_to_short` in `src/dacs.cpp` would then cast NaN to an integer, which is **undefined behaviour**. In practice this could mean full volume or the oscillators jumping to maximum pitch.

Every output must pass `isfinite()` (falling back to a safe value) and be clamped to its range before it reaches the DACs.

### Instruction encoding

- 1-byte opcodes.
- 1-byte operands that **index into tables**, instead of inline 4-byte floats:
  - input table (faders, switches, note, velocity, gate, envelope and LFO levels, mod wheel, pitch bend, aftertouch, voice index, global registers);
  - per-program constant table (float32);
  - temporary registers;
  - output table.
- Faders are given to the program **already scaled to 0..1**, which saves multiplies in every program.

### Suggested instruction set

| Group | Instructions |
|---|---|
| Load/store | `IN i`, `CONST k`, `LOAD r`, `TEE r`, `OUT o` |
| Arithmetic | `ADD`, `SUB`, `MUL`, `DIV` (safe), `NEG`, `MIN`, `MAX` |
| Combined | `MULADD`, `LERP`, `CLAMP01`, `SNAP` (like `faderLinSnap`) |
| Curves | `FLOG` (existing `faderLog`), `EXP2` |
| Selection | `SELECT3` (by switch position), compare → 0/1 |
| Optional | `SLEW` (smooths jumps; stateful, see §8) |

Combined instructions such as `MULADD` and `LERP` reduce the number of dispatches and the bytecode size.

### What stays native

- **Pitch-bend and mod-wheel calibration** (centre, dead zone, scaling as in `Instrument::update`). This is hardware calibration, not sound design. The program receives cleaned-up values.
- **Panel pickup logic and switch handling** (toggle vs. stateful multi-position switches in `Panel::update`). These are properties of the hardware.
- **Tuning correction** (`apply_correction`) is applied after the program, as today.

### On/off outputs

The saw/square enables and the chorus switch pins are on/off. The program writes them as floats, and the firmware compares them against 0.5.

The LED updates in `Instrument::update` are currently tied to the patch switches and must be separated from them.

### Fader reassignment

No separate mapping table is needed. Faders are just program inputs, so **the program is the mapping**.

---

## 5. Patch format

Today patches are written as a raw copy of the struct (`memory_save_buffer` in `src/panel.cpp`). Any layout change shifts every address, and old patches load as garbage.

Every stored patch and program block should therefore carry a header:

| Field | Purpose |
|---|---|
| Magic | Recognise valid data / uninitialised flash |
| Version | Allow format migrations |
| Length | Variable-size programs |
| CRC | Detect corruption or partial writes |

When validation fails, load a **built-in default program** that reproduces today's sound.

The default program should be the current `Voice::update` formula, written as bytecode. The test in §9 confirms it matches.

---

## 6. MIDI / SysEx protocol

### Receive limits on the Teensy

- **USB MIDI:** `USB_MIDI_SYSEX_MAX` is **290 bytes**. A larger program sent as one message is silently cut off.
  - Use the chunked handler `usbMIDI.setHandleSystemExclusive(fn(const uint8_t* data, uint16_t length, bool complete))`, or
  - split programs into several numbered messages and reassemble them in the firmware.
- **DIN MIDI:** the Arduino MIDI library's default `SysExMaxSize` is **128 bytes**. Treat USB as the only upload path.

### Message format

- **Manufacturer ID `0x7D`** (reserved for non-commercial/educational use).
- SysEx data bytes have only 7 bits. **Pack 7 bytes into 8** (about 14% overhead).
- Each transfer includes a **CRC**, and the synth replies with **ACK/NACK**.
- Suggested commands:
  - upload program (global / voice);
  - read program;
  - store to patch or program slot;
  - get/set patch fader values;
  - status (firmware version, protocol version, loop rate, active patch).

### Sending data back to the browser

- Send fader values **only when they change** beyond a small dead band, because the analog faders jitter.
- **Cap the rate** at about 30–50 Hz.
- If the host is not reading, Teensy's `usb_midi` waits up to `TX_TIMEOUT_MSEC` (40 ms) once before it starts dropping messages. **One send can stall the main loop for 40 ms.** Rate limiting keeps this rare.

### Browser constraints

- Web MIDI with SysEx requires **HTTPS** (or localhost) and explicit user permission: `navigator.requestMIDIAccess({ sysex: true })`.
- Supported in Chrome, Edge and Firefox. **Not supported in Safari.**

---

## 7. Web interface

### Library choice

| Library | Fit | Notes |
|---|---|---|
| **React Flow** (`@xyflow/react`) | **Recommended** | React-native and widely used, version 12.x actively maintained. Nodes are your own React components, so the blocky Unreal-style look is fully under your control. |
| Rete.js v2 | Possible | A full visual-programming framework with a React plugin. Steeper learning curve; styling goes through `styled-components`. Its execution engine is not needed, because the graph is compiled to bytecode. |
| Flume | Risky | Schema-driven (node and port types declared in a config), which matches the requirements closely. But the original repo's last activity is reported as October 2023, and the forks are not maintained by the original author. |
| LiteGraph.js | No | Draws on a canvas, not React components. Reportedly quiet since 2024. |

### How React Flow covers the requirements

- **Custom schema:** React Flow has none built in. Write one definition file with an entry per instruction (inputs, outputs, opcode, default values, look). From it, generate:
  - the node components;
  - the compiler's opcode table;
  - ideally the firmware's opcode header too, so web and firmware cannot disagree.
- **Blocky style:** register custom components via `nodeTypes` and style them with plain CSS.
- **Typed ports:** one handle ID per port. Check connections with `isValidConnection`. Use `getOutgoers` to block cycles, since the VM has no loops.
- **Permanent nodes:** LFO and envelope nodes are `deletable: false` but stay connectable. `onBeforeDelete` is a second safety net.
- **Frozen placeholder nodes:** VCO, filter and amp nodes are `deletable: false`, `draggable: false` and `connectable: false`, and greyed out in their component. They show the user how the analog section is connected.
- **Global and voice tabs:** one `<ReactFlow>` canvas per tab, each with its own nodes and edges and its own `ReactFlowProvider`. The global program's outputs appear as fixed input nodes in the voice tab.

The exact per-node flag names (`deletable`, `draggable`, `connectable`) should be checked against the current React Flow docs before relying on them.

### Other panels

These are ordinary React components outside the canvas:

- **Fader mirror** laid out like the front panel, fed by the values sent back from the synth.
- **MIDI log** of incoming and outgoing messages.
- **Status** (connection, firmware/protocol version, loop rate, active patch, upload ACK/NACK).

Web MIDI is used directly through the browser API. No extra package is needed.

### Shared VM via WebAssembly

Write the VM in plain C++ without Arduino headers and compile it to WebAssembly for the web app. Then the browser can:

- preview the modulation curves live;
- run exactly the same validator before uploading.

Two separate implementations (C++ and JS) would drift apart.

---

## 8. Compiler (graph → bytecode)

### Basic approach

Walk the graph **post-order** from each output node. Emit the inputs first, then the node's own instruction. This produces valid stack code directly.

### Shared values (fan-out)

Naive recursion recompiles a node's whole subtree on every reuse. That makes the code bigger and slower, and nested sharing makes it exponential. Instead:

1. **Count uses first.** Count how many edges leave each node, only to nodes that some output reaches. Count over the **whole graph**, not per output: a node used once by output A and once by output B is shared.
2. **First visit of a node with more than one use:** emit its code, then `TEE r`. `TEE` stores the top of the stack into register `r` without popping it, so no separate `DUP` is needed. Record `node → r`.
3. **Later visits:** emit `LOAD r` and stop recursing.

There is no need for a separate compilation per output. One register map is kept for the whole compile, and the outputs are visited in a fixed order.

```
compile(outputs):
  uses = countUses(reachableFrom(outputs))
  reg = {}
  for out in outputs:            // fixed order
      emit(out.input); emitOp(OUT, out.index)

emit(node):
  if node in reg: emitOp(LOAD, reg[node]); return
  if node.inProgress: error("cycle")
  node.inProgress = true
  for port in node.inputs (in port order):
      port.connected ? emit(port.source) : emitConst(port.default)
  emitOp(node.opcode)
  node.inProgress = false
  if uses[node] > 1: reg[node] = nextReg++; emitOp(TEE, reg[node])
```

The VM's registers are a small temporary array. It never needs clearing, because the compiler guarantees each register is written before it is read within the same run.

### Details

- **Operand order:** emit inputs in port order. `SUB`, `DIV`, `LERP` and `SELECT` depend on it.
- **Unconnected inputs:** each port has a default in the schema, emitted as a constant. Remove duplicate constants when building the constant table.
- **Unused nodes** are skipped automatically, because the walk starts at the outputs.
- **Cycles:** caught by the `inProgress` flag. The editor should also block them while connecting.
- **Stack depth:** each `OUT` pops, so the stack is empty between outputs. Track a running depth while emitting, record the maximum, and reject programs that exceed the VM stack (e.g. 16). The firmware repeats this check on arrival.
- **Register count:** one register per shared node is enough (e.g. a limit of 32). Reusing registers after their last use isn't worth it.
- **Stateful nodes** (e.g. `SLEW`) must run exactly once per tick. Always give them a register, even with a single use, and keep their state in a per-voice slot.

### Alternative

Sort all nodes so each comes after its inputs and store every result in a register (a register machine). This is simpler to write, but the bytecode is about twice as big. Given the tight storage budget, the tree walk with `TEE`/`LOAD` is the better choice.

---

## 9. Testing strategy

- **VM as plain C++** (no Arduino headers), so it builds on a PC and as WebAssembly.
- **Equivalence test:** write today's `Voice::update` / `Instrument::update` formula as the default program. For many random inputs (faders, switches, note, envelope/LFO levels, mod wheel, pitch bend), compare the VM outputs against the native code. This proves the switch-over changes nothing.
- **Validator tests:** malformed programs (bad opcodes, out-of-range indices, stack underflow/overflow, truncated data) must be rejected.
- **Sanitising tests:** programs producing NaN/Inf must result in safe DAC values.
- **Protocol tests:** 7-in-8 packing round trip, CRC, chunk reassembly, messages above the 290-byte limit.
- **Timing check on hardware:** measure the tick time with `micros()` before and after the switch-over.

---

## 10. Alternatives considered

### Modulation matrix

A fixed matrix of source × curve × amount → destination covers about 80% of typical needs. Its storage size is fixed and small, and it is easy to build a UI for.

A sensible middle ground: offer a matrix as a simple editor view in the web app, compile it to the same stack VM, and keep the node editor for advanced use.

### Register machine instead of a stack VM

Discussed in §8. Simpler to compile to, but larger bytecode.

---

## 11. Open questions

- **Storage:** program slots shared between patches on EEPROM, or LittleFS on program flash?
- **Generators:** how many envelopes and LFOs per voice (1 or 2 each)?
- **DAC path:** speed up the SPI/DAC write and remove the 5 ms wait to reach the desired update rate?
- **Protocol:** exact SysEx command list and message layout.
- **Versioning:** how to migrate patches when the instruction set grows.

---

## 12. Sources

### Teensy core (local PlatformIO package `framework-arduinoteensy`)

- `cores/teensy4/avr/eeprom.h`: `E2END = 0x10BB` for Teensy 4.1.
- `cores/teensy4/usb_midi.h`: `USB_MIDI_SYSEX_MAX 290`, chunked `setHandleSystemExclusive`.
- `cores/teensy4/usb_midi.c`: `TX_TIMEOUT_MSEC 40`.
- `libraries/MIDI/src/midi_Settings.h`: default `SysExMaxSize = 128`.

### Web

- [Node-based UI editors comparison (React Flow / Rete / LiteGraph)](https://www.pistack.xyz/posts/2026-09-09-node-based-ui-editors-react-flow-rete-litegraph-comparison/)
- [React Flow – Custom nodes](https://reactflow.dev/docs/api/nodes/custom-nodes/)
- [React Flow – Node props](https://reactflow.dev/api-reference/types/node-props)
- [React Flow – Component props](https://reactflow.dev/api-reference/react-flow)
- [@xyflow/react 12.11.2 component-props.d.ts](https://app.unpkg.com/@xyflow/react@12.11.2/files/dist/esm/types/component-props.d.ts)
- [React Flow – Connection validation example](https://reactflow.dev/examples/interaction/validation)
- [React Flow – isValidConnection](https://reactflow.dev/api-reference/types/is-valid-connection)
- [React Flow – Prevent cycles](https://reactflow.dev/examples/interaction/prevent-cycles)
- [React Flow – Handles](https://reactflow.dev/learn/customization/handles)
- [Rete.js React renderer guide](https://retejs.pages.dev/docs/guides/renderers/react)
- [Rete.js React customization example](https://16d29ae3.retejs.pages.dev/examples/customization/react)
- [rete-react-plugin on npm](https://www.npmjs.com/package/rete-react-plugin)
- [Flume (chrisjpatty) on ecosyste.ms](https://awesome.ecosyste.ms/projects/github.com%2Fchrisjpatty%2Fflume)
- [Flume fork (Seiko-Labs)](https://github.com/Seiko-Labs/flume)
- [LiteGraph.js overview](https://best-of-web.builder.io/library/jagenjo/litegraph.js)
