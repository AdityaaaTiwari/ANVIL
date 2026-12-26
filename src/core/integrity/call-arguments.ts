/** The arguments of the call whose `(` is at `open`. */
export function callArguments(text: string, open: number): { args: string[]; end: number } | undefined {
  const args: string[] = [];
  let depth = 0,
    quote = "",
    from = open + 1;
  for (let i = open; i < text.length; i++) {
    const ch = text[i]!;
    if (quote) {
      if (ch === "\\") i++;
      else if (ch === quote) quote = "";
    } else if (ch === '"' || ch === "'" || ch === "`") quote = ch;
    else if ("([{".includes(ch)) depth++;
    else if (")]}".includes(ch)) {
      if (--depth === 0) {
        if (text.slice(from, i).trim()) args.push(text.slice(from, i).trim());
        return { args, end: i + 1 };
      }
    } else if (ch === "," && depth === 1) {
      args.push(text.slice(from, i).trim());
      from = i + 1;
    }
  }
  return undefined;
}
