import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { Game } from '../src/sim/game';
import { warningTime } from '../src/sim/host';
import { LEVELS } from '../src/sim/levels';
import { BITE, FLIGHT, STRIKE } from '../src/sim/tuning';
import { idleInput, type Input, type SimEvent } from '../src/sim/types';
import { BallHost, BoxWorld } from './fakes';

const DT = 1 / 60,
  LIVES = LEVELS[0].lives;
const setup = (...hosts: BallHost[]) => {
  const world = new BoxWorld(hosts),
    game = new Game(world, 7),
    log: SimEvent[] = [];
  const run = (
    seconds: number,
    change: Partial<Input> | (() => Partial<Input>) = {},
    until?: () => boolean,
  ) => {
    for (let i = 0; i < seconds * 60; i++) {
      game.step(DT, { ...idleInput(), ...(typeof change === 'function' ? change() : change) });
      log.push(...game.events);
      game.events = [];
      if (until?.()) return true;
    }
    return !until;
  };
  const has = (type: SimEvent['type']) => log.some(e => e.type === type);
  return { game, world, log, run, has };
};
const ready = (...hosts: BallHost[]) => {
  const s = setup(...hosts);
  s.run(3);
  return s;
};
/** Places the insect in front of the host and holds the button until it is drinking. */
const landOn = (s: ReturnType<typeof ready>, h: BallHost) => {
  s.game.flight.place(h.centre.clone().add(new Vector3(0, 0, h.radius + 0.15)), 0);
  s.run(0.05);
  expect(s.run(2, { drink: true }, () => s.game.phase === 'feeding')).toBe(true);
};
const teen = () => new BallHost('teen', new Vector3(0, 1.2, -1));

describe('flight', () => {
  it('enters automatically, then gives the player control', () => {
    const s = setup(teen());
    expect(s.game.phase).toBe('entering');
    s.run(3);
    expect(s.game.phase).toBe('flying');
    expect(s.has('entered')).toBe(true);
  });
  it('never leaves the room, even dashing at walls for a minute', () => {
    const s = ready(teen());
    let n = 0;
    for (let i = 0; i < 60; i++) {
      s.run(1, () => ({
        moveZ: 1,
        moveY: Math.sin(n),
        lookX: Math.sin(n++ * 0.13) * 0.05,
        dash: n % 30 === 0,
      }));
      const p = s.game.flight.pos;
      expect(Math.abs(p.x)).toBeLessThanOrEqual(3);
      expect(p.y).toBeGreaterThan(0);
      expect(p.y).toBeLessThan(2.6);
      expect(p.z).toBeGreaterThan(-2.5);
      if (s.game.over) break;
    }
  });
  it('slides along a wall instead of sticking', () => {
    const s = ready(teen());
    s.game.flight.place(new Vector3(2.98, 1.3, 1), -Math.PI / 4);
    s.run(1, { moveZ: 1 });
    expect(s.game.flight.pos.z).toBeLessThan(0.9);
  });
  it('is slower when full', () => {
    const dist = (blood: number) => {
      const s = ready(teen());
      s.game.blood = blood;
      s.game.flight.place(new Vector3(-2, 1.3, 1), -Math.PI / 2);
      s.run(1, { moveZ: 1 });
      return s.game.flight.pos.x;
    };
    expect(dist(9)).toBeLessThan(dist(0) - 0.1);
  });
  it('is deterministic', () => {
    const play = () => {
      const s = ready(teen(), new BallHost('mom', new Vector3(1, 1.2, -1)));
      let i = 0;
      s.run(25, () => ({
        moveZ: 1,
        lookX: Math.sin(i++ * 0.02) * 0.03,
        drink: i % 200 < 150,
        dash: i % 170 === 0,
      }));
      return [...s.game.flight.pos.toArray(), s.game.blood, s.game.lives, s.log.length];
    };
    expect(play()).toEqual(play());
  });
});

describe('biting', () => {
  it('gains blood only after the needle is inserted', () => {
    const h = teen(),
      s = ready(h);
    landOn(s, h);
    s.run(BITE.pierceTime * 0.8, { drink: true });
    expect(s.game.blood).toBe(0);
    s.run(2, { drink: true });
    expect(s.game.blood).toBeGreaterThan(0.6);
  });
  it('stays on the skin while the body moves', () => {
    const h = teen();
    h.sway = 0.1;
    const s = ready(h);
    landOn(s, h);
    for (let i = 0; i < 90; i++) {
      s.run(DT, { drink: true });
      expect(Math.abs(s.game.flight.pos.distanceTo(h.centre) - h.radius)).toBeLessThan(0.03);
    }
  });
  it('lands on skin that comes into reach while the button is held, but only once per press', () => {
    const h = teen(),
      s = ready(h),
      before = () => s.game.flight.place(h.centre.clone().add(new Vector3(0, 0, h.radius + 0.15)), 0);
    s.game.flight.place(h.centre.clone().add(new Vector3(0, 0, h.radius + 1)), 0);
    s.run(0.2, { drink: true });
    expect(s.game.phase).toBe('flying');
    before();
    expect(s.run(2, { drink: true }, () => s.game.phase === 'feeding')).toBe(true);
    s.run(0.2, { drink: true, dash: true, moveZ: -1 });
    expect(s.game.phase).toBe('flying');
    s.run(1, { drink: true });
    before();
    s.run(0.5, { drink: true });
    expect(s.game.phase).toBe('flying');
    s.run(0.05);
    before();
    expect(s.run(2, { drink: true }, () => s.game.phase === 'feeding')).toBe(true);
  });
  it('keeps drinking without a button and takes off when steering', () => {
    const h = teen(),
      s = ready(h);
    landOn(s, h);
    s.run(2);
    expect(s.game.phase).toBe('feeding');
    expect(s.game.blood).toBeGreaterThan(0.5);
    s.run(0.1, { moveZ: 1 });
    expect(s.game.phase).toBe('flying');
    expect(s.has('takeoff')).toBe(true);
  });
  it('does not take off while the stick is still held from the approach', () => {
    const h = teen(),
      s = ready(h);
    s.game.flight.place(new Vector3(0, 1.2, 0.5), 0);
    expect(s.run(3, { drink: true, moveZ: 1 }, () => s.game.phase === 'feeding')).toBe(true);
    s.run(1, { moveZ: 1 });
    expect(s.game.phase).toBe('feeding');
  });
  it('gives a bonus for pressing on the pulse, and none off it', () => {
    const tryAt = (phase: number) => {
      const h = teen(),
        s = ready(h);
      landOn(s, h);
      s.run(5, { drink: true }, () => s.game.bite!.beat > BITE.beat + phase - 0.1);
      s.run(0.1);
      s.run(DT, { drink: true });
      return s;
    };
    expect(tryAt(BITE.beat).has('rhythm')).toBe(true);
    expect(tryAt(BITE.beat * 0.5).has('offbeat')).toBe(true);
  });
  it('does not strike during the first bite', () => {
    const h = teen(),
      s = ready(h);
    landOn(s, h);
    s.run(5.2, { drink: true });
    expect(s.has('warning')).toBe(false);
  });
});

describe('flying to a spot', () => {
  const at = (s: ReturnType<typeof ready>, p: Vector3) => p.clone().sub(s.game.flight.pos).normalize();
  it('crosses the room and bites after one tap near skin', () => {
    const h = teen(),
      s = ready(h);
    s.game.flight.place(new Vector3(1.5, 1.4, 1.8), 0.5);
    s.run(DT, { tap: at(s, h.centre.clone().add(new Vector3(0.2, 0, 0))) });
    expect(s.run(4, {}, () => s.game.phase === 'feeding')).toBe(true);
    s.run(2);
    expect(s.game.blood).toBeGreaterThan(0.5);
  });
  it('flies to a tapped wall and stops in front of it', () => {
    const s = ready(teen());
    s.game.flight.place(new Vector3(0, 1.4, 1.5), 0);
    s.run(DT, { tap: new Vector3(1, 0, 0) });
    s.run(3);
    expect(s.game.course).toBeNull();
    expect(s.game.flight.pos.x).toBeGreaterThan(2.4);
    expect(s.game.flight.pos.x).toBeLessThan(2.95);
  });
  it('gives control back when the player steers', () => {
    const h = teen(),
      s = ready(h);
    s.run(DT, { tap: at(s, h.centre) });
    expect(s.game.course).not.toBeNull();
    s.run(DT, { moveX: 1 });
    expect(s.game.course).toBeNull();
  });
  it('flies forward while the button is held', () => {
    const s = ready(new BallHost('teen', new Vector3(2.5, 0.3, 2)));
    s.game.flight.place(new Vector3(0, 1.4, 2), 0);
    s.run(1, { drink: true });
    expect(s.game.flight.pos.z).toBeLessThan(0.8);
  });
  it('dodges a strike with a tap', () => {
    const h = teen(),
      s = ready(h);
    s.game.bites = 1;
    landOn(s, h);
    s.run(12, {}, () => s.has('white'));
    s.run(DT, { tap: new Vector3(0, 0, -1) });
    s.run(0.5);
    expect(s.has('wing')).toBe(true);
    expect(s.game.lives).toBe(LIVES);
  });
  it('leaves through the window after a tap on it', () => {
    const s = ready(teen());
    s.game.blood = LEVELS[0].need;
    s.game.flight.place(new Vector3(1, 1.2, 0), 0);
    s.run(DT, { tap: at(s, s.world.exit) });
    s.run(4);
    expect(s.game.phase).toBe('won');
  });
});

describe('daring flight', () => {
  it('builds speed in continuous flight', () => {
    const s = ready(new BallHost('teen', new Vector3(2.5, 0.3, 2)));
    s.game.flight.place(new Vector3(0, 1.4, 2.2), 0);
    s.run(0.3, { moveZ: 1 });
    const early = s.game.flight.vel.length();
    s.run(0.9, { moveZ: 1 });
    expect(s.game.flight.vel.length()).toBeGreaterThan(early * 1.15);
  });
  it('rewards skimming a wall, but not without end', () => {
    const s = ready(new BallHost('teen', new Vector3(2.5, 0.3, 2)));
    s.game.flight.place(new Vector3(-2.92, 1.4, 2.4), 0);
    s.run(2.4, { moveZ: 1 });
    const skims = s.log.filter(e => e.type === 'thrill');
    expect(skims.length).toBeGreaterThan(0);
    expect(skims.length).toBeLessThanOrEqual(3);
    expect(s.game.style).toBeGreaterThan(0);
    s.run(7);
    expect(s.game.chain).toBe(0);
  });
});

describe('strikes', () => {
  const provoked = () => {
    const h = teen(),
      s = ready(h);
    s.game.bites = 1;
    landOn(s, h);
    return { h, s };
  };
  it('always warns for long enough', () => {
    for (let n = 0; n < 60; n++)
      for (const r of [0.78, 1, 1.25])
        for (const z of [0.8, 1, 1.15]) expect(warningTime(n, r, z)).toBeGreaterThanOrEqual(STRIKE.warnMin);
  });
  it('kills an insect that stays', () => {
    const { s } = provoked();
    s.run(12, { drink: true }, () => s.has('died'));
    expect(s.has('warning')).toBe(true);
    expect(s.game.lives).toBe(LIVES - 1);
  });
  it('misses an insect that dashes on the warning', () => {
    const { s } = provoked();
    s.run(12, { drink: true }, () => s.has('warning'));
    s.run(0.1, { drink: true });
    s.run(2, { dash: true });
    expect(s.has('slap')).toBe(true);
    expect(s.has('died')).toBe(false);
    expect(s.has('wing')).toBe(false);
  });
  it('rewards a last-moment dash with slow motion', () => {
    const { s } = provoked();
    s.run(12, { drink: true }, () => s.has('white'));
    s.run(0.2, { dash: true });
    expect(s.has('wing')).toBe(true);
    expect(s.game.timeScale).toBeLessThan(1);
    expect(s.game.lives).toBe(LIVES);
  });
  it('shakes the insect off when nobody can reach', () => {
    const { h, s } = provoked();
    h.reach = 0;
    s.run(12, { drink: true }, () => s.has('shrugged'));
    expect(s.game.phase).toBe('flying');
    expect(s.game.lives).toBe(LIVES);
  });
  it('comes from a neighbour when only they can reach', () => {
    const { h } = provoked();
    h.reach = 0;
    const dad = new BallHost('dad', new Vector3(0.6, 1.2, -1)),
      s = ready(h, dad);
    s.game.bites = 1;
    landOn(s, h);
    s.run(12, { drink: true }, () => s.has('warning'));
    expect(s.log.find(e => e.type === 'warning')).toMatchObject({ host: 'teen', striker: 'dad' });
  });
});

describe('ending', () => {
  const toExit = (s: ReturnType<typeof ready>) => {
    s.game.flight.place(new Vector3(0, 1.4, 2), Math.PI);
    s.run(2, { moveZ: 1 });
  };
  it('blocks the exit without enough blood', () => {
    const s = ready(teen());
    toExit(s);
    expect(s.has('notyet')).toBe(true);
    expect(s.game.phase).toBe('flying');
    expect(s.game.flight.pos.z).toBeLessThan(2.5);
  });
  it('wins with enough blood', () => {
    const s = ready(teen());
    s.game.blood = LEVELS[0].need;
    toExit(s);
    expect(s.game.phase).toBe('won');
  });
  it('is lost after the last life', () => {
    const s = ready(teen());
    for (let i = 0; i < LIVES; i++) {
      s.game.flight.place(s.world.zapper.clone(), 0);
      s.run(3);
    }
    expect(s.game.phase).toBe('lost');
    expect(s.has('lost')).toBe(true);
  });
  it('can always be escaped from the edge of the zapper field', () => {
    const s = ready(teen());
    s.game.flight.place(s.world.zapper.clone().add(new Vector3(-0.25, 0, 0)), Math.PI / 2);
    s.run(1.5, { moveZ: 1 });
    expect(s.game.lives).toBe(LIVES);
    expect(s.game.flight.pos.distanceTo(s.world.zapper)).toBeGreaterThan(0.6);
  });
  it('limits dashes by their recharge', () => {
    const s = ready(teen());
    let i = 0;
    s.run(FLIGHT.dashCooldown * 0.9, () => ({ dash: i++ % 2 === 0, moveZ: 1 }));
    expect(s.log.filter(e => e.type === 'dash')).toHaveLength(1);
  });
});
