import crypto from "node:crypto";
import type { GuestAccountState, LiveTelemetryEvent } from "../types/concierge.js";

export type ConciergeBroadcast =
  | { type: "telemetry"; event: LiveTelemetryEvent }
  | { type: "guest_state"; state: GuestAccountState };

type Listener = (payload: ConciergeBroadcast) => void;

export class StayRescueEventBus {
  private readonly listeners = new Set<Listener>();
  private readonly recentEvents: LiveTelemetryEvent[] = [];
  private readonly maxRecent = 120;

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  emitTelemetry(
    input: Omit<LiveTelemetryEvent, "id" | "timestamp">,
  ): LiveTelemetryEvent {
    const event: LiveTelemetryEvent = {
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      ...input,
    };
    this.recentEvents.push(event);
    if (this.recentEvents.length > this.maxRecent) {
      this.recentEvents.shift();
    }
    this.broadcast({ type: "telemetry", event });
    return event;
  }

  emitGuestState(state: GuestAccountState): void {
    this.broadcast({ type: "guest_state", state });
  }

  getRecentEvents(callerKey?: string): LiveTelemetryEvent[] {
    if (!callerKey) return [...this.recentEvents];
    return this.recentEvents.filter((e) => e.callerKey === callerKey);
  }

  private broadcast(payload: ConciergeBroadcast): void {
    for (const listener of this.listeners) {
      try {
        listener(payload);
      } catch {
        // Isolate dropped SSE client errors from active phone sessions.
      }
    }
  }
}
