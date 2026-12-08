import fs from "node:fs";

/**
 * Minimal ustar writer for FLAT regular files — no directories, no
 * symlinks, no recursion. The uploads volume only ever holds `<id>.<ext>`
 * files created by the app, so a plain POSIX ustar archive is all that is
 * needed: any system `tar` can list and extract it (`tar -tf`, `tar -xf`)
 * and the app stays in-process, exactly like the VACUUM INTO snapshots.
 *
 * Robustness rules:
 * - Every source is stat'ed BEFORE the output file is created, so a
 *   vanished/unreadable source can never leave a partial archive behind.
 * - The output is opened with "wx": an existing file is never overwritten.
 * - A mid-write failure removes the partial archive — a corrupt file must
 *   never enter the rotation as the "newest" backup.
 * - A name that does not fit the 99-byte ustar field (or contains "/") is
 *   skipped with a warning instead of corrupting the whole archive.
 */

const BLOCK = 512;
const NAME_LIMIT = 99;
const CHUNK_BYTES = 1024 * 1024;

export interface TarFileSource {
  /** Entry name inside the archive (basename of the file). */
  name: string;
  /** Path of the source file on disk. */
  path: string;
}

interface StagedEntry {
  name: Buffer;
  size: number;
  mtime: number;
  mode: number;
  uid: number;
  gid: number;
  path: string;
}

/** Number of entries actually written (sources with unusable names are skipped). */
export function writeTarArchive(sources: TarFileSource[], outputPath: string): number {
  // Stage first: a missing source throws here, before anything is written.
  const staged: StagedEntry[] = [];
  for (const source of sources) {
    const name = Buffer.from(source.name, "utf8");
    if (name.length > NAME_LIMIT || name.includes(0x2f)) {
      console.warn(`coach-tar: skipping ${source.name} — name does not fit the ustar header`);
      continue;
    }
    const stat = fs.statSync(source.path);
    staged.push({
      name,
      size: stat.size,
      mtime: Math.max(0, Math.floor(stat.mtimeMs / 1000)),
      mode: stat.mode & 0o7777,
      uid: stat.uid,
      gid: stat.gid,
      path: source.path,
    });
  }

  let fd: number | null = null;
  let created = false; // only a file WE opened may be cleaned up on failure
  try {
    fd = fs.openSync(outputPath, "wx"); // never overwrite an existing file
    created = true;
    for (const entry of staged) {
      writeAll(fd, headerFor(entry));
      writeFileContents(fd, entry);
    }
    writeAll(fd, Buffer.alloc(2 * BLOCK, 0)); // two zero blocks = end of archive
    return staged.length;
  } catch (error) {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // best-effort cleanup; the original error is the one to report
      }
      fd = null;
    }
    if (created) {
      try {
        fs.rmSync(outputPath, { force: true });
      } catch {
        // best-effort cleanup; the original error is the one to report
      }
    }
    throw error;
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // best-effort cleanup; the original error is the one to report
      }
    }
  }
}

function writeAll(fd: number, buffer: Buffer): void {
  let offset = 0;
  while (offset < buffer.length) {
    offset += fs.writeSync(fd, buffer, offset, buffer.length - offset);
  }
}

function writeFileContents(fd: number, entry: StagedEntry): void {
  if (entry.size === 0) return;
  const source = fs.openSync(entry.path, "r");
  try {
    const buffer = Buffer.allocUnsafe(Math.min(CHUNK_BYTES, entry.size));
    let written = 0;
    while (written < entry.size) {
      const read = fs.readSync(source, buffer, 0, buffer.length, written);
      if (read === 0) throw new Error(`coach-tar: unexpected EOF reading ${entry.path}`);
      writeAll(fd, read === buffer.length ? buffer : buffer.subarray(0, read));
      written += read;
    }
  } finally {
    fs.closeSync(source);
  }
  const padding = (BLOCK - (entry.size % BLOCK)) % BLOCK;
  if (padding > 0) writeAll(fd, Buffer.alloc(padding, 0));
}

/** Octal field of `width` bytes: digits left-padded with 0, NUL-terminated. */
function octalField(value: number, width: number): string {
  const digits = value.toString(8);
  if (digits.length > width - 1) {
    throw new Error(`coach-tar: value ${value} does not fit an octal field of ${width} bytes`);
  }
  return `${digits.padStart(width - 1, "0")}\0`;
}

/** 512-byte ustar header for a regular file (POSIX names ≤ 99 bytes). */
function headerFor(entry: StagedEntry): Buffer {
  const header = Buffer.alloc(BLOCK, 0);
  entry.name.copy(header, 0);
  header.write(octalField(entry.mode, 8), 100, "ascii");
  header.write(octalField(entry.uid, 8), 108, "ascii");
  header.write(octalField(entry.gid, 8), 116, "ascii");
  header.write(octalField(entry.size, 12), 124, "ascii");
  header.write(octalField(entry.mtime, 12), 136, "ascii");
  // Checksum placeholder: the field itself counts as eight spaces.
  header.write("        ", 148, "ascii");
  header.write("0", 156, "ascii");
  header.write("ustar\0", 257, "ascii");
  header.write("00", 263, "ascii");
  header.write(octalField(0, 8), 329, "ascii"); // devmajor (unused for files)
  header.write(octalField(0, 8), 337, "ascii"); // devminor

  let checksum = 0;
  for (const byte of header) checksum += byte;
  header.write(`${checksum.toString(8).padStart(6, "0")}\0 `, 148, "ascii");
  return header;
}
