#include <Arduino.h>

#include "config.h"
#include "dacs.h"
#include "instrument.h"
#include "linalg.h"
#include "memory.h"
#include "utils.h"

#define FREQ_C0 16.35160

static float idealFrequencyToSemis(float freq) {
    return 12.0 / M_LN2 * logf(freq / FREQ_C0);
}

volatile static unsigned long microsTuningStart, microsTuningEnd, tuningCycles, totalTuningCycles;
volatile static bool isTuning;

// #define TUNING_CYCLES 100

static void measurePitchSubroutine() {
    if (tuningCycles == 0) {
        microsTuningStart = micros();
    }
    if (tuningCycles >= totalTuningCycles) {
        microsTuningEnd = micros();
        detachInterrupt(digitalPinToInterrupt(PIN_AUDIO_LOOPBACK));
        isTuning = false;
    }
    tuningCycles++;

    // debugprintf("tuningCycles %u, isTuning %d\n", tuningCycles);
}

float Instrument::measureFrequency(int voiceIndex, float semis, bool isFilter) {
    if (isFilter) {
        voices[voiceIndex].out_cutoff = semis;
    } else {
        voices[voiceIndex].out_pitch = semis;
    }

    float ideal_freq = FREQ_C0 * powf(2, semis / 12.0);
    float measure_timespan = 1.0;  // seconds
    totalTuningCycles = max((int)(ideal_freq * measure_timespan), 20);

    // totalTuningCycles = (int)(0.5 * semis + 18.99);

    write();

    delay(2);  // waiting for voice card to settle on pitch

    tuningCycles = 0;
    isTuning = true;

    enterCritical();

    // debugprintf("attached interupt %u\n", digitalPinToInterrupt(PIN_AUDIO_LOOPBACK));
    attachInterrupt(digitalPinToInterrupt(PIN_AUDIO_LOOPBACK), measurePitchSubroutine, RISING);

    unsigned long maxWaitTime = millis() + 2000;
    // unsigned long maxWaitTime = millis() + 1000;

    while (isTuning) {
        delayMicroseconds(500);  // waiting for tuning to finish
        if (millis() > maxWaitTime) {
            detachInterrupt(digitalPinToInterrupt(PIN_AUDIO_LOOPBACK));
            debugprintf("[%d] (%s) Tuning timeout, semis=%.2f\n",
                        voiceIndex, isFilter ? "cutoff" : "pitch", semis);
            return -1;
        }
    }

    exitCritical();

    unsigned long elapsedMicros = microsTuningEnd - microsTuningStart;
    float freq = totalTuningCycles / (elapsedMicros / 1000000.0);
    return freq;
}

int Instrument::findTuningProfile(int voiceIndex, float semis_min, float semis_max, bool isFilter) {
    TuningCorrection* corr;
    if (isFilter) {
        corr = &voices[voiceIndex].cutoff_correction;
    } else {
        corr = &voices[voiceIndex].pitch_correction;
    }
    // reset
    corr->parabolic[0] = 0;
    corr->parabolic[1] = 1;
    corr->parabolic[2] = 0;

    constexpr int num_samples = 10;

    float x[num_samples] = {0};
    float y[num_samples] = {0};
    int num_successful = 0;

    float step = (semis_max - semis_min) / (num_samples - 1);

    // debugprintf("\n\nvoice, type, test_semis, test_freq, actual_semis\n");

    for (int i = 0; i < num_samples; i++) {
        float test_semis = semis_min + i * step;
        float test_freq = measureFrequency(voiceIndex, test_semis, isFilter);
        if (test_freq < 0.0) {
            continue;  // timeout
        }
        float ideal_semis = idealFrequencyToSemis(test_freq);
        x[i] = ideal_semis;
        y[i] = test_semis;
        num_successful++;

        debugprintf("%d, %s, %e, %e, %e\n",
                    voiceIndex, isFilter ? "cutoff" : "pitch", test_semis, test_freq, ideal_semis);
    }

    if (num_successful < 5) {
        debugprintf("[%d] (%s) too little samples!\n", voiceIndex, isFilter ? "cutoff" : "pitch");
        return 1;
    }

    // fit_regression(x, y, num_successful, corr->parabolic);
    fit_ransac(x, y, num_successful, corr->parabolic);

    // debugprintf("%-6d%-7s a+bx+cx^2: %-14e%-14e%-14e\n",
    //             voiceIndex, isFilter ? "cutoff" : "pitch", corr->parabolic[0], corr->parabolic[1], corr->parabolic[2]);

    return 0;
}

void Instrument::load_tuning() {
    MemoryBlockTuning tuningMemory;
    // TuningCorrection corrections[2 * ACTIVE_VOICES];

    memory_load_buffer((uint8_t*)&tuningMemory, MEMORY_TUNING_START_ADDRESS, sizeof(MemoryBlockTuning));

    for (int i = 0; i < ACTIVE_VOICES; i++) {
        Voice& voice = voices[i];
        voice.pitch_correction = tuningMemory.corrections[i][0];
        voice.cutoff_correction = tuningMemory.corrections[i][1];
    }

    modCenter = tuningMemory.modCenter;
    pitchBendCenter = tuningMemory.pitchBendCenter;
    // printf("modCenter=%f, pitchBendCenter=%f\n", modCenter, pitchBendCenter);
}

void Instrument::tune() {
    MemoryBlockTuning tuningMemory;
    // TuningCorrection newCorrections[2 * ACTIVE_VOICES];

    mainVolume = 0;

    debugprintf("Tuning:\n");

    leds.setAllNumbers(LedModes::LED_MODE_OFF);
    leds.write();

    for (int i = 0; i < ACTIVE_VOICES; i++) {
        // mute all voices

        for (int j = 0; j < VOICE_COUNT; j++) {
            voices[j].out_amp = 0.0;
        }
        Voice& voice = voices[i];

        reset_correction(voice.pitch_correction);
        reset_correction(voice.cutoff_correction);

        // OSCILLATOR PITCH
        mixer = MIXER_SQR;
        voice.out_cutoff = 120;
        voice.out_pulse = 0.5;
        voice.out_resonance = 0;
        voice.out_sub = 0;
        voice.out_amp = 1;
        int errored = findTuningProfile(i, 15, 105, false);  // dac write is called later on

        leds.setSingle(
            (PanelLeds)(PanelLeds::LED_PATCH_01 + 2 * i),
            errored ? LedModes::LED_MODE_OFF : LedModes::LED_MODE_ON);
        leds.write();

        // FILTER RESONANCE TRACKING
        mixer = 0;
        voice.out_resonance = 0.6;
        voice.out_amp = 1;
        errored = findTuningProfile(i, 20, 65, true);  // dac write is called later on

        leds.setSingle(
            (PanelLeds)(PanelLeds::LED_PATCH_01 + 2 * i + 1),
            errored ? LedModes::LED_MODE_OFF : LedModes::LED_MODE_ON);
        leds.write();

        tuningMemory.corrections[i][0] = voice.pitch_correction;
        tuningMemory.corrections[i][1] = voice.cutoff_correction;
    }

    int numSamples = 4;
    digitalWrite(PIN_P_MUX_A, HIGH);
    digitalWrite(PIN_P_MUX_B, HIGH);
    digitalWrite(PIN_P_MUX_C, HIGH);
    digitalWrite(PIN_P_MUX_3, HIGH);
    pitchBendCenter = 0;
    for (int i = 0; i < numSamples; i++) {
        delayMicroseconds(100);
        pitchBendCenter += (float)analogRead(PIN_P_MUX_5);
    }
    pitchBendCenter /= numSamples;

    digitalWrite(PIN_P_MUX_A, HIGH);
    digitalWrite(PIN_P_MUX_B, LOW);
    digitalWrite(PIN_P_MUX_C, HIGH);
    digitalWrite(PIN_P_MUX_3, HIGH);
    modCenter = 0;
    for (int i = 0; i < 4; i++) {
        delayMicroseconds(100);
        modCenter += (float)analogRead(PIN_P_MUX_5);
    }
    modCenter /= numSamples;
    // printf("%.2f %.2f\n", pitchBendCenter, modCenter);

    tuningMemory.pitchBendCenter = pitchBendCenter;
    tuningMemory.modCenter = modCenter;

    // save tuning
    memory_save_buffer((uint8_t*)&tuningMemory, MEMORY_TUNING_START_ADDRESS, sizeof(MemoryBlockTuning));
}

void Instrument::testTuning() {
    mainVolume = 0;
    totalTuningCycles = 100;

    for (int j = 5; j < 150; j += 5) {
        debugprintf("%-10d", j);
    }
    debugprintf("\n");

    for (int i = 0; i < ACTIVE_VOICES; i++) {
        // mute all voices

        for (int j = 0; j < VOICE_COUNT; j++) {
            voices[j].out_amp = 0.0;
        }
        Voice& voice = voices[i];

        // OSCILLATOR PITCH
        mixer = MIXER_SQR;
        voice.out_cutoff = 120;
        voice.out_pulse = 0.5;
        voice.out_resonance = 0;
        voice.out_sub = 0;
        voice.out_amp = 1;

        mixer = 0;
        voice.out_resonance = 0.6;
        voice.out_amp = 1;

        for (int j = 5; j < 150; j += 5) {
            // reset
            reset_correction(voice.pitch_correction);
            reset_correction(voice.cutoff_correction);

            float freq = measureFrequency(i, (float)j, true);
            debugprintf("%-10.1f", freq);
        }
        debugprintf("\n");
    }

    while (1);
}
