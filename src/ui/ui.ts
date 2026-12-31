import { BITE, HOSTS, LEVELS, LOCK, THRILL, ZONES } from '../sim/tuning';
import { clamp } from '../sim/math';
import type { Game } from '../sim/game';
import type { Device, Settings } from '../input/input';

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', html = '') => {
  const e = document.createElement(tag);
  e.className = cls;
  e.innerHTML = html;
  return e;
};
const KEYS: Record<Device, { drink: string; dash: string; help: [string, string][] }> = {
  mouse: {
    drink: 'Click',
    dash: 'Shift',
    help: [
      ['Mouse', 'Look'],
      ['Hold click', 'Fly where you look'],
      ['Click on skin', 'Land and drink'],
      ['Shift', 'Dash, dodge a hand'],
      ['W A S D', 'Steer, take off'],
      ['Space / C', 'Rise, sink'],
    ],
  },
  pad: {
    drink: 'Right trigger',
    dash: 'Left trigger',
    help: [
      ['Sticks', 'Fly and look'],
      ['Right trigger', 'Fly on, land and drink'],
      ['Left trigger', 'Dash, dodge a hand'],
      ['Shoulder buttons', 'Rise, sink'],
    ],
  },
  touch: {
    drink: 'Tap',
    dash: 'Dodge',
    help: [
      ['Tap a spot', 'Fly there'],
      ['Tap skin', 'Land and drink'],
      ['Drag', 'Look around'],
      ['Tap when a hand comes', 'Dodge'],
      ['Left thumb', 'Steer, take off'],
    ],
  },
};
const CREDITS = `<h2>Credits</h2>
<p><b>Dog</b><br>Based on <a href="https://sketchfab.com/3d-models/sleeping-dog-01-91e169740c91489bbd9cec755c4fdcca" target="_blank" rel="noopener">Sleeping dog 01</a> by thuberchs, <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>. Cut out, simplified and retextured.</p>
<p><b>Cat</b><br>Based on <a href="https://sketchfab.com/3d-models/3d-modelling-my-cat-fripouille-0ab14bf98e754f8d90fe1bf1c84ca66c" target="_blank" rel="noopener">3d modelling my cat: Fripouille</a> by guillaume bolis, <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>. New skeleton, pose and movement.</p>
<p><b>People</b><br>Made with MakeHuman and its community packs, CC0.</p><p><b>Surfaces</b><br>Poly Haven, CC0.</p><p><b>Voices</b><br>Generated with Qwen3-TTS.</p><p><b>Built with</b><br>three.js and three-mesh-bvh, MIT licence.</p>`;

export interface Marker {
  x: number;
  y: number;
  seen: boolean;
  label: string;
  far: string;
}
export interface Handlers {
  play(): void;
  resume(): void;
  restart(): void;
  quit(): void;
  pause(): void;
  settings(): void;
}

/** HUD and menus, in plain HTML. */
export class UI {
  readonly root = document.querySelector<HTMLElement>('#ui')!;
  private readonly hud = el('div', 'hud');
  private readonly menu = el('div', 'menu');
  private readonly caption = el('div', 'caption');
  private readonly title = el('div', 'title');
  private readonly prompt = el('div', 'prompt');
  private readonly floats = el('div', 'floats');
  private readonly arc: SVGPathElement;
  private readonly beat: SVGCircleElement;
  private readonly dashes: SVGCircleElement;
  private readonly mark = el('div', 'mark', '<i></i><span></span><em></em>');
  private readonly tag = el('div', 'tag');
  private readonly fill: HTMLElement;
  private readonly mg: HTMLElement;
  private readonly level: HTMLElement;
  private readonly lives: HTMLElement;
  private readonly ear: HTMLElement;
  private readonly chain: HTMLElement;
  private readonly ring: SVGSVGElement;
  private readonly dot: SVGCircleElement;
  /** Where the aim ring is drawn, in pixels from the centre. */
  private aimAt: { x: number; y: number } | null = null;
  private readonly loader: HTMLElement;
  private captionLeft = 0;
  private titleLeft = 0;
  private promptText = '';
  screen = 'loading';

  constructor(
    private readonly settings: Settings,
    private readonly on: Handlers,
    public device: Device,
  ) {
    this.hud.innerHTML = `<svg class="ring" viewBox="-100 -100 200 200"><circle class="aim" r="30"/><circle class="beat" r="30"/><circle class="dot" r="0.8"/><path class="arc"/></svg>
      <div class="gauge"><div class="glass"><i class="fill"></i><b class="need"></b></div><div class="read"><span class="mg">0.0</span><small>mg</small><div class="level"></div><div class="lives"></div></div></div><div class="ear"><i></i></div><div class="chain"><b></b><i></i></div><button class="pause" aria-label="Pause"></button>`;
    const q = <T extends Element>(s: string) => this.hud.querySelector<T>(s)!;
    this.arc = q('.arc');
    this.beat = q('.beat');
    this.dashes = q('.aim');
    this.fill = q('.fill');
    this.mg = q('.mg');
    this.level = q('.level');
    this.lives = q('.lives');
    this.ear = q('.ear');
    this.chain = q('.chain');
    this.ring = q('.ring');
    this.dot = q('.dot');
    q<HTMLElement>('.need').style.bottom = `${(BITE.need / BITE.capacity) * 100}%`;
    q<HTMLElement>('.pause').onclick = () => on.pause();
    this.hud.append(this.mark, this.tag);
    this.loader = el(
      'div',
      'loader',
      `<h1>Bloodbuzz</h1><div><i></i></div><p>Waking her up</p>${this.help()}`,
    );
    this.caption.setAttribute('role', 'status');
    this.root.append(this.hud, this.floats, this.prompt, this.title, this.caption, this.menu, this.loader);
    this.show('loading');
  }
  progress(v: number) {
    this.loader.querySelector('i')!.style.transform = `scaleX(${v})`;
    if (v >= 1) this.loader.querySelector('p')!.textContent = 'Warming the lamps';
  }
  fail(text: string) {
    this.loader.querySelector('p')!.textContent = text;
    this.loader.classList.add('bad');
  }

  show(screen: 'loading' | 'start' | 'play' | 'pause' | 'end') {
    this.screen = screen;
    document.body.dataset.screen = screen;
    if (screen === 'start') this.startMenu();
    else if (screen === 'pause') this.pauseMenu();
    else if (screen === 'play') this.menu.innerHTML = '';
    this.menu.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
  }
  private button(label: string, run: () => void, cls = '') {
    const b = el('button', cls, label);
    b.onclick = run;
    return b;
  }
  private page(...parts: (HTMLElement | string)[]) {
    const c = el('div', 'card');
    for (const p of parts) typeof p === 'string' ? c.insertAdjacentHTML('beforeend', p) : c.append(p);
    this.menu.replaceChildren(c);
    c.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
  }
  private help() {
    const rows = KEYS[this.device].help.map(([key, does]) => `<dt>${key}</dt><dd>${does}</dd>`);
    return `<dl class="keys">${rows.join('')}</dl>`;
  }
  private startMenu() {
    const best = +(localStorage.getItem('bloodbuzz.best') ?? 0);
    this.page(
      '<h1>Bloodbuzz</h1><p class="lead">One warm living room. One very small thief.<br>Slip in, drink, and get out alive.</p>',
      this.button('Fly in', () => this.on.play(), 'main'),
      this.help(),
      ...(best ? [`<p class="best">Best night: ${best.toLocaleString('en')}</p>`] : []),
      this.row(
        ['Settings', () => this.options(() => this.startMenu())],
        ['Credits', () => this.credits(() => this.startMenu())],
      ),
    );
  }
  private row(...items: [string, () => void][]) {
    const r = el('div', 'row');
    for (const [l, f] of items) r.append(this.button(l, f, 'plain'));
    return r;
  }
  private pauseMenu() {
    this.page(
      '<h2>Holding still</h2>',
      this.button('Keep flying', () => this.on.resume(), 'main'),
      this.help(),
      this.row(
        ['Settings', () => this.options(() => this.pauseMenu())],
        ['Start again', () => this.on.restart()],
        ['Leave', () => this.on.quit()],
      ),
    );
  }
  private credits(back: () => void) {
    const d = el('div', 'credits', CREDITS);
    this.page(d, this.button('Back', back, 'main'));
  }
  private options(back: () => void) {
    const s = this.settings,
      box = el('div', 'options', '<h2>Settings</h2>'),
      line = (label: string, input: HTMLElement) => {
        const l = el('label', '', `<span>${label}</span>`);
        l.append(input);
        box.append(l);
      };
    const slide = (get: () => number, set: (v: number) => void, lo: number, hi: number) => {
      const i = el('input');
      i.type = 'range';
      i.min = String(lo);
      i.max = String(hi);
      i.step = '0.05';
      i.value = String(get());
      i.oninput = () => {
        set(+i.value);
        this.on.settings();
      };
      return i;
    };
    const tick = (get: () => boolean, set: (v: boolean) => void) => {
      const i = el('input');
      i.type = 'checkbox';
      i.checked = get();
      i.onchange = () => {
        set(i.checked);
        this.on.settings();
      };
      return i;
    };
    line(
      'Look speed',
      slide(
        () => s.sensitivity,
        v => (s.sensitivity = v),
        0.3,
        2.5,
      ),
    );
    line(
      'Volume',
      slide(
        () => s.volume,
        v => (s.volume = v),
        0,
        1,
      ),
    );
    line(
      'Flip up and down',
      tick(
        () => s.invert,
        v => (s.invert = v),
      ),
    );
    line(
      'Calmer camera',
      tick(
        () => s.calm,
        v => (s.calm = v),
      ),
    );
    const pick = el('select');
    for (const o of ['auto', 'Low', 'Medium', 'High'])
      pick.append(new Option(o === 'auto' ? 'Automatic' : o, o, false, s.quality === o));
    pick.onchange = () => {
      s.quality = pick.value as Settings['quality'];
      this.on.settings();
    };
    line('Picture quality', pick);
    this.page(box, this.button('Back', back, 'main'));
  }
  results(g: Game, cause: string) {
    this.show('end');
    const won = g.phase === 'won',
      score = g.score(),
      best = +(localStorage.getItem('bloodbuzz.best') ?? 0),
      record = score > best;
    if (record) localStorage.setItem('bloodbuzz.best', String(score));
    const names = [...g.victims].map(v => HOSTS[v].name).join(', ') || 'Nobody',
      m = Math.floor(g.time / 60),
      s = String(Math.floor(g.time % 60)).padStart(2, '0');
    this.page(
      `<h2>${won ? 'Home, and full' : cause}</h2><p class="lead">${won ? `${LEVELS[g.level].name}, with ${g.lives} ${g.lives === 1 ? 'life' : 'lives'} to spare.` : 'The family sleeps well tonight.'}</p><div class="score"><span>${score.toLocaleString('en')}</span>${record ? '<small>New best</small>' : `<small>Best ${best.toLocaleString('en')}</small>`}</div>
      <dl class="keys"><dt>${g.best.toFixed(1)} mg</dt><dd>Most blood carried</dd><dt>${g.wings}</dt><dd>Escapes by a wing</dd><dt>${g.rhythm}</dt><dd>Sips on the heartbeat</dd><dt>x${g.bestChain}</dt><dd>Longest chain</dd><dt>${g.zonesBitten.size}</dt><dd>Kinds of skin tasted</dd><dt>${m}:${s}</dt><dd>In the room</dd></dl><p class="best">Bitten: ${names}</p>`,
      this.button('Fly again', () => this.on.restart(), 'main'),
      this.row(['Leave', () => this.on.quit()]),
    );
  }

  // During play
  say(name: string, text: string, time = 3) {
    this.caption.innerHTML = '';
    if (name) this.caption.append(el('b', '', name));
    this.caption.append(document.createTextNode(text));
    this.caption.classList.add('on');
    this.captionLeft = time;
  }
  big(text: string, small = '', time = 2.2) {
    this.title.innerHTML = `<b>${text}</b><small>${small}</small>`;
    this.title.classList.remove('on');
    void this.title.offsetWidth;
    this.title.classList.add('on');
    this.titleLeft = time;
  }
  hint(text: string) {
    if (text === this.promptText) return;
    this.promptText = text;
    this.prompt.classList.toggle('on', !!text);
    if (text) this.prompt.innerHTML = text;
  }
  key(k: 'drink' | 'dash') {
    return `<kbd>${KEYS[this.device][k]}</kbd>`;
  }
  /** Restarts the pop of the chain counter. */
  cheer() {
    this.chain.classList.remove('pop');
    void this.chain.offsetWidth;
    this.chain.classList.add('pop');
  }
  float(text: string, cls = '') {
    const f = el('div', `float ${cls}`, text);
    this.floats.append(f);
    setTimeout(() => f.remove(), 1700);
  }
  clear() {
    this.captionLeft = this.titleLeft = 0;
    this.caption.classList.remove('on');
    this.title.classList.remove('on');
    this.hint('');
    this.floats.innerHTML = '';
  }

  update(
    dt: number,
    g: Game,
    warn: { angle: number; time: number; warn: number; white: number } | null,
    marker: Marker | null,
    aim: Marker | null,
  ) {
    if (this.captionLeft > 0 && (this.captionLeft -= dt) <= 0) this.caption.classList.remove('on');
    if (this.titleLeft > 0 && (this.titleLeft -= dt) <= 0) this.title.classList.remove('on');
    this.fill.style.transform = `scaleY(${g.load.toFixed(4)})`;
    this.mg.textContent = g.blood.toFixed(1);
    this.level.textContent = LEVELS[g.level].name;
    this.hud.classList.toggle('enough', g.canLeave);
    const n = g.lives;
    if (this.lives.childElementCount !== n) this.lives.innerHTML = '<i></i>'.repeat(n);
    const worst = g.minds.reduce((m, x) => (x.id === 'dog' ? m : Math.max(m, x.busy ? 1 : x.suspicion)), 0);
    this.ear.style.opacity = String(clamp((worst - 0.12) * 2.2, 0, 1));
    (this.ear.firstElementChild as HTMLElement).style.transform = `scaleX(${worst.toFixed(3)})`;
    this.ear.classList.toggle('hot', worst > 0.7);
    const t = g.phase === 'flying' ? g.target : null,
      feeding = g.phase === 'feeding';
    this.dot.style.opacity = g.phase === 'flying' && !g.course ? '0.8' : '0';
    this.chain.classList.toggle('on', g.chain > 1);
    if (g.chain > 1) {
      this.chain.children[0].textContent = `x${g.chain}`;
      (this.chain.children[1] as HTMLElement).style.transform = `scaleX(${g.chainLeft / THRILL.keep})`;
    }
    if (t && aim) {
      const k = clamp(t.distance / LOCK.range, 0, 1),
        x = aim.x - innerWidth / 2,
        y = aim.y - innerHeight / 2,
        ease = 1 - Math.exp(-dt / 0.05),
        at = (this.aimAt ??= { x, y }),
        unit = 200 / this.ring.clientWidth;
      at.x += (x - at.x) * ease;
      at.y += (y - at.y) * ease;
      this.dashes.setAttribute('r', String(20 - 11 * k));
      this.dashes.setAttribute('cx', String(at.x * unit));
      this.dashes.setAttribute('cy', String(at.y * unit));
      this.dashes.style.opacity = '0.95';
      this.dashes.classList.toggle('going', !!g.course);
      this.tag.style.transform = `translate(calc(${at.x}px - 50%), calc(${at.y}px + ${(20 - 11 * k) / unit + 10}px))`;
      this.tag.textContent = `${HOSTS[t.anchor.host].name}  ·  ${ZONES[t.zone].label}`;
    } else {
      this.dashes.style.opacity = '0';
      this.aimAt = null;
    }
    this.tag.style.opacity = t ? '1' : '0';
    if (feeding && g.bite?.pierced) {
      const p = g.beatPhase,
        near = Math.min(p, 1 - p) * BITE.beat;
      this.beat.setAttribute('r', String(24 + 34 * (1 - p)));
      this.beat.style.opacity = String(0.15 + 0.6 * p);
      this.beat.classList.toggle('now', near < BITE.beatWindow);
    } else this.beat.style.opacity = '0';
    if (warn) {
      const k = clamp(warn.time / warn.warn, 0, 1),
        half = 0.16 + 0.62 * k,
        r = 74,
        a0 = warn.angle - half,
        a1 = warn.angle + half;
      this.arc.setAttribute(
        'd',
        `M ${Math.cos(a0) * r} ${Math.sin(a0) * r} A ${r} ${r} 0 0 1 ${Math.cos(a1) * r} ${Math.sin(a1) * r}`,
      );
      this.arc.style.opacity = warn.time > warn.warn + 0.05 ? '0' : '1';
      this.arc.classList.toggle('white', warn.time >= warn.warn - warn.white);
      this.arc.style.strokeWidth = String(3 + 5 * k);
    } else this.arc.style.opacity = '0';
    this.mark.style.opacity = marker ? '1' : '0';
    if (marker) {
      this.mark.style.transform = `translate(${marker.x}px,${marker.y}px)`;
      this.mark.classList.toggle('edge', !marker.seen);
      this.mark.classList.toggle('left', marker.x > innerWidth - 130);
      this.mark.children[1].textContent = marker.label;
      this.mark.children[2].textContent = marker.far;
    }
  }
}
