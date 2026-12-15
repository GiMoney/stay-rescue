import dotenv from "dotenv";
import path from "node:path";
import type { SpecialistId, TtsProviderName } from "./types/concierge.js";

dotenv.config();

export type LlmProviderMode = "auto" | "anthropic" | "openai" | "groq" | "gemini" | "mock";

export interface VoiceConfigMap {
  provider: TtsProviderName;
  bySpecialist: Record<SpecialistId, string>;
}

export interface AppConfig {
  port: number;
  publicBaseUrl: string;
  databasePath: string;
  llmProvider: LlmProviderMode;
  anthropicApiKey: string;
  anthropicModel: string;
  openaiApiKey: string;
  openaiBaseUrl: string;
  openaiModel: string;
  groqApiKey: string;
  groqModel: string;
  geminiApiKey: string;
  geminiModel: string;
  twilioAccountSid: string;
  twilioAuthToken: string;
  twilioPhoneNumber: string;
  twilioApiKeySid: string;
  twilioApiKeySecret: string;
  twilioTwimlAppSid: string;
  voices: VoiceConfigMap;
  validateTwilioSignature: boolean;
  allowLocalSimulator: boolean;
  outboundDemoPin: string;
  maxOutboundPerNumberPerDay: number;
  maxGlobalOutboundPerDay: number;
  maxVoiceTokensPerIpPerHour: number;
  outboundAllowedPrefixes: string[];
  maxCallDurationSeconds: number;
  enableSmsSummary: boolean;
}

const DEFAULT_ELEVENLABS_VOICES: Record<SpecialistId, string> = {
  chloe: "dmWfLQZJq7wNPv9WmtiM-v4-0.42_0.85", // Emma — Warm, sharp US priority concierge
  marcus: "goT3UYdM9bhm0n2lmKQx-v4-0.48_0.85", // Edward — Calm British Property & Locksmith Ops (en-GB)
  elena: "KoVIHoyLDrQyd4pGalbs-v4-0.48_0.85", // Autumn Veil — Grounded Trust & Safety Senior Lead
};

const DEFAULT_GOOGLE_VOICES: Record<SpecialistId, string> = {
  chloe: "en-US-Chirp3-HD-Aoede",
  marcus: "en-GB-Chirp3-HD-Charon",
  elena: "en-US-Chirp3-HD-Leda",
};

function parseBool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value.trim() === "") return fallback;
  return ["1", "true", "yes", "on"].includes(value.trim().toLowerCase());
}

function parseIntOr(value: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function normalizeBaseUrl(raw: string): string {
  return raw.replace(/\/+$/, "");
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const port = parseIntOr(env.PORT, 3000);
  const publicBaseUrl = normalizeBaseUrl(
    env.PUBLIC_BASE_URL?.trim() ||
      env.RENDER_EXTERNAL_URL?.trim() ||
      `http://localhost:${port}`,
  );

  const ttsProvider: TtsProviderName =
    env.TTS_PROVIDER?.trim().toLowerCase() === "google" ? "Google" : "ElevenLabs";
  const defaults =
    ttsProvider === "Google" ? DEFAULT_GOOGLE_VOICES : DEFAULT_ELEVENLABS_VOICES;

  const llmRaw = (env.LLM_PROVIDER?.trim().toLowerCase() || "auto") as LlmProviderMode;
  const llmProvider: LlmProviderMode = [
    "auto",
    "anthropic",
    "openai",
    "groq",
    "gemini",
    "mock",
  ].includes(llmRaw)
    ? llmRaw
    : "auto";

  const allowedPrefixes = (env.OUTBOUND_ALLOWED_PREFIXES || "+1")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  const isLocalBaseUrl = /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(
    publicBaseUrl,
  );
  const defaultValidateSignature = !isLocalBaseUrl && Boolean(env.TWILIO_AUTH_TOKEN);

  return {
    port,
    publicBaseUrl,
    databasePath: env.DATABASE_PATH?.trim() || path.resolve("data", "stay-rescue.db"),
    llmProvider,
    anthropicApiKey: env.ANTHROPIC_API_KEY?.trim() || "",
    anthropicModel: env.ANTHROPIC_MODEL?.trim() || "claude-sonnet-4-5",
    openaiApiKey: env.OPENAI_API_KEY?.trim() || "",
    openaiBaseUrl: env.OPENAI_BASE_URL?.trim() || "",
    openaiModel: env.OPENAI_MODEL?.trim() || "gpt-4.1-mini",
    groqApiKey: env.GROQ_API_KEY?.trim() || "",
    groqModel: env.GROQ_MODEL?.trim() || "qwen/qwen3.8-27b",
    geminiApiKey: env.GEMINI_API_KEY?.trim() || "",
    geminiModel: env.GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite",
    twilioAccountSid: env.TWILIO_ACCOUNT_SID?.trim() || "",
    twilioAuthToken: env.TWILIO_AUTH_TOKEN?.trim() || "",
    twilioPhoneNumber: env.TWILIO_PHONE_NUMBER?.trim() || "",
    twilioApiKeySid: env.TWILIO_API_KEY_SID?.trim() || "",
    twilioApiKeySecret: env.TWILIO_API_KEY_SECRET?.trim() || "",
    twilioTwimlAppSid: env.TWILIO_TWIML_APP_SID?.trim() || "",
    voices: {
      provider: ttsProvider,
      bySpecialist: {
        chloe: env.VOICE_CHLOE?.trim() || defaults.chloe,
        marcus: env.VOICE_MARCUS?.trim() || defaults.marcus,
        elena: env.VOICE_ELENA?.trim() || defaults.elena,
      },
    },
    validateTwilioSignature: parseBool(
      env.VALIDATE_TWILIO_SIGNATURE,
      defaultValidateSignature,
    ),
    allowLocalSimulator: parseBool(env.ALLOW_LOCAL_SIMULATOR, true),
    outboundDemoPin: env.OUTBOUND_DEMO_PIN?.trim() || "",
    maxOutboundPerNumberPerDay: parseIntOr(env.MAX_OUTBOUND_PER_NUMBER_PER_DAY, 3),
    maxGlobalOutboundPerDay: parseIntOr(env.MAX_GLOBAL_OUTBOUND_PER_DAY, 15),
    maxVoiceTokensPerIpPerHour: parseIntOr(env.MAX_VOICE_TOKENS_PER_IP_PER_HOUR, 30),
    outboundAllowedPrefixes: allowedPrefixes.length > 0 ? allowedPrefixes : ["+1"],
    maxCallDurationSeconds: parseIntOr(env.MAX_CALL_DURATION_SECONDS, 600),
    enableSmsSummary: parseBool(env.ENABLE_SMS_SUMMARY, false),
  };
}

export function resolveEffectiveLlmProvider(
  config: AppConfig,
): Exclude<LlmProviderMode, "auto"> {
  if (config.llmProvider !== "auto") return config.llmProvider;
  if (config.groqApiKey) return "groq";
  if (config.anthropicApiKey) return "anthropic";
  if (config.openaiApiKey) return "openai";
  if (config.geminiApiKey) return "gemini";
  return "mock";
}

export function toWebSocketUrl(publicBaseUrl: string, pathname: string): string {
  const url = new URL(pathname, `${publicBaseUrl}/`);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return url.toString();
}
