import { Vector3 } from 'three';
import type { Anchor, HostBody, HostId, HostPose, Place, SkinHit, World, Zone } from '../src/sim/types';

/** Moving ball with a hand that strikes a given target. */
export class BallHost implements HostBody {
  readonly centre: Vector3;
  readonly hand = new Vector3();
  t = 0;
  reach = 0.9;
  sway = 0;
  constructor(
    readonly id: HostId,
    readonly home: Vector3,
    readonly radius = 0.15,
    readonly zone: Zone = 'arm',
  ) {
    this.centre = home.clone();
    this.hand.copy(home).y -= 0.5;
  }
  update(dt: number, pose: HostPose) {
    this.t += dt;
    this.centre.copy(this.home).x += Math.sin(this.t * 2) * this.sway;
    const s = pose.strike;
    if (s) this.hand.lerpVectors(this.home, s.target, Math.min(1, s.time / s.warn));
    else this.hand.copy(this.home).y -= 0.5;
  }
  head(out: Vector3) {
    return out.copy(this.centre);
  }
  distance(p: Vector3, limit: number) {
    const d = p.distanceTo(this.centre) - this.radius;
    return d < limit ? Math.max(0, d) : Infinity;
  }
  aim(p: Vector3, dir: Vector3, reach: number): SkinHit | null {
    const n = p.clone().sub(this.centre),
      d = n.length() - this.radius;
    n.normalize();
    if (d > reach || -n.dot(dir) < 0.7) return null;
    const point = this.centre.clone().addScaledVector(n, this.radius);
    return {
      anchor: { host: this.id, tri: 0, u: Math.asin(n.y), v: Math.atan2(n.x, n.z) },
      point,
      normal: n,
      distance: d,
      zone: this.zone,
    };
  }
  resolve(a: Anchor, point: Vector3, normal: Vector3) {
    normal.set(Math.sin(a.v) * Math.cos(a.u), Math.sin(a.u), Math.cos(a.v) * Math.cos(a.u));
    point.copy(this.centre).addScaledVector(normal, this.radius);
  }
  collide(p: Vector3, r: number) {
    const d = p.distanceTo(this.centre);
    if (d >= this.radius + r) return false;
    p.sub(this.centre)
      .setLength(this.radius + r)
      .add(this.centre);
    return true;
  }
  canReach(p: Vector3) {
    return p.distanceTo(this.home) < this.reach;
  }
  striker(out: Vector3) {
    return out.copy(this.hand);
  }
  moveTo(p: Place) {
    this.home.copy(p.pos);
    this.centre.copy(p.pos);
  }
}

/** Empty 6 by 5 metre room with a window at the +z end. */
export class BoxWorld implements World {
  entry = new Vector3(0, 1.4, 2.9);
  entryYaw = 0;
  exit = new Vector3(0, 1.4, 2.5);
  exitNormal = new Vector3(0, 0, 1);
  exitRadius = 0.4;
  zapper = new Vector3(2.5, 1, -2);
  sprayer = new Vector3(-2.5, 0.8, 2);
  fan = { pos: new Vector3(0, 1.2, -2), turn: 0 };
  pools = [new Vector3(2, 1, 0), new Vector3(-2, 1, 0), new Vector3(0, 1, 1)];
  perches = [
    { pos: new Vector3(-2, 0.4, -2), turn: 0 },
    { pos: new Vector3(2, 0.4, 2), turn: 0 },
    { pos: new Vector3(-2, 0.4, 2), turn: 0 },
  ];
  constructor(readonly hosts: HostBody[]) {}
  private walls(p: Vector3) {
    return [3 - p.x, 3 + p.x, 2.6 - p.y, p.y, 2.5 + p.z];
  }
  clearance(p: Vector3, limit: number) {
    return Math.min(limit, ...this.walls(p).map(d => Math.max(0, d)));
  }
  trace(p: Vector3, dir: Vector3, limit: number) {
    const near = (x: number, d: number, lo: number, hi: number) =>
      d > 1e-9 ? (hi - x) / d : d < -1e-9 ? (lo - x) / d : Infinity;
    return Math.min(limit, near(p.x, dir.x, -3, 3), near(p.y, dir.y, 0, 2.6), near(p.z, dir.z, -2.5, 2.5));
  }
  collide(p: Vector3, r: number) {
    const q = p.clone();
    p.x = Math.min(3 - r, Math.max(-3 + r, p.x));
    p.y = Math.min(2.6 - r, Math.max(r, p.y));
    p.z = Math.max(-2.5 + r, p.z);
    return !q.equals(p);
  }
}
