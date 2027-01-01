import type { HostId, Zone } from './types';

/** Gameplay constants, in metres, seconds and milligrams. */
export const FLIGHT = {
  radius: 0.012,
  speed: 1.9,
  climb: 1.6,
  accelTime: 0.12,
  stopTime: 0.16,
  lookTime: 0.045,
  nearSurface: 0.03,
  farSurface: 0.45,
  nearFactor: 0.42,
  heavySpeed: 0.22,
  heavyLook: 0.55,
  dashSpeed: 4.6,
  dashTime: 0.26,
  dashCooldown: 0.85,
  /** Extra speed that builds up while flying on without stopping. */
  rushSpeed: 0.45,
  rushTime: 0.55,
  rushFade: 0.18,
  maxPitch: 1.45,
};

export const BITE = {
  reach: 0.25,
  landTime: 0.42,
  pierceTime: 0.55,
  rate: 0.5,
  capacity: 9,
  beat: 1.05,
  beatWindow: 0.14,
  rhythmBonus: 0.12,
  firstBiteSafe: 6,
};

/** Aim assist: how far, how wide (radians) and how far off centre (metres) skin is picked up. */
export const LOCK = {
  range: 4,
  spread: 0.13,
  tapSpread: 0.1,
  width: 0.22,
  every: 6,
};

/** Flying to a chosen spot. */
export const COURSE = {
  range: 9,
  stopShort: 0.3,
  turnTime: 0.16,
  brake: 0.7,
  stuckTime: 0.6,
  /** Look input, in radians, that takes back control. */
  breakLook: 0.4,
};

export const STRIKE = {
  warnStart: 0.9,
  warnStep: 0.05,
  warnMin: 0.45,
  white: 0.15,
  hitRadius: 0.085,
  follow: 0.1,
  wingBonus: 0.3,
};

/** Rewards for daring flying. Each one extends a chain, which multiplies the points. */
export const THRILL = {
  keep: 6,
  most: 9,
  skimGap: 0.13,
  skimSpeed: 1.7,
  skimTime: 0.28,
  skimsPerPass: 3,
  earGap: 0.3,
  earSpeed: 1.3,
  earWait: 6,
  rideWind: 0.35,
  rideSpeed: 2,
  rideTime: 0.45,
  rideWait: 4,
  points: { skim: 10, ear: 25, sip: 10, bite: 20, wing: 40, ride: 30 },
};
export type Thrill = keyof typeof THRILL.points;

/** How full the insect is, by blood carried. */
export const STAGES = [
  { at: 0, name: 'Parched' },
  { at: 0.4, name: 'Sipping' },
  { at: 1.8, name: 'Rosy' },
  { at: 4, name: 'Glowing' },
  { at: 6, name: 'Plump' },
  { at: 7.5, name: 'Brimming' },
] as const;

/** Multipliers. rate: blood flow. notice: how quickly the bite is felt. warn: warning time. */
export const ZONES: Record<Zone, { label: string; rate: number; notice: number; warn: number }> = {
  eyelid: { label: 'Eyelid', rate: 1.8, notice: 1.7, warn: 0.8 },
  ear: { label: 'Ear', rate: 1.5, notice: 1.5, warn: 0.85 },
  nose: { label: 'Nose', rate: 1.45, notice: 1.55, warn: 0.85 },
  face: { label: 'Cheek', rate: 1.2, notice: 1.25, warn: 0.95 },
  neck: { label: 'Neck', rate: 1.25, notice: 1.1, warn: 1 },
  hand: { label: 'Hand', rate: 1, notice: 1, warn: 1 },
  arm: { label: 'Arm', rate: 1, notice: 0.85, warn: 1.1 },
  leg: { label: 'Leg', rate: 0.95, notice: 0.75, warn: 1.15 },
  foot: { label: 'Foot', rate: 0.9, notice: 0.9, warn: 1.15 },
  body: { label: 'Skin', rate: 1, notice: 1, warn: 1 },
};

/** feel: suspicion per second while bitten. hear: per second at close range. calm: loss per second. */
export const HOSTS: Record<
  HostId,
  {
    name: string;
    feel: number;
    hear: number;
    hearRange: number;
    calm: number;
    reaction: number;
    radius: number;
    shouts: boolean;
    airSwat: boolean;
  }
> = {
  grandpa: {
    name: 'Grandpa',
    feel: 0.17,
    hear: 0.09,
    hearRange: 0.35,
    calm: 0.1,
    reaction: 1.25,
    radius: 1,
    shouts: false,
    airSwat: true,
  },
  teen: {
    name: 'Leo',
    feel: 0.19,
    hear: 0.07,
    hearRange: 0.3,
    calm: 0.12,
    reaction: 0.78,
    radius: 0.9,
    shouts: false,
    airSwat: true,
  },
  dad: {
    name: 'Dad',
    feel: 0.25,
    hear: 0.17,
    hearRange: 0.45,
    calm: 0.08,
    reaction: 1,
    radius: 1.3,
    shouts: false,
    airSwat: true,
  },
  mom: {
    name: 'Mom',
    feel: 0.29,
    hear: 0.24,
    hearRange: 0.65,
    calm: 0.06,
    reaction: 0.92,
    radius: 1,
    shouts: true,
    airSwat: true,
  },
  dog: {
    name: 'the dog',
    feel: 0.34,
    hear: 0,
    hearRange: 0,
    calm: 0.05,
    reaction: 1,
    radius: 1,
    shouts: false,
    airSwat: false,
  },
  cat: {
    name: 'the cat',
    feel: 1,
    hear: 0.75,
    hearRange: 0.75,
    calm: 0.3,
    reaction: 0.85,
    radius: 0.85,
    shouts: false,
    airSwat: true,
  },
};

/** Sleepers hear and feel less. When one wakes, the lamps stay on for a while. */
export const SLEEP = { hear: 0.45, feel: 0.6, lit: 11, stir: 0.6 };
/** Blood from one body that counts as a taste. */
export const TASTE = 0.5;
export const SPRAY = {
  warn: 1.1,
  puffs: 3,
  size: 0.62,
  life: 8.5,
  drag: 0.8,
  range: 3.8,
  /** Seconds in the spray until it kills, and to recover from that. */
  kill: 2.4,
  recover: 3.2,
};
export const FAN = {
  range: 5,
  radius: 0.2,
  spread: 0.24,
  swing: 0.85,
  pace: 0.42,
  push: 13,
  /** How much the wind hides the sound of wings. */
  hush: 0.85,
  kill: 0.15,
};
/** Hovering over water to lay eggs. */
export const NEST = { reach: 0.17, time: 1.6, aim: 0.16 };
/** The cat moves between its places, and strikes a feeding insect after `pounce` seconds. Never within sight. */
export const PROWL = { nearest: 0.3, view: 0.4, pounce: 2.2 };
/** An endless night: length of an hour, blood used per second, and how much hunger and senses grow each hour. */
export const ENDLESS = { hour: 40, start: 3, hunger: 0.085, hungrier: 0.3, harder: 0.1 };

export const ZAPPER = { pullRange: 1.15, pull: 2.1, kill: 0.085 };
