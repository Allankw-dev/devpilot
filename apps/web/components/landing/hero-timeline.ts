/** When each part of the hero scene moves, in seconds from its start. Pure, so it can be tested without a graphics card. */
export const CHANGE_AT = 0.7;
const FILES_AT = 1.15;
const FILE_EVERY = 0.14;
const PULSES_AT = 2;
const PULSE_EVERY = 0.13;
const PULSE_TIME = 0.6;
const FINDING_AT = 3;
export const SCENE_TIME = 4.3;
export const REPLAY_TIME = PULSE_TIME + 3 * PULSE_EVERY + 0.9;

/** A spring's place on its way from 0 to 1, `time` seconds after it was let go. One clear overshoot, then it settles. */
export function spring(time: number, speed = 9, damping = 0.6): number {
  if (time <= 0) return 0;
  const swing = speed * Math.sqrt(1 - damping ** 2);
  return 1 - Math.exp(-damping * speed * time) * (Math.cos(swing * time) + ((damping * speed) / swing) * Math.sin(swing * time));
}

const between = (value: number) => Math.min(1, Math.max(0, value));
const easeInOut = (value: number) => value * value * (3 - 2 * value);

export interface FileMoment {
  /** 0 hidden behind the changed file, 1 in its own place. */
  out: number;
  /** How much of its thread is drawn. */
  thread: number;
  /** The pulse's place on the thread, or null when there is none. */
  pulse: number | null;
  /** How strongly its import is lit. */
  lit: number;
  /** A push when the pulse arrives; swings around 0. */
  push: number;
}

export interface Moment {
  settled: number;
  change: number;
  finding: number;
  files: FileMoment[];
}

function file(index: number, time: number, pulseTime: number, replay: boolean): FileMoment {
  const start = FILES_AT + index * FILE_EVERY;
  const sent = pulseTime - index * PULSE_EVERY;
  const arrived = sent - PULSE_TIME;
  const flash = arrived > 0 ? Math.exp(-4 * arrived) : 0;
  return {
    out: spring(time - start, 7.5, 0.62),
    thread: easeInOut(between((time - start - 0.1) / 0.55)),
    pulse: sent > 0 && arrived < 0 ? easeInOut(sent / PULSE_TIME) : null,
    lit: Math.max(replay || arrived > 0 ? 0.55 : 0, flash),
    push: arrived > 0 ? Math.exp(-5 * arrived) * Math.sin(13 * arrived) : 0,
  };
}

/** The scene `time` seconds after it started. `replay` is the time since the pulses were sent again, if they were. */
export function momentAt(time: number, count: number, replay: number | null = null): Moment {
  return {
    settled: spring(time, 6, 0.7),
    change: spring(time - CHANGE_AT, 11, 0.55),
    finding: spring(time - FINDING_AT, 8, 0.55),
    files: Array.from({ length: count }, (_, i) => file(i, time, replay ?? time - PULSES_AT, replay !== null)),
  };
}
