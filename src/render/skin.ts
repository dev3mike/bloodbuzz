import {
  Color,
  DoubleSide,
  Group,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  RepeatWrapping,
  SkinnedMesh,
  Vector3,
  type IUniform,
  type Texture,
} from 'three';
import { asSkinned } from '../world/skinning';
import { patch, type Patch } from './patch';

/** Bite position and strength. Shared by all skins, since only one is bitten at a time. */
export const biteUniforms = {
  uAt: { value: new Vector3(0, -99, 0) },
  uAx: { value: new Vector3(1, 0, 0) },
  uAy: { value: new Vector3(0, 0, 1) },
  uAn: { value: new Vector3(0, 1, 0) },
  /** uVein: vein radius in metres. uGlass: skin translucency, 0 to 1. uPulse: phase of the heartbeat, 0 to 1. */
  uVein: { value: 0 },
  uGlass: { value: 0 },
  uPulse: { value: 0 },
  uFlow: { value: 0 },
  uFill: { value: 0 },
  uFeet: { value: [new Vector3(0, -99, 0), new Vector3(0, -99, 0), new Vector3(0, -99, 0)] },
  uWelts: { value: Array.from({ length: 8 }, () => new Vector3(0, -99, 0)) },
} satisfies Record<string, IUniform>;

const PARS = `
varying vec3 vWorld; varying vec3 vBind; varying vec3 vBindN;
uniform sampler2D uPores;
uniform vec3 uAt, uAx, uAy, uAn;
uniform float uVein, uGlass, uPulse, uFlow, uFill;
uniform vec3 uFeet[3];
uniform vec3 uWelts[8];
float bloodDepth = 0.0; vec3 bloodGlow = vec3( 0.0 ); float cavity = 1.0;
float hs( vec2 p ){
  p = fract( p * vec2( 123.34, 456.21 ) );
  p += dot( p, p + 45.32 );
  return fract( p.x * p.y );
}
float vn( vec2 p ){
  vec2 i = floor( p ), f = fract( p );
  f = f * f * ( 3.0 - 2.0 * f );
  return mix( mix( hs( i ), hs( i + vec2( 1, 0 ) ), f.x ), mix( hs( i + vec2( 0, 1 ) ), hs( i + vec2( 1, 1 ) ), f.x ), f.y );
}
float fb( vec2 p ){ return 0.55 * vn( p ) + 0.3 * vn( p * 2.1 + 7.3 ) + 0.15 * vn( p * 4.3 + 1.7 ); }
/* Branching veins: lines where warped noise crosses its midpoint. */
float net( vec2 p, float width ){
  vec2 w = p + 0.9 * vec2( fb( p * 0.7 + 3.1 ), fb( p * 0.7 + 9.7 ) );
  float n = fb( w ) - 0.5;
  float g = max( length( vec2( dFdx( n ), dFdy( n ) ) ), 1e-4 );
  return smoothstep( width + g, width * 0.3, abs( n ) );
}
/* Hexagonal cells. x: distance to the edge, yz: cell id. */
vec3 hexa( vec2 p ){
  const vec2 s = vec2( 1.0, 1.7320508 );
  vec4 c = floor( vec4( p, p - vec2( 0.5, 1.0 ) ) / s.xyxy ) + 0.5;
  vec4 h = vec4( p - c.xy * s, p - ( c.zw + 0.5 ) * s );
  vec4 b = dot( h.xy, h.xy ) < dot( h.zw, h.zw ) ? vec4( h.xy, c.xy ) : vec4( h.zw, c.zw + 0.5 );
  vec2 q = abs( b.xy );
  return vec3( 0.5 - max( dot( q, s * 0.5 ), q.x ), b.zw );
}
/* Tumbling red blood cells. */
vec2 discs( vec2 p, float size ){
  vec2 i = floor( p ), o = vec2( 0.0 );
  for ( int y = -1; y <= 1; y++ ) for ( int x = -1; x <= 1; x++ ) {
    vec2 g = vec2( float( x ), float( y ) ), id = i + g;
    float r = hs( id );
    if ( r < 0.45 ) continue;
    vec2 c = g + 0.5 + 0.35 * vec2( sin( r * 40.0 + uFlow * 1.3 ), cos( r * 70.0 + uFlow ) ) - fract( p );
    float a = r * 6.28 + uFlow * ( r - 0.7 ) * 3.0;
    c = mat2( cos( a ), -sin( a ), sin( a ), cos( a ) ) * c;
    c.y /= 0.45 + 0.55 * abs( sin( r * 90.0 + uFlow * 0.8 ) );
    float d = length( c ) / size;
    float m = smoothstep( 1.0, 0.82, d );
    o = max( o, vec2( m, m * ( 0.45 + 0.55 * smoothstep( 0.1, 0.75, d ) ) ) );
  } return o;
}
vec3 poreAt( vec3 p, vec3 n, float s ){
  vec3 w = pow( abs( n ), vec3( 6.0 ) );
  w /= w.x + w.y + w.z;
  return texture2D( uPores, p.zy * s ).xyz * w.x + texture2D( uPores, p.xz * s ).xyz * w.y + texture2D( uPores, p.xy * s ).xyz * w.z;
}
`;

const BITTEN = `  if ( uVein > 0.0 ) {
    vec3 rel = vWorld - uAt;
    float r = length( rel );
    vec2 q = vec2( dot( rel, uAx ), dot( rel, uAy ) ) * 1000.0;
    float mm = r * 1000.0;
    vec3 v = normalize( cameraPosition - vWorld );
    vec2 slope = vec2( dot( v, uAx ), dot( v, uAy ) ) / max( 0.22, dot( v, uAn ) );
    float reach = uVein * 1000.0, edge = reach * ( 0.75 + 0.5 * fb( q * 0.35 ) );
    float grown = smoothstep( edge, edge * 0.55, mm ), lod = 1.0 - smoothstep( 25.0, 110.0, mm );
    float beat = exp( -uPulse * 5.0 ), glass = uGlass * smoothstep( edge * 1.1, edge * 0.45, mm );
    float fine = net( q * 0.55 - slope * 0.25, 0.030 + 0.010 * beat ) * lod, deep = net( q * 0.20 - slope * 0.55 + 4.0, 0.045 + 0.012 * beat ), big = net( q * 0.075 - slope * 0.35 + 11.0, 0.055 + 0.01 * beat );
    vec3 surface = diffuseColor.rgb;
    surface = mix( surface, vec3( 0.50, 0.035, 0.03 ), grown * ( 0.62 * fine + 0.55 * deep ) );
    surface = mix( surface, surface * vec3( 1.05, 0.42, 0.36 ), 0.75 * grown );
    /* Parallax between the inner layers. */
    float cloud = fb( q * 0.10 - slope * 0.5 + uFlow * 0.05 );
    vec3 inside = mix( vec3( 0.055, 0.001, 0.003 ), vec3( 0.50, 0.012, 0.012 ), cloud );
    inside = mix( inside, vec3( 0.95, 0.07, 0.035 ), 0.70 * big );
    inside = mix( inside, vec3( 0.80, 0.030, 0.025 ), 0.55 * deep );
    inside = mix( inside, vec3( 1.0, 0.16, 0.09 ), 0.35 * fine );
    vec2 pull = -normalize( q + 1e-3 ) * uFlow; float cl = 1.0 - smoothstep( 14.0, 45.0, mm );
    if ( cl * uGlass > 0.01 ) {
      vec2 c1 = discs( q * 0.55 - slope * 0.6 + vec2( uFlow * 0.55, uFlow * 0.18 ), 0.36 ), c2 = discs( q * 0.95 - slope * 1.6 + vec2( -uFlow * 0.4, uFlow * 0.5 ) + 5.0, 0.34 );
      inside = mix( inside, vec3( 0.50, 0.012, 0.016 ) * ( 0.35 + c2.y ), 0.6 * c2.x * cl );
      inside = mix( inside, vec3( 1.05, 0.085, 0.055 ) * ( 0.25 + c1.y ), 0.88 * c1.x * cl );
    }
    /* The heartbeat spreads outwards as a honeycomb ring. */
    vec3 hx = hexa( q * 0.42 );
    float ring = uPulse * 62.0, front = exp( -pow( ( mm - ring ) / ( 2.4 + ring * 0.10 ), 2.0 ) ) * ( 1.0 - uPulse ) * smoothstep( 0.0, 3.0, mm );
    float line = smoothstep( 0.07, 0.015, hx.x ), cell = hs( hx.yz );
    bloodGlow = front * uGlass * ( vec3( 1.25, 0.20, 0.11 ) * line + vec3( 0.55, 0.05, 0.03 ) * cell ) * ( 1.0 - smoothstep( 40.0, 75.0, mm ) );
    bloodGlow += uGlass * inside * ( 0.42 + 0.20 * beat ) * glass;
    bloodGlow += uGlass * vec3( 1.2, 0.10, 0.05 ) * exp( -mm * mm / 9.0 ) * ( 0.5 + 0.5 * beat );
    diffuseColor.rgb = mix( surface, inside, glass * 0.92 ); bloodDepth = glass;
    float hole = exp( -mm * mm / 0.10 );
    diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.10, 0.0, 0.0 ), hole * 0.9 );
  }`;

const COLOUR = `
  vec3 pore = poreAt( vBind, vBindN, 74.0 ), wide = poreAt( vBind.zxy + 0.37, vBindN.zxy, 17.0 );
  float near = 1.0 - smoothstep( 0.05, 0.9, length( vViewPosition ) );
  cavity = mix( 1.0, 0.84 + 0.22 * pore.z, near );
  diffuseColor.rgb *= mix( 1.0, cavity * ( 0.86 + 0.22 * wide.z ), near );
  diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * vec3( 1.10, 0.86, 0.80 ), near * smoothstep( 0.55, 0.25, wide.z ) * 0.7 );
  /* Welts from earlier bites. */
  for ( int i = 0; i < 8; i++ ) {
    float d = length( vWorld - uWelts[ i ] );
    diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.62, 0.10, 0.07 ), 0.5 * exp( -d * d / 0.000028 ) + 0.75 * exp( -d * d / 0.0000004 ) );
  }
  for ( int i = 0; i < 3; i++ ) {
    float d = length( vWorld - uFeet[ i ] );
    diffuseColor.rgb *= 1.0 - 0.6 * exp( -d * d / 0.0000009 );
  }
${BITTEN}`;

const NORMAL = `
  { float fade = 1.0 - smoothstep( 0.10, 1.1, length( vViewPosition ) ); if ( fade > 0.0 ) {
    vec3 w = pow( abs( vBindN ), vec3( 6.0 ) );
    w /= w.x + w.y + w.z;
    float g = ( pore.z - 0.5 ) * 0.00022 + ( wide.z - 0.5 ) * 0.0009 + ( texture2D( uPores, vBind.xy * 190.0 + vBind.z * 60.0 ).z - 0.5 ) * 0.00007;
    vec3 sx = dFdx( -vViewPosition ), sy = dFdy( -vViewPosition ), R1 = cross( sy, normal ), R2 = cross( normal, sx );
    float det = dot( sx, R1 );
    vec3 grad = sign( det ) * ( dFdx( g ) * R1 + dFdy( g ) * R2 );
    normal = normalize( abs( det ) * normal - grad * fade * mix( 1.0, 0.55, bloodDepth ) );
    }
    }
  `;

/** Blood view only, for the dog's nose and ears. */
export const bloodPatch = (pores: Texture): Patch => ({
  uniforms: { ...biteUniforms, uPores: { value: pores } },
  vertexPars: 'varying vec3 vWorld; varying vec3 vBind; varying vec3 vBindN;',
  vertex: 'vWorld = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz; vBind = position; vBindN = normal;',
  fragmentPars: PARS,
  after: {
    color_fragment: BITTEN,
    roughnessmap_fragment: 'roughnessFactor = mix( roughnessFactor, 0.16, bloodDepth );',
    lights_fragment_end: `
        totalEmissiveRadiance += bloodGlow;
        reflectedLight.indirectDiffuse *= mix( 1.0, 0.35, bloodDepth );
        reflectedLight.directDiffuse *= mix( 1.0, 0.55, bloodDepth );
      `,
  },
});

export function skinMaterial(map: Texture, pores: Texture, unit: number) {
  const m = new MeshPhysicalMaterial({
    map,
    roughness: 0.52,
    sheen: 0.35,
    sheenRoughness: 0.45,
    sheenColor: new Color(0.55, 0.32, 0.24),
    specularIntensity: 0.75,
  });
  m.name = 'skin';
  pores.wrapS = pores.wrapT = RepeatWrapping;
  pores.anisotropy = 8;
  return patch(m, 'skin', {
    uniforms: { ...biteUniforms, uPores: { value: pores }, uUnit: { value: unit } },
    vertexPars: 'varying vec3 vWorld; varying vec3 vBind; varying vec3 vBindN; uniform float uUnit;',
    vertex: `
        vWorld = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;
        vBind = position * uUnit;
        vBindN = normal;
      `,
    fragmentPars: PARS,
    after: {
      color_fragment: COLOUR,
      normal_fragment_maps: NORMAL,
      roughnessmap_fragment: `
          roughnessFactor = mix( clamp( roughnessFactor + 0.20 * ( 0.5 - cavity ), 0.3, 0.9 ), 0.16, bloodDepth );
        `,
      lights_fragment_end: `
          totalEmissiveRadiance += bloodGlow;
          reflectedLight.indirectDiffuse *= mix( 1.0, 0.35, bloodDepth ) * mix( 0.8, 1.0, cavity );
          reflectedLight.directDiffuse *= mix( 1.0, 0.55, bloodDepth );
        `,
    },
    // Subsurface scattering: light wraps past the shadow edge, red furthest.
    within: [
      [
        'lights_physical_pars_fragment',
        'reflectedLight.directDiffuse += irradiance * diffuseBRDF * ( 1.0 - F );',
        `
          vec3 creep = vec3( 0.38, 0.14, 0.08 );
          vec3 soft = saturate( ( vec3( dot( geometryNormal, directLight.direction ) ) + creep ) / ( 1.0 + creep ) );
          reflectedLight.directDiffuse += soft * directLight.color * diffuseBRDF * ( 1.0 - F );
        `,
      ],
    ],
  });
}

/** Metres per stored unit. Packed models store normalised positions. */
export function unitOf(mesh: SkinnedMesh) {
  const g = mesh.geometry.attributes.position,
    a = new Vector3(),
    b = new Vector3(),
    A = new Vector3(),
    B = new Vector3();
  let sum = 0,
    n = 0;
  mesh.updateWorldMatrix(true, false);
  mesh.skeleton.update();
  for (let i = 0; i + 400 < g.count; i += 997) {
    a.fromBufferAttribute(g, i);
    b.fromBufferAttribute(g, i + 1);
    const w = mesh.skeleton.bones[mesh.geometry.attributes.skinIndex.getX(i)];
    if (!w) continue;
    const j = mesh.geometry.attributes.skinIndex.getX(i),
      k = mesh.skeleton.boneInverses[j];
    A.copy(a).applyMatrix4(mesh.bindMatrix).applyMatrix4(k);
    B.copy(b).applyMatrix4(mesh.bindMatrix).applyMatrix4(k);
    const l = a.distanceTo(b);
    if (l > 1e-9) {
      sum += A.distanceTo(B) / l;
      n++;
    }
  }
  return n ? sum / n : 1;
}

export function dressPerson(root: Group, pores: Texture, cloth: Texture) {
  const mats: MeshStandardMaterial[] = [];
  cloth.wrapS = cloth.wrapT = RepeatWrapping;
  root.traverse(o => {
    if (!asSkinned(o)) return;
    const old = o.material as MeshStandardMaterial,
      part = o.name.split('.')[0].replace(/_?\d+$/, '');
    let m: MeshStandardMaterial;
    o.castShadow = o.receiveShadow = true;
    boundLoosely(o);
    if (old.map) old.map.anisotropy = 8;
    if (part === 'skin') m = skinMaterial(old.map!, pores, unitOf(o));
    else if (part === 'eye') {
      m = new MeshPhysicalMaterial({
        map: old.map,
        roughness: 0.08,
        alphaTest: 0.5,
        clearcoat: 1,
        clearcoatRoughness: 0.03,
      });
      o.castShadow = false;
    } else if (part === 'hair') {
      m = new MeshStandardMaterial({
        map: old.map,
        color: old.color,
        roughness: 0.55,
        side: DoubleSide,
        alphaTest: 0.3,
        alphaToCoverage: true,
      });
    } else if (part === 'brow' || part === 'lash') {
      m = new MeshStandardMaterial({
        map: old.map,
        color: old.color,
        roughness: 0.8,
        side: DoubleSide,
        transparent: true,
        depthWrite: false,
      });
      o.castShadow = false;
      o.renderOrder = 2;
    } else if (part === 'glasses')
      m = new MeshPhysicalMaterial({
        color: old.map ? 0xffffff : 0x15110f,
        map: old.map,
        roughness: 0.18,
        clearcoat: 1,
        side: DoubleSide,
      });
    else if (part === 'cloth') {
      m = new MeshStandardMaterial({
        map: old.map,
        color: old.color,
        normalMap: old.normalMap,
        roughness: 0.92,
        side: DoubleSide,
      });
      weave(m, cloth);
    } else {
      m = new MeshStandardMaterial({ map: old.map, color: old.color, roughness: 0.4 });
      o.castShadow = false;
    }
    m.name = `${root.name}_${part}`;
    o.material = m;
    mats.push(m);
  });
  return mats;
}

/** Fabric weave that fades in at close range. */
function weave(m: MeshStandardMaterial, cloth: Texture) {
  patch(m, `cloth-${!!m.normalMap}`, {
    uniforms: { uCloth: { value: cloth } },
    vertexPars: 'varying vec2 vCloth;',
    vertex: 'vCloth = uv * 26.0;',
    fragmentPars: 'varying vec2 vCloth; uniform sampler2D uCloth;',
    after: {
      color_fragment: `
          vec3 thread = texture2D( uCloth, vCloth ).rgb;
          float closeUp = 1.0 - smoothstep( 0.25, 1.6, length( vViewPosition ) );
          diffuseColor.rgb *= mix( vec3( 1.0 ), 0.35 + thread * 2.9, closeUp * 0.75 );
        `,
    },
  });
}

/** Enables frustum culling, with margin for reaching arms. */
export function boundLoosely(o: SkinnedMesh) {
  o.computeBoundingSphere();
  o.boundingSphere!.radius += 0.45 / Math.max(1e-6, o.getWorldScale(new Vector3()).x);
  o.frustumCulled = true;
}
