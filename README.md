# StayRescue

![StayRescue Cover](./docs/assets/cover.png)

**Zero-Hold 2 AM Hospitality Check-In Crisis & Instant Rebooking Voice AI Agent powered by Twilio Conversation Relay.**

> **Live Demo (1-Click Browser WebRTC Voice Call — No Login Required):**  
> **https://stay-rescue.onrender.com**
>
> *Built for the [Twilio Voice AI Hackathon](https://twilio.devpost.com/) — Track 1: The Voice AI Agent · Open Source (MIT)*

---

## Live Trip Console & Architecture

| Live Resolution Pass (Zero-Hold Warm Transfer + `$0` Net Rebooking) | Twilio Conversation Relay Architecture |
|---|---|
| ![StayRescue Live Resolution](./docs/assets/screenshot-live-resolution.png) | ![StayRescue Architecture](./docs/assets/architecture.png) |

---

## The Real Problem StayRescue Solves

Every traveler knows the nightmare: you land at 2 AM in pouring rain, stand outside your vacation rental, and the smart lock flashes `ERR-402` — or your host cancels 20 minutes before arrival while you're in an Uber. Calling traditional support means **45 minutes of hold music**, repeating your reservation three times across departments, and reading private codes out loud in public.

**StayRescue** turns Twilio Conversation Relay into a **zero-hold, real-action voice concierge** paired with a **Live Companion Trip Console (SSE)**:

- **Private DTMF Guest PIN Verification (`4821#`):** Punch your 4-digit Guest PIN privately on the keypad so sensitive account-unlocking credentials never go over public audio.
- **Real-Time Voice + Visual Co-Op (SSE):** Talk naturally and **interrupt mid-sentence** (*"Wait—skip Mission, I need 2 beds with free parking under $240!"*) while your companion screen filters nearby Superhost stays live and computes your exact **$0 out-of-pocket** refund + StayCover math.
- **Zero-Hold Multi-Specialist Warm Transfers (`config` Live Voice Swaps):** Seamless mid-call transfers across **3 distinct ElevenLabs v4 specialists** on **one unbroken call** — with a 0.75s luxury chime instead of hold music and **100% shared structured context** so you never repeat yourself:
  - **Chloe Rivera (`en-US`):** 24/7 Priority Travel Concierge (triage, live stay search, instant rebooking)
  - **Marcus Sterling (`en-GB`):** Smart-Lock & Locksmith Operations Dispatch (live IoT diagnostics, mechanical backup lockbox release, 14-min host-covered locksmith)
  - **Elena Vance (`en-US`):** Trust & Safety Senior Lead (unsafe listing flags, $150 StayCover Emergency Upgrade authorization)
- **9 Real Hospitality Tools + Server-Side Truth:** Live smart-lock telemetry (`diagnose_smart_lock`, `reset_smart_lock`), real multi-constraint stay search (`search_replacement_stays`), instant booking + door code generation (`book_replacement_stay`), StayCover credits (`issue_staycover_credit`), locksmith dispatch (`dispatch_locksmith`), and live warm transfers (`warm_transfer_specialist`).
- **Cross-Call SQLite Guest Memory:** Remembers your saved preferences (*Free parking*, *24/7 Self check-in*, *Pet-friendly*) and past resolved trips whenever you call back.

---

## 3 Playable 2 AM Hospitality Scenarios

1. **2:14 AM · Seattle — Smart-Lock Lockout in Rain:** Keypad shows `ERR-402` at 14% battery. Verify PIN via DTMF, run live diagnostics, warm-transfer to **Marcus (`en-GB`)** for the hidden backup lockbox (`7391`) or 14-min locksmith — OR barge in to rebook somewhere warm nearby.
2. **11:42 PM · San Francisco — Last-Minute Host Cancellation:** Host cancels while you're in an Uber from SFO. Speak multi-constraint filters, interrupt to refine them live on screen, and press **`1#`** on your keypad to confirm a **$0 net out-of-pocket** Superhost replacement with instant keypad code.
3. **1:08 AM · Austin — Unsafe Entry & Emergency Relocation:** Broken exterior latch & unlit entry. Warm-transfer with zero hold to **Elena (Trust & Safety)** to flag the listing, unlock a **$150 StayCover Emergency Upgrade**, and confirm a verified Superhost stay in seconds.

---

## Quick Start

```bash
npm install
cp .env.example .env
# Add GROQ_API_KEY (or ANTHROPIC_API_KEY / OPENAI_API_KEY / GEMINI_API_KEY) + Twilio credentials
npm run dev
```

Run automated tests, typecheck, and production build:

```bash
npm test
npm run typecheck
npm run build
```

Provision a dedicated Twilio WebRTC TwiML App automatically:

```bash
npm run setup:twilio -- --url https://your-public-domain.onrender.com
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and [docs/DEVPOST_SUBMISSION.md](docs/DEVPOST_SUBMISSION.md) for the full Twilio architecture write-up and demo video script.

## License

MIT — see [LICENSE](LICENSE).
