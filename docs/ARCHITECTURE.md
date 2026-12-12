# StayRescue — Technical Architecture

```text
┌────────────────────────────────────────────────────────────────────────────┐
│  TRAVELER (Mobile PSTN Phone  OR  Browser Twilio Voice JS SDK WebRTC)      │
│  • Natural speech + live barge-in filter pivots + private DTMF PIN/booking │
│  • Live Companion Trip Console (Active Booking, Smart-Lock, Stays via SSE) │
└───────────────────────────────┬──────────────────────────┬─────────────────┘
                                │ Audio / DTMF             │ HTTPS / SSE
                                ▼                          │
┌───────────────────────────────────────────────────┐      │
│  TWILIO PROGRAMMABLE VOICE + CONVERSATION RELAY   │      │
│  • POST /twiml  (X-Twilio-Signature verified)     │      │
│  • Deepgram nova-3-general (en-US + live hints)   │      │
│  • ElevenLabs v4 (pre-declared en-US & en-GB:     │      │
│      Chloe Concierge · Marcus UK Ops · Elena T&S) │      │
│  • Speaker events + applicationReconnect="true"   │      │
└───────────────────────────────┬───────────────────┘      │
                                │ WSS /ws/conversation-relay
                                │ (X-Twilio-Signature verified)
                                ▼                          ▼
┌────────────────────────────────────────────────────────────────────────────┐
│  STAYRESCUE NODE 22 + TYPESCRIPT SERVER                                    │
│                                                                            │
│  1. StayRescueRelaySession (src/twilio/relaySession.ts)                    │
│     • Private DTMF Guest PIN verification (4821# never spoken in public)   │
│     • Instant 1-tap DTMF stay booking (1#/2#/3#) & specialist shortcuts    │
│     • Zero-hold live `config` voice swaps (Chloe -> Marcus -> Elena)       │
│     • 5 synthesized luxury chimes via `play` (/audio/*.wav)                │
│     • Per-sentence ElevenLabs v4 vocal delivery carrier + sanitizer        │
│                                                                            │
│  2. Hospitality Domain Engine (src/domain/catalog.ts)                      │
│     • Live IoT smart-lock diagnostics & mechanical backup lockbox release  │
│     • Multi-constraint stay filtering (price, beds, parking, pets, areas)  │
│     • Exact refund + StayCover credit math + instant door code issuance    │
│                                                                            │
│  3. Streaming LLM Adapter Pool (src/llm/)                                  │
│     • 9 real hospitality tools scoped per incident state                   │
│     • Groq (qwen3.8-27b + automatic 429 fallback), Anthropic, OpenAI,      │
│       Gemini, and deterministic Mock adapter                               │
│                                                                            │
│  4. Node 22 Built-In SQLite Store (src/storage/store.ts)                   │
│     • Cross-call guest memory (saved preferences + resolved trip history)  │
│     • WebSocket `applicationReconnect` snapshots & 24h outbound rate cap   │
└────────────────────────────────────────────────────────────────────────────┘
```

## Key Enterprise Twilio Patterns Implemented

1. **Atomic Zero-Hold Warm Transfers (`config`):** Uses Twilio's exact WebSocket `config` schema (`language: { code, ttsProvider, voice }`, `session: { ttsLanguage, transcriptionLanguage }`) paired with a 0.75s synthesized chime (`/audio/handoff-chime.wav`) and structured `handoffNotes` injected directly into the incoming specialist's system prompt so callers never hear hold music or repeat themselves.
2. **DTMF Privacy Boundary:** Sensitive 4-digit Guest PIN verification (`4821#`) executes directly over Twilio `dtmf` events without ever exposing the code in spoken audio or LLM prompts, gating high-impact tools (`reset_smart_lock`, `book_replacement_stay`, `dispatch_locksmith`).
3. **Per-Sentence ElevenLabs v4 Vocal Direction:** Automatically re-applies each specialist's warm, calm tone tag across sentence boundaries during streaming while stripping repeated tags from UI subtitles and LLM history.
4. **Security & Cost Guardrails:** `X-Twilio-Signature` HMAC validation on both HTTP (`/twiml`, `/connect-action`) and WebSocket (`/ws/conversation-relay`), strict E.164 prefix allowlist + 24h SQLite rate cap on outbound calls, and 10-minute max call duration guard.
