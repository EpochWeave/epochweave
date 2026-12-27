import { ResizeFit, Transformer } from '@napi-rs/image';
import { DomainError } from '@ew/shared/utils';
import { MAX_IMAGE_PIXELS, PREVIEW_PIXELS } from '../domain/limits';

export interface PreparedImage {
  /** Upright, in its own format, with nothing but the picture. */
  readonly original: Uint8Array;
  readonly preview: Uint8Array;
}

export const PREVIEW_TYPE = 'image/webp';
const JPEG_QUALITY = 90;
const WEBP_QUALITY = 90;
const PREVIEW_QUALITY = 75;

/**
 * Decode an image and write it again (ADR 0046): turned upright, without location or any other
 * metadata, and a small preview. The work runs on the library's own threads.
 */
export async function prepareImage(bytes: Uint8Array, type: string): Promise<PreparedImage> {
  try {
    const { width, height } = await new Transformer(bytes).metadata();
    if (width * height > MAX_IMAGE_PIXELS)
      throw new DomainError('VALIDATION_FAILED', `A picture may have at most ${String(MAX_IMAGE_PIXELS / 1_000_000)} megapixels`);
    const upright = (): Transformer => new Transformer(bytes).rotate();
    const original =
      type === 'image/png'
        ? await upright().png()
        : type === 'image/webp'
          ? await upright().webp(WEBP_QUALITY)
          : await upright().jpeg(JPEG_QUALITY);
    const small = upright();
    if (Math.max(width, height) > PREVIEW_PIXELS) small.resize({ width: PREVIEW_PIXELS, height: PREVIEW_PIXELS, fit: ResizeFit.Inside });
    return { original, preview: await small.webp(PREVIEW_QUALITY) };
  } catch (e) {
    if (e instanceof DomainError) throw e;
    throw new DomainError('VALIDATION_FAILED', 'This picture cannot be read; it may be damaged');
  }
}
