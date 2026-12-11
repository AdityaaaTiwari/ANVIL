// Reads a hook payload from stdin. Kept in its own small module so the Guard hook path
// (`anvil hook pre-tool`) does not load the gate engine just to read its input.
export function readStdin(timeoutMs: number): Promise<string> {
  if (process.stdin.isTTY) return Promise.resolve("");
  return new Promise((resolve) => {
    let data = "";
    const done = () => {
      clearTimeout(timer);
      process.stdin.removeAllListeners();
      process.stdin.pause();
      resolve(data);
    };
    const timer = setTimeout(done, timeoutMs);
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk: string) => {
      if (data.length < 1_000_000) data += chunk;
    });
    process.stdin.on("end", done);
    process.stdin.on("error", done);
  });
}
