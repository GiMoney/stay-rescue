import type { ActiveIncident } from "../types/concierge.js";
import type { ToolDefinition } from "./types.js";

const ALL_TOOLS: Record<string, ToolDefinition> = {
  verify_guest_pin: {
    name: "verify_guest_pin",
    description:
      "Verify the guest's 4-digit Guest PIN if they speak it aloud instead of punching it on their keypad.",
    inputSchema: {
      type: "object",
      properties: {
        pin: {
          type: "string",
          description: "4-digit PIN spoken by the guest (e.g. '4821').",
        },
      },
      required: ["pin"],
    },
  },
  diagnose_smart_lock: {
    name: "diagnose_smart_lock",
    description:
      "Run live telemetry diagnostics on the property's Wi-Fi smart lock to inspect battery, bridge status, and error codes.",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
  reset_smart_lock: {
    name: "reset_smart_lock",
    description:
      "Reboot the smart-lock bridge or reveal the host's verified backup mechanical lockbox code (requires PIN verified).",
    inputSchema: {
      type: "object",
      properties: {
        mode: {
          type: "string",
          enum: ["remote_reboot", "reveal_backup_lockbox"],
          description: "Whether to attempt remote bridge reboot or reveal the mechanical backup lockbox code.",
        },
      },
      required: ["mode"],
    },
  },
  search_replacement_stays: {
    name: "search_replacement_stays",
    description:
      "Filter and rank live nearby available replacement properties in real time on the guest's screen whenever they ask for replacement stays or refine criteria (price cap, beds, parking, pets, self check-in, or neighborhoods).",
    inputSchema: {
      type: "object",
      properties: {
        maxPriceUsd: {
          type: "number",
          description: "Maximum nightly price in USD (e.g. 220).",
        },
        minBeds: {
          type: "number",
          description: "Minimum number of beds needed (e.g. 2).",
        },
        requireParking: {
          type: "boolean",
          description: "True if guest needs free parking/garage.",
        },
        requireSelfCheckIn: {
          type: "boolean",
          description: "True if guest needs 24/7 keyless self check-in.",
        },
        requirePets: {
          type: "boolean",
          description: "True if guest is traveling with pets.",
        },
        excludeNeighborhood: {
          type: "string",
          description: "Neighborhood to skip (e.g. 'Mission' or 'East Austin').",
        },
        preferNeighborhood: {
          type: "string",
          description: "Neighborhood to prioritize (e.g. 'Capitol Hill' or 'Marina').",
        },
      },
    },
  },
  book_replacement_stay: {
    name: "book_replacement_stay",
    description:
      "Confirm an instant replacement stay (requires Guest PIN verified), calculate full original refund + StayCover credit, and issue instant confirmation & smart-lock door code.",
    inputSchema: {
      type: "object",
      properties: {
        optionNumber: {
          type: "number",
          description: "1-based option number from the live matched stays list (e.g. 1, 2, or 3).",
        },
        propertyName: {
          type: "string",
          description: "Optional property name if the guest named the listing instead of an option number.",
        },
      },
    },
  },
  issue_staycover_credit: {
    name: "issue_staycover_credit",
    description:
      "Authorize a StayCover emergency rebooking voucher ($75 standard, or $150 Trust & Safety upgrade + flag unsafe listing).",
    inputSchema: {
      type: "object",
      properties: {
        amountUsd: {
          type: "number",
          description: "Credit amount in USD (75, 100, or 150).",
        },
        flagUnsafeListing: {
          type: "boolean",
          description: "True to suspend/flag the original listing for safety inspection.",
        },
        reason: {
          type: "string",
          description: "Short audit note for the credit.",
        },
      },
      required: ["amountUsd"],
    },
  },
  dispatch_locksmith: {
    name: "dispatch_locksmith",
    description:
      "Dispatch a 24/7 mobile locksmith (14 min ETA, 100% host-covered) to the guest's current property (requires Guest PIN verified).",
    inputSchema: {
      type: "object",
      properties: {
        note: {
          type: "string",
          description: "Access instructions for the locksmith.",
        },
      },
    },
  },
  warm_transfer_specialist: {
    name: "warm_transfer_specialist",
    description:
      "Perform a ZERO-HOLD live mid-call warm transfer (swapping Twilio voice & persona seamlessly) to Marcus (British Smart-Lock & Locksmith Ops), Elena (Trust & Safety Senior Lead), or back to Chloe (Priority Concierge).",
    inputSchema: {
      type: "object",
      properties: {
        targetSpecialist: {
          type: "string",
          enum: ["chloe", "marcus", "elena"],
          description: "Specialist to warm-transfer to.",
        },
        handoffSummary: {
          type: "string",
          description: "Concise 1-sentence summary so the guest never repeats themselves.",
        },
      },
      required: ["targetSpecialist", "handoffSummary"],
    },
  },
  end_call: {
    name: "end_call",
    description: "End the call gracefully ONLY when the guest explicitly says goodbye.",
    inputSchema: {
      type: "object",
      properties: {
        farewell: {
          type: "string",
          description: "Warm closing line before hangup.",
        },
      },
      required: ["farewell"],
    },
  },
};

/**
 * Dynamically scope tools based on the active incident and what the guest said
 * so LLM tool calling stays fast, accurate, and never misfires.
 */
export function getToolsForIncident(
  incident: ActiveIncident,
  lastSpoken: string,
): ToolDefinition[] {
  const tools: ToolDefinition[] = [];

  if (!incident.pinVerified && /\b\d{4}\b|\b(pin|four|eight|two|one)\b/i.test(lastSpoken)) {
    tools.push(ALL_TOOLS.verify_guest_pin);
  }

  if (incident.smartLock) {
    tools.push(ALL_TOOLS.diagnose_smart_lock);
    tools.push(ALL_TOOLS.reset_smart_lock);
    tools.push(ALL_TOOLS.dispatch_locksmith);
  }

  tools.push(ALL_TOOLS.search_replacement_stays);
  tools.push(ALL_TOOLS.book_replacement_stay);
  tools.push(ALL_TOOLS.issue_staycover_credit);
  tools.push(ALL_TOOLS.warm_transfer_specialist);

  if (/\b(goodbye|bye|hang up|all set|that's all|thanks bye)\b/i.test(lastSpoken)) {
    tools.push(ALL_TOOLS.end_call);
  }

  return tools;
}
