import { Vector3 } from 'three';
import { BITE, FLIGHT, HOSTS, LEVELS, LIVES, STRIKE, ZAPPER, ZONES } from './tuning';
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
  released: number;
  streak: number;
  pierced: boolean;
}

const dir = new Vector3(),
  tmp = new Vector3(),
  pull = new Vector3(),
  side = new Vector3();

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
  strikes = 0;
  readonly victims = new Set<HostId>();
  readonly zonesBitten = new Set<Zone>();
  target: SkinHit | null = null;
  bite: Bite | null = null;
  strike: Strike | null = null;
  events: SimEvent[] = [];
  /** Remaining slow motion, in game seconds. */
  slow = 0;
  zapPull = 0;
  private safe = 0;
  private drinkHeld = false;
  private dashHeld = false;
  /** The button was released since the last bite, so holding it lands on the next skin in reach. */
  private ready = true;
  private nagWait = 0;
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
        this.fly(dt, input, dashPressed);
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

  private fly(dt: number, input: Input, dashPressed: boolean) {
    const f = this.flight;
    f.look(dt, input, this.load);
    if (dashPressed) {
      if (f.intent(input, dir).lengthSq() < 0.01) f.forward(dir);
      if (f.dash(dir)) this.onDash();
    }
    this.zapForce();
    const bump = f.move(dt, input, this.world, this.load, pull);
    if (bump > 0.5) this.events.push({ type: 'bump', speed: bump });
    f.clearance = this.clearanceAt(f.pos);

    if (f.pos.distanceTo(this.world.zapper) < ZAPPER.kill) return this.die('zap');
    this.checkExit();
    if (this.phase !== 'flying') return;

    f.forward(dir);
    this.target = null;
    for (const m of this.minds) {
      const hit = m.body.aim(f.pos, dir, BITE.reach);
      if (hit && (!this.target || hit.distance < this.target.distance)) this.target = hit;
    }
    if (this.target && input.drink && this.ready && f.dashLeft === 0) this.beginLanding(this.target);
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
    this.bite = {
      hit,
      mind: this.mind(hit.anchor.host),
      gained: 0,
      time: 0,
      beat: 0,
      released: 0,
      streak: 0,
      pierced: false,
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
    if (dashPressed) return this.leave(input, true);
    if (!input.drink && t < 0.6) return this.leave(input, false);
    if (t >= 1) {
      this.go('feeding');
      f.vel.set(0, 0, 0);
      this.events.push({ type: 'landed', host: b.mind.id, zone: b.hit.zone });
    }
  }

  private feed(dt: number, input: Input, drinkPressed: boolean, dashPressed: boolean) {
    const b = this.bite!,
      f = this.flight,
      zone = ZONES[b.hit.zone];
    f.pos.copy(this.track(b));
    f.dashWait = Math.max(0, f.dashWait - dt);
    b.time += dt;
    if (dashPressed) return this.leave(input, true);

    if (!b.pierced && b.time >= BITE.pierceTime) {
      b.pierced = true;
      this.events.push({ type: 'pierced', host: b.mind.id });
    }
    const beatBefore = Math.floor(b.beat / BITE.beat);
    if (b.pierced) b.beat += dt;
    if (Math.floor(b.beat / BITE.beat) > beatBefore) this.events.push({ type: 'pulse', host: b.mind.id });

    if (input.drink) {
      if (drinkPressed && b.pierced && b.time > 0.1) this.regrip(b);
      b.released = 0;
      if (b.pierced) {
        const gain = Math.min(BITE.rate * zone.rate * dt, BITE.capacity - this.blood);
        this.gain(gain);
        b.gained += gain;
      }
    } else {
      b.released += dt;
      if (b.released > BITE.regrip) return this.leave(input, false);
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

  private regrip(b: Bite) {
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
    }
  }

  // Losing and returning

  private die(cause: 'swat' | 'zap' | 'cat') {
    this.lives--;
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
