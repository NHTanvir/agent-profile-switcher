import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname } from "node:path";
import { parseArgs } from "node:util";
import { parse } from "smol-toml";
import { parseObject } from "./edit/json.ts";
import { VerifyError } from "./edit/verify.ts";
import { undo, writeBatch } from "./fsx.ts";
import { PRESETS } from "./presets.ts";
import {
  load,
  need,
  ProfileError,
  type Profiles,
  profilesPath,
  TOOLS,
  type Tool,
  type ToolProfile,
} from "./profiles.ts";
import { maskAll, maskValue, resolve, SecretError } from "./secrets.ts";
import { detectShell, exportLine, SHELLS, type Shell, unsetLine } from "./shell.ts";
import {
  codexArgs,
  codexKeyVar,
  dirFor,
  envFor,
  type FilePlan,
  planClaude,
  planCodex,
  planGemini,
} from "./tools/index.ts";
import { type Home, isWsl, windowsHome, wslHomes } from "./wsl.ts";

export interface Io {
  out(text: string): void;
  err(text: string): void;
}

export const COMMANDS: [string, string][] = [
  ["list", "Profiles in profiles.toml and presets"],
  ["current", "What each tool is configured with now (keys masked)"],
  [
    "add <name> --tool T --base-url U --key REF [--model M]",
    "Add a profile (keys are references: env:, keychain:, cmd:)",
  ],
  [
    "use <profile|official> [--tool T] [--also-wsl|--also-windows] [--yes]",
    "Edit the tools' config files; a dry run unless --yes (exit 1 if there are changes)",
  ],
  [
    "env <profile> [--tool T] [--shell S] [--unset]",
    'Print variables for this shell only: eval "$(aps env work)"',
  ],
  ["run <profile> [--tool T] -- <command...>", "Run one command with the profile; nothing is written"],
  ["undo", "Restore the files changed by the last `use`, byte for byte"],
  ["import <name> --tool claude|codex", "Make a profile from what a tool is configured with now"],
  ["doctor", "Paths, parse status and whether each key reference resolves (never the value)"],
];

const OPTIONS = {
  tool: { type: "string" },
  shell: { type: "string" },
  yes: { type: "boolean" },
  unset: { type: "boolean" },
  "also-wsl": { type: "boolean" },
  "also-windows": { type: "boolean" },
  "base-url": { type: "string" },
  key: { type: "string" },
  model: { type: "string" },
  "wire-api": { type: "string" },
  help: { type: "boolean", short: "h" },
} as const;

class UsageError extends Error {}

export const help = (): string =>
  [
    "Usage: aps <command>",
    "",
    ...COMMANDS.map(([u, d]) => `  ${u.padEnd(66)} ${d}`),
    "",
    "Exit codes: 0 ok, 1 dry run has changes, 2 validation or verify failure, 3 secret unresolved",
  ].join("\n");

export async function main(argv: string[], io: Io): Promise<number> {
  try {
    return await run(argv, io);
  } catch (error) {
    if (error instanceof SecretError) {
      io.err(`error: ${error.message}`);
      return 3;
    }
    io.err(`error: ${(error as Error).message}`);
    return error instanceof UsageError || error instanceof ProfileError || error instanceof VerifyError
      ? 2
      : 2;
  }
}

function tools(value: string | undefined, available: Tool[] = TOOLS): Tool[] {
  if (!value) return available;
  if (!TOOLS.includes(value as Tool)) throw new UsageError(`--tool must be claude, codex or gemini`);
  return [value as Tool];
}

function lineDiff(before: string | null, after: string, file: string): string[] {
  const a = before === null ? [] : before.replace(/\n$/, "").split("\n");
  const b = after.replace(/\n$/, "").split("\n");
  const t = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  const at = (i: number, j: number): number => (t[i] as number[])[j] as number;
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      (t[i] as number[])[j] = a[i] === b[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
  const out = [`--- ${before === null ? "/dev/null" : file}`, `+++ ${file}`];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      i++;
      j++;
    } else if (j < b.length && (i === a.length || at(i, j + 1) > at(i + 1, j))) out.push(`+${b[j++]}`);
    else out.push(`-${a[i++]}`);
  }
  return out.length > 2 ? out : [];
}

function homes(also: { wsl?: boolean; windows?: boolean }): { label: string; home: string | null }[] {
  const list: { label: string; home: string | null }[] = [{ label: "this machine", home: null }];
  if (also.wsl) for (const h of wslHomes()) list.push({ label: h.label, home: h.path });
  if (also.windows) {
    const h: Home | null = isWsl() ? windowsHome() : null;
    if (h) list.push({ label: h.label, home: h.path });
  }
  return list;
}

async function run(argv: string[], io: Io): Promise<number> {
  const dd = argv.indexOf("--");
  const before = dd === -1 ? argv : argv.slice(0, dd);
  const after = dd === -1 ? [] : argv.slice(dd + 1);
  const { values, positionals } = parseArgs({
    args: before,
    options: OPTIONS,
    allowPositionals: true,
    strict: true,
  });
  const [command, ...rest] = positionals;
  if (values.help || !command) {
    io.out(help());
    return command || values.help ? 0 : 2;
  }

  if (command === "list") {
    const profiles = load();
    for (const [n, p] of Object.entries(profiles)) io.out(`${n}  (${Object.keys(p).join(", ")})`);
    if (!Object.keys(profiles).length) io.out(`no profiles yet in ${profilesPath()}`);
    io.out("\nPresets (first-party endpoints; see the docs URL):");
    for (const [n, p] of Object.entries(PRESETS))
      io.out(`  ${n.padEnd(20)} ${p.tool.padEnd(7)} ${p.base_url}  ${p.docs}`);
    return 0;
  }

  if (command === "add") {
    const name = rest[0];
    const tool = values.tool as Tool | undefined;
    if (!name || !tool || !TOOLS.includes(tool))
      throw new UsageError(
        "usage: aps add <name> --tool claude|codex|gemini --base-url URL --key env:NAME [--model M]",
      );
    if (!values["base-url"] && !values.key && !values.model)
      throw new UsageError("give at least --base-url, --key or --model");
    const block = [
      `[profiles.${name}.${tool}]`,
      ...(values["base-url"] ? [`base_url = ${JSON.stringify(values["base-url"])}`] : []),
      ...(values.key ? [`key = ${JSON.stringify(values.key)}`] : []),
      ...(values.model ? [`model = ${JSON.stringify(values.model)}`] : []),
      ...(values["wire-api"] ? [`wire_api = ${JSON.stringify(values["wire-api"])}`] : []),
    ].join("\n");
    const file = profilesPath();
    const existing = existsSync(file) ? readFileSync(file, "utf8") : "";
    if (load()[name]?.[tool])
      throw new UsageError(`profile ${name} already has a ${tool} entry; edit ${file}`);
    const next = `${existing}${existing && !existing.endsWith("\n") ? "\n" : ""}${existing ? "\n" : ""}${block}\n`;
    const probe = writeProbe(next);
    try {
      load(probe);
    } catch (error) {
      throw new UsageError((error as Error).message);
    } finally {
      rmSync(probe, { force: true });
    }
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, next);
    io.out(`added ${name} (${tool}) to ${file}`);
    return 0;
  }

  if (command === "undo") {
    const batch = undo();
    if (!batch) {
      io.out("nothing to undo");
      return 0;
    }
    for (const e of batch.entries) io.out(`${e.backup ? "restored" : "removed"} ${e.file}`);
    return 0;
  }

  if (command === "current") {
    for (const tool of TOOLS) io.out(`${tool.padEnd(7)} ${describe(tool)}`);
    return 0;
  }

  if (command === "import") {
    const name = rest[0];
    const tool = values.tool as Tool | undefined;
    if (!name || (tool !== "claude" && tool !== "codex"))
      throw new UsageError("usage: aps import <name> --tool claude|codex");
    const p = importCurrent(tool);
    if (!p) throw new UsageError(`${tool} has no custom provider settings to import`);
    const block = [
      `[profiles.${name}.${tool}]`,
      ...Object.entries(p).map(([k, v]) => `${k} = ${JSON.stringify(v)}`),
    ].join("\n");
    const file = profilesPath();
    const existing = existsSync(file) ? readFileSync(file, "utf8") : "";
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(
      file,
      `${existing}${existing && !existing.endsWith("\n") ? "\n" : ""}${existing ? "\n" : ""}${block}\n`,
    );
    io.out(
      `imported ${name} (${tool}). The key is a reference (${p.key}); export that variable, nothing secret was copied.`,
    );
    return 0;
  }

  if (command === "doctor") {
    io.out(`profiles: ${profilesPath()} ${existsSync(profilesPath()) ? "" : "(missing)"}`);
    let profiles: Profiles = {};
    try {
      profiles = load();
    } catch (error) {
      io.out(`  invalid: ${(error as Error).message}`);
    }
    for (const [n, tp] of Object.entries(profiles)) {
      for (const [t, p] of Object.entries(tp)) {
        let status = "no key";
        if (p.key) {
          try {
            resolve(p.key);
            status = "key resolves";
          } catch (error) {
            status = `key NOT resolved (${(error as Error).message})`;
          }
        }
        io.out(`  ${n}.${t}: ${status}`);
      }
    }
    for (const t of TOOLS)
      io.out(`${t} config dir: ${dirFor(t, null)} ${existsSync(dirFor(t, null)) ? "" : "(missing)"}`);
    io.out(
      `WSL: ${isWsl() ? `inside ${process.env.WSL_DISTRO_NAME}` : process.platform === "win32" ? `${wslHomes().length} distro home(s) found` : "not applicable"}`,
    );
    return 0;
  }

  const profiles = load();
  const name = rest[0];
  if (!name) throw new UsageError(`usage: aps ${command} <profile>`);

  if (command === "env" || command === "run") {
    const tp = need(profiles, name);
    const picked = tools(
      values.tool,
      TOOLS.filter((t) => tp[t]),
    );
    const env: Record<string, string> = {};
    const secrets: string[] = [];
    for (const t of picked) {
      const p = tp[t];
      if (!p) throw new UsageError(`profile ${name} has no ${t} entry`);
      const secret = p.key ? resolve(p.key) : null;
      if (secret) secrets.push(secret);
      Object.assign(env, envFor(t, name, p, secret));
    }
    if (command === "env") {
      const shell = (values.shell ?? detectShell()) as Shell;
      if (!SHELLS.includes(shell)) throw new UsageError(`--shell must be one of ${SHELLS.join(", ")}`);
      for (const k of Object.keys(env))
        io.out(values.unset ? unsetLine(shell, k) : exportLine(shell, k, env[k] as string));
      if (picked.includes("codex") && !values.unset)
        io.err(
          `note: Codex needs its provider too. Use \`aps run ${name} -- codex\` (adds -c overrides) or \`aps use ${name} --tool codex --yes\` (writes config.toml); this shell now has ${codexKeyVar(name)}.`,
        );
      return 0;
    }
    if (after.length === 0) throw new UsageError("usage: aps run <profile> -- <command...>");
    const cmd = [...after];
    const bin = basename(cmd[0] as string).replace(/\.(?:exe|cmd)$/i, "");
    if (bin === "codex" && tp.codex) cmd.splice(1, 0, ...codexArgs(name, tp.codex));
    return await new Promise<number>((res) => {
      const child = spawn(cmd[0] as string, cmd.slice(1), {
        stdio: "inherit",
        env: { ...process.env, ...env },
      });
      child.on("error", (e) => {
        io.err(`error: cannot start ${cmd[0]}: ${(e as Error).message}`);
        res(127);
      });
      child.on("close", (code, signal) => res(code ?? (signal ? 128 : 1)));
    });
  }

  if (command === "use") {
    const official = name === "official";
    const tp = official ? {} : need(profiles, name);
    const picked = official
      ? tools(values.tool)
      : tools(
          values.tool,
          TOOLS.filter((t) => tp[t]),
        );
    const targets = homes({ wsl: values["also-wsl"], windows: values["also-windows"] });
    const plans: FilePlan[] = [];
    const secrets: string[] = [];
    for (const { label, home } of targets) {
      for (const t of picked) {
        const p: ToolProfile | null = official ? null : ((tp as Record<Tool, ToolProfile>)[t] ?? null);
        const secret = p?.key && t !== "codex" ? resolve(p.key) : null;
        if (secret) secrets.push(secret);
        const dir = dirFor(t, home);
        const made =
          t === "claude"
            ? [planClaude(dir, p, secret)]
            : t === "codex"
              ? [planCodex(dir, official ? null : name, p)]
              : planGemini(dir, p, secret);
        for (const f of made)
          plans.push({
            ...f,
            note: f.note ? `${f.note} (${label})` : label === "this machine" ? undefined : label,
          });
      }
    }
    const changed = plans.filter((f) => (f.before ?? "") !== f.after);
    if (changed.length === 0) {
      io.out("no changes: the config already matches");
      return 0;
    }
    for (const f of changed) {
      io.out(maskAll(lineDiff(f.before, f.after, f.file).join("\n"), secrets));
      if (f.note) io.out(`# ${f.note}`);
    }
    if (!values.yes) {
      io.out(
        `\nDry run: ${changed.length} file(s) would change. Run again with --yes to write (a backup is kept; \`aps undo\` restores it).`,
      );
      return 1;
    }
    writeBatch(changed.map((f) => ({ file: f.file, content: f.after })));
    io.out(`\nwrote ${changed.length} file(s). Undo with: aps undo`);
    return 0;
  }
  throw new UsageError(`unknown command "${command}". Run aps --help`);
}

function writeProbe(text: string): string {
  const file = `${profilesPath()}.probe`;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  return file;
}

function describe(tool: Tool): string {
  const dir = dirFor(tool, null);
  try {
    if (tool === "claude") {
      const env = (parseObject(readIf(`${dir}/settings.json`), "settings.json").env ?? {}) as Record<
        string,
        string
      >;
      return env.ANTHROPIC_BASE_URL || env.ANTHROPIC_MODEL
        ? `${env.ANTHROPIC_BASE_URL ?? "(default endpoint)"} model ${env.ANTHROPIC_MODEL ?? "(default)"} token ${env.ANTHROPIC_AUTH_TOKEN ? maskValue(env.ANTHROPIC_AUTH_TOKEN) : "none"}`
        : "official defaults";
    }
    if (tool === "codex") {
      const t = readIf(`${dir}/config.toml`);
      if (!t) return "official defaults";
      const cfg = parse(t) as {
        model?: string;
        model_provider?: string;
        model_providers?: Record<string, { base_url?: string }>;
      };
      return cfg.model_provider
        ? `provider ${cfg.model_provider} ${cfg.model_providers?.[cfg.model_provider]?.base_url ?? ""} model ${cfg.model ?? "(default)"}`
        : `official provider, model ${cfg.model ?? "(default)"}`;
    }
    const s = parseObject(readIf(`${dir}/settings.json`), "settings.json") as { model?: { name?: string } };
    const env = readIf(`${dir}/.env`) ?? "";
    const base = /GOOGLE_GEMINI_BASE_URL=["']?([^"'\n]+)/.exec(env)?.[1];
    return base || s.model?.name
      ? `${base ?? "(default endpoint)"} model ${s.model?.name ?? "(default)"} key ${/GEMINI_API_KEY=/.test(env) ? "[masked]" : "none"}`
      : "official defaults";
  } catch (error) {
    return `unreadable (${(error as Error).message})`;
  }
}

const readIf = (f: string): string | null => (existsSync(f) ? readFileSync(f, "utf8") : null);

function importCurrent(tool: Tool): Record<string, string> | null {
  const dir = dirFor(tool, null);
  if (tool === "claude") {
    const env = (parseObject(readIf(`${dir}/settings.json`), "settings.json").env ?? {}) as Record<
      string,
      string
    >;
    if (!env.ANTHROPIC_BASE_URL && !env.ANTHROPIC_MODEL) return null;
    return {
      ...(env.ANTHROPIC_BASE_URL ? { base_url: env.ANTHROPIC_BASE_URL } : {}),
      key: "env:ANTHROPIC_AUTH_TOKEN",
      ...(env.ANTHROPIC_MODEL ? { model: env.ANTHROPIC_MODEL } : {}),
    };
  }
  const t = readIf(`${dir}/config.toml`);
  if (!t) return null;
  const cfg = parse(t) as {
    model?: string;
    model_provider?: string;
    model_providers?: Record<string, { base_url?: string; env_key?: string; wire_api?: string }>;
  };
  const p = cfg.model_provider ? cfg.model_providers?.[cfg.model_provider] : undefined;
  if (!p?.base_url) return null;
  return {
    base_url: p.base_url,
    key: `env:${p.env_key ?? "OPENAI_API_KEY"}`,
    ...(cfg.model ? { model: cfg.model } : {}),
    ...(p.wire_api ? { wire_api: p.wire_api } : {}),
  };
}
