// Packs the Blender output in art/build into public/assets.
import { NodeIO, PropertyType } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, meshopt, prune, textureCompress, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import sharp from 'sharp';
import fs from 'node:fs/promises';
import path from 'node:path';

const B = 'art/build',
  OUT = 'public/assets',
  PH = 'art/vendor/polyhaven';
await fs.mkdir(OUT + '/tex', { recursive: true });
await MeshoptEncoder.ready;
const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
const kb = async f => `${path.basename(f)} ${Math.round((await fs.stat(f)).size / 1024)} KB`;

async function model(src, name) {
  const doc = await io.read(src),
    root = doc.getRoot();
  if (name === 'dog')
    for (const m of root.listMeshes())
      for (const p of m.listPrimitives()) {
        // Keep only the UV set of the new texture.
        const info = p.getMaterial().getBaseColorTextureInfo();
        p.setAttribute('TEXCOORD_0', p.getAttribute('TEXCOORD_' + info.getTexCoord()));
        info.setTexCoord(0);
        for (const k of [1, 2, 3, 4]) p.setAttribute('TEXCOORD_' + k, null);
      }
  // Fine quantisation, since the camera gets within a centimetre.
  await doc.transform(
    prune({
      keepAttributes: true,
      keepLeaves: true,
      propertyTypes: [PropertyType.ACCESSOR, PropertyType.MATERIAL, PropertyType.TEXTURE, PropertyType.MESH],
    }),
    dedup({ propertyTypes: [PropertyType.TEXTURE, PropertyType.ACCESSOR] }),
    ...(root.listTextures().length
      ? [textureCompress({ encoder: sharp, targetFormat: 'webp', quality: 86, effort: 5 })]
      : []),
    meshopt({
      encoder: MeshoptEncoder,
      level: 'medium',
      quantizePosition: 16,
      quantizeNormal: 12,
      quantizeTexcoord: 16,
      quantizeColor: 8,
      quantizeWeight: 8,
    }),
  );
  const out = `${OUT}/${name}.glb`;
  await io.write(out, doc);
  return kb(out);
}

const lin = v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4),
  srgb = v => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
/** Colour is stored relative to its average (mid grey), so vertex colours stay accurate. Normal and roughness share one image. */
async function surface(name, src, size, contrast = 1) {
  const read = f =>
    sharp(`${PH}/${src}_${f}.jpg`).resize(size, size).removeAlpha().toColourspace('srgb').raw().toBuffer();
  const [d, n, r] = await Promise.all([read('diff'), read('nor_gl'), read('rough')]),
    N = size * size;
  let sum = 0;
  for (let i = 0; i < N * 3; i++) sum += lin(d[i] / 255);
  const mean = sum / (N * 3),
    a = Buffer.alloc(N * 3),
    b = Buffer.alloc(N * 3);
  for (let i = 0; i < N * 3; i++)
    a[i] = Math.round(255 * Math.min(1, srgb(0.5 * (1 + (lin(d[i] / 255) / mean - 1) * contrast))));
  for (let i = 0; i < N; i++) {
    b[i * 3] = n[i * 3];
    b[i * 3 + 1] = n[i * 3 + 1];
    b[i * 3 + 2] = r[i * 3];
  }
  const raw = { raw: { width: size, height: size, channels: 3 } };
  await sharp(a, raw).webp({ quality: 76 }).toFile(`${OUT}/tex/${name}_c.webp`);
  if (name !== 'denim')
    await sharp(b, raw).webp({ quality: 82, smartSubsample: true }).toFile(`${OUT}/tex/${name}_n.webp`);
  return name;
}

const half = h => {
  const s = h & 0x8000 ? -1 : 1,
    e = (h >> 10) & 31,
    f = h & 1023;
  return e === 0 ? s * 2 ** -14 * (f / 1024) : e === 31 ? 0 : s * 2 ** (e - 15) * (1 + f / 1024);
};
export const LIGHT_RANGE = 6;
/** Baked light, stored in 8 bits as the square root of brightness over a fixed range. */
async function lightmap(name) {
  const buf = await fs.readFile(`${B}/room/light_${name}.npy`),
    hl = buf.readUInt16LE(8),
    size = +/\((\d+),/.exec(buf.subarray(10, 10 + hl).toString())[1];
  const src = new Uint16Array(buf.buffer.slice(buf.byteOffset + 10 + hl)),
    N = size * size * 3,
    f = Float32Array.from(src, half),
    o = Buffer.alloc(N);
  const near = [-3, 3, -size * 3, size * 3, -size * 3 - 3, -size * 3 + 3, size * 3 - 3, size * 3 + 3];
  // Pieces smaller than a texel were not baked. Fill them from their neighbours.
  for (let pass = 0; pass < 24; pass++) {
    const was = f.slice();
    let left = 0;
    for (let i = 0; i < N; i += 3)
      if (was[i] + was[i + 1] + was[i + 2] <= 1e-4) {
        let n = 0,
          s = [0, 0, 0];
        for (const d of near) {
          const j = i + d;
          if (j >= 0 && j < N && was[j] + was[j + 1] + was[j + 2] > 1e-4) {
            n++;
            for (let q = 0; q < 3; q++) s[q] += was[j + q];
          }
        }
        if (n) for (let q = 0; q < 3; q++) f[i + q] = s[q] / n;
        else left++;
      }
    if (!left) break;
  }
  for (let i = 0; i < N; i++) {
    // Clamp bright specks, which are sampling noise.
    const v = near.map(d => f[i + d] ?? 0).sort((a, b) => a - b),
      m = (v[3] + v[4]) / 2,
      x = m > 0 ? Math.min(f[i], v[6] * 1.05) * 0.5 + 0.5 * Math.min(Math.max(f[i], v[2]), v[5]) : f[i];
    o[i] = Math.round(255 * Math.min(1, Math.sqrt(Math.max(0, x) / LIGHT_RANGE)));
  }
  await sharp(o, { raw: { width: size, height: size, channels: 3 } })
    .webp({ quality: 93, smartSubsample: true, effort: 5 })
    .toFile(`${OUT}/light_${name}.webp`);
  return kb(`${OUT}/light_${name}.webp`);
}

/** Tileable skin detail: rounded cells, fine creases and pores. */
async function pores() {
  const N = 1024,
    C = 26,
    seedOf = (x, y, k) => {
      const s = Math.sin((((x % C) + C) % C) * 127.1 + (((y % C) + C) % C) * 311.7 + k * 74.7) * 43758.5453;
      return s - Math.floor(s);
    };
  const h = new Float32Array(N * N),
    id = new Float32Array(N * N);
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const u = (x / N) * C,
        v = (y / N) * C,
        wx = u + 0.1 * Math.sin((v * 2 * Math.PI * 5) / C + 1),
        wy = v + 0.1 * Math.sin((u * 2 * Math.PI * 4) / C),
        cx = Math.floor(wx),
        cy = Math.floor(wy);
      let a = 9,
        b = 9,
        who = 0,
        pore = 9;
      for (let j = -1; j <= 1; j++)
        for (let i = -1; i <= 1; i++) {
          const px = cx + i + 0.15 + 0.7 * seedOf(cx + i, cy + j, 1),
            py = cy + j + 0.15 + 0.7 * seedOf(cx + i, cy + j, 2),
            d = Math.hypot(px - wx, py - wy);
          if (d < a) {
            b = a;
            a = d;
            who = seedOf(cx + i, cy + j, 3);
          } else if (d < b) b = d;
          if (seedOf(cx + i, cy + j, 4) > 0.86)
            pore = Math.min(pore, Math.hypot(cx + i + 0.5 - wx, cy + j + 0.5 - wy));
        }
      const edge = Math.min(1, (b - a) / 0.34),
        dome = Math.sqrt(Math.max(0, 1 - (1 - edge) ** 2)),
        t = (2 * Math.PI) / N;
      const fine =
        0.05 *
        (Math.sin(x * t * 90 + 3 * Math.sin(y * t * 31)) * Math.sin(y * t * 97 + 3 * Math.sin(x * t * 27)));
      h[y * N + x] = 0.72 * dome + 0.16 * who + fine - 0.95 * Math.max(0, 1 - pore / 0.26) ** 1.5;
      id[y * N + x] = who;
    }
  const o = Buffer.alloc(N * N * 3),
    at = (x, y) => h[((y + N) % N) * N + ((x + N) % N)];
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const i = (y * N + x) * 3,
        dx = (at(x + 1, y) - at(x - 1, y)) * 2.2,
        dy = (at(x, y + 1) - at(x, y - 1)) * 2.2,
        l = Math.hypot(dx, dy, 1);
      o[i] = 127.5 - (127.5 * dx) / l;
      o[i + 1] = 127.5 - (127.5 * dy) / l;
      o[i + 2] = 255 * Math.min(1, Math.max(0, h[y * N + x] * 0.8 + 0.2));
    }
  await sharp(o, { raw: { width: N, height: N, channels: 3 } })
    .webp({ quality: 82, smartSubsample: true })
    .toFile(`${OUT}/tex/pores.webp`);
  return kb(`${OUT}/tex/pores.webp`);
}

const only = process.argv.slice(2),
  jobs = {
    ...Object.fromEntries(
      ['grandpa', 'teen', 'dad', 'mom'].map(p => [p, () => model(`${B}/people/${p}.glb`, p)]),
    ),
    ...Object.fromEntries(['dog', 'cat'].map(p => [p, () => model(`${B}/pets/${p}.glb`, p)])),
    room: () => model(`${B}/room/room.glb`, 'room'),
    layout: async () => (await fs.copyFile(`${B}/room/layout.json`, 'src/world/layout.json'), 'layout'),
    light: async () => (await Promise.all([lightmap('shell'), lightmap('things')])).join(', '),
    tex: async () =>
      (
        await Promise.all(
          [
            ['plaster', 'white_plaster_02', 1024, 0.4],
            ['floor', 'wood_floor', 1024],
            ['boucle', 'wool_boucle', 512],
            ['leather', 'brown_leather', 1024],
            ['cord', 'ribbed_corduroy', 512],
            ['knit', 'knitted_fleece', 512],
            ['hessian', 'hessian_230', 512],
            ['teddy', 'curly_teddy_natural', 512],
            ['carpet', 'dirty_carpet', 1024],
            ['denim', 'denmin_fabric_02', 512],
          ].map(a => surface(...a)),
        )
      ).join(' '),
    pores,
    art: async () => (
      await sharp(`${B}/room/art.png`).webp({ quality: 86 }).toFile(`${OUT}/tex/art.webp`),
      'art'
    ),
  };
for (const line of await Promise.all((only.length ? only : Object.keys(jobs)).map(k => jobs[k]())))
  console.log(line);
