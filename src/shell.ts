export type Shell = "bash" | "zsh" | "fish" | "pwsh";
export const SHELLS: Shell[] = ["bash", "zsh", "fish", "pwsh"];

/** Quote a value so it survives the shell: spaces, quotes and $ included. */
export function quote(shell: Shell, v: string): string {
  if (shell === "pwsh") return `'${v.replace(/'/g, "''")}'`;
  if (shell === "fish") return `'${v.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
  return `'${v.replace(/'/g, `'\\''`)}'`;
}

export function exportLine(shell: Shell, name: string, value: string): string {
  if (shell === "fish") return `set -gx ${name} ${quote(shell, value)}`;
  if (shell === "pwsh") return `$env:${name} = ${quote(shell, value)}`;
  return `export ${name}=${quote(shell, value)}`;
}

export function unsetLine(shell: Shell, name: string): string {
  if (shell === "fish") return `set -e ${name}`;
  if (shell === "pwsh") return `Remove-Item Env:${name} -ErrorAction SilentlyContinue`;
  return `unset ${name}`;
}

export function detectShell(env: NodeJS.ProcessEnv = process.env): Shell {
  const s = (env.SHELL ?? "").split("/").pop() ?? "";
  if (s === "fish") return "fish";
  if (s === "zsh") return "zsh";
  if (!s && process.platform === "win32") return "pwsh";
  return "bash";
}
