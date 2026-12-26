import { execFile } from "node:child_process";

/** `.gitattributes` can mark source as binary and hide its diff, so diffs are read as text, without real binaries. */
export const TEXT_DIFF = ["--text", "--no-ext-diff", "--no-textconv", "--no-color"];
export const NOT_BINARY = [
  "png,jpg,jpeg,gif,webp,avif,ico,bmp,tiff,psd,pdf,zip,gz,tgz,bz2,xz,zst,7z,rar,jar,war,wasm,so,dylib,dll,exe,bin,a,o",
  "class,pyc,woff,woff2,ttf,otf,eot,mp3,mp4,mov,avi,webm,wav,ogg,flac,db,sqlite,sqlite3,parquet,npy,npz,pt,onnx,pkl",
]
  .join(",")
  .split(",")
  .map((ext) => `:(exclude,icase,glob)**/*.${ext}`);

const MAX_TAIL = 4000;
export const tail = (text: string, size = MAX_TAIL) => (text.length > size ? "…" + text.slice(-size) : text);

/** Runs git and returns stdout only: warnings on stderr (such as Windows CRLF notices) must not mix into parsed output. */
export function git(root: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    // anvil-disable-next-line ANVIL-R002 -- fixed "git" executable with an argument array, no shell
    execFile(
      "git",
      args,
      { cwd: root, timeout: 60_000, maxBuffer: 256 * 1024 * 1024, encoding: "utf8", windowsHide: true },
      (error, stdout, stderr) => {
        if (error) reject(new Error(`git ${args.join(" ")} failed: ${tail(`${stdout}${stderr}`, 300)}`));
        else resolve(stdout);
      }
    );
  });
}
