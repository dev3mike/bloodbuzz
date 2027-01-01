import { Bone, Group, Quaternion, Ray, SkinnedMesh, Vector3 } from 'three';
import { clamp, ease, lerp, smoothstep } from '../sim/math';
import type { Anchor, HostBody, HostId, HostPose, SkinHit, Zone } from '../sim/types';
import { RestPose, basisQuat, reach, turnWorld, worldPos } from './rig';
import { BodySurface, asSkinned } from './skinning';

const ZONE_NAMES: Zone[] = ['body', 'eyelid', 'ear', 'nose', 'face', 'neck', 'hand', 'arm', 'leg', 'foot'];
const p1 = new Vector3(),
  p2 = new Vector3(),
  p3 = new Vector3(),
  n1 = new Vector3(),
  q = new Quaternion(),
  qa = new Quaternion(),
  UP = new Vector3(0, 1, 0);
const X = new Vector3(1, 0, 0),
  Z = new Vector3(0, 0, 1);

/** Skinned body shared by people and the cat. Supports queries, landing and collision. */
export abstract class SkinnedBody implements HostBody {
  readonly surface: BodySurface;
  readonly skin: SkinnedMesh;
  readonly bones: Record<string, Bone> = {};
  protected readonly rest: RestPose;
  protected time = Math.random() * 10;
  /** Seconds until the collision surface refreshes. Shorter when the insect is near. */
  private stale = 0;
  near = false;
  /** This body is being bitten. Freezes expressions so the surface stays still. */
  bitten = false;
  protected readonly zone: ArrayLike<number> | null;

  constructor(
    readonly id: HostId,
    readonly root: Group,
    solid: string[],
  ) {
    root.updateWorldMatrix(true, true);
    const meshes: SkinnedMesh[] = [];
    root.traverse(o => {
      if (o instanceof Bone) this.bones[o.name] = o;
      if (asSkinned(o)) meshes.push(o);
    });
    this.skin = meshes.find(m => m.name === solid[0])!;
    this.rest = new RestPose(Object.values(this.bones));
    this.surface = new BodySurface(root, [
      this.skin,
      ...meshes.filter(m => m !== this.skin && solid.some(s => m.name.startsWith(s))),
    ]);
    const z = this.skin.geometry.attributes._zone;
    this.zone = z ? Array.from({ length: z.count }, (_, i) => z.getX(i)) : null;
  }

  abstract animate(dt: number, pose: HostPose): void;
  abstract canReach(p: Vector3): boolean;
  abstract striker(out: Vector3): Vector3;

  update(dt: number, pose: HostPose) {
    this.time += dt;
    this.rest.restore();
    this.root.updateMatrixWorld(true);
    this.animate(dt, pose);
    this.near = this.surface.gap(pose.attention) < 0.5;
    this.stale -= dt;
    if (this.near && this.stale <= 0) {
      this.surface.refit();
      this.stale = pose.strike ? 0.033 : 0.1;
    }
  }

  head(out: Vector3) {
    return worldPos(this.bones.head, out);
  }
  distance(p: Vector3, limit: number) {
    if (this.surface.gap(p) > limit) return Infinity;
    return this.surface.nearest(p, limit)?.distance ?? Infinity;
  }
  zoneOf(tri: number): Zone {
    return ZONE_NAMES[Math.round(this.zone?.[this.surface.corner(tri, 0)] ?? 0)];
  }

  aim(p: Vector3, dir: Vector3, range: number): SkinHit | null {
    const s = this.surface;
    if (this.id === 'cat' || s.gap(p) > range) return null;
    ray.origin.copy(p);
    ray.direction.copy(dir);
    if (!s.crosses(ray)) return null;
    // Distant bodies are not kept up to date, so catch up before testing them.
    if (!this.near && this.stale <= 0) {
      s.refit();
      this.stale = 1;
    }
    let hit = s.bvh.raycastFirst(ray, 2, 0, range),
      tri = hit?.faceIndex ?? -1,
      point = hit?.point;
    if (tri < 0) {
      // No direct hit. Accept nearby skin that is roughly ahead.
      const near = s.nearest(p, 0.09);
      if (!near) return null;
      if (p1.copy(near.point).sub(p).normalize().dot(dir) < 0.55) return null;
      tri = near.faceIndex;
      point = near.point;
    }
    if (tri >= s.skinTris || !point) return null;
    const { u, v } = s.bary(tri, point),
      anchor: Anchor = { host: this.id, tri, u, v },
      out: SkinHit = {
        anchor,
        point: new Vector3(),
        normal: new Vector3(),
        distance: point.distanceTo(p),
        zone: this.zoneOf(tri),
      };
    this.resolve(anchor, out.point, out.normal);
    return p1.copy(p).sub(out.point).normalize().dot(out.normal) > 0.1 ? out : null;
  }
  resolve(a: Anchor, point: Vector3, normal: Vector3) {
    this.surface.locate(a.tri, a.u, a.v, point, normal);
  }

  collide(p: Vector3, radius: number) {
    const s = this.surface;
    if (s.gap(p) > radius) return false;
    const hit = s.nearest(p, radius * 2.5);
    if (!hit) return false;
    s.faceNormal(hit.faceIndex, n1);
    p1.copy(p).sub(hit.point);
    const inside = p1.dot(n1) < 0;
    if (!inside && hit.distance >= radius) return false;
    if (inside || hit.distance < 1e-5) p.copy(hit.point).addScaledVector(n1, radius);
    else p.copy(hit.point).addScaledVector(p1, radius / hit.distance);
    return true;
  }
}
const ray = new Ray();

type Side = 'l' | 'r';
/** Distance from the wrist to the middle of the palm. */
const PALM = 0.085;
/** How far leaning forward can move a shoulder, in metres. */
const LEAN = 0.42;

interface Habit {
  sway: number;
  blink: number;
  look: number;
  fidget: number;
  sleepy: number;
}
const HABITS: Record<string, Habit> = {
  grandpa: { sway: 0.5, blink: 5.5, look: 0.35, fidget: 0, sleepy: 0.55 },
  teen: { sway: 0.8, blink: 6.5, look: 0.2, fidget: 1, sleepy: 0 },
  dad: { sway: 1, blink: 3.6, look: 1, fidget: 0, sleepy: 0.05 },
  mom: { sway: 0.9, blink: 3.2, look: 1, fidget: 0, sleepy: 0 },
};

/** Seated person: breathes, blinks, looks around and slaps a given point. */
export class Human extends SkinnedBody {
  private readonly habit: Habit;
  private readonly faces: { mesh: SkinnedMesh; map: Record<string, number> }[] = [];
  private armSide: Side = 'l';
  private armBlend = 0;
  private wasStriking = false;
  private readonly aimAt = new Vector3();
  private readonly aimNormal = new Vector3();
  private blinkIn = 2;
  private blinkT = 1;
  private lookYaw = 0;
  private lookPitch = 0;
  private wake = 0;
  /** 0 awake to 1 asleep. */
  private sleep = 0;
  private startle = 0;
  private lean = 0;
  private cross = 0;
  private readonly fromL = new Quaternion();
  private readonly fromU = new Quaternion();
  private readonly fromH = new Quaternion();
  private readonly facing = new Vector3();
  private readonly right = new Vector3();
  /** 0 to 1 while this person is speaking. */
  speech = 0;

  constructor(id: HostId, root: Group) {
    super(id, root, ['skin', 'cloth', 'hair']);
    this.habit = HABITS[id];
    root.traverse(o => {
      if (asSkinned(o) && o.morphTargetDictionary && o.morphTargetInfluences)
        this.faces.push({ mesh: o, map: o.morphTargetDictionary });
    });
    this.facing.set(0, 0, 1).applyQuaternion(root.getWorldQuaternion(q));
    this.right.crossVectors(this.facing, UP).negate();
  }

  private morph(name: string, v: number) {
    for (const f of this.faces) {
      const i = f.map[name];
      if (i !== undefined) f.mesh.morphTargetInfluences![i] = v;
    }
  }

  private armLength(s: Side) {
    const b = this.bones;
    return (
      worldPos(b[`upperarm_${s}`], p1).distanceTo(worldPos(b[`lowerarm_${s}`], p2)) +
      p2.distanceTo(worldPos(b[`hand_${s}`], p3)) +
      PALM
    );
  }
  /** Which hand can strike a point, or null if neither can. */
  private chooseArm(p: Vector3): Side | null {
    let best: Side | null = null,
      bestCost = Infinity;
    for (const s of ['l', 'r'] as const) {
      const b = this.bones,
        S = worldPos(b[`upperarm_${s}`], p1).clone(),
        E = worldPos(b[`lowerarm_${s}`], p2).clone(),
        H = worldPos(b[`hand_${s}`], p3).clone();
      // A hand cannot slap its own arm.
      if (
        Math.min(
          segment(p, S, E),
          segment(p, E, H),
          segment(p, H, H.clone().add(H.clone().sub(E).setLength(0.17))),
        ) < 0.075
      )
        continue;
      const longest = this.armLength(s) + LEAN * 0.9,
        to = p2.copy(p).sub(S),
        d = to.length();
      if (d > longest) continue;
      if (to.dot(this.facing) < -0.12 && p.y < S.y + 0.12) continue; // behind the back
      const across = to.dot(this.right) * (s === 'l' ? -1 : 1);
      const cost = d + Math.max(0, -across) * 0.35;
      if (cost < bestCost) {
        bestCost = cost;
        best = s;
      }
    }
    return best;
  }
  canReach(p: Vector3) {
    return this.chooseArm(p) !== null;
  }
  /** The striking arm, and how far it has moved from rest. */
  get reaching() {
    return { side: this.armSide, amount: this.armBlend };
  }

  striker(out: Vector3) {
    const h = this.bones[`hand_${this.armSide}`],
      m = this.bones[`middle_01_${this.armSide}`];
    return worldPos(h, out).lerp(worldPos(m, p3), 0.85);
  }

  animate(dt: number, pose: HostPose) {
    const b = this.bones,
      t = this.time,
      hab = this.habit,
      mood = pose.mood;
    // Breathing and weight shifts.
    this.sleep = lerp(this.sleep, pose.asleep ? 1 : 0, ease(dt, pose.asleep ? 1.2 : 0.2));
    const breath = Math.sin(t * (hab.sleepy > 0.3 || pose.asleep ? 1.25 : 1.6)) * (1 + 0.9 * this.sleep);
    b.spine_02.quaternion.multiply(q.setFromAxisAngle(X, -0.011 * breath));
    b.spine_03.quaternion.multiply(q.setFromAxisAngle(X, -0.014 * breath));
    b.pelvis.quaternion.multiply(
      q.setFromAxisAngle(Z, 0.007 * hab.sway * Math.sin(t * 0.31 + this.id.length)),
    );
    for (const s of ['l', 'r'] as const)
      b[`clavicle_${s}`].quaternion.multiply(q.setFromAxisAngle(Z, 0.012 * breath));
    if (hab.fidget)
      for (const s of ['l', 'r'] as const)
        for (const [f, k] of [
          ['thumb_02_', 9],
          ['index_02_', 6.1],
        ] as const)
          b[f + s].quaternion.multiply(
            q.setFromAxisAngle(
              X,
              0.16 *
                (1 - this.sleep) *
                Math.sin(t * k + (s === 'l' ? 0 : 1.7)) *
                smoothstep(-0.3, 0.6, Math.sin(t * 0.7 + (s === 'l' ? 0 : 2))),
            ),
          );
    b.root?.updateMatrixWorld(true);
    this.root.updateMatrixWorld(true);

    // Waking and looking.
    const alert = mood === 'relaxed' ? 0 : mood === 'suspicious' ? 0.55 : mood === 'settling' ? 0.4 : 1;
    this.wake = lerp(this.wake, Math.max(alert, 0), ease(dt, alert > this.wake ? 0.25 : 2.5));
    this.startle = Math.max(0, this.startle - dt * 1.2);
    this.look(dt, pose, alert);
    this.strike(dt, pose);
    this.face(dt, pose);
  }

  private look(dt: number, pose: HostPose, alert: number) {
    const b = this.bones,
      head = worldPos(b.head, p1);
    let yaw = 0,
      pitch = 0;
    if (alert > 0) {
      const to = p2.copy(pose.attention).sub(head),
        f = to.dot(this.facing),
        r = to.dot(this.right);
      if (pose.mood === 'searching' || pose.mood === 'suspicious') {
        yaw =
          Math.atan2(r, Math.max(0.05, f)) +
          0.25 * Math.sin(this.time * 2.1) * (pose.mood === 'searching' ? 1 : 0.4);
        pitch = Math.atan2(to.y, Math.hypot(f, r));
      }
      yaw = clamp(yaw, -1.05, 1.05) * alert;
      pitch = clamp(pitch, -0.55, 0.6) * alert;
    } else {
      yaw = 0.12 * this.habit.look * Math.sin(this.time * 0.23) + 0.05 * Math.sin(this.time * 0.61);
      pitch = 0.02 * Math.sin(this.time * 0.4);
      yaw += this.sleep * 0.3 * (this.id.length % 2 ? 1 : -1);
      pitch -= this.sleep * 0.38;
    }
    // Keep a bitten head almost still, since the insect is standing on it.
    const calm = this.bitten ? 1.6 : 0.28;
    if (this.bitten) {
      yaw = this.lookYaw;
      pitch = this.lookPitch;
    }
    this.lookYaw = lerp(this.lookYaw, yaw, ease(dt, calm));
    this.lookPitch = lerp(this.lookPitch, pitch, ease(dt, calm));
    for (const [n, k] of [
      ['neck_01', 0.4],
      ['head', 0.6],
    ] as const) {
      turnWorld(b[n], q.setFromAxisAngle(UP, -this.lookYaw * k));
      turnWorld(b[n], q.setFromAxisAngle(this.right, this.lookPitch * k));
    }
  }

  /** Twists and bends the back while the other hand stays in place. */
  private bend(axis: Vector3, lean: number, twist: number, other: Side) {
    const b = this.bones,
      up = b[`upperarm_${other}`],
      lo = b[`lowerarm_${other}`],
      ha = b[`hand_${other}`],
      elbow = worldPos(lo, new Vector3()),
      wrist = worldPos(ha, new Vector3()),
      hold = ha.getWorldQuaternion(new Quaternion());
    for (const n of ['spine_01', 'spine_02', 'spine_03']) {
      turnWorld(b[n], q.setFromAxisAngle(axis, lean / 3));
      turnWorld(b[n], q.setFromAxisAngle(UP, twist / 3));
    }
    // Keep the gaze direction while the chest turns.
    turnWorld(b.neck_01, q.setFromAxisAngle(UP, -twist * 0.6));
    reach(up, lo, ha, wrist, elbow.sub(worldPos(up, new Vector3())));
    turnWorld(ha, hold.multiply(ha.getWorldQuaternion(qa).invert()));
  }

  private strike(dt: number, pose: HostPose) {
    const s = pose.strike,
      b = this.bones;
    if (s && !this.wasStriking) {
      this.armSide = this.chooseArm(s.target) ?? 'l';
      this.startle = 1;
    }
    this.wasStriking = !!s;
    this.armBlend = lerp(this.armBlend, s ? 1 : 0, ease(dt, s ? 0.07 : 0.22));
    if (s) {
      this.aimAt.copy(s.target);
      this.aimNormal.copy(s.normal);
    }
    if (this.armBlend < 0.004 && this.lean < 0.004) {
      this.lean = this.cross = 0;
      return;
    }
    const side = this.armSide,
      up = b[`upperarm_${side}`],
      lo = b[`lowerarm_${side}`],
      ha = b[`hand_${side}`];
    const S = worldPos(up, new Vector3()),
      len = this.armLength(side);
    // Lean in when the target is out of reach.
    const short = clamp(this.aimAt.distanceTo(S) - len * 0.93, 0, LEAN);
    this.lean = lerp(this.lean, s ? short / 0.5 : 0, ease(dt, s ? 0.1 : 0.3));
    // For cross-body reaches, turn the shoulder and lead with the elbow so the arm clears the chest.
    const out = side === 'l' ? 1 : -1,
      over =
        clamp((-out * p1.copy(this.aimAt).sub(S).dot(this.right)) / 0.32, 0, 1) *
        clamp(1 - (this.aimAt.y - S.y) / 0.12, 0, 1);
    this.cross = lerp(this.cross, s ? over : 0, ease(dt, s ? 0.1 : 0.3));
    if (this.lean > 0.002 || this.cross > 0.002) {
      const axis = p1.copy(this.aimAt).sub(S).setY(0).normalize();
      axis.crossVectors(UP, axis).normalize();
      this.bend(axis.clone(), this.lean, -out * 0.62 * this.cross, side === 'l' ? 'r' : 'l');
      worldPos(up, S);
    }
    this.fromU.copy(up.quaternion);
    this.fromL.copy(lo.quaternion);
    this.fromH.copy(ha.quaternion);
    // Palm path: draw back, pause, then strike in a straight line.
    const t = s ? s.time : 9,
      warn = s ? s.warn : 1,
      slam = 0.13;
    const fall = s ? clamp((t - (warn - slam)) / slam, 0, 1) : 1,
      k = fall * fall * (3 - 2 * fall),
      rise = smoothstep(0, warn * 0.55, t);
    const back = 0.3 * rise * (1 - k),
      n = p2.copy(this.aimNormal).addScaledVector(this.facing, 0.25).addScaledVector(UP, 0.35).normalize();
    const palmAt = this.aimAt
      .clone()
      .addScaledVector(n, back)
      .addScaledVector(this.aimNormal, 0.02 - 0.012 * k);
    palmAt
      .addScaledVector(this.right, out * 0.1 * rise * (1 - k))
      .addScaledVector(this.facing, 0.16 * this.cross * (1 - k));
    // Palm faces the skin, fingers in line with the forearm.
    const face = this.aimNormal.clone().negate(),
      along = palmAt.clone().sub(S);
    along.addScaledVector(face, -along.dot(face));
    if (along.lengthSq() < 1e-4) along.copy(UP).addScaledVector(face, -UP.dot(face));
    along.normalize();
    const wrist = palmAt.clone().addScaledVector(along, -PALM);
    reach(
      up,
      lo,
      ha,
      wrist,
      p3
        .copy(this.right)
        .multiplyScalar(out * 0.7)
        .addScaledVector(UP, -0.8 + 0.5 * this.cross)
        .addScaledVector(this.facing, -0.1 + 1.5 * this.cross),
    );
    this.orientHand(side, along, face);
    const w = this.armBlend;
    up.quaternion.slerpQuaternions(this.fromU, qa.copy(up.quaternion), w);
    lo.quaternion.slerpQuaternions(this.fromL, qa.copy(lo.quaternion), w);
    ha.quaternion.slerpQuaternions(this.fromH, qa.copy(ha.quaternion), w);
    for (const f of ['index', 'middle', 'ring', 'pinky'])
      for (const j of ['01', '02', '03']) {
        const x = b[`${f}_${j}_${side}`];
        x.quaternion.slerp(this.straight(x), w * 0.85);
      }
    up.updateMatrixWorld(true);
  }
  /** Opens the fingers for a slap. The bind pose is an open hand. */
  private readonly opened = new Map<Bone, Quaternion>();
  private straight(x: Bone) {
    let s = this.opened.get(x);
    if (!s) {
      const k = this.skin.skeleton,
        i = k.bones.indexOf(x),
        j = k.bones.indexOf(x.parent as Bone);
      s = new Quaternion().setFromRotationMatrix(
        k.boneInverses[j].clone().multiply(k.boneInverses[i].clone().invert()),
      );
      this.opened.set(x, s);
    }
    return s;
  }
  private orientHand(side: Side, along: Vector3, face: Vector3) {
    const b = this.bones,
      h = b[`hand_${side}`],
      o = worldPos(h, p1).clone(),
      m = worldPos(b[`middle_01_${side}`], p2).clone().sub(o).normalize();
    const across = worldPos(b[`pinky_01_${side}`], p2)
      .clone()
      .sub(worldPos(b[`index_01_${side}`], p3));
    across.addScaledVector(m, -across.dot(m)).normalize();
    basisQuat(m, across, m.clone().cross(across), q);
    const wantAcross = (side === 'l' ? along.clone().cross(face) : face.clone().cross(along)).normalize();
    basisQuat(along, wantAcross, along.clone().cross(wantAcross), qa);
    turnWorld(h, qa.multiply(q.invert()));
  }

  private face(dt: number, pose: HostPose) {
    const hab = this.habit,
      m = pose.mood;
    this.blinkIn -= dt;
    if (this.blinkIn < 0) {
      this.blinkIn = hab.blink * (0.5 + Math.random());
      this.blinkT = 0;
    }
    this.blinkT = Math.min(1, this.blinkT + dt / 0.2);
    const tight = pose.strike ? smoothstep(pose.strike.warn - 0.12, pose.strike.warn, pose.strike.time) : 0;
    const lid = Math.max(
      this.blinkT < 1 ? Math.sin(this.blinkT * Math.PI) : 0,
      hab.sleepy * (1 - this.wake),
      this.sleep,
      tight * 0.8,
    );
    if (!this.bitten) {
      this.morph('eyeBlinkLeft', lid);
      this.morph('eyeBlinkRight', lid);
    }
    const wide = this.bitten ? 0 : clamp(this.startle + (m === 'searching' ? 0.35 : 0), 0, 1) * (1 - lid);
    this.morph('eyeWideLeft', wide);
    this.morph('eyeWideRight', wide);
    const cross = m === 'suspicious' ? 0.6 : m === 'striking' ? 0.9 : m === 'searching' ? 0.5 : 0,
      still = this.bitten ? 0.25 : 1;
    this.brow = lerp(this.brow, cross, ease(dt, 0.2));
    this.morph('browDownLeft', this.brow * still);
    this.morph('browDownRight', this.brow * still);
    this.morph('browInnerUp', this.startle * 0.8 * still);
    this.morph('mouthFrownLeft', this.brow * 0.5 * still);
    this.morph('mouthFrownRight', this.brow * 0.5 * still);
    this.mouth = lerp(this.mouth, this.speech, ease(dt, 0.035));
    const chat = this.mouth * 0.45,
      doze =
        Math.max(hab.sleepy, this.sleep) * 0.18 * (1 - this.wake) * (1 + 0.4 * Math.sin(this.time * 1.25));
    this.morph('jawOpen', Math.max(0, chat, doze, this.startle * 0.3) * still);
  }
  private brow = 0;
  private mouth = 0;
}

function segment(p: Vector3, a: Vector3, b: Vector3) {
  const ab = b.clone().sub(a),
    t = clamp(p.clone().sub(a).dot(ab) / Math.max(1e-9, ab.lengthSq()), 0, 1);
  return ab.multiplyScalar(t).add(a).distanceTo(p);
}
