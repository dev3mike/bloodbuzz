import {
  Color,
  CubeCamera,
  DataTexture,
  FloatType,
  Group,
  HalfFloatType,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Object3D,
  PMREMGenerator,
  PointLight,
  RGBAFormat,
  SpotLight,
  SRGBColorSpace,
  TextureLoader,
  Vector3,
  WebGLCubeRenderTarget,
  type Texture,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import type { HostId } from '../sim/types';
import type { Stage } from '../render/stage';
import { carpet, dust, flyScreen, garden, zapGlow } from '../render/extras';
import { patch } from '../render/patch';
import { bloodPatch, boundLoosely, dressPerson } from '../render/skin';
import { dressRoom, roomTextures, time, tvCut, tvGlow } from '../render/surfaces';
import { Gamepad } from './gamepad';
import { Human } from './human';
import { Cat, Dog } from './pets';
import { asSkinned } from './skinning';
import { RoomWorld, layout, v3 } from './room';

const PEOPLE = ['grandpa', 'teen', 'dad', 'mom'] as const,
  FILES = import.meta.glob<string>('../assets/**/*.{glb,webp}', {
    query: '?url',
    import: 'default',
    eager: true,
  });

export class LivingRoom {
  world!: RoomWorld;
  readonly people = new Map<HostId, Human>();
  cat!: Cat;
  dog!: Dog;
  private gamepad!: Gamepad;
  lamp!: SpotLight;
  environment!: Texture;
  readonly lampAt = v3(layout.lights.lamp.pos);
  private readonly glow = zapGlow();
  private readonly motes = dust();
  private pile: Mesh | null = null;
  private tv!: PointLight;
  private violet!: PointLight;
  private rugLight!: Texture;
  private rugMap!: Texture;
  private readonly dogTime = { value: 0 };
  private readonly dogSneeze = { value: 0 };
  private readonly catBlink = { value: 0 };

  constructor(private readonly stage: Stage) {}

  /** Loads and builds the scene. `small` picks the lighter files, for phones. */
  async load(small: boolean, progress: (done: number) => void) {
    const url = (p: string) => FILES[`../assets/${small ? 'small' : 'full'}/${p}`],
      gltf = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder),
      images = new TextureLoader(),
      names = ['room', ...PEOPLE, 'dog', 'cat'],
      tiles = [...roomTextures, 'art', 'pores', 'denim_c'];
    let done = 0;
    const total = names.length + tiles.length + 2,
      tick = <T>(x: T) => {
        progress(++done / total);
        return x;
      };
    const image = (p: string) =>
      images.loadAsync(url(p)).then(t => {
        t.flipY = false;
        return tick(t);
      });
    const [models, tex, shell, things] = await Promise.all([
      Promise.all(names.map(n => gltf.loadAsync(url(`${n}.glb`)).then(g => tick(g.scene)))),
      Promise.all(tiles.map(n => image(`tex/${n}.webp`))),
      image('light_shell.webp'),
      image('light_things.webp'),
    ]);
    const t = Object.fromEntries(tiles.map((n, i) => [n, tex[i]])),
      part = Object.fromEntries(names.map((n, i) => [n, models[i]])) as Record<string, Group>,
      { scene } = this.stage;
    for (const l of [shell, things]) {
      l.channel = 1;
      l.anisotropy = 4;
    }
    t.denim_c.colorSpace = SRGBColorSpace;
    this.world = new RoomWorld(part.room);
    dressRoom(part.room, t, { shell, things });
    scene.add(part.room, garden(), flyScreen(), this.glow, this.motes);
    this.rugMap = t.carpet_c;
    this.rugLight = await this.readRug(part.room, things);

    for (const id of PEOPLE) {
      const g = this.place(part[id], id);
      dressPerson(g, t.pores, t.denim_c);
      const h = new Human(id, g);
      this.people.set(id, h);
    }
    this.dog = new Dog(this.place(part.dog, 'dog'));
    this.dressDog(part.dog, t.pores);
    this.cat = new Cat(this.place(part.cat, 'cat'));
    this.dressCat(part.cat);
    this.world.hosts.push(...this.people.values(), this.dog, this.cat);
    this.gamepad = new Gamepad(this.people.get('teen')!);
    this.gamepad.follow();
    scene.add(this.gamepad);
    this.lights();
    // Compiles in parallel, where the captures would compile one by one.
    await this.stage.compile(scene, this.stage.camera);
    this.capture();
    part.teen.traverse(o => {
      const m = o instanceof Mesh && (o.material as MeshStandardMaterial).envMap;
      if (m) this.gamepad.material.envMap = m;
    });
  }

  private place(g: Group, id: keyof typeof layout.places) {
    const p = layout.places[id],
      at = new Group();
    at.name = id;
    at.position.copy(v3(p.pos));
    at.rotation.y = p.turn;
    at.add(g);
    this.stage.scene.add(at);
    at.updateMatrixWorld(true);
    at.traverse(o => {
      if (o instanceof Mesh) {
        o.castShadow = o.receiveShadow = true;
      }
    });
    return at;
  }

  private lights() {
    const { scene } = this.stage,
      L = layout.lights,
      power = 1 / (4 * Math.PI);
    const s = (this.lamp = new SpotLight(
      new Color(...(L.lamp.color as [number, number, number])),
      L.lamp.watts * power * 1.15,
      0,
      1.12,
      0.5,
      2,
    ));
    s.position.copy(this.lampAt);
    s.target.position.set(-1.72, 0.98, -0.02);
    s.castShadow = true;
    s.shadow.mapSize.setScalar(this.stage.quality.shadow);
    s.shadow.camera.near = 0.12;
    s.shadow.camera.far = 6;
    s.shadow.bias = -0.0006;
    s.shadow.normalBias = 0.006;
    s.shadow.radius = 3;
    scene.add(s, s.target);
    const point = (n: keyof typeof L, k: number) => {
      const l = new PointLight(
        new Color(...(L[n].color as [number, number, number])),
        L[n].watts * power * k,
        0,
        2,
      );
      l.position.copy(v3(L[n].pos));
      scene.add(l);
      return l;
    };
    point('side', 0.75);
    this.tv = point('tv', 2.6);
    this.tv.position.z -= 0.15;
    this.violet = point('zapper', 1.6);
    point('kitchen', 1);
  }

  /** Captures an environment map beside each character, for local lighting. */
  private capture() {
    const { renderer, scene } = this.stage,
      pmrem = new PMREMGenerator(renderer),
      hidden: Object3D[] = [this.motes, this.glow];
    scene.traverse(o => {
      if (o.parent === scene && (this.people.has(o.name as HostId) || o.name === 'dog' || o.name === 'cat'))
        hidden.push(o);
    });
    hidden.forEach(o => (o.visible = false));
    const lamps: Object3D[] = [];
    scene.traverse(o => {
      if (o instanceof Mesh && (o.material as { name: string }).name === 'glow') {
        lamps.push(o);
        o.visible = false;
      }
    });
    const shoot = (p: Vector3) => {
      const rt = new WebGLCubeRenderTarget(128, {
          type: HalfFloatType,
          generateMipmaps: true,
          minFilter: LinearMipmapLinearFilter,
        }),
        c = new CubeCamera(0.05, 20, rt);
      c.position.copy(p);
      scene.add(c);
      renderer.setRenderTarget(null);
      const auto = renderer.autoClear;
      renderer.autoClear = true;
      c.update(renderer, scene);
      renderer.autoClear = auto;
      scene.remove(c);
      const e = pmrem.fromCubemap(rt.texture).texture;
      rt.dispose();
      return e;
    };
    this.environment = shoot(new Vector3(0.2, 1.3, 0.6));
    const spots: Record<string, Vector3> = {
        grandpa: new Vector3(-1.6, 1.0, 0.25),
        sofa: new Vector3(0.5, 0.95, 0.0),
        dog: new Vector3(-0.9, 0.4, 1.25),
        cat: new Vector3(-2.7, 0.8, 1.2),
      },
      env = Object.fromEntries(Object.entries(spots).map(([k, p]) => [k, shoot(p)]));
    scene.environment = this.environment;
    hidden.concat(lamps).forEach(o => (o.visible = true));
    pmrem.dispose();
    for (const o of hidden)
      if (o.name)
        o.traverse(m => {
          if (m instanceof Mesh) {
            const x = m.material as MeshStandardMaterial;
            x.envMap = env[o.name] ?? env.sofa;
            x.envMapIntensity = 1;
            x.needsUpdate = true;
          }
        });
  }

  /** Copies the rug's baked light into its own texture for the pile. */
  private async readRug(room: Group, light: Texture) {
    const c = document.createElement('canvas'),
      img = light.image as CanvasImageSource & { width: number; height: number };
    c.width = img.width;
    c.height = img.height;
    const x = c.getContext('2d', { willReadFrequently: true })!;
    x.drawImage(img, 0, 0);
    let mesh: Mesh | null = null;
    room.traverse(o => {
      if (o instanceof Mesh && (o.material as { name: string }).name === 'carpet') mesh = o;
    });
    const g = mesh!.geometry,
      p = g.attributes.position,
      u = g.attributes.uv1,
      ix = g.index!,
      a = new Vector3(),
      { pos, w, d } = layout.rug;
    // The top of the rug maps linearly to the light map. Derive that mapping from its largest triangle.
    let best = 0,
      T = [0, 1, 2];
    const P = (i: number) => a.fromBufferAttribute(p, i).applyMatrix4(mesh!.matrixWorld).clone();
    for (let i = 0; i < ix.count; i += 3) {
      const t = [ix.getX(i), ix.getX(i + 1), ix.getX(i + 2)];
      const [A, B, C] = t.map(P),
        area = B.sub(A).cross(C.sub(A)).y;
      if (area > best) {
        best = area;
        T = t;
      }
    }
    const [A, B, C] = T.map(P),
      det = (B.x - A.x) * (C.z - A.z) - (C.x - A.x) * (B.z - A.z),
      N = 96,
      out = new Float32Array(N * N * 4),
      px = x.getImageData(0, 0, c.width, c.height).data;
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++) {
        const X = pos[0] + ((i + 0.5) / N - 0.5) * w * 0.985,
          Z = pos[2] + ((j + 0.5) / N - 0.5) * d * 0.98,
          s = ((X - A.x) * (C.z - A.z) - (C.x - A.x) * (Z - A.z)) / det,
          r = ((B.x - A.x) * (Z - A.z) - (X - A.x) * (B.z - A.z)) / det;
        const U = u.getX(T[0]) * (1 - s - r) + u.getX(T[1]) * s + u.getX(T[2]) * r,
          V = u.getY(T[0]) * (1 - s - r) + u.getY(T[1]) * s + u.getY(T[2]) * r,
          k =
            (Math.min(c.height - 1, Math.max(0, Math.floor(V * c.height))) * c.width +
              Math.min(c.width - 1, Math.max(0, Math.floor(U * c.width)))) *
            4;
        for (let q = 0; q < 3; q++) out[(j * N + i) * 4 + q] = (px[k + q] / 255) ** 2 * 6;
        out[(j * N + i) * 4 + 3] = 1;
      }
    const tex = new DataTexture(out, N, N, RGBAFormat, FloatType);
    tex.minFilter = tex.magFilter = LinearFilter;
    tex.needsUpdate = true;
    return tex;
  }

  private dressDog(root: Object3D, pores: Texture) {
    const blood = bloodPatch(pores);
    root.traverse(o => {
      if (!(o instanceof Mesh)) return;
      const old = o.material as MeshStandardMaterial;
      old.map!.anisotropy = 8;
      o.material = patch(
        new MeshPhysicalMaterial({
          map: old.map,
          roughness: 0.85,
          sheen: 0.5,
          sheenRoughness: 0.6,
          sheenColor: new Color(0.35, 0.26, 0.18),
          name: 'dog',
        }),
        'dog',
        {
          ...blood,
          uniforms: { ...blood.uniforms, uT: this.dogTime, uS: this.dogSneeze },
          vertexPars: `${blood.vertexPars} uniform float uT, uS; attribute float _zone; varying float vWet;`,
          begin:
            'vec3 transformed = position + normal * 0.010 * ( 0.5 + 0.5 * sin( uT * 1.35 ) ) * smoothstep( 0.0, 1.0, position.y * 2.0 ) * float( _zone < 0.5 ); transformed += vec3( 0.0, 0.03, 0.0 ) * uS * sin( uS * 24.0 ) * step( 0.5, _zone );',
          vertex: `${blood.vertex} vWet = step( 2.5, _zone );`,
          fragmentPars: `${blood.fragmentPars} varying float vWet;`,
          after: {
            ...blood.after,
            roughnessmap_fragment: `roughnessFactor = mix( roughnessFactor, 0.28, vWet ); ${blood.after!.roughnessmap_fragment}`,
          },
        },
      );
    });
  }
  private dressCat(root: Object3D) {
    root.traverse(o => {
      if (!(o instanceof Mesh)) return;
      const old = o.material as MeshStandardMaterial;
      if (old.map) old.map.anisotropy = 8;
      if (asSkinned(o)) boundLoosely(o);
      if (o.name === 'eye') {
        o.castShadow = false;
        o.material = new MeshPhysicalMaterial({
          map: old.map,
          roughness: 0.06,
          clearcoat: 1,
          emissive: 0xffffff,
          emissiveMap: old.map,
          emissiveIntensity: 0.18,
          name: 'cat_eye',
        });
      } else if (o.name === 'fur')
        o.material = new MeshPhysicalMaterial({
          map: old.map,
          normalMap: old.normalMap,
          roughness: 0.8,
          sheen: 0.7,
          sheenRoughness: 0.5,
          sheenColor: new Color(0.4, 0.33, 0.28),
          name: 'cat_fur',
        });
      else o.material = new MeshStandardMaterial({ color: 0xe8e0d4, roughness: 0.5, name: 'cat_whisker' });
    });
  }

  setPile(slices: number) {
    if (this.pile) {
      this.stage.scene.remove(this.pile);
      this.pile.geometry.dispose();
      this.pile = null;
    }
    if (slices) this.stage.scene.add((this.pile = carpet(this.rugMap, this.rugLight, slices)));
  }

  update(dt: number, zapHeat: number) {
    time.value += dt;
    const c = tvCut(time.value),
      f = time.value % 5.3;
    this.tv.intensity =
      (layout.lights.tv.watts / (4 * Math.PI)) *
      2.6 *
      c.level *
      Math.min(1, f * 4 + 0.15) *
      (1 + 0.06 * Math.sin(time.value * 7));
    tvGlow.value = 1;
    this.violet.intensity =
      (layout.lights.zapper.watts / (4 * Math.PI)) *
      (1.6 + 5 * zapHeat) *
      (0.95 + 0.05 * Math.sin(time.value * 100));
    (this.glow.material as unknown as { uniforms: { uHot: { value: number } } }).uniforms.uHot.value =
      zapHeat;
    (this.motes.material as unknown as { uniforms: { uPx: { value: number } } }).uniforms.uPx.value =
      this.stage.renderer.domElement.height * 0.62;
    this.gamepad.follow();
    this.dogTime.value = this.dog.time;
    this.dogSneeze.value = this.dog.sneeze;
    this.catBlink.value = this.cat.blink;
  }
}
