import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { WebSocket } from "ws";
import { loadConfig } from "../src/config.js";
import { MockLlmAdapter } from "../src/llm/mock.js";
import { createStayRescueServer } from "../src/server.js";
import { StayRescueStore } from "../src/storage/store.js";

function openWs(url: string): Promise<{ ws: WebSocket; received: Record<string, unknown>[] }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const received: Record<string, unknown>[] = [];
    ws.on("message", (d) => {
      try {
        received.push(JSON.parse(d.toString()) as Record<string, unknown>);
      } catch {}
    });
    ws.once("open", () => resolve({ ws, received }));
    ws.once("error", reject);
  });
}

async function waitFor(predicate: () => boolean, timeoutMs = 3000, label = "state"): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

test("Full StayRescue Track 1 flow: DTMF PIN -> live stay filter -> zero-hold Marcus en-GB warm transfer -> instant $0 rebooking", async () => {
  const store = new StayRescueStore(":memory:");
  const config = loadConfig({
    PORT: "0",
    PUBLIC_BASE_URL: "http://localhost:0",
    LLM_PROVIDER: "mock",
    VALIDATE_TWILIO_SIGNATURE: "false",
    ALLOW_LOCAL_SIMULATOR: "true",
  });
  const server = createStayRescueServer({
    config,
    store,
    llm: new MockLlmAdapter(),
    silenceTimeoutMs: 60_000,
  });

  await new Promise<void>((r) => server.httpServer.listen(0, r));
  const port = (server.httpServer.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;
  const wsUrl = `ws://127.0.0.1:${port}/ws/simulator`;

  try {
    // 0. Verify all 5 concierge chimes return valid RIFF/WAVE headers
    for (const sfx of [
      "handoff-chime",
      "lock-ping",
      "lock-open",
      "booking-confirmed",
      "pin-error",
    ]) {
      const r = await fetch(`${baseUrl}/audio/${sfx}.wav`);
      assert.equal(r.status, 200);
      const buf = Buffer.from(await r.arrayBuffer());
      assert.equal(buf.subarray(0, 4).toString("ascii"), "RIFF");
      assert.equal(buf.subarray(8, 12).toString("ascii"), "WAVE");
    }

    const { ws, received } = await openWs(wsUrl);
    ws.send(
      JSON.stringify({
        type: "setup",
        sessionId: "SR_E2E_1",
        callSid: "CA_SR_1",
        from: "guest_e2e",
        to: "+10000000000",
        customParameters: {
          callerKey: "guest_e2e",
          entryMode: "simulator",
          scenarioId: "cancelled",
        },
      }),
    );

    await waitFor(
      () => received.some((m) => m.type === "text" && m.last === true),
      2500,
      "opening greeting",
    );

    // 1. Punch private 4-digit Guest PIN 4821# over DTMF
    for (const d of "4821#") ws.send(JSON.stringify({ type: "dtmf", digit: d }));
    await waitFor(
      () => store.getGuest("guest_e2e")?.activeIncident.pinVerified === true,
      2500,
      "PIN verified via DTMF",
    );

    // 2. Barge-in & speak natural multi-constraint search filter!
    ws.send(
      JSON.stringify({
        type: "interrupt",
        utteranceUntilInterrupt: "Tell me what you want",
        durationUntilInterruptMs: 700,
      }),
    );
    ws.send(
      JSON.stringify({
        type: "prompt",
        voicePrompt: "Wait—skip Mission, I need 2 beds with free parking under $240!",
        last: true,
      }),
    );
    await waitFor(
      () => store.getGuest("guest_e2e")?.activeIncident.matchedStays.length === 1,
      2500,
      "filtered stays to 1 exact match",
    );
    assert.equal(
      store.getGuest("guest_e2e")!.activeIncident.matchedStays[0].name,
      "Marina Bayview Carriage House",
    );
    assert.ok(store.getGuest("guest_e2e")!.savedPreferences.includes("Free parking"));

    // 3. Zero-hold warm transfer to Elena (Trust & Safety) -> verifies valid config schema (NO elevenlabsTextNormalization!)
    ws.send(
      JSON.stringify({
        type: "prompt",
        voicePrompt: "Can you transfer me to Elena in Trust and Safety?",
        last: true,
      }),
    );
    await waitFor(
      () => store.getGuest("guest_e2e")?.activeIncident.activeSpecialist === "elena",
      2500,
      "warm transfer to Elena",
    );
    const configFrame = received.find((m) => m.type === "config") as
      | { language?: Record<string, unknown> }
      | undefined;
    assert.ok(configFrame);
    assert.equal("elevenlabsTextNormalization" in (configFrame.language || {}), false);
    assert.equal(store.getGuest("guest_e2e")!.activeIncident.stayCoverCreditUsd, 150);

    // 4. Instant DTMF booking ("1#") -> confirms $0 net due booking + instant door code!
    ws.send(JSON.stringify({ type: "dtmf", digit: "1" }));
    ws.send(JSON.stringify({ type: "dtmf", digit: "#" }));
    await waitFor(
      () => store.getGuest("guest_e2e")?.activeIncident.status === "resolved",
      2500,
      "instant replacement stay confirmed",
    );

    const finalState = store.getGuest("guest_e2e")!;
    assert.equal(finalState.resolvedCount, 1);
    assert.equal(finalState.activeIncident.confirmedReplacement?.guestNetDueUsd, 0);
    assert.equal(finalState.activeIncident.confirmedReplacement?.instantDoorCode, "6219#");
    assert.ok(
      received.some(
        (m) => m.type === "play" && String(m.source).endsWith("/audio/booking-confirmed.wav"),
      ),
    );

    ws.close();
  } finally {
    await server.close();
    store.close();
  }
});

test("Lockout scenario supports live smart-lock diagnostics, Marcus en-GB transfer, and backup lockbox unlock", async () => {
  const store = new StayRescueStore(":memory:");
  const config = loadConfig({
    PORT: "0",
    PUBLIC_BASE_URL: "http://localhost:0",
    LLM_PROVIDER: "mock",
    VALIDATE_TWILIO_SIGNATURE: "false",
    ALLOW_LOCAL_SIMULATOR: "true",
  });
  const server = createStayRescueServer({
    config,
    store,
    llm: new MockLlmAdapter(),
    silenceTimeoutMs: 60_000,
  });

  await new Promise<void>((r) => server.httpServer.listen(0, r));
  const port = (server.httpServer.address() as AddressInfo).port;
  const wsUrl = `ws://127.0.0.1:${port}/ws/simulator`;

  try {
    const { ws, received } = await openWs(wsUrl);
    ws.send(
      JSON.stringify({
        type: "setup",
        sessionId: "SR_LOCK_1",
        callSid: "CA_LK_1",
        from: "guest_lock",
        to: "+10000000000",
        customParameters: {
          callerKey: "guest_lock",
          entryMode: "simulator",
          scenarioId: "lockout",
        },
      }),
    );
    await waitFor(() => received.some((m) => m.type === "text" && m.last === true));

    // Verify PIN via DTMF
    for (const d of "4821#") ws.send(JSON.stringify({ type: "dtmf", digit: d }));
    await waitFor(() => store.getGuest("guest_lock")?.activeIncident.pinVerified === true);

    // Warm transfer via DTMF shortcut *1# -> Marcus (en-GB)
    for (const d of "*1#") ws.send(JSON.stringify({ type: "dtmf", digit: d }));
    await waitFor(
      () => store.getGuest("guest_lock")?.activeIncident.activeSpecialist === "marcus",
      2500,
      "Marcus en-GB warm transfer",
    );
    assert.equal(store.getGuest("guest_lock")!.activeIncident.activeLanguage, "en-GB");

    // Ask Marcus for backup lockbox code -> resolves with 7391 + $50 credit!
    ws.send(
      JSON.stringify({
        type: "prompt",
        voicePrompt: "Please give me the backup lockbox code!",
        last: true,
      }),
    );
    await waitFor(
      () => store.getGuest("guest_lock")?.activeIncident.smartLock?.backupLockboxCode === "7391",
      2500,
      "backup lockbox code released",
    );
    assert.equal(store.getGuest("guest_lock")!.activeIncident.status, "resolved");

    ws.close();
  } finally {
    await server.close();
    store.close();
  }
});

test("Hardening: SSE requires callerKey, voice-token rate-limits per IP, out-of-range options don't book Option 1, and warm transfers stay scenario-aware", async () => {
  const store = new StayRescueStore(":memory:");
  const config = loadConfig({
    PORT: "0",
    PUBLIC_BASE_URL: "http://localhost:0",
    LLM_PROVIDER: "mock",
    VALIDATE_TWILIO_SIGNATURE: "false",
    ALLOW_LOCAL_SIMULATOR: "true",
    TWILIO_ACCOUNT_SID: "AC00000000000000000000000000000000",
    TWILIO_API_KEY_SID: "SK00000000000000000000000000000000",
    TWILIO_API_KEY_SECRET: "test_secret_123456",
    TWILIO_TWIML_APP_SID: "AP00000000000000000000000000000000",
    MAX_VOICE_TOKENS_PER_IP_PER_HOUR: "2",
  });
  const server = createStayRescueServer({
    config,
    store,
    llm: new MockLlmAdapter(),
    silenceTimeoutMs: 60_000,
  });

  await new Promise<void>((r) => server.httpServer.listen(0, r));
  const port = (server.httpServer.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;
  const wsUrl = `ws://127.0.0.1:${port}/ws/simulator`;

  try {
    // 1. /api/events without callerKey must reject with 400 (no cross-caller leakage!)
    const sseNoKey = await fetch(`${baseUrl}/api/events`);
    assert.equal(sseNoKey.status, 400);

    // 2. /api/voice-token rate limit (cap = 2 per IP per hour)
    const tok1 = await fetch(`${baseUrl}/api/voice-token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ identity: "judge_a" }),
    });
    const tok2 = await fetch(`${baseUrl}/api/voice-token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ identity: "judge_a" }),
    });
    const tok3 = await fetch(`${baseUrl}/api/voice-token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ identity: "judge_a" }),
    });
    assert.equal(tok1.status, 200);
    assert.equal(tok2.status, 200);
    assert.equal(tok3.status, 429);

    // 3. Global 24h outbound rate limit cap
    assert.equal(store.checkAndRecordOutboundRateLimit("+14155550101", 3, 2).allowed, true);
    assert.equal(store.checkAndRecordOutboundRateLimit("+14155550102", 3, 2).allowed, true);
    const blockedGlobal = store.checkAndRecordOutboundRateLimit("+14155550103", 3, 2);
    assert.equal(blockedGlobal.allowed, false);
    assert.equal(blockedGlobal.reason, "global");

    // 4. Scenario-aware warm transfers & out-of-range stay selection guard
    const { ws, received } = await openWs(wsUrl);
    ws.send(
      JSON.stringify({
        type: "setup",
        sessionId: "SR_HARDEN_1",
        callSid: "CA_H1",
        from: "guest_harden",
        to: "+10000000000",
        customParameters: {
          callerKey: "guest_harden",
          entryMode: "simulator",
          scenarioId: "cancelled",
        },
      }),
    );
    await waitFor(() => received.some((m) => m.type === "text" && m.last === true));

    // Verify PIN, then filter down to 1 stay
    for (const d of "4821#") ws.send(JSON.stringify({ type: "dtmf", digit: d }));
    await waitFor(() => store.getGuest("guest_harden")?.activeIncident.pinVerified === true);

    ws.send(
      JSON.stringify({
        type: "prompt",
        voicePrompt: "Skip Mission, I need 2 beds with free parking under $240!",
        last: true,
      }),
    );
    await waitFor(() => store.getGuest("guest_harden")?.activeIncident.matchedStays.length === 1);

    // Punching out-of-range "4#" when only 1 stay matches MUST NOT silently book Option 1!
    ws.send(JSON.stringify({ type: "dtmf", digit: "4" }));
    ws.send(JSON.stringify({ type: "dtmf", digit: "#" }));
    await waitFor(() =>
      received.some(
        (m) => m.type === "play" && String(m.source).endsWith("/audio/pin-error.wav"),
      ),
    );
    assert.equal(store.getGuest("guest_harden")!.activeIncident.confirmedReplacement, null);
    assert.notEqual(store.getGuest("guest_harden")!.activeIncident.status, "resolved");

    // Transfer to Marcus on `cancelled` scenario (no smart lock!) -> must NOT mention porch planter!
    for (const d of "*1#") ws.send(JSON.stringify({ type: "dtmf", digit: d }));
    await waitFor(() => store.getGuest("guest_harden")?.activeIncident.activeSpecialist === "marcus");
    const marcusTurn = [...store.getGuest("guest_harden")!.transcript]
      .reverse()
      .find((t) => t.specialistId === "marcus" && t.role === "assistant");
    assert.ok(marcusTurn);
    assert.equal(/porch planter|lockbox/i.test(marcusTurn.content), false);

    // Transfer from Marcus -> Elena must attribute handoff to Marcus, not Chloe!
    for (const d of "*2#") ws.send(JSON.stringify({ type: "dtmf", digit: d }));
    await waitFor(() => store.getGuest("guest_harden")?.activeIncident.activeSpecialist === "elena");
    const elenaTurn = [...store.getGuest("guest_harden")!.transcript]
      .reverse()
      .find((t) => t.specialistId === "elena" && t.role === "assistant");
    assert.ok(elenaTurn);
    assert.match(elenaTurn.content, /Marcus shared everything/i);

    // Graceful end_call deletes reconnect snapshot
    ws.send(JSON.stringify({ type: "prompt", voicePrompt: "Thanks, goodbye!", last: true }));
    await waitFor(() => received.some((m) => m.type === "end"));
    assert.equal(store.getSessionSnapshot("SR_HARDEN_1"), null);

    ws.close();
  } finally {
    await server.close();
    store.close();
  }
});
