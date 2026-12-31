import { readFile } from "node:fs/promises";
import { builtinModules } from "node:module";
import path from "node:path";
import { TEST_FILE } from "./patterns.js";
import type { FileDiff } from "./diff.js";
import type { IntegrityIssue } from "./types.js";

/**
 * New imports of packages that the project does not declare. Agents invent package names, or use one that happens to
 * be installed on this machine. An invented name may also belong to someone who registered it to be installed.
 */
const JS_FILE = /\.(?:[cm]?[jt]sx?|vue|svelte|astro)$/;
const BUILTIN = new Set(builtinModules);
/** `import a from "x"`, `export … from "x"`, `import "x"` and `const a = require("x")` at the start of a line. */
const JS_IMPORT =
  /^(?:import\s+(?!type\b)(?:[\w*${},\s]+\s+from\s+)?|export\s+(?!type\b)[\w*{},\s]+\s+from\s+|\}\s*from\s+|(?:const|let|var)\s+[\w${},:\s]+=\s*require\(\s*)["']([^"']+)["']/;
const PY_IMPORT = /^(?:from\s+([A-Za-z_]\w*)(?:\.[\w.]+)?\s+import\b|import\s+([A-Za-z_]\w*))/;

const STDLIB = new Set(
  "__future__ _thread abc aifc antigravity argparse array ast asynchat asyncio asyncore atexit audioop base64 bdb binascii binhex bisect builtins bz2 cProfile calendar cgi cgitb chunk cmath cmd code codecs codeop collections colorsys compileall compression concurrent configparser contextlib contextvars copy copyreg crypt csv ctypes curses dataclasses datetime dbm decimal difflib dis distutils doctest email encodings ensurepip enum errno faulthandler fcntl filecmp fileinput fnmatch formatter fractions ftplib functools gc genericpath getopt getpass gettext glob graphlib grp gzip hashlib heapq hmac html http idlelib imaplib imghdr imp importlib inspect io ipaddress itertools json keyword lib2to3 linecache locale logging lzma mailbox mailcap marshal math mimetypes mmap modulefinder msilib msvcrt multiprocessing netrc nis nntplib nt ntpath nturl2path numbers opcode operator optparse os ossaudiodev parser pathlib pdb pickle pickletools pipes pkgutil platform plistlib poplib posix posixpath pprint profile pstats pty pwd py_compile pyclbr pydoc pydoc_data pyexpat queue quopri random re readline reprlib resource rlcompleter runpy sched secrets select selectors shelve shlex shutil signal site smtpd smtplib sndhdr socket socketserver spwd sqlite3 sre_compile sre_constants sre_parse ssl stat statistics string stringprep struct subprocess sunau symbol symtable sys sysconfig syslog tabnanny tarfile telnetlib tempfile termios test textwrap this threading time timeit tkinter token tokenize tomllib trace traceback tracemalloc tty turtle turtledemo types typing unicodedata unittest urllib uu uuid venv warnings wave weakref webbrowser winreg winsound wsgiref xdrlib xml xmlrpc zipapp zipfile zipimport zlib zoneinfo pip setuptools pkg_resources wheel typing_extensions _pytest pytest conftest".split(
    " "
  )
);
/** Import names that say nothing about the name of the package. */
const PY_NAMES: Record<string, string> = {
  attr: "attrs",
  bs4: "beautifulsoup4",
  Crypto: "pycryptodome",
  cv2: "opencv",
  docx: "pythondocx",
  fitz: "pymupdf",
  gi: "pygobject",
  git: "gitpython",
  MySQLdb: "mysqlclient",
  PIL: "pillow",
  pptx: "pythonpptx",
  skimage: "scikitimage",
  sklearn: "scikitlearn",
  yaml: "yaml",
  zmq: "zmq",
};
const plain = (name: string) => name.toLowerCase().replace(/[-_.]/g, "");

/** `@scope/name/part` → `@scope/name`. Undefined for paths, aliases and names with a scheme. */
export function packageOf(specifier: string): string | undefined {
  if (!/^(?:@[a-z0-9][\w.~-]*\/)?[a-z0-9][\w.~-]*(?:\/|$)/i.test(specifier) || /[:?!]/.test(specifier))
    return undefined;
  const parts = specifier.split("/");
  const name = specifier.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0]!;
  return BUILTIN.has(name) || BUILTIN.has(specifier) ? undefined : name;
}

type Listed = readonly string[];

/** Folders from the file up to the top, each with a trailing slash; the top is "". */
function above(file: string): string[] {
  const folders: string[] = [];
  for (let folder = path.posix.dirname(file); folder !== "."; folder = path.posix.dirname(folder))
    folders.push(folder + "/");
  return [...folders, ""];
}

const read = (root: string, file: string) => readFile(path.join(root, file), "utf8").catch(() => "");

export async function undeclaredImports(
  root: string,
  diffs: Map<string, FileDiff>,
  listed: Listed,
  /** Whether the code before the change already imported the package. */
  usedBefore: (name: string, language: "js" | "python") => Promise<boolean>
): Promise<IntegrityIssue[]> {
  const files = new Set(listed);
  const cache = new Map<string, Promise<string>>();
  const text = (file: string) => cache.get(file) ?? cache.set(file, read(root, file)).get(file)!;
  const issues: IntegrityIssue[] = [];
  let own: Promise<Set<string>> | undefined;
  /** Names of the packages in this repository. */
  const workspaces = () =>
    (own ??= Promise.all(
      [...files]
        .filter((f) => /(?:^|\/)package\.json$/.test(f))
        .slice(0, 500)
        .map(text)
    ).then((all) => new Set(all.flatMap((t) => /"name"\s*:\s*"([^"]+)"/.exec(t)?.[1] ?? []))));

  const javascript = async (
    file: string,
    name: string,
    specifier: string
  ): Promise<IntegrityIssue["severity"] | "fine"> => {
    const folders = above(file);
    const manifests: string[] = [];
    // A deleted file is still in Git's list, and has no text.
    for (const folder of folders)
      if (files.has(folder + "package.json") && (await text(folder + "package.json")))
        manifests.push(folder + "package.json");
    if (!manifests.length || folders.some((f) => files.has(f + "deno.json") || files.has(f + "deno.jsonc")))
      return "fine";
    const types = "@types/" + name.replace(/^@/, "").replace("/", "__");
    for (const manifest of manifests) {
      const content = await text(manifest);
      // The name anywhere in the file: also overrides, aliases, `imports` and bundled dependencies.
      if (content.includes(`"${name}"`) || (TEST_FILE.test(file) && content.includes(`"${types}"`))) return "fine";
    }
    if ((await workspaces()).has(name)) return "fine";
    // `components/Button` with a base folder, and aliases in the settings of a bundler, a compiler or a test runner.
    const head = specifier.split("/")[0]!;
    if (
      folders.some((f) =>
        [...files].some((other) => other.startsWith(f + head + "/") || other.startsWith(f + "src/" + head))
      )
    )
      return "fine";
    const settings = [...files].filter(
      (f) =>
        folders.includes(f.slice(0, f.lastIndexOf("/") + 1)) &&
        /(?:config|tsconfig|jsconfig|importmap|\.babelrc|metro|webpack|rollup|vite)[\w.-]*$/i.test(f)
    );
    for (const setting of settings) {
      const content = await text(setting);
      if (content.includes(head) || /\bbaseUrl\b/.test(content)) return "fine";
    }
    const locks = folders.flatMap((f) =>
      ["package-lock.json", "yarn.lock", "pnpm-lock.yaml", "bun.lock", "npm-shrinkwrap.json"].map((l) => f + l)
    );
    const lock = locks.find((l) => files.has(l));
    // In the lock file only because another package needs it: it works until that package changes.
    if (!lock || (await text(lock)).includes(name)) return "medium";
    return undefined;
  };

  const python = async (file: string, name: string): Promise<boolean> => {
    if (STDLIB.has(name) || name.startsWith("_")) return true;
    if (
      [...files].some(
        (f) =>
          f.endsWith(`/${name}.py`) ||
          f === `${name}.py` ||
          f.includes(`/${name}/`) ||
          f.startsWith(name + "/") ||
          f.endsWith(`/${name}.pyi`)
      )
    )
      return true;
    const manifests = [...files].filter((f) =>
      /(?:^|\/)(?:pyproject\.toml|setup\.(?:py|cfg)|Pipfile(?:\.lock)?|poetry\.lock|uv\.lock|pdm\.lock|pixi\.(?:toml|lock)|tox\.ini|noxfile\.py|environment[\w.-]*\.ya?ml|(?:requirements|constraints|dev|test)[\w.-]*\.(?:txt|in)|requirements\/[^/]+)$/i.test(
        f
      )
    );
    if (!manifests.length) return true;
    const wanted = plain(PY_NAMES[name] ?? name);
    for (const manifest of manifests.slice(0, 60)) if (plain(await text(manifest)).includes(wanted)) return true;
    return false;
  };

  /** Tests that build their own project name the version there: `useSandbox(["elysia@1.4.32"])`. */
  const testLines = [...diffs].filter(([file]) => TEST_FILE.test(file)).flatMap(([, { added }]) => added);
  const installedByTests = (name: string) =>
    testLines.some((line) =>
      new RegExp(`["'\x60 ]${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}@[\\^~]?\\d`).test(line)
    );

  for (const [file, { added }] of diffs) {
    if (/(?:^|\/)(?:docs?|examples?|fixtures?|templates?|__fixtures__|testdata|node_modules|vendor)\//.test(file))
      continue;
    const seen = new Set<string>();
    for (const line of added) {
      if (JS_FILE.test(file)) {
        const specifier = JS_IMPORT.exec(line)?.[1];
        const name = specifier && packageOf(specifier);
        if (!name || seen.has(name)) continue;
        seen.add(name);
        if (installedByTests(name)) continue;
        const verdict = await javascript(file, name, specifier);
        if (verdict === "fine" || (await usedBefore(name, "js"))) continue;
        issues.push({
          kind: "undeclared-import",
          file,
          ...(verdict ? { severity: verdict } : {}),
          detail: `${name} is not in package.json${verdict ? "" : " or the lock file"}: ${line.trim().slice(0, 100)}`,
        });
      } else if (file.endsWith(".py")) {
        const match = PY_IMPORT.exec(line);
        const name = match?.[1] ?? match?.[2];
        if (!name || seen.has(name)) continue;
        seen.add(name);
        if ((await python(file, name)) || (await usedBefore(name, "python"))) continue;
        issues.push({
          kind: "undeclared-import",
          file,
          severity: "medium",
          detail: `${name} is not in the project's requirements: ${line.trim().slice(0, 100)}`,
        });
      }
    }
  }
  return issues;
}
