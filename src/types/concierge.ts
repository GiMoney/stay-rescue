export type ScenarioId = "lockout" | "cancelled" | "safety";

export type SpecialistId = "chloe" | "marcus" | "elena";

export type SupportedLanguageCode = "en-US" | "en-GB";

export type TtsProviderName = "ElevenLabs" | "Google";

export type EntryMode = "inbound" | "webrtc" | "outbound-rescue" | "simulator";

export type IncidentStatus =
  | "needs_pin"
  | "triaging"
  | "searching"
  | "escalated"
  | "resolved";

export interface SpecialistProfile {
  specialistId: SpecialistId;
  name: string;
  role: string;
  department: string;
  actorLabel: string;
  vibe: string;
  ttsLanguage: SupportedLanguageCode;
  deliveryTag: string;
  previewUrl: string;
  speechHints: string[];
}

export interface SmartLockState {
  deviceModel: string;
  status: "error" | "diagnosing" | "resetting" | "unlocked" | "offline_bridge";
  errorCode: string | null;
  batteryPct: number;
  bridgeOnline: boolean;
  lastDiagnosticNote: string;
  backupLockboxCode: string | null;
  backupLockboxLocation: string;
}

export interface OriginalReservation {
  confirmationCode: string;
  propertyName: string;
  neighborhood: string;
  city: string;
  checkInTime: string;
  nights: number;
  nightlyRateUsd: number;
  totalPaidUsd: number;
  hostName: string;
  hostResponsive: boolean;
  issueSummary: string;
}

export interface ReplacementStay {
  id: string;
  city: string;
  optionNumber: number; // 1, 2, 3, 4 for instant DTMF or voice selection
  name: string;
  neighborhood: string;
  distanceMinutes: number;
  nightlyRateUsd: number;
  beds: number;
  rating: number;
  superhost: boolean;
  hasParking: boolean;
  selfCheckIn: boolean;
  petsAllowed: boolean;
  highlights: string;
  instantDoorCode: string;
  addressHint: string;
}

export interface SearchFilters {
  maxPriceUsd: number | null;
  minBeds: number | null;
  requireParking: boolean;
  requireSelfCheckIn: boolean;
  requirePets: boolean;
  excludeNeighborhood: string | null;
  preferNeighborhood: string | null;
}

export interface ConfirmedReplacement {
  stayId: string;
  propertyName: string;
  neighborhood: string;
  confirmationCode: string;
  instantDoorCode: string;
  addressHint: string;
  nights: number;
  newTotalUsd: number;
  originalRefundUsd: number;
  stayCoverCreditUsd: number;
  guestNetDueUsd: number;
  bookedAt: string;
}

export interface LocksmithDispatch {
  ticketId: string;
  technicianName: string;
  etaMinutes: number;
  costCoveredByHost: boolean;
  dispatchedAt: string;
}

export interface ActiveIncident {
  incidentId: string;
  caseNumber: string;
  scenarioId: ScenarioId;
  guestName: string;
  expectedPin: string; // Demo 4-digit PIN (e.g. "4821")
  pinVerified: boolean;
  pinAttempts: number;
  status: IncidentStatus;
  activeSpecialist: SpecialistId;
  activeLanguage: SupportedLanguageCode;
  reservation: OriginalReservation;
  smartLock: SmartLockState | null;
  filters: SearchFilters;
  matchedStays: ReplacementStay[];
  stayCoverCreditUsd: number;
  listingFlagged: boolean;
  confirmedReplacement: ConfirmedReplacement | null;
  locksmithDispatch: LocksmithDispatch | null;
  handoffNotes: string[];
  resolutionSummary: string | null;
  startedAtMs: number;
  resolvedAtMs: number | null;
}

export interface ConversationTurn {
  role: "user" | "assistant";
  content: string;
  specialistId: SpecialistId;
  specialistName: string;
  timestamp: string;
  interrupted?: boolean;
  language?: string;
}

export interface ResolvedCaseRecord {
  caseNumber: string;
  scenarioId: ScenarioId;
  city: string;
  resolutionType: "rebooked" | "lockbox_unlocked" | "locksmith_dispatched";
  summary: string;
  durationSec: number;
  creditIssuedUsd: number;
  resolvedAt: string;
}

export interface GuestAccountState {
  callerKey: string;
  displayLabel: string;
  callCount: number;
  resolvedCount: number;
  savedPreferences: string[];
  activeIncident: ActiveIncident;
  transcript: ConversationTurn[];
  history: ResolvedCaseRecord[];
  createdAt: string;
  updatedAt: string;
}

export interface LiveTelemetryEvent {
  id: string;
  timestamp: string;
  callerKey: string;
  sessionId?: string;
  kind:
    | "call_start"
    | "call_reconnect"
    | "call_end"
    | "prompt"
    | "assistant_turn"
    | "interrupt"
    | "dtmf"
    | "pin_verified"
    | "tool_call"
    | "lock_diagnostic"
    | "stays_filtered"
    | "warm_transfer"
    | "staycover_credit"
    | "booking_confirmed"
    | "locksmith_dispatched"
    | "sfx_play"
    | "outbound_call"
    | "twilio_info"
    | "error";
  specialistId?: SpecialistId;
  specialistName?: string;
  summary: string;
  latencyMs?: number;
  meta?: Record<string, unknown>;
}
