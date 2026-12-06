#include "routing.h"

#include <math.h>
#include <string.h>

#include "config.h"
#include "utils.h"

// value of an output the program does not write (or writes NaN / inf to)
static const float OUTPUT_DEFAULTS[OUT__COUNT__] = {
    // global
    1.0f,   // OUT_SYNCED_LFO_RATE
    0.0f,   // OUT_SYNCED_LFO_DELAY
    1.0f,   // OUT_WAVE_SAW
    0.0f,   // OUT_WAVE_SQUARE
    0.0f,   // OUT_CHORUS_ENABLE
    0.0f,   // OUT_CHORUS_MIX
    0.2f,   // OUT_CHORUS_RATE
    0.8f,   // OUT_MASTER_VOLUME
    0.0f,   // OUT_SEND_1
    0.0f,   // OUT_SEND_2
    0.0f,   // OUT_SEND_3
    0.0f,   // OUT_SEND_4
    // voice
    0.01f,  // OUT_ENV_ATTACK
    0.5f,   // OUT_ENV_DECAY
    1.0f,   // OUT_ENV_SUSTAIN
    0.2f,   // OUT_ENV_RELEASE
    1.0f,   // OUT_LFO_RATE
    0.0f,   // OUT_LFO_DELAY
    60.0f,  // OUT_VCO_PITCH
    0.5f,   // OUT_VCO_PULSE_WIDTH
    0.0f,   // OUT_VCO_SUB_LEVEL
    60.0f,  // OUT_VCF_CUTOFF
    0.0f,   // OUT_VCF_RESONANCE
    0.0f,   // OUT_VCA_AMP
};

// ---------- validation ----------

static bool hasArg(Opcode op) {
    switch (op) {
        case OP_IN:
        case OP_OUT:
        case OP_LOAD:
        case OP_TEE:
        case OP_SELECT:
            return true;
        default:
            return false;
    }
}

// number of stack values an instruction needs and how the depth changes
static bool stackEffect(const Instruction& ins, int* needs, int* delta) {
    switch (ins.op) {
        case OP_CONST:
        case OP_IN:
        case OP_LOAD:
            *needs = 0, *delta = 1;
            return true;
        case OP_OUT:
            *needs = 1, *delta = -1;
            return true;
        case OP_TEE:
        case OP_CLAMP01:
        case OP_FLOG:
            *needs = 1, *delta = 0;
            return true;
        case OP_ADD:
        case OP_SUB:
        case OP_MUL:
        case OP_DIV:
        case OP_MIN:
        case OP_MAX:
        case OP_LT:
        case OP_SNAP:
            *needs = 2, *delta = -1;
            return true;
        case OP_MAC:
        case OP_LERP:
            *needs = 3, *delta = -2;
            return true;
        case OP_SELECT:
            if (ins.arg < 1) return false;
            *needs = ins.arg + 1, *delta = -ins.arg;
            return true;
        default:
            return false;
    }
}

// Checks everything routing_run relies on, so the interpreter needs no runtime checks.
bool routing_validate(const Program& program, RoutingScope scope) {
    if (program.length > ROUTING_MAX_INSTRUCTIONS) return false;

    int depth = 0;
    uint32_t writtenRegisters = 0;

    for (int i = 0; i < program.length; i++) {
        const Instruction& ins = program.code[i];
        int needs, delta;
        if (!stackEffect(ins, &needs, &delta)) return false;
        if (depth < needs) return false;

        switch (ins.op) {
            case OP_CONST:
                if (!isfinite(ins.value)) return false;
                break;
            case OP_IN:
                if (ins.arg >= IN__COUNT__) return false;
                if (scope == SCOPE_GLOBAL && ins.arg >= IN_FIRST_VOICE_ONLY) return false;
                break;
            case OP_OUT:
                if (ins.arg >= OUT__COUNT__) return false;
                if ((scope == SCOPE_GLOBAL) != (ins.arg < OUT_FIRST_VOICE)) return false;
                break;
            case OP_LOAD:
                // a register must be written before it is read
                if (ins.arg >= ROUTING_REGISTERS || !(writtenRegisters & (1u << ins.arg))) return false;
                break;
            case OP_TEE:
                if (ins.arg >= ROUTING_REGISTERS) return false;
                writtenRegisters |= 1u << ins.arg;
                break;
            default:
                break;
        }

        depth += delta;
        if (depth > ROUTING_STACK_SIZE) return false;
    }
    return depth == 0;
}

// ---------- interpreter ----------

// Runs a validated program. Outputs it does not write keep their previous value.
void routing_run(const Program& program, const float* inputs, float* outputs) {
    float stack[ROUTING_STACK_SIZE];
    float registers[ROUTING_REGISTERS];
    int sp = 0;

    for (int i = 0; i < program.length; i++) {
        const Instruction& ins = program.code[i];
        switch (ins.op) {
            case OP_CONST:
                stack[sp++] = ins.value;
                break;
            case OP_IN:
                stack[sp++] = inputs[ins.arg];
                break;
            case OP_OUT:
                outputs[ins.arg] = stack[--sp];
                break;
            case OP_LOAD:
                stack[sp++] = registers[ins.arg];
                break;
            case OP_TEE:
                registers[ins.arg] = stack[sp - 1];
                break;
            case OP_ADD:
                sp--;
                stack[sp - 1] += stack[sp];
                break;
            case OP_SUB:
                sp--;
                stack[sp - 1] -= stack[sp];
                break;
            case OP_MUL:
                sp--;
                stack[sp - 1] *= stack[sp];
                break;
            case OP_DIV:
                sp--;
                stack[sp - 1] /= stack[sp];
                break;
            case OP_MIN:
                sp--;
                stack[sp - 1] = fminf(stack[sp - 1], stack[sp]);
                break;
            case OP_MAX:
                sp--;
                stack[sp - 1] = fmaxf(stack[sp - 1], stack[sp]);
                break;
            case OP_LT:
                sp--;
                stack[sp - 1] = stack[sp - 1] < stack[sp] ? 1.0f : 0.0f;
                break;
            case OP_MAC:
                sp -= 2;
                stack[sp - 1] += stack[sp] * stack[sp + 1];
                break;
            case OP_LERP: {
                sp -= 2;
                float t = stack[sp - 1], a = stack[sp], b = stack[sp + 1];
                stack[sp - 1] = a + (b - a) * t;
                break;
            }
            case OP_CLAMP01:
                stack[sp - 1] = fminf(1.0f, fmaxf(0.0f, stack[sp - 1]));
                break;
            case OP_SNAP: {
                sp--;
                float x = stack[sp - 1], eps = stack[sp];
                stack[sp - 1] = x >= 1.0f - eps ? 1.0f : (x < eps ? 0.0f : x);
                break;
            }
            case OP_FLOG:
                // faderLog expects the raw 0..1024 fader scale
                stack[sp - 1] = faderLog(1024.0f * stack[sp - 1]);
                break;
            case OP_SELECT: {
                int n = ins.arg;
                sp -= n;
                float index = roundf(stack[sp - 1]);
                int k = 0;
                if (index >= n - 1) {
                    k = n - 1;
                } else if (index > 0) {  // also false for NaN
                    k = (int)index;
                }
                stack[sp - 1] = stack[sp + k];
                break;
            }
            default:
                break;
        }
    }
}

// Resets outputs of one scope to their defaults, runs the program and replaces
// non-finite results, so NaN never reaches the DACs.
static void runScope(const Program& program, int firstOutput, int endOutput, const float* inputs,
                     float* outputs) {
    for (int i = firstOutput; i < endOutput; i++) outputs[i] = OUTPUT_DEFAULTS[i];
    routing_run(program, inputs, outputs);
    for (int i = firstOutput; i < endOutput; i++) {
        if (!isfinite(outputs[i])) outputs[i] = OUTPUT_DEFAULTS[i];
    }
}

// ---------- routing ----------

Routing::Routing() {
    loadDefault();
}

static void copyProgram(Program& dest, const Instruction* code, size_t length) {
    dest.length = length;
    memcpy(dest.code, code, length * sizeof(Instruction));
}

void Routing::loadDefault() {
    copyProgram(globalProgram, DEFAULT_GLOBAL_PROGRAM, DEFAULT_GLOBAL_PROGRAM_LENGTH);
    copyProgram(voiceProgram, DEFAULT_VOICE_PROGRAM, DEFAULT_VOICE_PROGRAM_LENGTH);
    custom = false;
}

bool Routing::isCustom() const {
    return custom;
}

void Routing::runGlobal(const float* inputs, float* outputs) const {
    runScope(globalProgram, 0, OUT_FIRST_VOICE, inputs, outputs);
}

void Routing::runVoice(const float* inputs, float* outputs) const {
    runScope(voiceProgram, OUT_FIRST_VOICE, OUT__COUNT__, inputs, outputs);
}

// ---------- SysEx decoding (draft) ----------
//
// Message (between F0 and F7, all bytes 7-bit):
//   7D                 manufacturer id (non-commercial)
//   01                 command: load routing
//   <packed payload>   7-in-8 encoded: a header byte holding the top bits of the
//                      following (up to) 7 bytes, bit i for byte i
//   <checksum>         sum of the packed payload bytes & 0x7F
//
// Payload:
//   u8 format version (1)
//   global program, then voice program, each:
//     u16 instruction count (little endian)
//     per instruction: u8 opcode, u8 arg (IN, OUT, LOAD, TEE, SELECT),
//                      f32 value (CONST, little endian)

#define SYSEX_MANUFACTURER_ID 0x7D
#define SYSEX_CMD_LOAD_ROUTING 0x01
#define ROUTING_FORMAT_VERSION 1

// enough for two full programs of 6-byte CONST instructions
#define ROUTING_PAYLOAD_MAX (1 + 2 * (2 + 6 * ROUTING_MAX_INSTRUCTIONS))

struct PayloadReader {
    const uint8_t* data;
    size_t length, pos;

    bool read(void* dest, size_t count) {
        if (pos + count > length) return false;
        memcpy(dest, data + pos, count);
        pos += count;
        return true;
    }
};

static size_t unpack7in8(const uint8_t* packed, size_t length, uint8_t* out, size_t outMax) {
    size_t n = 0;
    for (size_t group = 0; group < length; group += 8) {
        uint8_t msbs = packed[group];
        for (size_t i = 1; i < 8 && group + i < length; i++) {
            if (n >= outMax) return 0;
            out[n++] = packed[group + i] | (((msbs >> (i - 1)) & 1) << 7);
        }
    }
    return n;
}

static bool decodeProgram(PayloadReader& reader, Program& program) {
    // u16 little endian, as on the Teensy
    uint16_t count;
    if (!reader.read(&count, 2) || count > ROUTING_MAX_INSTRUCTIONS) return false;

    for (int i = 0; i < count; i++) {
        Instruction& ins = program.code[i];
        uint8_t op;
        if (!reader.read(&op, 1) || op >= OP__COUNT__) return false;
        ins.op = (Opcode)op;
        ins.arg = 0;
        ins.value = 0;
        if (hasArg(ins.op) && !reader.read(&ins.arg, 1)) return false;
        if (ins.op == OP_CONST && !reader.read(&ins.value, 4)) return false;
    }
    program.length = count;
    return true;
}

bool Routing::loadFromSysex(const uint8_t* data, size_t length) {
    if (length < 3 || data[0] != SYSEX_MANUFACTURER_ID || data[1] != SYSEX_CMD_LOAD_ROUTING) {
        return false;
    }

    const uint8_t* packed = data + 2;
    size_t packedLength = length - 3;
    uint8_t sum = 0;
    for (size_t i = 0; i < packedLength; i++) {
        if (packed[i] & 0x80) return false;
        sum += packed[i];
    }
    if ((sum & 0x7F) != data[length - 1]) {
        debugprintf("routing: checksum mismatch\n");
        return false;
    }

    // static: programs are a few KB, too large for the stack
    static uint8_t payload[ROUTING_PAYLOAD_MAX];
    static Program newGlobal, newVoice;

    size_t payloadLength = unpack7in8(packed, packedLength, payload, sizeof(payload));
    PayloadReader reader{payload, payloadLength, 0};

    uint8_t version;
    if (!reader.read(&version, 1) || version != ROUTING_FORMAT_VERSION) return false;
    if (!decodeProgram(reader, newGlobal) || !decodeProgram(reader, newVoice)) return false;
    if (reader.pos != reader.length) return false;

    if (!routing_validate(newGlobal, SCOPE_GLOBAL) || !routing_validate(newVoice, SCOPE_VOICE)) {
        debugprintf("routing: invalid program\n");
        return false;
    }

    // called from the main loop between ticks, so the programs can be swapped directly
    globalProgram = newGlobal;
    voiceProgram = newVoice;
    custom = true;
    debugprintf("routing: loaded custom routing (%d + %d instructions)\n", globalProgram.length,
                voiceProgram.length);
    return true;
}
