#pragma once
#include <stddef.h>
#include <stdint.h>

#include "patch.h"

// ROUTING: programmable modulation, see MODULATION_VM_DESIGN.md.
// A routing consists of a global program, run once per tick, and a voice program,
// run once per voice. Both are straight-line stack programs without jumps.

#define ROUTING_MAX_INSTRUCTIONS 256
#define ROUTING_STACK_SIZE 16
#define ROUTING_REGISTERS 32

enum Opcode : uint8_t {
    OP_CONST,    // push value
    OP_IN,       // push input [arg]
    OP_OUT,      // pop into output [arg]
    OP_LOAD,     // push register [arg]
    OP_TEE,      // copy top of stack into register [arg]
    OP_ADD,      // a b -> a + b
    OP_SUB,      // a b -> a - b
    OP_MUL,      // a b -> a * b
    OP_DIV,      // a b -> a / b
    OP_MIN,      // a b -> min(a, b)
    OP_MAX,      // a b -> max(a, b)
    OP_LT,       // a b -> a < b ? 1 : 0
    OP_MAC,      // acc x w -> acc + x * w
    OP_LERP,     // t a b -> a + (b - a) * t
    OP_CLAMP01,  // x -> clamp(x, 0, 1)
    OP_SNAP,     // x eps -> x snapped to 0 / 1 within eps
    OP_FLOG,     // x -> faderLog curve, x in 0..1
    OP_SELECT,   // index opt_0 .. opt_n-1 -> opt_round(index), n = [arg]
    OP__COUNT__,
};

// Fader and switch blocks follow the order of PatchFaders / PatchSwitches.
enum RoutingInput : uint8_t {
    IN_FADER_LFO_RATE,
    IN_FADER_LFO_DELAY,
    IN_FADER_VIBRATO,
    IN_FADER_PULSE_WIDTH,
    IN_FADER_SUB_OSC,
    IN_FADER_CUTOFF,
    IN_FADER_RESONANCE,
    IN_FADER_FILTER_ENV,
    IN_FADER_FILTER_LFO,
    IN_FADER_KEYTRACK,
    IN_FADER_ATTACK,
    IN_FADER_DECAY,
    IN_FADER_SUSTAIN,
    IN_FADER_RELEASE,
    IN_FADER_MOD_VCO,
    IN_FADER_MOD_VCF,
    IN_FADER_VOLUME,

    IN_SWITCH_AMP_SHAPE,
    IN_SWITCH_PWM_SOURCE,
    IN_SWITCH_LFO_SYNC,
    IN_SWITCH_VCO_SQUARE,
    IN_SWITCH_VCO_SAW,
    IN_SWITCH_CHORUS_I,
    IN_SWITCH_CHORUS_II,
    IN_SWITCH_BEND_OCTAVE,

    IN_CTRL_MOD_WHEEL,
    IN_CTRL_PITCH_BEND,
    IN_CTRL_AFTERTOUCH,

    IN_SYNCED_LFO_LEVEL,

    // voice program only
    IN_SEND_1,
    IN_SEND_2,
    IN_SEND_3,
    IN_SEND_4,
    IN_VOICE_NOTE,
    IN_VOICE_VELOCITY,
    IN_VOICE_GATE,
    IN_VOICE_INDEX,
    IN_ENV_LEVEL,
    IN_LFO_LEVEL,

    IN__COUNT__,
};

#define IN_FIRST_FADER IN_FADER_LFO_RATE
#define IN_FIRST_SWITCH IN_SWITCH_AMP_SHAPE
#define IN_FIRST_VOICE_ONLY IN_SEND_1

static_assert(IN_FIRST_SWITCH - IN_FIRST_FADER == PATCH_FD__COUNT__ + 3,
              "fader inputs must mirror PatchFaders plus the three instrument faders");
static_assert(IN_SWITCH_BEND_OCTAVE - IN_FIRST_SWITCH == PATCH_SW__COUNT__,
              "switch inputs must mirror PatchSwitches");

enum RoutingOutput : uint8_t {
    // global program
    OUT_SYNCED_LFO_RATE,
    OUT_SYNCED_LFO_DELAY,
    OUT_WAVE_SAW,
    OUT_WAVE_SQUARE,
    OUT_CHORUS_ENABLE,
    OUT_CHORUS_MIX,
    OUT_CHORUS_RATE,
    OUT_MASTER_VOLUME,
    OUT_SEND_1,
    OUT_SEND_2,
    OUT_SEND_3,
    OUT_SEND_4,

    // voice program
    OUT_ENV_ATTACK,
    OUT_ENV_DECAY,
    OUT_ENV_SUSTAIN,
    OUT_ENV_RELEASE,
    OUT_LFO_RATE,
    OUT_LFO_DELAY,
    OUT_VCO_PITCH,
    OUT_VCO_PULSE_WIDTH,
    OUT_VCO_SUB_LEVEL,
    OUT_VCF_CUTOFF,
    OUT_VCF_RESONANCE,
    OUT_VCA_AMP,

    OUT__COUNT__,
};

#define OUT_FIRST_VOICE OUT_ENV_ATTACK

enum RoutingScope {
    SCOPE_GLOBAL,
    SCOPE_VOICE,
};

// Decoded instruction. value is only used by OP_CONST.
struct Instruction {
    Opcode op;
    uint8_t arg;
    float value;
};

struct Program {
    Instruction code[ROUTING_MAX_INSTRUCTIONS];
    uint16_t length = 0;
};

class Routing {
    Program globalProgram, voiceProgram;
    bool custom = false;

   public:
    Routing();

    void loadDefault();
    // decodes a routing upload (SysEx payload without F0/F7), keeps the
    // current routing if anything is invalid
    bool loadFromSysex(const uint8_t* data, size_t length);

    bool isCustom() const;

    // inputs: IN__COUNT__ values, outputs: OUT__COUNT__ values
    void runGlobal(const float* inputs, float* outputs) const;
    void runVoice(const float* inputs, float* outputs) const;
};

bool routing_validate(const Program& program, RoutingScope scope);
void routing_run(const Program& program, const float* inputs, float* outputs);

extern const Instruction DEFAULT_GLOBAL_PROGRAM[];
extern const size_t DEFAULT_GLOBAL_PROGRAM_LENGTH;
extern const Instruction DEFAULT_VOICE_PROGRAM[];
extern const size_t DEFAULT_VOICE_PROGRAM_LENGTH;
