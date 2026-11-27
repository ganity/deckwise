import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { GlobalFonts } from '@napi-rs/canvas';
import { createRequire } from 'node:module';
import { importPptxFromBuffer } from '../lib/import/pptx/import-pptx-from-buffer';
import JSZip from 'jszip';
import { assertPptxZipWithinLimits } from '../lib/import/pptx/pptx-zip-package';
import { PptxImportAssetRegistry } from '../lib/import/pptx/pptx-import-asset-registry';
import { exportSavedSourceIdentity } from '../lib/import/pptx/saved-source-identity';
import { openPptxFilePackage } from './pptx-file-package';

// Local pilot worker limits; the server byte API keeps its existing defaults.
const MAX_BUFFERED_INPUT_BYTES = 100 * 1024 * 1024;
const MAX_INPUT_BYTES = 1024 * 1024 * 1024;
const MAX_EXPANDED_BYTES = 256 * 1024 * 1024;
const MAX_OUTPUT_BYTES = 256 * 1024 * 1024;
const MAX_LARGE_OUTPUT_BYTES = 2 * 1024 * 1024 * 1024;
const MAX_PAGES = 100;
const [input, output, ...extra] = process.argv.slice(2);
if (!input || !output || extra.length || !path.isAbsolute(input) || !path.isAbsolute(output)) {
  throw new Error('Usage: pptx-worker.mjs <absolute-input.pptx> <new-absolute-output-directory>');
}
if (path.extname(input).toLowerCase() !== '.pptx') throw new Error('PPTX input required');

await mkdir(output);
try {
  // Keep the byte entry independent of network fetching.
  globalThis.fetch = async () => {
    throw new Error('Network access is disabled in the local PPTX worker');
  };
  const metadata = await stat(input);
  if (!metadata.isFile() || metadata.size > MAX_INPUT_BYTES) {
    throw new Error('ZIP_LIMIT_EXCEEDED: Invalid or oversized PPTX input');
  }
  const started = performance.now();
  const large = metadata.size > MAX_BUFFERED_INPUT_BYTES;
  const outputLimit = large ? MAX_LARGE_OUTPUT_BYTES : MAX_OUTPUT_BYTES;
  const assets = new PptxImportAssetRegistry(
    'local',
    path.join(output, 'assets'),
    outputLimit,
  );
  const archive = large ? await openPptxFilePackage(input, outputLimit, MAX_PAGES) : undefined;
  const sourceHash = createHash('sha256');
  const extractedMedia = new Map<string, Promise<string>>();
  const ir = await (async () => {
    try {
      let arrayBuffer: ArrayBuffer;
      if (archive) {
        arrayBuffer = archive.bytes;
        for await (const chunk of createReadStream(input)) sourceHash.update(chunk);
      } else {
        const bytes = await readFile(input);
        if (bytes.length > MAX_BUFFERED_INPUT_BYTES)
          throw new Error('PPTX_INPUT_LIMIT: Source grew beyond the buffered input limit');
        const zip = await JSZip.loadAsync(bytes);
        assertPptxZipWithinLimits(zip, MAX_EXPANDED_BYTES);
        if (Object.keys(zip.files).filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name)).length > MAX_PAGES)
          throw new Error('PPTX_PAGE_LIMIT: Local parsing supports at most 100 pages');
        sourceHash.update(bytes);
        arrayBuffer = new Uint8Array(bytes).buffer;
      }
      const slides = await importPptxFromBuffer({
        arrayBuffer,
        fileName: path.basename(input),
        narrationMode: 'original',
        assetSink: assets,
        ...(archive && {
          readEmbeddedImage: archive.readImage,
          async resolveEmbeddedMedia(sourceKey, assetType, mimeType, ext) {
            const entry = archive.media.get(sourceKey);
            if (!entry) return undefined;
            const task = assets.registerMediaStream({
              sourceKey, assetType, mimeType, ext,
              bytes: entry.uncompressedSize, stream: () => archive.read(entry),
            });
            extractedMedia.set(sourceKey, task);
            return task;
          },
        }),
      });
      // The slide parser can recover from an individual element error.
      await Promise.all(extractedMedia.values());
      return slides;
    } finally {
      archive?.close();
    }
  })();
  // Parser fallbacks may catch individual asset errors; a budget failure remains fatal.
  assets.assertWithinBudget();
  if (ir.pages.length > MAX_PAGES)
    throw new Error('PPTX_PAGE_LIMIT: Worker result exceeds 100 pages');
  const fontPath = createRequire(import.meta.url).resolve(
    '@fontsource/abeezee/files/abeezee-latin-400-normal.woff',
  );
  if (!GlobalFonts.registerFromPath(fontPath, 'W024 packaged measurement font')) {
    throw new Error('Packaged measurement font could not be registered');
  }
  const irJson = JSON.stringify(ir);
  const assetFiles = await readdir(path.join(output, 'assets')).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    },
  );
  const sourceSha256 = sourceHash.digest('hex');
  const identity = await exportSavedSourceIdentity(sourceSha256, ir, async (reference) => {
    const match = /^import-asset:local:((?:image|audio|video)_[a-f0-9]{20})$/.exec(reference);
    const files = match
      ? assetFiles.filter((file) => file.startsWith(`${match[1]}.`) && !file.endsWith('.json'))
      : [];
    if (files.length !== 1) throw new Error('IDENTITY_ASSET_MISSING_OR_AMBIGUOUS');
    return createReadStream(path.join(output, 'assets', files[0]));
  });
  const identityJson = JSON.stringify(identity);
  let outputBytes = Buffer.byteLength(irJson) + Buffer.byteLength(identityJson);
  for (const file of assetFiles) {
    outputBytes += (await stat(path.join(output, 'assets', file))).size;
  }
  // Reserve the Host's maximum report size as well as IR and asset bytes.
  if (outputBytes + 128 * 1024 > outputLimit)
    throw new Error('PPTX_OUTPUT_LIMIT: Worker result exceeds the local output limit');
  await writeFile(path.join(output, 'slide-ir.json'), irJson);
  await writeFile(path.join(output, 'identity.json'), identityJson);
  await writeFile(
    path.join(output, 'result.json'),
    JSON.stringify({
      status: 'PARSED',
      sourceSha256,
      identitySchemaVersion: identity.schemaVersion,
      identitySha256: createHash('sha256').update(identityJson).digest('hex'),
      elapsedMs: Math.round(performance.now() - started),
      maxRssKiB: process.resourceUsage().maxRSS,
      runtime: process.versions,
      packagedMeasurementFontLoaded: GlobalFonts.has('W024 packaged measurement font'),
      visualFidelity: 'NOT_RUN',
      deckwiseIntegration: 'NOT_IMPLEMENTED',
    }),
  );
} catch (error) {
  await rm(output, { recursive: true, force: true });
  throw error;
}
