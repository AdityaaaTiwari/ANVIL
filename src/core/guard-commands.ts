/**
 * Reads a shell command the way a shell does: which programs run, with which arguments, and what is piped into what.
 * The patterns in `harness-hooks.ts` look for known text. These rules look at what a command does, so
 * `find . -delete` is a mass delete and `git commit -m "find . -delete"` is not.
 */
export interface CommandFinding {
  decision: "ask" | "deny";
  ruleId: string;
  reason: string;
}

interface Stage {
  words: string[];
  /** Files read with `<`. */
  input: string[];
  /** Files written with `>`. */
  output: string[];
  /** Those of them that lose what they had: `>`, not `>>`. */
  replaced: string[];
  /** Text given with `<<` or `<<<`. */
  text?: string;
}
interface Script {
  /** Stages joined by `|`. */
  pipelines: Stage[][];
  /** Commands inside `$(…)`, backticks and `<(…)`. */
  inner: string[];
  /** Start and end of here-documents that are only written to a file or printed. */
  plain: Array<[number, number]>;
}

const MAX_LENGTH = 100_000;
const MAX_DEPTH = 4;

/** Index of the bracket that closes the one before `start`. */
function closing(text: string, start: number): number {
  let depth = 1;
  let quote = "";
  for (let i = start; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === "\\" && quote !== "'") i++;
    else if (quote) quote = ch === quote ? "" : quote;
    else if (ch === "'" || ch === '"') quote = ch;
    else if (ch === "(") depth++;
    else if (ch === ")" && --depth === 0) return i;
  }
  return text.length;
}

export function parseShell(text: string): Script {
  const script: Script = { pipelines: [], inner: [], plain: [] };
  let pipeline: Stage[] = [];
  let stage: Stage = { words: [], input: [], output: [], replaced: [] };
  let append = false;
  let word: string | undefined;
  /** What the next word is: an argument, a file read with `<`, a file written, the end mark of a here-document. */
  let next: "word" | "input" | "output" | "heredoc" | "herestring" = "word";
  const heredocs: Array<{ stage: Stage; mark: string }> = [];

  const endWord = () => {
    if (word === undefined) return;
    if (next === "word") stage.words.push(word);
    else if (next === "input") stage.input.push(word);
    else if (next === "output") {
      stage.output.push(word);
      if (!append) stage.replaced.push(word);
    } else if (next === "herestring") stage.text = word;
    else if (next === "heredoc") heredocs.push({ stage, mark: word.replace(/^-/, "") });
    next = "word";
    word = undefined;
  };
  const endStage = () => {
    endWord();
    if (stage.words.length || stage.input.length || stage.output.length) pipeline.push(stage);
    stage = { words: [], input: [], output: [], replaced: [] };
  };
  const endPipeline = () => {
    endStage();
    if (pipeline.length) script.pipelines.push(pipeline);
    pipeline = [];
  };
  /** Takes `$(…)` or a backtick command at `i`, and returns the index of its last character. */
  const substitution = (i: number): number | undefined => {
    if (text[i] === "$" && text[i + 1] === "(" && text[i + 2] !== "(") {
      const end = closing(text, i + 2);
      script.inner.push(text.slice(i + 2, end));
      word = (word ?? "") + text.slice(i, end + 1);
      return end;
    }
    if (text[i] === "`") {
      const end = text.indexOf("`", i + 1);
      if (end < 0) return undefined;
      script.inner.push(text.slice(i + 1, end));
      word = (word ?? "") + text.slice(i, end + 1);
      return end;
    }
    return undefined;
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === "'") {
      const end = text.indexOf("'", i + 1);
      word = (word ?? "") + text.slice(i + 1, end < 0 ? text.length : end);
      i = end < 0 ? text.length : end;
    } else if (ch === '"') {
      word ??= "";
      for (i++; i < text.length && text[i] !== '"'; i++) {
        if (text[i] === "\\" && /["\\$`]/.test(text[i + 1] ?? "")) word += text[++i];
        else {
          const end = substitution(i);
          if (end === undefined) word += text[i];
          else i = end;
        }
      }
    } else if (ch === "\\") {
      // A backslash is an escape before a space or a sign, and a folder separator in a Windows path.
      const after = text[i + 1] ?? "";
      if (after === "\n") i++;
      else if (/[\s"'$`;&|<>()*?#\\{}!]/.test(after)) word = (word ?? "") + text[++i];
      else word = (word ?? "") + ch;
    } else if (ch === "#" && word === undefined) {
      const end = text.indexOf("\n", i);
      i = (end < 0 ? text.length : end) - 1;
    } else if (ch === "\n") {
      endPipeline();
      for (const doc of heredocs.splice(0)) {
        const lines: string[] = [];
        const start = i + 1;
        while (i < text.length) {
          const end = text.indexOf("\n", i + 1);
          const line = text.slice(i + 1, end < 0 ? text.length : end);
          i = end < 0 ? text.length : end;
          if (line.trim() === doc.mark) break;
          lines.push(line);
        }
        doc.stage.text = lines.join("\n");
        const alone = script.pipelines.some((stages) => stages.length === 1 && stages[0] === doc.stage);
        if (alone && /^(?:cat|tee)$/.test(doc.stage.words[0] ?? ""))
          script.plain.push([start, Math.min(i + 1, text.length)]);
      }
    } else if (/\s/.test(ch)) endWord();
    else if (ch === "<" || ch === ">") {
      if (text[i + 1] === "(") {
        const end = closing(text, i + 2);
        script.inner.push(text.slice(i + 2, end));
        word = (word ?? "") + text.slice(i, end + 1);
        i = end;
        continue;
      }
      // `2>` and `&>`: the number belongs to the redirection.
      if (word !== undefined && /^\d$/.test(word)) word = undefined;
      endWord();
      if (ch === ">") {
        append = text[i + 1] === ">";
        while (/[>&|]/.test(text[i + 1] ?? "")) i++;
        next = "output";
      } else if (text.startsWith("<<<", i)) {
        i += 2;
        next = "herestring";
      } else if (text[i + 1] === "<") {
        i++;
        next = "heredoc";
      } else next = "input";
    } else if (ch === "|") {
      if (text[i + 1] === "|") {
        i++;
        endPipeline();
      } else {
        if (text[i + 1] === "&") i++;
        endStage();
      }
    } else if (ch === "&" && text[i + 1] === ">") endWord();
    else if (ch === ";" || ch === "&" || ch === "(" || ch === ")") endPipeline();
    else {
      const end = substitution(i);
      if (end === undefined) word = (word ?? "") + ch;
      else i = end;
    }
  }
  endPipeline();
  return script;
}

/** The command without the text it only writes to a file: a note about a dangerous command runs nothing. */
export function withoutWrittenText(command: string): string {
  if (!command.includes("<<") || command.length > MAX_LENGTH) return command;
  let kept = "";
  let from = 0;
  for (const [start, end] of parseShell(command).plain) {
    kept += command.slice(from, start);
    from = end;
  }
  return (kept + command.slice(from)).trimEnd();
}

const KEYWORDS = new Set(["if", "then", "elif", "else", "while", "until", "do", "!", "{", "time"]);
/** Programs that run another program, with those of their options that take a value. */
const WRAPPERS: Record<string, RegExp> = {
  sudo: /^-[ughpCDrtTR]$/,
  doas: /^-[uC]$/,
  env: /^-[uCS]$/,
  nohup: /^$/,
  command: /^$/,
  builtin: /^$/,
  exec: /^-a$/,
  nice: /^-n$/,
  ionice: /^-[cn]$/,
  stdbuf: /^$/,
  setsid: /^$/,
  busybox: /^$/,
  xargs: /^-[IndPLsaE]$/,
};

interface Program {
  name: string;
  args: string[];
  /** Its last arguments come from the program before it. */
  xargs: boolean;
}

function programOf(stage: Stage): Program | undefined {
  let words = stage.words;
  let xargs = false;
  for (;;) {
    while (words.length && (KEYWORDS.has(words[0]!) || /^[A-Za-z_]\w*\+?=/.test(words[0]!))) words = words.slice(1);
    if (!words.length) return undefined;
    const name = words[0]!
      .replace(/^.*[\\/]/, "")
      .replace(/\.exe$/i, "")
      .toLowerCase();
    if (name === "timeout") {
      const at = words.findIndex((word, i) => i > 0 && /^\d/.test(word) && !/^-[ks]$/.test(words[i - 1]!));
      if (at < 0) return { name, args: words.slice(1), xargs };
      words = words.slice(at + 1);
      continue;
    }
    if (!Object.hasOwn(WRAPPERS, name)) return { name, args: words.slice(1), xargs };
    if (name === "xargs") xargs = true;
    let i = 1;
    while (i < words.length && words[i]!.startsWith("-")) i += WRAPPERS[name]!.test(words[i]!) ? 2 : 1;
    if (i >= words.length) return { name, args: words.slice(1), xargs };
    words = words.slice(i);
  }
}

const base = (file: string) => file.replace(/[\\/]+$/, "").replace(/^.*[\\/]/, "");
const flag = (args: string[], short: RegExp, long: RegExp) =>
  args.some((arg) => long.test(arg) || (/^-[A-Za-z]+$/.test(arg) && short.test(arg)));
const paths = (args: string[]) => args.filter((arg) => !arg.startsWith("-"));

/** Leftovers of builds and editors that a project makes again by itself. */
const JUNK =
  /^(?:\*?\.(?:py[co]|o|obj|class|log|tmp|temp|bak|swp|swo|orig|rej|gcda|gcno|gcov|profraw|tsbuildinfo|DS_Store)|\*~|\.DS_Store|Thumbs\.db|desktop\.ini|\*\.egg-info|\*?__pycache__\*?|\*\.py\[(?:co|cod|oc)\])$/;
const TEMP = /^(?:\/tmp|\/var\/tmp|\$\{?(?:TMPDIR|RUNNER_TEMP|TMP|TEMP)\}?|\$env:TEMP|%TEMP%)[\\/][^\\/.*]/;
const ROOT =
  /^(?:\/|\/\*|~|~\/\*?|\$\{?HOME\}?(?:\/\*?)?|\$env:USERPROFILE|%USERPROFILE%|\.\.(?:\/\*?)?|\/(?:etc|usr|bin|var|boot|lib|opt|home|Users|System)(?:\/\*?)?|[A-Za-z]:[\\/]*\*?)$/;

/** A file that holds a password or key. Examples and public keys do not. */
const SECRET =
  /(?:^|[\\/@=:])(?:\.env(?:\.(?!example\b|sample\b|template\b|dist\b)[\w-]+)*|id_(?:rsa|ed25519|ecdsa|dsa)|[^\\/]+\.(?:pem|p12|pfx|key|keystore|jks)|credentials\.json|service-?account[\w-]*\.json|\.npmrc|\.pypirc|\.netrc|_netrc|\.git-credentials|\.pgpass|\.vault-token|\.aws[\\/]credentials|\.kube[\\/]config|\.docker[\\/]config\.json)$/i;

const ask = (ruleId: string, reason: string): CommandFinding => ({ decision: "ask", ruleId, reason });
const deny = (ruleId: string, reason: string): CommandFinding => ({ decision: "deny", ruleId, reason });

/** Code and settings that people write by hand. An empty `__init__.py` is normal. */
const WRITTEN =
  /(?<!__init__)\.(?:[cm]?[jt]sx?|vue|svelte|py|go|rs|java|kts?|cs|rb|php|swift|c|cc|cpp|h|hpp|scala|dart|sql|css|scss|html|ya?ml|toml|json|tf|md)$|(?:^|[\\/])(?:Dockerfile|Makefile)$/i;
/** `> a.js`, `: > a.js`, `cat /dev/null > a.js`, `echo -n > a.js`: the file is empty afterwards. */
function emptied(stage: Stage, program: Program | undefined): string[] {
  const { name, args } = program ?? { name: ":", args: [] };
  const nothing =
    /^(?::|true)$/.test(name) ||
    (name === "cat" && args.length === 1 && args[0] === "/dev/null") ||
    (/^(?:echo|printf)$/.test(name) && args.every((arg) => arg === "" || arg === "-n"));
  if (nothing && !stage.input.length && stage.text === undefined) return stage.replaced;
  const target = args.find((arg) => arg.startsWith("of="));
  return name === "dd" && target && args.some((arg) => /^if=\/dev\/(?:null|zero)$/.test(arg)) ? [target.slice(3)] : [];
}

const DELETE_MANY = "Deletes many files at once. Name the files, or list them first without deleting.";
const bulk = () => ask("GUARD-BULK-DELETE", DELETE_MANY);

const DELETES = new Set(["rm", "unlink", "shred", "rmdir", "del", "erase", "rd", "remove-item", "ri", "trash"]);

export interface GuardContext {
  /** True for a build folder or a temporary path, which may go without asking. */
  isBuildTarget: (target: string) => boolean;
}

function safeFind(args: string[], context: GuardContext): boolean {
  const at = args.findIndex((arg) => /^[-(!]/.test(arg));
  const roots = args.slice(0, at < 0 ? args.length : at);
  if (roots.length && roots.every((root) => context.isBuildTarget(root) || TEMP.test(root))) return true;
  // `-o` and `!` can widen the match beyond the names that are listed.
  if (args.some((arg) => /^(?:!|-not)$/.test(arg))) return false;
  const names = args.filter((_, i) => /^-i?name$/.test(args[i - 1] ?? ""));
  return (
    names.length > 0 && names.every((name) => JUNK.test(name) || (!name.includes("*") && context.isBuildTarget(name)))
  );
}

function deletion(program: Program, first: Program | undefined, context: GuardContext): CommandFinding | undefined {
  const { name, args } = program;
  const free = (target: string) => context.isBuildTarget(target) || TEMP.test(target);

  if (name === "find" || name === "fd" || name === "fdfind") {
    const at = args.findIndex((arg) => /^-(?:exec|execdir|ok|okdir|x|X)$|^--exec(?:-batch)?$/.test(arg));
    const runs = at < 0 ? "" : base(args[at + 1] ?? "").toLowerCase();
    if (!args.includes("-delete") && !DELETES.has(runs)) return undefined;
    return name === "find" && safeFind(args, context) ? undefined : bulk();
  }
  if (program.xargs && DELETES.has(name))
    return first?.name === "find" && safeFind(first.args, context) ? undefined : bulk();

  if (name === "rm") {
    const targets = paths(args);
    if (flag(args, /[rR]/, /^--recursive$/)) {
      if (targets.some((target) => ROOT.test(target)))
        return deny("GUARD-RM-ROOT", "Recursive delete of a system, home or parent directory.");
      return targets.length && targets.every(free) ? undefined : ask("GUARD-RM-RF", "Recursive delete.");
    }
    return targets.some(
      (target) => /^(?:\*|\.\*|\*\.\*|\*\*)$/.test(base(target)) && !free(target.replace(/[\\/][^\\/]*$/, ""))
    )
      ? bulk()
      : undefined;
  }
  if (name === "remove-item" || name === "ri") {
    if (first && !paths(args).length) return bulk();
    if (!args.some((arg) => /^-r(?:e(?:c(?:u(?:r(?:s(?:e)?)?)?)?)?)?$/i.test(arg))) return undefined;
    const targets = paths(args);
    if (targets.some((target) => ROOT.test(target)))
      return deny("GUARD-RM-ROOT", "Recursive delete of a system, home or parent directory.");
    return targets.length && targets.every(free) ? undefined : ask("GUARD-RM-RF", "Recursive delete.");
  }
  // cmd.exe: `del /s` walks into subfolders, `rd /s` removes a whole tree.
  if (/^(?:del|erase|rd|rmdir)$/.test(name) && args.some((arg) => /^\/s$/i.test(arg))) {
    const targets = args.filter((arg) => !/^\/\w$/.test(arg));
    return targets.length && targets.every(free) ? undefined : bulk();
  }
  if (/^(?:del|erase)$/.test(name) && args.some((arg) => /^\*(?:\.\*)?$/.test(arg))) return bulk();
  if (name === "shred")
    return paths(args).every(free)
      ? undefined
      : ask("GUARD-OVERWRITE", "Destroys a file so that it cannot be recovered.");
  const overwritten =
    name === "truncate"
      ? paths(args).filter((_, i, all) => i > 0 || !/^[+-]?\d+\w*$/.test(all[0]!))
      : name === "cp" && paths(args)[0] === "/dev/null"
        ? paths(args).slice(1)
        : [];
  if (overwritten.some((target) => !free(target) && !JUNK.test(base(target).replace(/^[^.]+/, "*"))))
    return ask("GUARD-OVERWRITE", "Empties a file. Its content is lost if it is not in Git.");
  if ((name === "mv" || name === "move") && /^(?:\/dev\/null|nul)$/i.test(args.at(-1) ?? ""))
    return ask("GUARD-OVERWRITE", "Moves files to nowhere, which deletes them.");
  if (name === "rsync" && args.some((arg) => /^--(?:delete|del$|remove-source-files)/.test(arg)))
    return free(args.at(-1) ?? "") || flag(args, /n/, /^--dry-run$/)
      ? undefined
      : ask("GUARD-BULK-DELETE", "Deletes every file in the target that is not in the source.");
  if (name === "robocopy" && args.some((arg) => /^\/(?:mir|purge)$/i.test(arg)))
    return ask("GUARD-BULK-DELETE", "Deletes every file in the target that is not in the source.");
  return undefined;
}

const SENDS = "Sends a secret file or the environment to another machine.";
const DELETE_CALL =
  /\b(?:shutil\.rmtree|os\.(?:remove|unlink|rmdir|removedirs)|rmtree|(?:fs|fsp|promises)?\.?(?:rmSync|rmdirSync|unlinkSync)|(?:fs|fsp|promises|\))\.(?:rm|rmdir|unlink)|rimraf(?:\.sync)?|FileUtils\.(?:rm\w*|remove\w*)|File\.(?:delete|unlink)|Dir\.(?:delete|rmdir)|Deno\.remove(?:Sync)?|remove_tree)\s*(?:\(\s*)?|\.(?:unlink|rmdir)\s*\(\s*\)|(?<![\w$/.])unlink\b(?!\/)\s*(?:\(\s*)?|["']unlink["']/g;

/** `python -c`, `node -e` and the like, or a script on standard input. */
function inlineCode(program: Program, stage: Stage): string | undefined {
  const interpreter = /^(python[\d.]*|py|node|nodejs|bun|deno|perl|ruby|php)$/.exec(program.name)?.[1];
  if (!interpreter) return undefined;
  const { args } = program;
  if (interpreter === "deno" && args[0] === "eval") return args.slice(1).join(" ");
  const option = /^(?:-\w*[ceErp]|--eval|--print)$/;
  const at = args.findIndex((arg) => option.test(arg));
  if (at >= 0) return args[at + 1] ?? "";
  const joined = args.find((arg) => /^(?:--eval|--print)=/.test(arg));
  if (joined) return joined.slice(joined.indexOf("=") + 1);
  return args.every((arg) => arg.startsWith("-")) ? stage.text : undefined;
}

const CODE_RUNS =
  /\b(?:system|exec|execSync|popen|Popen|run|call|check_call|check_output|passthru|shell_exec)\s*\(\s*(["'`])([\s\S]*?)\1/g;
const CODE_SENDS =
  /\b(?:requests\.(?:post|put|patch|request)|urlopen|fetch|axios|http\.request|https\.request|Net::HTTP|LWP|curl_exec|socket)\b/;

function inspectCode(code: string, context: GuardContext, depth: number): CommandFinding | undefined {
  for (const run of code.matchAll(CODE_RUNS)) {
    const found = inspectCommand(run[2]!, context, depth + 1);
    if (found) return found;
  }
  if (CODE_SENDS.test(code) && [...code.matchAll(/(["'`])([^"'`\n]+)\1/g)].some((text) => SECRET.test(text[2]!)))
    return ask("GUARD-SECRET-SEND", SENDS);
  for (const call of code.matchAll(DELETE_CALL)) {
    // `path.join('dist')` and variables are unknown, so only a plain name of a build folder may go.
    const literal = /^(["'])([^"']*)\1\s*[,)]/.exec(code.slice(call.index + call[0].length));
    if (!literal || !(context.isBuildTarget(literal[2]!) || TEMP.test(literal[2]!)))
      return ask("GUARD-INLINE-DELETE", "Runs inline code that deletes files.");
  }
  return undefined;
}

const DOWNLOADS = new Set(["curl", "wget", "iwr", "irm", "invoke-webrequest", "invoke-restmethod"]);
const SHELLS = /^(?:ba|z|da|k|fi)?sh$|^(?:pwsh|powershell)$/;
const RUNS_INPUT =
  /^(?:(?:ba|z|da|k|fi)?sh|pwsh|powershell|python[\d.]*|node|perl|ruby|php|bun|iex|invoke-expression|source|\.)$/;
const REMOTE = () => deny("GUARD-REMOTE-EXEC", "Downloads remote code and executes it without review.");

const secretIn = (words: string[]) => words.some((word) => SECRET.test(word));
const readsSecretInline = (word: string) =>
  [...word.matchAll(/\$\(([^)]*)\)|`([^`]*)`/g)].some((m) => {
    const inner = (m[1] ?? m[2] ?? "").trim();
    return (
      /^(?:env|printenv|export -p)$/.test(inner) || secretIn(inner.split(/[\s<]+/).map((w) => w.replace(/["']/g, "")))
    );
  });

/** The program hands a secret, or everything it is given, to another machine. */
function sends(program: Program, stage: Stage, piped: boolean): boolean {
  const { name, args } = program;
  const given = piped || secretIn(stage.input);
  if (name === "curl" || DOWNLOADS.has(name) || name === "http" || name === "https" || name === "xh") {
    const data: string[] = [];
    let stdin = name !== "curl" && name !== "wget";
    for (let i = 0; i < args.length; i++) {
      const option =
        /^(?:-[a-zA-Z]*[dFT]|--(?:data(?:-\w+)*|form(?:-string)?|upload-file|json|post-file|post-data|body-file|body-data)|-(?:Body|InFile|Form))(?:=(.*))?$/i.exec(
          args[i]!
        );
      const near = /^-[dFT](.+)$/.exec(args[i]!);
      // `-f`, `-t` and `-D` are other options of curl, so the letter's case counts.
      if (
        option &&
        !(/^-[a-zA-Z]+$/.test(args[i]!) && !/[dFT]$/.test(args[i]!) && !/^-(?:Body|InFile|Form)$/i.test(args[i]!))
      )
        data.push(option[1] ?? args[i + 1] ?? "");
      else if (near) data.push(near[1]!);
      else if (name.startsWith("http") || name === "xh") data.push(...(/@/.test(args[i]!) ? [args[i]!] : []));
      if (readsSecretInline(args[i]!)) return true;
    }
    if (data.some((value) => /^@?-$|=@-$|^\/dev\/stdin$/.test(value))) stdin = true;
    // `--data .env` sends the text ".env"; a file needs `@`, except for the upload options.
    const files = data.filter(
      (value, i) =>
        value.includes("@") ||
        /^(?:-T|--upload-file|--post-file|--body-file|-InFile)/i.test(
          args[args.indexOf(data[i]!) - 1] ?? args.find((a) => a.endsWith("=" + value)) ?? ""
        )
    );
    return files.some((value) => SECRET.test(value.replace(/;.*$/, ""))) || (stdin && given);
  }
  if (/^(?:nc|ncat|netcat|socat|telnet)$/.test(name))
    return given || args.some((arg) => /(?:FILE|OPEN):/i.test(arg) && SECRET.test(arg));
  if (name === "ssh") return given;
  if (name === "scp" || name === "sftp" || name === "rsync") {
    const values = args.filter((arg, i) => !arg.startsWith("-") && !/^-(?:[iFoePcJlS]|-rsh)$/.test(args[i - 1] ?? ""));
    return (
      /^[^\\/]{2,}:/.test(values.at(-1) ?? "") && secretIn(values.slice(0, -1).filter((v) => !/^[^\\/]{2,}:/.test(v)))
    );
  }
  if (name === "aws" && args[0] === "s3" && /^(?:cp|mv|sync)$/.test(args[1] ?? "")) {
    const [from, to] = paths(args.slice(2));
    return /^s3:/.test(to ?? "") && (SECRET.test(from ?? "") || (from === "-" && given));
  }
  if (name === "gsutil" && args.includes("cp")) return secretIn(args) && !SECRET.test(args.at(-1) ?? "");
  if (name === "gh" && args[0] === "gist" && args[1] === "create") return given || secretIn(args);
  return false;
}

const READERS =
  /^(?:cat|less|more|head|tail|bat|batcat|type|get-content|gc|base64|xxd|od|hexdump|strings|nl|tac|cut|sort|uniq|paste|fold|rev|diff|cmp)$/;
/** These take a pattern or a program first, then files. */
const SEARCHERS = /^(?:grep|egrep|fgrep|rg|ag|awk|gawk|sed|jq|yq|select-string|findstr)$/;

function readsSecret(program: Program, stage: Stage): boolean {
  if (READERS.test(program.name)) return secretIn(program.args) || secretIn(stage.input);
  if (!SEARCHERS.test(program.name)) return false;
  if (
    /grep$|^rg$|^ag$/.test(program.name) &&
    flag(program.args, /[qclL]/, /^--(?:quiet|silent|count|files-with(?:out)?-match(?:es)?)$/)
  )
    return false;
  // `sed -i` edits the file and prints nothing.
  if (program.name === "sed" && program.args.some((arg) => /^-\w*i|^--in-place/.test(arg))) return false;
  const given = program.args.some((arg) => /^(?:-e|-f|--regexp|--file)$/.test(arg));
  return secretIn(paths(program.args).slice(given ? 0 : 1)) || secretIn(stage.input);
}

/** Deletes something that no local copy brings back. `args` holds the words after the program. */
const REMOTE_DELETE: Array<[RegExp, RegExp]> = [
  [
    /^aws$/,
    /^(?:.* )?(?:s3 rm\b.* --recursive|s3 rb\b|s3 sync\b.* --delete|[\w-]+ (?:delete|terminate|purge|deregister)-[\w-]+)/,
  ],
  [/^gcloud$/, /^(?:.* )?(?:delete|destroy)\b/],
  [/^gsutil$/, /^(?:-m )?(?:rb\b|rm\b.*(?:-\w*[rR]|\*))/],
  [/^az$/, /^(?:.* )?(?:delete|delete-batch|purge)\b/],
  [
    /^gh$/,
    /^(?:(?:repo|release|secret|variable|gist|run|cache|label|issue|environment|ssh-key) (?:delete|delete-asset)\b|repo archive\b|api\b.*(?:-X|--method)[= ]?DELETE\b)/i,
  ],
  [/^glab$/, /^(?:repo|release|variable) delete\b/],
  [
    /^docker$/,
    /^(?:system prune\b.*(?:-\w*a|--all|--volumes)|volume (?:rm|remove|prune)\b|(?:rm|container rm|rmi)\b.*\$\(|compose\b.* down\b.*(?:-\w*v\b|--volumes))/,
  ],
  [/^docker-compose$/, /\bdown\b.*(?:-\w*v\b|--volumes)/],
  [/^podman$/, /^(?:system (?:prune|reset)\b|volume (?:rm|prune)\b)/],
  [/^(?:pulumi|cdk|sst|serverless|sls|terragrunt|tofu)$/, /^(?:destroy|remove|down)\b|\bdestroy\b/],
  [/^heroku$/, /^(?:apps:destroy|pg:reset|addons:destroy|destroy)\b/],
  [/^(?:vercel|vc)$/, /^(?:remove|rm|env (?:rm|remove)|domains rm|project (?:rm|remove))\b/],
  [/^(?:netlify|ntl)$/, /^sites:delete\b/],
  [/^(?:fly|flyctl)$/, /^(?:.* )?(?:destroy|delete)\b/],
  [/^(?:wrangler)$/, /^(?:.* )?delete\b/],
  [/^firebase$/, /^(?:firestore:delete|database:remove|projects?:delete|hosting:disable)\b/],
  [/^supabase$/, /^(?:db reset|projects delete|functions delete)\b/],
  [/^npm$/, /^unpublish\b/],
  [/^cargo$/, /^yank\b/],
  [/^(?:dropdb|dropuser)$/, /^/],
  [/^redis-cli$/, /\bflush(?:all|db)\b/i],
  [/^(?:mongo|mongosh|mysql|psql|sqlite3)$/, /\bdropDatabase\s*\(|\.drop\s*\(\s*\)|\bdeleteMany\s*\(\s*\{\s*\}/],
  [/^prisma$/, /^(?:migrate reset|db push\b.*--(?:force-reset|accept-data-loss))/],
  [/^(?:rails|rake)$/, /^db:(?:drop|reset|purge|truncate_all|migrate:reset)\b/],
  [/^(?:artisan)$/, /^(?:migrate:(?:fresh|reset|refresh)|db:wipe)\b/],
  [/^(?:manage\.py|django-admin)$/, /^(?:flush|reset_db)\b/],
  [/^helm$/, /^(?:.* )?delete\b/],
  [/^kubectl$/, /^(?:.* )?(?:drain\b|scale\b.*--replicas[= ]0\b)/],
  [/^crontab$/, /^-r\b/],
];
const RUNNERS = new Set(["npx", "bunx", "pnpx", "uvx"]);

function remoteDelete(program: Program, context: GuardContext): CommandFinding | undefined {
  let { name, args } = program;
  // `npx prisma …`, `pnpm exec prisma …`, `bundle exec rails …`, `php artisan …`, `python manage.py …`
  if (RUNNERS.has(name) || /^(?:npm|pnpm|yarn|bundle|uv|poetry)$/.test(name)) {
    const rest = args.filter((arg, i) => !(arg.startsWith("-") && i < 3));
    const skip = RUNNERS.has(name) ? 0 : /^(?:exec|dlx|run|x)$/.test(rest[0] ?? "") ? 1 : -1;
    if (skip >= 0) [name, args] = [base(rest[skip] ?? "").replace(/@[\w.^~-]+$/, ""), rest.slice(skip + 1)];
  } else if (/^(?:php|python[\d.]*|ruby)$/.test(name)) [name, args] = [base(args[0] ?? ""), args.slice(1)];
  const text = args.join(" ");
  if (/(?:^| )(?:--dry-?run|--dryrun|--help|-h)(?: |$)/.test(text)) return undefined;
  for (const [program, words] of REMOTE_DELETE)
    if (program.test(name) && words.test(text))
      return ask("GUARD-REMOTE-DELETE", "Deletes data, a database or a cloud resource. Git cannot bring it back.");
  if (name === "git") {
    const [verb, ...rest] = args.filter(
      (arg, i) => !(i < 4 && /^-[cC]$/.test(args[i - 1] ?? "")) && !(i < 4 && /^-[cC]$/.test(arg))
    );
    if (verb === "push" && (flag(rest, /d/, /^--(?:delete|mirror|prune)$/) || rest.some((arg) => /^:\S/.test(arg))))
      return ask("GUARD-REMOTE-DELETE", "Deletes branches or tags on the remote.");
    const split = rest.indexOf("--");
    const named = (split < 0 ? paths(rest) : rest.slice(split + 1)).filter((target) => !context.isBuildTarget(target));
    const back =
      verb === "restore"
        ? !rest.some((arg) => /^(?:-S|--staged)$/.test(arg)) || rest.some((arg) => /^(?:-W|--worktree)$/.test(arg))
        : verb === "checkout" && (split >= 0 || named.some((target) => /[\\/]$/.test(target)));
    // One named file is a normal undo. A folder or a pattern can hold work that nobody looked at.
    if (
      back &&
      named.some((target) => /[\\/]$|\*/.test(target) || !/\.|^(?:Makefile|Dockerfile|LICENSE)$/.test(base(target)))
    )
      return ask("GUARD-DISCARD", "Discards all uncommitted work in a folder.");
    if (
      (verb === "clean" && rest.includes("--force") && !rest.includes("--dry-run")) ||
      (verb === "worktree" && rest[0] === "remove" && flag(rest, /f/, /^--force$/)) ||
      (verb === "reflog" && rest[0] === "expire") ||
      (verb === "update-ref" && rest.includes("-d")) ||
      verb === "filter-branch" ||
      verb === "filter-repo"
    )
      return ask("GUARD-DISCARD", "Discards uncommitted work or rewrites history.");
  }
  return undefined;
}

/** What a command does that needs a person's decision. The strictest finding comes first. */
export function inspectCommand(command: string, context: GuardContext, depth = 0): CommandFinding | undefined {
  if (depth > MAX_DEPTH || command.length > MAX_LENGTH) return undefined;
  let found: CommandFinding | undefined;
  /** Returns true when nothing stricter can follow. */
  const add = (finding: CommandFinding | undefined) => {
    if (finding && (!found || (finding.decision === "deny" && found.decision === "ask"))) found = finding;
    return found?.decision === "deny";
  };
  const script = parseShell(command);
  for (const inner of script.inner) if (add(inspectCommand(inner, context, depth + 1))) return found;
  const downloadedFiles = new Set<string>();
  /** Files that hold a copy of a secret file. */
  const copies = new Set<string>();
  const plainName = (file: string) => file.replace(/^\.\//, "");
  /** `for f in $(git ls-files); do rm "$f"; done` */
  const loop = script.pipelines.some(
    ([stage]) =>
      stage?.words[0] === "while" || (stage?.words[0] === "for" && stage.words.some((word) => /^\$\(|^`|\*/.test(word)))
  );
  for (const stages of script.pipelines) {
    let downloaded = false;
    let secret = false;
    let folder = false;
    let first: Program | undefined;
    for (const stage of stages) {
      const program = programOf(stage);
      if (
        emptied(stage, program).some(
          (file) =>
            WRITTEN.test(file) &&
            !context.isBuildTarget(file.replace(/^\.[\\/]/, "").split(/[\\/]/)[0]!) &&
            !TEMP.test(file)
        )
      )
        add(ask("GUARD-OVERWRITE", "Empties a file. Its content is lost if it is not in Git."));
      if (!program) continue;
      const { name, args } = program;
      // After `cp .env x`, reading or sending `x` is reading or sending the secret.
      const original = (arg: string) =>
        copies.has(plainName(arg.replace(/^.*@/, ""))) ? arg.replace(/[^@]*$/, ".env") : arg;
      const real = copies.size ? { ...program, args: args.map(original) } : program;
      const given = copies.size ? { ...stage, input: stage.input.map(original) } : stage;
      const downloads = [...args, ...stage.input].some((arg) => /^(?:\$\(|`|<\()\s*(?:curl|wget|iwr|irm)\b/i.test(arg));
      const script = paths(args);
      const code = inlineCode(program, stage);
      const command = SHELLS.test(name)
        ? args[args.findIndex((arg) => /^-\w*c$|^-command$/i.test(arg)) + 1 || args.length]
        : name === "eval"
          ? args.join(" ")
          : name === "cmd" && /^\/[ck]$/i.test(args[0] ?? "")
            ? args.slice(1).join(" ")
            : undefined;
      if (downloads && (SHELLS.test(name) || /^(?:eval|source|\.|iex|invoke-expression)$/.test(name))) return REMOTE();
      const fed = code ?? script[0] ?? stage.text ?? "";
      if (RUNS_INPUT.test(name) && /^(?:\$\(|`|<\()\s*(?:curl|wget|iwr|irm)\b/i.test(fed)) return REMOTE();
      // `| bash`, `| python3 -`: what was downloaded is run. `| python3 -m json.tool` and `| node x.js` only read it.
      if (downloaded && RUNS_INPUT.test(name) && command === undefined && code === undefined && !args.includes("-m"))
        if (script.length === 0 || args.includes("-s") || script[0] === "/dev/stdin") return REMOTE();
      if (
        script.length &&
        downloadedFiles.has(plainName(/^(?:source|\.)$/.test(name) || RUNS_INPUT.test(name) ? script[0]! : ""))
      )
        add(ask("GUARD-REMOTE-EXEC", "Downloads a script and runs it in the same command, before anyone can read it."));
      if (downloadedFiles.has(plainName(stage.words[0] ?? "")))
        add(ask("GUARD-REMOTE-EXEC", "Downloads a script and runs it in the same command, before anyone can read it."));
      if (loop && name === "rm" && script.some((target) => target.startsWith("$"))) add(bulk());
      if (add(deletion(program, first, context)) || add(remoteDelete(program, context))) return found;
      if (sends(real, given, secret)) add(ask("GUARD-SECRET-SEND", SENDS));
      else if (sends(real, given, folder))
        add(ask("GUARD-SECRET-SEND", "Sends a whole folder to another machine, with files such as .env in it."));
      if (
        name === "tar" &&
        /^-?[a-zA-Z]*c[a-zA-Z]*$|^--create$/.test(args[0] ?? "") &&
        script.some((arg) => /^\.\/?$/.test(arg))
      )
        folder = !args.some((arg) => /^--exclude\S*\.env/.test(arg));
      if (code !== undefined) add(inspectCode(code, context, depth));
      if (/^(?:cp|mv|ln|install|copy|copy-item|move)$/.test(name) && secretIn(script.slice(0, -1)))
        copies.add(plainName(script.at(-1)!));
      if (readsSecret(real, given)) {
        secret = true;
        add(ask("GUARD-SECRET-READ", "Prints a secret or credential file into the transcript."));
      }
      if ((name === "env" || name === "printenv" || name === "set" || name === "export") && !script.length)
        secret = true;
      if (DOWNLOADS.has(name)) {
        downloaded = true;
        const named = args.filter((_, i) => /^(?:-\w*[oO]|--output(?:-document)?|-OutFile)$/i.test(args[i - 1] ?? ""));
        const url =
          name === "wget" || flag(args, /O/, /^--remote-name$/) ? args.find((arg) => /^https?:/.test(arg)) : undefined;
        for (const file of [...named, ...stage.output, ...(url ? [base(url.replace(/[?#].*$/, ""))] : [])])
          if (file !== "-") downloadedFiles.add(plainName(file));
      } else if (downloaded && name === "tee") for (const file of script) downloadedFiles.add(plainName(file));
      if (secretIn(args)) secret = true;
      if (command !== undefined && add(inspectCommand(command, context, depth + 1))) return found;
      if (SHELLS.test(name) && stage.text && !script.length && add(inspectCommand(stage.text, context, depth + 1)))
        return found;
      first ??= program;
    }
  }
  return found;
}
