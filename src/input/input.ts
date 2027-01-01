import type { Vector3 } from 'three';
import { clamp } from '../sim/math';
import { idleInput, type Input } from '../sim/types';

export interface Settings {
  sensitivity: number;
  volume: number;
  invert: boolean;
  calm: boolean;
  quality: 'auto' | 'Low' | 'Medium' | 'High';
}
/** Movement in pixels, and time in milliseconds, within which a touch counts as a tap. */
const SLOP = 12,
  TAP_TIME = 300,
  REACH = 54;
export type Device = 'mouse' | 'pad' | 'touch';

/** Combines mouse, keyboard, gamepad and touch into one input state. */
export class Controls {
  device: Device = matchMedia('(pointer: coarse)').matches ? 'touch' : 'mouse';
  onPause: () => void = () => {};
  onDevice: (d: Device) => void = () => {};
  active = false;
  /** Converts a screen position to a direction in the room. */
  toWorld: (x: number, y: number) => Vector3 | null = () => null;
  /** Look speed for thumbs, lowered while skin is in the sights. */
  friction = 1;
  /** Pointer lock was refused. Look follows normal mouse movement until a click acquires it. */
  private unlocked = false;
  /** A request for pointer lock is open. A second one would cancel it. */
  private asking = false;
  private readonly keys = new Set<string>();
  private lookX = 0;
  private lookY = 0;
  private mouseDrink = false;
  private drinkTap = false;
  private tap: Vector3 | null = null;
  private dashTap = 0;
  private stick = { id: -1, x0: 0, y0: 0, x: 0, y: 0 };
  private view = { id: -1, x: 0, y: 0 };
  private readonly presses = new Map<number, { x: number; y: number; at: number }>();
  private pad!: HTMLElement;
  private touchDrink = false;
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
      if (e.button === 0) this.mouseDrink = this.drinkTap = true;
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
    if (this.device !== 'mouse' || this.asking || document.pointerLockElement) return;
    this.asking = true;
    void this.lock().finally(() => (this.asking = false));
  }
  private async lock() {
    try {
      await this.canvas.requestPointerLock();
    } catch {
      this.unlocked = true;
    }
  }
  release() {
    this.keys.clear();
    this.mouseDrink = this.touchDrink = false;
    this.drinkTap = false;
    this.tap = null;
    this.presses.clear();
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

  /** Touch: tap a spot to fly there, drag to look, left thumb to steer. */
  private touches() {
    const pad = (this.pad = document.createElement('div'));
    pad.id = 'touch';
    pad.innerHTML =
      '<div class="stick"><i></i></div><button class="t-drink"><i></i><span></span></button><button class="t-dash"><i></i><span></span></button>';
    document.body.append(pad);
    const nub = pad.querySelector<HTMLElement>('.stick i')!,
      ring = pad.querySelector<HTMLElement>('.stick')!,
      drink = pad.querySelector<HTMLElement>('.t-drink')!,
      dash = pad.querySelector<HTMLElement>('.t-dash')!;
    const press = (b: HTMLElement, e: PointerEvent) => {
      e.preventDefault();
      b.setPointerCapture(e.pointerId);
      this.use('touch');
    };
    drink.addEventListener('pointerdown', e => {
      press(drink, e);
      this.touchDrink = this.drinkTap = true;
      // Dragging from the button also looks around, so one thumb can fly.
      if (this.view.id < 0) this.view = { id: e.pointerId, x: e.clientX, y: e.clientY };
    });
    for (const n of ['pointerup', 'pointercancel'])
      drink.addEventListener(n, () => (this.touchDrink = false));
    dash.addEventListener('pointerdown', e => {
      press(dash, e);
      this.dashTap = 2;
    });
    this.canvas.addEventListener('pointerdown', e => {
      if (e.pointerType === 'mouse' || !this.active) return;
      this.use('touch');
      this.presses.set(e.pointerId, { x: e.clientX, y: e.clientY, at: e.timeStamp });
      if (e.clientX < innerWidth * 0.42 && this.stick.id < 0)
        this.stick = { id: e.pointerId, x0: e.clientX, y0: e.clientY, x: 0, y: 0 };
      else if (this.view.id < 0) this.view = { id: e.pointerId, x: e.clientX, y: e.clientY };
    });
    addEventListener('pointermove', e => {
      const start = this.presses.get(e.pointerId);
      if (start) {
        if (Math.hypot(e.clientX - start.x, e.clientY - start.y) < SLOP) return;
        this.presses.delete(e.pointerId);
      }
      if (e.pointerId === this.stick.id) {
        const s = this.stick;
        let dx = e.clientX - s.x0,
          dy = e.clientY - s.y0;
        const far = Math.hypot(dx, dy) / REACH;
        if (far > 1) {
          // The stick follows the thumb, so turning back responds at once.
          dx /= far;
          dy /= far;
          s.x0 = e.clientX - dx;
          s.y0 = e.clientY - dy;
        }
        s.x = dx / REACH;
        s.y = dy / REACH;
        ring.style.cssText = `left:${s.x0}px;top:${s.y0}px;opacity:1`;
        nub.style.transform = `translate(${s.x * 40}px,${s.y * 40}px)`;
      } else if (e.pointerId === this.view.id) {
        const k = 0.0062 * this.friction;
        this.turn((e.clientX - this.view.x) * k, (e.clientY - this.view.y) * k);
        this.view.x = e.clientX;
        this.view.y = e.clientY;
      }
    });
    for (const n of ['pointerup', 'pointercancel'] as const)
      addEventListener(n, e => {
        const start = this.presses.get(e.pointerId);
        this.presses.delete(e.pointerId);
        if (n === 'pointerup' && start && this.active && e.timeStamp - start.at < TAP_TIME) {
          this.tap = this.toWorld(start.x, start.y);
          this.ripple(start.x, start.y);
        }
        if (e.pointerId === this.stick.id) {
          this.stick.id = -1;
          this.stick.x = this.stick.y = 0;
          ring.style.opacity = '0';
          nub.style.transform = '';
        }
        if (e.pointerId === this.view.id) this.view.id = -1;
      });
  }
  private ripple(x: number, y: number) {
    const r = document.createElement('i');
    r.className = 'ripple';
    r.style.cssText = `left:${x}px;top:${y}px`;
    r.onanimationend = () => r.remove();
    this.pad.append(r);
  }
  /** Names the touch buttons after what they do right now. */
  label(drink: 'Fly' | 'Bite' | 'Sip', dash: 'Dash' | 'Dodge') {
    if (this.pad.dataset.drink === drink && this.pad.dataset.dash === dash) return;
    this.pad.dataset.drink = drink;
    this.pad.dataset.dash = dash;
    this.pad.querySelector('.t-drink span')!.textContent = drink;
    this.pad.querySelector('.t-dash span')!.textContent = dash;
  }

  /** Reads all devices. Call once per frame. */
  read(dt: number): Input {
    const k = (...c: string[]) => (c.some(x => this.keys.has(x)) ? 1 : 0),
      i = idleInput();
    i.moveX = k('KeyD', 'ArrowRight') - k('KeyA', 'ArrowLeft') + this.stick.x;
    i.moveZ = k('KeyW', 'ArrowUp') - k('KeyS', 'ArrowDown') - this.stick.y;
    i.moveY = k('Space', 'KeyE') - k('KeyC', 'KeyQ');
    i.drink = this.mouseDrink || this.touchDrink || this.drinkTap || !!k('KeyF');
    this.drinkTap = false;
    i.tap = this.tap;
    this.tap = null;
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
      const turn = dt * this.friction;
      this.turn(rx * Math.abs(rx) * 3.4 * turn, ry * Math.abs(ry) * 2.6 * turn);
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
  /** Returns unused input to the next read. */
  keep(i: Input) {
    this.lookX += i.lookX;
    this.lookY += i.lookY;
    if (i.dash) this.dashTap = Math.max(this.dashTap, 1);
    this.drinkTap ||= i.drink;
    this.tap ??= i.tap;
  }
  rumble(strong: number, ms: number) {
    for (const p of navigator.getGamepads?.() ?? [])
      void p?.vibrationActuator
        ?.playEffect('dual-rumble', { duration: ms, strongMagnitude: strong, weakMagnitude: strong * 0.7 })
        .catch(() => {});
    if (this.device === 'touch') navigator.vibrate?.(ms * strong);
  }
}
