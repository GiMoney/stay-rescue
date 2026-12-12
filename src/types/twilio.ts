/**
 * Twilio Conversation Relay WebSocket protocol message definitions (2026 GA).
 * Ref: https://www.twilio.com/docs/voice/conversationrelay/websocket-messages
 * Ref: https://www.twilio.com/docs/voice/conversationrelay/dynamic-configuration
 */

export interface SetupMessage {
  type: "setup";
  sessionId: string;
  accountSid: string;
  callSid: string;
  from: string;
  to: string;
  direction?: string;
  connectionType?: "initial" | "reconnect";
  reconnectAttempt?: number;
  customParameters?: Record<string, string>;
}

export interface PromptMessage {
  type: "prompt";
  voicePrompt: string;
  lang?: string;
  last?: boolean;
}

export interface DtmfMessage {
  type: "dtmf";
  digit: string;
}

export interface InterruptMessage {
  type: "interrupt";
  utteranceUntilInterrupt: string;
  durationUntilInterruptMs: number;
}

export interface InfoMessage {
  type: "info";
  name: string;
  value?: string | Record<string, unknown>;
}

export interface ErrorMessage {
  type: "error";
  description: string;
}

export type InboundRelayMessage =
  | SetupMessage
  | PromptMessage
  | DtmfMessage
  | InterruptMessage
  | InfoMessage
  | ErrorMessage;

export interface TextTokenMessage {
  type: "text";
  token: string;
  last?: boolean;
  lang?: string;
  interruptible?: boolean;
  preemptible?: boolean;
}

export interface PlayMediaMessage {
  type: "play";
  source: string;
  loop?: number;
  preemptible?: boolean;
  interruptible?: boolean;
}

export interface LanguageConfigEntry {
  code?: string;
  ttsProvider?: string;
  voice?: string;
  transcriptionProvider?: string;
  speechModel?: string;
  hints?: string;
  ttsTextNormalization?: "on" | "auto" | "off";
}

export interface SessionConfigSettings {
  ttsLanguage?: string;
  transcriptionLanguage?: string;
  dtmfDetection?: boolean;
  interruptible?: "none" | "dtmf" | "speech" | "any";
  interruptSensitivity?: "high" | "medium" | "low";
}

export interface ConfigMessage {
  type: "config";
  language?: LanguageConfigEntry | LanguageConfigEntry[];
  session?: SessionConfigSettings;
}

export interface HintsMessage {
  type: "hints";
  hints: string;
}

export interface EndSessionMessage {
  type: "end";
  handoffData?: string;
}

export type OutboundRelayMessage =
  | TextTokenMessage
  | PlayMediaMessage
  | ConfigMessage
  | HintsMessage
  | EndSessionMessage;
