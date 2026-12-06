#include "instrument.h"

#include <Arduino.h>

#include "SPIWrapper.h"
#include "config.h"
#include "core_pins.h"
#include "dacs.h"
#include "panel.h"
#include "sine.h"
#include "utils.h"

static float clamp01(float x) {
    if (x < 0.0) x = 0.0;
    if (x > 1.0) x = 1.0;
    return x;
}

static float clamp(float x, float lo, float hi) {
    if (x < lo) x = lo;
    if (x > hi) x = hi;
    return x;
}

#define ADSR_EPS 0.05
#define ADSR_MINUS_LN_EPS 2.9957

void Envelope::update(float dt, bool gate) {
    if (this->lastGate != gate) {
        this->lastGate = gate;
        this->state = gate ? ENVELOPE_ATTACK : ENVELOPE_RELEASE;
    }

    float target = 0, period = 1;

    switch (this->state) {
        case ENVELOPE_ATTACK:
            target = 1.0;
            period = this->attack;
            break;
        case ENVELOPE_DECAY:
            target = this->sustain;
            period = this->decay;
            break;
        case ENVELOPE_RELEASE:
            target = 0;
            period = this->release;
            break;
    }

    float lambda = ADSR_MINUS_LN_EPS / period;
    float delta = target - this->level;

    this->level += delta * clamp01(lambda * dt);

    float err = fabsf(delta);

    if (this->state == ENVELOPE_ATTACK && err < ADSR_EPS) {
        this->state = ENVELOPE_DECAY;
    }
}

template <typename T>
int sgn(T val) {
    return (T(0) < val) - (val < T(0));
}

void GatedLfo::update(float dt, bool gate) {
    if (!previousGate && gate) {
        zeroAtNextCrossing = true;
    }

    // amplitude handling
    float amplitudeRate = MAXIMUM_AMPLITUDE_SLOPE;
    if (delayTime > 1.0f / MAXIMUM_AMPLITUDE_SLOPE) {
        amplitudeRate = 1.0f / delayTime;
    }
    amplitude += dt * amplitudeRate * sgn(amplitudeTarget - amplitude);
    amplitude = clamp01(amplitude);

    previousGate = gate;

    // sample sine
    x += 2 * M_PI * (frequency + drift) * dt;
    float lastLevel = level;
    level = amplitude * sineApprox(x);

    // zero crossing
    if (zeroAtNextCrossing && lastLevel * level <= 0) {
        zeroAtNextCrossing = false;
        amplitude = 0;
        level = 0;
    }
}

void Voice::update(float dt, int index, const Routing& routing, float* inputs) {
    // generators run first with the parameters the routing set on the previous tick,
    // so gate changes and modulation levels still take effect within this tick
    lfo.update(dt, gate);
    env.update(dt, gate);

    inputs[IN_VOICE_NOTE] = note;
    inputs[IN_VOICE_VELOCITY] = velocity / 127.0f;
    inputs[IN_VOICE_GATE] = gate ? 1.0f : 0.0f;
    inputs[IN_VOICE_INDEX] = index;
    inputs[IN_ENV_LEVEL] = env.level;
    inputs[IN_LFO_LEVEL] = lfo.level;

    float outputs[OUT__COUNT__];
    routing.runVoice(inputs, outputs);

    env.attack = fmaxf(0, outputs[OUT_ENV_ATTACK]);
    env.decay = fmaxf(0, outputs[OUT_ENV_DECAY]);
    env.sustain = outputs[OUT_ENV_SUSTAIN];
    env.release = fmaxf(0, outputs[OUT_ENV_RELEASE]);
    lfo.frequency = outputs[OUT_LFO_RATE];
    lfo.delayTime = fmaxf(0, outputs[OUT_LFO_DELAY]);

    out_pitch = outputs[OUT_VCO_PITCH];
    out_cutoff = outputs[OUT_VCF_CUTOFF];
    out_pulse = outputs[OUT_VCO_PULSE_WIDTH];
    out_sub = outputs[OUT_VCO_SUB_LEVEL];
    out_resonance = outputs[OUT_VCF_RESONANCE];
    out_amp = outputs[OUT_VCA_AMP];
}

Instrument::Instrument(PanelLedController& leds) : leds(leds) {
    memset(settings, 0, sizeof(settings));

    patch.switches[PatchSwitches::SW_VCO_SAW] = 1;
    patch.switches[PatchSwitches::SW_VCO_SQUARE] = 0;

    settings[INS_VOLUME] = 900;

    float random_phase_offsets[] = {0.1374f, 0.8649f, 0.5221f, 0.0376f,
                                    0.9185f, 0.2713f, 0.6830f, 0.4507f};

    for (int i = 0; i < ACTIVE_VOICES; i++) {
        // voices[i].lfo.time = 11.392183 * random_phase_offsets[i];
        voices[i].lfo.drift = 0.05 * random_phase_offsets[i];
    }
}

void Instrument::update(float dt) {
    bool anyGate = false;
    for (int i = 0; i < ACTIVE_VOICES; i++) {
        anyGate = anyGate || voices[i].gate;
    }
    // parameters were set by the global program on the previous tick
    syncedLfo.update(dt, anyGate);

    int numVirtualVoices = ACTIVE_VOICES / unisonDivisor;
    for (int i = numVirtualVoices; i < ACTIVE_VOICES; i++) {
        voices[i].note = voices[i % numVirtualVoices].note;
        voices[i].gate = voices[i % numVirtualVoices].gate;
    }

    // instrSettings[INS_MOD_VCO], instrSettings[INS_MOD_VCF], instrSettings[INS_PITCHBEND],
    // instrSettings[INS_MODWHEEL]
    float pitchBend = ((float)settings[INS_PITCHBEND] - pitchBendCenter) / 150.0f;
    // printf("settings[INS_PITCHBEND]=%f, pitchBendCenter=%f, pitchBend=%f\n",
    // (float)settings[INS_PITCHBEND], pitchBendCenter, pitchBend);

    const float pitchBendThreshold = 0.1;
    pitchBend -= clamp(pitchBend, -pitchBendThreshold, pitchBendThreshold);
    pitchBend *= 1.0 / (1.0 - pitchBendThreshold);
    pitchBend = clamp(pitchBend, -1.0, 1.0);

    float modWheel = ((float)modCenter - settings[INS_MODWHEEL]) / 153.0f;
    // printf("modWheel=%f\n", modWheel);

    const float modWheelThreshold = 0.05;
    modWheel -= clamp(modWheel, 0, modWheelThreshold);
    modWheel *= 1.0 / (1.0 - modWheelThreshold);
    modWheel = clamp(modWheel, 0.0, 1.0);

    // ROUTING INPUTS, faders scaled to 0..1
    float inputs[IN__COUNT__] = {};
    for (int i = 0; i < PATCH_FD__COUNT__; i++) {
        inputs[IN_FIRST_FADER + i] = faderLin(patch.faders[i]);
    }
    inputs[IN_FADER_MOD_VCO] = faderLin(settings[INS_MOD_VCO]);
    inputs[IN_FADER_MOD_VCF] = faderLin(settings[INS_MOD_VCF]);
    inputs[IN_FADER_VOLUME] = faderLin(settings[INS_VOLUME]);
    for (int i = 0; i < PATCH_SW__COUNT__; i++) {
        inputs[IN_FIRST_SWITCH + i] = patch.switches[i];
    }
    inputs[IN_SWITCH_BEND_OCTAVE] = settings[INS_BEND_OCTAVE];
    inputs[IN_CTRL_MOD_WHEEL] = modWheel;
    inputs[IN_CTRL_PITCH_BEND] = pitchBend;
    inputs[IN_CTRL_AFTERTOUCH] = 0;  // not implemented yet
    inputs[IN_SYNCED_LFO_LEVEL] = syncedLfo.level;

    // GLOBAL PROGRAM
    float outputs[OUT__COUNT__];
    routing.runGlobal(inputs, outputs);

    syncedLfo.frequency = outputs[OUT_SYNCED_LFO_RATE];
    syncedLfo.delayTime = fmaxf(0, outputs[OUT_SYNCED_LFO_DELAY]);
    for (int i = 0; i < 4; i++) {
        inputs[IN_SEND_1 + i] = outputs[OUT_SEND_1 + i];
    }

    // VOICE PROGRAM
    for (int i = 0; i < ACTIVE_VOICES; i++) {
        // debugprintf("%u, %u, %u\n", i, voices[i].note, voices[i].gate);
        voices[i].update(dt, i, routing, inputs);
    }

    int square = outputs[OUT_WAVE_SQUARE] > 0.5f;
    int saw = outputs[OUT_WAVE_SAW] > 0.5f;
    mixer = (saw << 1) | square;

    // LEDs keep showing the panel toggles, independent of the routing
    leds.setSingle(LED_SQUARE, (patch.switches[SW_VCO_SQUARE] & 1) ? LED_MODE_ON : LED_MODE_OFF);
    leds.setSingle(LED_SAW, (patch.switches[SW_VCO_SAW] & 1) ? LED_MODE_ON : LED_MODE_OFF);
    leds.setSingle(LED_CHORUS_I, (patch.switches[SW_CHORUS_I] & 1) ? LED_MODE_ON : LED_MODE_OFF);
    leds.setSingle(LED_CHORUS_II, (patch.switches[SW_CHORUS_II] & 1) ? LED_MODE_ON : LED_MODE_OFF);

    // chorus, write() only distinguishes on and off
    chorusType = outputs[OUT_CHORUS_ENABLE] > 0.5f ? 1 : 0;
    chorusMix = outputs[OUT_CHORUS_MIX];
    chorusLfoLeft.frequency = outputs[OUT_CHORUS_RATE];
    chorusLfoRight.frequency = outputs[OUT_CHORUS_RATE];
    chorusLfoRight.x = chorusLfoLeft.x + 0.5 * M_PI;

    chorusLfoLeft.update(dt, false);
    chorusLfoRight.update(dt, false);

    // includes the chorus volume compensation and the 0.25 floor of the default routing
    mainVolume = outputs[OUT_MASTER_VOLUME];
}

void Instrument::scheduleNoteOn(int note, int velocity) {
    int numVirtualVoices = ACTIVE_VOICES / unisonDivisor;

    if (velocity == 0) {
        scheduleNoteOff(note);
        return;
    }

    for (int i = 0; i < numVirtualVoices; i++) {
        if (voices[i].gate && voices[i].note == note) {
            return;  // some voice is already playing that note :(
        }
    }

    int oldest = 0;
    int oldestTag = voices[0].schedulingTag;
    bool oldestGate = voices[0].gate;

    // if (monoVoice >= 0) {
    //     // schedule mono voice
    //     oldest = monoVoice;
    // } else

    // find oldest voice or steal active one
    for (int i = 0; i < numVirtualVoices; i++) {
        int currentTag = voices[i].schedulingTag;
        int currentGate = voices[i].gate;
        // higher priority for scheduling voice if gate off but respect tag on both ends
        // => lexicographic ordering of (gate, tag)
        if ((!currentGate && oldestGate) || (currentGate == oldestGate && currentTag < oldestTag)) {
            oldest = i;
            oldestTag = currentTag;
            oldestGate = currentGate;
        }
    }

    // schedule oldest voice and steal if necessary
    Voice& next = voices[oldest];

    if (next.gate) {
        // steal voice, shut down envelope such that it starts correctly
        next.env.level = 0;
        next.env.state = EnvelopeState::ENVELOPE_ATTACK;
    }

    next.note = note;
    next.velocity = velocity;
    next.gate = true;
    next.schedulingTag = schedulingTagCounter++;

    debugprintf("scheduled %d -> [%d], vel=%d\n", note, oldest, velocity);
}

void Instrument::scheduleNoteOff(int note) {
    int numVirtualVoices = ACTIVE_VOICES / unisonDivisor;
    for (int i = 0; i < numVirtualVoices; i++) {
        if (voices[i].gate && voices[i].note == note) {
            voices[i].gate = false;
            voices[i].schedulingTag = schedulingTagCounter++;
            debugprintf("scheduled note %d off [%d]\n", note, i);
            return;
        }
    }
}

void Instrument::allNotesOff() {
    for (int i = 0; i < ACTIVE_VOICES; i++) {
        // only change tag if actual state changes
        if (voices[i].gate) {
            voices[i].gate = false;
            voices[i].schedulingTag = schedulingTagCounter++;
            return;
        }
    }
}

void reset_correction(TuningCorrection& corr) {
    corr.parabolic[0] = 0;
    corr.parabolic[1] = 1;
    corr.parabolic[2] = 0;
}

void Instrument::test() {
    int i = 1;

    for (Voice& v : voices) {
        v.out_amp = 0;
    }

    mixer = MIXER_SAW /*  | MIXER_SQR */;
    chorusType = 0;
    mainVolume = 0.8;

    Voice& v = getVoice(i);
    v.out_pitch = 50;
    v.out_cutoff = 50;
    v.out_pulse = 0.5;
    v.out_resonance = 0;
    v.out_sub = 0.6;
    v.out_amp = 0.8;

    reset_correction(v.pitch_correction);
    reset_correction(v.cutoff_correction);

    while (true) {
        // write();
        // delay(500);

        // debugprintf("test outer loop\n");

        // for (int i = 0; i <= 100; i++) {
        //     v.out_amp = 0.01 * i;
        //     write();
        //     delay(100);
        // }

        // v.out_pitch = 100;
        // v.out_amp = 1.0;
        // v.out_pitch = 20;
        // mainVolume = 0.5;

        // chorusType = 3;
        // chorusLfoLeft.frequency = chorusLfoRight.frequency = 2.0;
        // chorusLfoLeft.update(0.01, HIGH);
        // chorusLfoRight.update(0.01, HIGH);

        // write();
        // delay(100);

        // v.out_pitch = 30.0;
        // write();
        // delay(1000);

        for (int i = 10; i < 100; i += 10) {
            v.out_pitch = (float)i;
            debugprintf("%.2f\n", v.out_pitch);
            write();
            delay(500);
        }

        // delayMicroseconds(500);
        // debugprintf("Test\n");
        // delay(500);
    };
}

void Instrument::testChorus() {
    GatedLfo lfo;
    lfo.frequency = 0.1;

    while (1) {
        debugprintf("%f\n", lfo.level);

        lfo.update(0.1, false);
        delay(100);

        float normalized = 0.25 + 0.75 * (0.5 + 0.5 * lfo.level);
        int level = (int)(255 * normalized);

        enterCritical();
        spiWrapper.beginTransaction(mcp4802Settings);
        digitalWrite(PIN_CHORUS_DAC_CS, LOW);
        delayMicroseconds(1);
        spiWrapper.transfer16((1 << 12) | (level << 4));  // 12bit means dac active
        digitalWrite(PIN_CHORUS_DAC_CS, HIGH);
        delayMicroseconds(1);
        digitalWrite(PIN_CHORUS_DAC_CS, LOW);
        delayMicroseconds(1);
        spiWrapper.transfer16((1 << 15) | (1 << 12) | (level << 4));  // 15 bit means channel B
        digitalWrite(PIN_CHORUS_DAC_CS, HIGH);
        spiWrapper.endTransaction();
        exitCritical();
    }
}

int Instrument::getUnisonDivisor() {
    return unisonDivisor;
}

void Instrument::setUnisonDivisor(int newDivisor) {
    if (newDivisor < 1) {
        newDivisor = 1;
    }
    int virtualVoices = ACTIVE_VOICES / newDivisor;
    if (virtualVoices < 1) {
        virtualVoices = 1;
    }
    unisonDivisor = ACTIVE_VOICES / virtualVoices;
}

int toClampedChar(float x) {
    int intX = (int)x;
    if (intX > 255) {
        intX = 255;
    }
    if (intX < 0) {
        intX = 0;
    }
    return (int)x;
}

char chorus_level(float lfo) {
    float normalized = 0.5 + 0.5 * lfo;
    return toClampedChar(255 * normalized);
}

void Instrument::write() {
    dacs_write(this);

    // debugprintf("Mixer: %d\n", mixer);

    digitalWrite(PIN_EN_SAW, !(mixer & MIXER_SAW));
    digitalWrite(PIN_EN_SQR, !(mixer & MIXER_SQR));
    digitalWrite(PIN_CHORUS_1, !chorusType);
    digitalWrite(PIN_CHORUS_2, !chorusType);

    // MCP4802 for chorus
    // int levelA = toClampedChar(255 * chorusLfoLeft.level);
    // int levelB = toClampedChar(255 * chorusLfoRight.level);
    int levelA = chorus_level(chorusMix * chorusLfoLeft.level);
    int levelB = chorus_level(chorusMix * chorusLfoRight.level);

    enterCritical();
    spiWrapper.beginTransaction(mcp4802Settings);
    digitalWrite(PIN_CHORUS_DAC_CS, LOW);
    delayMicroseconds(1);

    spiWrapper.transfer16((1 << 12) | (levelA << 4));  // 12bit means dac active

    digitalWrite(PIN_CHORUS_DAC_CS, HIGH);
    delayMicroseconds(1);

    digitalWrite(PIN_CHORUS_DAC_CS, LOW);
    delayMicroseconds(1);

    spiWrapper.transfer16((1 << 15) | (1 << 12) | (levelB << 4));  // 15 bit means channel B

    digitalWrite(PIN_CHORUS_DAC_CS, HIGH);
    spiWrapper.endTransaction();
    exitCritical();

    // PGA2311
    enterCritical();
    spiWrapper.beginTransaction(pga2311Settings);
    digitalWrite(PIN_AMP_CS, LOW);
    delayMicroseconds(3);

    char mainGain = toClampedChar(255 * mainVolume);
    spiWrapper.transfer16((mainGain << 8) | mainGain);

    digitalWrite(PIN_AMP_CS, HIGH);
    delayMicroseconds(3);
    spiWrapper.endTransaction();
    exitCritical();
}

Patch& Instrument::getPatch() {
    return patch;
}

Routing& Instrument::getRouting() {
    return routing;
}

Voice& Instrument::getVoice(int i) {
    return voices[i];
}

int16_t* Instrument::getSettings() {
    return settings;
}
