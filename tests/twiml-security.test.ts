import assert from "node:assert/strict";
import test from "node:test";
import twilio from "twilio";
import { loadConfig } from "../src/config.js";
import { createIncidentForScenario, filterStaysForCity } from "../src/domain/catalog.js";
import {
  formatTextForTranscript,
  StreamingTokenSanitizer,
} from "../src/llm/tokenSanitizer.js";
import {
  validateOutboundDestination,
  validateTwilioHttpRequest,
} from "../src/twilio/security.js";
import { buildConversationRelayTwiml } from "../src/twilio/twiml.js";
import type { GuestAccountState } from "../src/types/concierge.js";

test("buildConversationRelayTwiml renders ElevenLabs v4, en-US & en-GB languages, and per-sentence tags", () => {
  const config = loadConfig({
    PUBLIC_BASE_URL: "https://stay-rescue.onrender.com",
    TTS_PROVIDER: "ElevenLabs",
  });
  const incident = createIncidentForScenario("lockout");
  const account: GuestAccountState = {
    callerKey: "+14155550199",
    displayLabel: "Guest ••••0199",
    callCount: 1,
    resolvedCount: 0,
    savedPreferences: [],
    activeIncident: incident,
    transcript: [],
    history: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  const xml = buildConversationRelayTwiml({
    config,
    callerKey: account.callerKey,
    account,
    incident,
    entryMode: "webrtc",
  });

  assert.match(xml, /<ConversationRelay/);
  assert.match(xml, /dmWfLQZJq7wNPv9WmtiM-v4/);
  assert.match(xml, /goT3UYdM9bhm0n2lmKQx-v4/);
  assert.match(xml, /<Language[^>]*code="en-US"/);
  assert.match(xml, /<Language[^>]*code="en-GB"/);
  assert.match(xml, /\[warmly, briskly\]/);
  assert.match(xml, /applicationReconnect="true"/);
  assert.match(xml, /events="config-updated speaker-events"/);
});

test("filterStaysForCity accurately enforces price, beds, parking, and excluded neighborhoods", () => {
  const sf = filterStaysForCity("San Francisco", {
    maxPriceUsd: 240,
    minBeds: 2,
    requireParking: true,
    requireSelfCheckIn: true,
    requirePets: false,
    excludeNeighborhood: "Mission",
    preferNeighborhood: null,
  });
  assert.equal(sf.length, 1);
  assert.equal(sf[0].name, "Marina Bayview Carriage House");
  assert.equal(sf[0].optionNumber, 1);
});

test("validateTwilioHttpRequest & validateOutboundDestination enforce security guardrails", () => {
  const token = "stayrescue_secret_token";
  const config = loadConfig({
    PUBLIC_BASE_URL: "https://stay-rescue.onrender.com",
    TWILIO_AUTH_TOKEN: token,
    VALIDATE_TWILIO_SIGNATURE: "true",
    OUTBOUND_ALLOWED_PREFIXES: "+1",
  });

  const body = { From: "client:guest_web", scenarioId: "cancelled" };
  const sig = twilio.getExpectedTwilioSignature(token, "https://stay-rescue.onrender.com/twiml", body);

  const req = (headerSig?: string) =>
    ({
      method: "POST",
      originalUrl: "/twiml",
      protocol: "https",
      body,
      header: (h: string) => {
        if (h.toLowerCase() === "x-twilio-signature") return headerSig;
        if (h.toLowerCase() === "host") return "stay-rescue.onrender.com";
        if (h.toLowerCase() === "x-forwarded-proto") return "https";
        return undefined;
      },
    }) as unknown as Parameters<typeof validateTwilioHttpRequest>[0];

  assert.equal(validateTwilioHttpRequest(req(sig), config), true);
  assert.equal(validateTwilioHttpRequest(req("bad_sig"), config), false);
  assert.equal(validateOutboundDestination("+1 (206) 555-0142", config).valid, true);
  assert.equal(validateOutboundDestination("+442079460192", config).valid, false);
});

test("StreamingTokenSanitizer strips think/XML and carries warm delivery tag per sentence", () => {
  const s = new StreamingTokenSanitizer({ defaultDeliveryTag: "warmly, briskly" });
  const out =
    s.push("<think>internal</think>I've got your booking! Let's fix that lock now.") +
    s.flush();
  assert.equal(
    out.replace(/\s+/g, " ").trim(),
    "[warmly, briskly] I've got your booking! [warmly, briskly] Let's fix that lock now.",
  );
  assert.equal(
    formatTextForTranscript(out),
    "I've got your booking! Let's fix that lock now.",
  );
});
