import crypto from "node:crypto";
import type { WebSocket } from "ws";
import type { SfxName } from "../audio/synthWav.js";
import type { AppConfig } from "../config.js";
import {
  filterStaysForCity,
  isValidScenario,
  SCENARIOS,
  SPECIALISTS,
} from "../domain/catalog.js";
import {
  buildOpeningGreeting,
  buildSpecialistSystemPrompt,
  getDeliveryTagForSpecialist,
} from "../domain/prompts.js";
import type { StayRescueEventBus } from "../events/eventBus.js";
import {
  formatTextForTranscript,
  sanitizeSpokenText,
  StreamingTokenSanitizer,
} from "../llm/tokenSanitizer.js";
import { getToolsForIncident } from "../llm/tools.js";
import type { LlmAdapter, LlmMessage, ToolExecutionResult } from "../llm/types.js";
import type { StayRescueStore } from "../storage/store.js";
import type {
  ActiveIncident,
  ConfirmedReplacement,
  EntryMode,
  GuestAccountState,
  ScenarioId,
  SpecialistId,
  SupportedLanguageCode,
} from "../types/concierge.js";
import type {
  ConfigMessage,
  DtmfMessage,
  InboundRelayMessage,
  InfoMessage,
  InterruptMessage,
  OutboundRelayMessage,
  PromptMessage,
  SetupMessage,
} from "../types/twilio.js";
import { sendResolutionSms } from "./client.js";

export interface RelaySessionDeps {
  ws: WebSocket;
  config: AppConfig;
  store: StayRescueStore;
  llm: LlmAdapter;
  eventBus: StayRescueEventBus;
  isSimulator: boolean;
  silenceTimeoutMs?: number;
}

const DTMF_FLUSH_MS = 1800;
const DEFAULT_SILENCE_TIMEOUT_MS = 28_000;

export class StayRescueRelaySession {
  private readonly ws: WebSocket;
  private readonly config: AppConfig;
  private readonly store: StayRescueStore;
  private readonly llm: LlmAdapter;
  private readonly eventBus: StayRescueEventBus;
  private readonly isSimulator: boolean;
  private readonly silenceTimeoutMs: number;

  private sessionId = "";
  private callSid = "";
  private callerKey = "";
  private callerPhoneE164: string | null = null;
  private entryMode: EntryMode = "inbound";
  private scenarioId: ScenarioId = "lockout";

  private activeAbortController: AbortController | null = null;
  private activeTurnSeq = 0;
  private inFlightAssistantText = "";
  private inFlightCommitted = false;

  private pendingInterruptContext: { utteranceUntilInterrupt: string } | null = null;
  private lastPromptText = "";
  private lastPromptAt = 0;

  private dtmfBuffer = "";
  private dtmfTimer: NodeJS.Timeout | null = null;

  private silenceTimer: NodeJS.Timeout | null = null;
  private silenceNudgedThisTurn = false;
  private agentSpeaking = false;
  private clientSpeaking = false;
  private mediaPlaying = false;
  private maxDurationTimer: NodeJS.Timeout | null = null;
  private closed = false;
  // Serializes state-mutating async handlers (setup, prompt, dtmf) so concurrent
  // frames never read stale SQLite state_json, while interrupt/info stay immediate.
  private messageQueue: Promise<void> = Promise.resolve();

  constructor(deps: RelaySessionDeps) {
    this.ws = deps.ws;
    this.config = deps.config;
    this.store = deps.store;
    this.llm = deps.llm;
    this.eventBus = deps.eventBus;
    this.isSimulator = deps.isSimulator;
    this.silenceTimeoutMs = deps.silenceTimeoutMs ?? DEFAULT_SILENCE_TIMEOUT_MS;

    this.ws.on("message", (raw) => {
      this.onRawMessage(raw.toString());
    });
    this.ws.on("close", () => this.cleanup());
    this.ws.on("error", (err) => {
      this.eventBus.emitTelemetry({
        callerKey: this.callerKey || "unknown",
        sessionId: this.sessionId || undefined,
        kind: "error",
        summary: `WebSocket transport error: ${err.message}`,
      });
    });
  }

  private enqueue(task: () => Promise<void> | void): void {
    this.messageQueue = this.messageQueue
      .then(async () => {
        if (this.closed) return;
        await task();
      })
      .catch((err) => {
        const msg = err instanceof Error ? err.message : String(err);
        this.eventBus.emitTelemetry({
          callerKey: this.callerKey || "unknown",
          sessionId: this.sessionId || undefined,
          kind: "error",
          summary: `Session handler error: ${msg}`,
        });
      });
  }

  private send(message: OutboundRelayMessage): void {
    if (this.closed || this.ws.readyState !== this.ws.OPEN) return;
    this.ws.send(JSON.stringify(message));
  }

  private getState(): GuestAccountState {
    return this.store.getOrCreateGuest(this.callerKey, { scenarioId: this.scenarioId });
  }

  private onRawMessage(raw: string): void {
    let msg: InboundRelayMessage;
    try {
      msg = JSON.parse(raw) as InboundRelayMessage;
    } catch {
      this.eventBus.emitTelemetry({
        callerKey: this.callerKey || "unknown",
        sessionId: this.sessionId || undefined,
        kind: "error",
        summary: "Malformed JSON over Conversation Relay WebSocket.",
      });
      return;
    }

    switch (msg.type) {
      case "setup":
        this.enqueue(() => this.handleSetup(msg));
        break;
      case "prompt":
        if (msg.last !== false && (msg.voicePrompt ?? "").trim()) {
          // Abort any in-flight LLM stream immediately so the queued turn runs without waiting.
          this.cancelInFlightGeneration();
        }
        this.enqueue(() => this.handlePrompt(msg));
        break;
      case "interrupt":
        this.handleInterrupt(msg);
        break;
      case "dtmf":
        this.enqueue(() => this.handleDtmf(msg));
        break;
      case "info":
        this.handleInfo(msg);
        break;
      case "error":
        this.eventBus.emitTelemetry({
          callerKey: this.callerKey || "unknown",
          sessionId: this.sessionId || undefined,
          kind: "error",
          summary: `Twilio Conversation Relay error: ${msg.description}`,
        });
        break;
      default:
        break;
    }
  }

  private handleSetup(msg: SetupMessage): void {
    this.sessionId = msg.sessionId || `sim_${Date.now()}`;
    this.callSid = msg.callSid || `CA_SIM_${Date.now()}`;
    const custom = msg.customParameters ?? {};

    if (msg.connectionType === "reconnect") {
      const snap = this.store.getSessionSnapshot(this.sessionId);
      if (snap) {
        this.callerKey = snap.callerKey;
        this.scenarioId = snap.scenarioId;
        const state = this.getState();
        this.sendVoiceConfig(snap.activeSpecialist, snap.activeLanguage);
        this.eventBus.emitGuestState(state);
        this.eventBus.emitTelemetry({
          callerKey: this.callerKey,
          sessionId: this.sessionId,
          kind: "call_reconnect",
          specialistId: snap.activeSpecialist,
          specialistName: SPECIALISTS[snap.activeSpecialist].name,
          summary: `Reconnected WebSocket (attempt #${msg.reconnectAttempt ?? 1}) and restored ${SPECIALISTS[snap.activeSpecialist].name}.`,
        });
        this.armMaxDurationGuard();
        return;
      }
    }

    this.callerKey =
      custom.callerKey?.trim() ||
      (msg.from && msg.from.trim()) ||
      `guest_${this.sessionId.slice(-8)}`;
    this.callerPhoneE164 = /^\+\d{10,15}$/.test(msg.from || "")
      ? msg.from
      : /^\+\d{10,15}$/.test(this.callerKey)
        ? this.callerKey
        : null;

    const rawMode = custom.entryMode;
    this.entryMode =
      rawMode === "webrtc" || rawMode === "outbound-rescue" || rawMode === "simulator"
        ? rawMode
        : this.isSimulator
          ? "simulator"
          : "inbound";

    const reqScenario = custom.scenarioId?.trim().toLowerCase() ?? "";
    this.scenarioId = isValidScenario(reqScenario) ? reqScenario : "lockout";

    let state = this.store.getGuest(this.callerKey);
    const reqIncidentId = custom.incidentId?.trim();
    if (state && reqIncidentId && state.activeIncident.incidentId === reqIncidentId) {
      state.callCount += 1;
      state.activeIncident.startedAtMs = Date.now();
      this.store.saveGuest(state);
    } else if (
      this.isSimulator &&
      state &&
      state.activeIncident.scenarioId === this.scenarioId &&
      state.transcript.length === 0
    ) {
      state.callCount += 1;
      state.activeIncident.startedAtMs = Date.now();
      this.store.saveGuest(state);
    } else {
      state = this.store.startFreshIncident(this.callerKey, this.scenarioId, {
        incrementCallCount: true,
      });
    }

    const inc = state.activeIncident;
    const greeting = buildOpeningGreeting(
      state,
      inc,
      this.entryMode === "outbound-rescue",
    );

    if (state.transcript.length === 0) {
      state = this.store.appendTurn(this.callerKey, {
        role: "assistant",
        content: formatTextForTranscript(greeting),
        specialistId: inc.activeSpecialist,
        specialistName: SPECIALISTS[inc.activeSpecialist].name,
        timestamp: new Date().toISOString(),
        language: inc.activeLanguage,
      });
    }

    this.persistSessionSnapshot(inc);
    this.eventBus.emitGuestState(state);
    this.eventBus.emitTelemetry({
      callerKey: this.callerKey,
      sessionId: this.sessionId,
      kind: "call_start",
      specialistId: inc.activeSpecialist,
      specialistName: SPECIALISTS[inc.activeSpecialist].name,
      summary: `StayRescue call connected (${this.entryMode}) — ${SCENARIOS[inc.scenarioId].title} [${inc.caseNumber}]`,
      meta: {
        entryMode: this.entryMode,
        scenarioId: inc.scenarioId,
        caseNumber: inc.caseNumber,
      },
    });

    if (this.isSimulator) {
      this.send({ type: "text", token: greeting, last: true });
    }

    this.armMaxDurationGuard();
    this.resetSilenceTimer();
  }

  private async handlePrompt(msg: PromptMessage): Promise<void> {
    if (msg.last === false) return;
    const spoken = (msg.voicePrompt ?? "").trim();
    if (!spoken) return;

    const now = Date.now();
    if (
      now - this.lastPromptAt < 1100 &&
      spoken.split(/\s+/).length <= 2 &&
      this.lastPromptText.toLowerCase().includes(spoken.toLowerCase())
    ) {
      return;
    }
    this.lastPromptText = spoken;
    this.lastPromptAt = now;

    this.clearSilenceTimer();
    this.silenceNudgedThisTurn = false;
    this.cancelInFlightGeneration();

    let state = this.getState();
    const inc = state.activeIncident;
    const activeSpec = inc.activeSpecialist;

    this.eventBus.emitTelemetry({
      callerKey: this.callerKey,
      sessionId: this.sessionId,
      kind: "prompt",
      specialistId: activeSpec,
      specialistName: SPECIALISTS[activeSpec].name,
      summary: `Guest: "${spoken}"`,
    });

    state = this.store.appendTurn(this.callerKey, {
      role: "user",
      content: spoken,
      specialistId: activeSpec,
      specialistName: SPECIALISTS[activeSpec].name,
      timestamp: new Date().toISOString(),
      language: inc.activeLanguage,
    });
    this.eventBus.emitGuestState(state);

    // Fast spoken PIN check if guest reads 4821 aloud while unverified
    if (!inc.pinVerified) {
      const spokenPin = this.extractFourDigitPin(spoken);
      if (spokenPin === inc.expectedPin) {
        this.verifyPinInternal(spokenPin, "voice");
        // Continue so the LLM can also fulfill anything else they said in the same sentence!
      }
    }

    state = this.getState();
    await this.streamLlmReply(state, state.activeIncident, spoken);
  }

  private extractFourDigitPin(text: string): string | null {
    const direct = text.replace(/[\s-]+/g, "").match(/\b(\d{4})\b/);
    if (direct) return direct[1];
    const wordMap: Record<string, string> = {
      zero: "0",
      oh: "0",
      one: "1",
      two: "2",
      three: "3",
      four: "4",
      five: "5",
      six: "6",
      seven: "7",
      eight: "8",
      nine: "9",
    };
    const tokens = text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter(Boolean);
    const digits: string[] = [];
    for (const tok of tokens) {
      if (/^\d$/.test(tok)) digits.push(tok);
      else if (wordMap[tok]) digits.push(wordMap[tok]);
      else if (digits.length > 0 && digits.length < 4) digits.length = 0;
      if (digits.length === 4) return digits.join("");
    }
    return null;
  }

  private async streamLlmReply(
    state: GuestAccountState,
    incident: ActiveIncident,
    lastSpoken: string,
  ): Promise<void> {
    const turnSeq = ++this.activeTurnSeq;
    const abortController = new AbortController();
    this.activeAbortController = abortController;
    this.inFlightAssistantText = "";
    this.inFlightCommitted = false;

    const interruptCtx = this.pendingInterruptContext;
    this.pendingInterruptContext = null;

    const systemPrompt = buildSpecialistSystemPrompt(state, incident, {
      wasJustInterrupted: Boolean(interruptCtx),
      interruptedUtterance: interruptCtx?.utteranceUntilInterrupt,
    });

    const historyMessages: LlmMessage[] = state.transcript.slice(-14).map((t) => ({
      role: t.role,
      content:
        t.role === "assistant" && t.specialistId !== incident.activeSpecialist
          ? `[Earlier — ${t.specialistName}]: ${t.content}`
          : t.content,
    }));

    const tools = getToolsForIncident(incident, lastSpoken);
    const specialistId = incident.activeSpecialist;
    const specialistName = SPECIALISTS[specialistId].name;
    const deliveryTag = getDeliveryTagForSpecialist(specialistId, incident);
    const sanitizer = new StreamingTokenSanitizer({ defaultDeliveryTag: deliveryTag });

    try {
      const result = await this.llm.streamReply({
        systemPrompt,
        messages: historyMessages,
        tools,
        specialistId,
        activeLanguage: incident.activeLanguage,
        wasJustInterrupted: Boolean(interruptCtx),
        interruptedUtterance: interruptCtx?.utteranceUntilInterrupt,
        signal: abortController.signal,
        onToken: (rawToken) => {
          if (abortController.signal.aborted || turnSeq !== this.activeTurnSeq) return;
          const clean = sanitizer.push(rawToken);
          if (!clean) return;
          this.inFlightAssistantText += clean;
          this.send({ type: "text", token: clean, last: false });
        },
        executeTool: (name, args) => this.executeTool(name, args),
      });

      if (turnSeq !== this.activeTurnSeq) return;

      const tail = sanitizer.flush();
      if (tail && !result.aborted && !result.stoppedByTool) {
        this.inFlightAssistantText += tail;
        this.send({ type: "text", token: tail, last: false });
      }

      if (result.aborted) return;

      let spokenText = this.inFlightAssistantText.trim();
      if (!result.stoppedByTool && !spokenText) {
        spokenText = sanitizeSpokenText(
          "Got it—I'm updating your live trip console right now. Let me know which option works best for you!",
          deliveryTag,
        );
        this.inFlightAssistantText = spokenText;
        this.send({ type: "text", token: spokenText, last: true });
      } else if (!result.stoppedByTool) {
        this.send({ type: "text", token: "", last: true });
      }

      const displayText = formatTextForTranscript(spokenText);
      if (displayText && !this.inFlightCommitted) {
        this.inFlightCommitted = true;
        const latest = this.store.appendTurn(this.callerKey, {
          role: "assistant",
          content: displayText,
          specialistId,
          specialistName,
          timestamp: new Date().toISOString(),
          language: this.getState().activeIncident.activeLanguage,
        });
        this.eventBus.emitGuestState(latest);
        this.eventBus.emitTelemetry({
          callerKey: this.callerKey,
          sessionId: this.sessionId,
          kind: "assistant_turn",
          specialistId,
          specialistName,
          summary: `${specialistName}: "${displayText.slice(0, 120)}${displayText.length > 120 ? "…" : ""}"`,
          latencyMs: result.firstTokenLatencyMs ?? undefined,
          meta: { tools: result.toolCallsExecuted },
        });
      }

      if (!this.closed) this.resetSilenceTimer();
    } catch (err) {
      if (abortController.signal.aborted) return;
      const errMsg = err instanceof Error ? err.message : String(err);
      this.eventBus.emitTelemetry({
        callerKey: this.callerKey,
        sessionId: this.sessionId,
        kind: "error",
        specialistId,
        specialistName,
        summary: `LLM error (${this.llm.providerName}): ${errMsg}`,
      });
      const fallback = sanitizeSpokenText(
        "Sorry, I caught a brief line crackle—could you say that one more time?",
        deliveryTag,
      );
      this.send({ type: "text", token: fallback, last: true });
      this.resetSilenceTimer();
    }
  }

  private handleInterrupt(msg: InterruptMessage): void {
    const partial = (msg.utteranceUntilInterrupt ?? "").trim();
    const durationMs = Number(msg.durationUntilInterruptMs ?? 0);
    if (durationMs > 0 && durationMs < 250 && partial.length === 0) return;

    this.cancelInFlightGeneration();
    const state = this.getState();
    const specId = state.activeIncident.activeSpecialist;

    if (partial) {
      this.store.replaceLastAssistantTurnOnInterrupt(this.callerKey, specId, partial);
    }

    this.pendingInterruptContext = { utteranceUntilInterrupt: partial };
    this.eventBus.emitGuestState(this.getState());
    this.eventBus.emitTelemetry({
      callerKey: this.callerKey,
      sessionId: this.sessionId,
      kind: "interrupt",
      specialistId: specId,
      specialistName: SPECIALISTS[specId].name,
      summary: `Guest interrupted ${SPECIALISTS[specId].name} after ${durationMs}ms (live barge-in pivot)`,
      meta: { durationMs, partial },
    });
  }

  private async handleDtmf(msg: DtmfMessage): Promise<void> {
    const digit = (msg.digit ?? "").trim();
    if (!digit) return;

    this.clearSilenceTimer();
    const state = this.getState();
    const specId = state.activeIncident.activeSpecialist;

    this.eventBus.emitTelemetry({
      callerKey: this.callerKey,
      sessionId: this.sessionId,
      kind: "dtmf",
      specialistId: specId,
      specialistName: SPECIALISTS[specId].name,
      summary: `Keypad DTMF tone: ${digit}`,
      meta: { digit },
    });

    if (digit === "#") {
      if (this.dtmfTimer) clearTimeout(this.dtmfTimer);
      const code = this.dtmfBuffer;
      this.dtmfBuffer = "";
      await this.processDtmfCode(code);
      return;
    }

    this.dtmfBuffer += digit;
    if (this.dtmfTimer) clearTimeout(this.dtmfTimer);

    // Flush immediately once a 4-digit PIN is entered without waiting for timeout
    if (!state.activeIncident.pinVerified && /^\d{4}$/.test(this.dtmfBuffer)) {
      const code = this.dtmfBuffer;
      this.dtmfBuffer = "";
      await this.processDtmfCode(code);
      return;
    }

    this.dtmfTimer = setTimeout(() => {
      const code = this.dtmfBuffer;
      this.dtmfBuffer = "";
      this.enqueue(() => this.processDtmfCode(code));
    }, DTMF_FLUSH_MS);
  }

  private async processDtmfCode(rawCode: string): Promise<void> {
    const cleaned = rawCode.trim();
    if (!cleaned) return;

    const state = this.getState();
    const inc = state.activeIncident;

    // Warm-transfer shortcuts: *0 = Chloe, *1 = Marcus Dispatch, *2 = Elena Trust & Safety
    if (cleaned === "*0") {
      await this.executeWarmTransfer("chloe", "Guest switched back to Priority Concierge via keypad.");
      return;
    }
    if (cleaned === "*1") {
      await this.executeWarmTransfer("marcus", "Guest requested Property & Locksmith Dispatch via keypad.");
      return;
    }
    if (cleaned === "*2") {
      await this.executeWarmTransfer("elena", "Guest requested Trust & Safety Senior Lead via keypad.");
      return;
    }

    // 4-digit Guest PIN entry!
    const digitsOnly = cleaned.replace(/\D/g, "");
    if (!inc.pinVerified && digitsOnly.length === 4) {
      if (digitsOnly === inc.expectedPin) {
        this.verifyPinInternal(digitsOnly, "dtmf");
        this.playSfx("lock-open");
        const nextHint =
          inc.scenarioId === "lockout"
            ? "PIN verified privately! Want me to run a live smart-lock diagnostic, patch in Marcus in Dispatch for the backup lockbox, or rebook you somewhere warm nearby?"
            : inc.scenarioId === "safety"
              ? "PIN verified! I can connect you right now to Elena in Trust and Safety with zero hold to flag this listing and unlock a $150 emergency upgrade—ready?"
              : "PIN verified! Tell me what you want in your replacement stay—like price cap, beds, or parking—or press 1 pound to lock in our top nearby Superhost pick right now.";
        this.speakDirect(inc.activeSpecialist, nextHint);
      } else {
        inc.pinAttempts += 1;
        this.store.saveGuest(state);
        this.playSfx("pin-error");
        this.speakDirect(
          inc.activeSpecialist,
          "That PIN didn't match—try your four-digit Guest PIN shown on your Trip Console plus pound.",
        );
      }
      return;
    }

    // 1-digit instant stay booking shortcut (e.g. "1#", "2#", "3#") once PIN is verified!
    if (/^[1-4]$/.test(digitsOnly)) {
      const optNum = Number(digitsOnly);
      if (!inc.pinVerified) {
        this.playSfx("pin-error");
        this.speakDirect(
          inc.activeSpecialist,
          `I see you picked option ${optNum}—punch your four-digit Guest PIN plus pound first so I can lock that reservation in!`,
        );
        return;
      }
      const bookRes = await this.executeBookStay(optNum, undefined);
      if (!bookRes.ok) {
        this.playSfx("pin-error");
        const maxOpt = inc.matchedStays.length;
        this.speakDirect(
          inc.activeSpecialist,
          maxOpt > 0
            ? `Option ${optNum} isn't on your current list—there ${maxOpt === 1 ? "is 1 match" : `are ${maxOpt} matches`} on screen right now. Press ${maxOpt === 1 ? "1" : `1 through ${maxOpt}`} pound to confirm.`
            : "There are no stays matching your current filters—tell me which filter to relax and I'll refresh your list.",
        );
      }
      return;
    }

    this.speakDirect(
      inc.activeSpecialist,
      "I caught those keypad tones—punch your four-digit PIN plus pound, or press 1, 2, or 3 pound to book a stay on your screen.",
    );
  }

  private verifyPinInternal(pin: string, via: "dtmf" | "voice"): void {
    const state = this.getState();
    const inc = state.activeIncident;
    inc.pinVerified = true;
    if (inc.status === "needs_pin") {
      inc.status = inc.scenarioId === "cancelled" ? "searching" : "triaging";
    }
    this.store.saveGuest(state);
    this.eventBus.emitGuestState(state);
    this.eventBus.emitTelemetry({
      callerKey: this.callerKey,
      sessionId: this.sessionId,
      kind: "pin_verified",
      specialistId: inc.activeSpecialist,
      specialistName: SPECIALISTS[inc.activeSpecialist].name,
      summary: `Guest PIN verified securely via ${via.toUpperCase()} (••••${pin.slice(-2)}). Account actions unlocked.`,
      meta: { via },
    });
  }

  private async executeTool(
    toolName: string,
    args: Record<string, unknown>,
  ): Promise<ToolExecutionResult> {
    const state = this.getState();
    const inc = state.activeIncident;

    this.eventBus.emitTelemetry({
      callerKey: this.callerKey,
      sessionId: this.sessionId,
      kind: "tool_call",
      specialistId: inc.activeSpecialist,
      specialistName: SPECIALISTS[inc.activeSpecialist].name,
      summary: `Tool call: ${toolName}(${JSON.stringify(args)})`,
      meta: { toolName, args },
    });

    switch (toolName) {
      case "verify_guest_pin": {
        const digits = String(args.pin ?? "").replace(/\D/g, "");
        if (digits === inc.expectedPin) {
          this.verifyPinInternal(digits, "voice");
          this.playSfx("lock-open");
          return { ok: true, data: { verified: true } };
        }
        inc.pinAttempts += 1;
        this.store.saveGuest(state);
        this.playSfx("pin-error");
        return { ok: false, data: { verified: false, error: "PIN did not match." } };
      }

      case "diagnose_smart_lock": {
        if (!inc.smartLock) {
          return { ok: false, data: { error: "No smart lock on this booking." } };
        }
        inc.smartLock.status = "diagnosing";
        inc.smartLock.lastDiagnosticNote =
          "Live ping complete: Wi-Fi bridge ONLINE, deadbolt motor jammed at 14% battery (ERR-402). Host backup lockbox verified on file.";
        inc.status = "triaging";
        this.store.saveGuest(state);
        this.playSfx("lock-ping");
        this.eventBus.emitGuestState(state);
        this.eventBus.emitTelemetry({
          callerKey: this.callerKey,
          sessionId: this.sessionId,
          kind: "lock_diagnostic",
          specialistId: inc.activeSpecialist,
          specialistName: SPECIALISTS[inc.activeSpecialist].name,
          summary: `Smart-lock diagnostic: ${inc.smartLock.deviceModel} · Battery 14% · Bridge ONLINE · Motor jam ERR-402.`,
        });
        return {
          ok: true,
          data: {
            deviceModel: inc.smartLock.deviceModel,
            batteryPct: inc.smartLock.batteryPct,
            bridgeOnline: inc.smartLock.bridgeOnline,
            errorCode: inc.smartLock.errorCode,
            backupLockboxAvailable: true,
          },
        };
      }

      case "reset_smart_lock": {
        if (!inc.smartLock) {
          return { ok: false, data: { error: "No smart lock on this booking." } };
        }
        if (!inc.pinVerified) {
          return {
            ok: false,
            data: { error: "Guest PIN must be verified before modifying locks or revealing backup codes." },
          };
        }
        const mode = String(args.mode ?? "reveal_backup_lockbox");
        if (mode === "remote_reboot") {
          inc.smartLock.status = "offline_bridge";
          inc.smartLock.lastDiagnosticNote =
            "Remote motor reset failed due to 14% battery latch jam. Backup mechanical lockbox code ready.";
          this.store.saveGuest(state);
          this.playSfx("lock-ping");
          this.eventBus.emitGuestState(state);
          return {
            ok: true,
            data: {
              rebootSucceeded: false,
              reason: "Motor latch physically jammed at 14% battery.",
              recommendation: "Reveal backup mechanical lockbox code or dispatch 14-min locksmith.",
            },
          };
        }

        // Reveal verified mechanical lockbox code -> instant resolution!
        const lockboxCode = "7391";
        inc.smartLock.status = "unlocked";
        inc.smartLock.errorCode = null;
        inc.smartLock.backupLockboxCode = lockboxCode;
        inc.smartLock.lastDiagnosticNote = `Verified backup lockbox code ${lockboxCode} released to guest (${inc.smartLock.backupLockboxLocation}).`;
        inc.stayCoverCreditUsd = Math.max(inc.stayCoverCreditUsd, 50);
        inc.status = "resolved";
        inc.resolvedAtMs = Date.now();
        inc.resolutionSummary = `Backup mechanical lockbox code ${lockboxCode} unlocked + $50 StayCover courtesy credit applied.`;
        this.store.saveGuest(state);

        const durationSec = Math.max(1, Math.round((inc.resolvedAtMs - inc.startedAtMs) / 1000));
        const updated = this.store.recordResolvedCase(this.callerKey, {
          caseNumber: inc.caseNumber,
          scenarioId: inc.scenarioId,
          city: inc.reservation.city,
          resolutionType: "lockbox_unlocked",
          summary: inc.resolutionSummary,
          durationSec,
          creditIssuedUsd: inc.stayCoverCreditUsd,
          resolvedAt: new Date().toISOString(),
        });

        this.playSfx("lock-open");
        this.eventBus.emitGuestState(updated);
        this.speakDirect(
          inc.activeSpecialist,
          `Sorted! Your backup mechanical lockbox code is seven three nine one—it's clipped behind the cedar planter on the left porch railing. I've also added a fifty dollar StayCover credit for the rain. Go get warm!`,
        );
        return {
          ok: true,
          stopTurnAfterTool: true,
          data: { backupLockboxCode: lockboxCode, location: inc.smartLock.backupLockboxLocation },
        };
      }

      case "search_replacement_stays": {
        const f = inc.filters;
        const addPref = (pref: string) => {
          if (!state.savedPreferences.includes(pref)) {
            state.savedPreferences.unshift(pref);
            if (state.savedPreferences.length > 6) {
              state.savedPreferences = state.savedPreferences.slice(0, 6);
            }
          }
        };
        if (typeof args.maxPriceUsd === "number" && args.maxPriceUsd > 0) {
          f.maxPriceUsd = args.maxPriceUsd;
        }
        if (typeof args.minBeds === "number" && args.minBeds > 0) {
          f.minBeds = args.minBeds;
        }
        if (typeof args.requireParking === "boolean") {
          f.requireParking = args.requireParking;
          if (args.requireParking) addPref("Free parking");
        }
        if (typeof args.requireSelfCheckIn === "boolean") {
          f.requireSelfCheckIn = args.requireSelfCheckIn;
          if (args.requireSelfCheckIn) addPref("24/7 Self check-in");
        }
        if (typeof args.requirePets === "boolean") {
          f.requirePets = args.requirePets;
          if (args.requirePets) addPref("Pet-friendly");
        }
        if (typeof args.excludeNeighborhood === "string" && args.excludeNeighborhood.trim()) {
          f.excludeNeighborhood = args.excludeNeighborhood.trim();
        }
        if (typeof args.preferNeighborhood === "string" && args.preferNeighborhood.trim()) {
          f.preferNeighborhood = args.preferNeighborhood.trim();
        }

        inc.matchedStays = filterStaysForCity(inc.reservation.city, f);
        if (inc.status !== "resolved") {
          inc.status = "searching";
        }
        this.store.saveGuest(state);
        this.eventBus.emitGuestState(state);
        this.eventBus.emitTelemetry({
          callerKey: this.callerKey,
          sessionId: this.sessionId,
          kind: "stays_filtered",
          specialistId: inc.activeSpecialist,
          specialistName: SPECIALISTS[inc.activeSpecialist].name,
          summary: `Live stays updated: ${inc.matchedStays.length} match(es) in ${inc.reservation.city} (${JSON.stringify(args)})`,
          meta: { filters: f, count: inc.matchedStays.length },
        });
        return {
          ok: true,
          data: {
            count: inc.matchedStays.length,
            matchedStays: inc.matchedStays.map((s) => ({
              optionNumber: s.optionNumber,
              name: s.name,
              neighborhood: s.neighborhood,
              nightlyRateUsd: s.nightlyRateUsd,
              beds: s.beds,
              hasParking: s.hasParking,
              distanceMinutes: s.distanceMinutes,
            })),
          },
        };
      }

      case "book_replacement_stay": {
        if (!inc.pinVerified) {
          return {
            ok: false,
            data: {
              error: "Guest PIN must be verified first (ask guest to punch 4-digit PIN + # on keypad).",
            },
          };
        }
        const optNum =
          typeof args.optionNumber === "number" ? args.optionNumber : undefined;
        const propName =
          typeof args.propertyName === "string" ? args.propertyName : undefined;
        return this.executeBookStay(optNum, propName);
      }

      case "issue_staycover_credit": {
        const requested = Number(args.amountUsd ?? 75);
        const capped = Math.min(150, Math.max(50, requested));
        inc.stayCoverCreditUsd = Math.max(inc.stayCoverCreditUsd, capped);
        if (args.flagUnsafeListing) {
          inc.listingFlagged = true;
        }
        this.store.saveGuest(state);
        this.eventBus.emitGuestState(state);
        this.eventBus.emitTelemetry({
          callerKey: this.callerKey,
          sessionId: this.sessionId,
          kind: "staycover_credit",
          specialistId: inc.activeSpecialist,
          specialistName: SPECIALISTS[inc.activeSpecialist].name,
          summary: `Issued $${inc.stayCoverCreditUsd} StayCover credit${inc.listingFlagged ? " + original listing flagged for safety review" : ""}.`,
        });
        return {
          ok: true,
          sideEffectOnly: true,
          data: {
            stayCoverCreditUsd: inc.stayCoverCreditUsd,
            listingFlagged: inc.listingFlagged,
          },
        };
      }

      case "dispatch_locksmith": {
        if (!inc.pinVerified) {
          return {
            ok: false,
            data: { error: "Guest PIN must be verified before dispatching a locksmith." },
          };
        }
        const ticketId = `LKS-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
        inc.locksmithDispatch = {
          ticketId,
          technicianName: "Ray Patel (Mobile Access Pro)",
          etaMinutes: 14,
          costCoveredByHost: true,
          dispatchedAt: new Date().toISOString(),
        };
        inc.stayCoverCreditUsd = Math.max(inc.stayCoverCreditUsd, 75);
        inc.status = "resolved";
        inc.resolvedAtMs = Date.now();
        inc.resolutionSummary = `Mobile locksmith Ray Patel dispatched (ETA 14 min, Ticket ${ticketId}, 100% host-covered) + $75 StayCover credit.`;
        this.store.saveGuest(state);

        const durationSec = Math.max(1, Math.round((inc.resolvedAtMs - inc.startedAtMs) / 1000));
        const updated = this.store.recordResolvedCase(this.callerKey, {
          caseNumber: inc.caseNumber,
          scenarioId: inc.scenarioId,
          city: inc.reservation.city,
          resolutionType: "locksmith_dispatched",
          summary: inc.resolutionSummary,
          durationSec,
          creditIssuedUsd: inc.stayCoverCreditUsd,
          resolvedAt: new Date().toISOString(),
        });

        this.playSfx("booking-confirmed");
        this.eventBus.emitGuestState(updated);
        this.eventBus.emitTelemetry({
          callerKey: this.callerKey,
          sessionId: this.sessionId,
          kind: "locksmith_dispatched",
          specialistId: inc.activeSpecialist,
          specialistName: SPECIALISTS[inc.activeSpecialist].name,
          summary: `Locksmith dispatched: Ray Patel (ETA 14 min, Ticket ${ticketId}, host-covered).`,
        });
        this.speakDirect(
          inc.activeSpecialist,
          `All set—Ray Patel from Mobile Access is en route to ${inc.reservation.propertyName}, fourteen minutes out, completely covered by the host. I also applied a seventy-five dollar StayCover credit to your account.`,
        );
        return {
          ok: true,
          stopTurnAfterTool: true,
          data: { ticketId, etaMinutes: 14, costCoveredByHost: true },
        };
      }

      case "warm_transfer_specialist": {
        const rawTarget = String(args.targetSpecialist ?? "marcus").toLowerCase();
        const target: SpecialistId =
          rawTarget === "marcus" || rawTarget === "elena" || rawTarget === "chloe"
            ? rawTarget
            : "marcus";
        const summary =
          String(args.handoffSummary ?? "").trim() ||
          `Escalated ${inc.caseNumber} (${inc.reservation.propertyName}) with full guest context.`;
        await this.executeWarmTransfer(target, summary);
        return {
          ok: true,
          stopTurnAfterTool: true,
          data: { transferredTo: target, zeroHold: true },
        };
      }

      case "end_call": {
        const farewell =
          String(args.farewell ?? "").trim() ||
          "Safe travels tonight! StayRescue is always here if you need anything else.";
        if (this.sessionId) {
          this.store.deleteSessionSnapshot(this.sessionId);
        }
        this.send({
          type: "end",
          handoffData: JSON.stringify({ reason: "guest_hangup", farewell }),
        });
        return { ok: true, stopTurnAfterTool: true, data: { status: "ending_call" } };
      }

      default:
        return { ok: false, data: { error: `Unknown tool: ${toolName}` } };
    }
  }

  private async executeBookStay(
    optionNumber: number | undefined,
    propertyName: string | undefined,
  ): Promise<ToolExecutionResult> {
    const state = this.getState();
    const inc = state.activeIncident;

    if (inc.matchedStays.length === 0) {
      return { ok: false, data: { error: "No matching stays available to book." } };
    }

    let stay =
      optionNumber !== undefined
        ? inc.matchedStays.find((s) => s.optionNumber === optionNumber)
        : undefined;
    if (!stay && propertyName) {
      const needle = propertyName.toLowerCase();
      stay = inc.matchedStays.find(
        (s) =>
          s.name.toLowerCase().includes(needle) ||
          s.neighborhood.toLowerCase().includes(needle),
      );
    }

    // Never silently book Option 1 when the guest explicitly asked for an option
    // number or property name that doesn't exist in the current filtered list.
    if (!stay && (optionNumber !== undefined || Boolean(propertyName?.trim()))) {
      return {
        ok: false,
        data: {
          error:
            optionNumber !== undefined
              ? `Option ${optionNumber} is not in the current list (${inc.matchedStays.length} option${inc.matchedStays.length === 1 ? "" : "s"} available: 1..${inc.matchedStays.length}). Ask the guest which available option they want.`
              : `No matched stay named "${propertyName}" is in the current list. Ask the guest to pick from the available options.`,
          availableOptions: inc.matchedStays.map((s) => ({
            optionNumber: s.optionNumber,
            name: s.name,
            neighborhood: s.neighborhood,
          })),
        },
      };
    }

    if (!stay) {
      stay = inc.matchedStays[0];
    }

    // Automatically guarantee at least $75 StayCover rebooking protection!
    inc.stayCoverCreditUsd = Math.max(inc.stayCoverCreditUsd, 75);
    const nights = inc.reservation.nights;
    const newTotalUsd = stay.nightlyRateUsd * nights;
    const originalRefundUsd = inc.reservation.totalPaidUsd;
    const guestNetDueUsd = Math.max(
      0,
      newTotalUsd - originalRefundUsd - inc.stayCoverCreditUsd,
    );
    const confirmationCode = `SR-${crypto.randomBytes(2).toString("hex").toUpperCase()}-OK`;

    const confirmed: ConfirmedReplacement = {
      stayId: stay.id,
      propertyName: stay.name,
      neighborhood: stay.neighborhood,
      confirmationCode,
      instantDoorCode: stay.instantDoorCode,
      addressHint: stay.addressHint,
      nights,
      newTotalUsd,
      originalRefundUsd,
      stayCoverCreditUsd: inc.stayCoverCreditUsd,
      guestNetDueUsd,
      bookedAt: new Date().toISOString(),
    };

    inc.confirmedReplacement = confirmed;
    inc.status = "resolved";
    inc.resolvedAtMs = Date.now();
    inc.resolutionSummary = `Rebooked into ${stay.name} (${confirmationCode}) · Instant door code ${stay.instantDoorCode} · Net out-of-pocket $${guestNetDueUsd}.`;
    this.store.saveGuest(state);

    const durationSec = Math.max(1, Math.round((inc.resolvedAtMs - inc.startedAtMs) / 1000));
    const updated = this.store.recordResolvedCase(this.callerKey, {
      caseNumber: inc.caseNumber,
      scenarioId: inc.scenarioId,
      city: inc.reservation.city,
      resolutionType: "rebooked",
      summary: inc.resolutionSummary,
      durationSec,
      creditIssuedUsd: inc.stayCoverCreditUsd,
      resolvedAt: confirmed.bookedAt,
    });

    this.playSfx("booking-confirmed");
    this.eventBus.emitGuestState(updated);
    this.eventBus.emitTelemetry({
      callerKey: this.callerKey,
      sessionId: this.sessionId,
      kind: "booking_confirmed",
      specialistId: inc.activeSpecialist,
      specialistName: SPECIALISTS[inc.activeSpecialist].name,
      summary: `BOOKED: ${stay.name} (${confirmationCode}) · Door code ${stay.instantDoorCode} · Guest pays $${guestNetDueUsd} net!`,
      meta: { confirmationCode, guestNetDueUsd, stayId: stay.id },
    });

    const netPhrase =
      guestNetDueUsd === 0
        ? "with zero dollars out of pocket after your full refund and StayCover credit"
        : `with just $${guestNetDueUsd} net difference after your refund and $${inc.stayCoverCreditUsd} StayCover credit`;

    this.speakDirect(
      inc.activeSpecialist,
      `You're officially confirmed at ${stay.name} in ${stay.neighborhood}, ${netPhrase}! Your live pass is on screen right now—head to ${stay.addressHint} and punch ${stay.instantDoorCode.replace("#", " pound")} at the front door. Anything else I can help with tonight?`,
    );

    if (this.config.enableSmsSummary && this.callerPhoneE164) {
      void sendResolutionSms(
        this.callerPhoneE164,
        `StayRescue CONFIRMED (${confirmationCode}): ${stay.name}, ${stay.addressHint}. Instant Door Code: ${stay.instantDoorCode}. Net due: $${guestNetDueUsd}.`,
        this.config,
      ).catch((err) => {
        this.eventBus.emitTelemetry({
          callerKey: this.callerKey,
          sessionId: this.sessionId,
          kind: "error",
          summary: `SMS confirmation delivery failed: ${err instanceof Error ? err.message : String(err)}`,
        });
      });
    }

    return {
      ok: true,
      stopTurnAfterTool: true,
      data: { ...confirmed },
    };
  }

  private async executeWarmTransfer(
    target: SpecialistId,
    handoffSummary: string,
  ): Promise<void> {
    const state = this.getState();
    const inc = state.activeIncident;

    this.cancelInFlightGeneration();
    const previousName = SPECIALISTS[inc.activeSpecialist].name;
    const previousFirst = previousName.split(" ")[0];
    const nextSpec = SPECIALISTS[target];

    inc.activeSpecialist = target;
    inc.activeLanguage = nextSpec.ttsLanguage;
    if (inc.status !== "resolved") {
      inc.status = "escalated";
    }
    inc.handoffNotes.push(`[From ${previousName}]: ${handoffSummary}`);
    if (target === "elena") {
      inc.stayCoverCreditUsd = Math.max(inc.stayCoverCreditUsd, 150);
      inc.listingFlagged = true;
    }
    this.store.saveGuest(state);
    this.persistSessionSnapshot(inc);

    // 1. Luxury 0.75s warm-transfer chime (ZERO hold music!)
    this.playSfx("handoff-chime");
    // 2. LIVE MID-CALL TWILIO VOICE SWAP (strict valid config schema — zero Error 64107!)
    this.sendVoiceConfig(target, nextSpec.ttsLanguage);

    let introLine = "";
    if (target === "marcus") {
      if (inc.smartLock) {
        introLine = `Hello ${inc.guestName}, Marcus Sterling here in Property and Locksmith Dispatch—${previousFirst} briefed me completely, so you don't need to repeat a thing. ${inc.pinVerified ? "Your PIN is already cleared—want me to release the hidden backup lockbox code behind the porch planter, or dispatch a locksmith fourteen minutes away?" : "Punch your four-digit PIN plus pound on the keypad and I can release the backup mechanical lockbox code right behind the porch planter immediately."}`;
      } else {
        introLine = `Hello ${inc.guestName}, Marcus Sterling here in Property Access Operations—${previousFirst} passed me all your ${inc.reservation.city} notes, so no need to repeat anything. Since ${inc.reservation.propertyName} doesn't have an active smart lock to override, I can lock in any verified keyless stay on your screen right now—just say which option or press its number plus pound.`;
      }
    } else if (target === "elena") {
      introLine = `Hi ${inc.guestName}, this is Elena Vance, Trust and Safety Lead—${previousFirst} shared everything with me, and your safety comes first. I've already flagged ${inc.reservation.propertyName} and unlocked a one hundred fifty dollar StayCover Emergency Upgrade on your screen. Tell me which verified Superhost property looks best and I'll move you right now.`;
    } else {
      introLine = `Chloe back with you, ${inc.guestName}! ${previousFirst} handed over the full notes—ready to filter or lock in a replacement stay whenever you are.`;
    }

    this.speakDirect(target, introLine);
    this.eventBus.emitGuestState(this.getState());
    this.eventBus.emitTelemetry({
      callerKey: this.callerKey,
      sessionId: this.sessionId,
      kind: "warm_transfer",
      specialistId: target,
      specialistName: nextSpec.name,
      summary: `ZERO-HOLD WARM TRANSFER: ${previousName} → ${nextSpec.name} (${nextSpec.ttsLanguage})`,
      meta: {
        target,
        language: nextSpec.ttsLanguage,
        voice: this.config.voices.bySpecialist[target],
        handoffSummary,
      },
    });
    this.resetSilenceTimer();
  }

  private speakDirect(specialistId: SpecialistId, text: string): void {
    const inc = this.getState().activeIncident;
    const deliveryTag = getDeliveryTagForSpecialist(specialistId, inc);
    const ttsText = sanitizeSpokenText(text, deliveryTag);
    const displayText = formatTextForTranscript(ttsText);
    this.send({ type: "text", token: ttsText, last: true });
    const latest = this.store.appendTurn(this.callerKey, {
      role: "assistant",
      content: displayText,
      specialistId,
      specialistName: SPECIALISTS[specialistId].name,
      timestamp: new Date().toISOString(),
      language: SPECIALISTS[specialistId].ttsLanguage,
    });
    this.eventBus.emitGuestState(latest);
  }

  private playSfx(name: SfxName): void {
    const source = `${this.config.publicBaseUrl}/audio/${name}.wav`;
    this.send({
      type: "play",
      source,
      loop: 1,
      interruptible: false,
      preemptible: false,
    });
    this.eventBus.emitTelemetry({
      callerKey: this.callerKey,
      sessionId: this.sessionId,
      kind: "sfx_play",
      summary: `Concierge audio cue: /audio/${name}.wav`,
      meta: { sfx: name },
    });
  }

  private sendVoiceConfig(
    specialistId: SpecialistId,
    language: SupportedLanguageCode,
  ): void {
    const voice = this.config.voices.bySpecialist[specialistId];
    // Verified Twilio WebSocket config schema (no TwiML-only elevenlabsTextNormalization!).
    const configMsg: ConfigMessage = {
      type: "config",
      language: {
        code: language,
        ttsProvider: this.config.voices.provider,
        voice,
      },
      session: {
        ttsLanguage: language,
        transcriptionLanguage: "en-US",
      },
    };
    this.send(configMsg);

    const hints = SPECIALISTS[specialistId].speechHints.join(",");
    if (hints) {
      this.send({ type: "hints", hints });
    }
  }

  private handleInfo(msg: InfoMessage): void {
    const rawName = (msg.name ?? "").trim();
    const rawValue = typeof msg.value === "string" ? msg.value.trim().toLowerCase() : "";

    if (rawName === "agentSpeaking") {
      this.agentSpeaking = rawValue === "on";
      if (this.agentSpeaking) this.clearSilenceTimer();
      else this.resetSilenceTimer();
    } else if (rawName === "clientSpeaking") {
      this.clientSpeaking = rawValue === "on";
      if (this.clientSpeaking) this.clearSilenceTimer();
      else this.resetSilenceTimer();
    } else if (rawName === "mediaPlaying") {
      this.mediaPlaying = rawValue === "on";
      if (this.mediaPlaying) this.clearSilenceTimer();
      else this.resetSilenceTimer();
    }

    this.eventBus.emitTelemetry({
      callerKey: this.callerKey || "unknown",
      sessionId: this.sessionId || undefined,
      kind: "twilio_info",
      summary: rawName ? `Twilio info: ${rawName}=${rawValue || "ok"}` : "Twilio info",
      meta: { name: rawName, value: rawValue, raw: msg },
    });
  }

  private persistSessionSnapshot(inc: ActiveIncident): void {
    if (!this.sessionId) return;
    this.store.saveSessionSnapshot({
      sessionId: this.sessionId,
      callSid: this.callSid,
      callerKey: this.callerKey,
      activeSpecialist: inc.activeSpecialist,
      activeLanguage: inc.activeLanguage,
      scenarioId: inc.scenarioId,
      updatedAt: new Date().toISOString(),
    });
  }

  private cancelInFlightGeneration(): void {
    if (this.activeAbortController) {
      this.activeAbortController.abort();
      this.activeAbortController = null;
    }
    this.activeTurnSeq += 1;
  }

  private clearSilenceTimer(): void {
    if (this.silenceTimer) {
      clearTimeout(this.silenceTimer);
      this.silenceTimer = null;
    }
  }

  private resetSilenceTimer(): void {
    this.clearSilenceTimer();
    if (
      this.closed ||
      this.silenceNudgedThisTurn ||
      this.agentSpeaking ||
      this.clientSpeaking ||
      this.mediaPlaying
    ) {
      return;
    }
    const inc = this.getState().activeIncident;
    if (inc.status === "resolved") return;

    this.silenceTimer = setTimeout(() => {
      if (this.closed || this.agentSpeaking || this.clientSpeaking || this.mediaPlaying) return;
      const latest = this.getState().activeIncident;
      if (latest.status === "resolved") return;
      this.silenceNudgedThisTurn = true;
      const nudge = !latest.pinVerified
        ? `Still with you, ${latest.guestName}—punch your four-digit PIN plus pound on the keypad whenever you're ready, or just tell me what you'd like to do.`
        : `Take your time—I'm right on the line. Just tell me if you want to filter stays, transfer to Dispatch, or lock in an option.`;
      this.speakDirect(latest.activeSpecialist, nudge);
    }, this.silenceTimeoutMs);
  }

  private armMaxDurationGuard(): void {
    if (this.maxDurationTimer) clearTimeout(this.maxDurationTimer);
    this.maxDurationTimer = setTimeout(() => {
      if (this.closed) return;
      if (this.sessionId) {
        this.store.deleteSessionSnapshot(this.sessionId);
      }
      this.send({
        type: "end",
        handoffData: JSON.stringify({
          reason: "max_duration_reached",
          farewell: "This demo call reached the ten-minute limit. Call StayRescue back anytime.",
        }),
      });
    }, this.config.maxCallDurationSeconds * 1000);
  }

  private cleanup(): void {
    if (this.closed) return;
    this.closed = true;
    this.cancelInFlightGeneration();
    this.clearSilenceTimer();
    if (this.dtmfTimer) clearTimeout(this.dtmfTimer);
    if (this.maxDurationTimer) clearTimeout(this.maxDurationTimer);
    if (this.callerKey) {
      this.eventBus.emitTelemetry({
        callerKey: this.callerKey,
        sessionId: this.sessionId || undefined,
        kind: "call_end",
        summary: "StayRescue Conversation Relay WebSocket closed.",
      });
    }
  }
}
