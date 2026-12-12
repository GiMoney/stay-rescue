import twilio from "twilio";
import type { AppConfig } from "../config.js";
import { toWebSocketUrl } from "../config.js";
import { isValidScenario, SPECIALISTS } from "../domain/catalog.js";
import { buildOpeningGreeting } from "../domain/prompts.js";
import type {
  ActiveIncident,
  EntryMode,
  GuestAccountState,
  ScenarioId,
} from "../types/concierge.js";

export interface BuildTwimlOptions {
  config: AppConfig;
  callerKey: string;
  account: GuestAccountState;
  incident: ActiveIncident;
  entryMode: EntryMode;
}

export function buildConversationRelayTwiml(options: BuildTwimlOptions): string {
  const { config, callerKey, account, incident, entryMode } = options;
  const wsUrl = toWebSocketUrl(config.publicBaseUrl, "/ws/conversation-relay");
  const connectActionUrl = `${config.publicBaseUrl}/connect-action`;

  const response = new twilio.twiml.VoiceResponse();
  const connect = response.connect({ action: connectActionUrl });

  const greeting = buildOpeningGreeting(
    account,
    incident,
    entryMode === "outbound-rescue",
  );

  const relayAttrs: Record<string, string | boolean | number> = {
    url: wsUrl,
    welcomeGreeting: greeting,
    welcomeGreetingInterruptible: "any",
    ttsProvider: config.voices.provider,
    voice: config.voices.bySpecialist.chloe,
    ttsLanguage: "en-US",
    transcriptionProvider: "Deepgram",
    speechModel: "nova-3-general",
    transcriptionLanguage: "en-US",
    dtmfDetection: true,
    interruptible: "any",
    interruptSensitivity: "medium",
    ignoreBackchannel: true,
    echoPromptFiltering: true,
    turnDetection: true,
    turnMinSilence: 500,
    speechTimeout: "1800",
    applicationReconnect: true,
    events: "config-updated speaker-events",
    hints: SPECIALISTS.chloe.speechHints.join(","),
  };

  if (config.voices.provider === "ElevenLabs") {
    relayAttrs.elevenlabsTextNormalization = "off";
  }

  const relay = connect.conversationRelay(
    relayAttrs as unknown as Parameters<typeof connect.conversationRelay>[0],
  );

  // Pre-declare en-US (Chloe & Elena) and en-GB (Marcus Dispatch) so mid-call
  // zero-hold warm transfers work immediately without Error 64106.
  relay.language({
    code: "en-US",
    ttsProvider: config.voices.provider,
    voice: config.voices.bySpecialist.chloe,
    transcriptionProvider: "Deepgram",
    speechModel: "nova-3-general",
  });
  relay.language({
    code: "en-GB",
    ttsProvider: config.voices.provider,
    voice: config.voices.bySpecialist.marcus,
    transcriptionProvider: "Deepgram",
    speechModel: "nova-3-general",
  });

  relay.parameter({ name: "callerKey", value: callerKey });
  relay.parameter({ name: "entryMode", value: entryMode });
  relay.parameter({ name: "scenarioId", value: incident.scenarioId });
  relay.parameter({ name: "incidentId", value: incident.incidentId });

  return response.toString();
}

export function resolveRequestedScenario(raw?: string): ScenarioId {
  const cleaned = (raw ?? "").trim().toLowerCase();
  return isValidScenario(cleaned) ? cleaned : "lockout";
}

export function buildConnectActionTwiml(handoffDataRaw?: string): string {
  const response = new twilio.twiml.VoiceResponse();
  let farewell = "Thank you for calling StayRescue. Safe travels tonight.";
  if (handoffDataRaw) {
    try {
      const parsed = JSON.parse(handoffDataRaw) as { farewell?: string };
      if (parsed.farewell) farewell = parsed.farewell;
    } catch {
      // ignore
    }
  }
  response.say({ voice: "Polly.Joanna-Neural" }, farewell);
  response.hangup();
  return response.toString();
}
