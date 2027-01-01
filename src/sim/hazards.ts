import { Vector3 } from 'three';
import { FAN, SPRAY } from './tuning';
import { clamp, smoothstep, type Rng } from './math';
import type { SimEvent, World } from './types';

export interface Cloud {
  readonly pos: Vector3;
  readonly vel: Vector3;
  age: number;
  /** Varies the look, 0 to 1. */
  readonly seed: number;
}
const to = new Vector3();

export const cloudSize = (c: Cloud) => SPRAY.size * (0.2 + 0.8 * smoothstep(0, 1.8, c.age));
/** 0 to 1. Clouds thin out before they vanish. */
export const cloudDensity = (c: Cloud) =>
  smoothstep(0, 0.25, c.age) * smoothstep(SPRAY.life, SPRAY.life - 2.5, c.age);

/** A machine that puffs bug spray towards the insect. */
export class Sprayer {
  readonly clouds: Cloud[] = [];
  /** Seconds until the next puff. */
  wait = 0;
  private left = 0;
  private gap = 0;
  private readonly aim = new Vector3();

  constructor(
    private readonly world: World,
    private readonly rng: Rng,
  ) {}

  /** `every` is the time between puffs, or 0 when the machine is off. */
  step(dt: number, every: number, insect: Vector3, events: SimEvent[]) {
    for (const c of this.clouds) {
      c.age += dt;
      c.pos.addScaledVector(c.vel, dt);
      c.vel.multiplyScalar(Math.exp(-dt / SPRAY.drag));
      this.world.collide(c.pos, 0.15);
    }
    while (this.clouds.length && this.clouds[0].age > SPRAY.life) this.clouds.shift();
    if (!every) {
      this.wait = this.left = 0;
      return;
    }
    if (this.wait === 0) this.wait = every * 0.7;
    const before = this.wait;
    this.wait -= dt;
    if (before > SPRAY.warn && this.wait <= SPRAY.warn) {
      this.aim.copy(insect);
      events.push({ type: 'beep' });
    }
    if (this.wait <= 0) {
      this.wait = every;
      this.left = SPRAY.puffs;
      this.gap = 0;
      events.push({ type: 'spray' });
    }
    if (this.left > 0 && (this.gap -= dt) <= 0) {
      this.left--;
      this.gap = 0.16;
      this.puff();
    }
  }

  private puff() {
    const r = () => this.rng.range(-0.22, 0.22);
    to.copy(this.aim).sub(this.world.sprayer);
    const d = clamp(to.length(), 0.5, SPRAY.range);
    to.setLength(d).add(new Vector3(r(), r(), r()));
    this.clouds.push({
      pos: this.world.sprayer.clone(),
      vel: to.clone().divideScalar(SPRAY.drag),
      age: 0,
      seed: this.rng.next(),
    });
  }

  /** How thick the spray is at a point, 0 to 1. */
  at(p: Vector3) {
    let most = 0;
    for (const c of this.clouds)
      if (p.distanceTo(c.pos) < cloudSize(c) * 0.85) most = Math.max(most, cloudDensity(c));
    return most;
  }
}

/** A fan that turns from side to side. */
export class Fan {
  readonly dir = new Vector3();
  on = false;
  /** Current direction, as a turn about the vertical axis. */
  turn = 0;
  private time = 0;

  constructor(private readonly world: World) {
    this.step(0);
  }
  step(dt: number) {
    if (this.on) this.time += dt;
    const { turn } = this.world.fan;
    this.turn = turn + FAN.swing * Math.sin(this.time * FAN.pace);
    this.dir.set(Math.sin(this.turn), 0.02, Math.cos(this.turn)).normalize();
  }
  /** Strength of the wind at a point, 0 to 1. Furniture shelters from it. */
  at(p: Vector3) {
    if (!this.on) return 0;
    to.copy(p).sub(this.world.fan.pos);
    const far = to.length(),
      along = to.dot(this.dir);
    if (along < 0.05 || along > FAN.range) return 0;
    const off = Math.sqrt(Math.max(0, far * far - along * along)),
      edge = FAN.radius + along * FAN.spread,
      wind = smoothstep(edge, edge * 0.45, off) * (1 - (along / FAN.range) ** 2);
    if (wind < 0.01) return 0;
    return this.world.trace(this.world.fan.pos, to.divideScalar(far), far) < far - 0.05 ? 0 : wind;
  }
}
