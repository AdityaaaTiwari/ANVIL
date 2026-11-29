import { readPeHeader } from "./native.js";

/**
 * Pure-TypeScript ECMA-335 (.NET CLR / BSJB / #US / ReadyToRun) assembly reader.
 * Extracts runtime version, CorFlags, ReadyToRun status and UTF-16LE user strings.
 */

export type CorFlag =
  "ILONLY" | "32BITREQUIRED" | "STRONGNAMESIGNED" | "NATIVE_ENTRYPOINT" | "TRACKDEBUGDATA" | "32BITPREFERRED";

export interface DotnetInfo {
  runtimeVersion: string;
  clrMajor: number;
  clrMinor: number;
  flags: CorFlag[];
  ilOnly: boolean;
  requires32Bit: boolean;
  strongNameSigned: boolean;
  readyToRun: boolean;
  streams: string[];
  userStrings: string[];
}

const MAX_STREAMS = 32;
const MAX_USER_STRINGS = 100_000;
const MAX_US_TEXT_BYTES = 16 * 1024 * 1024;

function decodeCorFlags(raw: number): CorFlag[] {
  const flags: CorFlag[] = [];
  if ((raw & 0x00000001) !== 0) flags.push("ILONLY");
  if ((raw & 0x00000002) !== 0) flags.push("32BITREQUIRED");
  if ((raw & 0x00000008) !== 0) flags.push("STRONGNAMESIGNED");
  if ((raw & 0x00000010) !== 0) flags.push("NATIVE_ENTRYPOINT");
  if ((raw & 0x00010000) !== 0) flags.push("TRACKDEBUGDATA");
  if ((raw & 0x00020000) !== 0) flags.push("32BITPREFERRED");
  return flags;
}

function parseUserStrings(buffer: Buffer, start: number, end: number): string[] {
  const strings: string[] = [];
  let pos = start;
  let totalBytes = 0;
  while (pos < end && strings.length < MAX_USER_STRINGS) {
    const b0 = buffer[pos] ?? 0;
    if (b0 === 0) {
      pos += 1;
      continue;
    }
    let byteLen = 0;
    let hdr = 0;
    if ((b0 & 0x80) === 0) {
      byteLen = b0;
      hdr = 1;
    } else if ((b0 & 0xc0) === 0x80) {
      if (pos + 2 > end) break;
      byteLen = ((b0 & 0x3f) << 8) | (buffer[pos + 1] ?? 0);
      hdr = 2;
    } else if ((b0 & 0xe0) === 0xc0) {
      if (pos + 4 > end) break;
      byteLen =
        (((b0 & 0x1f) << 24) |
          ((buffer[pos + 1] ?? 0) << 16) |
          ((buffer[pos + 2] ?? 0) << 8) |
          (buffer[pos + 3] ?? 0)) >>>
        0;
      hdr = 4;
    } else {
      break;
    }
    const payloadStart = pos + hdr;
    const entryEnd = payloadStart + byteLen;
    if (entryEnd > end || byteLen === 0) break;
    // ECMA-335 #US entries append 1 trailing flag byte after UTF-16LE code units.
    const utf16Bytes = byteLen - (byteLen % 2);
    if (utf16Bytes > 0) {
      totalBytes += utf16Bytes;
      if (totalBytes > MAX_US_TEXT_BYTES) break;
      const value = buffer.toString("utf16le", payloadStart, payloadStart + utf16Bytes);
      if (value) strings.push(value);
    }
    pos = entryEnd;
  }
  return strings;
}

/** True when a PE buffer has a non-zero COM Descriptor (data directory 14) header. */
export function isDotnetPe(buffer: Buffer): boolean {
  try {
    const header = readPeHeader(buffer);
    const clr = header.directory(14);
    return clr.rva > 0 && clr.size > 0;
  } catch {
    return false;
  }
}

/** Parse CLR header, BSJB metadata root, stream list, ReadyToRun flag and `#US` strings from a managed PE. */
export function readDotnet(buffer: Buffer): DotnetInfo {
  const header = readPeHeader(buffer);
  const { b, directory, rvaToOffset } = header;
  const clrDir = directory(14);
  if (clrDir.rva === 0 || clrDir.size === 0) {
    throw new Error("PE file does not contain a CLR runtime header");
  }
  const clrOff = rvaToOffset(clrDir.rva);
  if (clrOff < 0 || clrOff + 72 > buffer.length) {
    throw new Error("CLR runtime header is out of bounds");
  }

  const clrMajor = b.u16(clrOff + 4);
  const clrMinor = b.u16(clrOff + 6);
  const metaRva = b.u32(clrOff + 8);
  const metaSize = b.u32(clrOff + 12);
  const rawFlags = b.u32(clrOff + 16);
  const managedNativeRva = b.u32(clrOff + 64);
  const managedNativeSize = b.u32(clrOff + 68);

  let readyToRun = false;
  if (managedNativeRva > 0 && managedNativeSize >= 4) {
    const rtrOff = rvaToOffset(managedNativeRva);
    if (rtrOff >= 0 && rtrOff + 4 <= buffer.length) {
      readyToRun = buffer.toString("latin1", rtrOff, rtrOff + 4) === "RTR\0";
    }
  }

  if (metaRva === 0 || metaSize < 20) throw new Error("CLR metadata directory is missing");
  const metaOff = rvaToOffset(metaRva);
  if (metaOff < 0 || metaOff + 20 > buffer.length) {
    throw new Error("CLR metadata root is out of bounds");
  }
  if (buffer.toString("ascii", metaOff, metaOff + 4) !== "BSJB") {
    throw new Error("Invalid CLR metadata signature (expected BSJB)");
  }

  const versionLength = b.u32(metaOff + 12);
  if (versionLength > 1024 || metaOff + 16 + versionLength + 4 > buffer.length) {
    throw new Error("CLR metadata runtime version header is malformed");
  }
  const runtimeVersion = buffer
    .toString("utf8", metaOff + 16, metaOff + 16 + versionLength)
    .replace(/\0+$/, "")
    .trim();

  let cursor = metaOff + 16 + versionLength;
  const streamCount = b.u16(cursor + 2);
  cursor += 4;

  const streams: string[] = [];
  let userStrings: string[] = [];
  for (let i = 0; i < streamCount && i < MAX_STREAMS; i += 1) {
    if (cursor + 8 > buffer.length) break;
    const streamRelOff = b.u32(cursor);
    const streamSize = b.u32(cursor + 4);
    cursor += 8;
    const maxNameEnd = Math.min(buffer.length, cursor + 32);
    const nul = buffer.indexOf(0x00, cursor);
    if (nul === -1 || nul >= maxNameEnd) break;
    const name = buffer.toString("ascii", cursor, nul);
    const paddedNameBytes = (nul - cursor + 1 + 3) & ~3;
    cursor += paddedNameBytes;
    streams.push(name);
    if (name === "#US" && streamSize > 0) {
      const usStart = metaOff + streamRelOff;
      const usEnd = Math.min(buffer.length, usStart + streamSize);
      if (usStart >= metaOff && usStart < usEnd) {
        userStrings = parseUserStrings(buffer, usStart, usEnd);
      }
    }
  }

  const flags = decodeCorFlags(rawFlags);
  return {
    runtimeVersion,
    clrMajor,
    clrMinor,
    flags,
    ilOnly: flags.includes("ILONLY"),
    requires32Bit: flags.includes("32BITREQUIRED"),
    strongNameSigned: flags.includes("STRONGNAMESIGNED"),
    readyToRun,
    streams,
    userStrings,
  };
}
