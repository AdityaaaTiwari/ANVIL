import { scanText, type AppFinding, type TextScanResult } from "./text-scan.js";

/**
 * Pure-TypeScript Android Dalvik Executable (.dex) parser.
 * Decodes the header, string table and class definitions without external tools.
 */

export const DEX_METHOD_LIMIT = 65_536;
const NEAR_METHOD_LIMIT = 55_000;
const MAX_DEX_STRINGS = 200_000;
const MAX_DEX_CLASSES = 100_000;
const MAX_STRING_BYTES = 64 * 1024;
const MAX_TOTAL_TEXT = 24 * 1024 * 1024;
const ENDIAN_CONSTANT = 0x12345678;
const REVERSE_ENDIAN_CONSTANT = 0x78563412;

export interface DexInfo {
  version: string;
  endianness: "little" | "big";
  stringCount: number;
  typeCount: number;
  methodCount: number;
  classCount: number;
  nearMethodLimit: boolean;
  shortClassCount: number;
  shortClassShare: number;
  obfuscated: boolean;
  classNames: string[];
  strings: string[];
}

/** True when `buffer` starts with valid Dalvik magic (`dex\n0xx\0`). */
export function isDex(buffer: Buffer): boolean {
  if (buffer.length < 8) return false;
  return (
    buffer[0] === 0x64 &&
    buffer[1] === 0x65 &&
    buffer[2] === 0x78 &&
    buffer[3] === 0x0a &&
    buffer[4] === 0x30 &&
    buffer[5] !== undefined &&
    buffer[5] >= 0x30 &&
    buffer[5] <= 0x39 &&
    buffer[6] !== undefined &&
    buffer[6] >= 0x30 &&
    buffer[6] <= 0x39 &&
    buffer[7] === 0x00
  );
}

function readUleb128(buffer: Buffer, offset: number): number {
  let cursor = offset;
  for (let i = 0; i < 5; i += 1) {
    if (cursor >= buffer.length) throw new Error("DEX string table is truncated");
    const byte = buffer[cursor++] ?? 0;
    if ((byte & 0x80) === 0) return cursor;
  }
  throw new Error("Malformed ULEB128 length in DEX string table");
}

function simpleClassName(descriptor: string): string {
  const trimmed = descriptor.startsWith("L") && descriptor.endsWith(";") ? descriptor.slice(1, -1) : descriptor;
  const slash = trimmed.lastIndexOf("/");
  const leaf = slash >= 0 ? trimmed.slice(slash + 1) : trimmed;
  const parts = leaf.split("$").filter((part) => part.length > 0 && !/^\d+$/.test(part));
  return parts[0] ?? leaf;
}

/** Decode a .dex file's header, string pool and defined classes. */
export function readDex(buffer: Buffer): DexInfo {
  if (!isDex(buffer)) throw new Error("Not an Android DEX file");
  if (buffer.length < 112) throw new Error("DEX file is truncated or malformed");

  const version = buffer.toString("ascii", 4, 7);
  const rawEndian = buffer.readUInt32LE(40);
  if (rawEndian !== ENDIAN_CONSTANT && rawEndian !== REVERSE_ENDIAN_CONSTANT) {
    throw new Error("DEX file has an invalid endian tag");
  }
  const littleEndian = rawEndian === ENDIAN_CONSTANT;
  const u32 = (offset: number) => (littleEndian ? buffer.readUInt32LE(offset) : buffer.readUInt32BE(offset));

  const stringCount = u32(56);
  const stringOff = u32(60);
  const typeCount = u32(64);
  const typeOff = u32(68);
  const methodCount = u32(88);
  const classCount = u32(96);
  const classOff = u32(100);

  if (stringCount > 0 && stringOff > 0 && stringOff + Math.min(stringCount, MAX_DEX_STRINGS) * 4 > buffer.length) {
    throw new Error("DEX string_ids section is out of bounds");
  }
  if (typeCount > 0 && typeOff > 0 && typeOff + Math.min(typeCount, MAX_DEX_STRINGS) * 4 > buffer.length) {
    throw new Error("DEX type_ids section is out of bounds");
  }
  if (classCount > 0 && classOff > 0 && classOff + Math.min(classCount, MAX_DEX_CLASSES) * 32 > buffer.length) {
    throw new Error("DEX class_defs section is out of bounds");
  }

  const strings: string[] = [];
  if (stringCount > 0 && stringOff > 0) {
    const limit = Math.min(stringCount, MAX_DEX_STRINGS);
    let totalBytes = 0;
    for (let i = 0; i < limit; i += 1) {
      const dataOff = u32(stringOff + i * 4);
      if (dataOff >= buffer.length) throw new Error("DEX string data offset is out of bounds");
      const textStart = readUleb128(buffer, dataOff);
      const nul = buffer.indexOf(0x00, textStart);
      if (nul === -1 || nul - textStart > MAX_STRING_BYTES) {
        throw new Error("Malformed or unterminated DEX string");
      }
      totalBytes += nul - textStart;
      if (totalBytes > MAX_TOTAL_TEXT) break;
      strings.push(buffer.toString("utf8", textStart, nul));
    }
  }

  const classNames: string[] = [];
  let shortClassCount = 0;
  if (classCount > 0 && classOff > 0 && typeCount > 0 && typeOff > 0) {
    const limit = Math.min(classCount, MAX_DEX_CLASSES);
    for (let i = 0; i < limit; i += 1) {
      const typeIdx = u32(classOff + i * 32);
      if (typeIdx >= typeCount) continue;
      const strIdx = u32(typeOff + typeIdx * 4);
      const descriptor = strings[strIdx];
      if (!descriptor) continue;
      const simple = simpleClassName(descriptor);
      classNames.push(descriptor.replace(/^L|;$/g, "").replace(/\//g, "."));
      if (/^[a-zA-Z]{1,2}$/.test(simple)) shortClassCount += 1;
    }
  }

  const shortClassShare = classNames.length > 0 ? shortClassCount / classNames.length : 0;
  return {
    version,
    endianness: littleEndian ? "little" : "big",
    stringCount,
    typeCount,
    methodCount,
    classCount,
    nearMethodLimit: methodCount >= NEAR_METHOD_LIMIT,
    shortClassCount,
    shortClassShare,
    obfuscated: shortClassCount >= 2 && shortClassShare >= 0.5,
    classNames,
    strings,
  };
}

/** Run ANVIL text/secret/URL scanning against decoded DEX strings and produce DEX findings. */
export function scanDexInfo(fileName: string, info: DexInfo, scan: TextScanResult): AppFinding[] {
  const extra: AppFinding[] = [];
  if (info.strings.length > 0) {
    // Re-encode decoded DEX strings line-by-line so length-prefixed bytecode strings scan cleanly.
    scanText(fileName, info.strings.join("\n"), scan);
  }
  if (info.nearMethodLimit) {
    const pct = Math.round((info.methodCount / DEX_METHOD_LIMIT) * 100);
    extra.push({
      ruleId: "ANVIL-APP-DEX-METHOD-LIMIT",
      severity: "low",
      file: fileName,
      message: `${fileName}: ${info.methodCount.toLocaleString("en-US")} / ${DEX_METHOD_LIMIT.toLocaleString("en-US")} method references (${pct}%) — near the single-DEX 65,536 limit.`,
      remediation:
        "Enable multidex or configure R8/ProGuard code shrinking to keep method references within single-DEX bounds.",
    });
  }
  if (info.obfuscated) {
    const pct = Math.round(info.shortClassShare * 100);
    extra.push({
      ruleId: "ANVIL-APP-DEX-OBFUSCATED",
      severity: "info",
      file: fileName,
      message: `${fileName}: ${info.shortClassCount}/${info.classNames.length} classes (${pct}%) use 1–2 letter names (obfuscation/minification signs).`,
      remediation:
        "Expected for R8/ProGuard release builds; keep mapping.txt archived privately for crash symbolication, or inspect unknown third-party SDKs.",
    });
  }
  return extra;
}
