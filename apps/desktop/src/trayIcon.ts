import zlib from 'node:zlib';
import { nativeImage, NativeImage } from 'electron';

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

/**
 * 纯内存生成 32x32 护眼眼睛样式 PNG 图标（无外部依赖，不同状态自动换色）
 */
export function createTrayIcon(phase: string): NativeImage {
  const size = 32;
  const rgba = Buffer.alloc(size * size * 4);

  const colors: Record<string, [number, number, number]> = {
    ACTIVE: [42, 106, 76],     // MD3 Sage Green
    RESTING: [60, 100, 114],   // Calm Teal
    BREAK_DUE: [204, 75, 55],  // Attention Coral
    SNOOZED: [180, 120, 30],   // Warm Amber
    PAUSED: [110, 120, 115],   // Muted Slate
    IDLE: [90, 112, 98],       // Soft Sage Slate
    IN_GAME: [103, 80, 164],   // Calm Game Lavender
  };

  const [bgR, bgG, bgB] = colors[phase] ?? colors.ACTIVE;
  const cx = size / 2;
  const cy = size / 2;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const dx = x + 0.5 - cx;
      const dy = y + 0.5 - cy;
      const dist = Math.sqrt(dx * dx + dy * dy);

      if (dist > 14.5) {
        rgba[idx + 3] = 0;
        continue;
      }

      // 杏仁形眼白轮廓
      const eyeY = dy / 6.2;
      const eyeX = dx / 10.5;
      const inEye = eyeX * eyeX + eyeY * eyeY <= 1.0;

      // 瞳孔
      const inIris = dist <= 4.3;
      const inPupil = dist <= 2.0;

      if (inPupil) {
        rgba[idx] = 174;
        rgba[idx + 1] = 242;
        rgba[idx + 2] = 203;
        rgba[idx + 3] = 255;
      } else if (inIris) {
        rgba[idx] = bgR;
        rgba[idx + 1] = bgG;
        rgba[idx + 2] = bgB;
        rgba[idx + 3] = 255;
      } else if (inEye) {
        rgba[idx] = 246;
        rgba[idx + 1] = 251;
        rgba[idx + 2] = 244;
        rgba[idx + 3] = 255;
      } else {
        rgba[idx] = bgR;
        rgba[idx + 1] = bgG;
        rgba[idx + 2] = bgB;
        rgba[idx + 3] = 255;
      }
    }
  }

  const stride = size * 4 + 1;
  const raw = Buffer.alloc(stride * size);
  for (let y = 0; y < size; y++) {
    raw[y * stride] = 0; // filter none
    rgba.copy(raw, y * stride + 1, y * size * 4, (y + 1) * size * 4);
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
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);

  return nativeImage.createFromBuffer(png);
}
