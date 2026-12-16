/** First-party endpoints only, each with the docs page that publishes it. Anything else is a custom profile. */
export interface Preset {
  tool: "claude" | "codex" | "gemini";
  base_url: string;
  docs: string;
}

export const PRESETS: Record<string, Preset> = {
  "anthropic-api": {
    tool: "claude",
    base_url: "https://api.anthropic.com",
    docs: "https://docs.claude.com/en/api/overview",
  },
  "openai-api": {
    tool: "codex",
    base_url: "https://api.openai.com/v1",
    docs: "https://platform.openai.com/docs/api-reference",
  },
  "gemini-api": {
    tool: "gemini",
    base_url: "https://generativelanguage.googleapis.com",
    docs: "https://ai.google.dev/gemini-api/docs",
  },
  "deepseek-anthropic": {
    tool: "claude",
    base_url: "https://api.deepseek.com/anthropic",
    docs: "https://api-docs.deepseek.com/guides/anthropic_api",
  },
};
