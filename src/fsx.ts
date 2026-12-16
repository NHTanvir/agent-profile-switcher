import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export const stateDir = (): string =>
  process.env.APS_STATE ?? join(process.env.XDG_STATE_HOME ?? join(homedir(), ".local", "state"), "aps");
const indexFile = (): string => join(stateDir(), "backups", "index.json");

export interface BackupEntry {
  file: string;
  backup: string | null;
}

export interface Batch {
  at: string;
  entries: BackupEntry[];
}

export function atomicWrite(file: string, content: string): void {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.aps-${process.pid}.tmp`;
  try {
    writeFileSync(tmp, content);
    renameSync(tmp, file);
  } catch (error) {
    rmSync(tmp, { force: true });
    throw error;
  }
}

function batches(): Batch[] {
  try {
    return JSON.parse(readFileSync(indexFile(), "utf8")) as Batch[];
  } catch {
    return [];
  }
}

/** Write several files as one undoable step. Each existing file is copied to the backups folder first. */
export function writeBatch(files: { file: string; content: string }[]): Batch {
  const at = new Date().toISOString();
  const entries: BackupEntry[] = [];
  files.forEach(({ file }, i) => {
    if (existsSync(file)) {
      const backup = join(stateDir(), "backups", `${at.replace(/[:.]/g, "-")}-${i}.bak`);
      mkdirSync(dirname(backup), { recursive: true });
      writeFileSync(backup, readFileSync(file));
      entries.push({ file, backup });
    } else entries.push({ file, backup: null });
  });
  for (const f of files) atomicWrite(f.file, f.content);
  const all = [...batches(), { at, entries }].slice(-50);
  atomicWrite(indexFile(), `${JSON.stringify(all, null, 2)}\n`);
  return { at, entries };
}

/** Put every file of the latest batch back exactly as it was (files that did not exist are removed). */
export function undo(): Batch | null {
  const all = batches();
  const last = all.pop();
  if (!last) return null;
  for (const e of last.entries) {
    if (e.backup === null) rmSync(e.file, { force: true });
    else atomicWrite(e.file, readFileSync(e.backup, "utf8"));
  }
  atomicWrite(indexFile(), `${JSON.stringify(all, null, 2)}\n`);
  return last;
}
