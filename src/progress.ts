import { LEVELS, type Level } from './sim/levels';

const KEY = 'bloodbuzz.progress';
interface Entry {
  stars: boolean[];
  score: number;
}

/** Stars and best scores, kept in the browser. */
export class Progress {
  private readonly saved: Record<string, Entry> = read();

  stars(l: Level) {
    return this.saved[l.id]?.stars ?? [false, false, false];
  }
  best(l: Level) {
    return this.saved[l.id]?.score ?? 0;
  }
  done(l: Level) {
    return this.stars(l)[0];
  }
  get total() {
    return LEVELS.reduce((n, l) => n + this.stars(l).filter(Boolean).length, 0);
  }
  get started() {
    return Object.keys(this.saved).length > 0;
  }
  /** Winning a level opens the next two, so one hard level never blocks the way. */
  open(l: Level) {
    const i = LEVELS.indexOf(l);
    return i === 0 || LEVELS.slice(Math.max(0, i - 2), i).some(x => this.done(x));
  }
  /** The first open level that is not finished. */
  get next() {
    return LEVELS.find(l => this.open(l) && !this.done(l)) ?? LEVELS[LEVELS.length - 1];
  }
  /** Adds a result. Returns the stars earned for the first time, and whether the score is a record. */
  add(l: Level, stars: boolean[], score: number) {
    const before = this.stars(l),
      record = score > this.best(l);
    this.saved[l.id] = {
      stars: before.map((s, i) => s || stars[i]),
      score: Math.max(score, this.best(l)),
    };
    try {
      localStorage.setItem(KEY, JSON.stringify(this.saved));
    } catch {
      // Private windows may refuse storage. The stars then last until the page closes.
    }
    return { fresh: stars.map((s, i) => s && !before[i]), record };
  }
}

function read(): Record<string, Entry> {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}');
  } catch {
    return {};
  }
}
