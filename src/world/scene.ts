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
  type Material,
  type ShaderMaterial,
  type Texture,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import type { Game } from '../sim/game';
import type { Light } from '../sim/levels';
import type { HostId } from '../sim/types';
import type { Stage } from '../render/stage';
import { carpet, daylight, dust, flyScreen, garden, zapGlow } from '../render/extras';
import { patch } from '../render/patch';
import { Blind, FanView, Glasses, Mist, SprayerView, footprint } from '../render/props';
import { bloodPatch, boundLoosely, dressPerson } from '../render/skin';
import { dressRoom, lampGlow, roomTextures, shadeLight, time, tvCut } from '../render/surfaces';
import { Gamepad } from './gamepad';
import { Human } from './human';
import { MOODS, type Mood } from './moods';
import { Cat, Dog } from './pets';
import { asSkinned } from './skinning';
import { GLASSES, RoomWorld, layout, v3 } from './room';

const PEOPLE = ['grandpa', 'teen', 'dad', 'mom'] as const,
  FILES = import.meta.glob<string>('../assets/**/*.{glb,webp}', {
    query: '?url',
    import: 'default',
    eager: true,
  });

/** Everything that changes with the time of day and takes time to make. */
interface LightSet {
  shell: Texture;
  things: Texture;
  rug: Texture;
  env: Record<string, Texture>;
}

export class LivingRoom {
  world!: RoomWorld;
  readonly people = new Map<HostId, Human>();
  cat!: Cat;
  dog!: Dog;
  private gamepad!: Gamepad;
  /** Main light: a lamp, the moon or the sun. */
  private lamp!: SpotLight;
  environment!: Texture;
  mood: Mood = MOODS.evening;
  light: Light | null = null;
  private readonly jobs = new Map<Light, Promise<void>>();
  private readonly sets = new Map<Light, LightSet>();
  private surfaces = new Map<string, Material>();
  private readonly shiny = new Map<string, MeshStandardMaterial[]>();
  private lamps: PointLight[] = [];
  private lampPower: number[] = [];
  private image!: (path: string) => Promise<Texture>;
  private room!: Group;
  private fan!: FanView;
  private sprayer!: SprayerView;
  private glasses!: Glasses;
  private readonly blind = new Blind();
  private readonly mist = new Mist();
  private readonly glow = zapGlow();
  private readonly motes = dust();
  private pile: Mesh | null = null;
  private tv!: PointLight;
  private violet!: PointLight;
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
    this.image = async p => {
      const t = await images.loadAsync(url(p));
      t.flipY = false;
      return t;
    };
    const image = (p: string) => this.image(p).then(tick);
    const [models, tex, shell, things] = await Promise.all([
      Promise.all(names.map(n => gltf.loadAsync(url(`${n}.glb`)).then(g => tick(g.scene)))),
      Promise.all(tiles.map(n => image(`tex/${n}.webp`))),
      image('light_shell.webp'),
      image('light_things.webp'),
    ]);
    const t = Object.fromEntries(tiles.map((n, i) => [n, tex[i]])),
      part = Object.fromEntries(names.map((n, i) => [n, models[i]])) as Record<string, Group>,
      { scene } = this.stage;
    t.denim_c.colorSpace = SRGBColorSpace;
    this.world = new RoomWorld(part.room);
    this.room = part.room;
    this.surfaces = dressRoom(part.room, t, { shell, things });
    this.fan = new FanView(this.world.fan.pos);
    this.sprayer = new SprayerView(this.world.sprayer);
    this.glasses = new Glasses(GLASSES);
    scene.add(part.room, garden(), flyScreen(), this.glow, this.motes);
    scene.add(this.fan, this.sprayer, this.glasses, this.blind, this.mist.mesh);
    this.rugMap = t.carpet_c;

    for (const id of PEOPLE) {
      const g = this.place(part[id], id);
      dressPerson(g, t.pores, t.denim_c);
      const h = new Human(id, g);
      this.people.set(id, h);
    }
    this.dog = new Dog(this.place(part.dog, 'dog'));
    this.dressDog(part.dog, t.pores);
    this.cat = new Cat(this.place(part.cat, 'cat'));
    this.cat.root.add(footprint(0.15));
    this.dressCat(part.cat);
    this.world.hosts.push(...this.people.values(), this.dog, this.cat);
    this.gamepad = new Gamepad(this.people.get('teen')!);
    this.gamepad.follow();
    scene.add(this.gamepad);
    this.lights();
    this.findShiny();
    this.jobs.set('evening', Promise.resolve());
    await this.add('evening', shell, things);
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
    const s = (this.lamp = new SpotLight());
    s.castShadow = true;
    s.shadow.mapSize.setScalar(this.stage.quality.shadow);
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
    this.lamps = [point('side', 0.75), point('kitchen', 1)];
    this.lampPower = this.lamps.map(l => l.intensity);
    this.tv = point('tv', 2.6);
    this.tv.position.z -= 0.15;
    this.violet = point('zapper', 1.6);
  }

  // Time of day

  /** Loads the baked light for a time of day, and captures reflections in it. Later calls return at once. */
  prepare(light: Light) {
    let job = this.jobs.get(light);
    if (!job) {
      job = this.build(light);
      this.jobs.set(light, job);
      // A failed download may be tried again.
      job.catch(() => this.jobs.delete(light));
    }
    return job;
  }
  private async build(light: Light) {
    const [shell, things] = await Promise.all(
      ['shell', 'things'].map(part => this.image(`light_${part}_${light}.webp`)),
    );
    await this.add(light, shell, things);
  }
  private async add(light: Light, shell: Texture, things: Texture) {
    for (const t of [shell, things]) {
      t.channel = 1;
      t.anisotropy = 4;
      this.stage.renderer.initTexture(t);
    }
    const set: LightSet = { shell, things, rug: this.readRug(things), env: {} },
      before = this.light;
    this.sets.set(light, set);
    this.apply(light);
    // Compiles in parallel, where the captures would compile one by one.
    if (!before) await this.stage.compile(this.stage.scene, this.stage.camera);
    set.env = this.capture();
    if (before) this.apply(before);
    this.reflect();
  }
  /** Changes the time of day at once. The light must be prepared. */
  setLight(light: Light) {
    if (light === this.light || !this.sets.get(light)?.env.room) return;
    this.apply(light);
    this.reflect();
  }
  private apply(light: Light) {
    const set = this.sets.get(light)!,
      m = MOODS[light],
      k = m.key,
      s = this.lamp;
    this.light = light;
    this.mood = m;
    for (const [key, x] of this.surfaces)
      if (x instanceof MeshStandardMaterial && x.lightMap)
        x.lightMap = key.startsWith('shell') ? set.shell : set.things;
    if (this.pile) (this.pile.material as ShaderMaterial).uniforms.uLight.value = set.rug;
    lampGlow.value = m.lamps;
    shadeLight.value = m.shade;
    daylight.value = m.day;
    s.position.copy(k.pos);
    s.target.position.copy(k.at);
    s.target.updateMatrixWorld();
    s.color.setRGB(...k.color);
    s.intensity = k.candela;
    s.angle = k.angle;
    s.penumbra = k.soft;
    s.shadow.camera.near = k.near;
    s.shadow.camera.far = k.far;
    s.shadow.camera.updateProjectionMatrix();
    this.lamps.forEach((l, i) => (l.intensity = this.lampPower[i] * m.lamps));
    this.mist.tint(m.mist);
    this.fan.tint(m.mist);
    this.stage.look.exposure = m.exposure;
    this.stage.look.tint.set(...m.tint);
  }
  /** Hands the captured reflections to everybody. */
  private reflect() {
    const env = this.sets.get(this.light!)!.env;
    if (!env.room) return;
    this.environment = this.stage.scene.environment = env.room;
    for (const [name, list] of this.shiny) for (const m of list) m.envMap = env[name];
  }

  /** Captures an environment map beside each character, for local lighting. */
  private capture() {
    const { renderer, scene } = this.stage,
      pmrem = new PMREMGenerator(renderer),
      hidden: [Object3D, boolean][] = [],
      hide = (o: Object3D) => {
        hidden.push([o, o.visible]);
        o.visible = false;
      };
    [this.motes, this.glow, this.mist.mesh, ...this.fan.effects, this.gamepad, this.glasses].forEach(hide);
    scene.traverse(o => {
      if (o.parent === scene && (this.people.has(o.name as HostId) || o.name === 'dog' || o.name === 'cat'))
        hide(o);
    });
    scene.traverse(o => {
      if (o instanceof Mesh && (o.material as { name: string }).name === 'glow') hide(o);
    });
    const shoot = (x: number, y: number, z: number) => {
      const rt = new WebGLCubeRenderTarget(128, {
          type: HalfFloatType,
          generateMipmaps: true,
          minFilter: LinearMipmapLinearFilter,
        }),
        c = new CubeCamera(0.05, 20, rt);
      c.position.set(x, y, z);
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
    const env = {
      room: shoot(0.2, 1.3, 0.6),
      grandpa: shoot(-1.6, 1.0, 0.25),
      sofa: shoot(0.5, 0.95, 0.0),
      dog: shoot(-0.9, 0.4, 1.25),
      cat: shoot(-2.7, 0.8, 1.2),
    };
    hidden.forEach(([o, was]) => (o.visible = was));
    pmrem.dispose();
    return env;
  }
  /** Lists the materials that use each environment map. */
  private findShiny() {
    const spot = (o: Object3D | undefined, name: string) =>
      o?.traverse(m => {
        if (!(m instanceof Mesh)) return;
        const x = m.material;
        if (!(x instanceof MeshStandardMaterial)) return;
        x.envMapIntensity = 1;
        this.shiny.set(name, [...(this.shiny.get(name) ?? []), x]);
      });
    const { scene } = this.stage;
    spot(scene.getObjectByName('grandpa'), 'grandpa');
    for (const id of ['teen', 'dad', 'mom']) spot(scene.getObjectByName(id), 'sofa');
    spot(this.gamepad, 'sofa');
    spot(scene.getObjectByName('dog'), 'dog');
    spot(scene.getObjectByName('cat'), 'cat');
  }

  /** Copies the rug's baked light into its own texture for the pile. */
  private readRug(light: Texture) {
    const c = document.createElement('canvas'),
      img = light.image as CanvasImageSource & { width: number; height: number };
    c.width = img.width;
    c.height = img.height;
    const x = c.getContext('2d', { willReadFrequently: true })!;
    x.drawImage(img, 0, 0);
    let mesh: Mesh | null = null;
    this.room.traverse(o => {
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
    if (slices)
      this.stage.scene.add((this.pile = carpet(this.rugMap, this.sets.get(this.light!)!.rug, slices)));
  }

  /** Shows the things a level uses. */
  private stageProps(dt: number, g: Game) {
    const { rules, level } = g;
    this.setLight(g.light);
    this.fan.visible = !!rules.fan;
    this.fan.update(dt, g.fan.turn, g.fan.on);
    this.sprayer.visible = !!rules.spray;
    this.sprayer.update(g.sprayer.wait);
    this.mist.update(g.sprayer.clouds, this.stage.camera.position);
    this.glasses.visible = level.goal.kind === 'nest';
    this.glasses.update(g.laid);
    this.blind.visible = !!level.time;
    this.blind.update(dt, 1 - g.timeLeft / (level.time ?? 1), g.timeLeft === 0);
  }

  update(dt: number, g: Game) {
    const zapHeat = g.zapPull;
    time.value += dt;
    const c = tvCut(time.value),
      f = time.value % 5.3;
    this.tv.intensity =
      (layout.lights.tv.watts / (4 * Math.PI)) *
      2.6 *
      c.level *
      Math.min(1, f * 4 + 0.15) *
      (1 + 0.06 * Math.sin(time.value * 7)) *
      this.mood.tv;
    this.violet.intensity =
      (layout.lights.zapper.watts / (4 * Math.PI)) *
      (1.6 + 5 * zapHeat) *
      (0.95 + 0.05 * Math.sin(time.value * 100)) *
      this.mood.zapper;
    (this.glow.material as unknown as { uniforms: { uHot: { value: number } } }).uniforms.uHot.value =
      zapHeat;
    (this.motes.material as unknown as { uniforms: { uPx: { value: number } } }).uniforms.uPx.value =
      this.stage.renderer.domElement.height * 0.62;
    this.gamepad.follow();
    this.stageProps(dt, g);
    this.dogTime.value = this.dog.time;
    this.dogSneeze.value = this.dog.sneeze;
    this.catBlink.value = this.cat.blink;
  }
}
