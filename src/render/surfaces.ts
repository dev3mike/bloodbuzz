import {
  Color,
  DoubleSide,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  NoColorSpace,
  RepeatWrapping,
  SRGBColorSpace,
  ShaderMaterial,
  type IUniform,
  type Material,
  type Texture,
} from 'three';
import { patch } from './patch';

/** Baked light is stored as the square root of brightness over this range. Matches tools/pack.mjs. */
const LIGHT_RANGE = 6;
interface Look {
  tex?: string;
  rough: number;
  bump?: number;
  metal?: number;
  double?: boolean;
}
const LOOKS: Record<string, Look> = {
  plaster: { tex: 'plaster', rough: 0.92, bump: 0.8 },
  floor: { tex: 'floor', rough: 0.42, bump: 0.7 },
  wood: { tex: 'floor', rough: 0.5, bump: 0.5 },
  boucle: { tex: 'boucle', rough: 0.95, bump: 1.2, double: true },
  leather: { tex: 'leather', rough: 0.46, bump: 1 },
  cord: { tex: 'cord', rough: 0.9, bump: 1.2, double: true },
  knit: { tex: 'knit', rough: 0.95, bump: 1.2, double: true },
  hessian: { tex: 'hessian', rough: 0.95, bump: 1, double: true },
  teddy: { tex: 'teddy', rough: 0.98, bump: 1.4 },
  carpet: { tex: 'carpet', rough: 1, bump: 1 },
  matte: { rough: 0.7 },
  crumb: { rough: 0.75 },
  gloss: { rough: 0.2 },
  metal: { rough: 0.32, metal: 1 },
  leaf: { rough: 0.45, double: true },
  art: { rough: 0.6 },
};
export const roomTextures = [
  ...new Set(Object.values(LOOKS).flatMap(l => (l.tex ? [`${l.tex}_c`, `${l.tex}_n`] : []))),
];

const LIGHTMAP: [string, string] = [
  'vec3 lightMapIrradiance = lightMapTexel.rgb * lightMapIntensity;',
  `
    vec3 lightMapIrradiance = lightMapTexel.rgb * lightMapTexel.rgb * ${(LIGHT_RANGE * Math.PI).toFixed(4)} * lightMapIntensity;
    \nbakedLight = lightMapIrradiance;
  `,
];

export const time: IUniform<number> = { value: 0 };
/** Lamps, 0 off to 1 on. */
export const lampGlow: IUniform<number> = { value: 1 };
/** Brightness of a lampshade that is off. */
export const shadeLight: IUniform<number> = { value: 0 };

export function dressRoom(room: Group, tex: Record<string, Texture>, light: Record<string, Texture>) {
  const made = new Map<string, Material>();
  for (const [k, t] of Object.entries(tex)) {
    t.wrapS = t.wrapT = RepeatWrapping;
    t.colorSpace = k.endsWith('_c') || k === 'art' ? SRGBColorSpace : NoColorSpace;
    t.anisotropy = 8;
  }
  room.traverse(o => {
    if (!(o instanceof Mesh)) return;
    const name = (o.material as Material).name,
      part = o.parent!.name === 'shell' || o.name.startsWith('shell') ? 'shell' : 'things',
      key = `${part}/${name}`;
    o.material = made.get(key) ?? make(name, light[part], tex);
    made.set(key, o.material);
    o.matrixAutoUpdate = false;
    if (name === 'glass') o.renderOrder = 5;
  });
  return made;
}

function make(name: string, light: Texture, tex: Record<string, Texture>): Material {
  if (name === 'glow')
    return patch(
      Object.assign(new MeshBasicMaterial({ vertexColors: true }), { name, color: new Color(5, 5, 5) }),
      'room-glow',
      {
        uniforms: { uLamps: lampGlow },
        fragmentPars: 'uniform float uLamps;',
        // Lamps are warm. The zapper and the console stay on.
        after: {
          color_fragment: 'diffuseColor.rgb *= mix( max( uLamps, 0.02 ), 1.0, step( vColor.r, vColor.b ) );',
        },
      },
    );
  if (name === 'shade') return shade();
  if (name === 'screen') return screen();
  if (name === 'glass')
    return Object.assign(
      new MeshPhysicalMaterial({ roughness: 0.04, transparent: true, opacity: 0.16, depthWrite: false }),
      { name },
    );
  const l = LOOKS[name],
    m = new MeshStandardMaterial({
      vertexColors: name !== 'art',
      roughness: l.rough,
      metalness: l.metal ?? 0,
      lightMap: light,
      side: l.double ? DoubleSide : 0,
    });
  m.name = name;
  if (name === 'art') m.map = tex.art;
  if (l.tex) {
    m.map = tex[`${l.tex}_c`];
    m.color.setScalar(2);
    m.normalMap = m.roughnessMap = tex[`${l.tex}_n`];
    m.normalScale.setScalar(l.bump ?? 1);
  }
  const within: NonNullable<Parameters<typeof patch>[2]['within']> = [
    ['lights_fragment_maps', ...LIGHTMAP],
    // The bake already includes diffuse light, so use the environment for reflections only.
    ['lights_fragment_maps', 'irradiance += getIBLIrradiance( geometryNormal );', ''],
  ];
  if (l.tex)
    within.push(
      [
        'normal_fragment_maps',
        'vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;',
        `
          vec3 mapN = vec3( texture2D( normalMap, vNormalMapUv ).xy * 2.0 - 1.0, 0.0 );
          mapN.z = sqrt( saturate( 1.0 - dot( mapN.xy, mapN.xy ) ) );
        `,
      ],
      [
        'roughnessmap_fragment',
        'roughnessFactor *= texelRoughness.g;',
        'roughnessFactor = clamp( roughnessFactor * ( 0.55 + 0.7 * texelRoughness.b ), 0.05, 1.0 );',
      ],
    );
  return patch(m, `room-${l.tex ? 'tex' : 'plain'}-${name === 'leaf'}`, {
    fragmentPars: 'vec3 bakedLight = vec3( 0.0 );',
    within,
    after: {
      lights_fragment_end: `reflectedLight.directDiffuse = vec3( 0.0 );
      float lit = smoothstep( 0.02, 0.9, dot( bakedLight, vec3( 0.3, 0.6, 0.1 ) ) );
      reflectedLight.directSpecular *= lit; reflectedLight.indirectSpecular *= mix( 0.25, 1.0, lit );`,
    },
  });
}

const VERT = `
    varying vec2 vUv;
    varying vec3 vP;
    varying vec3 vN;
    varying vec3 vV;
    void main(){
      vUv = uv;
      vP = ( modelMatrix * vec4( position, 1.0 ) ).xyz;
      vN = normalize( mat3( modelMatrix ) * normal );
      vV = cameraPosition - vP;
      gl_Position = projectionMatrix * viewMatrix * vec4( vP, 1.0 );
    }
  `;

/** Lampshade lit from inside. */
function shade() {
  return Object.assign(
    new ShaderMaterial({
      side: DoubleSide,
      uniforms: { uLamps: lampGlow, uShade: shadeLight },
      vertexShader: VERT,
      fragmentShader: `uniform float uLamps, uShade; varying vec2 vUv; varying vec3 vP; varying vec3 vN; varying vec3 vV;
    void main(){
      float h = vP.x < 0.0 ? ( vP.y - 1.36 ) / 0.30 : ( vP.y - 0.73 ) / 0.175;
      float hot = exp( -pow( ( h - 0.45 ) * 1.9, 2.0 ) );
      float rim = abs( dot( normalize( vN ), normalize( vV ) ) );
      vec2 w = vUv * 900.0;
      float fade = 1.0 - smoothstep( 0.3, 1.2, max( fwidth( w.x ), fwidth( w.y ) ) );
      float weave = 1.0 + fade * 0.16 * ( sin( w.x * 2.0 ) * sin( w.y * 2.0 ) );
      vec3 on = vec3( 1.0, 0.60, 0.27 ) * ( 0.30 + 1.15 * hot ), off = vec3( 0.85, 0.72, 0.55 ) * uShade;
      gl_FragColor = vec4( mix( off, on, uLamps ) * mix( 0.6, 1.0, rim ) * weave, 1.0 );
      }
    `,
    }),
    { name: 'shade' },
  );
}

/** TV shot and brightness at a given time. Room light follows it. */
export const tvCut = (t: number) => {
  const i = Math.floor(t / 5.3),
    f = Math.sin(i * 91.7) * 43758.5;
  return { shot: ((i % 4) + 4) % 4, level: 0.75 + 0.5 * (f - Math.floor(f)) };
};
function screen() {
  return Object.assign(
    new ShaderMaterial({
      uniforms: { uT: time },
      vertexShader: VERT,
      fragmentShader: `varying vec2 vUv; uniform float uT;
    float h1( float n ){
      return fract( sin( n ) * 43758.5453 );
    } float ns( float x ){
      float i = floor( x ), f = fract( x );
      return mix( h1( i ), h1( i + 1.0 ), f * f * ( 3.0 - 2.0 * f ) );
    }
    void main(){
      vec2 p = vec2( vUv.x * 1.75, vUv.y );
      float t = mod( uT, 5.3 ), k = mod( floor( uT / 5.3 ), 4.0 );
      vec3 c;
      if ( k < 1.0 ) {
        c = mix( vec3( 0.16, 0.34, 0.62 ), vec3( 0.80, 0.52, 0.42 ), exp( -vUv.y * 2.4 ) );
        c += vec3( 1.0, 0.9, 0.7 ) * smoothstep( 0.075, 0.068, length( p - vec2( 1.2, 0.66 + t * 0.006 ) ) );
        for ( float i = 0.0; i < 4.0; i++ ) {
          float r = 0.46 - i * 0.11 + 0.12 * ns( p.x * ( 2.0 + i ) + i * 7.0 + t * 0.03 * ( i + 1.0 ) );
          c = mix( c, mix( vec3( 0.30, 0.36, 0.52 ), vec3( 0.02, 0.05, 0.06 ), i / 3.0 ), smoothstep( r + 0.004, r, vUv.y ) );
        }
        }
      else if ( k < 2.0 ) {
        c = vec3( 0.02, 0.12, 0.10 );
        for ( float i = 0.0; i < 14.0; i++ ) {
          float x = fract( h1( i ) + t * 0.01 * ( 1.0 + h1( i + 3.0 ) ) ) * 1.9 - 0.05, bend = 0.12 * sin( vUv.y * 2.0 + i + t * 0.6 ) * vUv.y;
          float w = 0.030 * ( 1.0 - vUv.y * 0.9 );
          c = mix( c, vec3( 0.06, 0.32, 0.12 ) * ( 0.5 + h1( i + 9.0 ) ), smoothstep( w, w * 0.6, abs( p.x - x - bend ) ) );
        }
        for ( float i = 0.0; i < 9.0; i++ ) {
          vec2 q = vec2( h1( i * 3.1 ) * 1.75 + 0.08 * sin( t * 0.9 + i ), h1( i * 5.7 ) + 0.06 * sin( t * 1.3 + i * 2.0 ) );
          c += vec3( 0.9, 1.0, 0.35 ) * 0.0009 / ( dot( p - q, p - q ) + 0.0006 ) * ( 0.5 + 0.5 * sin( t * 2.0 + i * 2.4 ) );
        }
        }
      else if ( k < 3.0 ) {
        float a = 0.0;
        for ( float i = 1.0; i < 5.0; i++ ) a += sin( p.x * 9.0 * i + t * ( 0.8 + i * 0.3 ) + sin( vUv.y * 13.0 * i - t ) * 1.4 ) / i;
        c = mix( vec3( 0.01, 0.10, 0.22 ), vec3( 0.12, 0.55, 0.72 ), 0.5 + 0.28 * a ) * ( 0.4 + 0.8 * vUv.y );
      }
      else {
        vec2 q = p - vec2( 0.875 + 0.02 * t, 0.5 );
        float f = 0.75 + 0.25 * sin( t * 5.0 );
        vec2 w = vec2( abs( q.x ) / f, q.y );
        c = vec3( 0.10, 0.09, 0.16 ) + 0.12 * vec3( 0.5, 0.4, 0.8 ) * vUv.y;
        float m = min( length( ( w - vec2( 0.24, 0.10 ) ) / vec2( 0.25, 0.17 ) ), length( ( w - vec2( 0.16, -0.14 ) ) / vec2( 0.16, 0.15 ) ) );
        c = mix( c, mix( vec3( 0.86, 0.66, 0.40 ), vec3( 0.35, 0.17, 0.10 ), 0.5 + 0.5 * sin( m * 16.0 ) ), smoothstep( 1.0, 0.97, m ) );
        c = mix( c, vec3( 0.12, 0.07, 0.05 ), smoothstep( 0.035, 0.028, length( q * vec2( 1.0, 0.16 ) ) ) );
        }
      c *= smoothstep( 0.0, 0.25, t ) * smoothstep( 5.3, 5.15, t ) * 0.95 + 0.05;
      vec2 e = fwidth( vUv ) * vec2( 640.0, 360.0 );
      float px = 1.0 - smoothstep( 0.25, 0.8, max( e.x, e.y ) );
      vec2 g = fract( vUv * vec2( 640.0, 360.0 ) );
      vec3 sub = smoothstep( 0.0, 0.05, vec3( g.x, g.x - 0.333, g.x - 0.666 ) ) * smoothstep( 0.0, 0.05, vec3( 0.30 - g.x, 0.633 - g.x, 0.966 - g.x ) ) * smoothstep( 0.0, 0.1, g.y ) * smoothstep( 0.0, 0.1, 0.92 - g.y );
      gl_FragColor = vec4( mix( c, c * sub * 3.2, px ) * 1.5, 1.0 ); }`,
    }),
    { name: 'screen' },
  );
}
