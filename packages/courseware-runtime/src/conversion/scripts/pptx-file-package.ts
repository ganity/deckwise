import { buffer } from 'node:stream/consumers';
import { crc32 } from 'node:zlib';
import JSZip from 'jszip';
import { openPromise, type Entry } from 'yauzl';
import {
  buildSlimImagePlaceholder,
  collectEmbeddedParserImageTargets,
  guessMimeTypeFromPath,
} from '../lib/import/pptx/import-pptx-from-buffer';

const MAX_ENTRIES = 5_000;
const MAX_CUSTOM_XML_BYTES = 128 * 1024 * 1024;

export async function validatePptxFile(input: string): Promise<void> {
  const archive = await openPromise(input, { autoClose: false, strictFileNames: true });
  try {
    if (archive.entryCount > MAX_ENTRIES) throw new Error('ZIP_LIMIT_EXCEEDED: Too many PPTX entries');
    const required = new Set(['[Content_Types].xml', 'ppt/presentation.xml']);
    for await (const entry of archive.eachEntry()) required.delete(entry.fileName);
    if (required.size) throw new Error('Invalid PPTX document package');
  } finally {
    archive.close();
  }
}

export async function readPptxCustomXml(input: string): Promise<JSZip> {
  const archive = await openPromise(input, { autoClose: false, strictFileNames: true });
  const xml = new JSZip();
  try {
    if (archive.entryCount > MAX_ENTRIES) throw new Error('ZIP_LIMIT_EXCEEDED: Too many PPTX entries');
    let size = 0;
    for await (const entry of archive.eachEntry()) {
      if (!/^customXml\/[^/]+\.xml$/.test(entry.fileName)) continue;
      size += entry.uncompressedSize;
      if (xml.file(entry.fileName) || entry.uncompressedSize > 80 * 1024 * 1024 || size > MAX_CUSTOM_XML_BYTES) {
        throw new Error('ZIP_LIMIT_EXCEEDED: Invalid PPTX custom XML');
      }
      const bytes = await buffer(await archive.openReadStreamPromise(entry));
      if (crc32(bytes) !== entry.crc32) throw new Error('ZIP_UNSAFE_ENTRY: PPTX entry checksum mismatch');
      xml.file(entry.fileName, bytes, { createFolders: false });
    }
    return JSZip.loadAsync(await xml.generateAsync({ type: 'nodebuffer' }));
  } finally {
    archive.close();
  }
}

export async function openPptxFilePackage(input: string, maxBytes: number, maxPages: number) {
  const archive = await openPromise(input, { autoClose: false, strictFileNames: true });
  const structure = new JSZip();
  const media = new Map<string, Entry>();
  const images = new Map<string, Entry>();
  async function* read(entry: Entry) {
    let checksum = 0;
    for await (const chunk of await archive.openReadStreamPromise(entry)) {
      checksum = crc32(chunk, checksum);
      yield chunk as Buffer;
    }
    if (checksum !== entry.crc32) throw new Error('ZIP_UNSAFE_ENTRY: PPTX entry checksum mismatch');
  }

  try {
    if (archive.entryCount > MAX_ENTRIES) throw new Error('ZIP_LIMIT_EXCEEDED: Too many PPTX entries');
    const entries = new Set<string>();
    let expandedBytes = 0;
    let pages = 0;
    for await (const entry of archive.eachEntry()) {
      const { fileName, uncompressedSize, compressedSize } = entry;
      if (entries.has(fileName) || fileName.includes('\0')) {
        throw new Error('ZIP_UNSAFE_ENTRY: Duplicate or invalid PPTX entry');
      }
      entries.add(fileName);
      if (fileName.endsWith('/')) continue;
      expandedBytes += uncompressedSize;
      if (expandedBytes > maxBytes ||
          (uncompressedSize > 0 && (compressedSize === 0 || uncompressedSize / compressedSize > 200))) {
        throw new Error('ZIP_LIMIT_EXCEEDED: PPTX entry expansion exceeds the limit');
      }
      if (/^ppt\/slides\/slide\d+\.xml$/i.test(fileName) && ++pages > maxPages) {
        throw new Error('PPTX_PAGE_LIMIT: Local parsing supports at most 100 pages');
      }
      const mimeType = guessMimeTypeFromPath(fileName);
      if (mimeType.startsWith('video/') || mimeType.startsWith('audio/')) {
        media.set(fileName, entry);
        structure.file(fileName, new Uint8Array([0]), { createFolders: false });
      } else if (mimeType.startsWith('image/')) {
        images.set(fileName, entry);
      } else {
        structure.file(fileName, await buffer(read(entry)), { createFolders: false });
      }
    }
    const slimmedImages = new Set(await collectEmbeddedParserImageTargets(structure));
    for (const [fileName, entry] of images) {
      if (!slimmedImages.has(fileName)) {
        structure.file(fileName, await buffer(read(entry)), { createFolders: false });
        images.delete(fileName);
        continue;
      }
      // Retain the checksum check even for images the parser never loads.
      for await (const _ of read(entry)) { /* drain */ }
      structure.file(fileName, buildSlimImagePlaceholder(fileName) ?? new Uint8Array([0]), { createFolders: false });
    }
    return {
      bytes: await structure.generateAsync({ type: 'arraybuffer' }),
      media,
      read,
      async readImage(fileName: string) {
        const entry = images.get(fileName);
        return entry ? buffer(read(entry)) : undefined;
      },
      close: () => archive.close(),
    };
  } catch (error) {
    archive.close();
    throw error;
  }
}
