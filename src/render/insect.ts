import {
  Color,
  CylinderGeometry,
  DirectionalLight,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Matrix4,
  Mesh,
  MeshPhysicalMaterial,
  PerspectiveCamera,
  PointLight,
  Quaternion,
  Scene,
  Vector3,
  type Texture,
} from 'three';
import { clamp, ease, lerp } from '../sim/math';

const MM = 0.001;
/** Instanced tapering tubes. Each follows a four-point curve evaluated in the vertex shader. */
class Tubes {
  readonly mesh: Mesh;
  private readonly data: Record<'p0' | 'p1' | 'p2' | 'p3' | 'look' | 'tint', InstancedBufferAttribute>;
  constructor(
    readonly count: number,
    round: number,
    along: number,
    material: MeshPhysicalMaterial,
  ) {
    const src = new CylinderGeometry(1, 1, 1, round, along, true).translate(0, 0.5, 0),
      g = new InstancedBufferGeometry();
    g.index = src.index;
    g.setAttribute('position', src.attributes.position);
    g.setAttribute('normal', src.attributes.normal);
    g.setAttribute('uv', src.attributes.uv);
    g.instanceCount = count;
    const add = (n: string, size: number) => {
      const a = new InstancedBufferAttribute(new Float32Array(count * size), size);
      a.setUsage(35048);
      g.setAttribute(n, a);
      return a;
    };
    this.data = {
      p0: add('p0', 3),
      p1: add('p1', 3),
      p2: add('p2', 3),
      p3: add('p3', 3),
      look: add('look', 4),
      tint: add('tint', 4),
    };
    this.mesh = new Mesh(g, material);
    this.mesh.frustumCulled = false;
  }
  /** r0, r1: thickness at both ends. bands: pale rings along it. glow: blood inside, 0 to 1. */
  set(
    i: number,
    a: Vector3,
    b: Vector3,
    c: Vector3,
    d: Vector3,
    r0: number,
    r1: number,
    tint: Color,
    bands = 0,
    glow = 0,
    bulge = 0,
  ) {
    const k = this.data;
    a.toArray(k.p0.array, i * 3);
    b.toArray(k.p1.array, i * 3);
    c.toArray(k.p2.array, i * 3);
    d.toArray(k.p3.array, i * 3);
    k.look.setXYZW(i, r0, r1, bands, bulge);
    k.tint.setXYZW(i, tint.r, tint.g, tint.b, glow);
  }
  flush() {
    for (const a of Object.values(this.data)) a.needsUpdate = true;
  }
}
const tubeMaterial = (flow: { value: number }) => {
  const m = new MeshPhysicalMaterial({
    roughness: 0.34,
    clearcoat: 0.5,
    clearcoatRoughness: 0.3,
    sheen: 0.4,
    sheenColor: new Color(0.6, 0.45, 0.3),
  });
  m.onBeforeCompile = s => {
    s.uniforms.uFlow = flow;
    s.vertexShader = s.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
      attribute vec3 p0, p1, p2, p3; attribute vec4 look, tint; varying vec4 vTint; varying vec2 vAlong;
      vec3 bez( float t ){
        float u = 1.0 - t;
        return u * u * u * p0 + 3.0 * u * u * t * p1 + 3.0 * u * t * t * p2 + t * t * t * p3;
      }
      vec3 tan3( float t ){
        float u = 1.0 - t;
        return normalize( 3.0 * u * u * ( p1 - p0 ) + 6.0 * u * t * ( p2 - p1 ) + 3.0 * t * t * ( p3 - p2 ) + vec3( 1e-9 ) );
      }
    `,
      )
      .replace(
        '#include <beginnormal_vertex>',
        `
          float at = position.y;
          vec3 T = tan3( at );
          vec3 A = normalize( cross( T, abs( T.x ) > 0.9 ? vec3( 0.0, 1.0, 0.0 ) : vec3( 1.0, 0.0, 0.0 ) ) ), B = cross( T, A );
        vec3 objectNormal = normalize( A * normal.x + B * normal.z );
        vTint = tint;
        vAlong = vec2( at, look.z );
      `,
      )
      .replace(
        '#include <begin_vertex>',
        `
          float rad = mix( look.x, look.y, at ) * ( 1.0 + look.w * sin( at * 3.14159 ) );
          vec3 transformed = bez( at ) + ( A * position.x + B * position.z ) * rad;
        `,
      );
    s.fragmentShader = s.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying vec4 vTint; varying vec2 vAlong; uniform float uFlow;',
      )
      .replace(
        '#include <color_fragment>',
        `
          diffuseColor.rgb = vTint.rgb;
          float band = vAlong.y > 0.0 ? smoothstep( 0.78, 0.90, sin( vAlong.x * vAlong.y * 6.2832 ) ) : 0.0;
          diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.74, 0.66, 0.54 ), band );
        diffuseColor.rgb *= 0.86 + 0.14 * sin( vAlong.x * 420.0 );`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `
          float slug = 0.55 + 0.45 * sin( vAlong.x * 30.0 + uFlow * 9.0 );
          totalEmissiveRadiance += vTint.a * vec3( 1.25, 0.045, 0.025 ) * slug;
        `,
      );
  };
  return m;
};

const HAIRS = 13,
  PER = 9;
const v = (x: number, y: number, z: number) => new Vector3(x * MM, y * MM, z * MM);
const DARK = new Color(0.045, 0.03, 0.022),
  BROWN = new Color(0.16, 0.095, 0.055),
  AMBER = new Color(0.42, 0.22, 0.09);

/** First-person view of the insect: needle, antennae and front legs. Drawn after the room in its own scene. */
export class InsectView {
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(78, 1, 0.0003, 0.2);
  private readonly flow = { value: 0 };
  private readonly big: Tubes;
  private readonly fine: Tubes;
  private readonly lamp = new DirectionalLight(0xffc48a, 1.6);
  private readonly red = new PointLight(0xff2010, 0, 0.1, 1);
  private plant = 0;
  private fan = 0;
  private sway = new Vector3();
  private last = new Quaternion();
  private t = 0;
  private readonly inv = new Matrix4();

  constructor() {
    const m = tubeMaterial(this.flow);
    this.big = new Tubes(16, 14, 28, m);
    this.fine = new Tubes(2 * HAIRS * PER + 60, 4, 5, m);
    this.red.position.set(0, -0.012, -0.012);
    this.scene.add(this.big.mesh, this.fine.mesh, this.lamp, this.lamp.target, this.red);
  }
  /** Light on the legs, from the main light of the room. */
  light(color: number, power: number) {
    this.lamp.color.set(color);
    this.lamp.intensity = power;
  }
  get environment(): Texture | null {
    return this.scene.environment;
  }
  set environment(t: Texture) {
    this.scene.environment = t;
    this.scene.environmentIntensity = 1.4;
  }

  /**
   * feet: left foot, right foot and needle tip in world space, or null in the air.
   * planted, pierced, drinking: 0 to 1.
   */
  update(
    dt: number,
    view: PerspectiveCamera,
    lampAt: Vector3,
    feet: Vector3[] | null,
    state: { planted: number; pierced: number; drinking: number; speed: number; fill: number },
  ) {
    this.t += dt;
    const t = this.t;
    this.camera.fov = view.fov;
    this.camera.aspect = view.aspect;
    this.camera.updateProjectionMatrix();
    this.plant = lerp(this.plant, state.planted, ease(dt, 0.09));
    this.fan = lerp(this.fan, state.pierced, ease(dt, 0.12));
    this.flow.value += dt * state.drinking;
    // Lag behind quick turns.
    const turn = this.last.invert().multiply(view.quaternion);
    this.sway.lerp(new Vector3(clamp(turn.y * 26, -1, 1), clamp(-turn.x * 26, -1, 1), 0), ease(dt, 0.08));
    this.last.copy(view.quaternion);
    this.inv.copy(view.matrixWorldInverse);
    const toEye = (p: Vector3) => p.clone().applyMatrix4(this.inv);
    this.lamp.position.copy(lampAt).applyMatrix4(this.inv).normalize();
    this.red.intensity = 0.00022 * state.drinking * (1 + 0.3 * Math.sin(t * 6));
    const S = this.sway,
      hum = (k: number) => 0.035 * Math.sin(t * 61 + k * 2) * (1 - this.plant),
      back = state.speed * 0.8,
      p = this.plant;

    // Needle: the outer sheath bends aside while the inner bundle goes in.
    const root = v(0, -3.6, -1.6),
      airTip = v(S.x * 0.5 + 0.1 * Math.sin(t * 1.3), -5.1 + S.y * 0.4 + 0.12 * Math.sin(t * 1.9), -11.5),
      tip = feet ? airTip.clone().lerp(toEye(feet[2]), p) : airTip;
    const mid = (k: number, off: Vector3) => root.clone().lerp(tip, k).add(off),
      pull = this.fan * p,
      dive = tip
        .clone()
        .sub(root)
        .normalize()
        .multiplyScalar(0.9 * MM * pull);
    this.big.set(
      0,
      root,
      mid(0.33, v(0, 0.25 + 0.4 * p, 0)),
      mid(0.7, v(0, 0.2 + 0.3 * p, 0)),
      tip.clone().add(dive),
      0.085 * MM,
      0.03 * MM,
      AMBER,
      0,
      state.drinking * 1.1,
    );
    this.big.set(
      1,
      root.clone().add(v(0, -0.12, 0.1)),
      mid(0.35, v(0.9 * pull, 0.1 + 1.5 * pull, 0.8 * pull)),
      mid(0.75, v(1.5 * pull, 0.05 + 2.1 * pull, 0)),
      tip.clone().add(v(0.18 * pull, 0.05, 0.1 * pull)),
      0.17 * MM,
      0.075 * MM,
      DARK,
      0,
      0,
      0.15,
    );
    for (let i = 0; i < 4; i++) {
      const s = i - 1.5,
        spread = pull * s;
      this.big.set(
        2 + i,
        root,
        mid(0.4, v(0.45 * spread, 0.35 * Math.abs(spread), 0)),
        mid(0.78, v(1.25 * spread, 0.5 - 0.1 * Math.abs(spread), 0)),
        tip.clone().add(v(0.42 * spread, 0.02, 0.15 * Math.abs(spread))),
        0.028 * MM,
        0.009 * MM,
        AMBER,
        0,
        state.drinking * 0.25,
      );
    }

    let h = 0;
    for (const s of [-1, 1]) {
      const k = s < 0 ? 0 : 1,
        wave = 0.35 * Math.sin(t * 1.7 + k * 1.9) + 0.12 * Math.sin(t * 4.1 + k);
      // Antennae.
      const a = v(s * 1.9, -4.6, -2.6),
        b = v(s * 3.4, -4.0 + hum(k), -5.2),
        c = v(s * (6.4 + 0.3 * wave) + S.x * 0.9, -4.6 + S.y * 0.7 + 0.7 * p, -9 + back * 0.4),
        d = v(
          s * (10.2 + 0.9 * wave) + S.x * 2.2,
          -4.0 + 0.7 * wave + S.y * 1.6 - back * 0.5 + 0.8 * p,
          -13 + back,
        );
      this.big.set(6 + k, a, b, c, d, 0.085 * MM, 0.022 * MM, BROWN, 0);
      const at = (u: number) => {
        const w = 1 - u;
        return a
          .clone()
          .multiplyScalar(w * w * w)
          .addScaledVector(b, 3 * w * w * u)
          .addScaledVector(c, 3 * w * u * u)
          .addScaledVector(d, u * u * u);
      };
      for (let i = 0; i < HAIRS; i++) {
        const u = 0.12 + 0.86 * (i / HAIRS),
          o = at(u),
          dir = at(Math.min(1, u + 0.02))
            .sub(at(u - 0.02))
            .normalize(),
          x = new Vector3(0, 1, 0).cross(dir).normalize(),
          y = dir.clone().cross(x);
        for (let j = 0; j < PER; j++) {
          const g = (j / PER) * 6.283 + i * 1.3,
            len = (0.75 + 0.5 * Math.sin(i * 7 + j * 3)) * (1.1 - 0.5 * u) * MM,
            e = x.clone().multiplyScalar(Math.cos(g)).addScaledVector(y, Math.sin(g)),
            end = o
              .clone()
              .addScaledVector(e, len)
              .addScaledVector(dir, len * 0.75);
          this.fine.set(
            h++,
            o,
            o
              .clone()
              .addScaledVector(e, len * 0.4)
              .addScaledVector(dir, len * 0.12),
            o
              .clone()
              .addScaledVector(e, len * 0.75)
              .addScaledVector(dir, len * 0.4),
            end,
            0.011 * MM,
            0.003 * MM,
            BROWN,
          );
        }
      }
      // Palps, on either side of the needle.
      this.big.set(
        8 + k,
        v(s * 0.55, -3.4, -1.7),
        v(s * 0.75, -3.2, -2.6),
        v(s * 0.85, -3.5, -3.4),
        v(s * (0.8 + 0.3 * p), -3.9, -4.3),
        0.13 * MM,
        0.17 * MM,
        DARK,
        3,
      );
      // Front legs: folded in flight, planted on landing.
      const hip = v(s * 3.6, -7.2, 0.5),
        dangle = 0.4 * Math.sin(t * 2.3 + k * 2),
        foot = v(s * (4.3 + S.x * s * 0.8), -7.0 + dangle * 0.5 + S.y - 0.3 * hum(k), -9.6 + back * 1.6);
      if (feet) foot.lerp(toEye(feet[k]), p);
      const knee = hip
          .clone()
          .lerp(foot, 0.42)
          .add(v(s * (3.2 + 0.6 * p), 4.3 + 0.8 * p + 0.3 * dangle, 0.4)),
        ankle = knee
          .clone()
          .lerp(foot, 0.66)
          .add(v(s * 0.55, 0.2, 0.5 * (1 - p)));
      this.big.set(
        10 + k * 3,
        hip,
        hip
          .clone()
          .lerp(knee, 0.35)
          .add(v(s * 0.25, 0.1, 0)),
        hip
          .clone()
          .lerp(knee, 0.75)
          .add(v(s * 0.1, 0.1, 0)),
        knee,
        0.27 * MM,
        0.2 * MM,
        DARK,
        2.0,
        0,
        0.12,
      );
      this.big.set(
        11 + k * 3,
        knee,
        knee
          .clone()
          .lerp(ankle, 0.3)
          .add(v(s * 0.1, 0.05, 0)),
        knee.clone().lerp(ankle, 0.7),
        ankle,
        0.19 * MM,
        0.115 * MM,
        DARK,
        3.0,
      );
      this.big.set(
        12 + k * 3,
        ankle,
        ankle.clone().lerp(foot, 0.4),
        ankle
          .clone()
          .lerp(foot, 0.8)
          .add(v(0, -0.05, 0.2)),
        foot,
        0.105 * MM,
        0.06 * MM,
        DARK,
        4.0,
      );
      // Leg spines and claws.
      const shin = ankle.clone().sub(knee);
      for (let j = 0; j < 26; j++) {
        const o = knee.clone().addScaledVector(shin, (j + 0.5) / 26),
          g = j * 2.4,
          e = v(Math.cos(g), 0.3, Math.sin(g)).multiplyScalar(0.55).addScaledVector(shin, 0.07),
          end = o.clone().add(e);
        this.fine.set(
          h++,
          o,
          o.clone().lerp(end, 0.33),
          o.clone().lerp(end, 0.66),
          end,
          0.024 * MM,
          0.004 * MM,
          DARK,
        );
      }
      for (const c2 of [-1, 1]) {
        const e = foot.clone().add(v(c2 * 0.28, -0.12 * (1 - p), -0.28));
        this.fine.set(
          h++,
          foot,
          foot.clone().add(v(c2 * 0.16, 0.12, -0.05)),
          foot.clone().add(v(c2 * 0.27, 0.1, -0.16)),
          e,
          0.04 * MM,
          0.01 * MM,
          DARK,
        );
      }
    }
    this.big.flush();
    this.fine.flush();
  }
}
