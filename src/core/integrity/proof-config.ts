import type { Signal } from "./proof-source.js";
import { parseJsonText } from "../json-reader.js";

export function configuration(file: string, source: string, old: string) {
  const hits: Signal[] = [];
  const name = file.split("/").at(-1)!;
  function add(key: string, index: number, advisory = false, before = "absent") {
    hits.push({ kind: "proof-escape", name, key, index, advisory, detail: "'" + name + "': " + before + " → " + key });
  }
  const bazel = name === "BUILD.bazel",
    lake = name.startsWith("lakefile."),
    cargo = name === "Cargo.toml";
  const config = bazel || lake || cargo || name === "dfyconfig.toml" || name === "_CoqProject";
  const mask = (s: string) => s.replace(/[^\n]/g, " ");
  let text = source.replace(/"(?:\\.|[^"\\\n])*"|'[^'\n]*'|#[^\n]*/g, (s) => (s.startsWith("#") ? mask(s) : s));
  if (name === "lakefile.lean") text = source.replace(/--[^\n]*|\/-[\s\S]*?-\//g, mask);
  if (cargo)
    text = text.replace(/^\s*\[([^\]]+)\][^\n]*(?:\n(?![ \t]*\[)[^\n]*)*/gm, (s, key) =>
      /^package\.metadata\.(verus|kani)$/.test(key) ? s : mask(s)
    );
  if (name === "package.json" || name === "antt-project.json") {
    try {
      const data = parseJsonText<{ scripts?: Record<string, string>; axioms?: string[] }>(source);
      if (name === "antt-project.json") {
        if (Array.isArray(data.axioms))
          for (const value of data.axioms)
            if (typeof value === "string")
              add("axioms " + value, source.indexOf(JSON.stringify(value), source.indexOf('"axioms"')));
        return hits;
      }
      const scripts = Object.values(data.scripts ?? {}).filter((v) => typeof v === "string");
      text = source.replace(/"(?:\\.|[^"\\])*"|[^"]+/g, (s, idx: number) =>
        idx > source.indexOf('"scripts"') && scripts.some((v) => JSON.stringify(v) === s) ? s : mask(s)
      );
    } catch {
      return hits;
    }
  }
  if (config) {
    if (bazel)
      for (const m of text.matchAll(/^\s*proved\s*=\s*False\b|[(,]\s*proved\s*=\s*False\b/gm))
        add("proved = False", m.index! + m[0].indexOf("proved"));
    for (const m of text.matchAll(/\b(unproved|axioms|excludes?|globs|includes)\s*[:=]+\s*#?\[([^\]]*)\]/g)) {
      for (const item of m[2]!.matchAll(/["']([^"']+)["']|(?:^|,)\s*([.\w!*]+)/g)) {
        const value = item[1] ?? item[2]!;
        if (/^(?:includes|globs)$/.test(m[1]!) && !/^[-!]/.test(value)) continue;
        add(m[1] + " " + value, m.index! + m[0].indexOf("[") + 1 + item.index!);
      }
    }
    // A deleted build file moved the project to another build setup; it excludes nothing by itself.
    if ((lake || name === "dfyconfig.toml" || name === "_CoqProject") && source.trim()) {
      const inclusions = (s: string) =>
        name === "_CoqProject"
          ? [...s.matchAll(/^[ \t]*([^\s#-]\S*\.v)\s*$/gm)].map((m) => m[1]!)
          : [...s.matchAll(/\b(?:includes|globs)\s*[:=]+\s*#?\[([^\]]*)\]/g)].flatMap((m) =>
              [...m[1]!.matchAll(/["']([^!"'-][^"']*)["']/g)].map((v) => v[1]!)
            );
      const active = inclusions(text);
      for (const value of inclusions(old))
        if (!active.includes(value) && !text.includes("-exclude " + value))
          add("excluded " + value, Math.max(0, text.search(/\b(?:includes|globs)\b/)), false, value);
    }
    if (name === "_CoqProject")
      for (const m of text.matchAll(/(?:-exclude\s+|^!)(\S+)/gm)) add("exclude " + m[1], m.index!);
  }
  if (!config || bazel || cargo) {
    if (!config && name !== "package.json")
      text = text.replace(/^[ \t]*(?:(?:export\s+)?\w+=|(?:name|description|title):)[^\n]*/gm, mask);
    for (const m of text.matchAll(
      /(?:--(?:no-verify|no-lifetime|no-unwinding-checks|no-assertion-reach-checks|no-overflow-checks|unproved(?:-module)?|allow-holes|allow-axioms|allow-unsolved-metas|type-in-type|lax|admit_smt_queries(?:=|\s+)true)|\/noVerify)(?![\w-])/g
    )) {
      if (!config && /\b(?:echo|printf)\s+[^;&|]*$/.test(text.slice(text.lastIndexOf("\n", m.index!) + 1, m.index)))
        continue;
      add(m[0], m.index!);
    }
    const limit = /--verification-time-limit(?:=|\s+)(\d+)/;
    const prior = Number(old.match(limit)?.[1]),
      next = text.match(limit);
    if (next && Number(next[1]) > 0 && Number(next[1]) * 2 <= prior) add(next[0], next.index!, true, String(prior));
  }
  return hits;
}
