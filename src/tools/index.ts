import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "smol-toml";
import { parseObject, serialize, setPath } from "../edit/json.ts";
import { removeTables, removeTop, setTable, setTop } from "../edit/toml.ts";
import { assertOnly } from "../edit/verify.ts";
import type { Tool, ToolProfile } from "../profiles.ts";

export interface FilePlan {
  tool: Tool;
  file: string;
  before: string | null;
  after: string;
  note?: string;
}

const read = (f: string): string | null => (existsSync(f) ? readFileSync(f, "utf8") : null);
const upper = (name: string): string => name.toUpperCase().replace(/[^A-Z0-9]/g, "_");

/** Where each tool keeps its config, under a given home (a local, WSL or Windows home). */
export function dirFor(tool: Tool, home: string | null): string {
  if (tool === "claude")
    return home
      ? join(home, ".claude")
      : (process.env.CLAUDE_CONFIG_DIR ?? join(process.env.HOME ?? "", ".claude"));
  if (tool === "codex")
    return home ? join(home, ".codex") : (process.env.CODEX_HOME ?? join(process.env.HOME ?? "", ".codex"));
  return home ? join(home, ".gemini") : join(process.env.HOME ?? "", ".gemini");
}

export const codexKeyVar = (name: string): string => `APS_KEY_${upper(name)}`;

/** Claude Code: only env.ANTHROPIC_BASE_URL, env.ANTHROPIC_AUTH_TOKEN and env.ANTHROPIC_MODEL are touched. `p === null` removes them. */
export function planClaude(dir: string, p: ToolProfile | null, secret: string | null): FilePlan {
  const file = join(dir, "settings.json");
  const before = read(file);
  const root = parseObject(before, file);
  const beforeParsed = JSON.parse(JSON.stringify(root));
  setPath(root, ["env", "ANTHROPIC_BASE_URL"], p?.base_url);
  setPath(root, ["env", "ANTHROPIC_AUTH_TOKEN"], p ? (secret ?? undefined) : undefined);
  setPath(root, ["env", "ANTHROPIC_MODEL"], p?.model);
  const after = before === null && JSON.stringify(root) === "{}" ? "" : serialize(root, before);
  if (after)
    assertOnly(
      beforeParsed,
      root,
      ["env.ANTHROPIC_BASE_URL", "env.ANTHROPIC_AUTH_TOKEN", "env.ANTHROPIC_MODEL", "env"],
      file,
    );
  return { tool: "claude", file, before, after: after || (before ?? "") };
}

/** Codex: `model`, `model_provider` and one `[model_providers.aps-<name>]` table. The key itself is never written; `env_key` names the variable. */
export function planCodex(dir: string, name: string | null, p: ToolProfile | null): FilePlan {
  const file = join(dir, "config.toml");
  const before = read(file);
  let text = before ?? "";
  const removed = removeTables(text, "model_providers.aps-");
  text = removed.text;
  let note: string | undefined;
  if (p && name) {
    if (p.model) text = setTop(text, "model", p.model);
    text = setTop(text, "model_provider", `aps-${name}`);
    text = setTable(text, `model_providers.aps-${name}`, [
      ["name", `aps ${name}`],
      ["base_url", p.base_url ?? ""],
      ["env_key", codexKeyVar(name)],
      ["wire_api", p.wire_api ?? "responses"],
    ]);
    note = `export ${codexKeyVar(name)} before starting codex (aps env/run does this)`;
  } else if (/^\s*model_provider\s*=\s*"aps-/m.test(text)) {
    text = removeTop(text, "model_provider");
    note = "the model line was left as it is";
  }
  const after = text.endsWith("\n") || text === "" ? text : `${text}\n`;
  if (before !== null || after !== "") {
    try {
      assertOnly(parse(before ?? ""), parse(after), ["model", "model_provider", "model_providers"], file);
    } catch (error) {
      if ((error as Error).name === "VerifyError") throw error;
      throw new Error(
        `${file}: the edited file would not parse as TOML (${(error as Error).message}); nothing was written`,
      );
    }
  }
  return { tool: "codex", file, before, after, note };
}

function envLines(text: string | null): string[] {
  return text === null ? [] : text.replace(/\n$/, "").split("\n");
}

/** Gemini CLI: `model.name` in settings.json, plus GEMINI_API_KEY and GOOGLE_GEMINI_BASE_URL lines in ~/.gemini/.env. */
export function planGemini(dir: string, p: ToolProfile | null, secret: string | null): FilePlan[] {
  const settings = join(dir, "settings.json");
  const sBefore = read(settings);
  const root = parseObject(sBefore, settings);
  const parsedBefore = JSON.parse(JSON.stringify(root));
  if (p?.model) setPath(root, ["model", "name"], p.model);
  assertOnly(parsedBefore, root, ["model.name", "model"], settings);
  const plans: FilePlan[] = [
    {
      tool: "gemini",
      file: settings,
      before: sBefore,
      after: p?.model ? serialize(root, sBefore) : (sBefore ?? ""),
    },
  ];
  const envFile = join(dir, ".env");
  const eBefore = read(envFile);
  const lines = envLines(eBefore).filter(
    (l) => !/^\s*(?:export\s+)?(?:GEMINI_API_KEY|GOOGLE_GEMINI_BASE_URL)\s*=/.test(l),
  );
  if (p?.base_url) lines.push(`GOOGLE_GEMINI_BASE_URL=${JSON.stringify(p.base_url)}`);
  if (p && secret) lines.push(`GEMINI_API_KEY=${JSON.stringify(secret)}`);
  const eAfter = lines.length ? `${lines.join("\n")}\n` : "";
  const keep = new Set(envLines(eBefore));
  const gone = envLines(eBefore).filter(
    (l) => !lines.includes(l) && !/^\s*(?:export\s+)?(?:GEMINI_API_KEY|GOOGLE_GEMINI_BASE_URL)\s*=/.test(l),
  );
  if (gone.length) throw new Error(`${envFile}: the edit would drop other lines; nothing was written`);
  void keep;
  plans.push({
    tool: "gemini",
    file: envFile,
    before: eBefore,
    after: eBefore === null && eAfter === "" ? "" : eAfter,
    note: "the key is stored in this file, which Gemini CLI reads",
  });
  return plans;
}

export function envFor(
  tool: Tool,
  name: string,
  p: ToolProfile,
  secret: string | null,
): Record<string, string> {
  const out: Record<string, string> = {};
  if (tool === "claude") {
    if (p.base_url) out.ANTHROPIC_BASE_URL = p.base_url;
    if (secret) out.ANTHROPIC_AUTH_TOKEN = secret;
    if (p.model) out.ANTHROPIC_MODEL = p.model;
  } else if (tool === "codex") {
    if (secret) out[codexKeyVar(name)] = secret;
  } else {
    if (p.base_url) out.GOOGLE_GEMINI_BASE_URL = p.base_url;
    if (secret) out.GEMINI_API_KEY = secret;
    if (p.model) out.GEMINI_MODEL = p.model;
  }
  return out;
}

/** Codex cannot take a provider from the environment, so a one-process run adds `-c` overrides instead of editing config.toml. */
export function codexArgs(name: string, p: ToolProfile): string[] {
  const inline = `{ name = ${JSON.stringify(`aps ${name}`)}, base_url = ${JSON.stringify(p.base_url ?? "")}, env_key = ${JSON.stringify(codexKeyVar(name))}, wire_api = ${JSON.stringify(p.wire_api ?? "responses")} }`;
  return [
    "-c",
    `model_providers.aps-${name}=${inline}`,
    "-c",
    `model_provider=${JSON.stringify(`aps-${name}`)}`,
    ...(p.model ? ["-c", `model=${JSON.stringify(p.model)}`] : []),
  ];
}
