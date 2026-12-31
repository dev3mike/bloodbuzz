import { Matrix4, Quaternion, Vector3, type Bone, type Object3D } from 'three';

const q1 = new Quaternion(),
  q2 = new Quaternion(),
  a = new Vector3(),
  b = new Vector3(),
  c = new Vector3(),
  d = new Vector3();

/** Rotates a bone by a world-space rotation. */
export function turnWorld(bone: Object3D, q: Quaternion) {
  bone.parent!.getWorldQuaternion(q1);
  bone.getWorldQuaternion(q2);
  bone.quaternion.copy(q1.invert()).multiply(q).multiply(q2);
  bone.updateMatrixWorld(true);
}

/** Aims a bone at its child along a world direction. */
export function aimBone(bone: Object3D, next: Object3D, dir: Vector3) {
  a.setFromMatrixPosition(bone.matrixWorld);
  b.setFromMatrixPosition(next.matrixWorld).sub(a).normalize();
  turnWorld(bone, q.setFromUnitVectors(b, c.copy(dir).normalize()));
}
const q = new Quaternion();

/**
 * Two-bone reach. Puts `end` at `target`, or as near as the arm allows, bending towards `pole`.
 * Returns how far short the arm fell.
 */
export function reach(upper: Object3D, lower: Object3D, end: Object3D, target: Vector3, pole: Vector3) {
  const S = a.setFromMatrixPosition(upper.matrixWorld).clone(),
    E = b.setFromMatrixPosition(lower.matrixWorld),
    H = c.setFromMatrixPosition(end.matrixWorld);
  const l1 = S.distanceTo(E),
    l2 = E.distanceTo(H),
    to = target.clone().sub(S),
    full = to.length();
  const dist = Math.min(Math.max(full, Math.abs(l1 - l2) * 1.05), (l1 + l2) * 0.998);
  to.normalize();
  const along = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist),
    out = Math.sqrt(Math.max(0, l1 * l1 - along * along));
  const side = d.copy(pole).addScaledVector(to, -pole.dot(to));
  if (side.lengthSq() < 1e-6) side.set(0, -1, 0);
  side.normalize();
  const elbow = S.clone().addScaledVector(to, along).addScaledVector(side, out),
    hand = S.clone().addScaledVector(to, dist);
  aimBone(upper, lower, elbow.clone().sub(S));
  aimBone(lower, end, hand.sub(elbow));
  return Math.max(0, full - (l1 + l2));
}

/** Stores the rest pose, so animation is added to it without drift. */
export class RestPose {
  private readonly saved = new Map<Bone, { q: Quaternion; p: Vector3 }>();
  constructor(bones: Bone[]) {
    for (const x of bones) this.saved.set(x, { q: x.quaternion.clone(), p: x.position.clone() });
  }
  restore() {
    for (const [x, s] of this.saved) {
      x.quaternion.copy(s.q);
      x.position.copy(s.p);
    }
  }
  q(x: Bone) {
    return this.saved.get(x)!.q;
  }
}

export const worldPos = (o: Object3D, out: Vector3) => out.setFromMatrixPosition(o.matrixWorld);
export const basisQuat = (x: Vector3, y: Vector3, z: Vector3, out: Quaternion) =>
  out.setFromRotationMatrix(m.makeBasis(x, y, z));
const m = new Matrix4();
