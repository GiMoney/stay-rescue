import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createIncidentForScenario } from "../domain/catalog.js";
import type {
  ConversationTurn,
  GuestAccountState,
  ResolvedCaseRecord,
  ScenarioId,
  SpecialistId,
  SupportedLanguageCode,
} from "../types/concierge.js";

export interface ReconnectSessionSnapshot {
  sessionId: string;
  callSid: string;
  callerKey: string;
  activeSpecialist: SpecialistId;
  activeLanguage: SupportedLanguageCode;
  scenarioId: ScenarioId;
  updatedAt: string;
}

function maskCallerLabel(callerKey: string): string {
  if (/^\+?\d{7,15}$/.test(callerKey)) {
    return `Guest ••••${callerKey.slice(-4)}`;
  }
  return callerKey;
}

export class StayRescueStore {
  private readonly db: DatabaseSync;

  constructor(databasePath: string) {
    if (databasePath !== ":memory:") {
      fs.mkdirSync(path.dirname(databasePath), { recursive: true });
    }
    this.db = new DatabaseSync(databasePath);
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS guest_accounts (
        caller_key TEXT PRIMARY KEY,
        state_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS active_sessions (
        session_id TEXT PRIMARY KEY,
        call_sid TEXT NOT NULL,
        caller_key TEXT NOT NULL,
        active_specialist TEXT NOT NULL,
        active_language TEXT NOT NULL,
        scenario_id TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS outbound_rate_limits (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        destination_e164 TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_outbound_dest_time
        ON outbound_rate_limits (destination_e164, created_at);
    `);
  }

  close(): void {
    this.db.close();
  }

  getGuest(callerKey: string): GuestAccountState | null {
    const row = this.db
      .prepare("SELECT state_json FROM guest_accounts WHERE caller_key = ?")
      .get(callerKey) as { state_json: string } | undefined;
    if (!row) return null;
    return JSON.parse(row.state_json) as GuestAccountState;
  }

  getOrCreateGuest(
    callerKey: string,
    options: { scenarioId?: ScenarioId; incrementCallCount?: boolean } = {},
  ): GuestAccountState {
    const existing = this.getGuest(callerKey);
    const now = new Date().toISOString();
    if (existing) {
      if (options.incrementCallCount) {
        existing.callCount += 1;
        existing.updatedAt = now;
        this.saveGuest(existing);
      }
      return existing;
    }

    const fresh: GuestAccountState = {
      callerKey,
      displayLabel: maskCallerLabel(callerKey),
      callCount: options.incrementCallCount ? 1 : 0,
      resolvedCount: 0,
      savedPreferences: [],
      activeIncident: createIncidentForScenario(options.scenarioId ?? "lockout"),
      transcript: [],
      history: [],
      createdAt: now,
      updatedAt: now,
    };
    this.saveGuest(fresh);
    return fresh;
  }

  startFreshIncident(
    callerKey: string,
    scenarioId: ScenarioId,
    options: { incrementCallCount?: boolean } = {},
  ): GuestAccountState {
    const guest = this.getOrCreateGuest(callerKey, { scenarioId });
    if (options.incrementCallCount) {
      guest.callCount += 1;
    }
    guest.activeIncident = createIncidentForScenario(scenarioId);
    guest.transcript = [];
    this.saveGuest(guest);
    return guest;
  }

  wipeGuest(callerKey: string): GuestAccountState {
    this.db.prepare("DELETE FROM guest_accounts WHERE caller_key = ?").run(callerKey);
    return this.getOrCreateGuest(callerKey);
  }

  saveGuest(state: GuestAccountState): void {
    state.updatedAt = new Date().toISOString();
    if (state.transcript.length > 60) {
      state.transcript = state.transcript.slice(-60);
    }
    if (state.history.length > 20) {
      state.history = state.history.slice(-20);
    }
    this.db
      .prepare(
        `INSERT INTO guest_accounts (caller_key, state_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(caller_key) DO UPDATE SET
           state_json = excluded.state_json,
           updated_at = excluded.updated_at`,
      )
      .run(state.callerKey, JSON.stringify(state), state.updatedAt);
  }

  appendTurn(callerKey: string, turn: ConversationTurn): GuestAccountState {
    const state = this.getOrCreateGuest(callerKey);
    state.transcript.push(turn);
    this.saveGuest(state);
    return state;
  }

  replaceLastAssistantTurnOnInterrupt(
    callerKey: string,
    specialistId: SpecialistId,
    utteranceUntilInterrupt: string,
  ): GuestAccountState {
    const state = this.getOrCreateGuest(callerKey);
    const trimmed = utteranceUntilInterrupt.trim();
    for (let i = state.transcript.length - 1; i >= 0; i -= 1) {
      const turn = state.transcript[i];
      if (turn.role === "assistant" && turn.specialistId === specialistId) {
        if (trimmed) {
          turn.content = `${trimmed} — [interrupted]`;
        }
        turn.interrupted = true;
        break;
      }
    }
    this.saveGuest(state);
    return state;
  }

  rememberPreference(callerKey: string, pref: string): void {
    const state = this.getOrCreateGuest(callerKey);
    const clean = pref.trim();
    if (clean && !state.savedPreferences.includes(clean)) {
      state.savedPreferences.unshift(clean);
      if (state.savedPreferences.length > 6) {
        state.savedPreferences = state.savedPreferences.slice(0, 6);
      }
      this.saveGuest(state);
    }
  }

  recordResolvedCase(
    callerKey: string,
    record: ResolvedCaseRecord,
  ): GuestAccountState {
    const state = this.getOrCreateGuest(callerKey);
    const already = state.history.some((h) => h.caseNumber === record.caseNumber);
    if (!already) {
      state.history.unshift(record);
      state.resolvedCount += 1;
      this.saveGuest(state);
    }
    return state;
  }

  saveSessionSnapshot(snapshot: ReconnectSessionSnapshot): void {
    this.pruneStaleSessionSnapshots();
    this.db
      .prepare(
        `INSERT INTO active_sessions (
           session_id, call_sid, caller_key, active_specialist,
           active_language, scenario_id, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(session_id) DO UPDATE SET
           call_sid = excluded.call_sid,
           caller_key = excluded.caller_key,
           active_specialist = excluded.active_specialist,
           active_language = excluded.active_language,
           scenario_id = excluded.scenario_id,
           updated_at = excluded.updated_at`,
      )
      .run(
        snapshot.sessionId,
        snapshot.callSid,
        snapshot.callerKey,
        snapshot.activeSpecialist,
        snapshot.activeLanguage,
        snapshot.scenarioId,
        snapshot.updatedAt,
      );
  }

  deleteSessionSnapshot(sessionId: string): void {
    this.db.prepare("DELETE FROM active_sessions WHERE session_id = ?").run(sessionId);
  }

  pruneStaleSessionSnapshots(maxAgeMs = 60 * 60 * 1000): number {
    const cutoff = new Date(Date.now() - maxAgeMs).toISOString();
    const res = this.db
      .prepare("DELETE FROM active_sessions WHERE updated_at < ?")
      .run(cutoff);
    return Number(res.changes ?? 0);
  }

  getSessionSnapshot(sessionId: string): ReconnectSessionSnapshot | null {
    const row = this.db
      .prepare(
        `SELECT session_id, call_sid, caller_key, active_specialist,
                active_language, scenario_id, updated_at
         FROM active_sessions WHERE session_id = ?`,
      )
      .get(sessionId) as
      | {
          session_id: string;
          call_sid: string;
          caller_key: string;
          active_specialist: SpecialistId;
          active_language: SupportedLanguageCode;
          scenario_id: ScenarioId;
          updated_at: string;
        }
      | undefined;

    if (!row) return null;
    return {
      sessionId: row.session_id,
      callSid: row.call_sid,
      callerKey: row.caller_key,
      activeSpecialist: row.active_specialist,
      activeLanguage: row.active_language,
      scenarioId: row.scenario_id,
      updatedAt: row.updated_at,
    };
  }

  checkAndRecordOutboundRateLimit(
    destinationE164: string,
    maxPerNumberPerDay: number,
    maxGlobalPerDay = 15,
  ): {
    allowed: boolean;
    usedInLast24h: number;
    globalUsedInLast24h: number;
    reason?: "per_number" | "global";
  } {
    const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const perNumRow = this.db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM outbound_rate_limits
         WHERE destination_e164 = ? AND created_at >= ?`,
      )
      .get(destinationE164, cutoff) as { cnt: number };
    const globalRow = this.db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM outbound_rate_limits
         WHERE created_at >= ?`,
      )
      .get(cutoff) as { cnt: number };

    const used = Number(perNumRow?.cnt ?? 0);
    const globalUsed = Number(globalRow?.cnt ?? 0);
    if (used >= maxPerNumberPerDay) {
      return {
        allowed: false,
        usedInLast24h: used,
        globalUsedInLast24h: globalUsed,
        reason: "per_number",
      };
    }
    if (globalUsed >= maxGlobalPerDay) {
      return {
        allowed: false,
        usedInLast24h: used,
        globalUsedInLast24h: globalUsed,
        reason: "global",
      };
    }
    this.db
      .prepare(
        "INSERT INTO outbound_rate_limits (destination_e164, created_at) VALUES (?, ?)",
      )
      .run(destinationE164, new Date().toISOString());
    return {
      allowed: true,
      usedInLast24h: used + 1,
      globalUsedInLast24h: globalUsed + 1,
    };
  }
}
