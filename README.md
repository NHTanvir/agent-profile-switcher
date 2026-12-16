# agent-profile-switcher: switch Claude Code, Codex and Gemini CLI API providers from the terminal

```
aps add work --tool claude --base-url https://api.example.com --key env:WORK_KEY --model my-model
eval "$(aps env work)"            # this terminal only; nothing is written to disk
aps run work -- claude            # one process only (Codex gets -c overrides)
aps use work --also-wsl           # dry run: a masked diff of only the connection keys; add --yes to write
aps undo                          # restore the last write, byte for byte
```

`profiles.toml` (default `~/.config/aps/profiles.toml`) holds **references, never keys**. A literal key fails validation.

```toml
[profiles.work.claude]
base_url = "https://api.example.com"
key = "env:WORK_KEY"        # or keychain:NAME (macOS security, Linux secret-tool) or cmd:<your command>
model = "my-model"
[profiles.work.codex]
base_url = "https://api.example.com/v1"
key = "env:WORK_KEY"
wire_api = "responses"
```

- **Per-shell and per-process.** `aps env` (bash, zsh, fish, pwsh; values quoted safely) and `aps run` write nothing, so two terminals can use two providers.
- **Provably minimal edits.** `use` touches only: Claude `env.ANTHROPIC_BASE_URL` / `ANTHROPIC_AUTH_TOKEN` / `ANTHROPIC_MODEL`; Codex `model`, `model_provider` and one `[model_providers.aps-<name>]` table (comments and other tables kept; the key is never written, `env_key` names a variable); Gemini `model.name` plus `GEMINI_API_KEY` and `GOOGLE_GEMINI_BASE_URL` lines in `~/.gemini/.env`. Old and new files are parsed and the write aborts if any other key changed. Atomic writes, a backup per write, `aps undo`.
- **Secrets masked** in every diff and in `current`; resolved only when used. Claude and Gemini need the key inside their own config files, so `use` does write it there (masked in output); `env`, `run` and Codex do not.
- **WSL and Windows.** `--also-wsl` (from Windows, through `wsl.exe` and `\\wsl$`) and `--also-windows` (from WSL, through `cmd.exe` and `wslpath`) apply the same change to both homes.
- `aps use official` removes the overrides. Presets (`aps list`) are first-party endpoints only, each with its docs URL.

Exit codes: 0 ok, 1 dry run has changes, 2 validation or verify failure, 3 secret unresolved. Respects `CLAUDE_CONFIG_DIR` and `CODEX_HOME`.

## Limits

- Current Codex accepts only `wire_api = "responses"`; older Codex builds that need `"chat"` must set it in the profile.
- The Gemini `.env` key line and `model.name` follow the Gemini CLI docs; `use official` removes the key and base URL lines but leaves `model` lines alone.
- The WSL paths were written from the documented commands and not run on a real Windows machine.
- The `deepseek-anthropic` preset URL comes from memory of DeepSeek's docs; check the linked page.

MIT licensed.
