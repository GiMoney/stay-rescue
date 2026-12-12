# StayRescue — Devpost Submission Kit

**Track:** Track 1 — The Voice AI Agent  
**Live Demo URL (1-Click Browser WebRTC Call + Judge Tools):** `https://stay-rescue.onrender.com`  
**Public Open-Source Repo (MIT):** `https://github.com/GiMoney/stay-rescue`

---

## Tagline
Zero-hold 2 AM hospitality check-in crisis & instant rebooking voice AI agent—combining Twilio Conversation Relay, private DTMF Guest PIN verification, live smart-lock diagnostics, barge-in search filtering, and zero-hold multi-specialist warm transfers.

---

## Project Story (Copy-Paste into Devpost)

### Inspiration
When your vacation rental's smart lock fails at 2:14 AM in the rain—or your host cancels while you're in an Uber from the airport—you don't want to navigate an IVR phone tree, listen to 45 minutes of hold music, and repeat your story to three different departments. We built **StayRescue** to prove what enterprise hospitality support (like Airbnb's iconic Twilio-powered voice stack) feels like when powered end-to-end by **Twilio Conversation Relay**.

### What It Does
**StayRescue** pairs a natural, empathetic, tool-calling Voice AI agent with a **Live Companion Trip Console (SSE)** across **3 real-world 2 AM crises**:
1. **Private DTMF Verification:** Guests punch their 4-digit Guest PIN (`4821#`) privately on their keypad—never speaking credentials aloud in an Uber or hotel lobby—to unlock smart-lock resets, backup key codes, locksmith dispatch, and instant rebooking.
2. **Real-Time Barge-In Filtering & Instant Rebooking:** Interrupt the concierge mid-sentence (*"Wait—skip Mission, I need 2 beds with free parking under $240!"*) and watch the Live Trip Console filter verified Superhost stays in real time, compute exact full refund + StayCover credit math (`$0 net out-of-pocket`), and confirm instantly via voice or `1#` DTMF with a live keypad door code (`6219#`).
3. **Zero-Hold Multi-Specialist Warm Transfers:** Need a mechanical lockbox or 14-min locksmith? Or an urgent Trust & Safety relocation? StayRescue plays a 0.75s chime and swaps voices live on the **same unbroken Twilio call** (`Chloe` `en-US` → `Marcus` `en-GB` British Operations Dispatch or `Elena` `en-US` Trust & Safety Lead) with **100% shared structured context**—zero hold music, zero repeating yourself.
4. **Cross-Call Guest Memory:** Preferences mentioned on a call (*Free parking*, *24/7 Self check-in*, *Pet-friendly*) and resolved trip history persist in SQLite so returning guests are recognized immediately.

### How We Built It with Twilio
- **Twilio Conversation Relay (2026 GA):** `ElevenLabs v4` studio specialist voices with per-sentence vocal-direction continuity, `Deepgram nova-3-general` (`en-US` + dynamic per-specialist `hints`), `dtmfDetection`, `interruptSensitivity="medium"`, `turnDetection`, `applicationReconnect="true"`, and `events="config-updated speaker-events"`.
- **Live Mid-Call `config` Voice & Accent Switching:** Pre-declares `en-US` and `en-GB` `<Language>` blocks in TwiML and sends live WebSocket `config` updates for zero-hold specialist handoffs.
- **Original Synthesized Concierge Audio (`play`):** 5 copyright-free PCM WAV cues (`/audio/handoff-chime.wav`, `/audio/lock-ping.wav`, `/audio/lock-open.wav`, `/audio/booking-confirmed.wav`, `/audio/pin-error.wav`).
- **Twilio Voice JS SDK (WebRTC) + Outbound PSTN:** Instant 1-click browser calling for judges plus guarded outbound calling to real mobile numbers inside `⚙ Judge Tools`.

---

## 2:30 YouTube Demo Video Script (Live Call in First 10 Seconds!)

- **0:00–0:15 (LIVE 2 AM CRISIS HOOK):** Show StayRescue Trip Console on **Smart-Lock Lockout (2:14 AM Seattle)**. Tap **CALL STAYRESCUE CONCIERGE**. Chloe answers immediately with zero hold music, citing your exact reservation and `ERR-402`.
- **0:15–0:45 (PRIVATE DTMF PIN + LIVE SMART-LOCK DIAGNOSTICS + ZERO-HOLD WARM TRANSFER):** Punch **`4821#`** privately on the keypad (PIN Verified badge turns green!). Say *"Check my lock and patch in Marcus in Dispatch."* Watch live telemetry ping (`14% battery`, `ERR-402`), hear the 0.75s warm-transfer chime, and hear **Marcus (`en-GB`)** pick up immediately on the exact same call with zero hold music and full shared handoff notes!
- **0:45–1:35 (BARGE-IN PIVOT TO LIVE REBOOKING — SAN FRANCISCO CANCELLATION):** Switch to **Host Cancellation (11:42 PM SF)** or interrupt Marcus: *"Actually forget the lock, it's pouring—skip Mission, find me 2 beds with free parking under $240!"* Watch the Live Trip Console filter in real time down to the exact Superhost match (`$0 net due w/ StayCover`). Press **`1#`** on the keypad → uplifting confirmation chime → live Confirmation Pass with instant door code (`6219#`) pops onto screen!
- **1:35–2:15 (TWILIO STACK INSPECTOR):** Open `⚙ Judge Tools` to show live Conversation Relay events (`pin_verified`, `stays_filtered`, `warm_transfer`, `booking_confirmed`, `config-updated`), persistent SQLite guest preferences, and architecture overview.
- **2:15–2:30 (WRAP-UP):** Close on the live demo URL and MIT GitHub repo.
