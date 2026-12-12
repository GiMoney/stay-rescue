import crypto from "node:crypto";
import type {
  ActiveIncident,
  OriginalReservation,
  ReplacementStay,
  ScenarioId,
  SearchFilters,
  SmartLockState,
  SpecialistId,
  SpecialistProfile,
} from "../types/concierge.js";

export const APP_TITLE = "StayRescue";
export const APP_TAGLINE =
  "Zero-Hold 2 AM Hospitality Check-In Crisis & Instant Rebooking Voice Agent";

export const DEMO_GUEST_PIN = "4821";

/**
 * Curated HQ ElevenLabs v4 specialist cast from Twilio's official Conversation Relay
 * voice library (all `isHighQuality: true`, studio preview MP3s verified HTTP 200).
 */
export const SPECIALISTS: Record<SpecialistId, SpecialistProfile> = {
  chloe: {
    specialistId: "chloe",
    name: "Chloe Rivera",
    role: "24/7 Priority Travel Concierge",
    department: "Frontline StayRescue Desk",
    actorLabel: "Emma · Warm & Grounded (US)",
    vibe: "Calm, genuinely empathetic, quick-thinking travel concierge who solves problems fast",
    ttsLanguage: "en-US",
    deliveryTag: "warmly, briskly",
    previewUrl:
      "https://storage.googleapis.com/eleven-public-prod/database/workspace/f97cd766753c4b298a5d1e90b97f31ce/voices/dmWfLQZJq7wNPv9WmtiM/P7mHhOpkUDHNgzd8RgzE.mp3",
    speechHints: [
      "StayRescue",
      "smart lock",
      "lockbox",
      "locksmith",
      "rebook",
      "parking",
      "beds",
      "self check-in",
      "refund",
      "StayCover",
      "Seattle",
      "San Francisco",
      "Austin",
      "Capitol Hill",
      "Ballard",
      "Belltown",
      "SoMa",
      "Mission",
      "Marina",
      "Nob Hill",
      "South Congress",
      "East Austin",
      "Downtown",
      "transfer",
      "Marcus",
      "Elena",
    ],
  },
  marcus: {
    specialistId: "marcus",
    name: "Marcus Sterling",
    role: "Smart-Lock & Locksmith Operations",
    department: "Property Access Dispatch",
    actorLabel: "Edward · Composed British Ops (UK)",
    vibe: "Deep, reassuring British operations lead who handles smart-lock bridges, backup lockboxes, and 15-min locksmiths",
    ttsLanguage: "en-GB",
    deliveryTag: "calm, warmly",
    previewUrl:
      "https://storage.googleapis.com/eleven-public-prod/database/user/5pJrHdqy3wdQOM1KGVsiuf2OJQ12/voices/goT3UYdM9bhm0n2lmKQx/8e1e53b7-9320-4bab-acf2-86d7e77d1b8b.mp3",
    speechHints: [
      "lockbox",
      "locksmith",
      "smart lock",
      "reset",
      "reboot",
      "code",
      "rebook",
      "Chloe",
      "back",
      "dispatch",
      "garage",
      "planter",
    ],
  },
  elena: {
    specialistId: "elena",
    name: "Elena Vance",
    role: "Trust & Safety Senior Lead",
    department: "Emergency Relocation & StayCover",
    actorLabel: "Autumn · Poised Authority (US)",
    vibe: "Rich, grounded, protective Trust & Safety specialist who flags unsafe listings and authorizes $150 emergency upgrades",
    ttsLanguage: "en-US",
    deliveryTag: "calm, warmly",
    previewUrl:
      "https://storage.googleapis.com/eleven-public-prod/database/user/IbeO4l73vxeUibXBjp3ymuCBY2Q2/voices/KoVIHoyLDrQyd4pGalbs/tjml8OPQnxcFs9bUmKAE.mp3",
    speechHints: [
      "safety",
      "unsafe",
      "flag",
      "voucher",
      "StayCover",
      "credit",
      "Superhost",
      "rebook",
      "parking",
      "beds",
      "South Congress",
      "Downtown",
      "Zilker",
      "book",
    ],
  },
};

export interface ScenarioSpec {
  id: ScenarioId;
  badge: string;
  title: string;
  city: string;
  localTime: string;
  shortPitch: string;
  defaultFilters: SearchFilters;
  reservation: OriginalReservation;
  smartLock: SmartLockState | null;
  initialCreditUsd: number;
}

export const SCENARIOS: Record<ScenarioId, ScenarioSpec> = {
  lockout: {
    id: "lockout",
    badge: "2:14 AM · SEATTLE",
    title: "Smart-Lock Lockout in Rain",
    city: "Seattle",
    localTime: "2:14 AM",
    shortPitch:
      "Standing outside your Capitol Hill loft in pouring rain—keypad shows ERR-402 and the host isn't answering. Reset the lock, transfer to Dispatch for a backup lockbox, or barge in to rebook nearby.",
    defaultFilters: {
      maxPriceUsd: null,
      minBeds: null,
      requireParking: false,
      requireSelfCheckIn: true,
      requirePets: false,
      excludeNeighborhood: null,
      preferNeighborhood: null,
    },
    reservation: {
      confirmationCode: "SR-8842-SEA",
      propertyName: "Pike & Pine Cedar Loft",
      neighborhood: "Capitol Hill",
      city: "Seattle",
      checkInTime: "2:14 AM (Late Arrival)",
      nights: 2,
      nightlyRateUsd: 195,
      totalPaidUsd: 390,
      hostName: "Derek M.",
      hostResponsive: false,
      issueSummary: "August Pro keypad flashing ERR-402; host unreachable since 11:30 PM.",
    },
    smartLock: {
      deviceModel: "August Pro Wi-Fi Bridge #402",
      status: "error",
      errorCode: "ERR-402",
      batteryPct: 14,
      bridgeOnline: true,
      lastDiagnosticNote: "Keypad motor jammed / low voltage drop detected at 2:11 AM.",
      backupLockboxCode: null,
      backupLockboxLocation: "Matte-black MasterLock clipped to the left porch railing behind the cedar planter",
    },
    initialCreditUsd: 0,
  },
  cancelled: {
    id: "cancelled",
    badge: "11:42 PM · SAN FRANCISCO",
    title: "Last-Minute Host Cancellation",
    city: "San Francisco",
    localTime: "11:42 PM",
    shortPitch:
      "Host cancelled your SoMa apartment 20 minutes before arrival while you're in an Uber from SFO. Filter live stays by voice, interrupt to change criteria, and lock a $0 out-of-pocket rebooking.",
    defaultFilters: {
      maxPriceUsd: null,
      minBeds: null,
      requireParking: false,
      requireSelfCheckIn: false,
      requirePets: false,
      excludeNeighborhood: null,
      preferNeighborhood: null,
    },
    reservation: {
      confirmationCode: "SR-3190-SFO",
      propertyName: "Folsom Skyline Studio",
      neighborhood: "SoMa",
      city: "San Francisco",
      checkInTime: "11:42 PM (In Uber from SFO)",
      nights: 2,
      nightlyRateUsd: 215,
      totalPaidUsd: 430,
      hostName: "Clara W.",
      hostResponsive: false,
      issueSummary: "Host cancelled due to sudden burst pipe 18 minutes before check-in.",
    },
    smartLock: null,
    initialCreditUsd: 75,
  },
  safety: {
    id: "safety",
    badge: "1:08 AM · AUSTIN",
    title: "Unsafe Entry & Emergency Relocation",
    city: "Austin",
    localTime: "1:08 AM",
    shortPitch:
      "Arrived to a broken exterior latch and unlit alley mismatch. Seamless zero-hold warm transfer to Trust & Safety (Elena) to flag the listing, unlock $150 StayCover credit, and relocate instantly.",
    defaultFilters: {
      maxPriceUsd: null,
      minBeds: null,
      requireParking: false,
      requireSelfCheckIn: true,
      requirePets: false,
      excludeNeighborhood: null,
      preferNeighborhood: null,
    },
    reservation: {
      confirmationCode: "SR-5509-AUS",
      propertyName: "Cesar Chavez Casita",
      neighborhood: "East Austin",
      city: "Austin",
      checkInTime: "1:08 AM (On Site)",
      nights: 2,
      nightlyRateUsd: 185,
      totalPaidUsd: 370,
      hostName: "Trevor K.",
      hostResponsive: false,
      issueSummary: "Exterior gate lock broken and entry lighting out; guest feels unsafe staying.",
    },
    smartLock: null,
    initialCreditUsd: 0,
  },
};

export const VALID_SCENARIOS: ScenarioId[] = ["lockout", "cancelled", "safety"];

export function isValidScenario(raw: string): raw is ScenarioId {
  return VALID_SCENARIOS.includes(raw as ScenarioId);
}

/**
 * Curated live replacement inventory across Seattle, San Francisco, and Austin.
 * Every stay supports instant 24/7 booking with server-generated door codes.
 */
export const STAY_INVENTORY: ReplacementStay[] = [
  // --- SEATTLE ---
  {
    id: "sea-1",
    city: "Seattle",
    optionNumber: 1,
    name: "Cal Anderson Glass Townhome",
    neighborhood: "Capitol Hill",
    distanceMinutes: 4,
    nightlyRateUsd: 210,
    beds: 2,
    rating: 4.96,
    superhost: true,
    hasParking: true,
    selfCheckIn: true,
    petsAllowed: true,
    highlights: "Heated floors · Covered garage · Keypad ready",
    instantDoorCode: "8492#",
    addressHint: "1420 E Pine St, Unit B (4 min walk)",
  },
  {
    id: "sea-2",
    city: "Seattle",
    optionNumber: 2,
    name: "Belltown Harbor Suite",
    neighborhood: "Belltown",
    distanceMinutes: 7,
    nightlyRateUsd: 185,
    beds: 1,
    rating: 4.91,
    superhost: true,
    hasParking: false,
    selfCheckIn: true,
    petsAllowed: false,
    highlights: "24/7 front concierge · Puget Sound view",
    instantDoorCode: "3174#",
    addressHint: "2310 Elliott Ave, #904 (7 min ride)",
  },
  {
    id: "sea-3",
    city: "Seattle",
    optionNumber: 3,
    name: "Ballard Cedar Courtyard Flat",
    neighborhood: "Ballard",
    distanceMinutes: 11,
    nightlyRateUsd: 175,
    beds: 2,
    rating: 4.94,
    superhost: true,
    hasParking: true,
    selfCheckIn: true,
    petsAllowed: true,
    highlights: "Private driveway · Quiet street · Espresso bar",
    instantDoorCode: "5028#",
    addressHint: "5418 NW Market St (11 min ride)",
  },
  {
    id: "sea-4",
    city: "Seattle",
    optionNumber: 4,
    name: "First Hill Penthouse Loft",
    neighborhood: "First Hill",
    distanceMinutes: 6,
    nightlyRateUsd: 265,
    beds: 3,
    rating: 4.98,
    superhost: true,
    hasParking: true,
    selfCheckIn: true,
    petsAllowed: false,
    highlights: "3 beds · Fireplace · Instant smart lock",
    instantDoorCode: "9140#",
    addressHint: "908 Madison St, PH-2 (6 min ride)",
  },

  // --- SAN FRANCISCO ---
  {
    id: "sfo-1",
    city: "San Francisco",
    optionNumber: 1,
    name: "Marina Bayview Carriage House",
    neighborhood: "Marina",
    distanceMinutes: 9,
    nightlyRateUsd: 235,
    beds: 2,
    rating: 4.97,
    superhost: true,
    hasParking: true,
    selfCheckIn: true,
    petsAllowed: true,
    highlights: "2 beds · Free garage · Instant keypad",
    instantDoorCode: "6219#",
    addressHint: "2145 Chestnut St (9 min ride)",
  },
  {
    id: "sfo-2",
    city: "San Francisco",
    optionNumber: 2,
    name: "Mission Valencia Rooftop Loft",
    neighborhood: "Mission",
    distanceMinutes: 6,
    nightlyRateUsd: 195,
    beds: 2,
    rating: 4.89,
    superhost: false,
    hasParking: false,
    selfCheckIn: true,
    petsAllowed: true,
    highlights: "2 beds · Lively strip · Smart keypad",
    instantDoorCode: "4407#",
    addressHint: "842 Valencia St (6 min ride)",
  },
  {
    id: "sfo-3",
    city: "San Francisco",
    optionNumber: 3,
    name: "Nob Hill Cable Car Residence",
    neighborhood: "Nob Hill",
    distanceMinutes: 7,
    nightlyRateUsd: 245,
    beds: 2,
    rating: 4.95,
    superhost: true,
    hasParking: true,
    selfCheckIn: true,
    petsAllowed: false,
    highlights: "2 beds · Dedicated garage · 24/7 security",
    instantDoorCode: "7831#",
    addressHint: "1150 California St (7 min ride)",
  },
  {
    id: "sfo-4",
    city: "San Francisco",
    optionNumber: 4,
    name: "SoMa Design District Micro-Suite",
    neighborhood: "SoMa",
    distanceMinutes: 3,
    nightlyRateUsd: 185,
    beds: 1,
    rating: 4.92,
    superhost: true,
    hasParking: true,
    selfCheckIn: true,
    petsAllowed: false,
    highlights: "Closest to original · Garage · Keyless entry",
    instantDoorCode: "2956#",
    addressHint: "660 Brannan St (3 min ride)",
  },

  // --- AUSTIN ---
  {
    id: "aus-1",
    city: "Austin",
    optionNumber: 1,
    name: "South Congress Boutique Suite",
    neighborhood: "South Congress",
    distanceMinutes: 6,
    nightlyRateUsd: 225,
    beds: 2,
    rating: 4.99,
    superhost: true,
    hasParking: true,
    selfCheckIn: true,
    petsAllowed: true,
    highlights: "24/7 staffed lobby · Floodlit entry · Superhost",
    instantDoorCode: "5183#",
    addressHint: "1602 S Congress Ave (6 min ride)",
  },
  {
    id: "aus-2",
    city: "Austin",
    optionNumber: 2,
    name: "Downtown Rainey High-Rise",
    neighborhood: "Downtown",
    distanceMinutes: 5,
    nightlyRateUsd: 245,
    beds: 2,
    rating: 4.96,
    superhost: true,
    hasParking: true,
    selfCheckIn: true,
    petsAllowed: false,
    highlights: "Keycard elevator · 24/7 front desk · Garage",
    instantDoorCode: "7742#",
    addressHint: "70 Rainey St, #1805 (5 min ride)",
  },
  {
    id: "aus-3",
    city: "Austin",
    optionNumber: 3,
    name: "Zilker Park Garden Bungalow",
    neighborhood: "Zilker",
    distanceMinutes: 9,
    nightlyRateUsd: 195,
    beds: 2,
    rating: 4.95,
    superhost: true,
    hasParking: true,
    selfCheckIn: true,
    petsAllowed: true,
    highlights: "Well-lit gated driveway · Quiet residential",
    instantDoorCode: "3609#",
    addressHint: "2014 Kinney Ave (9 min ride)",
  },
  {
    id: "aus-4",
    city: "Austin",
    optionNumber: 4,
    name: "East 6th Modern Studio",
    neighborhood: "East Austin",
    distanceMinutes: 4,
    nightlyRateUsd: 165,
    beds: 1,
    rating: 4.86,
    superhost: false,
    hasParking: false,
    selfCheckIn: true,
    petsAllowed: true,
    highlights: "Budget · 4 min away · Keypad entry",
    instantDoorCode: "1945#",
    addressHint: "1908 E 6th St (4 min ride)",
  },
];

export function filterStaysForCity(
  city: string,
  filters: SearchFilters,
): ReplacementStay[] {
  const inCity = STAY_INVENTORY.filter(
    (s) => s.city.toLowerCase() === city.toLowerCase(),
  );

  const filtered = inCity.filter((s) => {
    if (filters.maxPriceUsd !== null && s.nightlyRateUsd > filters.maxPriceUsd) {
      return false;
    }
    if (filters.minBeds !== null && s.beds < filters.minBeds) {
      return false;
    }
    if (filters.requireParking && !s.hasParking) return false;
    if (filters.requireSelfCheckIn && !s.selfCheckIn) return false;
    if (filters.requirePets && !s.petsAllowed) return false;
    if (
      filters.excludeNeighborhood &&
      s.neighborhood.toLowerCase().includes(filters.excludeNeighborhood.toLowerCase())
    ) {
      return false;
    }
    return true;
  });

  // Sort preferred neighborhood first, then Superhost + highest rating + shortest distance.
  const sorted = [...filtered].sort((a, b) => {
    if (filters.preferNeighborhood) {
      const aPref = a.neighborhood
        .toLowerCase()
        .includes(filters.preferNeighborhood.toLowerCase())
        ? 1
        : 0;
      const bPref = b.neighborhood
        .toLowerCase()
        .includes(filters.preferNeighborhood.toLowerCase())
        ? 1
        : 0;
      if (aPref !== bPref) return bPref - aPref;
    }
    if (a.superhost !== b.superhost) return a.superhost ? -1 : 1;
    return a.distanceMinutes - b.distanceMinutes;
  });

  // Re-number 1..N dynamically so DTMF "1#", "2#", "3#" always match the visible list!
  return sorted.map((stay, idx) => ({
    ...stay,
    optionNumber: idx + 1,
  }));
}

export function createIncidentForScenario(
  scenarioId: ScenarioId = "lockout",
  guestName = "Alex",
  nowMs = Date.now(),
): ActiveIncident {
  const spec = SCENARIOS[scenarioId];
  const caseNumber = `SR-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
  const filters: SearchFilters = { ...spec.defaultFilters };
  const matchedStays = filterStaysForCity(spec.city, filters);

  return {
    incidentId: crypto.randomUUID(),
    caseNumber,
    scenarioId,
    guestName,
    expectedPin: DEMO_GUEST_PIN,
    pinVerified: false,
    pinAttempts: 0,
    status: "needs_pin",
    activeSpecialist: "chloe",
    activeLanguage: "en-US",
    reservation: { ...spec.reservation },
    smartLock: spec.smartLock ? { ...spec.smartLock } : null,
    filters,
    matchedStays,
    stayCoverCreditUsd: spec.initialCreditUsd,
    listingFlagged: false,
    confirmedReplacement: null,
    locksmithDispatch: null,
    handoffNotes: [],
    resolutionSummary: null,
    startedAtMs: nowMs,
    resolvedAtMs: null,
  };
}
