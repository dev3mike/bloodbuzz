import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  Matrix4,
  SkinnedMesh,
  Vector3,
  type Mesh,
  type Ray,
} from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import type { HitPointInfo } from 'three-mesh-bvh';

/** CPU copy of a skinned mesh, for collision and surface queries. */
export class SkinSource {
  readonly count: number;
  readonly pos: Float32Array;
  readonly normal: Float32Array;
  private readonly bone: Uint16Array;
  private readonly weight: Float32Array;
  private readonly palette: Float32Array;
  private readonly morphs: { index: number; delta: Float32Array }[] = [];

  constructor(readonly mesh: SkinnedMesh) {
    const g = mesh.geometry,
      p = g.attributes.position,
      n = g.attributes.normal,
      j = g.attributes.skinIndex,
      w = g.attributes.skinWeight;
    this.count = p.count;
    this.pos = new Float32Array(p.count * 3);
    this.normal = new Float32Array(p.count * 3);
    this.bone = new Uint16Array(p.count * 4);
    this.weight = new Float32Array(p.count * 4);
    for (let i = 0; i < p.count; i++) {
      this.pos.set([p.getX(i), p.getY(i), p.getZ(i)], i * 3);
      this.normal.set([n.getX(i), n.getY(i), n.getZ(i)], i * 3);
      this.bone.set([j.getX(i), j.getY(i), j.getZ(i), j.getW(i)], i * 4);
      const a = w.getX(i),
        b = w.getY(i),
        c = w.getZ(i),
        d = w.getW(i),
        s = a + b + c + d || 1;
      this.weight.set([a / s, b / s, c / s, d / s], i * 4);
    }
    this.palette = new Float32Array(mesh.skeleton.bones.length * 16);
    g.morphAttributes.position?.forEach((m, index) => {
      const delta = new Float32Array(m.count * 3);
      for (let i = 0; i < m.count; i++) delta.set([m.getX(i), m.getY(i), m.getZ(i)], i * 3);
      this.morphs.push({ index, delta });
    });
  }

  /** Updates world-space bone matrices. Call after the skeleton moves. */
  refresh() {
    const { bones, boneInverses } = this.mesh.skeleton;
    for (let i = 0; i < bones.length; i++)
      m1.multiplyMatrices(bones[i].matrixWorld, boneInverses[i])
        .multiply(this.mesh.bindMatrix)
        .toArray(this.palette, i * 16);
  }

  /** Writes every vertex in world space. Ignores morph targets, which are too small to affect collision. */
  bake(out: Float32Array, offset: number) {
    const { pos, bone, weight, palette: m } = this;
    for (let i = 0, o = offset; i < this.count; i++, o += 3) {
      const x = pos[i * 3],
        y = pos[i * 3 + 1],
        z = pos[i * 3 + 2];
      let X = 0,
        Y = 0,
        Z = 0;
      for (let k = i * 4; k < i * 4 + 4; k++) {
        const w = weight[k];
        if (w === 0) continue;
        const b = bone[k] * 16;
        X += w * (m[b] * x + m[b + 4] * y + m[b + 8] * z + m[b + 12]);
        Y += w * (m[b + 1] * x + m[b + 5] * y + m[b + 9] * z + m[b + 13]);
        Z += w * (m[b + 2] * x + m[b + 6] * y + m[b + 10] * z + m[b + 14]);
      }
      out[o] = X;
      out[o + 1] = Y;
      out[o + 2] = Z;
    }
  }

  /** World position of one vertex, including morph targets. */
  vertex(i: number, point: Vector3, normal: Vector3) {
    v1.fromArray(this.pos, i * 3);
    v2.fromArray(this.normal, i * 3);
    const power = this.mesh.morphTargetInfluences;
    if (power)
      for (const { index, delta } of this.morphs) {
        const a = power[index];
        if (a) {
          v1.x += a * delta[i * 3];
          v1.y += a * delta[i * 3 + 1];
          v1.z += a * delta[i * 3 + 2];
        }
      }
    point.set(0, 0, 0);
    normal.set(0, 0, 0);
    for (let k = i * 4; k < i * 4 + 4; k++) {
      const w = this.weight[k];
      if (w === 0) continue;
      m1.fromArray(this.palette, this.bone[k] * 16);
      point.addScaledVector(v3.copy(v1).applyMatrix4(m1), w);
      normal.addScaledVector(v3.copy(v2).transformDirection(m1), w);
    }
  }
  boneOf(i: number) {
    let best = i * 4;
    for (let k = best + 1; k < i * 4 + 4; k++) if (this.weight[k] > this.weight[best]) best = k;
    return this.mesh.skeleton.bones[this.bone[best]];
  }
}

const m1 = new Matrix4(),
  v1 = new Vector3(),
  v2 = new Vector3(),
  v3 = new Vector3();

/** Collision surface of one character, which follows the skeleton. */
export class BodySurface {
  readonly sources: SkinSource[];
  readonly geometry = new BufferGeometry();
  readonly bvh: MeshBVH;
  readonly low = new Vector3();
  readonly high = new Vector3();
  /** Triangles below this index belong to the skin mesh. */
  readonly skinTris: number;
  private readonly corners: Uint32Array;
  private readonly found: HitPointInfo = { point: new Vector3(), distance: 0, faceIndex: 0 };

  constructor(
    readonly root: { updateWorldMatrix(a: boolean, b: boolean): void },
    meshes: SkinnedMesh[],
  ) {
    this.sources = meshes.map(m => new SkinSource(m));
    const verts = this.sources.reduce((n, s) => n + s.count, 0),
      index: number[] = [];
    let base = 0;
    for (const s of this.sources) {
      const ix = s.mesh.geometry.index!;
      for (let i = 0; i < ix.count; i++) index.push(ix.getX(i) + base);
      base += s.count;
    }
    this.skinTris = this.sources[0].mesh.geometry.index!.count / 3;
    this.corners = Uint32Array.from(index);
    this.geometry.setAttribute('position', new BufferAttribute(new Float32Array(verts * 3), 3));
    this.geometry.setIndex(new BufferAttribute(this.corners.slice(), 1));
    this.write();
    // `indirect` keeps triangle indices equal to those of the drawn mesh.
    this.bvh = new MeshBVH(this.geometry, { indirect: true, targetLeafSize: 8 });
    this.measure();
  }

  private write() {
    const out = this.geometry.attributes.position.array as Float32Array;
    let o = 0;
    for (const s of this.sources) {
      s.refresh();
      s.bake(out, o);
      o += s.count * 3;
    }
  }
  private measure() {
    this.bvh.getBoundingBox(box);
    this.low.copy(box.min);
    this.high.copy(box.max);
  }
  refit() {
    this.write();
    this.bvh.refit();
    this.measure();
  }

  /** Lower bound on the distance from a point to the body. */
  gap(p: Vector3) {
    const x = Math.max(this.low.x - p.x, 0, p.x - this.high.x),
      y = Math.max(this.low.y - p.y, 0, p.y - this.high.y),
      z = Math.max(this.low.z - p.z, 0, p.z - this.high.z);
    return Math.hypot(x, y, z);
  }
  /** Whether a line passes close to the body. */
  crosses(ray: Ray) {
    box.min.copy(this.low);
    box.max.copy(this.high);
    return ray.intersectsBox(box.expandByScalar(0.1));
  }
  nearest(p: Vector3, limit: number) {
    return this.bvh.closestPointToPoint(p, this.found, 0, limit);
  }
  corner(tri: number, k: number) {
    return this.corners[tri * 3 + k];
  }

  faceNormal(tri: number, out: Vector3) {
    const a = this.geometry.attributes.position.array as Float32Array;
    v1.fromArray(a, this.corner(tri, 0) * 3);
    v2.fromArray(a, this.corner(tri, 1) * 3).sub(v1);
    v3.fromArray(a, this.corner(tri, 2) * 3).sub(v1);
    return out.crossVectors(v2, v3).normalize();
  }
  /** Barycentric weights of a point in a triangle. */
  bary(tri: number, p: Vector3) {
    const a = this.geometry.attributes.position.array as Float32Array;
    const A = v1.fromArray(a, this.corner(tri, 0) * 3),
      B = v2.fromArray(a, this.corner(tri, 1) * 3).sub(A),
      C = v3.fromArray(a, this.corner(tri, 2) * 3).sub(A);
    const x = p.x - A.x,
      y = p.y - A.y,
      z = p.z - A.z;
    const bb = B.dot(B),
      bc = B.dot(C),
      cc = C.dot(C),
      pb = x * B.x + y * B.y + z * B.z,
      pc = x * C.x + y * C.y + z * C.z,
      d = bb * cc - bc * bc || 1e-12;
    const u = Math.min(1, Math.max(0, (cc * pb - bc * pc) / d)),
      v = Math.min(1 - u, Math.max(0, (bb * pc - bc * pb) / d));
    return { u, v };
  }
  /** Current world position of a stored skin point. */
  locate(tri: number, u: number, v: number, point: Vector3, normal: Vector3) {
    const s = this.sources[0];
    s.refresh();
    point.set(0, 0, 0);
    normal.set(0, 0, 0);
    for (let k = 0; k < 3; k++) {
      const w = k === 0 ? 1 - u - v : k === 1 ? u : v;
      s.vertex(this.corner(tri, k), pt, nm);
      point.addScaledVector(pt, w);
      normal.addScaledVector(nm, w);
    }
    normal.normalize();
  }
}
const box = new Box3(),
  pt = new Vector3(),
  nm = new Vector3();

export const asSkinned = (o: unknown): o is SkinnedMesh => (o as SkinnedMesh).isSkinnedMesh === true;
export const asMesh = (o: unknown): o is Mesh => (o as Mesh).isMesh === true;
