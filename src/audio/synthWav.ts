/**
 * Pure TypeScript 16-bit PCM WAV synthesizer for StayRescue — 5 original,
 * copyright-free luxury concierge telephone chimes played inline over Twilio
 * Conversation Relay via {"type": "play", "source": "..."}.
 */

const SAMPLE_RATE = 16000;

export type SfxName =
  | "handoff-chime"
  | "lock-ping"
  | "lock-open"
  | "booking-confirmed"
  | "pin-error";

function encodeWav(samples: Int16Array, sampleRate = SAMPLE_RATE): Buffer {
  const dataSize = samples.length * 2;
  const buffer = Buffer.alloc(44 + dataSize);

  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(dataSize, 40);

  for (let i = 0; i < samples.length; i += 1) {
    buffer.writeInt16LE(samples[i], 44 + i * 2);
  }
  return buffer;
}

/** 1. Warm luxury 2-note concierge transfer chime (0.75s — replaces hold music!) */
function buildHandoffChimeWav(): Buffer {
  const durationSec = 0.75;
  const total = Math.floor(SAMPLE_RATE * durationSec);
  const samples = new Int16Array(total);
  for (let i = 0; i < total; i += 1) {
    const t = i / SAMPLE_RATE;
    let s = 0;
    if (t >= 0.04 && t <= 0.4) {
      const l = t - 0.04;
      const env = Math.min(1, l / 0.02) * Math.exp(-l * 7);
      s += env * (0.24 * Math.sin(2 * Math.PI * 523.25 * t) + 0.1 * Math.sin(2 * Math.PI * 1046.5 * t));
    }
    if (t >= 0.24 && t <= 0.72) {
      const l = t - 0.24;
      const env = Math.min(1, l / 0.02) * Math.exp(-l * 5.5);
      s += env * (0.26 * Math.sin(2 * Math.PI * 659.25 * t) + 0.1 * Math.sin(2 * Math.PI * 1318.5 * t));
    }
    samples[i] = Math.round(Math.max(-1, Math.min(1, s)) * 32767);
  }
  return encodeWav(samples);
}

/** 2. Subtle smart-lock Wi-Fi telemetry diagnostic ping (0.65s) */
function buildLockPingWav(): Buffer {
  const durationSec = 0.65;
  const total = Math.floor(SAMPLE_RATE * durationSec);
  const samples = new Int16Array(total);
  for (let i = 0; i < total; i += 1) {
    const t = i / SAMPLE_RATE;
    let s = 0;
    if (t >= 0.04 && t <= 0.22) {
      const l = t - 0.04;
      s += Math.exp(-l * 14) * 0.24 * Math.sin(2 * Math.PI * 784 * t);
    }
    if (t >= 0.26 && t <= 0.52) {
      const l = t - 0.26;
      s += Math.exp(-l * 10) * 0.24 * Math.sin(2 * Math.PI * 1046.5 * t);
    }
    samples[i] = Math.round(Math.max(-1, Math.min(1, s)) * 32767);
  }
  return encodeWav(samples);
}

/** 3. Crisp smart-lock deadbolt release + bright emerald chime (0.9s) */
function buildLockOpenWav(): Buffer {
  const durationSec = 0.9;
  const total = Math.floor(SAMPLE_RATE * durationSec);
  const samples = new Int16Array(total);
  for (let i = 0; i < total; i += 1) {
    const t = i / SAMPLE_RATE;
    let s = 0;
    // Soft mechanical latch click (0.04 - 0.14s)
    if (t >= 0.04 && t <= 0.14) {
      const l = t - 0.04;
      s += Math.exp(-l * 55) * (0.3 * Math.sin(2 * Math.PI * 240 * l) + 0.2 * Math.sin(2 * Math.PI * 1200 * l));
    }
    // Bright C5 -> G5 confirmation chime (0.18 - 0.85s)
    if (t >= 0.18 && t <= 0.85) {
      const l = t - 0.18;
      const env = Math.min(1, l / 0.02) * Math.exp(-l * 4.5);
      const n1 = Math.sin(2 * Math.PI * 587.33 * t);
      const n2 = l > 0.12 ? Math.sin(2 * Math.PI * 880 * t) : 0;
      s += env * (0.2 * n1 + 0.22 * n2);
    }
    samples[i] = Math.round(Math.max(-1, Math.min(1, s)) * 32767);
  }
  return encodeWav(samples);
}

/** 4. Instant booking confirmed uplifting major triad chime (1.0s) */
function buildBookingConfirmedWav(): Buffer {
  const durationSec = 1.0;
  const total = Math.floor(SAMPLE_RATE * durationSec);
  const samples = new Int16Array(total);
  for (let i = 0; i < total; i += 1) {
    const t = i / SAMPLE_RATE;
    let s = 0;
    if (t >= 0.04 && t <= 0.96) {
      const l = t - 0.04;
      const env = Math.min(1, l / 0.025) * Math.exp(-l * 3.8);
      const c5 = Math.sin(2 * Math.PI * 523.25 * t);
      const e5 = l > 0.09 ? Math.sin(2 * Math.PI * 659.25 * t) : 0;
      const g5 = l > 0.18 ? Math.sin(2 * Math.PI * 783.99 * t) : 0;
      s += env * (0.18 * c5 + 0.18 * e5 + 0.2 * g5);
    }
    samples[i] = Math.round(Math.max(-1, Math.min(1, s)) * 32767);
  }
  return encodeWav(samples);
}

/** 5. Gentle two-tone invalid PIN prompt tone (0.55s) */
function buildPinErrorWav(): Buffer {
  const durationSec = 0.55;
  const total = Math.floor(SAMPLE_RATE * durationSec);
  const samples = new Int16Array(total);
  for (let i = 0; i < total; i += 1) {
    const t = i / SAMPLE_RATE;
    let s = 0;
    if (t >= 0.04 && t <= 0.22) {
      s += 0.2 * Math.sin(2 * Math.PI * 330 * t);
    } else if (t >= 0.26 && t <= 0.48) {
      s += 0.22 * Math.sin(2 * Math.PI * 261.63 * t);
    }
    samples[i] = Math.round(Math.max(-1, Math.min(1, s)) * 32767);
  }
  return encodeWav(samples);
}

export function buildAllSfxBuffers(): Record<SfxName, Buffer> {
  return {
    "handoff-chime": buildHandoffChimeWav(),
    "lock-ping": buildLockPingWav(),
    "lock-open": buildLockOpenWav(),
    "booking-confirmed": buildBookingConfirmedWav(),
    "pin-error": buildPinErrorWav(),
  };
}
