import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  PlaneGeometry,
  Points,
  ShaderMaterial,
  TubeGeometry,
  CatmullRomCurve3,
  MeshStandardMaterial,
  Vector3,
  type Texture,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { HOLE, WINDOW, layout, v3 } from '../world/room';
import { SUN } from '../world/moods';
import { lampGlow, time } from './surfaces';

const VERT = `
    varying vec2 vUv;
    varying vec3 vP;
    void main(){
      vUv = uv;
      vP = ( modelMatrix * vec4( position, 1.0 ) ).xyz;
      gl_Position = projectionMatrix * viewMatrix * vec4( vP, 1.0 );
    }
  `;
const NOISE = `
  float h2( vec2 p ){
    p = fract( p * vec2( 123.34, 456.21 ) );
    p += dot( p, p + 45.32 );
    return fract( p.x * p.y );
  }
float vn( vec2 p ){
  vec2 i = floor( p ), f = fract( p );
  f = f * f * ( 3.0 - 2.0 * f );
  return mix( mix( h2( i ), h2( i + vec2( 1, 0 ) ), f.x ), mix( h2( i + vec2( 0, 1 ) ), h2( i + vec2( 1, 1 ) ), f.x ), f.y );
}
`;

/** Daylight, 0 to 1. */
export const daylight = { value: 0 };

/** Garden, drawn on a curved surface outside the window. */
export function garden() {
  const g = new PlaneGeometry(11, 8, 32, 1),
    p = g.attributes.position;
  for (let i = 0; i < p.count; i++) p.setZ(i, 0.1 * p.getX(i) ** 2);
  const m = new Mesh(
    g,
    new ShaderMaterial({
      side: DoubleSide,
      uniforms: { uT: time, uDay: daylight },
      vertexShader: VERT,
      fragmentShader: `varying vec2 vUv; uniform float uT, uDay; ${NOISE}
    float leaf( vec2 p, float n ){ return vn( p * n ) * 0.6 + vn( p * n * 2.3 ) * 0.4; }
    void main(){
      vec2 p = vec2( ( 1.0 - vUv.x ) * 11.0 - 1.0, vUv.y * 8.0 - 1.4 );
      vec3 c = mix( vec3( 0.050, 0.070, 0.17 ), vec3( 0.008, 0.014, 0.055 ), clamp( p.y / 5.2, 0.0, 1.0 ) );
      vec2 mo = p - vec2( 5.5, 3.55 );
      float d = length( mo ), dark = 1.0 - uDay;
      c = mix( c, mix( vec3( 1.9, 1.45, 1.0 ), vec3( 0.55, 0.95, 1.7 ), smoothstep( 1.8, 4.6, p.y ) ), uDay );
      c += uDay * vec3( 2.6, 1.8, 0.9 ) * exp( -3.0 * length( p - vec2( 4.0, 3.1 ) ) );
      c += dark * vec3( 0.75, 0.82, 1.0 ) * ( smoothstep( 0.20, 0.185, d ) * ( 0.85 + 0.3 * vn( mo * 14.0 ) ) + 0.05 / ( d * d * 9.0 + 0.25 ) );
      vec2 s = p * 9.0;
      float st = h2( floor( s ) );
      c += dark * step( 0.965, st ) * smoothstep( 0.10, 0.0, length( fract( s ) - 0.5 ) ) * ( 0.5 + 0.5 * sin( uT * 2.0 + st * 90.0 ) ) * vec3( 0.7, 0.8, 1.0 );
      float far = 2.5 + 0.55 * vn( vec2( p.x * 1.1, 1.0 ) ) + 0.25 * leaf( p, 4.0 );
      c = mix( c, mix( vec3( 0.012, 0.026, 0.050 ), vec3( 0.50, 0.62, 0.52 ), uDay ), smoothstep( far + 0.02, far - 0.02, p.y ) );
      float sway = 0.03 * sin( uT * 0.7 + p.x );
      float bush = 1.75 + 0.5 * vn( vec2( p.x * 1.7 + 4.0, 3.0 ) ) + 0.35 * leaf( p + sway, 7.0 );
      float b = smoothstep( bush + 0.015, bush - 0.015, p.y );
      vec3 hedge = mix( vec3( 0.010, 0.030, 0.026 ), vec3( 0.10, 0.20, 0.05 ), uDay ) + mix( vec3( 0.030, 0.060, 0.060 ), vec3( 1.1, 1.3, 0.35 ), uDay ) * pow( leaf( p + sway, 11.0 ), 3.0 );
      c = mix( c, hedge, b );
      for ( float i = 0.0; i < 26.0; i++ ) {
        float r = h2( vec2( i, 1.0 ) ), q = h2( vec2( i, 2.0 ) );
        vec2 f = p - vec2( 0.8 + r * 7.6 + 0.03 * sin( uT * 0.8 + i ), 1.05 + q * 0.95 );
        float a = atan( f.y, f.x ), l = length( f ), petal = 0.055 + 0.022 * cos( a * 5.0 + i );
        vec3 pc = mix( vec3( 0.42, 0.10, 0.22 ), vec3( 0.34, 0.30, 0.44 ), step( 0.5, fract( r * 7.0 ) ) );
        c = mix( c, pc * ( 0.35 + l * 7.0 ) * ( 1.0 + 2.6 * uDay ), smoothstep( petal, petal - 0.012, l ) );
        c = mix( c, vec3( 0.42, 0.30, 0.06 ), smoothstep( 0.017, 0.010, l ) );
      }
      for ( float i = 0.0; i < 9.0; i++ ) {
        vec2 f = p - vec2( 1.2 + 6.4 * h2( vec2( i, 5.0 ) ) + 0.4 * sin( uT * 0.21 + i * 2.0 ), 1.6 + 1.2 * h2( vec2( i, 6.0 ) ) + 0.2 * sin( uT * 0.33 + i ) );
        c += dark * vec3( 0.85, 1.0, 0.25 ) * 0.0007 / ( dot( f, f ) + 0.0004 ) * smoothstep( 0.2, 1.0, sin( uT * 1.1 + i * 2.6 ) );
      }
      gl_FragColor = vec4( c * 0.85, 1.0 ); }`,
    }),
  );
  m.position.set(WINDOW.x, WINDOW.y + 0.35, 5.9);
  m.rotation.y = Math.PI;
  return m;
}

/** Torn window screen with loose wires. */
export function flyScreen() {
  const group = new Group(),
    { w, h } = layout.window;
  const mesh = new Mesh(
    new PlaneGeometry(w - 0.1, h - 0.1),
    new ShaderMaterial({
      side: DoubleSide,
      transparent: true,
      depthWrite: false,
      vertexShader: VERT,
      fragmentShader: `varying vec3 vP; ${NOISE}
    void main(){
      vec2 p = vP.xy - vec2( ${WINDOW.x.toFixed(4)}, ${WINDOW.y.toFixed(4)} );
      float a = atan( p.y, p.x ), edge = ${HOLE.toFixed(3)} * ( 1.02 + 0.10 * sin( a * 5.0 + 1.0 ) + 0.16 * vn( vec2( a * 5.0, 2.0 ) ) );
      float r = length( p );
      if ( r < edge ) discard;
      vec2 q = p / 0.0052;
      q += 0.45 * exp( -( r - edge ) * 40.0 ) * vec2( sin( q.y * 0.7 ), cos( q.x * 0.6 ) );
      vec2 f = abs( fract( q ) - 0.5 ), g = fwidth( q );
      vec2 ln = smoothstep( 0.42 - g, 0.42 + g, f );
      float wire = max( ln.x, ln.y );
      float blur = smoothstep( 0.35, 1.1, max( g.x, g.y ) );
      float al = mix( wire, 0.24, blur );
      vec3 c = mix( vec3( 0.10, 0.095, 0.09 ), vec3( 0.34, 0.27, 0.20 ), exp( -( r - edge ) * 30.0 ) );
      gl_FragColor = vec4( c, al * 0.9 );
      }
    `,
    }),
  );
  mesh.position.set(WINDOW.x, WINDOW.y, WINDOW.z + 0.035);
  mesh.renderOrder = 3;
  group.add(mesh);
  const wire = new MeshStandardMaterial({ color: 0x4a3f35, roughness: 0.5, metalness: 0.6 });
  for (let i = 0; i < 44; i++) {
    const a = (i / 44) * 6.283 + Math.sin(i * 9.1) * 0.06,
      len = 0.02 + 0.035 * Math.abs(Math.sin(i * 3.7)),
      r = HOLE * 1.13,
      c = Math.cos(a),
      s = Math.sin(a),
      curl = Math.sin(i * 5.3) * 0.5;
    const at = (k: number) =>
      new Vector3(
        WINDOW.x + c * (r - k * len) - s * curl * len * k * k,
        WINDOW.y + s * (r - k * len) + c * curl * len * k * k,
        WINDOW.z + 0.035 - Math.sin(k * 2.2) * len * 0.8,
      );
    group.add(
      new Mesh(new TubeGeometry(new CatmullRomCurve3([at(0), at(0.4), at(0.75), at(1)]), 7, 0.0006, 4), wire),
    );
  }
  return merge(group, mesh, wire);
}
function merge(group: Group, keep: Mesh, mat: MeshStandardMaterial) {
  const parts = group.children.filter(c => c !== keep) as Mesh[];
  const one = new Mesh(mergeGeometries(parts.map(p => p.geometry)), mat);
  for (const p of parts) {
    group.remove(p);
    p.geometry.dispose();
  }
  group.add(one);
  return group;
}

/** Carpet pile, drawn as stacked slices. */
export function carpet(map: Texture, light: Texture, slices: number) {
  const { w, d } = layout.rug,
    pos = v3(layout.rug.pos),
    H = 0.012;
  const m = new InstancedMesh(
    new PlaneGeometry(w, d).rotateX(-Math.PI / 2),
    new ShaderMaterial({
      uniforms: { uMap: { value: map }, uLight: { value: light }, uN: { value: slices } },
      vertexShader: `
        varying vec2 vXZ;
        varying float vH;
        varying vec3 vP;
        uniform float uN;
        void main(){
          vH = ( float( gl_InstanceID ) + 1.0 ) / uN;
          vec3 p = position;
          vXZ = p.xz;
          p.y += vH * ${H};
          vP = ( modelMatrix * vec4( p, 1.0 ) ).xyz;
          gl_Position = projectionMatrix * viewMatrix * vec4( vP, 1.0 );
        }
      `,
      fragmentShader: `
        varying vec2 vXZ;
        varying float vH;
        varying vec3 vP;
        uniform sampler2D uMap, uLight;
        ${NOISE}
      void main(){
        vec2 e = abs( vXZ ) - vec2( ${(w / 2).toFixed(3)}, ${(d / 2).toFixed(3)} ) + 0.012;
        if ( max( e.x, e.y ) > 0.012 * ( 1.0 - vH ) - 0.004 ) discard;
        vec2 lean = 0.0030 * vH * vH * vec2( vn( vXZ * 38.0 ) - 0.5, vn( vXZ * 38.0 + 9.0 ) - 0.5 ) * 2.0;
        vec2 q = ( vXZ + lean ) / 0.0027, id = floor( q ), f = fract( q ) - 0.5 - 0.22 * ( vec2( h2( id ), h2( id + 3.7 ) ) - 0.5 );
        float tall = 0.55 + 0.45 * h2( id + 1.3 );
        if ( vH > tall ) discard;
        float px = max( fwidth( q.x ), fwidth( q.y ) );
        float r = mix( 0.50, 0.24, vH / tall );
        if ( length( f ) > r + smoothstep( 0.6, 1.6, px ) ) discard;
        vec2 u = vXZ / 0.55;
        vec3 t = texture2D( uMap, vec2( u.x, -u.y ) ).rgb * 2.0 * vec3( 0.62, 0.30, 0.20 );
        vec2 b = abs( vXZ ) / vec2( ${(w / 2).toFixed(3)}, ${(d / 2).toFixed(3)} );
        vec2 bd = ( 1.0 - b ) * vec2( ${(w / 2).toFixed(3)}, ${(d / 2).toFixed(3)} );
        float bm = min( bd.x, bd.y );
        float band = smoothstep( 0.002, 0.0, abs( bm - 0.17 ) - 0.035 ) + smoothstep( 0.002, 0.0, abs( bm - 0.25 ) - 0.008 );
        t = mix( t, vec3( 0.50, 0.36, 0.20 ), 0.75 * clamp( band, 0.0, 1.0 ) );
        t *= 0.78 + 0.44 * h2( id + 5.0 );
        vec3 l = texture2D( uLight, vec2( vXZ.x / ${w.toFixed(3)} + 0.5, vXZ.y / ${d.toFixed(3)} + 0.5 ) ).rgb;
        gl_FragColor = vec4( t * l * mix( 0.22, 1.25, vH ) * ( 1.0 - 0.45 * smoothstep( 0.1, 0.5, length( f ) ) * smoothstep( 0.9, 0.3, px ) ) * ( 0.88 + 0.12 * sin( atan( f.y, f.x ) * 2.0 + vH * 26.0 ) ), 1.0 );
        }
      `,
    }),
    slices,
  );
  for (let i = 0; i < slices; i++) m.setMatrixAt(i, new Matrix4());
  m.position.copy(pos);
  m.position.y -= 0.002;
  m.frustumCulled = false;
  return m;
}

/** Dust in the lamplight or in a sunbeam, which also conveys speed. */
export function dust(count = 700) {
  const g = new BufferGeometry(),
    p = new Float32Array(count * 3),
    s = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    p.set([Math.random(), Math.random(), Math.random()], i * 3);
    s[i] = Math.random();
  }
  g.setAttribute('position', new BufferAttribute(p, 3));
  g.setAttribute('seed', new BufferAttribute(s, 1));
  const m = new Points(
    g,
    new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      uniforms: {
        uT: time,
        uLamp: { value: v3(layout.lights.lamp.pos) },
        uSide: { value: v3(layout.lights.side.pos) },
        uPx: { value: 800 },
        uLamps: lampGlow,
        uDay: daylight,
        uSun: { value: SUN },
        uWindow: { value: WINDOW },
      },
      vertexShader: `
        attribute float seed;
        uniform float uT, uPx, uLamps, uDay;
        uniform vec3 uLamp, uSide, uSun, uWindow;
        varying vec3 vC;
        const vec3 BOX = vec3( 1.7 );
      void main(){
        vec3 p = position * BOX + vec3( sin( uT * 0.11 + seed * 40.0 ), -uT * 0.012 + sin( uT * 0.17 + seed * 9.0 ) * 0.1, cos( uT * 0.13 + seed * 60.0 ) ) * 0.10;
        p = mod( p - cameraPosition, BOX ) - BOX * 0.5 + cameraPosition;
        vec4 v = viewMatrix * vec4( p, 1.0 );
        gl_Position = projectionMatrix * v;
        float d = -v.z, size = mix( 0.0007, 0.0019, seed * seed );
        gl_PointSize = clamp( size * uPx / max( 0.02, d ), 1.0, 26.0 );
        float inside = step( abs( p.x ), 3.55 ) * step( abs( p.z ), 2.95 ) * step( 0.0, p.y ) * step( p.y, 2.55 );
        vec3 a = uLamp - p, b = uSide - p;
        vec2 w = abs( ( p + uSun * ( ( uWindow.z - p.z ) / uSun.z ) - uWindow ).xy );
        float beam = uDay * smoothstep( 0.66, 0.58, w.x ) * smoothstep( 0.60, 0.52, w.y );
        vec3 light = uLamps * vec3( 1.0, 0.72, 0.42 ) * ( 0.9 / ( dot( a, a ) + 0.25 ) + 0.4 / ( dot( b, b ) + 0.2 ) ) + beam * vec3( 5.5, 4.2, 2.7 );
        vC = ( light + 0.03 + 0.10 * uDay ) * inside * smoothstep( 0.02, 0.10, d ) * smoothstep( 0.85, 0.5, d ) * clamp( size * uPx / max( 0.02, d ), 0.15, 1.0 ) * 0.30;
        }
      `,
      fragmentShader: `
          varying vec3 vC;
          void main(){
            float r = length( gl_PointCoord - 0.5 );
            gl_FragColor = vec4( vC * smoothstep( 0.5, 0.1, r ), 1.0 );
          }
        `,
    }),
  );
  m.frustumCulled = false;
  m.renderOrder = 6;
  return m;
}

/** Zapper halo and sparks. */
export function zapGlow() {
  const m = new Mesh(
    new PlaneGeometry(1.5, 1.5),
    new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      uniforms: { uT: time, uHot: { value: 0 } },
      vertexShader: `
        varying vec2 vUv;
        void main(){
          vUv = uv;
          vec4 v = viewMatrix * vec4( modelMatrix[3].xyz, 1.0 );
          v.xy += position.xy;
          v.z += 0.10;
          gl_Position = projectionMatrix * v;
        }
      `,
      fragmentShader: `
        varying vec2 vUv;
        uniform float uT, uHot;
        ${NOISE} void main(){
          vec2 p = ( vUv - 0.5 ) * 1.5;
          float d = length( p * vec2( 1.0, 0.62 ) );
          vec3 c = vec3( 0.30, 0.10, 1.0 ) * ( 0.010 / ( d * d + 0.014 ) ) * smoothstep( 0.75, 0.15, length( p ) ) * ( 0.94 + 0.06 * sin( uT * 100.0 ) );
      for ( float i = 0.0; i < 4.0; i++ ) {
        float a = i * 1.57 + floor( uT * 18.0 ) * 1.7, r = length( p ), b = atan( p.y, p.x ) - a;
        b = mod( b + 3.1416, 6.2832 ) - 3.1416;
        float j = ( vn( vec2( r * 60.0, floor( uT * 24.0 ) + i * 9.0 ) ) - 0.5 ) * 0.9;
        c += uHot * vec3( 0.8, 0.7, 1.6 ) * smoothstep( 0.05, 0.0, abs( b * r - j * r * 0.5 ) * 6.0 ) * smoothstep( 0.22, 0.05, r ) * step( 0.4, h2( vec2( i, floor( uT * 18.0 ) ) ) );
      } gl_FragColor = vec4( c, 1.0 );
      }
    `,
    }),
  );
  m.position.copy(v3(layout.zapper));
  m.renderOrder = 7;
  m.frustumCulled = false;
  return m;
}
