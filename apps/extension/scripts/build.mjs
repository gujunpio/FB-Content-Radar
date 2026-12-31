import { build, context } from 'esbuild';
import { mkdir, cp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');
const isWatch = process.argv.includes('--watch');

/**
 * Compute standard IEEE 802.3 CRC32 for PNG chunks.
 */
function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) {
    crc ^= buffer[i];
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makePngChunk(type, data) {
  const typeBytes = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBytes, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([len, typeBytes, data, crcBuf]);
}

/**
 * Evaluate whether normalized coordinate (nx, ny) in [-1, 1] lies inside the crisp geometric "G" glyph.
 */
function isInsideGlyphG(nx, ny) {
  const r = Math.hypot(nx, ny);
  const outerR = 0.56;
  const innerR = 0.34;

  // Angle in degrees where 0 = right (+x), -90 = top (-y), +90 = bottom (+y), 180 = left (-x)
  const deg = (Math.atan2(ny, nx) * 180) / Math.PI;

  // Main C-ring: open gap on upper-right between -36 deg and +6 deg
  const inRing = r <= outerR && r >= innerR && !(deg > -36 && deg < 6);

  // Horizontal crossbar of "G": centered near ny = 0..0.18 from nx = 0.02 to outerR
  const inCrossbar = nx >= 0.02 && nx <= outerR && ny >= -0.02 && ny <= 0.16;

  // Lower-right vertical stem closing the "G" cleanly
  const inStem = nx >= 0.34 && nx <= outerR && ny >= 0.04 && ny <= 0.36;

  return inRing || inCrossbar || inStem;
}

/**
 * Generate a crisp 4x4 supersampled Meta Blue (#0064e0) circle icon with bold white "G"
 * matching the Web SPA header and browser favicon.
 */
function createRadarIconPng(size) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const half = size / 2;
  const radius = size * 0.47;
  const sub = 4; // 4x4 supersampling for smooth anti-aliased edges

  for (let y = 0; y < size; y += 1) {
    const rowStart = y * (size * 4 + 1);
    raw[rowStart] = 0; // filter type: None
    for (let x = 0; x < size; x += 1) {
      let rAcc = 0;
      let gAcc = 0;
      let bAcc = 0;
      let aAcc = 0;

      for (let sy = 0; sy < sub; sy += 1) {
        for (let sx = 0; sx < sub; sx += 1) {
          const pxPos = x + (sx + 0.5) / sub;
          const pyPos = y + (sy + 0.5) / sub;
          const dx = pxPos - half;
          const dy = pyPos - half;
          const dist = Math.hypot(dx, dy);

          if (dist <= radius) {
            const nx = dx / radius;
            const ny = dy / radius;
            if (isInsideGlyphG(nx, ny)) {
              // Pure white "G"
              rAcc += 255;
              gAcc += 255;
              bAcc += 255;
              aAcc += 255;
            } else {
              // Meta Primary Blue #0064e0
              rAcc += 0;
              gAcc += 100;
              bAcc += 224;
              aAcc += 255;
            }
          }
        }
      }

      const samples = sub * sub;
      const px = rowStart + 1 + x * 4;
      const alpha = Math.round(aAcc / samples);
      if (alpha === 0) {
        raw[px] = 0;
        raw[px + 1] = 0;
        raw[px + 2] = 0;
        raw[px + 3] = 0;
      } else {
        // Premultiplied -> straight alpha
        const cover = aAcc / 255;
        raw[px] = Math.min(255, Math.round(rAcc / cover));
        raw[px + 1] = Math.min(255, Math.round(gAcc / cover));
        raw[px + 2] = Math.min(255, Math.round(bAcc / cover));
        raw[px + 3] = alpha;
      }
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = deflateSync(raw, { level: 9 });
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  return Buffer.concat([
    signature,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', idat),
    makePngChunk('IEND', Buffer.alloc(0)),
  ]);
}

async function copyStaticAssets() {
  await mkdir(path.join(distDir, 'popup'), { recursive: true });
  await mkdir(path.join(distDir, 'icons'), { recursive: true });

  await cp(path.join(rootDir, 'public', 'manifest.json'), path.join(distDir, 'manifest.json'));
  await cp(path.join(rootDir, 'src', 'popup', 'popup.html'), path.join(distDir, 'popup', 'popup.html'));
  await cp(path.join(rootDir, 'src', 'popup', 'popup.css'), path.join(distDir, 'popup', 'popup.css'));

  for (const size of [16, 48, 128]) {
    await writeFile(path.join(distDir, 'icons', `icon-${size}.png`), createRadarIconPng(size));
  }
}

const commonOptions = {
  bundle: true,
  sourcemap: true,
  target: 'chrome120',
  logLevel: 'info',
};

const targets = [
  {
    ...commonOptions,
    entryPoints: [path.join(rootDir, 'src', 'background', 'index.ts')],
    outfile: path.join(distDir, 'background.js'),
    format: 'esm',
  },
  {
    ...commonOptions,
    entryPoints: [path.join(rootDir, 'src', 'content', 'index.ts')],
    outfile: path.join(distDir, 'content.js'),
    format: 'iife',
  },
  {
    ...commonOptions,
    entryPoints: [path.join(rootDir, 'src', 'popup', 'popup.ts')],
    outfile: path.join(distDir, 'popup', 'popup.js'),
    format: 'esm',
  },
];

await copyStaticAssets();

if (isWatch) {
  const contexts = await Promise.all(targets.map((opt) => context(opt)));
  await Promise.all(contexts.map((ctx) => ctx.watch()));
  console.log('Watching extension build...');
} else {
  await Promise.all(targets.map((opt) => build(opt)));
  console.log('Extension built to dist/');
}
