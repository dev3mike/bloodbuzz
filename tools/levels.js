// Plays levels through player inputs, to check that each can be won.
// Run with: LEVELS=first,dinner SEEDS=3 node tools/shot.mjs out tools/levels.js
await p.evaluate(() => (app.manual = true));
const all = await p.evaluate(async () => (await import('/src/sim/levels.ts')).LEVELS.map(l => l.id)),
  ids = process.env.LEVELS?.split(',') ?? all;
for (const id of ids)
  for (let run = 0; run < +(process.env.SEEDS ?? 1); run++) {
    const out = await p.evaluate(
      async ([id, run]) => {
        const { LEVELS, starsOf } = await import('/src/sim/levels.ts'),
          level = LEVELS.find(l => l.id === id),
          V = app.game.flight.pos.constructor,
          none = { moveX: 0, moveY: 0, moveZ: 0, lookX: 0, lookY: 0, drink: false, dash: false, tap: null },
          log = [],
          wrap = x => Math.atan2(Math.sin(x), Math.cos(x)),
          at = (x, y, z) => new V(x, y, z);
        await app.preview(level);
        const on = (app.heard ??= app.on.bind(app));
        app.on = e => {
          if (!['pulse', 'mood', 'bump', 'stage', 'thrill', 'rhythm', 'offbeat', 'pierced'].includes(e.type))
            log.push(
              `${app.game.time.toFixed(0)} ${e.type} ${e.host ?? e.striker ?? e.cause ?? e.left ?? ''}`,
            );
          on(e);
        };
        const steer = (f, to, slow = 0.3) => {
          const d = to.clone().sub(f.pos),
            far = d.length(),
            yaw = wrap(f.yaw - Math.atan2(-d.x, -d.z)),
            pitch = f.pitch - Math.asin(d.y / far),
            lim = v => Math.max(-0.12, Math.min(0.12, v * 0.2));
          return {
            ...none,
            lookX: lim(yaw),
            lookY: lim(pitch),
            moveZ: Math.abs(yaw) < 0.5 ? (far < slow ? 0.25 : 1) : 0,
          };
        };
        /** Where to hover before biting a kind of skin, and the bone to look at. */
        const SPOTS = {
          arm: ['lowerarm_l', [0, 0.38, 0.3]],
          hand: ['hand_l', [0, 0.35, 0.3]],
          leg: ['calf_l', [0.05, 0.12, 0.45]],
          neck: ['neck_01', [0.1, 0.02, 0.42]],
          ear: ['head', [0.4, 0.08, 0.16]],
          nose: ['head', [0, 0.06, 0.42]],
        };
        const TURN = ['grandpa', 'mom', 'dad', 'teen'];
        let n = run,
          flee = 0,
          near = false,
          gate = false,
          wait = 0,
          was = '',
          tries = 0;
        app.play(level);
        app.pilot = g => {
          const f = g.flight,
            goal = g.level.goal,
            s = g.strike;
          if (g.phase !== was) {
            if (was === 'feeding') {
              n++;
              flee = 0.9;
              near = gate = false;
            }
            if (g.phase === 'down') near = gate = false;
            was = g.phase;
          }
          if (g.phase === 'landing') return none;
          if (g.phase === 'feeding') {
            const b = g.bite,
              late = s && s.pose.time > s.pose.warn * 0.45,
              full =
                goal.kind === 'menu'
                  ? b.served || b.gained > 1.2
                  : goal.kind === 'taste'
                    ? b.gained > 0.9
                    : b.gained > 1.7,
              risky = b.mind.asleep && b.mind.suspicion > 0.75;
            if (late) return { ...none, dash: true, moveZ: 1 };
            return { ...none, moveY: full || risky ? 1 : 0 };
          }
          if (g.phase !== 'flying') return none;
          if (s && s.pose.time > s.pose.warn * 0.5) return { ...none, dash: true, moveZ: 1, moveY: 1 };
          if (g.fumes > 0.15) return { ...none, dash: true, moveY: 1, moveZ: -1 };
          if (flee > 0) {
            flee -= 1 / 60;
            return { ...none, moveY: 1, moveZ: -0.4 };
          }
          wait -= 1 / 60;
          if (g.course) return none;
          if (g.canLeave) {
            const way = app.room.world.exit.clone().add({ x: -0.25, y: 0.1, z: -1 });
            if (f.pos.distanceTo(way) < 0.35) gate = true;
            return steer(f, gate ? app.room.world.exit.clone().add({ x: 0, y: 0, z: 0.6 }) : way, 0);
          }
          if (goal.kind === 'nest' && g.blood >= goal.cost) {
            const i = [0, 1, 2].find(i => !g.laid.has(i)),
              pool = app.room.world.pools[i],
              above = pool.clone().add([at(0, 0.5, 0.3), at(0, 0.5, -0.5), at(-0.5, 0.35, 0)][i]);
            if (f.pos.distanceTo(pool) < 0.16) return none;
            if (f.pos.distanceTo(above) < 0.2 && wait <= 0) {
              wait = 1;
              return { ...none, tap: pool.clone().sub(f.pos).normalize() };
            }
            return steer(f, above);
          }
          const order = g.order,
            left = goal.kind === 'taste' ? goal.hosts.filter(h => (g.tasted.get(h) ?? 0) < 0.5) : TURN,
            host = order?.host ?? left[n % left.length],
            zone = order?.zones[0] ?? 'arm',
            [bone, off] = SPOTS[zone],
            body = app.room.people.get(host),
            t = body.bones[bone].getWorldPosition(new V()),
            above = t.clone().add({ x: off[0], y: off[1], z: off[2] });
          if (f.pos.distanceTo(above) < 0.16) near = true;
          if (!near) return steer(f, above);
          if (wait > 0) return f.pos.distanceTo(above) > 0.3 ? steer(f, above) : none;
          wait = 0.35;
          // Look over the skin for the right spot, as a player does by eye.
          const to = t.clone().sub(f.pos).normalize(),
            side = at(-to.z, 0, to.x).normalize(),
            up = side.clone().cross(to);
          for (let r = 0; r < 12; r++)
            for (let k = 0; k < 16; k++) {
              const a = (k / 16) * 6.283,
                ray = to
                  .clone()
                  .addScaledVector(side, Math.cos(a) * r * 0.03)
                  .addScaledVector(up, Math.sin(a) * r * 0.03)
                  .normalize(),
                hit = body.aim(f.pos, ray, 1.2);
              if (hit && (!order || order.zones.includes(hit.zone))) return { ...none, tap: ray };
            }
          if (++tries > 6) {
            tries = 0;
            near = false;
          }
          return none;
        };
        const limit = level.goal.kind === 'last' ? 100 : 240;
        for (let i = 0; i < 60 * limit && app.mode === 'play'; i++) {
          app.advance(1 / 60, false);
          if (i % 600 === 0) await new Promise(r => setTimeout(r));
        }
        app.pilot = null;
        const g = app.game,
          count = k => log.filter(l => l.includes(` ${k} `)).length;
        return {
          line: `${id.padEnd(10)} ${g.phase.padEnd(7)} ${g.time.toFixed(0).padStart(3)} s, ${g.blood.toFixed(1)} mg, ${g.lives}/${level.lives} lives, score ${g.score()}, stars ${starsOf(
            g,
          )
            .map(s => (s ? '*' : '-'))
            .join(
              '',
            )}, bites ${g.bites}, strikes ${g.strikes}, woke ${g.woken}, cat ${count('prowl')}/${g.pawed}, sprays ${count('spray')}, rides ${g.rides}`,
          log: log.join(' | '),
        };
      },
      [id, run],
    );
    log(out.line);
    if (process.env.VERBOSE || !/ won /.test(out.line)) log('  ' + out.log);
  }
