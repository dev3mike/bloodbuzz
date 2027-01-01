import type { Game } from './game';
import type { HostId, Zone } from './types';

export type Light = 'evening' | 'night' | 'morning';

/** What is going on in the room. Endless nights change it every hour. */
export interface Rules {
  light: Light;
  /** The family sleeps until somebody wakes. */
  asleep?: boolean;
  /** Seconds between puffs of bug spray. */
  spray?: number;
  fan?: boolean;
  /** Seconds between moves of the cat, which only moves unseen. */
  prowl?: number;
  /** Multiplies how quickly people hear and feel. */
  senses?: number;
  /** Multiplies the reach of the zapper. */
  zapper?: number;
}

export interface Order {
  host: HostId;
  zones: Zone[];
  text: string;
}
export type Goal =
  | { kind: 'drink' }
  | { kind: 'taste'; hosts: HostId[] }
  | { kind: 'menu'; orders: Order[] }
  | { kind: 'nest'; clutches: number; cost: number }
  | { kind: 'last' };

export interface Star {
  text: string;
  met(g: Game): boolean;
}
export interface Level {
  id: string;
  chapter: string;
  name: string;
  brief: string;
  rules: Rules;
  goal: Goal;
  /** Blood needed to leave, in milligrams. */
  need: number;
  lives: number;
  /** Seconds until the window is shut. */
  time?: number;
  /** The first bite goes unnoticed for a while. */
  lesson?: boolean;
  hours?: Rules[];
  stars: [Star, Star, Star];
}

const out: Star = { text: 'Get out alive', met: g => g.phase === 'won' },
  unhurt: Star = { text: 'Never get hit', met: g => g.lives === g.level.lives },
  quiet: Star = { text: 'Wake nobody', met: g => g.woken === 0 },
  within = (s: number): Star => ({ text: `Finish within ${s} seconds`, met: g => g.time <= s }),
  chain = (n: number): Star => ({ text: `Reach a chain of ${n}`, met: g => g.bestChain >= n }),
  hours = (n: number): Star => ({ text: `Last ${n} hours`, met: g => g.hour >= n });
const FAMILY: HostId[] = ['grandpa', 'teen', 'dad', 'mom'];

export const LEVELS: Level[] = [
  {
    id: 'first',
    chapter: 'Evening',
    name: 'First Night',
    brief: 'A torn screen, a warm room, a family of four. Drink 4 mg and slip back out.',
    rules: { light: 'evening' },
    goal: { kind: 'drink' },
    need: 4,
    lives: 3,
    lesson: true,
    stars: [out, unhurt, chain(4)],
  },
  {
    id: 'dinner',
    chapter: 'Evening',
    name: 'Family Dinner',
    brief: 'One kind of blood is dull. Taste all four of them before you go.',
    rules: { light: 'evening' },
    goal: { kind: 'taste', hosts: FAMILY },
    need: 3,
    lives: 3,
    stars: [
      out,
      { text: 'Dodge two hands at the last moment', met: g => g.wings >= 2 },
      { text: 'Carry 6 mg', met: g => g.best >= 6 },
    ],
  },
  {
    id: 'spray',
    chapter: 'Evening',
    name: 'Bug Spray',
    brief: 'Dad bought a machine. When it beeps, be somewhere else.',
    rules: { light: 'evening', spray: 8 },
    goal: { kind: 'drink' },
    need: 5,
    lives: 3,
    stars: [out, { text: 'Never breathe the spray', met: g => !g.breathed }, within(90)],
  },
  {
    id: 'dark',
    chapter: 'Night',
    name: 'Lights Out',
    brief: 'They fell asleep by the TV. Drink softly. If one wakes, the lamps go on.',
    rules: { light: 'night', asleep: true },
    goal: { kind: 'drink' },
    need: 5,
    lives: 3,
    stars: [out, quiet, { text: 'Bite an eyelid', met: g => g.zonesBitten.has('eyelid') }],
  },
  {
    id: 'water',
    chapter: 'Night',
    name: 'Still Water',
    brief: 'Blood is for eggs, and eggs need water. Three glasses stand about the room.',
    rules: { light: 'night', asleep: true },
    goal: { kind: 'nest', clutches: 3, cost: 1.6 },
    need: 0,
    lives: 3,
    stars: [out, unhurt, within(120)],
  },
  {
    id: 'cat',
    chapter: 'Night',
    name: 'The Cat’s Hour',
    brief: 'Everyone sleeps but the cat. It creeps closer, but never while you watch it.',
    rules: { light: 'night', asleep: true, prowl: 5 },
    goal: { kind: 'drink' },
    need: 6,
    lives: 3,
    stars: [
      out,
      { text: 'Never let the cat swing', met: g => g.pawed === 0 },
      { text: 'Taste all four', met: g => FAMILY.every(h => g.victims.has(h)) },
    ],
  },
  {
    id: 'breakfast',
    chapter: 'Morning',
    name: 'Before Breakfast',
    brief: 'The sun is up, and Mom is about to shut the window. Be quick.',
    rules: { light: 'morning' },
    goal: { kind: 'drink' },
    need: 5,
    lives: 3,
    time: 75,
    stars: [out, { text: 'Leave with 25 seconds to spare', met: g => g.timeLeft >= 25 }, chain(6)],
  },
  {
    id: 'air',
    chapter: 'Morning',
    name: 'Fresh Air',
    brief: 'The fan throws you about, but nobody can hear you in the wind.',
    rules: { light: 'morning', fan: true, senses: 1.15 },
    goal: { kind: 'drink' },
    need: 6,
    lives: 3,
    stars: [out, { text: 'Ride the wind three times', met: g => g.rides >= 3 }, unhurt],
  },
  {
    id: 'picky',
    chapter: 'Morning',
    name: 'Picky Eater',
    brief: 'Today only the finest cuts will do. Bite exactly what you crave.',
    rules: { light: 'morning' },
    goal: {
      kind: 'menu',
      orders: [
        { host: 'mom', zones: ['leg', 'foot'], text: 'Mom’s leg' },
        { host: 'grandpa', zones: ['hand'], text: 'Grandpa’s hand' },
        { host: 'teen', zones: ['neck'], text: 'Leo’s neck' },
        { host: 'mom', zones: ['ear'], text: 'Mom’s ear' },
        { host: 'dad', zones: ['nose'], text: 'Dad’s nose' },
      ],
    },
    need: 3,
    lives: 3,
    stars: [out, { text: 'Bite nothing else', met: g => g.bites <= g.served }, within(120)],
  },
  {
    id: 'last',
    chapter: 'The end',
    name: 'Last Night of Summer',
    brief: 'Spray, fan, and a family that knows your sound. Leave with 8 mg, on two lives.',
    rules: { light: 'evening', spray: 11, fan: true, senses: 1.2, zapper: 1.2 },
    goal: { kind: 'drink' },
    need: 8,
    lives: 2,
    stars: [out, unhurt, { text: 'Fill up completely', met: g => g.best >= 8.95 }],
  },
  {
    id: 'endless',
    chapter: 'The end',
    name: 'All Night Long',
    brief: 'No way out, and you are always hungry. Every hour brings something new. Last as long as you can.',
    rules: { light: 'evening' },
    goal: { kind: 'last' },
    need: Infinity,
    lives: 3,
    hours: [
      { light: 'evening' },
      { light: 'evening', spray: 10 },
      { light: 'night', asleep: true, prowl: 6 },
      { light: 'evening', fan: true },
      { light: 'night', asleep: true, zapper: 1.4 },
      { light: 'morning', fan: true, spray: 9 },
    ],
    stars: [hours(2), hours(4), hours(6)],
  },
];

/** Which of the three stars a finished game earned. */
export const starsOf = (g: Game) => {
  const ended = g.level.goal.kind === 'last' || g.phase === 'won';
  return g.level.stars.map(s => ended && s.met(g));
};
