import { BufferAttribute, BufferGeometry, Group, Mesh, Ray, Vector3 } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { MeshBVH, type HitPointInfo } from 'three-mesh-bvh';
import type { HostBody, World } from '../sim/types';
import layout from './layout.json';

export { layout };
export const v3 = (a: number[]) => new Vector3(a[0], a[1], a[2]);
export const WINDOW = v3(layout.window.pos);
/** Tear in the window screen: entry and exit. */
export const HOLE = 0.2;
const [W, H, D] = layout.size;
/** Objects without collision. */
const SOFT = new Set(['leaf', 'glow']);
const away = new Vector3(),
  ray = new Ray();

export class RoomWorld implements World {
  readonly entry = WINDOW.clone().add(new Vector3(0, 0, 0.55));
  readonly entryYaw = 0;
  readonly exit = WINDOW.clone();
  readonly exitNormal = new Vector3(0, 0, 1);
  readonly exitRadius = HOLE + 0.03;
  readonly zapper = v3(layout.zapper);
  readonly hosts: HostBody[] = [];
  private readonly bvh: MeshBVH;
  private readonly found: HitPointInfo = { point: new Vector3(), distance: 0, faceIndex: 0 };

  constructor(room: Group) {
    room.updateWorldMatrix(true, true);
    const parts: BufferGeometry[] = [];
    room.traverse(o => {
      if (!(o instanceof Mesh) || SOFT.has(o.material.name)) return;
      // Unpack quantised positions for collision.
      const src = o.geometry.attributes.position,
        pos = new Float32Array(src.count * 3),
        p = new Vector3();
      for (let i = 0; i < src.count; i++)
        p.fromBufferAttribute(src, i)
          .applyMatrix4(o.matrixWorld)
          .toArray(pos, i * 3);
      const g = new BufferGeometry();
      g.setAttribute('position', new BufferAttribute(pos, 3));
      g.setIndex(Array.from(o.geometry.index!.array));
      parts.push(g);
    });
    this.bvh = new MeshBVH(mergeGeometries(parts), { targetLeafSize: 8 });
  }

  clearance(p: Vector3, limit: number) {
    return this.bvh.closestPointToPoint(p, this.found, 0, limit)?.distance ?? limit;
  }

  collide(p: Vector3, r: number) {
    let hit = false;
    // Two passes resolve corners.
    for (let i = 0; i < 3; i++) {
      const c = this.bvh.closestPointToPoint(p, this.found, 0, r);
      if (!c || c.distance >= r) break;
      hit = true;
      away.copy(p).sub(c.point);
      if (away.lengthSq() < 1e-10) away.set(-p.x, 1.2 - p.y, -p.z);
      p.copy(c.point).addScaledVector(away.normalize(), r * 1.001);
    }
    // The screen is solid except for the tear.
    const inOpening =
      Math.abs(p.x - WINDOW.x) < layout.window.w / 2 && Math.abs(p.y - WINDOW.y) < layout.window.h / 2;
    const free = Math.hypot(p.x - WINDOW.x, p.y - WINDOW.y) < HOLE;
    if (!free && p.z > D / 2 - r) {
      p.z = D / 2 - r;
      hit = true;
    }
    if (!inOpening) {
      const x = Math.min(W / 2 - r, Math.max(-W / 2 + r, p.x)),
        y = Math.min(H - r, Math.max(r, p.y)),
        z = Math.max(-D / 2 + r, p.z);
      if (x !== p.x || y !== p.y || z !== p.z) {
        p.set(x, y, z);
        hit = true;
      }
    }
    return hit;
  }
  trace(p: Vector3, dir: Vector3, limit: number) {
    ray.origin.copy(p);
    ray.direction.copy(dir);
    return this.bvh.raycastFirst(ray, 2, 0, limit)?.distance ?? limit;
  }
  /** First solid hit along a line, for occlusion tests. */
  blocked(a: Vector3, b: Vector3) {
    const d = away.copy(b).sub(a),
      far = d.length();
    ray.origin.copy(a);
    ray.direction.copy(d.divideScalar(far));
    return !!this.bvh.raycastFirst(ray, 2, 0.02, far - 0.02);
  }
}
