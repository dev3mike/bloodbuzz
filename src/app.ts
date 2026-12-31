import { Matrix4, Quaternion, Vector3 } from 'three';
import { reactions, recordings, talks, type Line, type Mood as LineMood } from './audio/dialogue';
import { Sound } from './audio/sound';
import { Controls, type Settings } from './input/input';
import { InsectView } from './render/insect';
import { biteUniforms as B } from './render/skin';
import { QUALITIES, Stage } from './render/stage';
import { Game } from './sim/game';
import { clamp, ease, lerp, smoothstep } from './sim/math';
import { BITE, FLIGHT, HOSTS, LEVELS } from './sim/tuning';
import type { Anchor, HostId, Input, SimEvent } from './sim/types';
import { UI, type Marker } from './ui/ui';
import { WINDOW, layout, v3 } from './world/room';
import { LivingRoom } from './world/scene';

const STEP = 1 / 60,
  UP = new Vector3(0, 1, 0),
  a = new Vector3(),
  b = new Vector3(),
  c = new Vector3(),
  m = new Matrix4(),
  /** Rising notes for a growing chain, in semitones. */
  SCALE = [0, 2, 4, 7, 9, 12, 14, 16, 19],
  q = new Quaternion();
const ENDS = { swat: 'Flattened', zap: 'Crisp', cat: 'Caught by the cat' };
type Mode = 'loading' | 'start' | 'play' | 'pause' | 'end';

/** Game loop: steps the simulation, then updates graphics, sound and UI. */
export class App {
  readonly settings: Settings = {
    sensitivity: 1,
    volume: 0.8,
    invert: false,
    calm: false,
    quality: 'auto',
    ...JSON.parse(localStorage.getItem('bloodbuzz.settings') ?? '{}'),
  };
  readonly stage = new Stage(document.querySelector<HTMLCanvasElement>('#view')!);
  readonly room = new LivingRoom(this.stage);
  readonly insect = new InsectView();
  readonly sound = new Sound();
  readonly controls = new Controls(this.stage.canvas, this.settings);
  readonly ui: UI;
  game!: Game;
  mode: Mode = 'loading';
  /** Replaces player input in automated runs. */
  pilot: ((g: Game) => Input) | null = null;
  manual = false;
  private clock = 0;
  private last = 0;
  private spare = 0;
  private readonly from = new Vector3();
  private fromYaw = 0;
  private fromPitch = 0;
  private lastInput: Input | null = null;
  private stand = 0;
  private glass = 0;
  private vein = 0;
  private pulse = 1;
  private dashFx = 0;
  private hurt = 0;
  private fade = 0;
  private shake = 0;
  private roll = 0;
  private freeYaw = 0;
  private freePitch = 0;
  private fov = 78;
  private endWait = 0;
  private lastCause: keyof typeof ENDS = 'swat';
  private fall = 0;
  private flow = 0;
  private readonly standQ = new Quaternion();
  private readonly eye = new Vector3();
  private readonly lead = new Vector3();
  private ground: { anchor: Anchor; feet: Vector3[]; X: Vector3; Y: Vector3; host: HostId } | null = null;
  private leaving = 0;
  private readonly world: Vector3[] = [new Vector3(), new Vector3(), new Vector3()];
  private readonly welts: Anchor[] = [];
  /** Rest of the current conversation. */
  private talk: Line[] = [];
  private talksLeft: Line[][] = [];
  private chatWait = 0;
  private quiet = 0;
  private taughtBeat = false;
  private seenFirst = false;
  private frames: number[] = [];
  private settleFrames = 0;

  constructor() {
    this.ui = new UI(
      this.settings,
      {
        play: () => this.play(),
        resume: () => this.resume(),
        restart: () => this.play(),
        quit: () => this.toStart(),
        pause: () => this.pause(),
        settings: () => this.apply(),
      },
      this.controls.device,
    );
    this.controls.toWorld = (x, y) => {
      const k = this.stage.camera;
      return new Vector3((x / innerWidth) * 2 - 1, 1 - (y / innerHeight) * 2, 0.5)
        .unproject(k)
        .sub(k.position)
        .normalize();
    };
    this.controls.onPause = () => this.pause();
    this.controls.onDevice = d => {
      this.ui.device = d;
      document.body.dataset.device = d;
    };
    document.body.dataset.device = this.controls.device;
    addEventListener('resize', () => this.stage.resize());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this.pause();
        this.sound.suspend();
      }
    });
    this.stage.canvas.addEventListener('webglcontextlost', e => {
      e.preventDefault();
      this.mode = 'loading';
      this.ui.show('loading');
      this.ui.fail('The graphics card was reset. Reload the page to fly again.');
    });
  }

  async start() {
    await this.room.load(this.controls.device === 'touch', p => this.ui.progress(p));
    this.insect.environment = this.room.environment;
    this.newGame();
    const want =
      this.settings.quality === 'auto'
        ? this.controls.device === 'touch'
          ? QUALITIES[1]
          : QUALITIES[2]
        : QUALITIES.find(x => x.name === this.settings.quality)!;
    this.stage.setQuality(want);
    this.room.setPile(want.pile);
    // Render every material once up front, so no shader compiles during play.
    B.uVein.value = 0.05;
    B.uGlass.value = 1;
    await Promise.all([
      this.stage.compile(this.stage.scene, this.stage.camera),
      this.stage.compile(this.insect.scene, this.insect.camera),
    ]);
    this.toStart();
    for (let i = 0; i < 4; i++) {
      this.stage.look.dash = i % 2;
      this.titleCamera(i * 4);
      this.draw(STEP, i % 2 === 0);
    }
    B.uVein.value = B.uGlass.value = 0;
    this.stage.look.dash = 0;
    // Voices load behind the title screen. Captions carry the lines if they fail.
    this.sound.loadVoices(recordings).catch(e => console.warn('Voices could not be loaded', e));
    this.last = performance.now();
    requestAnimationFrame(t => this.frame(t));
  }

  // Modes
  private newGame() {
    this.game = new Game(this.room.world, (Date.now() & 0xffff) + 1);
    this.game.minds.forEach(x => (x.pose.strike = null));
    this.from.copy(this.game.flight.pos);
    this.fromYaw = this.game.flight.yaw;
    this.fromPitch = 0;
    this.welts.length = 0;
    B.uWelts.value.forEach(w => w.set(0, -99, 0));
    this.ground = null;
    this.stand =
      this.glass =
      this.vein =
      this.hurt =
      this.dashFx =
      this.shake =
      this.fall =
      this.endWait =
      this.leaving =
        0;
    this.spare = 0;
    this.seenFirst = false;
    this.sound.hush();
    this.talk = [];
    this.talksLeft = [...talks].sort(() => Math.random() - 0.5);
    this.chatWait = 1.5;
    this.quiet = 0;
  }
  private toStart() {
    this.mode = 'start';
    this.controls.active = false;
    document.exitPointerLock?.();
    this.newGame();
    this.ui.clear();
    this.ui.show('start');
    this.fade = 0;
  }
  play() {
    this.sound.start();
    this.sound.setVolume(this.settings.volume);
    this.sound.places(this.room.world.zapper, WINDOW, v3(layout.tv.pos));
    this.newGame();
    this.ui.clear();
    this.ui.show('play');
    this.mode = 'play';
    this.controls.release();
    this.controls.active = true;
    this.controls.capture();
    this.fade = 0;
    this.ui.hint('In through the tear');
  }
  pause() {
    if (this.mode !== 'play' || this.pilot) return;
    this.mode = 'pause';
    this.controls.active = false;
    this.controls.release();
    document.exitPointerLock?.();
    this.ui.show('pause');
    this.sound.suspend();
  }
  resume() {
    this.sound.start();
    this.mode = 'play';
    this.controls.active = true;
    this.controls.capture();
    this.ui.show('play');
  }
  private apply() {
    localStorage.setItem('bloodbuzz.settings', JSON.stringify(this.settings));
    this.sound.setVolume(this.settings.volume);
    if (this.settings.quality !== 'auto') {
      const x = QUALITIES.find(o => o.name === this.settings.quality)!;
      if (x !== this.stage.quality) this.useQuality(x);
    }
  }
  private useQuality(x: (typeof QUALITIES)[number]) {
    this.stage.setQuality(x);
    this.room.setPile(x.pile);
    this.frames.length = 0;
    this.settleFrames = 40;
  }

  /** Lowers quality when the frame rate drops. Never raises it mid-game, to avoid flicker. */
  private watchSpeed(ms: number) {
    if (this.settings.quality !== 'auto' || document.hidden || ms > 250) return;
    if (this.settleFrames > 0) {
      this.settleFrames--;
      return;
    }
    this.frames.push(ms);
    if (this.frames.length < 150) return;
    const mid = this.frames.sort((x, y) => x - y)[75];
    this.frames = [];
    const i = QUALITIES.indexOf(this.stage.quality);
    if (mid > 21.5 && i > 0) this.useQuality(QUALITIES[i - 1]);
  }

  private frame(now: number) {
    requestAnimationFrame(t => this.frame(t));
    const ms = now - this.last;
    this.last = now;
    if (this.mode === 'loading' || this.manual) return;
    this.watchSpeed(ms);
    this.advance(clamp(ms / 1000, 0, 0.1));
  }
  /** Advances one frame. Independent of the browser clock, so tests can drive it. */
  advance(dt: number, draw = true) {
    this.clock += dt;
    if (this.mode === 'pause') {
      if (draw) this.draw(0, true);
      return;
    }
    if (this.mode === 'start') {
      for (const h of this.game.minds) {
        h.pose.attention.set(0.9, 0.9, 2.6);
        h.body.update(dt, h.pose);
      }
      this.fade = lerp(this.fade, 1, ease(dt, 0.7));
      this.titleCamera(this.clock);
      this.stage.look.fade = this.fade;
      this.effects(dt);
      if (draw) this.draw(dt, false);
      return;
    }
    const g = this.game,
      input = this.pilot ? this.pilot(g) : this.controls.read(dt);
    this.lastInput = input;
    this.spare += dt * g.timeScale;
    let first = true;
    while (this.spare >= STEP) {
      this.spare -= STEP;
      const f = g.flight;
      this.from.copy(f.pos);
      this.fromYaw = f.yaw;
      this.fromPitch = f.pitch;
      if (this.mode === 'play') g.step(STEP, first ? input : { ...input, lookX: 0, lookY: 0, tap: null });
      else for (const h of g.minds) h.body.update(STEP, h.pose);
      first = false;
      for (const e of g.events) this.on(e);
      g.events.length = 0;
    }
    // On fast displays a frame may run no simulation step. Keep its look input for the next one.
    if (first && !this.pilot) this.controls.keep(input);
    this.playCamera(dt);
    this.effects(dt);
    this.words(dt);
    this.updateUI(dt);
    if (draw) this.draw(dt, true);
    if (g.over && this.mode === 'play') {
      this.endWait += dt;
      if (this.endWait > (g.phase === 'won' ? 2.4 : 2.2)) {
        this.mode = 'end';
        this.controls.active = false;
        document.exitPointerLock?.();
        this.ui.clear();
        this.ui.results(g, ENDS[this.lastCause]);
      }
    }
  }

  // Camera
  private titleCamera(t: number) {
    const k = this.stage.camera,
      s = t * 0.055;
    k.position.set(
      -0.35 + 1.75 * Math.sin(s),
      1.22 + 0.16 * Math.sin(s * 1.7),
      1.85 + 0.35 * Math.cos(s * 1.3),
    );
    k.lookAt(-0.75 + 0.35 * Math.sin(s + 1), 0.82, -0.5);
    k.fov = 52;
    k.near = 0.02;
    k.updateProjectionMatrix();
    k.updateMatrixWorld(true);
  }
  private playCamera(dt: number) {
    const g = this.game,
      f = g.flight,
      k = this.stage.camera,
      t = this.clock,
      alpha = clamp(this.spare / STEP, 0, 1),
      calm = this.settings.calm ? 0.25 : 1,
      landed = g.phase === 'feeding' || g.phase === 'landing';
    this.eye.lerpVectors(this.from, f.pos, alpha);
    if (this.from.distanceTo(f.pos) > 0.3) this.eye.copy(f.pos);
    const yaw = lerp(this.fromYaw, f.yaw, alpha),
      pitch = lerp(this.fromPitch, f.pitch, alpha),
      speed = f.vel.length(),
      air = 1 - this.stand;
    if (g.phase === 'won') {
      this.lead.set(0.15, 0.12, 1).multiplyScalar(1.5 * (1 - Math.exp(-g.phaseTime * 0.9)));
      this.eye.add(this.lead);
    } else this.lead.set(0, 0, 0);
    if (g.phase === 'down' || g.phase === 'lost') {
      this.fall = Math.min(1.2, this.fall + dt * (0.4 + this.fall * 5));
      this.eye.y = Math.max(0.05, this.eye.y - this.fall ** 2 * 0.7);
    } else this.fall = 0;
    // Banking, wing tremor and idle drift.
    this.roll = lerp(
      this.roll,
      clamp(f.yawRate * 0.11, -0.45, 0.45) + (this.lastInput ? -this.lastInput.moveX * 0.12 : 0),
      ease(dt, 0.14),
    );
    const wob = air * calm;
    this.eye.x += wob * 0.0035 * Math.sin(t * 2.3) * (0.4 + speed * 0.3);
    this.eye.y += wob * (0.005 * Math.sin(t * 3.1) + 0.0011 * Math.sin(t * 47));
    this.eye.z += wob * 0.0035 * Math.cos(t * 1.9);
    q.setFromAxisAngle(UP, yaw + wob * 0.006 * Math.sin(t * 1.7));
    k.quaternion
      .copy(q)
      .multiply(q.setFromAxisAngle(a.set(1, 0, 0), pitch + wob * 0.006 * Math.sin(t * 2.6)))
      .multiply(q.setFromAxisAngle(a.set(0, 0, 1), this.roll * calm + this.fall * 1.6));
    // While landed, "down" points into the skin.
    this.stand = lerp(
      this.stand,
      landed ? (g.phase === 'feeding' ? 1 : smoothstep(0, 1, g.phaseTime / BITE.landTime)) : 0,
      ease(dt, landed ? 0.05 : 0.16),
    );
    if (landed && g.bite) {
      const n = g.bite.hit.normal;
      f.forward(a);
      b.copy(a).negate();
      c.crossVectors(n, b);
      if (c.lengthSq() < 1e-5) c.set(1, 0, 0);
      c.normalize();
      this.standQ.setFromRotationMatrix(m.makeBasis(c, new Vector3().crossVectors(b, c), b));
    }
    if (this.stand > 0.001) {
      if (g.phase === 'feeding' && this.lastInput) {
        this.freeYaw = clamp(this.freeYaw - this.lastInput.lookX, -0.75, 0.75);
        this.freePitch = clamp(this.freePitch - this.lastInput.lookY, -0.3, 0.95);
      }
      const back = ease(dt, landed ? 2.6 : 0.2);
      this.freeYaw *= 1 - back;
      this.freePitch *= 1 - back;
      const s = this.standQ
        .clone()
        .multiply(q.setFromAxisAngle(UP, this.freeYaw))
        .multiply(q.setFromAxisAngle(a.set(1, 0, 0), this.freePitch));
      k.quaternion.slerp(s, this.stand);
    }
    if (this.shake > 0.001) {
      const s = this.shake * calm;
      this.eye.addScaledVector(
        a.set(Math.sin(t * 83), Math.sin(t * 97 + 1), Math.sin(t * 71 + 2)),
        s * (landed ? 0.0012 : 0.01),
      );
      k.quaternion.multiply(q.setFromAxisAngle(a.set(0, 0, 1), s * 0.05 * Math.sin(t * 61)));
    }
    k.position.copy(this.eye);
    this.fov = lerp(
      this.fov,
      78 +
        (7 * f.rush * air + 9 * smoothstep(2.6, 4.6, speed)) * calm -
        8 * this.stand -
        (g.slow > 0 ? 8 : 0),
      ease(dt, 0.12),
    );
    k.fov = this.fov;
    k.near = clamp(Math.min(f.clearance * 0.25, 0.02), 0.0016, 0.02);
    k.updateProjectionMatrix();
    k.updateMatrixWorld(true);
  }

  // Picture
  /** Finds where the feet and needle touch the skin. */
  private touchDown() {
    const g = this.game,
      bite = g.bite;
    if (!bite) return;
    const h = bite.hit,
      host = bite.mind.body,
      f = g.flight,
      n = h.normal.clone();
    f.forward(a);
    const fwd = a.clone().addScaledVector(n, -a.dot(n)).normalize(),
      side = new Vector3().crossVectors(fwd, n).normalize(),
      eye = f.pos.clone();
    const spot = (x: number, z: number) => {
      const p = h.point.clone().addScaledVector(side, x).addScaledVector(fwd, z),
        s = host.aim(eye, p.clone().sub(eye).normalize(), 0.05);
      return (s && s.point.distanceTo(p) < 0.012 ? s.point : p).clone().sub(h.point);
    };
    this.ground = {
      anchor: h.anchor,
      host: bite.mind.id,
      X: side,
      Y: fwd,
      feet: [spot(-0.0072, 0.0108), spot(0.0072, 0.0108), spot(0, 0.0098)],
    };
    B.uAx.value.copy(side);
    B.uAy.value.copy(fwd);
    B.uAn.value.copy(n);
    this.leaving = 0;
  }

  private effects(dt: number) {
    const g = this.game,
      look = this.stage.look,
      feeding = g.phase === 'feeding' && !!g.bite,
      bite = g.bite,
      drinking = feeding && bite!.pierced ? 1 : 0;
    this.pulse = feeding && bite!.pierced ? g.beatPhase : Math.min(1, this.pulse + dt);
    this.flow += dt * (0.25 + 1.6 * drinking);
    this.vein =
      feeding && bite!.pierced
        ? lerp(this.vein, 0.17, ease(dt, this.vein < 0.03 ? 1.6 : 3.2))
        : Math.max(0, this.vein - dt * 0.35);
    this.glass = lerp(
      this.glass,
      feeding && bite!.pierced && bite!.time > 1.0 ? 1 : 0,
      ease(dt, feeding ? 0.75 : 0.14),
    );
    if (this.ground) {
      const body = this.game.mind(this.ground.host).body;
      body.resolve(this.ground.anchor, a, b);
      this.ground.feet.forEach((p, i) => {
        this.world[i].copy(a).add(p);
        B.uFeet.value[i].copy(this.world[i]);
      });
      B.uAt.value.copy(this.world[2]);
      B.uAn.value.copy(b);
      if (!feeding) {
        this.leaving += dt;
        if (this.leaving > 0.9) {
          this.ground = null;
        }
        B.uFeet.value.forEach(x => x.set(0, -99, 0));
      }
    }
    B.uVein.value = this.vein < 0.0005 ? 0 : this.vein;
    B.uGlass.value = this.glass;
    B.uPulse.value = this.pulse;
    B.uFlow.value = this.flow;
    B.uFill.value = g.load;
    this.welts.forEach((w, i) => this.game.mind(w.host).body.resolve(w, B.uWelts.value[i], b));
    for (const [id, h] of this.room.people) {
      const zone = feeding && bite!.mind.id === id ? bite!.hit.zone : null;
      h.bitten = zone === 'eyelid' || zone === 'face' || zone === 'nose' || zone === 'ear' || zone === 'neck';
      h.speech = this.sound.voiceAt(id, h.head(a));
    }
    this.dashFx = Math.max(0, this.dashFx - dt * 3.2);
    this.hurt = Math.max(0, this.hurt - dt * 0.9);
    this.shake = Math.max(0, this.shake - dt * 2.6);
    const s = g.strike,
      near = s ? smoothstep(0, s.pose.warn, s.pose.time) : 0;
    const danger = this.mode === 'play' && s && !s.landed ? near : 0;
    look.danger = lerp(look.danger, danger, ease(dt, 0.06));
    // The blur is costly, so slower devices only get it during a dash.
    const wind = this.stage.quality === QUALITIES[2] && !this.settings.calm ? 0.22 * g.flight.rush : 0;
    look.dash = Math.max(this.dashFx, wind * (1 - this.stand));
    look.hurt = this.hurt;
    look.blood = this.glass;
    look.zap = g.zapPull;
    if (this.mode !== 'start') {
      const gone =
        g.phase === 'down'
          ? smoothstep(0.35, 1.2, g.phaseTime)
          : g.phase === 'lost'
            ? 0.75 * smoothstep(0.4, 1.8, this.endWait)
            : g.phase === 'won'
              ? 0.45 * smoothstep(1.2, 2.4, this.endWait)
              : 0;
      this.fade = lerp(this.fade, 1 - gone, ease(dt, g.phase === 'entering' ? 0.6 : 0.1));
      look.fade = this.fade;
    }
    this.room.update(dt, g.zapPull);
    const speed = g.flight.vel.length();
    if (this.mode === 'play')
      this.sound.update(this.stage.camera, {
        flying: g.phase === 'down' || g.over ? 0 : 1 - this.stand,
        speed,
        load: g.load,
        turn: g.flight.yawRate,
        inside: this.glass,
        danger,
        zap: g.zapPull,
        slow: g.slow > 0,
      });
    this.insect.update(dt, this.stage.camera, this.room.lampAt, this.ground && feeding ? this.world : null, {
      planted: feeding ? 1 : 0,
      pierced: feeding && bite!.pierced ? 1 : 0,
      drinking,
      speed: clamp(speed / FLIGHT.speed, 0, 1.6),
      fill: g.load,
    });
  }
  private draw(dt: number, self: boolean) {
    this.stage.busy = this.game.strike !== null;
    this.stage.render(
      dt,
      self && this.game.phase !== 'down' && this.game.phase !== 'lost' ? this.insect : null,
    );
  }

  // Events
  private react(id: HostId, mood: LineMood, always = false) {
    if (!always && this.quiet > 0) return;
    const list = reactions(mood, id);
    if (!list.length) return;
    this.talk.length = 0;
    this.sound.hush();
    this.quiet = this.speak(list[Math.floor(Math.random() * list.length)]) + 2.5;
  }
  /** Says a line and shows its caption. Returns how long it takes. */
  private speak({ id, host, text }: Line) {
    const time = this.sound.say(id, host, this.game.mind(host).body.head(a)) || 1 + text.length * 0.05;
    this.ui.say(HOSTS[host].name, text, time + 0.6);
    return time;
  }
  /** Family small talk, until somebody notices the insect. */
  private converse(dt: number) {
    const g = this.game,
      calm = !g.strike && g.minds.every(x => x.id === 'cat' || x.mood === 'relaxed');
    if (!calm || g.phase === 'entering' || g.phase === 'down' || g.over) {
      this.talk.length = 0;
      return;
    }
    if (this.quiet > 0) return;
    if (this.talk.length) {
      this.quiet = this.speak(this.talk.shift()!) + 0.25;
      if (!this.talk.length) this.chatWait = 9 + Math.random() * 8;
      return;
    }
    this.chatWait -= dt;
    if (this.chatWait > 0) return;
    // Grandpa sleeps until he is bitten.
    const awake = this.talksLeft.findIndex(
      t => g.mind('grandpa').bites > 0 || t.every(l => l.host !== 'grandpa'),
    );
    if (awake >= 0) this.talk = [...this.talksLeft.splice(awake, 1)[0]];
    else this.chatWait = 5;
  }
  private on(e: SimEvent) {
    const g = this.game,
      ui = this.ui,
      s = this.sound;
    switch (e.type) {
      case 'entered':
        break;
      case 'landed':
        this.touchDown();
        s.land();
        this.controls.rumble(0.25, 60);
        this.freeYaw = this.freePitch = 0;
        ui.hint('');
        break;
      case 'pierced':
        s.pierce();
        this.controls.rumble(0.4, 90);
        break;
      case 'pulse':
        s.heartbeat(0.9);
        this.controls.rumble(0.22, 80);
        if (g.bites === 0 && g.bite && g.bite.time > 2.6 && !this.taughtBeat) {
          this.taughtBeat = true;
          ui.hint(`${this.touch ? 'Tap' : ui.key('drink')} on the heartbeat for more`);
        }
        break;
      case 'rhythm':
        s.tick(true);
        break;
      case 'thrill':
        this.cheer(e);
        break;
      case 'offbeat':
        s.tick(false);
        break;
      case 'takeoff':
        ui.float(`+${e.gained.toFixed(1)} mg`);
        ui.hint('');
        if (this.ground) {
          this.welts.push(this.ground.anchor);
          if (this.welts.length > 8) this.welts.shift();
        }
        if (e.first) {
          ui.big('First blood', LEVELS[g.level].name);
          s.chime([0, 7, 12]);
        }
        if (e.host !== 'dog' && !g.strike)
          this.react(e.host, e.first && e.host === 'grandpa' ? 'wake' : 'bitten', true);
        if (!g.canLeave && !this.seenFirst) {
          this.seenFirst = true;
          ui.hint(`${BITE.need} mg is enough to go home on`);
        }
        break;
      case 'shrugged':
        ui.say('', e.host === 'dog' ? 'A sneeze like a storm.' : 'Shaken off.', 2);
        this.shake = 1;
        break;
      case 'warning':
        this.shake = Math.max(this.shake, 0.25);
        s.whoosh(this.game.mind(e.striker).body.striker(a).clone(), e.warn);
        if (e.striker === 'cat') s.hiss(a);
        ui.hint(
          `${e.striker === 'cat' ? 'Paw' : 'Hand'} coming! ${this.touch ? 'Tap' : ui.key('dash')} to dodge`,
        );
        break;
      case 'white':
        this.controls.rumble(0.8, 120);
        break;
      case 'slap':
        s.slap(e.point, e.hit);
        this.shake = 1.2;
        this.controls.rumble(1, 160);
        ui.hint(g.canLeave ? 'Fly home, or risk another bite' : '');
        if (!e.hit && e.striker !== 'cat') this.react(e.striker, 'miss', true);
        break;
      case 'wing':
        ui.big('By a wing', `+${e.bonus.toFixed(1)} mg`);
        s.chime([12, 16, 19, 24], 0.07, 0.05);
        break;
      case 'mood':
        if (e.mood === 'suspicious') this.react(e.host, 'hear');
        else if (e.mood === 'searching') this.react(e.host, 'search');
        else if (e.mood === 'relaxed') this.react(e.host, 'calm');
        break;
      case 'dash':
        this.dashFx = 1;
        s.dash();
        this.controls.rumble(0.4, 90);
        break;
      case 'bump':
        s.bump(e.speed);
        break;
      case 'level':
        if (g.bites > 0) {
          ui.big(LEVELS[e.level].name);
          s.chime([4 + e.level * 2, 9 + e.level * 2], 0.06);
        }
        break;
      case 'enough':
        ui.hint('Enough to fly home. Or stay greedy');
        s.chime([7, 12, 16], 0.06);
        break;
      case 'notyet':
        ui.hint(`Not yet. ${e.need.toFixed(1)} mg more`);
        break;
      case 'sneeze':
        s.sneeze(this.room.dog.head(a));
        this.room.dog.sneeze = 1;
        break;
      case 'died':
        this.lastCause = e.cause;
        this.hurt = 1;
        this.shake = 2;
        this.controls.rumble(1, 400);
        if (e.cause === 'zap') s.zapped();
        ui.hint('');
        ui.big(ENDS[e.cause], e.lives ? `${e.lives} ${e.lives === 1 ? 'life' : 'lives'} left` : '');
        break;
      case 'respawn':
        this.ground = null;
        this.from.copy(g.flight.pos);
        this.fromYaw = g.flight.yaw;
        this.fromPitch = g.flight.pitch;
        ui.hint(g.canLeave ? 'Fly home, or risk another bite' : '');
        break;
      case 'won':
        ui.hint('');
        ui.big('Away');
        s.chime([0, 4, 7, 12, 16], 0.08);
        break;
    }
  }
  private get touch() {
    return this.controls.device === 'touch';
  }
  private lesson() {
    const g = this.game;
    if (g.course?.hit) return '';
    if (g.target) return this.touch ? 'Tap the skin to bite' : `${this.ui.key('drink')} to bite`;
    return this.touch ? 'Tap where you want to fly' : `Hold ${this.ui.key('drink')} to fly where you look`;
  }
  private cheer(e: Extract<SimEvent, { type: 'thrill' }>) {
    const words = {
      skim: 'Close shave',
      ear: 'Past the ear',
      sip: 'On the beat',
      bite: 'Fresh blood',
      wing: 'By a wing',
    };
    this.ui.float(`${words[e.kind]}  +${e.points}`, 'small');
    this.ui.cheer();
    this.sound.chime([SCALE[e.chain - 1]], 0.05);
    this.controls.rumble(0.3, 40);
  }
  private words(dt: number) {
    this.quiet = Math.max(0, this.quiet - dt);
    this.converse(dt);
    if (this.game.phase === 'flying' && this.game.bites === 0 && !this.game.strike)
      this.ui.hint(this.lesson());
    if (this.game.zapPull > 0.12 && this.game.phase === 'flying') this.ui.hint('Do not look at the light');
  }

  // Interface
  private updateUI(dt: number) {
    const g = this.game,
      k = this.stage.camera,
      w = innerWidth,
      h = innerHeight;
    let marker: Marker | null = null,
      aim: Marker | null = null;
    const pin = (p: Vector3, label: string): Marker => {
      a.copy(p).applyMatrix4(k.matrixWorldInverse);
      const front = a.z < 0;
      a.copy(p).project(k);
      let x = a.x,
        y = a.y;
      if (!front) {
        x = -x;
        y = -y;
      }
      const over = Math.max(Math.abs(x) / 0.88, Math.abs(y) / 0.8),
        seen = front && over <= 1;
      if (!seen) {
        const s = 1 / Math.max(over, 0.001);
        x *= front ? Math.min(1, s) : s;
        y *= front ? Math.min(1, s) : s;
      }
      return {
        x: (x * 0.5 + 0.5) * w,
        y: (0.5 - y * 0.5) * h,
        seen,
        label,
        far: `${p.distanceTo(k.position).toFixed(1)} m`,
      };
    };
    if (g.phase === 'flying' && !g.strike) {
      if (g.canLeave) marker = pin(WINDOW, 'Way out');
      else if (g.bites === 0 && !g.target) {
        const p = this.room.people.get('grandpa')!;
        marker = pin(p.bones.lowerarm_l.getWorldPosition(b), 'Warm skin');
      }
    }
    if (g.phase === 'flying' && g.target) aim = pin(g.target.point, '');
    const feeding = g.phase === 'feeding' || g.phase === 'landing';
    this.controls.friction = g.target && !g.course ? 0.55 : 1;
    let warn = null;
    const s = g.strike;
    if (s && !s.landed) {
      s.striker.body.striker(b);
      if (b.distanceTo(k.position) < 0.12) b.copy(s.striker.body.head(b));
      a.copy(b).applyMatrix4(k.matrixWorldInverse);
      warn = { angle: Math.atan2(-a.y, a.x), time: s.pose.time, warn: s.pose.warn, white: s.pose.white };
    }
    this.controls.label(feeding ? 'Sip' : g.target ? 'Bite' : 'Fly', warn ? 'Dodge' : 'Dash');
    this.ui.update(dt, g, warn, marker, aim);
  }
}
