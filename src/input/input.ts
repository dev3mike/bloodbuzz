import { clamp } from '../sim/math';
import { idleInput, type Input } from '../sim/types';

export interface Settings {
  sensitivity: number;
  volume: number;
  invert: boolean;
  calm: boolean;
  quality: 'auto' | 'Low' | 'Medium' | 'High';
}
export type Device = 'mouse' | 'pad' | 'touch';

/** Combines mouse, keyboard, gamepad and touch into one input state. */
export class Controls {
  device: Device = matchMedia('(pointer: coarse)').matches ? 'touch' : 'mouse';
  onPause: () => void = () => {};
  onDevice: (d: Device) => void = () => {};
  active = false;
  /** Pointer lock was refused. Look follows normal mouse movement until a click acquires it. */
  private unlocked = false;
  private readonly keys = new Set<string>();
  private lookX = 0;
  private lookY = 0;
  private mouseDrink = false;
  private dashTap = 0;
  private stick = { id: -1, x0: 0, y0: 0, x: 0, y: 0 };
  private view = { id: -1, x: 0, y: 0 };
  private touchDrink = false;
  private touchLift = 0;
  private padPause = false;

  constructor(
    private readonly canvas: HTMLElement,
    private readonly settings: Settings,
  ) {
    addEventListener('keydown', e => {
      if (e.code === 'Escape' || e.code === 'KeyP') {
        if (this.active) this.onPause();
        return;
      }
      this.keys.add(e.code);
      if (!e.repeat && e.code.startsWith('Shift')) this.dashTap = 2;
      if (this.active && ['Space', 'ArrowUp', 'ArrowDown', 'Tab'].includes(e.code)) e.preventDefault();
      if (this.active) this.use('mouse');
    });
    addEventListener('keyup', e => this.keys.delete(e.code));
    addEventListener('blur', () => this.release());
    canvas.addEventListener('mousedown', e => {
      if (!this.active || this.device === 'touch') return;
      if (!document.pointerLockElement) this.capture();
      if (e.button === 0) this.mouseDrink = true;
      if (e.button === 2) this.dashTap = 2;
    });
    addEventListener('mouseup', e => {
      if (e.button === 0) this.mouseDrink = false;
    });
    canvas.addEventListener('contextmenu', e => e.preventDefault());
    addEventListener('mousemove', e => {
      if (!this.active || (document.pointerLockElement !== canvas && !this.unlocked)) return;
      this.use('mouse');
      this.turn(clamp(e.movementX, -250, 250) * 0.0021, clamp(e.movementY, -250, 250) * 0.0021);
    });
    document.addEventListener('pointerlockchange', () => {
      if (document.pointerLockElement) this.unlocked = false;
      if (!document.pointerLockElement && this.active && this.device === 'mouse') this.onPause();
    });
    this.touches();
  }
  /** Requests pointer lock. Browsers may refuse right after Escape, so the next click retries. */
  capture() {
    if (this.device !== 'mouse') return;
    try {
      void Promise.resolve(this.canvas.requestPointerLock()).catch(() => {
        this.unlocked = true;
      });
    } catch {
      this.unlocked = true;
    }
  }
  release() {
    this.keys.clear();
    this.mouseDrink = this.touchDrink = false;
    this.touchLift = 0;
    this.stick.id = this.view.id = -1;
    this.stick.x = this.stick.y = 0;
    this.lookX = this.lookY = 0;
  }
  private use(d: Device) {
    if (d !== this.device) {
      this.device = d;
      this.onDevice(d);
    }
  }
  private turn(x: number, y: number) {
    const s = this.settings.sensitivity;
    this.lookX += x * s;
    this.lookY += y * s * (this.settings.invert ? -1 : 1);
  }

  private touches() {
    const pad = document.createElement('div');
    pad.id = 'touch';
    pad.innerHTML =
      '<div class="stick"><i></i></div><button class="t-drink" aria-label="Land and drink"></button><button class="t-dash" aria-label="Dash"></button><button class="t-up" aria-label="Rise"></button><button class="t-down" aria-label="Sink"></button>';
    document.body.append(pad);
    const nub = pad.querySelector<HTMLElement>('.stick i')!,
      ring = pad.querySelector<HTMLElement>('.stick')!;
    const hold = (sel: string, on: () => void, off: () => void) => {
      const b = pad.querySelector<HTMLElement>(sel)!;
      b.addEventListener('pointerdown', e => {
        e.preventDefault();
        b.setPointerCapture(e.pointerId);
        this.use('touch');
        on();
      });
      for (const n of ['pointerup', 'pointercancel']) b.addEventListener(n, off);
    };
    hold(
      '.t-drink',
      () => (this.touchDrink = true),
      () => (this.touchDrink = false),
    );
    hold(
      '.t-dash',
      () => (this.dashTap = 2),
      () => {},
    );
    hold(
      '.t-up',
      () => (this.touchLift = 1),
      () => (this.touchLift = 0),
    );
    hold(
      '.t-down',
      () => (this.touchLift = -1),
      () => (this.touchLift = 0),
    );
    this.canvas.addEventListener('pointerdown', e => {
      if (e.pointerType === 'mouse' || !this.active) return;
      this.use('touch');
      if (e.clientX < innerWidth * 0.42 && this.stick.id < 0) {
        this.stick = { id: e.pointerId, x0: e.clientX, y0: e.clientY, x: 0, y: 0 };
        ring.style.cssText = `left:${e.clientX}px;top:${e.clientY}px;opacity:1`;
      } else if (this.view.id < 0) this.view = { id: e.pointerId, x: e.clientX, y: e.clientY };
    });
    addEventListener('pointermove', e => {
      if (e.pointerId === this.stick.id) {
        const dx = e.clientX - this.stick.x0,
          dy = e.clientY - this.stick.y0,
          l = Math.max(1, Math.hypot(dx, dy) / 54);
        this.stick.x = dx / 54 / l;
        this.stick.y = dy / 54 / l;
        nub.style.transform = `translate(${this.stick.x * 40}px,${this.stick.y * 40}px)`;
      } else if (e.pointerId === this.view.id) {
        this.turn((e.clientX - this.view.x) * 0.0062, (e.clientY - this.view.y) * 0.0062);
        this.view.x = e.clientX;
        this.view.y = e.clientY;
      }
    });
    for (const n of ['pointerup', 'pointercancel'] as const)
      addEventListener(n, e => {
        if (e.pointerId === this.stick.id) {
          this.stick.id = -1;
          this.stick.x = this.stick.y = 0;
          ring.style.opacity = '0';
          nub.style.transform = '';
        }
        if (e.pointerId === this.view.id) this.view.id = -1;
      });
  }

  /** Reads all devices. Call once per frame. */
  read(dt: number): Input {
    const k = (...c: string[]) => (c.some(x => this.keys.has(x)) ? 1 : 0),
      i = idleInput();
    i.moveX = k('KeyD', 'ArrowRight') - k('KeyA', 'ArrowLeft') + this.stick.x;
    i.moveZ = k('KeyW', 'ArrowUp') - k('KeyS', 'ArrowDown') - this.stick.y;
    i.moveY = k('Space', 'KeyE') - k('KeyC', 'KeyQ') + this.touchLift;
    i.drink = this.mouseDrink || this.touchDrink || !!k('KeyF');
    i.dash = this.dashTap > 0 || !!k('ShiftLeft', 'ShiftRight');
    this.dashTap = Math.max(0, this.dashTap - 1);
    for (const p of navigator.getGamepads?.() ?? []) {
      if (!p || p.mapping !== 'standard') continue;
      const dead = (v: number) => (Math.abs(v) < 0.14 ? 0 : (v - Math.sign(v) * 0.14) / 0.86),
        [lx, ly, rx, ry] = p.axes.map(dead),
        b = (n: number) => p.buttons[n]?.value ?? 0;
      if (lx || ly || rx || ry || p.buttons.some(q => q.pressed)) this.use('pad');
      i.moveX += lx;
      i.moveZ -= ly;
      i.moveY += b(5) - b(4);
      this.turn(rx * Math.abs(rx) * 3.1 * dt, ry * Math.abs(ry) * 2.4 * dt);
      i.drink ||= b(7) > 0.35 || b(0) > 0.5;
      i.dash ||= b(6) > 0.35 || b(1) > 0.5 || b(2) > 0.5;
      const pause = b(9) > 0.5;
      if (pause && !this.padPause && this.active) this.onPause();
      this.padPause = pause;
    }
    i.moveX = clamp(i.moveX, -1, 1);
    i.moveY = clamp(i.moveY, -1, 1);
    i.moveZ = clamp(i.moveZ, -1, 1);
    i.lookX = this.lookX;
    i.lookY = this.lookY;
    this.lookX = this.lookY = 0;
    return i;
  }
  /** Returns unused look input to the next read. */
  keep(i: Input) {
    this.lookX += i.lookX;
    this.lookY += i.lookY;
    if (i.dash) this.dashTap = Math.max(this.dashTap, 1);
  }
  rumble(strong: number, ms: number) {
    for (const p of navigator.getGamepads?.() ?? [])
      void p?.vibrationActuator
        ?.playEffect('dual-rumble', { duration: ms, strongMagnitude: strong, weakMagnitude: strong * 0.7 })
        .catch(() => {});
    if (this.device === 'touch') navigator.vibrate?.(ms * strong);
  }
}
