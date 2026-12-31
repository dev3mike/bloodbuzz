import { Vector3 } from 'three';
import {
  BITE,
  COURSE,
  FLIGHT,
  HOSTS,
  LEVELS,
  LIVES,
  LOCK,
  STRIKE,
  THRILL,
  ZAPPER,
  ZONES,
  type Thrill,
} from './tuning';
import { Flight } from './flight';
import { HostMind, warningTime } from './host';
import { Rng, clamp, ease, lerp, smoothstep } from './math';
import type { HostId, Input, SimEvent, SkinHit, StrikePose, World, Zone } from './types';

export type Phase = 'entering' | 'flying' | 'landing' | 'feeding' | 'down' | 'won' | 'lost';

const ENTER_TIME = 2.4,
  DOWN_TIME = 1.9,
  SAFE_TIME = 2,
  FOLLOW_THROUGH = 0.42;
/** Eye height above the skin after landing. */
export const PERCH = 0.0125;

interface Strike {
  striker: HostMind;
  victim: HostMind | null;
  pose: StrikePose;
  whiteSent: boolean;
  landed: boolean;
  dodged: boolean;
}
interface Bite {
  hit: SkinHit;
  mind: HostMind;
  gained: number;
  time: number;
  beat: number;
  streak: number;
  pierced: boolean;
  /** Steering was released since landing, so steering again takes off. */
  rested: boolean;
}
/** A spot the insect flies to by itself. */
interface Course {
  point: Vector3;
  hit: SkinHit | null;
  best: number;
  stuck: number;
  looked: number;
}

const dir = new Vector3(),
  tmp = new Vector3(),
  pull = new Vector3(),
  side = new Vector3(),
  up = new Vector3(),
  ray = new Vector3(),
  way = new Vector3();

/** Game rules, without graphics or sound. Deterministic for a given seed and inputs. */
export class Game {
  readonly flight = new Flight();
  readonly minds: HostMind[];
  readonly rng: Rng;
  phase: Phase = 'entering';
  phaseTime = 0;
  time = 0;
  blood = 0;
  best = 0;
  lives = LIVES;
  level = 0;
  bites = 0;
  wings = 0;
  rhythm = 0;
  bestStreak = 0;
  style = 0;
  chain = 0;
  bestChain = 0;
  /** Seconds until the chain ends. */
  chainLeft = 0;
  strikes = 0;
  readonly victims = new Set<HostId>();
  readonly zonesBitten = new Set<Zone>();
  target: SkinHit | null = null;
  bite: Bite | null = null;
  course: Course | null = null;
  strike: Strike | null = null;
  events: SimEvent[] = [];
  /** Remaining slow motion, in game seconds. */
  slow = 0;
  zapPull = 0;
  private safe = 0;
  private drinkHeld = false;
  private dashHeld = false;
  /** The button was released since the last bite, so holding it flies on to the next one. */
  private ready = true;
  private nagWait = 0;
  private scanWait = 0;
  private skimmed = 0;
  private skims = 0;
  private readonly earWait = new Map<HostId, number>();
  private landFrom = new Vector3();
  private landYaw = 0;
  private landPitch = 0;
  private perchPitch = 0;
  private perchYaw = 0;

  constructor(
    readonly world: World,
    seed = 1,
  ) {
    this.rng = new Rng(seed);
    this.minds = world.hosts.map(h => new HostMind(h));
    this.flight.place(tmp.copy(world.entry), world.entryYaw);
  }

  get timeScale() {
    return this.slow > 0 ? 0.22 : 1;
  }
  get load() {
    return clamp(this.blood / BITE.capacity, 0, 1);
  }
  get canLeave() {
    return this.blood >= BITE.need;
  }
  get over() {
    return this.phase === 'won' || this.phase === 'lost';
  }
  get beatPhase() {
    return this.bite ? (this.bite.beat % BITE.beat) / BITE.beat : 0;
  }
  mind(id: HostId) {
    return this.minds.find(m => m.id === id)!;
  }

  score() {
    return Math.round(
      this.style +
        this.blood * 100 +
        this.wings * 150 +
        this.rhythm * 25 +
        this.victims.size * 100 +
        this.zonesBitten.size * 40 +
        (this.phase === 'won' ? this.lives * 200 : 0),
    );
  }

  step(dt: number, input: Input) {
    this.time += dt;
    this.phaseTime += dt;
    this.slow = Math.max(0, this.slow - dt);
    this.safe = Math.max(0, this.safe - dt);
    this.nagWait = Math.max(0, this.nagWait - dt);
    if (this.phase !== 'feeding') this.chainLeft = Math.max(0, this.chainLeft - dt);
    if (this.chainLeft === 0) this.chain = 0;
    const drinkPressed = input.drink && !this.drinkHeld;
    if (!input.drink) this.ready = true;
    const dashPressed = input.dash && !this.dashHeld;
    this.drinkHeld = input.drink;
    this.dashHeld = input.dash;

    switch (this.phase) {
      case 'entering':
        this.enter(dt, input);
        break;
      case 'flying':
        this.fly(dt, input, drinkPressed, dashPressed);
        break;
      case 'landing':
        this.land(dt, input, dashPressed);
        break;
      case 'feeding':
        this.feed(dt, input, drinkPressed, dashPressed);
        break;
      case 'down':
        if (this.phaseTime > DOWN_TIME) this.respawn();
        break;
    }
    this.updateMinds(dt);
    this.updateStrike(dt);
    for (const m of this.minds) m.body.update(dt, m.pose);
    this.judgeStrike();
  }

  private go(phase: Phase) {
    this.phase = phase;
    this.phaseTime = 0;
  }

  // Arriving

  private enter(dt: number, input: Input) {
    const f = this.flight,
      t = clamp(this.phaseTime / ENTER_TIME, 0, 1);
    f.look(dt, input, 0);
    dir.set(-Math.sin(this.world.entryYaw), 0, -Math.cos(this.world.entryYaw));
    const speed = 0.5 * smoothstep(0, 0.35, t) + 0.35 * smoothstep(0.4, 1, t);
    f.vel.copy(dir).multiplyScalar(speed);
    f.pos.addScaledVector(f.vel, dt);
    if (t >= 1) {
      this.go('flying');
      this.events.push({ type: 'entered' });
    }
  }

  // Flying

  private fly(dt: number, input: Input, drinkPressed: boolean, dashPressed: boolean) {
    const f = this.flight;
    f.look(dt, input, this.load);
    if (input.tap && this.threatened) {
      if (f.dash(input.tap)) this.onDash();
    } else if (input.tap) this.flyTo(input.tap);
    if (this.course && (dashPressed || this.takesOver(dt, input, this.course))) this.course = null;
    if (dashPressed) {
      if (f.intent(input, dir).lengthSq() < 0.01) f.forward(dir);
      if (f.dash(dir)) this.onDash();
    }
    this.zapForce();
    const held = input.drink && this.ready;
    if (held && !this.course) {
      f.forward(dir);
      if (this.target) this.setCourse(this.target.point, this.target);
      else if (drinkPressed && this.exitAhead(dir)) this.setCourse(this.exitPoint(way), null);
    }
    const along = this.course ? this.follow(dt, this.course) : null;
    if (this.phase !== 'flying') return;
    const steer = held && !along && input.moveZ === 0 ? { ...input, moveZ: 1 } : input;
    const bump = f.move(dt, steer, this.world, this.load, pull, along);
    if (bump > 0.5) this.events.push({ type: 'bump', speed: bump });
    f.clearance = this.clearanceAt(f.pos);

    if (f.pos.distanceTo(this.world.zapper) < ZAPPER.kill) return this.die('zap');
    this.checkExit();
    if (this.phase !== 'flying') return;

    this.dare(dt, bump > 0.5);
    this.updateTarget();
  }

  // Daring flying

  private thrill(kind: Thrill) {
    this.chain = Math.min(this.chain + 1, THRILL.most);
    this.bestChain = Math.max(this.bestChain, this.chain);
    this.chainLeft = THRILL.keep;
    const points = THRILL.points[kind] * this.chain;
    this.style += points;
    this.events.push({ type: 'thrill', kind, chain: this.chain, points });
  }

  /** Rewards skimming surfaces and buzzing past heads at speed. */
  private dare(dt: number, bumped: boolean) {
    const f = this.flight,
      speed = f.vel.length();
    if (f.clearance > THRILL.skimGap * 2) this.skims = 0;
    if (bumped || speed < THRILL.skimSpeed || f.clearance > THRILL.skimGap) this.skimmed = 0;
    else if (this.skims < THRILL.skimsPerPass && (this.skimmed += dt) >= THRILL.skimTime) {
      this.skimmed = 0;
      this.skims++;
      this.thrill('skim');
    }
    for (const m of this.minds) {
      const wait = Math.max(0, (this.earWait.get(m.id) ?? 0) - dt);
      this.earWait.set(m.id, wait);
      if (wait > 0 || speed < THRILL.earSpeed || m.body.head(tmp).distanceTo(f.pos) > THRILL.earGap) continue;
      this.earWait.set(m.id, THRILL.earWait);
      this.thrill('ear');
    }
  }

  // Aiming

  /** A strike is on its way to the insect. */
  private get threatened() {
    const s = this.strike;
    return !!s && !s.landed && (!s.victim || s.victim === this.bite?.mind);
  }

  private updateTarget() {
    const f = this.flight;
    if (this.course) {
      this.target = this.course.hit;
      this.scanWait = 0;
    } else if (--this.scanWait <= 0) {
      this.scanWait = LOCK.every;
      this.target = this.seek(f.forward(dir), LOCK.spread);
    }
    const t = this.target;
    if (!t) return;
    this.mind(t.anchor.host).body.resolve(t.anchor, t.point, t.normal);
    t.distance = t.point.distanceTo(f.pos);
  }

  /** Bare skin closest to a line of sight. Searches outwards in rings. */
  private seek(to: Vector3, spread: number): SkinHit | null {
    const from = this.flight.pos,
      axis = way.copy(to).normalize();
    side.set(-axis.z, 0, axis.x);
    if (side.lengthSq() < 1e-6) side.set(1, 0, 0);
    side.normalize();
    up.crossVectors(side, axis);
    for (let ring = 0; ring <= 3; ring++) {
      let found: SkinHit | null = null;
      for (let k = 0; k < (ring ? 8 : 1); k++) {
        const a = ((k + ring * 0.5) * Math.PI) / 4,
          r = (Math.tan(spread) * ring) / 3;
        ray
          .copy(axis)
          .addScaledVector(side, Math.cos(a) * r)
          .addScaledVector(up, Math.sin(a) * r)
          .normalize();
        for (const m of this.minds) {
          const hit = m.body.aim(from, ray, LOCK.range);
          if (!hit || (found && hit.distance >= found.distance)) continue;
          tmp.copy(hit.point).sub(from);
          if (tmp.addScaledVector(axis, -tmp.dot(axis)).length() > LOCK.width) continue;
          tmp.copy(hit.point).sub(from).normalize();
          if (this.world.trace(from, tmp, hit.distance) > hit.distance - 0.03) found = hit;
        }
      }
      if (found) return found;
    }
    return null;
  }

  // Flying to a chosen spot

  private flyTo(to: Vector3) {
    const from = this.flight.pos;
    if (this.exitAhead(to)) return this.setCourse(this.exitPoint(way), null);
    const hit = this.seek(to, LOCK.tapSpread);
    if (hit) return this.setCourse(hit.point, hit);
    const free = this.world.trace(from, to, COURSE.range) - COURSE.stopShort;
    if (free > 0.05) this.setCourse(way.copy(from).addScaledVector(to, free), null);
  }

  private setCourse(point: Vector3, hit: SkinHit | null) {
    this.course = { point: point.clone(), hit, best: Infinity, stuck: 0, looked: 0 };
  }

  private exitAhead(to: Vector3) {
    const w = this.world,
      f = this.flight,
      facing = to.dot(w.exitNormal);
    if (!this.canLeave || facing < 0.05) return false;
    const d = tmp.copy(w.exit).sub(f.pos).dot(w.exitNormal) / facing;
    return d > 0 && tmp.copy(f.pos).addScaledVector(to, d).distanceTo(w.exit) < w.exitRadius * 1.8;
  }
  private exitPoint(out: Vector3) {
    return out.copy(this.world.exit).addScaledVector(this.world.exitNormal, 0.3);
  }

  /** The player steers or looks away, which ends the automatic flight. */
  private takesOver(dt: number, input: Input, c: Course) {
    c.looked = c.looked * (1 - ease(dt, 0.4)) + Math.hypot(input.lookX, input.lookY);
    return (
      Math.abs(input.moveX) > 0.5 ||
      Math.abs(input.moveY) > 0.5 ||
      input.moveZ < -0.3 ||
      c.looked > COURSE.breakLook
    );
  }

  /** Direction to fly in, or null on arrival. */
  private follow(dt: number, c: Course) {
    const f = this.flight;
    if (c.hit) {
      this.mind(c.hit.anchor.host).body.resolve(c.hit.anchor, c.hit.point, c.hit.normal);
      c.point.copy(c.hit.point);
    }
    const far = way.copy(c.point).sub(f.pos).length();
    if (c.hit && far < BITE.reach && f.dashLeft === 0) {
      this.beginLanding(c.hit);
      return null;
    }
    if (far < c.best - 0.01) {
      c.best = far;
      c.stuck = 0;
    } else c.stuck += dt;
    if (far < 0.05 || c.stuck > COURSE.stuckTime) {
      this.course = null;
      return null;
    }
    way.divideScalar(far);
    f.turnTo(way, dt, COURSE.turnTime);
    // Brake for a soft arrival. The way out is taken at full speed.
    return way.multiplyScalar(clamp(far / COURSE.brake, 0.3, 1));
  }

  private clearanceAt(p: Vector3) {
    let c = this.world.clearance(p, FLIGHT.farSurface);
    for (const h of this.world.hosts) c = Math.min(c, h.distance(p, FLIGHT.farSurface));
    return c;
  }

  private zapForce() {
    pull.copy(this.world.zapper).sub(this.flight.pos);
    const d = pull.length();
    this.zapPull = d < ZAPPER.pullRange ? (1 - d / ZAPPER.pullRange) ** 2 : 0;
    pull.multiplyScalar(d > 0 ? (ZAPPER.pull * this.zapPull * 4) / d : 0);
  }

  private checkExit() {
    const w = this.world,
      f = this.flight;
    tmp.copy(f.pos).sub(w.exit);
    const out = tmp.dot(w.exitNormal);
    if (out < -0.02 || tmp.addScaledVector(w.exitNormal, -out).length() > w.exitRadius) return;
    if (this.canLeave) {
      this.go('won');
      this.events.push({ type: 'won' });
      return;
    }
    f.pos.addScaledVector(w.exitNormal, -0.02 - out);
    f.vel.addScaledVector(w.exitNormal, -Math.max(0, f.vel.dot(w.exitNormal)) - 0.5);
    f.dashLeft = 0;
    if (this.nagWait === 0) {
      this.nagWait = 4;
      this.events.push({ type: 'notyet', need: BITE.need - this.blood });
    }
  }

  // Landing and feeding

  private beginLanding(hit: SkinHit) {
    const f = this.flight;
    this.ready = false;
    this.course = null;
    this.bite = {
      hit,
      mind: this.mind(hit.anchor.host),
      gained: 0,
      time: 0,
      beat: 0,
      streak: 0,
      pierced: false,
      rested: false,
    };
    this.landFrom.copy(f.pos);
    this.landYaw = f.yaw;
    this.landPitch = f.pitch;
    this.perchAngles(hit.normal);
    this.go('landing');
  }

  /** Faces along the skin in the approach direction, tilted towards the needle. */
  private perchAngles(n: Vector3) {
    this.flight.forward(dir);
    side.copy(dir).addScaledVector(n, -dir.dot(n));
    if (side.lengthSq() < 0.02) side.set(0, 1, 0).addScaledVector(n, -n.y);
    if (side.lengthSq() < 0.02) side.set(1, 0, 0).addScaledVector(n, -n.x);
    side.normalize().addScaledVector(n, -0.62).normalize();
    this.perchPitch = Math.asin(clamp(side.y, -1, 1));
    this.perchYaw = Math.atan2(-side.x, -side.z);
    while (this.perchYaw - this.landYaw > Math.PI) this.perchYaw -= Math.PI * 2;
    while (this.perchYaw - this.landYaw < -Math.PI) this.perchYaw += Math.PI * 2;
  }

  private track(b: Bite) {
    b.mind.body.resolve(b.hit.anchor, b.hit.point, b.hit.normal);
    return tmp.copy(b.hit.point).addScaledVector(b.hit.normal, PERCH);
  }

  private land(dt: number, input: Input, dashPressed: boolean) {
    const b = this.bite!,
      f = this.flight;
    const t = clamp(this.phaseTime / BITE.landTime, 0, 1),
      k = t * t * (3 - 2 * t);
    const goal = this.track(b);
    f.vel.copy(f.pos);
    f.pos.lerpVectors(this.landFrom, goal, k);
    f.vel.subVectors(f.pos, f.vel).divideScalar(dt);
    f.face(lerp(this.landYaw, this.perchYaw, k), lerp(this.landPitch, this.perchPitch, k));
    f.clearance = lerp(f.clearance, 0, k);
    f.dashWait = Math.max(0, f.dashWait - dt);
    if (dashPressed || (input.tap && this.threatened)) return this.leave(input, true);
    if (this.takesOff(b, input)) return this.leave(input, false);
    if (t >= 1) {
      this.go('feeding');
      f.vel.set(0, 0, 0);
      this.events.push({ type: 'landed', host: b.mind.id, zone: b.hit.zone });
    }
  }

  private takesOff(b: Bite, input: Input) {
    const steer = Math.hypot(input.moveX, input.moveY, input.moveZ);
    if (steer < 0.2) b.rested = true;
    return b.rested && steer > 0.5;
  }

  private feed(dt: number, input: Input, drinkPressed: boolean, dashPressed: boolean) {
    const b = this.bite!,
      f = this.flight,
      zone = ZONES[b.hit.zone];
    f.pos.copy(this.track(b));
    f.dashWait = Math.max(0, f.dashWait - dt);
    b.time += dt;
    if (dashPressed || (input.tap && this.threatened)) return this.leave(input, true);
    if (this.takesOff(b, input)) return this.leave(input, false);

    if (!b.pierced && b.time >= BITE.pierceTime) {
      b.pierced = true;
      this.events.push({ type: 'pierced', host: b.mind.id });
    }
    const beatBefore = Math.floor(b.beat / BITE.beat);
    if (b.pierced) b.beat += dt;
    if (Math.floor(b.beat / BITE.beat) > beatBefore) this.events.push({ type: 'pulse', host: b.mind.id });

    if (b.pierced) {
      if (drinkPressed || input.tap) this.sip(b);
      const gain = Math.min(BITE.rate * zone.rate * dt, BITE.capacity - this.blood);
      this.gain(gain);
      b.gained += gain;
    }

    // The first bite is safe for a while, so the player can learn.
    const lesson = this.bites === 0 && b.time < BITE.firstBiteSafe;
    if (!this.strike && this.safe === 0) {
      const greedy = 1 + this.load * 0.5 + b.mind.bites * 0.12;
      b.mind.suspicion = clamp(
        b.mind.suspicion + HOSTS[b.mind.id].feel * zone.notice * greedy * dt,
        0,
        lesson ? 0.92 : 1,
      );
      if (b.mind.suspicion >= 1) this.provoke(b);
    }
  }

  /** Rewards a press on the heartbeat. */
  private sip(b: Bite) {
    const off = b.beat % BITE.beat,
      gap = Math.min(off, BITE.beat - off);
    if (gap <= BITE.beatWindow) {
      b.streak++;
      this.rhythm++;
      this.bestStreak = Math.max(this.bestStreak, b.streak);
      const bonus = Math.min(BITE.rhythmBonus * Math.min(b.streak, 4), BITE.capacity - this.blood);
      this.gain(bonus);
      b.gained += bonus;
      b.mind.suspicion = Math.max(0, b.mind.suspicion - 0.05);
      this.events.push({ type: 'rhythm', streak: b.streak, bonus });
      this.thrill('sip');
    } else {
      b.streak = 0;
      b.mind.alarm(0.06);
      this.events.push({ type: 'offbeat' });
    }
  }

  private gain(mg: number) {
    const could = this.canLeave;
    this.blood += mg;
    this.best = Math.max(this.best, this.blood);
    let level = 0;
    LEVELS.forEach((l, i) => {
      if (this.blood >= l.at) level = i;
    });
    if (level > this.level) this.events.push({ type: 'level', level });
    this.level = level;
    if (!could && this.canLeave) this.events.push({ type: 'enough' });
  }

  private leave(input: Input, dashing: boolean) {
    const b = this.bite!,
      f = this.flight,
      n = b.hit.normal;
    const inWhite =
      !!this.strike && this.strike.pose.time > this.strike.pose.warn - STRIKE.white && !this.strike.landed;
    f.pos.copy(b.hit.point).addScaledVector(n, PERCH + 0.004);
    if (dashing) {
      f.dashWait = 0;
      f.intent(input, dir);
      if (dir.lengthSq() < 0.01) dir.set(-n.z, 0.2, n.x).multiplyScalar(0.7);
      // Always move away from the skin, whatever the input.
      dir.addScaledVector(n, Math.max(0, -dir.dot(n)) + 0.8);
      f.dash(dir);
      this.onDash(inWhite);
    } else {
      f.vel.copy(n).multiplyScalar(0.75);
    }
    this.finishBite(b);
    this.go('flying');
  }

  private finishBite(b: Bite) {
    if (b.gained > 0.02) {
      const first = this.bites === 0;
      this.bites++;
      b.mind.bites++;
      if (b.mind.id !== 'dog') this.victims.add(b.mind.id);
      else this.victims.add('dog');
      this.zonesBitten.add(b.hit.zone);
      this.events.push({ type: 'takeoff', host: b.mind.id, zone: b.hit.zone, gained: b.gained, first });
      this.thrill('bite');
    }
    this.bite = null;
    this.target = null;
  }

  private onDash(inWhite?: boolean) {
    this.events.push({ type: 'dash' });
    const s = this.strike;
    const white = inWhite ?? (!!s && !s.landed && s.pose.time > s.pose.warn - STRIKE.white);
    if (s && white) s.dodged = true;
  }

  // Being noticed

  private updateMinds(dt: number) {
    const f = this.flight,
      loud = 1 + this.load * 0.8;
    const moving = clamp(f.vel.length() / FLIGHT.speed, 0, 1);
    const audible = this.phase === 'flying' && this.safe === 0;
    for (const m of this.minds) {
      const bitten = this.bite?.mind === m && this.phase === 'feeding';
      if (!bitten)
        m.listen(dt, audible ? m.body.distance(f.pos, HOSTS[m.id].hearRange) : Infinity, moving, loud);
      const mood = m.think(dt, f.pos);
      if (mood) {
        this.events.push({ type: 'mood', host: m.id, mood });
        if (mood === 'suspicious' && m.traits.shouts)
          for (const o of this.minds) if (o !== m && o.id !== 'dog') o.alarm(0.12);
      }
      if (audible && !this.strike && m.suspicion >= 1 && m.traits.airSwat && m.body.canReach(f.pos)) {
        this.startStrike(m, null, f.pos, tmp.set(0, 1, 0), 1);
      }
    }
  }

  private provoke(b: Bite) {
    const at = b.hit.point;
    if (b.mind.id === 'dog') {
      this.events.push({ type: 'sneeze' });
      for (const o of this.minds) if (o !== b.mind) o.alarm(0.4);
      return this.shrug(b);
    }
    const order = [
      b.mind,
      ...this.minds
        .filter(m => m !== b.mind && m.id !== 'dog' && m.id !== 'cat')
        .sort(
          (x, y) =>
            x.pose.attention.distanceTo(x.body.head(tmp)) - y.pose.attention.distanceTo(y.body.head(tmp)),
        ),
    ];
    const striker = order.find(m => m.body.canReach(at));
    if (striker) this.startStrike(striker, b.mind, at, b.hit.normal, ZONES[b.hit.zone].warn);
    else this.shrug(b);
  }

  private shrug(b: Bite) {
    const f = this.flight;
    this.events.push({ type: 'shrugged', host: b.mind.id });
    f.pos.copy(b.hit.point).addScaledVector(b.hit.normal, PERCH + 0.004);
    f.vel.copy(b.hit.normal).multiplyScalar(2.4);
    f.vel.y += 0.5;
    b.mind.endStrike();
    this.finishBite(b);
    this.go('flying');
  }

  private startStrike(
    striker: HostMind,
    victim: HostMind | null,
    at: Vector3,
    normal: Vector3,
    zoneWarn: number,
  ) {
    const warn = warningTime(this.strikes, striker.traits.reaction, zoneWarn);
    const pose: StrikePose = {
      target: at.clone(),
      normal: normal.clone(),
      time: 0,
      warn,
      white: STRIKE.white,
    };
    this.strikes++;
    striker.beginStrike();
    striker.pose.strike = pose;
    this.strike = { striker, victim, pose, whiteSent: false, landed: false, dodged: false };
    this.events.push({ type: 'warning', host: victim?.id ?? striker.id, striker: striker.id, warn });
  }

  private updateStrike(dt: number) {
    const s = this.strike;
    if (!s) return;
    const p = s.pose;
    p.time += dt;
    if (!s.whiteSent && p.time >= p.warn - p.white) {
      s.whiteSent = true;
      this.events.push({ type: 'white', striker: s.striker.id });
    }
    if (this.bite && this.bite.mind === s.victim) {
      p.target.copy(this.bite.hit.point);
      p.normal.copy(this.bite.hit.normal);
    }
    // The hand tracks a flying insect but commits before landing, which leaves time to dodge.
    else if (!s.victim && p.time < p.warn - p.white) p.target.lerp(this.flight.pos, ease(dt, STRIKE.follow));
    if (p.time > p.warn + FOLLOW_THROUGH) {
      s.striker.endStrike();
      this.strike = null;
    }
  }

  /** Runs after the bodies move, so it uses the actual hand position. */
  private judgeStrike() {
    const s = this.strike;
    if (!s || s.landed || s.pose.time < s.pose.warn) return;
    s.landed = true;
    const present = this.phase === 'flying' || this.phase === 'feeding' || this.phase === 'landing';
    const gap = s.striker.body.striker(tmp).distanceTo(this.flight.pos);
    const hit = present && this.safe === 0 && gap < STRIKE.hitRadius;
    this.events.push({ type: 'slap', striker: s.striker.id, point: s.pose.target.clone(), hit });
    if (s.victim) for (const o of this.minds) if (o !== s.striker && o.id !== 'dog') o.alarm(0.12);
    if (hit) return this.die(s.striker.id === 'cat' ? 'cat' : 'swat');
    if (s.dodged) {
      const bonus = Math.min(STRIKE.wingBonus, BITE.capacity - this.blood);
      this.wings++;
      this.slow = 0.16;
      this.gain(bonus);
      this.events.push({ type: 'wing', bonus });
      this.thrill('wing');
    }
  }

  // Losing and returning

  private die(cause: 'swat' | 'zap' | 'cat') {
    this.lives--;
    this.chain = this.chainLeft = 0;
    this.course = null;
    this.bite = null;
    this.target = null;
    this.zapPull = 0;
    this.blood *= 0.75;
    LEVELS.forEach((l, i) => {
      if (this.blood >= l.at) this.level = i;
    });
    this.events.push({ type: 'died', cause, lives: this.lives });
    if (this.lives > 0) this.go('down');
    else {
      this.go('lost');
      this.events.push({ type: 'lost' });
    }
  }

  private respawn() {
    const w = this.world;
    // Respawn just inside the window.
    dir.set(-Math.sin(w.entryYaw), 0, -Math.cos(w.entryYaw));
    this.flight.place(tmp.copy(w.entry).addScaledVector(dir, 1.5), w.entryYaw);
    this.safe = SAFE_TIME;
    for (const m of this.minds) if (!m.busy) m.suspicion = Math.min(m.suspicion, 0.3);
    this.go('flying');
    this.events.push({ type: 'respawn' });
  }
}
