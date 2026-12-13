/** Names for the AI providers the API knows (its ids: gemini, anthropic, groq, openrouter). */
const PROVIDER_NAME: Record<string, string> = {
  gemini: "Google Gemini",
  anthropic: "Anthropic Claude",
  groq: "Groq",
  openrouter: "OpenRouter",
};

/** Where a person creates a key, in words. */
export const PROVIDER_CONSOLE: Record<string, string> = {
  gemini: "Google AI Studio",
  anthropic: "the Anthropic Console",
  groq: "the Groq console",
  openrouter: "your OpenRouter settings",
};

export const providerName = (id: string | null | undefined) => (id ? (PROVIDER_NAME[id] ?? id) : "");
