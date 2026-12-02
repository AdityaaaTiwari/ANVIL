/** Strips a leading UTF-8 byte order mark (`\uFEFF`) before JSON parsing. */
export function stripUtf8Bom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/** Parses JSON text after stripping any leading UTF-8 BOM. */
export function parseJsonText<T = unknown>(text: string): T {
  return JSON.parse(stripUtf8Bom(text)) as T;
}
