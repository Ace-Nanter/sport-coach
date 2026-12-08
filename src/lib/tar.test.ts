import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { writeTarArchive } from "@/lib/tar";

// The writer is pure Node, but the RESTORATION contract is the system tar:
// every meaningful test lists/extracts the archive with the real `tar`
// binary, which is exactly what an operator does to restore the uploads.

let tmpDir: string;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "coach-tar-test-"));
});

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

function tarList(archive: string): string[] {
  return execFileSync("tar", ["-tf", archive], { encoding: "utf8" })
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

function sourceFile(name: string, bytes: number): string {
  const file = path.join(tmpDir, name);
  const buffer = Buffer.alloc(bytes);
  for (let i = 0; i < bytes; i++) buffer[i] = (i * 7 + bytes) % 251;
  fs.writeFileSync(file, buffer);
  return file;
}

describe("writeTarArchive", () => {
  it("writes an archive the system tar lists and restores byte-identical", () => {
    // Sizes around the 512-byte block boundary + a multi-chunk file.
    const files: [string, number][] = [
      ["1.png", 12],
      ["2.jpg", 0],
      ["3.webp", 511],
      ["4.heic", 512],
      ["5.png", 513],
      ["6.jpg", 1024 * 1024 + 7],
    ];
    const sources = files.map(([name, bytes]) => ({ name, path: sourceFile(name, bytes) }));
    const archive = path.join(tmpDir, "archive.tar");

    const written = writeTarArchive(sources, archive);

    expect(written).toBe(files.length);
    expect(tarList(archive)).toEqual(files.map(([name]) => name));

    // Restoration: extract with the system tar, byte-compare every file.
    const restored = path.join(tmpDir, "restored");
    fs.mkdirSync(restored);
    execFileSync("tar", ["-xf", archive, "-C", restored]);
    for (const [name, bytes] of files) {
      expect(fs.statSync(path.join(restored, name)).size).toBe(bytes);
      expect(fs.readFileSync(path.join(restored, name))).toEqual(
        fs.readFileSync(path.join(tmpDir, name)),
      );
    }
  });

  it("keeps the file mtime on extraction", () => {
    const file = sourceFile("7.png", 100);
    const time = new Date(Date.UTC(2026, 11, 5, 10, 30, 0));
    fs.utimesSync(file, time, time);
    const archive = path.join(tmpDir, "mtime.tar");

    writeTarArchive([{ name: "7.png", path: file }], archive);

    const restored = path.join(tmpDir, "restored-mtime");
    fs.mkdirSync(restored);
    execFileSync("tar", ["-xf", archive, "-C", restored]);
    expect(Math.floor(fs.statSync(path.join(restored, "7.png")).mtimeMs / 1000)).toBe(
      Math.floor(time.getTime() / 1000),
    );
  });

  it("writes a valid empty archive for no sources", () => {
    const archive = path.join(tmpDir, "empty.tar");
    expect(writeTarArchive([], archive)).toBe(0);
    expect(fs.statSync(archive).size).toBe(1024); // two zero blocks
    expect(tarList(archive)).toEqual([]);
  });

  it("skips names that do not fit the ustar header and keeps the rest", () => {
    const long = "x".repeat(120) + ".png";
    const valid = sourceFile("9.png", 40);
    fs.writeFileSync(path.join(tmpDir, long), Buffer.from([1, 2, 3]));
    const archive = path.join(tmpDir, "skipped.tar");

    const written = writeTarArchive(
      [
        { name: long, path: path.join(tmpDir, long) },
        { name: "sub/dir.png", path: valid },
        { name: "9.png", path: valid },
      ],
      archive,
    );

    expect(written).toBe(1);
    expect(tarList(archive)).toEqual(["9.png"]);
  });

  it("never overwrites an existing output file", () => {
    const file = sourceFile("1.png", 10);
    const archive = path.join(tmpDir, "exists.tar");
    fs.writeFileSync(archive, "sentinel");
    expect(() => writeTarArchive([{ name: "1.png", path: file }], archive)).toThrow();
    expect(fs.readFileSync(archive, "utf8")).toBe("sentinel");
  });

  it("throws on a missing source without leaving a partial archive", () => {
    const archive = path.join(tmpDir, "partial.tar");
    expect(() =>
      writeTarArchive([{ name: "gone.png", path: path.join(tmpDir, "gone.png") }], archive),
    ).toThrow();
    expect(fs.existsSync(archive)).toBe(false);
  });
});
