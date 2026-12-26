/* Pure browser- & Node-compatible ZIP reader/extractor (zero external dependencies).
   Uses File.slice() + End-of-Central-Directory / Central Directory parsing + built-in DecompressionStream('deflate-raw')
   so large .zip archives never load fully into RAM and every photo/video streams out live one by one. */
import { MAX_UPLOAD_BYTES } from './mediaPolicy.mjs';

const EOCD_SIG = 0x06054b50;
const ZIP64_LOCATOR_SIG = 0x07064b50;
const ZIP64_EOCD_SIG = 0x06064b50;
const CD_SIG = 0x02014b50;
const LFH_SIG = 0x04034b50;

const MAX_EOCD_SEARCH = 65536 + 22;
const U32_MAX = 0xffffffff;
const U16_MAX = 0xffff;

const IMAGE_MIME_BY_EXT = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  heic: 'image/heic',
  heif: 'image/heif',
  bmp: 'image/bmp',
  tif: 'image/tiff',
  tiff: 'image/tiff',
};

const VIDEO_MIME_BY_EXT = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
  '3gp': 'video/3gpp',
  avi: 'video/x-msvideo',
};

const ALL_MEDIA_EXTS = { ...IMAGE_MIME_BY_EXT, ...VIDEO_MIME_BY_EXT };
const JUNK_NAMES = new Set(['.ds_store', 'thumbs.db', 'desktop.ini', 'icon\r']);

export function getExt(name) {
  const s = String(name || '').toLowerCase();
  const dot = s.lastIndexOf('.');
  if (dot < 0 || dot === s.length - 1) return '';
  return s.slice(dot + 1);
}

export function isZipFile(file) {
  if (!file) return false;
  const name = String(file.name || '').toLowerCase();
  const type = String(file.type || '').toLowerCase();
  return (
    name.endsWith('.zip')
    || type === 'application/zip'
    || type === 'application/x-zip-compressed'
    || type === 'multipart/x-zip'
  );
}

export function mimeFromMediaName(name) {
  const ext = getExt(name);
  return ALL_MEDIA_EXTS[ext] || '';
}

export function isMediaEntryName(rawPath) {
  const normalized = String(rawPath || '').replace(/\\/g, '/').trim();
  if (!normalized || normalized.endsWith('/')) return false;
  const parts = normalized.split('/').filter(Boolean);
  if (!parts.length) return false;
  if (parts.some((p) => p === '__MACOSX')) return false;
  const base = parts[parts.length - 1];
  const lower = base.toLowerCase();
  if (JUNK_NAMES.has(lower) || base.startsWith('._')) return false;
  return Boolean(ALL_MEDIA_EXTS[getExt(base)]);
}

export function safeEntryFilename(rawPath, usedNames = new Set()) {
  const normalized = String(rawPath || '').replace(/\\/g, '/').trim();
  const parts = normalized.split('/').filter((p) => p && p !== '.' && p !== '..');
  const rawBase = parts[parts.length - 1] || 'media.bin';
  const cleaned = rawBase.replace(/[\u0000-\u001f<>:"|?*]/g, '_').trim() || 'media.bin';

  if (!usedNames.has(cleaned.toLowerCase())) {
    usedNames.add(cleaned.toLowerCase());
    return cleaned;
  }

  const dot = cleaned.lastIndexOf('.');
  const stem = dot > 0 ? cleaned.slice(0, dot) : cleaned;
  const ext = dot > 0 ? cleaned.slice(dot) : '';
  for (let i = 2; i < 10000; i += 1) {
    const candidate = `${stem} (${i})${ext}`;
    if (!usedNames.has(candidate.toLowerCase())) {
      usedNames.add(candidate.toLowerCase());
      return candidate;
    }
  }
  const fallback = `${stem}-${Date.now()}${ext}`;
  usedNames.add(fallback.toLowerCase());
  return fallback;
}

export function dosToTimestamp(dosDate, dosTime) {
  const day = dosDate & 0x1f;
  const month = (dosDate >> 5) & 0x0f;
  const year = ((dosDate >> 9) & 0x7f) + 1980;
  const sec = (dosTime & 0x1f) * 2;
  const min = (dosTime >> 5) & 0x3f;
  const hour = (dosTime >> 11) & 0x1f;
  if (month < 1 || month > 12 || day < 1 || day > 31) return Date.now();
  const ms = new Date(year, month - 1, day, hour, min, sec).getTime();
  return Number.isFinite(ms) ? ms : Date.now();
}

function readU64(view, offset) {
  const lo = view.getUint32(offset, true);
  const hi = view.getUint32(offset + 4, true);
  return hi * 4294967296 + lo;
}

function decodeName(bytes, utf8Flag) {
  try {
    return new TextDecoder(utf8Flag ? 'utf-8' : 'utf-8', { fatal: false }).decode(bytes);
  } catch {
    return String.fromCharCode(...bytes);
  }
}

function parseZip64Extra(extraBytes, entry) {
  const dv = new DataView(extraBytes.buffer, extraBytes.byteOffset, extraBytes.byteLength);
  let pos = 0;
  while (pos + 4 <= extraBytes.byteLength) {
    const headerId = dv.getUint16(pos, true);
    const dataSize = dv.getUint16(pos + 2, true);
    pos += 4;
    if (pos + dataSize > extraBytes.byteLength) break;
    if (headerId === 0x0001) {
      let ep = pos;
      if (entry.uncompressedSize === U32_MAX && ep + 8 <= pos + dataSize) {
        entry.uncompressedSize = readU64(dv, ep);
        ep += 8;
      }
      if (entry.compressedSize === U32_MAX && ep + 8 <= pos + dataSize) {
        entry.compressedSize = readU64(dv, ep);
        ep += 8;
      }
      if (entry.localHeaderOffset === U32_MAX && ep + 8 <= pos + dataSize) {
        entry.localHeaderOffset = readU64(dv, ep);
      }
      break;
    }
    pos += dataSize;
  }
}

export async function readZipDirectory(blob) {
  const fileSize = Number(blob?.size) || 0;
  if (fileSize < 22) throw new Error('This file is too small to be a valid ZIP archive.');

  const tailLen = Math.min(fileSize, MAX_EOCD_SEARCH);
  const tailStart = fileSize - tailLen;
  const tailBuf = await blob.slice(tailStart, fileSize).arrayBuffer();
  const tailView = new DataView(tailBuf);

  let eocdPos = -1;
  for (let i = tailLen - 22; i >= 0; i -= 1) {
    if (tailView.getUint32(i, true) === EOCD_SIG) {
      const commentLen = tailView.getUint16(i + 20, true);
      if (i + 22 + commentLen <= tailLen) {
        eocdPos = i;
        break;
      }
    }
  }
  if (eocdPos < 0) throw new Error('Could not read this ZIP archive (invalid or incomplete file).');

  let entryCount = tailView.getUint16(eocdPos + 10, true);
  let cdSize = tailView.getUint32(eocdPos + 12, true);
  let cdOffset = tailView.getUint32(eocdPos + 16, true);

  // Support ZIP64 archives (>4 GB or >65k entries)
  if ((entryCount === U16_MAX || cdSize === U32_MAX || cdOffset === U32_MAX) && eocdPos >= 20) {
    const locPos = eocdPos - 20;
    if (tailView.getUint32(locPos, true) === ZIP64_LOCATOR_SIG) {
      const zip64Offset = readU64(tailView, locPos + 8);
      if (zip64Offset + 56 <= fileSize) {
        const zBuf = await blob.slice(zip64Offset, zip64Offset + 56).arrayBuffer();
        const zView = new DataView(zBuf);
        if (zView.getUint32(0, true) === ZIP64_EOCD_SIG) {
          entryCount = readU64(zView, 32);
          cdSize = readU64(zView, 40);
          cdOffset = readU64(zView, 48);
        }
      }
    }
  }

  if (cdOffset + cdSize > fileSize || cdSize === 0) {
    if (entryCount === 0) return [];
    throw new Error('ZIP directory header is corrupted or truncated.');
  }
  if (cdSize > 128 * 1024 * 1024) {
    throw new Error('ZIP directory is too large to extract in the browser.');
  }

  const cdBuf = await blob.slice(cdOffset, cdOffset + cdSize).arrayBuffer();
  const cdBytes = new Uint8Array(cdBuf);
  const cdView = new DataView(cdBuf);

  const entries = [];
  let pos = 0;
  for (let i = 0; i < entryCount && pos + 46 <= cdBytes.byteLength; i += 1) {
    if (cdView.getUint32(pos, true) !== CD_SIG) break;
    const flags = cdView.getUint16(pos + 8, true);
    const method = cdView.getUint16(pos + 10, true);
    const modTime = cdView.getUint16(pos + 12, true);
    const modDate = cdView.getUint16(pos + 14, true);
    const compressedSize = cdView.getUint32(pos + 20, true);
    const uncompressedSize = cdView.getUint32(pos + 24, true);
    const nameLen = cdView.getUint16(pos + 28, true);
    const extraLen = cdView.getUint16(pos + 30, true);
    const commentLen = cdView.getUint16(pos + 32, true);
    const localHeaderOffset = cdView.getUint32(pos + 42, true);

    const nameStart = pos + 46;
    const extraStart = nameStart + nameLen;
    const nextPos = extraStart + extraLen + commentLen;
    if (nextPos > cdBytes.byteLength) break;

    const name = decodeName(cdBytes.subarray(nameStart, extraStart), Boolean(flags & 0x0800));
    const entry = {
      rawName: name,
      encrypted: Boolean(flags & 0x0001),
      method,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
      lastModified: dosToTimestamp(modDate, modTime),
    };
    if (extraLen > 0 && (compressedSize === U32_MAX || uncompressedSize === U32_MAX || localHeaderOffset === U32_MAX)) {
      parseZip64Extra(cdBytes.subarray(extraStart, extraStart + extraLen), entry);
    }
    entries.push(entry);
    pos = nextPos;
  }

  return entries;
}

async function inflateRawWithLimit(compressedBlob, maxBytes, signal) {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('This browser cannot extract compressed ZIP files. Please update your browser.');
  }
  const stream = compressedBlob.stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const reader = stream.getReader();
  const chunks = [];
  let total = 0;

  try {
    while (true) {
      if (signal?.aborted) throw Object.assign(new Error('Extraction cancelled'), { name: 'AbortError' });
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw Object.assign(new Error('File inside ZIP exceeds the 2 GB limit.'), { code: 'too-big' });
      }
      chunks.push(value);
    }
  } finally {
    try { reader.releaseLock(); } catch {}
  }

  return chunks;
}

export async function extractZipEntry(blob, entry, { maxBytes = MAX_UPLOAD_BYTES, usedNames = new Set(), signal } = {}) {
  if (entry.encrypted) throw Object.assign(new Error('Encrypted ZIP entry'), { code: 'encrypted' });
  if (entry.uncompressedSize > maxBytes) throw Object.assign(new Error('File exceeds size limit'), { code: 'too-big' });

  const hdrBuf = await blob.slice(entry.localHeaderOffset, entry.localHeaderOffset + 30).arrayBuffer();
  if (hdrBuf.byteLength < 30) throw new Error('Truncated ZIP entry header.');
  const hdr = new DataView(hdrBuf);
  if (hdr.getUint32(0, true) !== LFH_SIG) throw new Error('Invalid ZIP entry header.');

  const nameLen = hdr.getUint16(26, true);
  const extraLen = hdr.getUint16(28, true);
  const dataStart = entry.localHeaderOffset + 30 + nameLen + extraLen;
  const dataEnd = dataStart + entry.compressedSize;
  if (dataEnd > blob.size) throw new Error('ZIP entry data is truncated.');

  const fileName = safeEntryFilename(entry.rawName, usedNames);
  const mime = mimeFromMediaName(fileName);
  const slice = blob.slice(dataStart, dataEnd);

  let parts;
  if (entry.method === 0) {
    // Store (uncompressed): zero decompression overhead, direct slice
    if (slice.size > maxBytes) throw Object.assign(new Error('File exceeds size limit'), { code: 'too-big' });
    parts = [slice];
  } else if (entry.method === 8) {
    // Deflate: streamed with zip-bomb cap
    parts = await inflateRawWithLimit(slice, maxBytes, signal);
  } else {
    throw Object.assign(new Error(`Unsupported ZIP compression method (${entry.method})`), { code: 'unsupported-method' });
  }

  if (typeof File !== 'undefined') {
    return new File(parts, fileName, { type: mime, lastModified: entry.lastModified || Date.now() });
  }
  const out = new Blob(parts, { type: mime });
  Object.defineProperty(out, 'name', { value: fileName });
  Object.defineProperty(out, 'lastModified', { value: entry.lastModified || Date.now() });
  return out;
}

/**
 * Expands any mix of normal image/video Files and .zip archives.
 * Extracts ZIP entries LIVE one-by-one and invokes `onFile(file, meta)` immediately as each file is ready,
 * so the UI shows extracted photos/videos streaming into the list just like normal uploads.
 */
export async function expandMediaFiles(inputList, {
  isDirectMedia,
  maxFiles = 60,
  existingCount = 0,
  maxBytes = MAX_UPLOAD_BYTES,
  signal,
  onProgress,
  onFile,
} = {}) {
  const list = [...(inputList || [])];
  const stats = {
    extracted: 0,
    direct: 0,
    skippedUnsupported: 0,
    skippedEncrypted: 0,
    skippedTooBig: 0,
    skippedOverLimit: 0,
    zipErrors: [],
    totalZips: 0,
    cancelled: false,
  };

  let remaining = Math.max(0, maxFiles - existingCount);
  const usedNames = new Set();

  const zips = [];
  for (const f of list) {
    if (!f) continue;
    if (isZipFile(f)) {
      zips.push(f);
    } else if (isDirectMedia ? isDirectMedia(f) : Boolean(mimeFromMediaName(f.name) || (f.type || '').startsWith('image/') || (f.type || '').startsWith('video/'))) {
      if (f.size > maxBytes) {
        stats.skippedTooBig += 1;
        continue;
      }
      if (remaining <= 0) {
        stats.skippedOverLimit += 1;
        continue;
      }
      remaining -= 1;
      stats.direct += 1;
      if (f.name) usedNames.add(f.name.toLowerCase());
      await onFile?.(f, { fromZip: null });
    } else {
      stats.skippedUnsupported += 1;
    }
  }

  stats.totalZips = zips.length;

  for (let zi = 0; zi < zips.length; zi += 1) {
    if (signal?.aborted) {
      stats.cancelled = true;
      break;
    }
    const zip = zips[zi];
    let entries;
    try {
      onProgress?.({ zipName: zip.name, zipIndex: zi + 1, zipCount: zips.length, done: 0, total: 0, currentName: 'Reading archive…' });
      entries = await readZipDirectory(zip);
    } catch (e) {
      stats.zipErrors.push(`${zip.name}: ${e?.message || 'Could not read ZIP file.'}`);
      continue;
    }

    const mediaEntries = [];
    for (const en of entries) {
      if (!en.rawName || en.rawName.endsWith('/')) continue;
      if (!isMediaEntryName(en.rawName)) {
        // Don't count macOS metadata clutter as "unsupported"
        const n = en.rawName.replace(/\\/g, '/');
        const base = (n.split('/').pop() || '').toLowerCase();
        if (!n.includes('__MACOSX') && !JUNK_NAMES.has(base) && !base.startsWith('._')) {
          stats.skippedUnsupported += 1;
        }
        continue;
      }
      if (en.encrypted) {
        stats.skippedEncrypted += 1;
        continue;
      }
      if (en.uncompressedSize > maxBytes) {
        stats.skippedTooBig += 1;
        continue;
      }
      mediaEntries.push(en);
    }

    const total = mediaEntries.length;
    let zipDone = 0;
    for (let i = 0; i < total; i += 1) {
      if (signal?.aborted) {
        stats.cancelled = true;
        break;
      }
      if (remaining <= 0) {
        stats.skippedOverLimit += total - i;
        break;
      }
      const entry = mediaEntries[i];
      const displayName = entry.rawName.replace(/\\/g, '/').split('/').pop() || entry.rawName;
      onProgress?.({
        zipName: zip.name,
        zipIndex: zi + 1,
        zipCount: zips.length,
        done: zipDone,
        total,
        currentName: displayName,
      });

      try {
        const extractedFile = await extractZipEntry(zip, entry, { maxBytes, usedNames, signal });
        remaining -= 1;
        stats.extracted += 1;
        zipDone += 1;
        await onFile?.(extractedFile, { fromZip: zip.name });
      } catch (e) {
        if (e?.name === 'AbortError') {
          stats.cancelled = true;
          break;
        }
        if (e?.code === 'encrypted') stats.skippedEncrypted += 1;
        else if (e?.code === 'too-big') stats.skippedTooBig += 1;
        else stats.skippedUnsupported += 1;
      }
    }

    onProgress?.({
      zipName: zip.name,
      zipIndex: zi + 1,
      zipCount: zips.length,
      done: zipDone,
      total,
      currentName: '',
    });
  }

  return stats;
}

export function formatZipStatsNote(stats, maxFiles = 60) {
  const parts = [];
  if (stats.skippedOverLimit > 0) parts.push(`${stats.skippedOverLimit} skipped (max ${maxFiles} per upload)`);
  if (stats.skippedEncrypted > 0) parts.push(`${stats.skippedEncrypted} password-protected skipped`);
  if (stats.skippedTooBig > 0) parts.push(`${stats.skippedTooBig} over 2 GB skipped`);
  if (stats.skippedUnsupported > 0) parts.push(`${stats.skippedUnsupported} non-media file${stats.skippedUnsupported === 1 ? '' : 's'} skipped`);
  if (stats.zipErrors?.length) parts.push(stats.zipErrors[0]);
  return parts.join(' · ');
}
