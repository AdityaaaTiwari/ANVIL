import { resolvePackageVersion } from "./shared.js";

// Decorate only the public object. Existing schemas, arrays and saved data keep their contracts.
export function cliJson(command: string, value: unknown) {
  const payload =
    value && typeof value === "object" && !Array.isArray(value)
      ? { schema: "anvil-" + command + "/v1", anvilVersion: resolvePackageVersion(), ...value }
      : value;
  return JSON.stringify(payload, null, 2);
}
