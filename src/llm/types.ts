import type { SpecialistId, SupportedLanguageCode } from "../types/concierge.js";

export interface LlmMessage {
  role: "user" | "assistant";
  content: string;
}

export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: {
    type: "object";
    properties: Record<
      string,
      {
        type: string;
        description: string;
        enum?: string[];
      }
    >;
    required?: string[];
  };
}

export interface ToolExecutionResult {
  ok: boolean;
  data: Record<string, unknown>;
  stopTurnAfterTool?: boolean;
  sideEffectOnly?: boolean;
}

export type ToolExecutor = (
  toolName: string,
  args: Record<string, unknown>,
) => Promise<ToolExecutionResult>;

export interface StreamReplyRequest {
  systemPrompt: string;
  messages: LlmMessage[];
  tools: ToolDefinition[];
  specialistId: SpecialistId;
  activeLanguage: SupportedLanguageCode;
  wasJustInterrupted?: boolean;
  interruptedUtterance?: string;
  signal: AbortSignal;
  onToken: (token: string) => void;
  executeTool: ToolExecutor;
}

export interface StreamReplyResponse {
  fullText: string;
  aborted: boolean;
  stoppedByTool: boolean;
  toolCallsExecuted: string[];
  firstTokenLatencyMs: number | null;
}

export interface LlmAdapter {
  readonly providerName: "anthropic" | "openai" | "groq" | "gemini" | "mock";
  readonly modelName: string;
  streamReply(request: StreamReplyRequest): Promise<StreamReplyResponse>;
}
