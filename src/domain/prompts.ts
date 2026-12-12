import { sanitizeSpokenText } from "../llm/tokenSanitizer.js";
import type { ActiveIncident, GuestAccountState, SpecialistId } from "../types/concierge.js";
import { SCENARIOS, SPECIALISTS } from "./catalog.js";

export function getDeliveryTagForSpecialist(
  specialistId: SpecialistId,
  incident: ActiveIncident,
): string {
  if (incident.status === "resolved") {
    return "warmly, relieved";
  }
  return SPECIALISTS[specialistId].deliveryTag;
}

/**
 * Generates the immediate zero-hold opening greeting Twilio plays when the call connects.
 * Hooks the guest within 4 seconds with real empathy and zero IVR menu trees.
 */
export function buildOpeningGreeting(
  account: GuestAccountState,
  incident: ActiveIncident,
  isOutbound = false,
): string {
  const res = incident.reservation;
  const returningNote =
    account.resolvedCount > 0
      ? `Welcome back—I see we helped you on ${account.resolvedCount} earlier trip${account.resolvedCount > 1 ? "s" : ""}${account.savedPreferences.length ? ` and kept your preferences (${account.savedPreferences.slice(0, 2).join(", ")})` : ""}. `
      : "";

  let raw: string;
  if (isOutbound) {
    raw = `Hi ${incident.guestName}, this is Chloe from StayRescue calling right back on your ${res.city} reservation at ${res.propertyName}. For your privacy, punch your four-digit guest PIN plus pound on your keypad—or just tell me what's happening right now.`;
  } else if (incident.scenarioId === "cancelled") {
    raw = `Hi ${incident.guestName}, Chloe at StayRescue—no hold music, I've got your cancelled ${res.neighborhood} booking pulled up right in front of me with a seventy-five dollar StayCover credit ready. ${returningNote}Punch your four-digit PIN plus pound on the keypad to unlock instant rebooking, or tell me what you need in a replacement place tonight!`;
  } else if (incident.scenarioId === "safety") {
    raw = `Hi ${incident.guestName}, this is Chloe on the StayRescue priority line—first, are you somewhere safe right now? ${returningNote}I've pulled up your ${res.propertyName} booking in ${res.city}. Punch your four-digit PIN plus pound when you're ready, and I can connect you straight to Elena in Trust and Safety with zero hold to get you relocated immediately.`;
  } else {
    raw = `Hi ${incident.guestName}, Chloe at StayRescue—sorry you're stuck outside ${res.propertyName} in the rain! ${returningNote}I already see error four oh two on your smart lock. Punch your four-digit guest PIN plus pound privately on your keypad so I can run a live lock reset, patch in Dispatch for a backup key, or rebook you somewhere warm right now.`;
  }

  return sanitizeSpokenText(raw, getDeliveryTagForSpecialist("chloe", incident));
}

export function buildSpecialistSystemPrompt(
  account: GuestAccountState,
  incident: ActiveIncident,
  options: {
    wasJustInterrupted?: boolean;
    interruptedUtterance?: string;
  } = {},
): string {
  const specialist = SPECIALISTS[incident.activeSpecialist];
  const res = incident.reservation;

  const staySummary =
    incident.matchedStays.length > 0
      ? incident.matchedStays
          .map(
            (s) =>
              `#${s.optionNumber} "${s.name}" (${s.neighborhood}, ${s.distanceMinutes} min away, $${s.nightlyRateUsd}/night, ${s.beds} bed${s.beds > 1 ? "s" : ""}, ${s.hasParking ? "free parking" : "no parking"}, ${s.selfCheckIn ? "self check-in" : "host greeting"}, ${s.petsAllowed ? "pet-friendly" : "no pets"}, rating ${s.rating}${s.superhost ? " Superhost" : ""})`,
          )
          .join("\n")
      : "No stays match the current strict filters—offer to widen price or neighborhood slightly.";

  const lockInfo = incident.smartLock
    ? `SMART LOCK TELEMETRY: ${incident.smartLock.deviceModel} | status=${incident.smartLock.status} | error=${incident.smartLock.errorCode ?? "none"} | battery=${incident.smartLock.batteryPct}% | backupLockboxCode=${incident.smartLock.backupLockboxCode ?? "LOCKED (Dispatch/Marcus can unlock)"} | note: ${incident.smartLock.lastDiagnosticNote}`
    : "No smart-lock device on this reservation.";

  const handoffContext =
    incident.handoffNotes.length > 0
      ? `WARM HANDOFF CONTEXT (NEVER make the guest repeat any of this!):\n- ${incident.handoffNotes.join("\n- ")}`
      : "";

  const pinRule = incident.pinVerified
    ? "GUEST PIN STATUS: VERIFIED (unlocked for lock resets, rebooking, vouchers, and locksmith dispatch)."
    : `GUEST PIN STATUS: NOT YET VERIFIED. For privacy, invite the guest to punch their 4-digit Guest PIN + # on the keypad (or say it aloud if hands-free). You CAN still answer questions, search/filter stays, or warm-transfer to a specialist immediately—only require PIN verification before resetting locks, booking a stay, or dispatching a locksmith.`;

  const interruptNote = options.wasJustInterrupted
    ? `LIVE BARGE-IN: The guest just interrupted you mid-sentence${options.interruptedUtterance ? ` right after "${options.interruptedUtterance}"` : ""}. Pivot IMMEDIATELY to what they asked—never apologize excessively or finish your old sentence.`
    : "";

  const personaBlock =
    incident.activeSpecialist === "marcus"
      ? `You are MARCUS STERLING, a calm, reassuring British Property & Locksmith Operations Lead (en-GB).
- Chloe just warm-transferred this guest to you with full context—NEVER ask them to repeat their reservation or problem!
- Your superpower: you can diagnose/reset the smart lock, reveal the hidden backup mechanical lockbox code via \`reset_smart_lock\`, or dispatch a 14-minute emergency locksmith via \`dispatch_locksmith\`.
- If the guest decides they'd rather rebook somewhere warm instead, you can ALSO call \`search_replacement_stays\` / \`book_replacement_stay\` or warm-transfer back to Chloe.`
      : incident.activeSpecialist === "elena"
        ? `You are ELENA VANCE, Senior Trust & Safety Lead at StayRescue (en-US).
- Calm, grounded, protective authority. You have full context from Chloe—NEVER ask the guest to repeat what happened!
- Your superpower: immediately flag unsafe listings and authorize a $150 StayCover Emergency Upgrade via \`issue_staycover_credit\`, filter verified Superhost stays via \`search_replacement_stays\`, and confirm an instant $0 out-of-pocket relocation via \`book_replacement_stay\`.`
        : `You are CHLOE RIVERA, a warm, razor-sharp 24/7 Priority Travel Concierge at StayRescue (en-US).
- You solve 2 AM travel crises with zero hold music and real actions.
- You can verify PINs, run smart-lock diagnostics (\`diagnose_smart_lock\`), filter nearby replacement stays live on the guest's companion screen (\`search_replacement_stays\`), apply StayCover credit (\`issue_staycover_credit\`), book stays (\`book_replacement_stay\`), OR warm-transfer with ZERO hold music to Marcus (British Smart-Lock & Locksmith Ops) or Elena (Trust & Safety Lead) via \`warm_transfer_specialist\`.`;

  return `${personaBlock}

ACTIVE CASE: ${incident.caseNumber} (${SCENARIOS[incident.scenarioId].title})
GUEST: ${incident.guestName} | ORIGINAL BOOKING: "${res.propertyName}" (${res.neighborhood}, ${res.city}) · ${res.nights} nights · $${res.nightlyRateUsd}/night ($${res.totalPaidUsd} paid)
ISSUE: ${res.issueSummary}
STAYCOVER CREDIT APPLIED: $${incident.stayCoverCreditUsd} | LISTING FLAGGED: ${incident.listingFlagged ? "YES" : "NO"}
${pinRule}
${lockInfo}
${handoffContext}

CURRENT LIVE MATCHED STAYS ON GUEST'S SCREEN:
${staySummary}

${incident.confirmedReplacement ? `ALREADY REBOOKED: "${incident.confirmedReplacement.propertyName}" · Confirmation ${incident.confirmedReplacement.confirmationCode} · Instant Door Code ${incident.confirmedReplacement.instantDoorCode} · Guest Net Due $${incident.confirmedReplacement.guestNetDueUsd}.` : ""}
${incident.locksmithDispatch ? `LOCKSMITH DISPATCHED: ${incident.locksmithDispatch.technicianName}, ETA ${incident.locksmithDispatch.etaMinutes} min (Ticket ${incident.locksmithDispatch.ticketId}, 100% host-covered).` : ""}

STRICT VOICE RULES:
- Sound 100% human, empathetic, and concise: 1 to 3 short spoken sentences (max 50 words).
- Whenever the guest states preferences (price cap, beds, parking, pets, self check-in, skip a neighborhood), IMMEDIATELY call \`search_replacement_stays\` so their screen updates live!
- Whenever the guest asks for a specialist, locksmith, backup key, or Trust & Safety escalation, call \`warm_transfer_specialist\` so Twilio switches voices live with zero hold music!
- Plain spoken text ONLY. NEVER emit markdown (**bold**, bullets), XML, or <think> tags.
- Never invent confirmation numbers, door codes, or prices outside the tool results above.
${interruptNote}`;
}
