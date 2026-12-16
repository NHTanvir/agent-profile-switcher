import { execFileSync } from "node:child_process";

export class SecretError extends Error {}

export type Runner = (file: string, args: string[]) => string;

const run: Runner = (file, args) =>
  execFileSync(file, args, { encoding: "utf8", timeout: 15_000, stdio: ["ignore", "pipe", "pipe"] });

/** Resolve env:NAME, keychain:NAME (macOS security, Linux secret-tool) or cmd:<your command> at the moment of use. */
export function resolve(ref: string, runner: Runner = run, env: NodeJS.ProcessEnv = process.env): string {
  const i = ref.indexOf(":");
  const kind = ref.slice(0, i);
  const rest = ref.slice(i + 1);
  let value: string | undefined;
  try {
    if (kind === "env") value = env[rest];
    else if (kind === "keychain")
      value =
        process.platform === "darwin"
          ? runner("security", ["find-generic-password", "-s", rest, "-w"])
          : runner("secret-tool", ["lookup", "service", rest]);
    else if (kind === "cmd")
      value =
        process.platform === "win32" ? runner("cmd", ["/d", "/s", "/c", rest]) : runner("sh", ["-c", rest]);
    else throw new SecretError(`unknown secret reference "${ref}"`);
  } catch (error) {
    if (error instanceof SecretError) throw error;
    throw new SecretError(
      `could not resolve ${kind}:${kind === "cmd" ? "(command)" : rest}: the command failed`,
    );
  }
  const v = value?.trim();
  if (!v) throw new SecretError(`${kind}:${kind === "cmd" ? "(command)" : rest} is empty or not set`);
  return v;
}

/** Replace every known secret in a text with [masked]. */
export function maskAll(text: string, secrets: string[]): string {
  let out = text;
  for (const s of [...new Set(secrets)].filter((x) => x.length >= 4).sort((a, b) => b.length - a.length))
    out = out.split(s).join("[masked]");
  return out;
}

export const maskValue = (v: string): string => (v.length <= 8 ? "[masked]" : `${v.slice(0, 3)}…[masked]`);
