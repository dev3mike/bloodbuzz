import { BufferAttribute, BufferGeometry, Group, Matrix4, Mesh, Quaternion, Ray, Vector3 } from 'three';
import { MeshBVH, type HitPointInfo } from 'three-mesh-bvh';
import { clamp, ease, lerp, smoothstep } from '../sim/math';
import type { Anchor, HostBody, HostPose, Place, SkinHit, Zone } from '../sim/types';
import { SkinnedBody } from './human';
import { reach, turnWorld, worldPos } from './rig';

const q = new Quaternion(),
  a = new Vector3(),
  b = new Vector3(),
  c = new Vector3(),
  n = new Vector3(),
  UP = new Vector3(0, 1, 0);

/** Cat: tracks the insect, crouches, then swats. */
export class Cat extends SkinnedBody {
  private yaw = 0;
  private pitch = 0;
  private crouch = 0;
  private blend = 0;
  private side: 'l' | 'r' = 'l';
  private striking = false;
  private tailTime = 0;
  private flick = 0;
  private readonly aimAt = new Vector3();
  private readonly facing = new Vector3();
  private readonly right = new Vector3();
  /** Eyelids: 0 open, 1 shut. Read by the eye material. */
  blink = 0;
  private blinkIn = 3;

  constructor(root: Group) {
    super('cat', root, ['fur']);
    this.turned();
  }
  private turned() {
    this.facing.set(0, 0, 1).applyQuaternion(this.root.getWorldQuaternion(q));
    this.right.crossVectors(this.facing, UP).negate();
  }
  moveTo(p: Place) {
    this.root.position.copy(p.pos);
    this.root.rotation.y = p.turn;
    this.root.updateMatrixWorld(true);
    this.turned();
    this.surface.refit();
  }
  /** Strikes in front, within a short lunge, never behind. */
  canReach(p: Vector3) {
    worldPos(this.bones.chest, a);
    b.copy(p).sub(a);
    const d = b.length();
    return d < 0.58 && b.dot(this.facing) > -0.1 * d;
  }
  striker(out: Vector3) {
    return worldPos(this.bones[`paw_${this.side}`], out);
  }

  animate(dt: number, pose: HostPose) {
    const k = this.bones,
      t = this.time,
      s = pose.strike;
    const to = a.copy(pose.attention).sub(worldPos(k.head, b)),
      dist = to.length();
    // Watches the insect whenever it is near.
    const interest = Math.max(smoothstep(2.4, 1.1, dist), pose.suspicion, s ? 1 : 0);
    const f = to.dot(this.facing),
      r = to.dot(this.right);
    const yaw = clamp(Math.atan2(r, f), -1.35, 1.35) * interest + (1 - interest) * 0.25 * Math.sin(t * 0.3),
      pitch = clamp(Math.atan2(to.y, Math.hypot(f, r)), -0.7, 0.9) * interest;
    // Cats move their heads in quick steps with pauses.
    this.yaw = lerp(this.yaw, yaw, ease(dt, 0.09));
    this.pitch = lerp(this.pitch, pitch, ease(dt, 0.1));
    this.crouch = lerp(
      this.crouch,
      s ? (s.time < s.warn - 0.12 ? 1 : -0.35) : clamp(pose.suspicion * 1.1, 0, 0.75),
      ease(dt, s ? 0.09 : 0.35),
    );
    const breath = Math.sin(t * 2.6);

    this.flick += dt * (0.8 + 5 * pose.suspicion);
    this.tailTime += dt * (0.7 + 2.6 * pose.suspicion);
    for (let i = 1; i <= 6; i++)
      turnWorld(
        k[`tail_${i}`],
        q.setFromAxisAngle(
          UP,
          (0.05 + 0.1 * pose.suspicion) * i * 0.5 * Math.sin(this.tailTime * 1.7 - i * 0.7),
        ),
      );
    turnWorld(k.spine, q.setFromAxisAngle(this.right, -0.1 * this.crouch - 0.006 * breath));
    turnWorld(k.chest, q.setFromAxisAngle(this.right, -0.16 * this.crouch));
    turnWorld(k.neck, q.setFromAxisAngle(this.right, 0.2 * this.crouch));
    for (const [name, w] of [
      ['neck', 0.4],
      ['head', 0.6],
    ] as const) {
      turnWorld(k[name], q.setFromAxisAngle(UP, -this.yaw * w));
      turnWorld(k[name], q.setFromAxisAngle(this.right, this.pitch * w));
    }

    if (s && !this.striking)
      this.side = b.copy(s.target).sub(worldPos(k.chest, c)).dot(this.right) > 0 ? 'r' : 'l';
    this.striking = !!s;
    if (s) this.aimAt.copy(s.target);
    this.blend = lerp(this.blend, s ? 1 : 0, ease(dt, s ? 0.05 : 0.16));
    if (this.blend > 0.004) this.swat(s?.time ?? 9, s?.warn ?? 1);

    this.blinkIn -= dt;
    if (this.blinkIn < 0) {
      this.blinkIn = 3 + 5 * Math.random();
      this.blink = 1;
    }
    this.blink = Math.max(0, this.blink - dt * 5);
  }

  private swat(time: number, warn: number) {
    const k = this.bones,
      x = this.side,
      limbs = [`shoulder_${x}`, `elbow_${x}`, `wrist_${x}`].map(m => k[m]);
    const rest = limbs.map(l => l.quaternion.clone());
    const hit = clamp((time - (warn - 0.11)) / 0.11, 0, 1),
      go = hit * hit * (3 - 2 * hit),
      lift = smoothstep(0, warn * 0.6, time);
    // The body follows the paw to extend its reach.
    const chest = worldPos(k.chest, new Vector3()),
      want = b.copy(this.aimAt).sub(chest),
      far = clamp(want.length() - 0.26, 0, 0.32) * go * this.blend;
    const local = k.hips.parent!.worldToLocal(worldPos(k.hips, c).addScaledVector(want.normalize(), far));
    k.hips.position.copy(local);
    k.hips.updateMatrixWorld(true);
    const shoulder = worldPos(limbs[0], new Vector3());
    const ready = shoulder
      .clone()
      .addScaledVector(this.facing, 0.13)
      .addScaledVector(UP, 0.02 + 0.1 * lift)
      .addScaledVector(this.right, (x === 'r' ? 1 : -1) * 0.05);
    const target = ready.lerp(this.aimAt, go);
    // The wrist stops one paw length short of the target.
    const paw = worldPos(limbs[2], a).distanceTo(worldPos(k[`paw_${x}`], b)),
      dir = target.clone().sub(shoulder).normalize();
    reach(
      limbs[0],
      limbs[1],
      limbs[2],
      target.clone().addScaledVector(dir, -paw),
      c.copy(this.facing).multiplyScalar(-1).addScaledVector(UP, -0.4),
    );
    const w = worldPos(limbs[2], new Vector3());
    turnWorld(
      limbs[2],
      q.setFromUnitVectors(
        worldPos(k[`paw_${x}`], b).sub(w).normalize(),
        c.copy(this.aimAt).sub(w).lengthSq() > 1e-6 ? c.normalize() : dir,
      ),
    );
    limbs.forEach((l, i) => l.quaternion.slerpQuaternions(rest[i], q.copy(l.quaternion), this.blend));
    limbs[0].updateMatrixWorld(true);
  }
}

/** Sleeping dog. Only the nose and ears can be bitten. */
export class Dog implements HostBody {
  readonly id = 'dog' as const;
  private readonly bvh: MeshBVH;
  private readonly index: Uint32Array;
  private readonly pos: Float32Array;
  private readonly normal: Float32Array;
  private readonly zone: Float32Array;
  private readonly found: HitPointInfo = { point: new Vector3(), distance: 0, faceIndex: 0 };
  private readonly low = new Vector3();
  private readonly high = new Vector3();
  private readonly nose = new Vector3();
  private readonly ray = new Ray();
  private readonly mesh: Mesh;
  time = 0;
  sneeze = 0;

  constructor(readonly root: Group) {
    root.updateWorldMatrix(true, true);
    let mesh: Mesh | null = null;
    root.traverse(o => {
      if (o instanceof Mesh) mesh = o;
    });
    this.mesh = mesh!;
    const g = this.mesh.geometry,
      p = g.attributes.position,
      m = g.attributes.normal,
      z = g.attributes._zone,
      nm = new Matrix4().copy(this.mesh.matrixWorld);
    this.pos = new Float32Array(p.count * 3);
    this.normal = new Float32Array(p.count * 3);
    this.zone = new Float32Array(p.count);
    let noses = 0;
    for (let i = 0; i < p.count; i++) {
      a.fromBufferAttribute(p, i)
        .applyMatrix4(this.mesh.matrixWorld)
        .toArray(this.pos, i * 3);
      n.fromBufferAttribute(m, i)
        .transformDirection(nm)
        .toArray(this.normal, i * 3);
      this.zone[i] = Math.round(z.getX(i));
      if (this.zone[i] === 3) {
        this.nose.add(a);
        noses++;
      }
    }
    this.nose.divideScalar(Math.max(1, noses));
    this.index = Uint32Array.from(g.index!.array);
    const flat = new BufferGeometry();
    flat.setAttribute('position', new BufferAttribute(this.pos, 3));
    flat.setIndex(new BufferAttribute(this.index.slice(), 1));
    this.bvh = new MeshBVH(flat, { indirect: true, targetLeafSize: 8 });
    flat.computeBoundingBox();
    this.low.copy(flat.boundingBox!.min);
    this.high.copy(flat.boundingBox!.max);
  }
  update(dt: number) {
    this.time += dt;
    this.sneeze = Math.max(0, this.sneeze - dt / 0.9);
  }
  head(out: Vector3) {
    return out.copy(this.nose);
  }
  private gap(p: Vector3) {
    return a.copy(p).clamp(this.low, this.high).distanceTo(p);
  }
  distance(p: Vector3, limit: number) {
    return this.gap(p) > limit
      ? Infinity
      : (this.bvh.closestPointToPoint(p, this.found, 0, limit)?.distance ?? Infinity);
  }
  private zoneOf(tri: number): Zone | null {
    for (let k = 0; k < 3; k++) {
      const z = this.zone[this.index[tri * 3 + k]];
      if (z === 3) return 'nose';
      if (z === 2) return 'ear';
    }
    return null;
  }
  aim(p: Vector3, dir: Vector3, range: number): SkinHit | null {
    if (this.gap(p) > range) return null;
    this.ray.origin.copy(p);
    this.ray.direction.copy(dir);
    const hit = this.bvh.raycastFirst(this.ray, 2, 0, range);
    if (!hit || hit.faceIndex == null) return null;
    const zone = this.zoneOf(hit.faceIndex);
    if (!zone) return null;
    const [A, B, C] = [0, 1, 2].map(k =>
      new Vector3().fromArray(this.pos, this.index[hit.faceIndex! * 3 + k] * 3),
    );
    const u0 = B.sub(A),
      v0 = C.sub(A),
      w = hit.point.clone().sub(A),
      bb = u0.dot(u0),
      bc = u0.dot(v0),
      cc = v0.dot(v0),
      wb = w.dot(u0),
      wc = w.dot(v0),
      d = bb * cc - bc * bc || 1e-12;
    const u = clamp((cc * wb - bc * wc) / d, 0, 1),
      v = clamp((bb * wc - bc * wb) / d, 0, 1 - u);
    const out: SkinHit = {
      anchor: { host: 'dog', tri: hit.faceIndex, u, v },
      point: new Vector3(),
      normal: new Vector3(),
      distance: hit.distance,
      zone,
    };
    this.resolve(out.anchor, out.point, out.normal);
    return out;
  }
  resolve(s: Anchor, point: Vector3, normal: Vector3) {
    point.set(0, 0, 0);
    normal.set(0, 0, 0);
    [1 - s.u - s.v, s.u, s.v].forEach((w, k) => {
      const i = this.index[s.tri * 3 + k] * 3;
      point.addScaledVector(a.fromArray(this.pos, i), w);
      normal.addScaledVector(n.fromArray(this.normal, i), w);
    });
    normal.normalize();
  }
  collide(p: Vector3, r: number) {
    if (this.gap(p) > r) return false;
    const h = this.bvh.closestPointToPoint(p, this.found, 0, r * 2.5);
    if (!h) return false;
    const i = h.faceIndex * 3;
    a.fromArray(this.pos, this.index[i] * 3);
    b.fromArray(this.pos, this.index[i + 1] * 3).sub(a);
    c.fromArray(this.pos, this.index[i + 2] * 3).sub(a);
    n.crossVectors(b, c).normalize();
    a.copy(p).sub(h.point);
    const inside = a.dot(n) < 0;
    if (!inside && h.distance >= r) return false;
    if (inside || h.distance < 1e-5) p.copy(h.point).addScaledVector(n, r);
    else p.copy(h.point).addScaledVector(a, r / h.distance);
    return true;
  }
  canReach() {
    return false;
  }
  striker(out: Vector3) {
    return out.copy(this.nose);
  }
}
