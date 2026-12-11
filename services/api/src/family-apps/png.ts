import { deflateSync } from 'node:zlib';

// Zero-dependency RGBA PNG encoder for family app PWA icons (192x192, 512x512, maskable 512x512).
// Guarantees valid PNG icons on Android Chrome (badge-free WebAPK) and iOS without SVG-only icons (D-262 §5).

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function parseHexRgb(hex: string | undefined, fallback: [number, number, number]): [number, number, number] {
  if (typeof hex !== 'string') return fallback;
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return fallback;
  const v = parseInt(m[1]!, 16);
  return [(v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff];
}

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const cache = new Map<string, Buffer>();

export function renderAppIconPng(opts: { size: 192 | 512; maskable?: boolean; primaryColor?: string; backgroundColor?: string }): Buffer {
  const key = `${opts.size}:${opts.maskable ? 'm' : 'a'}:${opts.primaryColor ?? ''}:${opts.backgroundColor ?? ''}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const size = opts.size;
  const bg = parseHexRgb(opts.primaryColor, [28, 89, 83]); // deep Qorbaa teal default tile background
  const ring = parseHexRgb(opts.backgroundColor, [247, 242, 233]); // warm parchment arc/dot
  const stride = size * 4 + 1;
  const raw = Buffer.alloc(stride * size);
  const cx = (size - 1) / 2;
  const cy = (size - 1) / 2;
  const safeScale = opts.maskable ? 0.72 : 0.86;
  const outerR = size * 0.34 * safeScale;
  const innerR = size * 0.24 * safeScale;
  const dotR = size * 0.08 * safeScale;
  const cornerR = opts.maskable ? 0 : size * 0.22;

  for (let y = 0; y < size; y++) {
    const rowOff = y * stride;
    raw[rowOff] = 0; // PNG filter type None
    for (let x = 0; x < size; x++) {
      let alpha = 255;
      if (cornerR > 0) {
        const dxC = Math.max(0, Math.abs(x - cx) - (size / 2 - cornerR));
        const dyC = Math.max(0, Math.abs(y - cy) - (size / 2 - cornerR));
        if (dxC * dxC + dyC * dyC > cornerR * cornerR) alpha = 0;
      }
      const dx = x - cx;
      const dy = y - cy;
      const d = Math.hypot(dx, dy);
      const isMark = (d <= outerR && d >= innerR) || d <= dotR;
      const px = rowOff + 1 + x * 4;
      const rgb = isMark ? ring : bg;
      raw[px] = rgb[0];
      raw[px + 1] = rgb[1];
      raw[px + 2] = rgb[2];
      raw[px + 3] = alpha;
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

  const png = Buffer.concat([
    PNG_SIG,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 6 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  if (cache.size > 64) cache.delete(cache.keys().next().value!);
  cache.set(key, png);
  return png;
}
