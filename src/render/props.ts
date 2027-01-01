import {
  AdditiveBlending,
  BufferAttribute,
  BoxGeometry,
  CircleGeometry,
  CylinderGeometry,
  DoubleSide,
  Group,
  InstancedMesh,
  LatheGeometry,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  ShaderMaterial,
  SphereGeometry,
  TorusGeometry,
  Vector2,
  Vector3,
  Vector4,
  type BufferGeometry,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { cloudDensity, cloudSize, type Cloud } from '../sim/hazards';
import { clamp } from '../sim/math';
import { FAN, SPRAY } from '../sim/tuning';
import { TABLE, WINDOW, layout } from '../world/room';
import { time } from './surfaces';

type Colour = [number, number, number];
/** Gives a shape one colour and a plain index, ready for merging. */
const tint = (g: BufferGeometry, c: Colour) => {
  const n = g.attributes.position.count,
    a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set(c, i * 3);
  g.setAttribute('color', new BufferAttribute(a, 3));
  return g;
};
const solid = (parts: BufferGeometry[], roughness: number, metalness = 0) => {
  const m = new Mesh(
    mergeGeometries(parts),
    new MeshStandardMaterial({ vertexColors: true, roughness, metalness }),
  );
  m.castShadow = m.receiveShadow = true;
  return m;
};
/** Soft dark spot where something stands on a surface. */
export const footprint = (radius: number) => {
  const m = new Mesh(
    new CircleGeometry(radius, 32).rotateX(-Math.PI / 2),
    new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      vertexShader:
        'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }',
      fragmentShader:
        'varying vec2 vUv; void main(){ gl_FragColor = vec4( 0.0, 0.0, 0.0, 0.55 * smoothstep( 0.5, 0.15, length( vUv - 0.5 ) ) ); }',
    }),
  );
  m.position.y = 0.002;
  return m;
};

/** Standing fan. Its head turns to `turn`, and its wind shows as faint streaks. */
export class FanView extends Group {
  private readonly head = new Group();
  private readonly blades: Mesh;
  private readonly wind: InstancedMesh;
  private spin = 0;

  constructor(hub: Vector3) {
    super();
    const cream: Colour = [0.74, 0.7, 0.6],
      steel: Colour = [0.82, 0.8, 0.74],
      teal: Colour = [0.1, 0.3, 0.32],
      y = hub.y;
    const stand = solid(
      [
        tint(new CylinderGeometry(0.17, 0.19, 0.035, 48).translate(0, 0.0175, 0), cream),
        tint(
          new CylinderGeometry(0.013, 0.016, y - 0.16, 20).translate(0, (y - 0.16) / 2 + 0.03, -0.09),
          steel,
        ),
        tint(new CylinderGeometry(0.026, 0.026, 0.1, 20).translate(0, y - 0.14, -0.09), cream),
      ],
      0.4,
      0.1,
    );
    const cage: BufferGeometry[] = [
      tint(new CylinderGeometry(0.055, 0.045, 0.15, 28).rotateX(Math.PI / 2).translate(0, 0, -0.12), cream),
      tint(new CylinderGeometry(0.016, 0.016, 0.14, 12).translate(0, -0.06, -0.09), cream),
      tint(new CylinderGeometry(0.035, 0.035, 0.008, 28).rotateX(Math.PI / 2).translate(0, 0, 0.062), teal),
    ];
    for (const [r, z] of [
      [0.215, 0],
      [0.205, 0.03],
      [0.15, 0.054],
      [0.09, 0.062],
      [0.205, -0.03],
      [0.13, -0.054],
    ])
      cage.push(tint(new TorusGeometry(r, r > 0.2 ? 0.0055 : 0.0026, 6, 56).translate(0, 0, z), steel));
    for (let i = 0; i < 36; i++) {
      const a = (i / 36) * Math.PI * 2;
      for (const side of [1, -1]) {
        const wire = new CylinderGeometry(0.0017, 0.0017, 0.185, 5)
          .rotateX(side * 0.2)
          .translate(0, 0.124, side * 0.045);
        cage.push(tint(wire.rotateZ(a), steel));
      }
    }
    const blade = (i: number) => {
      const g = new PlaneGeometry(0.11, 0.15, 6, 6),
        p = g.attributes.position;
      for (let k = 0; k < p.count; k++) {
        const u = p.getX(k) / 0.11,
          v = p.getY(k) / 0.15 + 0.5;
        p.setXYZ(
          k,
          u * 0.11 * (0.45 + 0.75 * Math.sin(v * 2.4)),
          0.035 + v * 0.15,
          u * 0.055 * (1.2 - v * 0.6),
        );
      }
      g.computeVertexNormals();
      return tint(g.rotateZ((i * Math.PI * 2) / 4), teal);
    };
    this.blades = solid([0, 1, 2, 3].map(blade), 0.35);
    (this.blades.material as MeshStandardMaterial).side = DoubleSide;
    this.head.position.y = y;
    this.head.add(solid(cage, 0.35), this.blades);
    this.wind = this.streaks();
    this.head.add(this.wind);
    this.add(stand, footprint(0.3), this.head);
    this.position.set(hub.x, 0, hub.z);
  }

  private streaks() {
    const count = 90,
      m = new InstancedMesh(
        new PlaneGeometry(1, 1, 8, 1),
        new ShaderMaterial({
          transparent: true,
          depthWrite: false,
          side: DoubleSide,
          blending: AdditiveBlending,
          uniforms: { uT: time, uTint: { value: new Vector3(1, 1, 1) } },
          vertexShader: `
            uniform float uT;
            varying vec2 vUv;
            varying float vA;
            float h( float n ){ return fract( sin( n ) * 43758.5453 ); }
            vec3 path( float z, float a, float r ){
              float w = ${FAN.radius.toFixed(2)} + z * ${FAN.spread.toFixed(2)};
              a += z * 0.9;
              return vec3( cos( a ) * r * w, sin( a ) * r * w + 0.03 * sin( z * 5.0 + a ), z );
            }
            void main(){
              float i = float( gl_InstanceID ), a = h( i ) * 6.283, r = sqrt( h( i + 31.0 ) ) * 0.85;
              float t = fract( h( i + 7.0 ) + uT * ( 0.42 + 0.25 * h( i + 3.0 ) ) ), z = t * ${FAN.range.toFixed(1)};
              float len = 0.20 + 0.25 * h( i + 11.0 );
              vec3 p = ( modelMatrix * vec4( path( z + position.x * len, a, r ), 1.0 ) ).xyz;
              vec3 q = ( modelMatrix * vec4( path( z + position.x * len + 0.02, a, r ), 1.0 ) ).xyz;
              vec3 side = normalize( cross( q - p, cameraPosition - p ) );
              float far = distance( p, cameraPosition );
              p += side * position.y * ( 0.0016 + 0.0012 * far );
              vUv = uv;
              vA = smoothstep( 0.0, 0.12, t ) * smoothstep( 1.0, 0.5, t ) * smoothstep( 0.05, 0.3, far );
              gl_Position = projectionMatrix * viewMatrix * vec4( p, 1.0 );
            }
          `,
          fragmentShader: `
            varying vec2 vUv;
            varying float vA;
            uniform vec3 uTint;
            void main(){
              float a = smoothstep( 0.0, 0.5, vUv.x ) * smoothstep( 1.0, 0.8, vUv.x ) * smoothstep( 0.5, 0.0, abs( vUv.y - 0.5 ) );
              gl_FragColor = vec4( uTint * a * vA * 0.38, 1.0 );
            }
          `,
        }),
        count,
      );
    for (let i = 0; i < count; i++) m.setMatrixAt(i, new Matrix4());
    m.frustumCulled = false;
    m.renderOrder = 6;
    return m;
  }
  /** Colour of the streaks, taken from the light in the room. */
  tint(c: Colour) {
    (this.wind.material as ShaderMaterial).uniforms.uTint.value.set(...c);
  }
  update(dt: number, turn: number, on: boolean) {
    this.head.rotation.y = turn;
    this.wind.visible = on;
    if (on) this.spin += dt * 31;
    this.blades.rotation.z = this.spin;
  }
  /** Parts that should not appear in reflections. */
  get effects() {
    return [this.wind];
  }
}

/** Bug spray machine: a can in a holder, with a lamp that blinks before each puff. */
export class SprayerView extends Group {
  private readonly lamp: Mesh<BufferGeometry, MeshBasicMaterial>;
  constructor(nozzle: Vector3) {
    super();
    const white: Colour = [0.78, 0.78, 0.74],
      green: Colour = [0.1, 0.36, 0.14],
      dark: Colour = [0.05, 0.05, 0.05],
      tall = nozzle.y - TABLE - 0.02;
    const band = new CylinderGeometry(0.0335, 0.0335, 0.05, 40, 1, true).translate(0, tall * 0.42, 0);
    this.add(
      solid(
        [
          tint(
            new LatheGeometry(
              [
                [0, 0],
                [0.03, 0],
                [0.033, 0.004],
                [0.033, tall - 0.03],
                [0.027, tall - 0.01],
                [0.012, tall - 0.004],
                [0, tall - 0.004],
              ].map(([x, y]) => new Vector2(x, y)),
              40,
            ),
            white,
          ),
          tint(band, green),
          tint(new CylinderGeometry(0.008, 0.01, 0.02, 20).translate(0, tall + 0.006, 0), dark),
          tint(new SphereGeometry(0.003, 10, 8).translate(0, tall + 0.008, 0.009), green),
        ],
        0.3,
      ),
      footprint(0.055),
    );
    this.lamp = new Mesh(new SphereGeometry(0.0045, 14, 10), new MeshBasicMaterial());
    this.lamp.position.set(0, tall * 0.78, 0.0325);
    this.add(this.lamp);
    this.position.set(nozzle.x, TABLE, nozzle.z);
  }
  update(wait: number) {
    const soon = wait > 0 && wait < SPRAY.warn;
    if (soon && Math.sin(time.value * 34) > 0) this.lamp.material.color.setRGB(6, 0.5, 0.2);
    else this.lamp.material.color.setRGB(soon ? 0.3 : 0.1, soon ? 0.02 : 0.9, soon ? 0.02 : 0.2);
  }
}

const MOST = 12;
/** Bug spray, drawn as one soft sheet per cloud. */
export class Mist {
  private readonly clouds = Array.from({ length: MOST }, () => new Vector4(0, -99, 0, 0));
  private readonly looks = Array.from({ length: MOST }, () => new Vector2());
  private readonly material = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uT: time,
      uClouds: { value: this.clouds },
      uLooks: { value: this.looks },
      uTint: { value: new Vector3(1, 1, 1) },
    },
    vertexShader: `
      uniform vec4 uClouds[ ${MOST} ];
      uniform vec2 uLooks[ ${MOST} ];
      varying vec2 vP;
      varying vec2 vLook;
      varying float vNear;
      void main(){
        vec4 c = uClouds[ gl_InstanceID ];
        vec4 v = viewMatrix * vec4( c.xyz, 1.0 );
        vNear = smoothstep( 0.03, 0.5, -v.z );
        v.xy += position.xy * c.w * 1.25;
        vP = position.xy * 1.25;
        vLook = uLooks[ gl_InstanceID ];
        gl_Position = projectionMatrix * v;
      }
    `,
    fragmentShader: `
      uniform float uT;
      uniform vec3 uTint;
      varying vec2 vP;
      varying vec2 vLook;
      varying float vNear;
      float h( vec2 p ){
        p = fract( p * vec2( 123.34, 456.21 ) );
        p += dot( p, p + 45.32 );
        return fract( p.x * p.y );
      }
      float n( vec2 p ){
        vec2 i = floor( p ), f = fract( p );
        f = f * f * ( 3.0 - 2.0 * f );
        return mix( mix( h( i ), h( i + vec2( 1, 0 ) ), f.x ), mix( h( i + vec2( 0, 1 ) ), h( i + vec2( 1, 1 ) ), f.x ), f.y );
      }
      void main(){
        vec2 q = vP * 2.2 + vLook.y + vec2( 0.0, -uT * 0.10 );
        float w = n( q + 1.6 * n( q * 0.8 + uT * 0.07 ) ) * 0.65 + n( q * 2.7 - uT * 0.05 ) * 0.35;
        float a = smoothstep( 1.15, 0.15, length( vP ) + 0.55 * ( 0.5 - w ) ) * ( 0.35 + 0.9 * w );
        gl_FragColor = vec4( uTint * ( 0.75 + 0.5 * w ), a * vLook.x * vNear * 0.62 );
      }
    `,
  });
  readonly mesh = new InstancedMesh(new PlaneGeometry(2, 2), this.material, MOST);

  constructor() {
    for (let i = 0; i < MOST; i++) this.mesh.setMatrixAt(i, new Matrix4());
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 8;
  }
  tint(c: Colour) {
    this.material.uniforms.uTint.value.set(...c);
  }
  /** Shows the clouds, farthest first. */
  update(clouds: readonly Cloud[], eye: Vector3) {
    const list = [...clouds]
      .sort((a, b) => b.pos.distanceToSquared(eye) - a.pos.distanceToSquared(eye))
      .slice(-MOST);
    this.mesh.count = list.length;
    this.mesh.visible = list.length > 0;
    list.forEach((c, i) => {
      this.clouds[i].set(c.pos.x, c.pos.y, c.pos.z, cloudSize(c));
      this.looks[i].set(cloudDensity(c), c.seed * 50);
    });
  }
}

/** Glasses of water, with a raft of eggs once the insect has been there. */
export class Glasses extends Group {
  private readonly rafts: Mesh[] = [];
  static readonly HEIGHT = 0.1;
  constructor(places: readonly Vector3[]) {
    super();
    const H = Glasses.HEIGHT,
      points = [
        [0, 0],
        [0.029, 0],
        [0.031, 0.003],
        [0.036, H],
        [0.0345, H],
        [0.0295, 0.008],
        [0, 0.007],
      ].map(([x, y]) => new Vector2(x, y)),
      wall = new LatheGeometry(points, 40),
      glass = new MeshPhysicalMaterial({
        color: 0x4a5558,
        roughness: 0.03,
        transparent: true,
        opacity: 0.26,
        depthWrite: false,
      }),
      water = new MeshPhysicalMaterial({
        color: 0x2e4a52,
        roughness: 0.02,
        transparent: true,
        opacity: 0.4,
        depthWrite: false,
      }),
      rim = new TorusGeometry(0.0353, 0.0009, 8, 48).rotateX(Math.PI / 2).translate(0, H, 0),
      edge = new MeshStandardMaterial({ color: 0xb8c4c8, roughness: 0.15 }),
      egg = new MeshStandardMaterial({ color: 0x1a1410, roughness: 0.5 }),
      eggs: BufferGeometry[] = [];
    for (let i = -5; i <= 5; i++)
      for (let j = -2; j <= 2; j++)
        if ((i / 5.5) ** 2 + (j / 2.6) ** 2 < 1)
          eggs.push(
            new SphereGeometry(0.00075, 6, 5)
              .scale(1, 2.4, 1)
              .translate(i * 0.0014 + (j % 2) * 0.0007, 0.0012 + 0.0006 * (i / 5) ** 2, j * 0.0013),
          );
    const raft = mergeGeometries(eggs);
    for (const at of places) {
      const g = new Group(),
        cup = new Mesh(wall, glass),
        pool = new Mesh(
          new CylinderGeometry(0.0337, 0.0292, H * 0.72, 40).translate(0, H * 0.36 + 0.008, 0),
          water,
        ),
        eggsHere = new Mesh(raft, egg);
      pool.renderOrder = 4;
      cup.renderOrder = 5;
      eggsHere.position.set(0.006, H * 0.72 + 0.008, 0.004);
      eggsHere.visible = false;
      this.rafts.push(eggsHere);
      g.add(footprint(0.055), pool, eggsHere, cup, new Mesh(rim, edge));
      g.position.copy(at);
      this.add(g);
    }
  }
  update(laid: ReadonlySet<number>) {
    this.rafts.forEach((r, i) => (r.visible = laid.has(i)));
  }
}

/** Roller blind. It comes down as time runs out, and covers the tear at the end. */
export class Blind extends Group {
  private readonly cloth: Mesh;
  private readonly bar: Mesh;
  private down = 0;
  constructor() {
    super();
    const { w, h } = layout.window,
      wide = w - 0.06;
    const linen: Colour = [0.62, 0.52, 0.38];
    this.cloth = solid([tint(new BoxGeometry(wide, 1, 0.004).translate(0, -0.5, 0), linen)], 0.95);
    this.bar = solid(
      [
        tint(new CylinderGeometry(0.011, 0.011, wide + 0.02, 18).rotateZ(Math.PI / 2), [0.4, 0.28, 0.18]),
        tint(new TorusGeometry(0.014, 0.002, 6, 20).translate(0, -0.024, 0), [0.6, 0.55, 0.45]),
      ],
      0.5,
    );
    this.add(
      solid([tint(new CylinderGeometry(0.022, 0.022, wide, 24).rotateZ(Math.PI / 2), linen)], 0.95),
      this.cloth,
      this.bar,
    );
    this.position.set(WINDOW.x, WINDOW.y + h / 2 - 0.025, WINDOW.z - 0.02);
  }
  /** `spent` is the share of time used. `shut` brings the blind all the way down. */
  update(dt: number, spent: number, shut: boolean) {
    const full = layout.window.h - 0.06,
      open = layout.window.h / 2 - 0.29;
    if (shut) this.down = Math.min(full, this.down + dt * 2.4);
    else this.down = 0.05 + (open - 0.05) * clamp(spent, 0, 1);
    this.cloth.scale.y = this.down;
    this.bar.position.y = -this.down;
  }
}
