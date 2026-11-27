import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import JSZip from 'jszip';
import sharp from 'sharp';
import { expect, it } from 'vitest';
import type { SlideIR } from '../../../lib/import/types';

it('imports over 128 MiB of slide images and keeps the original image bytes', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'deckwise-pptx-large-images-'));
  try {
    const fixture = await readFile('tests/fixtures/office-image-crop-b20/candidate.pptx');
    const zip = await JSZip.loadAsync(fixture);
    const [imageFile] = zip.file(/^ppt\/media\/.*-1\.png$/);
    const original = await sharp({
      create: { width: 6900, height: 6900, channels: 3, background: '#15588a' },
    }).png({ compressionLevel: 0 }).toBuffer();
    expect(original.byteLength).toBeGreaterThan(128 * 1024 * 1024);
    const expected = createHash('sha256').update(original).digest('hex');
    zip.file(imageFile.name, original);
    const source = path.join(directory, 'source.pptx');
    await pipeline(zip.generateNodeStream({ streamFiles: true }), createWriteStream(source));

    const worker = path.resolve(process.env.DECKWISE_NATIVE_WORKER_DIRECTORY ?? 'dist');
    const output = path.join(directory, 'output');
    await promisify(execFile)(process.execPath, [path.join(worker, 'pptx-worker.mjs'), source, output], {
      timeout: 30_000,
    });
    const result = JSON.parse(await readFile(path.join(output, 'result.json'), 'utf8'));
    expect(result.status).toBe('PARSED');
    expect(result.maxRssKiB).toBeLessThan(1024 * 1024);
    const ir: SlideIR = JSON.parse(await readFile(path.join(output, 'slide-ir.json'), 'utf8'));
    expect(ir.pages).toHaveLength(3);
    const assets = path.join(output, 'assets');
    const matchingId = `image_${createHash('sha1').update(original).digest('hex').slice(0, 20)}`;
    expect(ir.pages[1]?.elements.some((element) => element.src === `import-asset:local:${matchingId}`)).toBe(true);
    const actual = createHash('sha256');
    for await (const chunk of createReadStream(path.join(assets, `${matchingId}.png`))) actual.update(chunk);
    expect(actual.digest('hex')).toBe(expected);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}, 45_000);
