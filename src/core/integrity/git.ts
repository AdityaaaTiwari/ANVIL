import { gitExecutable } from "../git-executable.js";
import { execFile, spawn } from "node:child_process";

/** `.gitattributes` can mark source as binary and hide its diff, so diffs are read as text, without real binaries. */
export const TEXT_DIFF = [
  "--text",
  "--no-ext-diff",
  "--no-textconv",
  "--no-color",
  // `diff.mnemonicPrefix` and `diff.noprefix` in a person's Git settings change the names in the diff headers.
  "--src-prefix=a/",
  "--dst-prefix=b/",
];
export const NOT_BINARY = [
  "png,jpg,jpeg,gif,webp,avif,ico,bmp,tiff,psd,pdf,zip,gz,tgz,bz2,xz,zst,7z,rar,jar,war,wasm,so,dylib,dll,exe,bin,a,o",
  "class,pyc,woff,woff2,ttf,otf,eot,mp3,mp4,mov,avi,webm,wav,ogg,flac,db,sqlite,sqlite3,parquet,npy,npz,pt,onnx,pkl",
]
  .join(",")
  .split(",")
  .map((ext) => `:(exclude,icase,glob)**/*.${ext}`);

const ESCAPES: Record<string, number> = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13 };
/**
 * A file name from a `---` or `+++` line. Git puts a name with a quote, a backslash or a control character (and, by
 * default, any letter outside ASCII) in double quotes and writes its bytes as escapes.
 */
export function headerName(line: string): string {
  let name = line.slice(4).replace(/[\t\r]+$/, "");
  if (/^".*"$/.test(name)) {
    const bytes: Buffer[] = [];
    for (const [part, octal, letter] of name.slice(1, -1).matchAll(/\\([0-7]{3})|\\(.)|[^\\]+/g))
      bytes.push(
        octal
          ? Buffer.from([parseInt(octal, 8)])
          : letter
            ? Buffer.from(letter in ESCAPES ? [ESCAPES[letter]!] : letter)
            : Buffer.from(part)
      );
    name = Buffer.concat(bytes).toString("utf8");
  }
  return name === "/dev/null" ? name : name.replace(/^[ab]\//, "");
}

const MAX_TAIL = 4000;
export const tail = (text: string, size = MAX_TAIL) => (text.length > size ? "…" + text.slice(-size) : text);

/** Runs git and returns stdout only: warnings on stderr (such as Windows CRLF notices) must not mix into parsed output. */
export function git(root: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    // anvil-disable-next-line ANVIL-R002 -- fixed "git" executable with an argument array, no shell
    execFile(
      gitExecutable(),
      // Names of files are read from the output, so Git must not turn letters outside ASCII into escapes.
      ["-c", "core.quotePath=false", ...args],
      { cwd: root, timeout: 60_000, maxBuffer: 256 * 1024 * 1024, encoding: "utf8", windowsHide: true },
      (error, stdout, stderr) => {
        if (error) reject(new Error(`git ${args.join(" ")} failed: ${tail(`${stdout}${stderr}`, 300)}`));
        else resolve(stdout);
      }
    );
  });
}

/**
 * `git show <rev>:<path>` for many files from one process. Starting git costs tens of milliseconds on Windows, and a
 * check reads the old version of every changed file.
 */
export function readBlobs(root: string, rev: string, files: string[]): Promise<Map<string, string>> {
  const wanted = files.filter((file) => !/[\r\n]/.test(file));
  return new Promise((resolve, reject) => {
    // anvil-disable-next-line ANVIL-R002 -- fixed "git" executable with an argument array, no shell
    const child = spawn(gitExecutable(), ["cat-file", "--batch"], { cwd: root, windowsHide: true });
    const chunks: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
    child.stderr.resume();
    child.stdin.on("error", () => undefined);
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) return reject(new Error("git cat-file failed with exit code " + code));
      const out = Buffer.concat(chunks);
      const blobs = new Map<string, string>();
      let at = 0;
      for (const file of wanted) {
        const end = out.indexOf(10, at);
        if (end < 0) return reject(new Error("git cat-file returned less than it was asked for"));
        const header = out.toString("utf8", at, end);
        at = end + 1;
        const found = / (blob|tree|commit|tag) (\d+)$/.exec(header);
        if (!found) continue; // the path does not exist in this revision
        const size = Number(found[2]);
        if (found[1] === "blob") blobs.set(file, out.toString("utf8", at, at + size));
        at += size + 1;
      }
      resolve(blobs);
    });
    child.stdin.end(wanted.map((file) => rev + ":" + file + "\n").join(""));
  });
}
