# StayRescue — Ready-to-Submit Devpost Kit (Track 1)

Use the exact fields below when filling out your submission at:
`https://devpost.com/submit-to/31893-twilio-voice-ai-hackathon/manage/submissions`

---

## 1. Manage Team / Track
- **Track:** `Track 1: The Voice AI Agent`

## 2. Project Name
`StayRescue`

## 3. Elevator Pitch / Tagline *(173 / 200 chars)*
`Zero-hold 2 AM hospitality check-in crisis & instant rebooking Voice AI agent with private DTMF Guest PINs, live barge-in filtering, and zero-hold 3-specialist warm transfers.`

## 4. "Try It Out" Links
- **Live Hosted Demo (1-Click WebRTC Call):** `https://stay-rescue.onrender.com`
- **Public Open-Source Repository (MIT):** `https://github.com/GiMoney/stay-rescue`

## 5. Built With *(paste these tags into Devpost)*
`twilio`, `twilio-conversation-relay`, `twilio-voice-sdk`, `elevenlabs`, `deepgram`, `groq`, `typescript`, `node.js`, `express`, `websockets`, `sqlite`, `server-sent-events`, `webrtc`, `docker`, `render`

## 6. Gallery Images to Upload *(all ready in `docs/assets/`)*
1. **Thumbnail / Cover Image:** `cover.png` *(3:2 ratio)*
2. **Architecture Diagram:** `architecture.png`
3. **Live Resolution Screenshot:** `screenshot-live-resolution.png`
4. **Guided Landing Screenshot:** `screenshot-landing.png`

---

## 7. Project Story *(Copy-Paste Markdown directly into Devpost)*

### Inspiration
Every traveler knows the 2 AM check-in nightmare: you land in pouring rain, stand outside your vacation rental, and the smart lock flashes `ERR-402` while the host is asleep — or your host cancels 18 minutes before arrival while you're in an Uber from the airport. Calling legacy hospitality support means **45 minutes of hold music**, repeating your reservation three times across departments, and reading private verification codes out loud in public.

Airbnb and modern hospitality platforms rely on Twilio to connect guests at high-stakes moments. We built **StayRescue** to show what happens when you replace hold queues and IVR phone trees with a **zero-hold, real-action Twilio Conversation Relay voice agent** paired with a **Live Companion Trip Console**.

### What it does
**StayRescue** resolves 2 AM check-in crises end-to-end over a single unbroken Twilio voice call across **3 real-world hospitality scenarios** (*2:14 AM Seattle Smart-Lock Lockout*, *11:42 PM San Francisco Last-Minute Host Cancellation*, and *1:08 AM Austin Unsafe Entry Relocation*):

- **Private DTMF Guest PIN Verification (`4821#`):** Guests punch their 4-digit Guest PIN privately on the keypad without speaking credentials aloud in an Uber or hotel lobby, unlocking account-level actions.
- **Natural Barge-In Filtering & Instant `$0` Out-of-Pocket Rebooking:** Interrupt the concierge mid-sentence (*"Wait—skip Mission, I need 2 beds with free parking under $240!"*) and watch the Live Trip Console filter verified Superhost properties in real time via SSE, calculate full refund + StayCover credit math (`$0` net due), and confirm instantly via voice or `1#` DTMF with a live door keypad code.
- **Zero-Hold Multi-Specialist Warm Transfers:** Need a mechanical backup lockbox, a 14-minute host-covered locksmith, or an urgent Trust & Safety relocation? StayRescue plays a crisp 0.75s chime and swaps voices live on the **exact same Twilio call** — **Chloe Rivera (`en-US` Priority Concierge)** → **Marcus Sterling (`en-GB` Property & Locksmith Ops)** → **Elena Vance (`en-US` Trust & Safety Lead)** — carrying **100% shared structured handoff notes** so the guest never repeats themselves.
- **Cross-Call SQLite Guest Memory:** Preferences mentioned on a call (*Free parking*, *24/7 Self check-in*, *Pet-friendly*) and past resolved cases persist in SQLite so returning travelers are greeted with their preferences intact.

### How we built it
- **Twilio Conversation Relay (2026 GA):** Configured with `ElevenLabs v4` studio voices, `Deepgram nova-3-general` (`en-US` + live per-specialist vocabulary `hints`), `dtmfDetection`, `interruptSensitivity="medium"`, `turnDetection`, `echoPromptFiltering`, `ignoreBackchannel`, `applicationReconnect="true"`, and `events="config-updated speaker-events"`.
- **Live Mid-Call Voice & Accent Switching (`config`):** Pre-declared `en-US` and `en-GB` `<Language>` blocks in TwiML and dispatched atomic WebSocket `config` updates for seamless warm transfers between Chloe, Marcus (`en-GB`), and Elena.
- **9 Real Hospitality Tools + Server-Side Truth Engine:** Tool schemas (`verify_guest_pin`, `diagnose_smart_lock`, `reset_smart_lock`, `search_replacement_stays`, `book_replacement_stay`, `issue_staycover_credit`, `dispatch_locksmith`, `warm_transfer_specialist`, `end_call`) backed by deterministic inventory filtering and exact refund/credit calculations so the LLM never hallucinates door codes, prices, or confirmation numbers.
- **Per-Sentence ElevenLabs v4 Vocal-Direction Carrier & Sanitizer:** Streams LLM tokens through a real-time sanitizer that strips reasoning/XML tags (preventing Twilio TTS Error `64112`) and re-applies each specialist's warm delivery tag across sentence boundaries while keeping UI subtitles clean.
- **Original Synthesized Audio (`play`):** Pure-TypeScript 16-bit PCM WAV synthesis generates 5 copyright-free concierge audio cues (`/audio/handoff-chime.wav`, `/audio/lock-ping.wav`, `/audio/lock-open.wav`, `/audio/booking-confirmed.wav`, `/audio/pin-error.wav`).
- **Twilio Voice JS SDK (WebRTC) + Security Guardrails:** Instant browser calling with zero login, `X-Twilio-Signature` validation on both HTTP and WebSocket upgrades, E.164 prefix allowlisting, and 24-hour SQLite outbound rate limiting.

### Challenges we ran into
1. **Atomic Twilio WebSocket `config` Validation (Error `64107`):** While `elevenlabsTextNormalization` is valid in `<ConversationRelay>` TwiML, including it inside a mid-call WebSocket `config.language` payload triggered atomic Error `64107` and silently prevented voice swaps. Diagnosing live `configUpdated` telemetry revealed the exact schema boundary and gave us verified 0-error voice transitions across all 3 specialists.
2. **ElevenLabs v4 Streaming Tag Fade Across Sentences:** In streaming TTS, emotional adjectives fade after the first sentence. Building a sentence-aware delivery-tag carrier kept every specialist's tone warm and consistent across multi-sentence turns without polluting the transcript UI.
3. **Speaker-Aware Silence Nudging & Fast 429 Failover:** Gating silence watchdogs on Twilio's `agentSpeaking` / `clientSpeaking` / `mediaPlaying` events prevented overlapping audio, while a zero-backoff multi-model Groq failover pool kept first-token latency under 300ms.

### Accomplishments that we're proud of
- **Zero-Hold Multi-Department Transfers That Feel Truly Human:** Switching from Chloe (`en-US`) to Marcus (`en-GB`) to Elena (`en-US`) mid-call with a 0.75s chime and zero repeated explanations proves what voice AI can replace in real enterprise support.
- **True Privacy + Multimodal Co-Op:** Combining private DTMF PIN entry, real-time speech interruption, and a live SSE Trip Console that updates in sync with every spoken preference and tool call.
- **Production-Grade Verification:** Automated E2E WebSocket tests, signed TwiML security tests, and verified live Twilio WebRTC calls with 0 Twilio errors.

### What we learned
- Great voice UX is about **what you don't force callers to say** — private DTMF PINs, 1-tap `1#` confirmation, and live visual cards make phone calls dramatically faster and safer than audio-only bots.
- Treating Twilio's `config-updated` and `speaker-events` streams as first-class observability turns live voice debugging from guesswork into deterministic engineering.

### What's next
- Connect live PMS / smart-lock webhooks (August/Yale/Schlage APIs) and real hospitality inventory providers.
- Add Twilio Verify SMS / WhatsApp confirmation passes and Twilio Conversation Intelligence post-call QA scoring.

---

## 8. Testing Instructions for Judges *(Paste into Testing Instructions / Phone Number Field)*
- **Live Browser Call (Instant WebRTC — No Login Needed):** Open `https://stay-rescue.onrender.com` (note: free Render tier may take ~30–45s to wake on first load), allow microphone access, and click **CALL STAYRESCUE CONCIERGE**.
- **Demo Guest PIN:** Punch **`4821#`** on the on-screen DTMF keypad (or say `"4821"`).
- **Try Live Features:**
  - Interrupt mid-sentence: *"Wait—skip Mission, I need 2 beds with free parking under $240!"* (watch stay cards filter live)
  - Zero-hold warm transfers: say *"Transfer me to Marcus in Dispatch"* (or punch **`*1#`**) or *"Connect me to Elena in Trust and Safety"* (or punch **`*2#`**)
  - Instant confirmation: say *"Book option 1"* or punch **`1#`** on the keypad
- **No Mic? Text Protocol Simulator + Live Twilio Telemetry:** Click **`⚙ Judge Tools`** in the top-right corner to inspect live Conversation Relay events (`configUpdated`, `pin_verified`, `warm_transfer`, `booking_confirmed`) or run the WebSocket Protocol Simulator. *(Direct PSTN dial-in & outbound calling are also built in once a Twilio phone number is attached.)*

---

## 9. Quick <2:30 YouTube Recording Script *(Record with QuickTime / OBS + Mic)*
- **0:00–0:15 (LIVE CALL IMMEDIATELY):** Start already on `https://stay-rescue.onrender.com` (warm it up first!). Select **Smart-Lock Lockout (Seattle)** and click **CALL STAYRESCUE CONCIERGE**. Chloe answers live with zero hold music!
- **0:15–0:50 (PRIVATE DTMF PIN + ZERO-HOLD BRITISH DISPATCH TRANSFER):** Punch **`4821#`** privately on the keypad (green `✓ PIN VERIFIED` badge pops!). Say *"Check my lock and patch in Marcus in Dispatch."* Hear the 0.75s chime and **Marcus (`en-GB`)** pick up with full shared handoff notes — zero hold music!
- **0:50–1:40 (BARGE-IN FILTERING + INSTANT `$0` REBOOKING):** Click **Last-Minute Host Cancellation (SF)** (or interrupt right on the same call): *"Actually skip the lock—find me 2 beds with free parking under $240!"* Watch the live stay list filter in real time, then press **`1#`** → confirmation chime → emerald **Confirmation Pass** with instant door code!
- **1:40–2:15 (TWILIO ARCHITECTURE & LIVE TELEMETRY):** Pop open **`⚙ Judge Tools`** to show live `configUpdated` (en-GB / en-US voice swaps), `pin_verified`, `stays_filtered`, and `booking_confirmed` events, then flash `architecture.png` for 5 seconds.
- **2:15–2:30 (CLOSE):** Show `https://stay-rescue.onrender.com` and `https://github.com/GiMoney/stay-rescue`. Upload to YouTube as **Public**!
