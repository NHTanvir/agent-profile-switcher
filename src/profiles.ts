import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parse } from "smol-toml";

export type Tool = "claude" | "codex" | "gemini";
export const TOOLS: Tool[] = ["claude", "codex", "gemini"];

export interface ToolProfile {
  base_url?: string;
  key?: string;
  model?: string;
  wire_api?: string;
}

export type Profiles = Record<string, Partial<Record<Tool, ToolProfile>>>;

export class ProfileError extends Error {}

export const profilesPath = (): string =>
  process.env.APS_PROFILES ??
  join(process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), "aps", "profiles.toml");

const REF = /^(?:env:[A-Za-z_][A-Za-z0-9_]*|keychain:[^\s].*|cmd:\S.*)$/;
const NAME = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

export function validate(data: unknown, where = "profiles.toml"): Profiles {
  const root = data as { profiles?: Record<string, Record<string, Record<string, unknown>>> };
  const out: Profiles = {};
  if (root.profiles === undefined) return out;
  if (typeof root.profiles !== "object" || root.profiles === null)
    throw new ProfileError(`${where}: "profiles" must be a table`);
  for (const [name, tools] of Object.entries(root.profiles)) {
    if (!NAME.test(name))
      throw new ProfileError(`${where}: profile name "${name}" must use letters, digits, - or _`);
    if (name === "official")
      throw new ProfileError(`${where}: "official" is reserved (it removes the overrides)`);
    out[name] = {};
    for (const [tool, p] of Object.entries(tools)) {
      if (!TOOLS.includes(tool as Tool))
        throw new ProfileError(
          `${where}: [profiles.${name}.${tool}] is not a known tool (claude, codex, gemini)`,
        );
      for (const k of Object.keys(p))
        if (!["base_url", "key", "model", "wire_api"].includes(k))
          throw new ProfileError(`${where}: [profiles.${name}.${tool}] has unknown key "${k}"`);
      if (typeof p.base_url === "string" && !/^https?:\/\/[^\s]+$/.test(p.base_url))
        throw new ProfileError(`${where}: [profiles.${name}.${tool}] base_url must be an http(s) URL`);
      if (p.key !== undefined && (typeof p.key !== "string" || !REF.test(p.key)))
        throw new ProfileError(
          `${where}: [profiles.${name}.${tool}] key must be a reference (env:NAME, keychain:NAME or cmd:COMMAND), never the key itself`,
        );
      if (p.wire_api !== undefined && tool !== "codex")
        throw new ProfileError(`${where}: wire_api only applies to codex`);
      out[name][tool as Tool] = p as ToolProfile;
    }
  }
  return out;
}

export function load(file = profilesPath()): Profiles {
  if (!existsSync(file)) return {};
  try {
    return validate(parse(readFileSync(file, "utf8")), file);
  } catch (error) {
    if (error instanceof ProfileError) throw error;
    throw new ProfileError(`${file} is not valid TOML (${(error as Error).message})`);
  }
}

export function need(profiles: Profiles, name: string): Partial<Record<Tool, ToolProfile>> {
  const p = profiles[name];
  if (!p)
    throw new ProfileError(
      `no profile "${name}". Known: ${Object.keys(profiles).join(", ") || "(none; run aps add)"}`,
    );
  return p;
}
