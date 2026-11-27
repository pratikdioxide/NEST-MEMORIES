import { ExifTool } from 'exiftool-vendored';
import { locationFromTags } from '../core/location.mjs';

// No persistent subprocess until the first read. Bound work on untrusted media.
const g = globalThis;
export function metadataTool() {
  return g.__nestExifTool ||= new ExifTool({ maxProcs: 1, taskTimeoutMillis: 45000, spawnTimeoutMillis: 15000 });
}
export async function readLocationFromDisk(file) {
  // Numeric coordinates + group names retain source and hemisphere information.
  const tags = await metadataTool().read(file, ['-n', '-G0', '-a']);
  return locationFromTags(tags);
}
