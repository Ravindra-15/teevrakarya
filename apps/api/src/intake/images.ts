import type { ALLOWED_UPLOAD_TYPES } from '@teevrakarya/shared';
import sharp from 'sharp';

// Decoded images are not cached between requests: uploads are one-off and memory is scarce.
sharp.cache(false);

export type AllowedImageType = (typeof ALLOWED_UPLOAD_TYPES)[number];

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * Identifies PNG, JPEG and WebP from their first bytes. The browser's label and the file name
 * are ignored, so SVG, HTML, PDF or scripts renamed to .png are rejected here.
 */
export function sniffImageType(data: Buffer): AllowedImageType | null {
  if (data.length >= 8 && data.subarray(0, 8).equals(PNG_SIGNATURE)) return 'image/png';
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    data.length >= 12 &&
    data.toString('latin1', 0, 4) === 'RIFF' &&
    data.toString('latin1', 8, 12) === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

/** Longest side kept after resizing: sharp enough to read text in a screenshot. */
export const MAX_IMAGE_SIDE = 2400;
/** About 50 megapixels. Larger images are refused before decoding (decompression bombs). */
const MAX_INPUT_PIXELS = 50_000_000;

export interface NormalizedImage {
  data: Buffer;
  mimeType: 'image/webp';
  width: number;
  height: number;
  bytes: number;
}

/**
 * Re-encodes an upload: turns it upright using its EXIF orientation, drops every bit of
 * metadata (GPS location, camera, author), shrinks it to at most 2400 px and saves it as WebP.
 * Re-encoding also defuses files that are an image and something else at once (polyglots).
 * Throws if the bytes are not a readable image.
 */
export async function normalizeImage(data: Buffer): Promise<NormalizedImage> {
  const { data: output, info } = await sharp(data, {
    limitInputPixels: MAX_INPUT_PIXELS,
    failOn: 'error',
  })
    .rotate()
    .resize({
      width: MAX_IMAGE_SIDE,
      height: MAX_IMAGE_SIDE,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .webp({ quality: 85 })
    .toBuffer({ resolveWithObject: true });
  return {
    data: output,
    mimeType: 'image/webp',
    width: info.width,
    height: info.height,
    bytes: info.size,
  };
}

/** Grey, contrast-stretched PNG for OCR; small screenshots are doubled so text is readable. */
export async function toOcrImage(data: Buffer): Promise<Buffer> {
  const image = sharp(data, { limitInputPixels: MAX_INPUT_PIXELS });
  const { width = 0 } = await image.metadata();
  const pipeline =
    width > 0 && width < 1_200
      ? image.resize({ width: Math.min(width * 2, MAX_IMAGE_SIDE) })
      : image;
  return pipeline.grayscale().normalise().png().toBuffer();
}
