import { execFileSync } from "node:child_process";

export type Runner = (file: string, args: string[]) => Buffer | string;

const defaultRunner: Runner = (file, args) =>
  execFileSync(file, args, { timeout: 10_000, stdio: ["ignore", "pipe", "ignore"] });

export interface Home {
  label: string;
  /** A path the current process can read and write. */
  path: string;
}

/** `wsl.exe -l -q` writes UTF-16LE. */
export function decode(out: Buffer | string): string {
  if (typeof out === "string") return out.replace(/\0/g, "");
  return (out.length > 1 && out[1] === 0 ? out.toString("utf16le") : out.toString("utf8"))
    .replace(/\0/g, "")
    .replace(/^﻿/, "");
}

/** From Windows: the home folder of each WSL distro, as a \\wsl$ UNC path. */
export function wslHomes(run: Runner = defaultRunner): Home[] {
  let distros: string[];
  try {
    distros = decode(run("wsl.exe", ["-l", "-q"]))
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
  } catch {
    return [];
  }
  const homes: Home[] = [];
  for (const d of distros) {
    try {
      const home = decode(run("wsl.exe", ["-d", d, "-e", "sh", "-c", "echo $HOME"])).trim();
      if (home.startsWith("/"))
        homes.push({ label: `WSL ${d}`, path: `\\\\wsl$\\${d}${home.replace(/\//g, "\\")}` });
    } catch {
      // a distro that will not start is skipped
    }
  }
  return homes;
}

/** From WSL: the Windows user's home, mapped to /mnt/... with wslpath. */
export function windowsHome(run: Runner = defaultRunner): Home | null {
  try {
    const win = decode(run("cmd.exe", ["/c", "echo %USERPROFILE%"])).trim();
    if (!/^[A-Za-z]:\\/.test(win)) return null;
    const unix = decode(run("wslpath", ["-u", win])).trim();
    return unix ? { label: "Windows", path: unix } : null;
  } catch {
    return null;
  }
}

export const isWsl = (): boolean => process.platform === "linux" && Boolean(process.env.WSL_DISTRO_NAME);
