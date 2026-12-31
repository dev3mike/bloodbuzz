// Checks that every reachable bite spot can be slapped. The first bite is always safe, so it starts from the second.
// Run with: node tools/shot.mjs out tools/strikes.js
const rows = await p.evaluate(() => {
  app.manual = true;
  const V = app.game.flight.pos.constructor,
    idle = { moveX: 0, moveY: 0, moveZ: 0, lookX: 0, lookY: 0, drink: false, dash: false, tap: null },
    rows = [];
  const run = (s, i, until) => {
    app.pilot = () => ({ ...idle, ...i });
    for (let n = 0; n < s * 60; n++) {
      app.advance(1 / 60, false);
      if (until?.(app.game)) return true;
    }
    return false;
  };
  for (const id of ['grandpa', 'teen', 'dad', 'mom'])
    for (const [bone, off] of [
      ['lowerarm_l', [0.02, 0.17, 0.12]],
      ['lowerarm_r', [-0.02, 0.17, 0.12]],
      ['neck_01', [0.05, 0.04, 0.2]],
      ...(id === 'mom'
        ? [
            ['calf_l', [0, 0.05, 0.2]],
            ['calf_r', [0, 0.05, 0.2]],
          ]
        : []),
    ]) {
      app.play();
      run(2.7, {});
      const g = app.game;
      g.bites = 1;
      const f = g.flight,
        b = app.room.people.get(id).bones,
        at = b[bone].getWorldPosition(new V());
      if (bone.startsWith('lowerarm'))
        at.lerp(b[bone.replace('lowerarm', 'hand')].getWorldPosition(new V()), 0.4);
      f.pos.copy(at).add({ x: off[0], y: off[1], z: off[2] });
      f.vel.set(0, 0, 0);
      const d = at.clone().sub(f.pos);
      f.face(Math.atan2(-d.x, -d.z), Math.asin(d.y / d.length()));
      run(1.4, { drink: true }, g => g.phase === 'feeding' && g.bite.pierced);
      if (g.phase !== 'feeding') {
        rows.push([id, bone, 'no bite', false]);
        continue;
      }
      g.bite.mind.suspicion = 0.999;
      const hit = run(3, { drink: true }, g => g.strike?.landed),
        miss = hit ? g.strike.striker.body.striker(new V()).distanceTo(g.strike.pose.target) : 9;
      rows.push([id, bone, hit ? `${(miss * 100).toFixed(1)} cm` : 'no strike', hit && miss < 0.06]);
    }
  return rows;
});
for (const r of rows) log(r[3] ? 'ok  ' : 'FAIL', r[0], r[1], r[2]);
if (rows.some(r => !r[3])) process.exitCode = 1;
