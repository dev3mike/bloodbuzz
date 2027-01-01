import { Vector3 } from 'three';
import { HOSTS, SLEEP, STRIKE } from './tuning';
import { clamp } from './math';
import type { HostBody, HostId, HostPose, Mood } from './types';

const SEARCH_TIME = 4.5;

/** Awareness and mood of one person or animal. Contains no geometry. */
export class HostMind {
  readonly id: HostId;
  readonly body: HostBody;
  suspicion = 0;
  mood: Mood = 'relaxed';
  bites = 0;
  asleep = false;
  private stirred = false;
  private timer = 0;
  readonly pose: HostPose;

  constructor(body: HostBody) {
    this.id = body.id;
    this.body = body;
    this.pose = { mood: 'relaxed', suspicion: 0, attention: new Vector3(), asleep: false, strike: null };
    body.head(this.pose.attention);
  }

  get traits() {
    return HOSTS[this.id];
  }
  get busy() {
    return this.mood === 'striking';
  }

  alarm(amount: number) {
    if (!this.busy) this.suspicion = clamp(this.suspicion + amount, 0, 1);
  }

  /** Hearing. `loud` grows with the blood carried. */
  listen(dt: number, distance: number, moving: number, loud: number) {
    const t = this.traits;
    if (this.busy) return;
    if (distance < t.hearRange) {
      const close = 1 - distance / t.hearRange;
      const alert = this.asleep ? SLEEP.hear : this.mood === 'searching' ? 1.8 : 1;
      this.suspicion = clamp(
        this.suspicion + t.hear * close * (0.35 + 0.65 * moving) * loud * alert * dt,
        0,
        1,
      );
    } else {
      const hidden = distance > 1.5 ? 1.8 : 1;
      this.suspicion = Math.max(0, this.suspicion - t.calm * hidden * dt);
    }
  }

  sleep() {
    this.asleep = true;
    this.mood = 'relaxed';
    this.suspicion = 0;
  }
  /** Wakes up, either looking for the insect or unaware of it. */
  wake(searching: boolean) {
    this.asleep = false;
    if (searching) this.endStrike();
  }
  /** True once each time a sleeper comes close to waking. */
  stirs() {
    const was = this.stirred;
    this.stirred = this.asleep && this.suspicion > (was ? SLEEP.stir - 0.2 : SLEEP.stir);
    return this.stirred && !was;
  }

  beginStrike() {
    this.mood = 'striking';
  }

  endStrike() {
    this.mood = 'searching';
    this.timer = SEARCH_TIME;
    this.suspicion = 0.45;
    this.pose.strike = null;
  }

  /** Advances the mood. Returns the new mood if it changed. */
  think(dt: number, insect: Vector3): Mood | null {
    const old = this.mood;
    this.timer = Math.max(0, this.timer - dt);
    if (this.asleep) this.mood = 'relaxed';
    else if (this.mood === 'relaxed' && this.suspicion > 0.35) this.mood = 'suspicious';
    else if (this.mood === 'suspicious' && this.suspicion < 0.2) this.mood = 'relaxed';
    else if (this.mood === 'searching' && this.timer === 0) {
      this.mood = 'settling';
      this.timer = 3;
    } else if (this.mood === 'settling') {
      if (this.suspicion > 0.6) this.mood = 'suspicious';
      else if (this.timer === 0) this.mood = this.suspicion > 0.35 ? 'suspicious' : 'relaxed';
    }
    this.pose.mood = this.mood;
    this.pose.suspicion = this.suspicion;
    this.pose.asleep = this.asleep;
    this.pose.attention.copy(insect);
    return this.mood === old ? null : this.mood;
  }
}

/** Base warning time, before the person and the bite spot are applied. */
export const warningTime = (strikesSoFar: number, reaction: number, zoneWarn: number) =>
  Math.max(
    STRIKE.warnMin,
    Math.max(STRIKE.warnMin, STRIKE.warnStart - STRIKE.warnStep * strikesSoFar) * reaction * zoneWarn,
  );
