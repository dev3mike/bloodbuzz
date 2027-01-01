import {
  HalfFloatType,
  NoToneMapping,
  PCFShadowMap,
  PerspectiveCamera,
  Scene,
  ShaderMaterial,
  Vector2,
  Vector3,
  WebGLRenderTarget,
  WebGLRenderer,
} from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';

export interface Quality {
  name: string;
  scale: number;
  samples: number;
  bloom: boolean;
  shadow: number;
  pile: number;
}
export const QUALITIES: Quality[] = [
  { name: 'Low', scale: 0.62, samples: 0, bloom: false, shadow: 512, pile: 0 },
  { name: 'Medium', scale: 0.82, samples: 2, bloom: true, shadow: 1024, pile: 7 },
  { name: 'High', scale: 1, samples: 4, bloom: true, shadow: 2048, pile: 14 },
];

/** Renderer, render targets and post-processing. */
export class Stage {
  readonly renderer: WebGLRenderer;
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(78, 1, 0.003, 30);
  private target: WebGLRenderTarget;
  private readonly bloom: UnrealBloomPass;
  private readonly quad: FullScreenQuad;
  private readonly out: ShaderMaterial;
  quality = QUALITIES[2];
  private readonly size = new Vector2(1, 1);
  /** Strength of each post effect, 0 at rest. */
  readonly look = {
    dash: 0,
    danger: 0,
    fade: 1,
    blood: 0,
    hurt: 0,
    zap: 0,
    fumes: 0,
    exposure: 1.3,
    tint: new Vector3(0.94, 1.01, 1.08),
  };

  constructor(readonly canvas: HTMLCanvasElement) {
    this.renderer = new WebGLRenderer({
      canvas,
      antialias: false,
      powerPreference: 'high-performance',
      stencil: false,
      alpha: false,
    });
    this.renderer.toneMapping = NoToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.info.autoReset = false;
    this.renderer.autoClear = false;
    this.target = this.makeTarget();
    this.bloom = new UnrealBloomPass(new Vector2(256, 256), 0.22, 0.5, 1.35);
    this.out = new ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      uniforms: {
        tImage: { value: null },
        uTime: { value: 0 },
        uAspect: { value: 1 },
        uDash: { value: 0 },
        uDanger: { value: 0 },
        uFade: { value: 0 },
        uBlood: { value: 0 },
        uHurt: { value: 0 },
        uZap: { value: 0 },
        uFumes: { value: 0 },
        uTint: { value: this.look.tint },
        toneMappingExposure: { value: 1 },
      },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }',
      fragmentShader: `
        varying vec2 vUv;
        uniform sampler2D tImage;
        uniform float uTime, uAspect, uDash, uDanger, uFade, uBlood, uHurt, uZap, uFumes;
        uniform vec3 uTint;
        #include <common>
        #include <tonemapping_pars_fragment>
        float rnd( vec2 p ){ return fract( sin( dot( p, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ); }
        void main(){
          vec2 c = vUv - 0.5;
          float r2 = dot( c * vec2( uAspect, 1.0 ), c * vec2( uAspect, 1.0 ) );
          vec3 col;
          float n = rnd( gl_FragCoord.xy + fract( uTime ) * 91.0 );
          if ( uDash > 0.01 ) {
            col = vec3( 0.0 );
            for ( int i = 0; i < 9; i++ ) {
              float k = 1.0 - uDash * 0.20 * smoothstep( 0.01, 0.5, r2 ) * ( float( i ) + n ) / 9.0;
              col += texture2D( tImage, 0.5 + c * k ).rgb;
            } col /= 9.0;
          }
          else {
            float ca = 0.0022 * r2 + 0.006 * uZap * r2 * sin( uTime * 90.0 );
            col = vec3( texture2D( tImage, 0.5 + c * ( 1.0 + ca ) ).r, texture2D( tImage, vUv ).g, texture2D( tImage, 0.5 + c * ( 1.0 - ca ) ).b );
          }
          col *= 1.0 - 0.55 * smoothstep( 0.10, 0.95, r2 );
          col = mix( col, col * vec3( 1.25, 0.62, 0.60 ), uBlood * 0.5 );
          if ( uFumes > 0.0 ) {
            float milk = uFumes * ( 0.25 + 1.1 * smoothstep( 0.0, 0.5, r2 ) );
            col = mix( col, vec3( dot( col, vec3( 0.3, 0.6, 0.1 ) ) ) * vec3( 0.95, 1.1, 0.8 ) + 0.05, min( 0.85, milk ) );
          }
          col *= uTint;
          col += uZap * vec3( 0.10, 0.04, 0.30 ) * ( 0.4 + r2 ) * ( 0.7 + 0.3 * n );
          col = AgXToneMapping( col );
          float l = dot( col, vec3( 0.2126, 0.7152, 0.0722 ) );
          col = max( vec3( 0.0 ), mix( vec3( l ), col, 1.07 ) ); col = pow( col, vec3( 1.18 ) ) * 1.10;
          float rim = smoothstep( 0.16, 0.85, r2 );
          col = mix( col, vec3( 0.42, 0.012, 0.012 ), rim * uDanger * 0.55 );
          col = mix( col, vec3( 0.30, 0.0, 0.0 ), uHurt * ( 0.45 + 0.5 * rim ) );
          col *= uFade;
          col = sRGBTransferOETF( vec4( col, 1.0 ) ).rgb;
          col += ( n - 0.5 ) * 0.022;
          gl_FragColor = vec4( col, 1.0 );
        }`,
    });
    this.quad = new FullScreenQuad(this.out);
  }
  private makeTarget() {
    return new WebGLRenderTarget(4, 4, {
      type: HalfFloatType,
      samples: this.quality.samples,
      stencilBuffer: false,
    });
  }
  get pixelRatio() {
    return Math.min(window.devicePixelRatio || 1, 1.5) * this.quality.scale;
  }
  setQuality(q: Quality) {
    this.quality = q;
    this.target.dispose();
    this.target = this.makeTarget();
    this.resize();
  }
  resize() {
    const w = Math.max(1, this.canvas.clientWidth),
      h = Math.max(1, this.canvas.clientHeight);
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(w, h, false);
    this.renderer.getDrawingBufferSize(this.size);
    this.target.setSize(this.size.x, this.size.y);
    this.bloom.setSize(this.size.x / 2, this.size.y / 2);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.out.uniforms.uAspect.value = w / h;
  }
  /** Compiles shaders for the off-screen target, which needs other variants than the screen. */
  async compile(scene: Scene, camera: PerspectiveCamera) {
    this.renderer.setRenderTarget(this.target);
    const done = this.renderer.compileAsync(scene, camera);
    this.renderer.setRenderTarget(null);
    await done;
  }
  /** Updates shadows every frame instead of every third, for fast motion. */
  busy = false;
  private count = 0;
  render(dt: number, overlay: { scene: Scene; camera: PerspectiveCamera } | null) {
    const r = this.renderer,
      u = this.out.uniforms,
      l = this.look;
    r.info.reset();
    r.shadowMap.needsUpdate = this.busy || this.count++ % 3 === 0;
    r.setRenderTarget(this.target);
    r.clear(true, true, false);
    r.render(this.scene, this.camera);
    if (overlay) {
      r.shadowMap.needsUpdate = false;
      r.clearDepth();
      r.render(overlay.scene, overlay.camera);
    }
    if (this.quality.bloom) this.bloom.render(r, this.target, this.target, dt, false);
    u.tImage.value = this.target.texture;
    u.uTime.value = (u.uTime.value + dt) % 97;
    u.uDash.value = l.dash;
    u.uDanger.value = l.danger;
    u.uFade.value = l.fade;
    u.uBlood.value = l.blood;
    u.uHurt.value = l.hurt;
    u.uZap.value = l.zap;
    u.uFumes.value = l.fumes;
    u.toneMappingExposure.value = l.exposure;
    r.setRenderTarget(null);
    this.quad.render(r);
  }
}
