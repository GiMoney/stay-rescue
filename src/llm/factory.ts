import { resolveEffectiveLlmProvider, type AppConfig } from "../config.js";
import { AnthropicLlmAdapter } from "./anthropic.js";
import { GeminiLlmAdapter } from "./gemini.js";
import { MockLlmAdapter } from "./mock.js";
import { OpenAiLlmAdapter } from "./openai.js";
import type { LlmAdapter } from "./types.js";

export function createLlmAdapter(config: AppConfig): LlmAdapter {
  const effective = resolveEffectiveLlmProvider(config);

  switch (effective) {
    case "anthropic":
      if (!config.anthropicApiKey) {
        throw new Error("LLM_PROVIDER=anthropic requires ANTHROPIC_API_KEY");
      }
      return new AnthropicLlmAdapter(config.anthropicApiKey, config.anthropicModel);

    case "groq":
      if (!config.groqApiKey) {
        throw new Error("LLM_PROVIDER=groq requires GROQ_API_KEY");
      }
      return new OpenAiLlmAdapter(config.groqApiKey, config.groqModel, {
        baseURL: "https://api.groq.com/openai/v1",
        providerName: "groq",
      });

    case "openai":
      if (!config.openaiApiKey) {
        throw new Error("LLM_PROVIDER=openai requires OPENAI_API_KEY");
      }
      return new OpenAiLlmAdapter(config.openaiApiKey, config.openaiModel, {
        baseURL: config.openaiBaseUrl || undefined,
        providerName: "openai",
      });

    case "gemini":
      if (!config.geminiApiKey) {
        throw new Error("LLM_PROVIDER=gemini requires GEMINI_API_KEY");
      }
      return new GeminiLlmAdapter(config.geminiApiKey, config.geminiModel);

    case "mock":
    default:
      return new MockLlmAdapter();
  }
}
