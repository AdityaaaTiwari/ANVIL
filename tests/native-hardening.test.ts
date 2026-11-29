import { deflateRawSync } from "node:zlib";
import { mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { safeRm } from "./test-helpers.js";
import { analyzeNative, detectNativeFormat, formatHardening, nativeIssues } from "../src/core/app-intel/native.js";
import { formatAppReport, inspectApp } from "../src/core/app-intel/app-inspector.js";
import { isDotnetPe, readDotnet } from "../src/core/app-intel/dotnet.js";

// ---------- synthetic binaries ----------

interface ElfOptions {
  type: 2 | 3;
  interp?: boolean;
  execStack?: boolean;
  relro?: boolean;
  bindNow?: boolean;
  needed?: string[];
  runpath?: string;
  symbols?: string[];
}

/** Minimal little-endian ELF64 with program headers, a dynamic section and an optional .dynsym. */
function buildElf(options: ElfOptions): Buffer {
  const strings = ["", ...(options.needed ?? []), ...(options.runpath ? [options.runpath] : [])];
  const symbolNames = options.symbols ?? [];
  const symStrings = ["", ...symbolNames];
  const strtab = Buffer.from(strings.join("\0") + "\0");
  const symStrtab = Buffer.from(symStrings.join("\0") + "\0");
  const offsetOf = (list: string[], value: string) =>
    Buffer.from(list.slice(0, list.indexOf(value)).join("\0") + "\0").length;

  const dyn: Array<[number, number]> = [];
  for (const lib of options.needed ?? []) dyn.push([1, offsetOf(strings, lib)]);
  if (options.runpath) dyn.push([29, offsetOf(strings, options.runpath)]);
  if (options.bindNow) dyn.push([30, 0x8]);
  dyn.push([5, 0]); // DT_STRTAB, patched below
  dyn.push([0, 0]);

  const phdrs: Array<{ type: number; flags: number; offset: number; size: number }> = [];
  const headerSize = 64;
  const phCount = 2 + (options.interp ? 1 : 0) + (options.relro ? 1 : 0) + 1;
  const phOffset = headerSize;
  const dynOffset = phOffset + phCount * 56;
  const dynSize = dyn.length * 16;
  const strOffset = dynOffset + dynSize;
  const symStrOffset = strOffset + strtab.length;
  const symOffset = Math.ceil((symStrOffset + symStrtab.length) / 8) * 8;
  const symSize = symbolNames.length ? (symbolNames.length + 1) * 24 : 0;
  const shOffset = Math.ceil((symOffset + symSize) / 8) * 8;
  const shCount = symbolNames.length ? 3 : 0;
  const total = shOffset + shCount * 64;

  dyn[dyn.length - 2] = [5, strOffset];
  phdrs.push({ type: 1, flags: 5, offset: 0, size: total });
  phdrs.push({ type: 2, flags: 6, offset: dynOffset, size: dynSize });
  if (options.interp) phdrs.push({ type: 3, flags: 4, offset: 0, size: 0 });
  if (options.relro) phdrs.push({ type: 0x6474e552, flags: 4, offset: 0, size: 0 });
  phdrs.push({ type: 0x6474e551, flags: options.execStack ? 7 : 6, offset: 0, size: 0 });

  const buffer = Buffer.alloc(total);
  buffer.writeUInt32BE(0x7f454c46, 0);
  buffer[4] = 2;
  buffer[5] = 1;
  buffer[6] = 1;
  buffer.writeUInt16LE(options.type, 16);
  buffer.writeUInt16LE(62, 18);
  buffer.writeBigUInt64LE(BigInt(phOffset), 32);
  buffer.writeBigUInt64LE(BigInt(shCount ? shOffset : 0), 40);
  buffer.writeUInt16LE(56, 54);
  buffer.writeUInt16LE(phdrs.length, 56);
  buffer.writeUInt16LE(64, 58);
  buffer.writeUInt16LE(shCount, 60);
  phdrs.forEach((ph, i) => {
    const at = phOffset + i * 56;
    buffer.writeUInt32LE(ph.type, at);
    buffer.writeUInt32LE(ph.flags, at + 4);
    buffer.writeBigUInt64LE(BigInt(ph.offset), at + 8);
    buffer.writeBigUInt64LE(BigInt(ph.offset), at + 16);
    buffer.writeBigUInt64LE(BigInt(ph.size), at + 32);
  });
  dyn.forEach(([tag, value], i) => {
    buffer.writeBigUInt64LE(BigInt(tag), dynOffset + i * 16);
    buffer.writeBigUInt64LE(BigInt(value), dynOffset + i * 16 + 8);
  });
  strtab.copy(buffer, strOffset);
  symStrtab.copy(buffer, symStrOffset);
  symbolNames.forEach((name, i) => buffer.writeUInt32LE(offsetOf(symStrings, name), symOffset + (i + 1) * 24));
  if (shCount) {
    const dynsym = shOffset + 64;
    buffer.writeUInt32LE(11, dynsym + 4);
    buffer.writeBigUInt64LE(BigInt(symOffset), dynsym + 24);
    buffer.writeBigUInt64LE(BigInt(symSize), dynsym + 32);
    buffer.writeUInt32LE(2, dynsym + 40);
    const dynstr = shOffset + 128;
    buffer.writeUInt32LE(3, dynstr + 4);
    buffer.writeBigUInt64LE(BigInt(symStrOffset), dynstr + 24);
    buffer.writeBigUInt64LE(BigInt(symStrtab.length), dynstr + 32);
  }
  return buffer;
}

function buildPe(dllCharacteristics: number): Buffer {
  const buffer = Buffer.alloc(0x40 + 24 + 240);
  buffer.write("MZ", 0, "latin1");
  buffer.writeUInt32LE(0x40, 0x3c);
  buffer.writeUInt32LE(0x00004550, 0x40);
  buffer.writeUInt16LE(0x8664, 0x44);
  buffer.writeUInt16LE(240, 0x40 + 20);
  buffer.writeUInt16LE(0x22, 0x40 + 22);
  const optional = 0x40 + 24;
  buffer.writeUInt16LE(0x20b, optional);
  buffer.writeUInt16LE(dllCharacteristics, optional + 70);
  buffer.writeUInt32LE(16, optional + 108);
  return buffer;
}

function buildMacho(flags: number): Buffer {
  const name = Buffer.from("/usr/lib/libSystem.B.dylib\0");
  const cmdSize = Math.ceil((24 + name.length) / 8) * 8;
  const buffer = Buffer.alloc(32 + cmdSize);
  buffer.writeUInt32LE(0xfeedfacf, 0);
  buffer.writeUInt32LE(0x0100000c, 4);
  buffer.writeUInt32LE(2, 12);
  buffer.writeUInt32LE(1, 16);
  buffer.writeUInt32LE(cmdSize, 20);
  buffer.writeUInt32LE(flags, 24);
  buffer.writeUInt32LE(0xc, 32);
  buffer.writeUInt32LE(cmdSize, 36);
  buffer.writeUInt32LE(24, 40);
  name.copy(buffer, 32 + 24);
  return buffer;
}

function buildZip(entries: Array<{ name: string; data: Buffer }>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const data = deflateRawSync(entry.data);
    const name = Buffer.from(entry.name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(entry.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, data);
    centrals.push(central, name);
    offset += 30 + name.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, eocd]);
}

// ---------- tests ----------

const ids = (buffer: Buffer) =>
  nativeIssues(analyzeNative(buffer))
    .map((issue) => issue.ruleId)
    .sort();

describe("native binary hardening", () => {
  it("detects ELF, PE and Mach-O and ignores Java class files", () => {
    expect(detectNativeFormat(buildElf({ type: 2 }))).toBe("elf");
    expect(detectNativeFormat(buildPe(0))).toBe("pe");
    expect(detectNativeFormat(buildMacho(0))).toBe("macho");
    const javaClass = Buffer.alloc(64);
    javaClass.writeUInt32BE(0xcafebabe, 0);
    javaClass.writeUInt32BE(0x00000041, 4);
    expect(detectNativeFormat(javaClass)).toBeUndefined();
  });

  it("flags an unhardened ELF executable", () => {
    const elf = buildElf({ type: 2, execStack: true, needed: ["libc.so.6"], runpath: "/tmp/libs" });
    const info = analyzeNative(elf);
    expect(info).toMatchObject({ type: "executable", arch: "x86-64", pie: false, nx: false, relro: "none" });
    expect(info.libraries).toEqual(["libc.so.6"]);
    expect(info.rpaths).toEqual(["/tmp/libs"]);
    expect(info.canary).toBeUndefined();
    expect(ids(elf)).toEqual([
      "ANVIL-NATIVE-EXEC-STACK",
      "ANVIL-NATIVE-NO-ASLR",
      "ANVIL-NATIVE-NO-RELRO",
      "ANVIL-NATIVE-RPATH",
    ]);
  });

  it("passes a hardened PIE with full RELRO and a stack canary", () => {
    const elf = buildElf({
      type: 3,
      interp: true,
      relro: true,
      bindNow: true,
      runpath: "$ORIGIN/../lib",
      symbols: ["__stack_chk_fail", "__memcpy_chk", "main"],
    });
    const info = analyzeNative(elf);
    expect(info).toMatchObject({ type: "executable", pie: true, nx: true, relro: "full", canary: true, fortify: true });
    expect(ids(elf)).toEqual([]);
    expect(formatHardening(info)).toBe(
      "ELF executable x86-64/64 · pie yes · nx yes · relro full · canary yes · fortify yes · stripped yes"
    );
  });

  it("treats an ELF without an interpreter as a shared library", () => {
    const info = analyzeNative(buildElf({ type: 3, relro: true, symbols: ["foo"] }));
    expect(info).toMatchObject({ type: "shared-library", pie: null, relro: "partial", canary: false });
    expect(nativeIssues(info).map((issue) => issue.ruleId)).toEqual(["ANVIL-NATIVE-NO-CANARY"]);
  });

  it("reads PE mitigations", () => {
    expect(ids(buildPe(0))).toEqual([
      "ANVIL-NATIVE-EXEC-STACK",
      "ANVIL-NATIVE-NO-ASLR",
      "ANVIL-NATIVE-NO-CFG",
      "ANVIL-NATIVE-UNSIGNED",
    ]);
    const hardened = analyzeNative(buildPe(0x40 | 0x100 | 0x4000 | 0x20));
    expect(hardened).toMatchObject({
      format: "pe",
      arch: "x86-64",
      pie: true,
      nx: true,
      cfg: true,
      highEntropyVa: true,
    });
    expect(nativeIssues(hardened).map((issue) => issue.ruleId)).toEqual(["ANVIL-NATIVE-UNSIGNED"]);
  });

  it("reads Mach-O load commands and the PIE flag", () => {
    const info = analyzeNative(buildMacho(0));
    expect(info).toMatchObject({ format: "macho", arch: "arm64", type: "executable", pie: false, signed: false });
    expect(info.libraries).toEqual(["/usr/lib/libSystem.B.dylib"]);
    expect(nativeIssues(analyzeNative(buildMacho(0x200000))).map((issue) => issue.ruleId)).toEqual([
      "ANVIL-NATIVE-UNSIGNED",
    ]);
  });

  it("rejects truncated binaries instead of reading out of bounds", () => {
    const elf = buildElf({ type: 2, needed: ["libc.so.6"] });
    elf.writeBigUInt64LE(BigInt(10_000_000), 32);
    expect(() => analyzeNative(elf)).toThrow("truncated or malformed");
  });
});

describe("anvil app with native code", () => {
  const directories: string[] = [];
  afterEach(async () => {
    await Promise.all(directories.splice(0).map((directory) => safeRm(directory)));
  });

  it("inspects a standalone binary and the native libraries inside an APK", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "anvil-native-"));
    directories.push(root);
    const bad = buildElf({ type: 3, execStack: true, symbols: ["foo"] });

    const binary = path.join(root, "tool.exe");
    await writeFile(binary, buildPe(0x40 | 0x100 | 0x4000));
    const standalone = await inspectApp(binary);
    expect(standalone.kind).toBe("native");
    expect(standalone.summary).toMatchObject({ format: "pe", type: "executable" });

    const apk = path.join(root, "app.apk");
    await writeFile(
      apk,
      buildZip([
        { name: "lib/arm64-v8a/libbad.so", data: bad },
        { name: "lib/armeabi-v7a/libbad.so", data: bad },
      ])
    );
    const report = await inspectApp(apk);
    expect(report.summary.nativeHardening).toHaveLength(2);
    const execStack = report.findings.find((item) => item.ruleId === "ANVIL-NATIVE-EXEC-STACK");
    expect(execStack?.file).toBe("2 native binaries");
    expect(execStack?.message).toContain("lib/arm64-v8a/libbad.so");
  });
});

interface DotnetPeOptions {
  dll?: boolean;
  runtimeVersion?: string;
  clrFlags?: number;
  readyToRun?: boolean;
  userStrings?: string[];
  dllCharacteristics?: number;
}

function encodeUsString(value: string): Buffer {
  const utf16 = Buffer.from(value, "utf16le");
  const len = utf16.length + 1;
  const header =
    len < 0x80
      ? Buffer.from([len])
      : len < 0x4000
        ? Buffer.from([0x80 | (len >> 8), len & 0xff])
        : Buffer.from([0xc0 | (len >> 24), (len >> 16) & 0xff, (len >> 8) & 0xff, len & 0xff]);
  return Buffer.concat([header, utf16, Buffer.from([0x00])]);
}

function buildDotnetPe(options: DotnetPeOptions): Buffer {
  const sectionVa = 0x2000;
  const sectionRaw = 0x200;
  const verRaw = Buffer.from(`${options.runtimeVersion ?? "v4.0.30319"}\0`, "utf8");
  const paddedVerLen = (verRaw.length + 3) & ~3;
  const verBuf = Buffer.alloc(paddedVerLen);
  verRaw.copy(verBuf, 0);

  const usBody = Buffer.concat([Buffer.from([0x00]), ...(options.userStrings ?? []).map(encodeUsString)]);
  const usStreamName = Buffer.from("#US\0");
  const tildeStreamName = Buffer.from("#~\0\0");
  const streamHeadersSize = 8 + usStreamName.length + 8 + tildeStreamName.length;
  const metaHeaderSize = 16 + paddedVerLen + 4 + streamHeadersSize;
  const tildeBody = Buffer.alloc(24);
  const usRelOff = metaHeaderSize;
  const tildeRelOff = usRelOff + usBody.length;
  const metaBuf = Buffer.alloc(metaHeaderSize + usBody.length + tildeBody.length);
  metaBuf.write("BSJB", 0, "ascii");
  metaBuf.writeUInt16LE(1, 4);
  metaBuf.writeUInt16LE(1, 6);
  metaBuf.writeUInt32LE(paddedVerLen, 12);
  verBuf.copy(metaBuf, 16);
  const streamsCursor = 16 + paddedVerLen;
  metaBuf.writeUInt16LE(2, streamsCursor + 2);
  let pos = streamsCursor + 4;
  metaBuf.writeUInt32LE(usRelOff, pos);
  metaBuf.writeUInt32LE(usBody.length, pos + 4);
  usStreamName.copy(metaBuf, pos + 8);
  pos += 8 + usStreamName.length;
  metaBuf.writeUInt32LE(tildeRelOff, pos);
  metaBuf.writeUInt32LE(tildeBody.length, pos + 4);
  tildeStreamName.copy(metaBuf, pos + 8);
  usBody.copy(metaBuf, usRelOff);
  tildeBody.copy(metaBuf, tildeRelOff);

  const clrRel = 0;
  const metaRel = 72;
  const rtrRel = metaRel + metaBuf.length;
  const rtrBuf = options.readyToRun ? Buffer.from("RTR\0\x08\x00\x00\x00", "latin1") : Buffer.alloc(0);
  const sectionPayloadSize = 72 + metaBuf.length + rtrBuf.length;
  const buffer = Buffer.alloc(sectionRaw + sectionPayloadSize);

  buffer.write("MZ", 0, "latin1");
  buffer.writeUInt32LE(0x40, 0x3c);
  buffer.writeUInt32LE(0x00004550, 0x40);
  buffer.writeUInt16LE(0x8664, 0x44);
  buffer.writeUInt16LE(1, 0x46);
  buffer.writeUInt16LE(240, 0x40 + 20);
  buffer.writeUInt16LE(options.dll ? 0x2022 : 0x0022, 0x40 + 22);
  const optional = 0x40 + 24;
  buffer.writeUInt16LE(0x20b, optional);
  buffer.writeUInt16LE(options.dllCharacteristics ?? 0x40 | 0x100, optional + 70);
  buffer.writeUInt32LE(16, optional + 108);
  buffer.writeUInt32LE(sectionVa + clrRel, optional + 112 + 14 * 8);
  buffer.writeUInt32LE(72, optional + 112 + 14 * 8 + 4);

  const secTable = optional + 240;
  Buffer.from(".text\0\0\0", "ascii").copy(buffer, secTable);
  buffer.writeUInt32LE(sectionPayloadSize, secTable + 8);
  buffer.writeUInt32LE(sectionVa, secTable + 12);
  buffer.writeUInt32LE(sectionPayloadSize, secTable + 16);
  buffer.writeUInt32LE(sectionRaw, secTable + 20);

  const clrOff = sectionRaw + clrRel;
  buffer.writeUInt32LE(72, clrOff);
  buffer.writeUInt16LE(2, clrOff + 4);
  buffer.writeUInt16LE(5, clrOff + 6);
  buffer.writeUInt32LE(sectionVa + metaRel, clrOff + 8);
  buffer.writeUInt32LE(metaBuf.length, clrOff + 12);
  buffer.writeUInt32LE(options.clrFlags ?? 0x01, clrOff + 16);
  if (options.readyToRun) {
    buffer.writeUInt32LE(sectionVa + rtrRel, clrOff + 64);
    buffer.writeUInt32LE(rtrBuf.length, clrOff + 68);
    rtrBuf.copy(buffer, sectionRaw + rtrRel);
  }
  metaBuf.copy(buffer, sectionRaw + metaRel);
  return buffer;
}

describe(".NET assembly inspection", () => {
  const directories: string[] = [];
  afterEach(async () => {
    await Promise.all(directories.splice(0).map((directory) => safeRm(directory)));
  });

  it("extracts CLR version, flags, ReadyToRun status and UTF-16LE #US strings", () => {
    expect(isDotnetPe(buildPe(0))).toBe(false);
    const dll = buildDotnetPe({
      dll: true,
      runtimeVersion: "v4.0.30319",
      clrFlags: 0x01 | 0x02 | 0x08,
      readyToRun: true,
      userStrings: ["https://auth.dotnet-app.io/token", "http://plain.dotnet-app.net/v1", "AKIA" + "ABCDEFGHIJKLMNOP"],
    });
    expect(isDotnetPe(dll)).toBe(true);
    const dotnet = readDotnet(dll);
    expect(dotnet.runtimeVersion).toBe("v4.0.30319");
    expect(dotnet.flags).toEqual(["ILONLY", "32BITREQUIRED", "STRONGNAMESIGNED"]);
    expect(dotnet.readyToRun).toBe(true);
    expect(dotnet.streams).toEqual(["#US", "#~"]);
    expect(dotnet.userStrings).toHaveLength(3);
  });

  it("wires .NET inspection into the PE path with both native hardening and a .NET section", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "anvil-dotnet-"));
    directories.push(root);
    const fakeKey = "AKIA" + "ABCDEFGHIJKLMNOP";
    const exePath = path.join(root, "Worker.exe");
    await writeFile(
      exePath,
      buildDotnetPe({
        dll: false,
        runtimeVersion: "v8.0.0",
        clrFlags: 0x01 | 0x08,
        readyToRun: false,
        userStrings: [`Bearer ${fakeKey}`, "http://legacy.clr-service.net/api"],
      })
    );
    const report = await inspectApp(exePath);
    expect(report.kind).toBe("native");
    expect(report.summary.hardening).toContain("PE executable x86-64/64");
    expect(report.summary.dotnet).toMatchObject({
      runtimeVersion: "v8.0.0",
      flags: ["ILONLY", "STRONGNAMESIGNED"],
      readyToRun: false,
      userStrings: 2,
    });
    expect(report.findings.map((item) => item.ruleId)).toEqual(
      expect.arrayContaining(["ANVIL-APP-SECRET-AWS", "ANVIL-APP-HTTP-ENDPOINT", "ANVIL-NATIVE-UNSIGNED"])
    );
    expect(report.findings.map((item) => item.ruleId)).not.toContain("ANVIL-NATIVE-NO-CFG");
    expect(JSON.stringify(report)).not.toContain(fakeKey);
    const formatted = formatAppReport(report);
    expect(formatted).toContain("hardening");
    expect(formatted).toContain("\n.NET:\n");
    expect(formatted).toContain("v8.0.0");
  });
});
