import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { Game } from '../src/sim/game';
import { LEVELS, starsOf, type Level } from '../src/sim/levels';
import { ENDLESS, FAN, SLEEP, SPRAY } from '../src/sim/tuning';
import { idleInput, type HostId, type Input, type SimEvent } from '../src/sim/types';
import { BallHost, BoxWorld } from './fakes';

const DT = 1 / 60;
const level = (id: string, change: Partial<Level> = {}) => ({ ...LEVELS.find(l => l.id === id)!, ...change });
/** A family of four, a dog and a cat, spread about the room. */
const play = (l: Level) => {
  const at: [HostId, number, number][] = [
      ['grandpa', -1.5, -1],
      ['teen', -0.5, -1],
      ['dad', 0.5, -1],
      ['mom', 1.5, -1],
      ['cat', -2, -2],
    ],
    hosts = at.map(([id, x, z]) => new BallHost(id, new Vector3(x, 1, z))),
    world = new BoxWorld(hosts),
    game = new Game(world, 7, l),
    log: SimEvent[] = [];
  const run = (seconds: number, change: Partial<Input> = {}, until?: () => boolean) => {
    for (let i = 0; i < seconds * 60; i++) {
      game.step(DT, { ...idleInput(), ...change });
      log.push(...game.events);
      game.events = [];
      if (until?.()) return true;
    }
    return !until;
  };
  const host = (id: HostId) => hosts.find(h => h.id === id)!,
    has = (type: SimEvent['type']) => log.some(e => e.type === type);
  /** Lands on somebody and drinks for a while. */
  const drink = (id: HostId, seconds: number) => {
    const h = host(id);
    game.flight.place(h.centre.clone().add(new Vector3(0, 0, h.radius + 0.15)), 0);
    // Long enough for the aim to refresh.
    run(0.15);
    expect(run(2, { drink: true }, () => game.phase === 'feeding')).toBe(true);
    run(seconds);
  };
  /** Takes off and lets everybody forget. */
  const leave = () => {
    run(0.2, { moveZ: -1 });
    game.strike = null;
    for (const m of game.minds) {
      m.mood = 'relaxed';
      m.suspicion = 0;
      m.pose.strike = null;
    }
  };
  run(3);
  return { game, world, log, run, has, host, drink, leave };
};

describe('levels', () => {
  it('have unique names, and three stars each', () => {
    expect(new Set(LEVELS.map(l => l.id)).size).toBe(LEVELS.length);
    for (const l of LEVELS) expect(l.stars).toHaveLength(3);
  });
  it('give no stars for a game that was lost', () => {
    const s = play(level('first', { lives: 1 }));
    s.game.flight.place(s.world.zapper.clone(), 0);
    s.run(0.1);
    expect(s.game.phase).toBe('lost');
    expect(starsOf(s.game)).toEqual([false, false, false]);
  });
});

describe('goals', () => {
  it('asks for a taste of everybody', () => {
    const s = play(level('dinner'));
    s.game.blood = 6;
    expect(s.game.canLeave).toBe(false);
    for (const id of ['grandpa', 'teen', 'dad', 'mom'] as const) {
      s.drink(id, 2);
      s.leave();
    }
    expect(s.log.filter(e => e.type === 'tasted').map(e => e.left)).toEqual([3, 2, 1, 0]);
    expect(s.game.canLeave).toBe(true);
  });
  it('fills orders only in turn, one per bite', () => {
    const goal = {
        kind: 'menu' as const,
        orders: [
          { host: 'mom' as const, zones: ['arm' as const], text: '' },
          { host: 'mom' as const, zones: ['arm' as const], text: '' },
          { host: 'dad' as const, zones: ['nose' as const], text: '' },
        ],
      },
      s = play(level('picky', { goal }));
    s.drink('dad', 2);
    s.leave();
    expect(s.game.served).toBe(0);
    s.drink('mom', 3);
    expect(s.game.served).toBe(1);
    s.leave();
    s.drink('mom', 3);
    s.leave();
    expect(s.game.served).toBe(2);
    s.drink('dad', 3);
    expect(s.game.served).toBe(2);
  });
  it('lays eggs over water, paid for in blood', () => {
    const s = play(level('water')),
      over = (i: number) => s.game.flight.place(s.world.pools[i].clone(), 0);
    over(0);
    s.run(3);
    expect(s.has('dry')).toBe(true);
    expect(s.game.laid.size).toBe(0);
    for (const i of [0, 1, 2]) {
      s.game.blood = 2;
      over(i);
      s.run(2);
      expect(s.game.blood).toBeCloseTo(0.4);
    }
    expect(s.game.canLeave).toBe(true);
  });
  it('flies to water after one tap', () => {
    const s = play(level('water'));
    s.game.blood = 3;
    s.game.flight.place(new Vector3(0, 1.3, 0), 0);
    s.run(DT, { tap: s.world.pools[0].clone().sub(s.game.flight.pos).normalize() });
    s.run(5);
    expect([...s.game.laid]).toEqual([0]);
  });
  it('shuts the window when time is up', () => {
    const s = play(level('breakfast', { time: 20 }));
    s.run(20);
    expect(s.log.find(e => e.type === 'died')).toMatchObject({ cause: 'late', lives: 0 });
    expect(s.game.phase).toBe('lost');
  });
});

describe('sleepers', () => {
  it('wake before they strike, and turn the lamps on', () => {
    const s = play(level('dark'));
    expect(s.game.light).toBe('night');
    s.drink('dad', 0);
    s.run(30, {}, () => s.has('woke'));
    expect(s.has('stir')).toBe(true);
    expect(s.has('warning')).toBe(false);
    expect(s.game.light).toBe('evening');
    expect(s.game.minds.some(m => m.asleep)).toBe(false);
  });
  it('fall asleep again when nothing happens', () => {
    const s = play(level('dark'));
    s.drink('dad', 0);
    s.run(30, {}, () => s.has('woke'));
    s.leave();
    s.game.flight.place(new Vector3(0, 2.4, 2), 0);
    expect(s.run(SLEEP.lit + 15, {}, () => s.has('dozed'))).toBe(true);
    expect(s.game.light).toBe('night');
    expect(s.game.minds.filter(m => m.asleep)).toHaveLength(4);
  });
  it('let a careful insect drink longer', () => {
    const time = (id: string) => {
      const s = play(level(id, { lesson: false }));
      s.drink('dad', 0);
      s.run(30, {}, () => s.has('woke') || s.has('warning'));
      return s.game.bite!.time;
    };
    expect(time('dark')).toBeGreaterThan(time('first') * 1.3);
  });
});

describe('the cat', () => {
  it('moves closer, but only out of sight', () => {
    const s = play(level('cat')),
      cat = s.host('cat'),
      watch = () => s.game.flight.place(new Vector3(0, 1.4, 0), Math.atan2(-cat.home.x, -cat.home.z));
    for (let i = 0; i < 20; i++) {
      watch();
      s.run(1);
    }
    expect(s.has('prowl')).toBe(false);
    s.game.flight.place(new Vector3(-1, 1.4, 0), Math.PI);
    s.run(1);
    s.game.flight.place(new Vector3(2, 1, 0.5), -Math.PI / 2);
    expect(s.run(8, {}, () => s.has('prowl'))).toBe(true);
  });
  it('strikes a feeding insect that does not watch it', () => {
    const s = play(level('cat')),
      cat = s.host('cat');
    s.drink('grandpa', 0);
    const beside = s.game.flight.pos.clone().add(new Vector3(0, 0, 0.5)),
      sit = (pos: Vector3) => cat.moveTo({ pos, turn: 0 }),
      struck = () => s.log.some(e => e.type === 'warning' && e.striker === 'cat');
    sit(s.game.flight.pos.clone().add(new Vector3(0, 0, -0.5)));
    s.run(6);
    expect(struck()).toBe(false);
    sit(beside);
    expect(s.run(6, {}, struck)).toBe(true);
    expect(s.game.pawed).toBe(1);
  });
});

describe('bug spray', () => {
  it('beeps first, and kills only an insect that stays in it', () => {
    const s = play(level('spray'));
    s.game.flight.place(new Vector3(-1, 1, 1.5), 0);
    s.run(12, {}, () => s.has('spray'));
    expect(s.has('beep')).toBe(true);
    s.run(SPRAY.kill * 2.5, {}, () => s.has('died'));
    expect(s.log.find(e => e.type === 'died')).toMatchObject({ cause: 'spray' });
  });
  it('wears off after leaving the cloud', () => {
    const s = play(level('spray'));
    s.game.flight.place(new Vector3(-1, 1, 1.5), 0);
    s.run(20, {}, () => s.game.fumes > 0.5);
    s.game.flight.place(new Vector3(2.5, 2.3, -2.3), 0);
    s.run(SPRAY.recover);
    expect(s.game.fumes).toBe(0);
    expect(s.game.breathed).toBe(true);
    expect(s.game.lives).toBe(3);
  });
});

describe('the fan', () => {
  it('pushes the insect along and hides its sound', () => {
    const s = play(level('air'));
    s.game.flight.place(s.world.fan.pos.clone().addScaledVector(s.game.fan.dir, 1), 0);
    s.run(0.4);
    expect(s.game.wind).toBeGreaterThan(0.3);
    expect(s.game.flight.pos.distanceTo(s.world.fan.pos)).toBeGreaterThan(1.1);
  });
  it('can be flown against', () => {
    const s = play(level('air'));
    s.game.flight.place(new Vector3(0, 1.2, 0.5), 0);
    s.run(1.5, { moveZ: 1 });
    expect(s.game.flight.pos.z).toBeLessThan(0.1);
  });
  it('does nothing when it is off', () => {
    const s = play(level('first'));
    s.game.flight.place(new Vector3(0, 1.2, -1.9 + FAN.kill), 0);
    s.run(0.5);
    expect(s.game.wind).toBe(0);
    expect(s.game.lives).toBe(3);
  });
});

describe('an endless night', () => {
  it('starves an insect that does not drink', () => {
    const s = play(level('endless', { hours: [{ light: 'evening' }] }));
    s.game.flight.place(new Vector3(0, 2.3, 1), 0);
    s.run(120, {}, () => s.game.over);
    expect(s.log.find(e => e.type === 'died')).toMatchObject({ cause: 'hunger' });
  });
  it('changes the room every hour and counts the hours as stars', () => {
    const s = play(level('endless'));
    for (let i = 0; i < ENDLESS.hour * 2.2; i++) {
      s.game.blood = 5;
      s.game.flight.place(new Vector3(-2.6, 2.3, -2.2), 0);
      s.run(1);
      s.game.fumes = 0;
    }
    expect(s.game.hour).toBe(2);
    expect(s.game.light).toBe('night');
    expect(starsOf(s.game)).toEqual([true, false, false]);
    expect(s.game.canLeave).toBe(false);
  });
});
