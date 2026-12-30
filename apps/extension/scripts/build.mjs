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
 * Generate a crisp RGBA radar icon PNG at exact width x height pixels.
 */
function createRadarIconPng(size) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const cx = (size - 1) / 2;
  const cy = (size - 1) / 2;
  const maxR = size * 0.46;

  for (let y = 0; y < size; y += 1) {
    const rowStart = y * (size * 4 + 1);
    raw[rowStart] = 0; // filter type: None
    for (let x = 0; x < size; x += 1) {
      const dx = x - cx;
      const dy = y - cy;
      const dist = Math.hypot(dx, dy);
      const px = rowStart + 1 + x * 4;

      if (dist > maxR) {
        // Transparent background outside badge circle
        raw[px] = 0;
        raw[px + 1] = 0;
        raw[px + 2] = 0;
        raw[px + 3] = 0;
      } else {
        // Deep slate circle with emerald radar rings and center dot
        const ring1 = Math.abs(dist - maxR * 0.82) < Math.max(1, size * 0.06);
        const ring2 = Math.abs(dist - maxR * 0.48) < Math.max(0.9, size * 0.05);
        const centerDot = dist <= Math.max(1.5, size * 0.14);
        const sweep = dx >= 0 && dy <= 0 && Math.abs(dx + dy) < Math.max(1.2, size * 0.08);

        if (centerDot || ring1 || ring2 || sweep) {
          raw[px] = 16; // #10b981 emerald
          raw[px + 1] = 185;
          raw[px + 2] = 129;
          raw[px + 3] = 255;
        } else {
          raw[px] = 15; // #0f172a slate-900
          raw[px + 1] = 23;
          raw[px + 2] = 42;
          raw[px + 3] = 255;
        }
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
