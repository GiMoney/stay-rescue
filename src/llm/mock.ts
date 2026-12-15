import type { LlmAdapter, StreamReplyRequest, StreamReplyResponse } from "./types.js";

/**
 * Deterministic zero-key mock LLM adapter used for offline automated tests and
 * instant fallback when no cloud LLM key is set.
 */
export class MockLlmAdapter implements LlmAdapter {
  readonly providerName = "mock" as const;
  readonly modelName = "stayrescue-deterministic-v1";

  async streamReply(request: StreamReplyRequest): Promise<StreamReplyResponse> {
    const startTs = Date.now();
    const lastUser = [...request.messages].reverse().find((m) => m.role === "user");
    const text = (lastUser?.content ?? "").trim();
    const lower = text.toLowerCase();
    const toolCallsExecuted: string[] = [];

    const streamOut = (reply: string): StreamReplyResponse => {
      let fullText = "";
      for (const tok of reply.split(/(\s+)/).filter(Boolean)) {
        if (request.signal.aborted) {
          return {
            fullText: fullText.trim(),
            aborted: true,
            stoppedByTool: false,
            toolCallsExecuted,
            firstTokenLatencyMs: 2,
          };
        }
        fullText += tok;
        request.onToken(tok);
      }
      return {
        fullText: fullText.trim(),
        aborted: false,
        stoppedByTool: false,
        toolCallsExecuted,
        firstTokenLatencyMs: Date.now() - startTs,
      };
    };

    if (/\b(goodbye|bye|all set|hang up)\b/.test(lower)) {
      toolCallsExecuted.push("end_call");
      await request.executeTool("end_call", {
        farewell: "Safe travels tonight! StayRescue is here anytime you need us.",
      });
      return {
        fullText: "",
        aborted: false,
        stoppedByTool: true,
        toolCallsExecuted,
        firstTokenLatencyMs: Date.now() - startTs,
      };
    }

    if (/\b(trust|safety|elena|unsafe|flag)\b/.test(lower) && request.specialistId !== "elena") {
      toolCallsExecuted.push("warm_transfer_specialist");
      const res = await request.executeTool("warm_transfer_specialist", {
        targetSpecialist: "elena",
        handoffSummary: "Guest reported safety/access issue and needs immediate Trust & Safety relocation.",
      });
      if (res.stopTurnAfterTool) {
        return { fullText: "", aborted: false, stoppedByTool: true, toolCallsExecuted, firstTokenLatencyMs: 1 };
      }
    }

    if (/\b(dispatch|marcus|locksmith|backup key|lockbox)\b/.test(lower) && request.specialistId === "chloe") {
      toolCallsExecuted.push("warm_transfer_specialist");
      const res = await request.executeTool("warm_transfer_specialist", {
        targetSpecialist: "marcus",
        handoffSummary: "Smart lock ERR-402 on Capitol Hill loft; guest needs backup lockbox or locksmith.",
      });
      if (res.stopTurnAfterTool) {
        return { fullText: "", aborted: false, stoppedByTool: true, toolCallsExecuted, firstTokenLatencyMs: 1 };
      }
    }

    if (/\b(diagnose|check lock|smart lock|error 402)\b/.test(lower)) {
      toolCallsExecuted.push("diagnose_smart_lock");
      const res = await request.executeTool("diagnose_smart_lock", {});
      return streamOut(
        `I ran live telemetry on your August Pro lock—battery is down to ${res.data.batteryPct ?? 14}% with a motor jam. Want me to patch in Marcus in Dispatch for the hidden backup lockbox code, or rebook you somewhere warm?`,
      );
    }

    if (/\b(lockbox|backup code|reset lock|reboot)\b/.test(lower)) {
      toolCallsExecuted.push("reset_smart_lock");
      const res = await request.executeTool("reset_smart_lock", {
        mode: "reveal_backup_lockbox",
      });
      if (res.stopTurnAfterTool) {
        return { fullText: "", aborted: false, stoppedByTool: true, toolCallsExecuted, firstTokenLatencyMs: 1 };
      }
      if (!res.ok) {
        return streamOut("Punch your four-digit guest PIN plus pound on the keypad first so I can unlock that backup code for you.");
      }
      return streamOut(`Backup lockbox unlocked! Code is ${res.data.backupLockboxCode}.`);
    }

    if (/\b(credit|voucher|staycover|upgrade)\b/.test(lower)) {
      toolCallsExecuted.push("issue_staycover_credit");
      const res = await request.executeTool("issue_staycover_credit", {
        amountUsd: request.specialistId === "elena" ? 150 : 75,
        flagUnsafeListing: request.specialistId === "elena",
        reason: "Emergency late-night check-in disruption",
      });
      return streamOut(
        `Done—I've applied a $${res.data.stayCoverCreditUsd} StayCover credit to your trip! Which option on your screen looks best to book right now?`,
      );
    }

    if (/\b(parking|bed|beds|under|budget|skip|avoid|pet|pets|rebook|find|search|warm|nearby)\b/.test(lower)) {
      const priceMatch = lower.match(/under\s*\$?(\d{2,3})|below\s*\$?(\d{2,3})|max\s*\$?(\d{2,3})/);
      const bedsMatch = lower.match(/(\d)\s*bed/);
      const skipMission = /skip\s+mission|not\s+mission|no\s+mission/.test(lower);
      const args: Record<string, unknown> = {};
      if (priceMatch) args.maxPriceUsd = Number(priceMatch[1] || priceMatch[2] || priceMatch[3]);
      if (bedsMatch) args.minBeds = Number(bedsMatch[1]);
      if (/parking|garage/.test(lower)) args.requireParking = true;
      if (/self check|keypad|keyless/.test(lower)) args.requireSelfCheckIn = true;
      if (/pet|dog|cat/.test(lower)) args.requirePets = true;
      if (skipMission) args.excludeNeighborhood = "Mission";

      toolCallsExecuted.push("search_replacement_stays");
      const res = await request.executeTool("search_replacement_stays", args);
      const stays = (res.data.matchedStays as Array<{ optionNumber: number; name: string; nightlyRateUsd: number }>) || [];
      if (stays.length > 0) {
        const top = stays[0];
        return streamOut(
          `Updated your live screen—I found ${stays.length} verified option${stays.length > 1 ? "s" : ""} right nearby! Option ${top.optionNumber} is ${top.name} at $${top.nightlyRateUsd} a night. Press ${top.optionNumber} pound on your keypad or say book option ${top.optionNumber} to lock it in.`,
        );
      }
      return streamOut("Nothing matched every filter—want me to raise the price cap by twenty dollars?");
    }

    if (/\b(book|confirm|take|pick|reserve)\b/.test(lower)) {
      const numMatch = lower.match(/\b(1|2|3|4|one|two|three|first|second|third)\b/);
      const wordMap: Record<string, number> = { one: 1, first: 1, two: 2, second: 2, three: 3, third: 3 };
      const optionNumber = numMatch
        ? Number(numMatch[1]) || wordMap[numMatch[1]] || 1
        : 1;
      toolCallsExecuted.push("book_replacement_stay");
      const res = await request.executeTool("book_replacement_stay", { optionNumber });
      if (res.stopTurnAfterTool) {
        return { fullText: "", aborted: false, stoppedByTool: true, toolCallsExecuted, firstTokenLatencyMs: 1 };
      }
      if (!res.ok) {
        const errText = String(res.data?.error ?? "");
        if (/PIN/i.test(errText)) {
          return streamOut("Punch your four-digit guest PIN plus pound on the keypad first so I can lock in that booking!");
        }
        return streamOut(errText || "That option isn't available—pick one of the stays currently shown on your screen.");
      }
    }

    return streamOut(
      "I'm right here with you—punch your four-digit PIN plus pound on the keypad, or tell me if you want a smart-lock reset, Dispatch locksmith, or instant nearby rebooking.",
    );
  }
}
