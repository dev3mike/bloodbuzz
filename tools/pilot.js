// Plays a full game through player inputs. Run with: node tools/shot.mjs out tools/pilot.js
const out = await p.evaluate(async () => {
  app.manual = true;
  const V = app.game.flight.pos.constructor,
    log = [],
    on = app.on.bind(app);
  app.on = e => {
    if (!['pulse', 'mood', 'bump', 'level'].includes(e.type))
      log.push(
        `${app.game.time.toFixed(1)}s ${e.type}${e.host ? ' ' + e.host : ''}${e.striker ? ' ' + e.striker : ''}${e.hit !== undefined ? ' hit=' + e.hit : ''}${e.gained ? ' +' + e.gained.toFixed(2) : ''}${e.cause ? ' ' + e.cause : ''}`,
      );
    on(e);
  };
  const spots = [
    ['grandpa', 'lowerarm_l', 1.2],
    ['mom', 'lowerarm_l', 1.2],
    ['dad', 'lowerarm_r', 1.2],
    ['mom', 'calf_l', 1.2],
    ['teen', 'lowerarm_l', 1.2],
    ['grandpa', 'lowerarm_r', 1.2],
  ];
  let n = 0,
    start = 0,
    flee = 0,
    over = false,
    prev = 0;
  const wrap = x => Math.atan2(Math.sin(x), Math.cos(x)),
    none = { moveX: 0, moveY: 0, moveZ: 0, lookX: 0, lookY: 0, drink: false, dash: false, tap: null };
  const go = (f, to, slow) => {
    const d = to.clone().sub(f.pos),
      dist = d.length(),
      yaw = wrap(f.yaw - Math.atan2(-d.x, -d.z)),
      pitch = f.pitch - Math.asin(d.y / dist),
      lim = v => Math.max(-0.12, Math.min(0.12, v * 0.2));
    return {
      ...none,
      lookX: lim(yaw),
      lookY: lim(pitch),
      moveZ: Math.abs(yaw) < 0.5 ? (dist < slow ? 0.25 : 1) : 0,
    };
  };
  app.play();
  app.pilot = g => {
    const f = g.flight;
    if (g.phase === 'feeding' || g.phase === 'landing') {
      if (g.phase === 'feeding' && !start) start = g.time;
      prev = 1;
      const go = g.strike && g.strike.pose.time > g.strike.pose.warn * 0.45;
      if (go) return { ...none, dash: true, moveZ: 1 };
      return { ...none, moveY: g.phase === 'feeding' && g.time - start > 3.2 ? 1 : 0 };
    }
    if (prev) {
      prev = 0;
      start = 0;
      n++;
      flee = 1.1;
      over = false;
    }
    if (g.strike && g.strike.pose.time > g.strike.pose.warn * 0.5)
      return { ...none, dash: true, moveZ: 1, moveY: 1 };
    if (flee > 0) {
      flee -= 1 / 60;
      return { ...none, moveY: 1, moveZ: -0.4 };
    }
    if (g.phase !== 'flying') return none;
    if (g.canLeave) {
      const w = app.room.world.exit;
      const a = w.clone();
      a.z -= 1;
      if (f.pos.distanceTo(a) < 0.25) over = 'exit';
      return go(f, over === 'exit' ? w.clone().add({ x: 0, y: 0, z: 0.6 }) : a, 0);
    }
    const [id, bone, high] = spots[n % spots.length],
      t = app.room.people.get(id).bones[bone].getWorldPosition(new V()),
      above = t.clone().add({ x: 0, y: 0.42, z: 0.32 });
    if (!over && f.pos.distanceTo(above) < 0.15) over = true;
    if (g.course || (g.target && g.target.distance < 0.3 && over)) return { ...none, drink: true };
    return go(f, over ? t : above, 0.3);
  };
  let i = 0;
  for (; i < 60 * 90 && app.mode === 'play'; i++) {
    app.advance(1 / 60, i % 6 === 0);
    if (i % 120 === 0) await new Promise(r => setTimeout(r));
  }
  const g = app.game;
  return [
    ...log,
    `mode=${app.mode} phase=${g.phase} blood=${g.blood.toFixed(2)} lives=${g.lives} score=${g.score()} time=${g.time.toFixed(1)}`,
  ].join('\n');
});
log(out);
await p.waitForTimeout(1200);
await shot('end');
