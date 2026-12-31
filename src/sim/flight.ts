import { Vector3 } from 'three';
import { FLIGHT as F } from './tuning';
import { clamp, ease, lerp, smoothstep } from './math';
import type { Input, World } from './types';

const wish = new Vector3(),
  step = new Vector3(),
  before = new Vector3();

/** Flight model: eased steering, slower near surfaces, slides along contacts. */
export class Flight {
  readonly pos = new Vector3();
  readonly vel = new Vector3();
  yaw = 0;
  pitch = 0;
  private yawGoal = 0;
  private pitchGoal = 0;
  yawRate = 0;
  clearance = 1;
  /** 0 to 1. Builds up in continuous flight. */
  rush = 0;
  dashLeft = 0;
  dashWait = 0;
  readonly dashDir = new Vector3();

  place(p: Vector3, yaw: number, pitch = 0) {
    this.pos.copy(p);
    this.vel.set(0, 0, 0);
    this.face(yaw, pitch);
    this.yawRate = 0;
    this.dashLeft = 0;
    this.dashWait = 0;
    this.rush = 0;
  }

  face(yaw: number, pitch: number) {
    this.yaw = this.yawGoal = yaw;
    this.pitch = this.pitchGoal = clamp(pitch, -F.maxPitch, F.maxPitch);
  }

  /** Turns smoothly towards a direction. */
  turnTo(dir: Vector3, dt: number, time: number) {
    const k = ease(dt, time),
      yaw = Math.atan2(-dir.x, -dir.z) - this.yawGoal;
    this.yawGoal += Math.atan2(Math.sin(yaw), Math.cos(yaw)) * k;
    this.pitchGoal = lerp(this.pitchGoal, clamp(Math.asin(clamp(dir.y, -1, 1)), -F.maxPitch, F.maxPitch), k);
  }

  forward(out: Vector3) {
    const c = Math.cos(this.pitch);
    return out.set(-Math.sin(this.yaw) * c, Math.sin(this.pitch), -Math.cos(this.yaw) * c);
  }

  look(dt: number, input: Input, load: number) {
    this.yawGoal -= input.lookX;
    this.pitchGoal = clamp(this.pitchGoal - input.lookY, -F.maxPitch, F.maxPitch);
    const k = ease(dt, F.lookTime * (1 + load * F.heavyLook));
    const old = this.yaw;
    this.yaw = lerp(this.yaw, this.yawGoal, k);
    this.pitch = lerp(this.pitch, this.pitchGoal, k);
    this.yawRate = lerp(this.yawRate, (this.yaw - old) / dt, ease(dt, 0.08));
  }

  /** Starts a dash. Returns false while recharging. */
  dash(dir: Vector3) {
    if (this.dashWait > 0) return false;
    this.dashDir.copy(dir).normalize();
    this.dashLeft = F.dashTime;
    this.dashWait = F.dashCooldown;
    return true;
  }

  /** Input direction in world space, or zero without input. */
  intent(input: Input, out: Vector3) {
    this.forward(out).multiplyScalar(input.moveZ);
    out.x += Math.cos(this.yaw) * input.moveX;
    out.z -= Math.sin(this.yaw) * input.moveX;
    out.y += input.moveY;
    const len = out.length();
    return len > 1 ? out.divideScalar(len) : out;
  }

  /** Moves one step, along `course` if given. Returns the impact speed of a new contact. */
  move(dt: number, input: Input, world: World, load: number, pull: Vector3, course: Vector3 | null = null) {
    this.dashWait = Math.max(0, this.dashWait - dt);
    if (course) wish.copy(course);
    else this.intent(input, wish);
    const onward = this.dashLeft > 0 || (course ? wish.length() > 0.9 : input.moveZ > 0.8);
    this.rush = lerp(this.rush, onward ? 1 : 0, ease(dt, onward ? F.rushTime : F.rushFade));
    // Careful near surfaces at first, but a rush carries on past them.
    const open = smoothstep(F.nearSurface, F.farSurface, this.clearance),
      near = lerp(F.nearFactor, 1, Math.max(open, this.rush ** 2)) * (1 + F.rushSpeed * this.rush);
    const heavy = 1 - load * F.heavySpeed;
    const pushing = wish.lengthSq() > 1e-4;
    wish.multiplyScalar(F.speed * near * heavy);
    wish.y = clamp(wish.y, -F.speed, F.climb);
    if (this.dashLeft > 0) {
      this.dashLeft = Math.max(0, this.dashLeft - dt);
      const t = this.dashLeft / F.dashTime;
      this.vel.copy(this.dashDir).multiplyScalar(lerp(F.speed, F.dashSpeed, Math.sqrt(t)));
    } else {
      this.vel.lerp(wish, ease(dt, pushing ? F.accelTime : F.stopTime));
      this.vel.addScaledVector(pull, dt);
    }
    before.copy(this.pos);
    const speed = this.vel.length();
    // Move at most one body radius per check, so thin objects stay solid.
    const parts = Math.max(1, Math.ceil((speed * dt) / (F.radius * 0.8)));
    step.copy(this.vel).multiplyScalar(dt / parts);
    let touched = false;
    for (let i = 0; i < parts; i++) {
      this.pos.add(step);
      let hit = world.collide(this.pos, F.radius);
      for (const h of world.hosts) hit = h.collide(this.pos, F.radius) || hit;
      touched ||= hit;
    }
    if (touched) {
      // Keep only the motion that happened, so contacts become slides.
      step.copy(this.pos).sub(before).divideScalar(dt);
      const lost = speed - step.length();
      if (step.lengthSq() < speed * speed) this.vel.copy(step);
      if (this.dashLeft > 0 && lost > speed * 0.6) this.dashLeft = 0;
      if (lost > speed * 0.4) this.rush *= 0.5;
      return Math.max(0, lost);
    }
    return 0;
  }
}
