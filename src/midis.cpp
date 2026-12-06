#include "midis.h"

#include <Arduino.h>

#include "config.h"

MIDI_CREATE_INSTANCE(HardwareSerial, Serial8, MIDI);

void midiInit() {
    MIDI.begin(MIDI_CHANNEL_OMNI);
}

void midiRead(int channel) {
    while (MIDI.read(channel));
    while (usbMIDI.read(channel));
}

void midiSendNoteOn(uint8_t note, uint8_t velocity, uint8_t channel) {
    debugprintf("MIDI sendNoteOn %x %x %x\n", note, velocity, channel);
    MIDI.sendNoteOn(note, velocity, channel);
    usbMIDI.sendNoteOn(note, velocity, channel);
}

void midiSendNoteOff(uint8_t note, uint8_t velocity, uint8_t channel) {
    debugprintf("MIDI sendNoteOff %x %x %x\n", note, velocity, channel);
    MIDI.sendNoteOff(note, velocity, channel);
    usbMIDI.sendNoteOff(note, velocity, channel);
}

void midiSendClock() {
    debugprintf("MIDI sendClock\n");
    MIDI.sendClock();
    usbMIDI.sendClock();
}

void midiSetHandleNoteOn(void (*callback)(uint8_t channel, uint8_t note, uint8_t velocity)) {
    MIDI.setHandleNoteOn(callback);
    usbMIDI.setHandleNoteOn(callback);
}

void midiSetHandleNoteOff(void (*callback)(uint8_t channel, uint8_t note, uint8_t velocity)) {
    MIDI.setHandleNoteOff(callback);
    usbMIDI.setHandleNoteOff(callback);
}

void midiSetHandleControlChange(void (*callback)(uint8_t channel, uint8_t control, uint8_t value)) {
    MIDI.setHandleControlChange(callback);
    usbMIDI.setHandleControlChange(callback);
}

void midiSetHandleClock(void (*callback)(void)) {
    MIDI.setHandleClock(callback);
    usbMIDI.setHandleClock(callback);
}

void midiSetHandleStart(void (*callback)(void)) {
    MIDI.setHandleStart(callback);
    usbMIDI.setHandleStart(callback);
}

void midiSetHandleStop(void (*callback)(void)) {
    MIDI.setHandleStop(callback);
    usbMIDI.setHandleStop(callback);
}

void midiSetHandleContinue(void (*callback)(void)) {
    MIDI.setHandleContinue(callback);
    usbMIDI.setHandleContinue(callback);
}

// SYSEX: USB MIDI delivers long messages in chunks, which are collected here.
// DIN MIDI is limited to the MIDI library's 128 byte SysEx buffer.

#define SYSEX_BUFFER_SIZE 4096

static uint8_t sysexBuffer[SYSEX_BUFFER_SIZE];
static size_t sysexLength = 0;
static bool sysexOverflow = false;
static void (*sysexCallback)(const uint8_t* data, size_t length) = nullptr;

static void sysexAppend(const uint8_t* data, size_t length) {
    for (size_t i = 0; i < length; i++) {
        uint8_t b = data[i];
        if (b == 0xF0) {
            // start of a new message
            sysexLength = 0;
            sysexOverflow = false;
        } else if (b != 0xF7) {
            if (sysexLength < SYSEX_BUFFER_SIZE) {
                sysexBuffer[sysexLength++] = b;
            } else {
                sysexOverflow = true;
            }
        }
    }
}

static void sysexFinish() {
    if (sysexOverflow) {
        debugprintf("MIDI sysex too long, dropped\n");
    } else if (sysexCallback) {
        sysexCallback(sysexBuffer, sysexLength);
    }
    sysexLength = 0;
    sysexOverflow = false;
}

void midiSetHandleSysex(void (*callback)(const uint8_t* data, size_t length)) {
    sysexCallback = callback;
    usbMIDI.setHandleSystemExclusive([](const uint8_t* data, uint16_t length, bool complete) {
        sysexAppend(data, length);
        if (complete) {
            sysexFinish();
        }
    });
    MIDI.setHandleSystemExclusive([](byte* data, unsigned length) {
        sysexAppend(data, length);
        sysexFinish();
    });
}
