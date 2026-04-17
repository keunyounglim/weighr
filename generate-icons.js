// node generate-icons.js — 외부 라이브러리 없음 (순수 Node.js)
// PNG 바이너리를 직접 생성합니다

const fs   = require('fs');
const path = require('path');
const zlib = require('zlib');

// ── 간단한 PNG 인코더 ─────────────────────────────────
function writePNG(width, height, getPixel) {
  // RGBA 픽셀 배열 생성
  const rows = [];
  for (let y = 0; y < height; y++) {
    const row = Buffer.alloc(width * 4);
    for (let x = 0; x < width; x++) {
      const [r, g, b, a] = getPixel(x, y, width, height);
      row[x * 4]     = r;
      row[x * 4 + 1] = g;
      row[x * 4 + 2] = b;
      row[x * 4 + 3] = Math.round(a * 255);
    }
    rows.push(row);
  }

  // 필터 바이트(0 = None) + 각 행
  const rawData = Buffer.concat(rows.flatMap((r) => [Buffer.from([0]), r]));
  const compressed = zlib.deflateSync(rawData, { level: 9 });

  const chunks = [];

  // PNG 시그니처
  chunks.push(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));

  // IHDR
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width,  0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8]  = 8;  // bit depth
  ihdr[9]  = 6;  // RGBA
  ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  chunks.push(pngChunk('IHDR', ihdr));

  // IDAT
  chunks.push(pngChunk('IDAT', compressed));

  // IEND
  chunks.push(pngChunk('IEND', Buffer.alloc(0)));

  return Buffer.concat(chunks);
}

function pngChunk(type, data) {
  const len  = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeB = Buffer.from(type, 'ascii');
  const crc   = crc32(Buffer.concat([typeB, data]));
  const crcB  = Buffer.alloc(4);
  crcB.writeUInt32BE(crc >>> 0, 0);
  return Buffer.concat([len, typeB, data, crcB]);
}

// CRC-32
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF);
}

// ── 아이콘 픽셀 생성 ─────────────────────────────────
function lerp(a, b, t) { return a + (b - a) * t; }

function inRoundRect(x, y, rx, ry, rw, rh, r) {
  // 둥근 직사각형 안에 있는지 (rx,ry = 좌상단, rw,rh = 크기, r = 반지름)
  const clampX = Math.max(rx + r, Math.min(x, rx + rw - r));
  const clampY = Math.max(ry + r, Math.min(y, ry + rh - r));
  return Math.hypot(x - clampX, y - clampY) <= r;
}

function getPixel(px, py, W, H) {
  const s = W;
  // 안티앨리어싱: 픽셀당 4x4 슈퍼샘플
  const SAMPLES = 4;
  let r = 0, g = 0, b = 0, a = 0;

  for (let sy = 0; sy < SAMPLES; sy++) {
    for (let sx = 0; sx < SAMPLES; sx++) {
      const x = px + (sx + 0.5) / SAMPLES;
      const y = py + (sy + 0.5) / SAMPLES;
      const [sr, sg, sb, sa] = samplePixel(x, y, s);
      r += sr; g += sg; b += sb; a += sa;
    }
  }
  const n = SAMPLES * SAMPLES;
  return [r/n, g/n, b/n, a/n];
}

function samplePixel(x, y, s) {
  // 배경: 진한 다크 라운드 사각형 (#111111)
  const bgR = s * 0.22;
  if (!inRoundRect(x, y, 0, 0, s, s, bgR)) return [0, 0, 0, 0]; // 투명
  const bgColor = [17, 17, 17]; // #111111

  // 카드 공통 크기
  const gap   = s * 0.06;
  const cardW = s * 0.46;
  const cardH = s * 0.54;
  const cardR = s * 0.08;

  // 뒤 카드 — 오른쪽 위 (#444)
  const bx = s * 0.50 - cardW / 2 + gap * 2.2;
  const by = s * 0.50 - cardH / 2 - gap * 1.4;
  if (inRoundRect(x, y, bx, by, cardW, cardH, cardR)) return [68, 68, 68, 1];

  // 앞 카드 — 왼쪽 아래 (흰색)
  const ax = s * 0.50 - cardW / 2 - gap * 1.6;
  const ay = s * 0.50 - cardH / 2 + gap * 1.4;
  if (inRoundRect(x, y, ax, ay, cardW, cardH, cardR)) {
    // 카드 안 텍스트 줄 (어두운색)
    if (s >= 48) {
      const lw = Math.max(1, s * 0.035);
      const ly1 = ay + cardH * 0.32;
      const ly2 = ay + cardH * 0.52;
      const lx1 = ax + cardW * 0.16;
      const lx2 = ax + cardW * 0.82;
      const lx2b = ax + cardW * 0.56;
      if (Math.abs(y - ly1) <= lw && x >= lx1 && x <= lx2)  return [17, 17, 17, 0.6];
      if (Math.abs(y - ly2) <= lw && x >= lx1 && x <= lx2b) return [17, 17, 17, 0.4];
    }
    return [255, 255, 255, 1]; // 앞 카드: 흰색
  }

  return [...bgColor, 1]; // 나머지 배경
}

// ── 생성 실행 ─────────────────────────────────────────
const sizes = [16, 48, 128];
const outDir = path.join(__dirname, 'icons');

sizes.forEach((size) => {
  const png = writePNG(size, size, (x, y) => getPixel(x, y, size, size));
  const outPath = path.join(outDir, `${size}.png`);
  fs.writeFileSync(outPath, png);
  console.log(`✓ icons/${size}.png (${size}×${size})`);
});

console.log('\n완료. Chrome 확장 프로그램을 다시 로드하세요.');
