// Packs the Blender output in art/build into src/assets, in full size and in a smaller size for phones.
import { NodeIO, PropertyType } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, meshopt, prune, textureCompress, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import sharp from 'sharp';
import fs from 'node:fs/promises';
import path from 'node:path';

const B = 'art/build',
  OUT = 'src/assets',
  PH = 'art/vendor/polyhaven',
  SETS = [
    { dir: 'full', scale: 1, quality: 0, bits: { position: 16, normal: 12, uv: 16 } },
    { dir: 'small', scale: 0.5, quality: -8, bits: { position: 14, normal: 8, uv: 13 } },
  ];
for (const { dir } of SETS) await fs.mkdir(`${OUT}/${dir}/tex`, { recursive: true });
await MeshoptEncoder.ready;
const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
const kb = async f => `${path.relative(OUT, f)} ${Math.round((await fs.stat(f)).size / 1024)} KB`;
/** Writes one image in every set. */
async function webp(name, input, options, width, small = 0.5, height = width) {
  const lines = [];
  for (const { dir, scale, quality } of SETS) {
    const file = `${OUT}/${dir}/${name}.webp`,
      k = scale < 1 ? small : 1;
    await sharp(input, { raw: { width, height, channels: 3 } })
      .resize(width * k, height * k)
      .webp({ ...options, quality: options.quality + quality })
      .toFile(file);
    lines.push(await kb(file));
  }
  return lines.join(', ');
}

async function model(src, name) {
  return (await Promise.all(SETS.map(set => modelIn(src, name, set)))).join(', ');
}
async function modelIn(src, name, { dir, scale, quality, bits }) {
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
  if (scale < 1)
    for (const t of root.listTextures()) {
      const [w, h] = t.getSize();
      if (w <= 64) continue;
      t.setImage(
        await sharp(t.getImage())
          .resize(w * scale, h * scale)
          .png()
          .toBuffer(),
      ).setMimeType('image/png');
    }
  // Tiling coordinates cannot be quantised. Rounded ones compress much better.
  const seen = new Set();
  for (const m of root.listMeshes())
    for (const p of m.listPrimitives()) {
      const uv = p.getAttribute('TEXCOORD_0');
      if (!uv || seen.has(uv)) continue;
      seen.add(uv);
      uv.setArray(uv.getArray().map(v => Math.round(v * 4096) / 4096));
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
      ? [textureCompress({ encoder: sharp, targetFormat: 'webp', quality: 86 + quality, effort: 5 })]
      : []),
    meshopt({
      encoder: MeshoptEncoder,
      level: 'medium',
      quantizePosition: bits.position,
      quantizeNormal: bits.normal,
      quantizeTexcoord: bits.uv,
      quantizeColor: 8,
      quantizeWeight: 8,
    }),
  );
  const out = `${OUT}/${dir}/${name}.glb`;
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
  const lines = [await webp(`tex/${name}_c`, a, { quality: 76 }, size)];
  if (name !== 'denim')
    lines.push(await webp(`tex/${name}_n`, b, { quality: 82, smartSubsample: true }, size));
  return lines.join(', ');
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
  // Baked light keeps its size, because smaller texels would bleed across seams.
  return webp(`light_${name}`, o, { quality: 93, smartSubsample: true, effort: 5 }, size, 1);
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
  return webp('tex/pores', o, { quality: 82, smartSubsample: true }, N);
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
    night: async () => (await Promise.all([lightmap('shell_night'), lightmap('things_night')])).join(', '),
    morning: async () =>
      (await Promise.all([lightmap('shell_morning'), lightmap('things_morning')])).join(', '),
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
      ).join(', '),
    pores,
    art: async () => {
      const { data, info } = await sharp(`${B}/room/art.png`).raw().toBuffer({ resolveWithObject: true });
      return webp('tex/art', data, { quality: 86 }, info.width, 0.5, info.height);
    },
  };
for (const line of await Promise.all((only.length ? only : Object.keys(jobs)).map(k => jobs[k]())))
  console.log(line);
