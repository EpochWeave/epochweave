import { Orientation, Transformer } from '@napi-rs/image';
import { describe, expect, it } from 'vitest';
import { prepareImage } from '../../src/infrastructure/images';

const picture = (width: number, height: number): Transformer =>
  Transformer.fromRgbaPixels(new Uint8Array(width * height * 4).fill(120), width, height);

/** A JPEG with a camera's EXIF block: turned a quarter, taken at 1°17' S 36°49' E. */
function withLocation(jpeg: Uint8Array): Uint8Array {
  const tiff = Buffer.alloc(200);
  tiff.write('Exif\0\0MM\0*', 0, 'latin1');
  const base = 6;
  const entry = (at: number, tag: number, type: number, count: number, value: number): void => {
    tiff.writeUInt16BE(tag, at);
    tiff.writeUInt16BE(type, at + 2);
    tiff.writeUInt32BE(count, at + 4);
    if (type === 3) tiff.writeUInt16BE(value, at + 8);
    else tiff.writeUInt32BE(value, at + 8);
  };
  tiff.writeUInt32BE(8, base + 4);
  tiff.writeUInt16BE(2, base + 8);
  entry(base + 10, 0x0112, 3, 1, 6);
  entry(base + 22, 0x8825, 4, 1, 40);
  tiff.writeUInt16BE(1, base + 40);
  entry(base + 42, 0x0002, 5, 3, 60);
  [1, 1, 17, 1, 0, 1].forEach((n, i) => tiff.writeUInt32BE(n, base + 60 + i * 4));
  const header = Buffer.from([0xff, 0xe1, 0, tiff.length + 2]);
  return Buffer.concat([jpeg.subarray(0, 2), header, tiff, jpeg.subarray(2)]);
}

describe('pictures', () => {
  it('come out upright, without where they were taken, with a small preview', async () => {
    const photo = withLocation(await picture(1200, 800).jpeg(80));
    expect((await new Transformer(photo).metadata(true)).orientation).toBe(Orientation.Rotate90Cw);
    expect(Buffer.from(photo).includes('Exif')).toBe(true);

    const { original, preview } = await prepareImage(photo, 'image/jpeg');
    expect(await new Transformer(original).metadata(true)).toMatchObject({ format: 'jpeg', width: 800, height: 1200 });
    expect(Buffer.from(original).includes('Exif')).toBe(false);
    expect(await new Transformer(preview).metadata()).toMatchObject({ format: 'webp', width: 320, height: 480 });
  });

  it('keep their format, and a small one is not enlarged', async () => {
    const png = await prepareImage(await picture(60, 40).png(), 'image/png');
    expect(await new Transformer(png.original).metadata()).toMatchObject({ format: 'png', width: 60 });
    expect(await new Transformer(png.preview).metadata()).toMatchObject({ width: 60, height: 40 });
    const webp = await prepareImage(await picture(60, 40).webp(80), 'image/webp');
    expect((await new Transformer(webp.original).metadata()).format).toBe('webp');
  });

  it('are refused when damaged or enormous', async () => {
    const good = await picture(300, 300).jpeg(80);
    await expect(prepareImage(good.subarray(0, 200), 'image/jpeg')).rejects.toThrow('cannot be read');
    await expect(prepareImage(await picture(8000, 5100).png(), 'image/png')).rejects.toThrow('40 megapixels');
  });
});
