import {
  BufferAttribute,
  CapsuleGeometry,
  CylinderGeometry,
  Mesh,
  MeshStandardMaterial,
  Quaternion,
  SphereGeometry,
  Vector3,
  type BufferGeometry,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Human } from './human';
import { basisQuat } from './rig';

const UP = new Vector3(0, 1, 0);
function shape() {
  const parts: BufferGeometry[] = [],
    add = (g: BufferGeometry, c: [number, number, number]) => {
      const n = g.attributes.position.count,
        a = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) a.set(c, i * 3);
      g.setAttribute('color', new BufferAttribute(a, 3));
      parts.push(g);
    },
    shell: [number, number, number] = [0.7, 0.68, 0.64],
    dark: [number, number, number] = [0.05, 0.05, 0.055];
  add(new CapsuleGeometry(0.021, 0.074, 8, 20).rotateZ(Math.PI / 2).scale(1, 0.78, 1.35), shell);
  for (const s of [-1, 1]) {
    add(
      new CapsuleGeometry(0.0165, 0.046, 8, 18)
        .rotateX(Math.PI / 2)
        .rotateY(s * 0.32)
        .rotateX(0.28)
        .translate(s * 0.056, -0.008, 0.032),
      shell,
    );
    add(new CylinderGeometry(0.0038, 0.005, 0.012, 14).translate(s * 0.022, 0.02, 0.012), dark);
    add(new SphereGeometry(0.0078, 18, 10).scale(1, 0.38, 1).translate(s * 0.022, 0.0265, 0.012), dark);
    add(
      new CapsuleGeometry(0.0045, 0.02, 6, 12).rotateZ(Math.PI / 2).translate(s * 0.043, 0.008, -0.027),
      dark,
    );
  }
  const dots: [number, number, [number, number, number]][] = [
    [0, -1, [0.85, 0.6, 0.05]],
    [1, 0, [0.65, 0.04, 0.03]],
    [0, 1, [0.05, 0.38, 0.12]],
    [-1, 0, [0.04, 0.14, 0.55]],
  ];
  for (const [x, z, c] of dots)
    add(
      new SphereGeometry(0.0037, 12, 8)
        .scale(1, 0.6, 1)
        .translate(0.05 + x * 0.0085, 0.0165, -0.006 + z * 0.0085),
      c,
    );
  for (const turn of [0, Math.PI / 2])
    add(
      new CapsuleGeometry(0.003, 0.013, 4, 10)
        .rotateZ(Math.PI / 2)
        .rotateY(turn)
        .translate(-0.05, 0.0165, -0.006),
      dark,
    );
  return mergeGeometries(parts);
}

/** Game controller held by the teen. Stays in one hand while the other slaps. */
export class Gamepad extends Mesh<BufferGeometry, MeshStandardMaterial> {
  private readonly held = {
    l: { p: new Vector3(), q: new Quaternion() },
    r: { p: new Vector3(), q: new Quaternion() },
  };
  constructor(private readonly owner: Human) {
    super(shape(), new MeshStandardMaterial({ vertexColors: true, roughness: 0.42, name: 'gamepad' }));
    this.castShadow = this.receiveShadow = true;
    this.frustumCulled = false;
    owner.root.updateMatrixWorld(true);
    const b = owner.bones,
      palm = (s: 'l' | 'r') =>
        b[`hand_${s}`]
          .getWorldPosition(new Vector3())
          .lerp(b[`middle_01_${s}`].getWorldPosition(new Vector3()), 0.95),
      L = palm('l'),
      R = palm('r');
    const x = R.clone().sub(L).normalize(),
      wrists = b.hand_l
        .getWorldPosition(new Vector3())
        .add(b.hand_r.getWorldPosition(new Vector3()))
        .multiplyScalar(0.5),
      at = L.clone().add(R).multiplyScalar(0.5);
    // The far edge points away from the wrists, tilted up slightly.
    const away = at.clone().sub(wrists);
    away.addScaledVector(UP, 0.02).addScaledVector(x, -away.dot(x)).normalize();
    const z = away.clone().negate(),
      y = z.clone().cross(x).normalize(),
      turn = basisQuat(x, y, z, new Quaternion());
    at.addScaledVector(away, 0.004);
    for (const s of ['l', 'r'] as const) {
      const h = b[`hand_${s}`],
        hq = h.getWorldQuaternion(new Quaternion()).invert();
      this.held[s].p.copy(at).sub(h.getWorldPosition(new Vector3())).applyQuaternion(hq);
      this.held[s].q.copy(hq).multiply(turn);
    }
  }
  follow() {
    const { side, amount } = this.owner.reaching,
      free = side === 'l' ? 'r' : 'l',
      w = 0.5 + 0.5 * Math.min(1, amount * 3),
      a = this.hold(free),
      b = this.hold(side);
    this.position.lerpVectors(b.p, a.p, w);
    this.quaternion.slerpQuaternions(b.q, a.q, w);
  }
  private hold(s: 'l' | 'r') {
    const h = this.owner.bones[`hand_${s}`],
      q = h.getWorldQuaternion(new Quaternion());
    return {
      p: this.held[s].p.clone().applyQuaternion(q).add(h.getWorldPosition(new Vector3())),
      q: q.multiply(this.held[s].q),
    };
  }
}
