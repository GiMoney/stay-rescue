(() => {
  "use strict";

  function getOrCreateGuestKey() {
    const storageKey = "stayrescue_guest_key_v1";
    try {
      const existing = window.localStorage.getItem(storageKey);
      if (existing && /^[a-zA-Z0-9_-]{6,48}$/.test(existing)) return existing;
      const rand =
        window.crypto && typeof window.crypto.randomUUID === "function"
          ? window.crypto.randomUUID().replace(/-/g, "").slice(0, 10)
          : Math.random().toString(36).slice(2, 12);
      const created = `guest_${rand}`;
      window.localStorage.setItem(storageKey, created);
      return created;
    } catch {
      return `guest_${Math.random().toString(36).slice(2, 12)}`;
    }
  }

  const GUEST_KEY = getOrCreateGuestKey();
  const el = (id) => document.getElementById(id);

  let bootstrap = null;
  let guestState = null;
  let selectedScenarioId = "lockout";
  let guideDismissed = false;

  // WebRTC Voice SDK
  let twilioDevice = null;
  let activeCall = null;
  let isConnectingCall = false;
  let muted = false;

  // Protocol Simulator
  let simWs = null;
  let simSessionId = null;
  let simConnected = false;

  // Waveform & Auditions
  let waveTimer = null;
  let waveMode = "idle";
  let auditionAudio = null;
  let activeAuditionId = null;
  let dtmfDisplay = "";
  let dtmfDisplayTimer = null;

  function esc(str) {
    return String(str ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  }

  function showToast(text, tone = "emerald", ms = 5500) {
    const t = el("toastBanner");
    t.textContent = text;
    t.className = `toast-banner ${tone}`;
    t.classList.remove("hidden");
    if (ms > 0) {
      window.clearTimeout(t._timer);
      t._timer = window.setTimeout(() => t.classList.add("hidden"), ms);
    }
  }

  function initWaveBars() {
    const wrap = el("waveBars");
    wrap.innerHTML = "";
    for (let i = 0; i < 24; i += 1) {
      const s = document.createElement("span");
      s.className = "wave-bar";
      wrap.appendChild(s);
    }
    if (waveTimer) clearInterval(waveTimer);
    waveTimer = setInterval(() => {
      wrap.querySelectorAll(".wave-bar").forEach((bar, i) => {
        if (waveMode === "idle") {
          bar.style.height = `${activeCall || simConnected ? 8 + (i % 3) * 2 : 6}px`;
        } else {
          bar.style.height = `${8 + Math.floor(Math.random() * 34)}px`;
        }
      });
    }, 115);
  }

  function setWave(mode, caption) {
    waveMode = mode;
    const box = el("waveBox");
    box.classList.remove("agent", "client", "sfx");
    if (mode !== "idle") box.classList.add(mode);
    if (caption) el("activityLabel").textContent = caption;
  }

  function setGuideVisible(show) {
    el("quickGuide").classList.toggle("hidden", !show);
    el("toggleGuideBtn").textContent = show ? "✕ Hide Guide" : "? How It Works";
  }

  function renderScenarioTabs() {
    if (!bootstrap) return;
    const wrap = el("scenarioTabs");
    wrap.innerHTML = bootstrap.scenarios
      .map(
        (s) => `
      <button class="scenario-btn ${s.id === selectedScenarioId ? "active" : ""}" data-scenario="${esc(s.id)}" aria-pressed="${s.id === selectedScenarioId ? "true" : "false"}" type="button">
        <span class="scenario-btn-badge">${esc(s.badge)}</span>
        <span class="scenario-btn-title">${esc(s.title)}</span>
      </button>`,
      )
      .join("");
    wrap.querySelectorAll(".scenario-btn").forEach((btn) => {
      btn.addEventListener("click", () => void switchScenario(btn.dataset.scenario));
    });
  }

  function renderAuditions() {
    if (!bootstrap) return;
    const wrap = el("auditionList");
    wrap.innerHTML = bootstrap.specialists
      .map((s) => {
        const tag = s.ttsLanguage === "en-GB" ? "UK Ops" : s.specialistId === "elena" ? "Safety" : "Concierge";
        return `<button class="audition-btn" data-id="${esc(s.specialistId)}" data-url="${esc(s.previewUrl)}" type="button" title="${esc(s.actorLabel)}">▶ ${esc(s.name.split(" ")[0])} (${tag})</button>`;
      })
      .join("");
    wrap.querySelectorAll(".audition-btn").forEach((btn) => {
      btn.addEventListener("click", () => toggleAudition(btn.dataset.id, btn.dataset.url));
    });
  }

  function stopAudition() {
    if (auditionAudio) {
      auditionAudio.pause();
      auditionAudio.currentTime = 0;
      auditionAudio = null;
    }
    activeAuditionId = null;
    document.querySelectorAll(".audition-btn").forEach((b) => b.classList.remove("playing"));
  }

  function toggleAudition(id, url) {
    if (activeAuditionId === id) {
      stopAudition();
      return;
    }
    stopAudition();
    activeAuditionId = id;
    const btn = document.querySelector(`.audition-btn[data-id="${id}"]`);
    if (btn) btn.classList.add("playing");
    auditionAudio = new Audio(url);
    auditionAudio.addEventListener("ended", stopAudition);
    auditionAudio.addEventListener("error", stopAudition);
    void auditionAudio.play().catch(stopAudition);
  }

  function updateObjectiveAndSpotlights(state) {
    const inc = state.activeIncident;
    const isLive = Boolean(activeCall || simConnected);

    const objBar = el("objectiveBar");
    const badge = el("objectiveBadge");
    const headline = el("objectiveHeadline");
    const detail = el("objectiveDetail");

    const keypadCard = el("keypadCard");
    const keypadSpot = el("keypadSpotBadge");
    const lockCard = el("smartLockCard");
    const lockSpot = el("lockSpotBadge");
    const staysCard = el("staysCard");
    const staysSpot = el("staysSpotBadge");
    const heroBtn = el("primaryCallBtn");

    objBar.className = "objective-bar";
    [keypadCard, lockCard, staysCard].forEach((n) => n.classList.remove("spot-amber", "spot-sky"));
    [keypadSpot, lockSpot, staysSpot].forEach((n) => n.classList.add("hidden"));
    heroBtn.classList.remove("beacon");

    if (isLive) setGuideVisible(false);
    else if (!guideDismissed && state.transcript.length === 0) setGuideVisible(true);

    if (inc.status === "resolved") {
      objBar.classList.add("tone-resolved");
      badge.textContent = "✓ RESOLVED";
      headline.textContent = inc.resolutionSummary || "Crisis resolved with zero hold music!";
      detail.textContent = "Try another 2 AM crisis scenario above to test smart-lock dispatch, barge-in filtering, or Trust & Safety transfers.";
      return;
    }

    if (!isLive) {
      objBar.classList.add("tone-standby");
      badge.textContent = "STEP 1 · START CALL";
      headline.textContent = "Tap CALL STAYRESCUE CONCIERGE to open a live zero-hold Twilio voice call.";
      detail.textContent = `Demo Guest PIN is ${bootstrap?.demoGuestPin || "4821"}# — no login or hold music required.`;
      heroBtn.classList.add("beacon");
      return;
    }

    if (!inc.pinVerified) {
      objBar.classList.add("tone-pin");
      badge.textContent = "STEP 2 · PRIVATE PIN";
      headline.textContent = `Punch ${inc.expectedPin}# on the glowing keypad to verify privately — or start talking right away!`;
      detail.textContent = "DTMF PIN entry keeps sensitive codes off public audio while unlocking lock resets, lockboxes, and instant rebooking.";
      keypadCard.classList.add("spot-amber");
      keypadSpot.textContent = `🔐 PUNCH ${inc.expectedPin}#`;
      keypadSpot.classList.remove("hidden");
      return;
    }

    objBar.classList.add("tone-active");
    if (inc.scenarioId === "lockout" && inc.smartLock && inc.activeSpecialist === "chloe") {
      badge.textContent = "STEP 3 · RESOLVE OR TRANSFER";
      headline.textContent = 'Ask to "Check my smart lock", "Transfer me to Marcus in Dispatch", or interrupt to rebook nearby!';
      detail.textContent = "Or press *1# for Marcus (British Locksmith Ops) or 1# to rebook the top stay instantly.";
      lockCard.classList.add("spot-sky");
      lockSpot.classList.remove("hidden");
    } else if (inc.activeSpecialist === "marcus") {
      badge.textContent = "🇬🇧 DISPATCH LIVE · ZERO HOLD";
      headline.textContent = 'Ask Marcus for the "backup lockbox code" or "dispatch a locksmith" — notice his en-GB voice swap!';
      detail.textContent = "He already has Chloe's full case context—zero repeating yourself.";
      lockCard.classList.add("spot-sky");
      lockSpot.textContent = "🇬🇧 MARCUS OPS ACTIVE";
      lockSpot.classList.remove("hidden");
    } else if (inc.activeSpecialist === "elena") {
      badge.textContent = "🛡 TRUST & SAFETY · $150 UPGRADE";
      headline.textContent = "Elena unlocked $150 StayCover credit! Pick any verified Superhost stay below by voice or press 1# / 2#.";
      detail.textContent = "Say preferences like '2 beds with free parking' to filter the cards live.";
      staysCard.classList.add("spot-sky");
      staysSpot.textContent = "✨ SAY STAY OR PRESS 1#";
      staysSpot.classList.remove("hidden");
    } else {
      badge.textContent = "STEP 3 · FILTER & BOOK LIVE";
      headline.textContent = 'Speak filters naturally ("2 beds, free parking, under $250, skip Mission") — then press 1# or say "Book option 1"!';
      detail.textContent = "Interrupt anytime mid-sentence—your live stays list re-ranks immediately.";
      staysCard.classList.add("spot-sky");
      staysSpot.classList.remove("hidden");
    }
  }

  function renderGuestState(state) {
    guestState = state;
    const inc = state.activeIncident;
    if (!inc || !bootstrap) return;

    selectedScenarioId = inc.scenarioId;
    renderScenarioTabs();

    const spec =
      bootstrap.specialists.find((s) => s.specialistId === inc.activeSpecialist) ||
      bootstrap.specialists[0];

    document.body.classList.remove("mode-standby", "mode-live", "mode-resolved");
    if (inc.status === "resolved") document.body.classList.add("mode-resolved");
    else if (activeCall || simConnected) document.body.classList.add("mode-live");
    else document.body.classList.add("mode-standby");

    const statusPill = el("callStatusPill");
    if (inc.status === "resolved") {
      statusPill.textContent = "✓ CASE RESOLVED · ZERO HOLD";
    } else if (activeCall || simConnected) {
      statusPill.textContent = `LIVE · ${spec.name.toUpperCase()} (${spec.ttsLanguage})`;
    } else {
      statusPill.textContent = "READY · ZERO HOLD MUSIC";
    }

    // Specialist Card
    const initials = spec.name
      .split(" ")
      .map((w) => w[0])
      .join("")
      .slice(0, 2);
    const av = el("specialistAvatar");
    av.textContent = initials;
    av.className = `avatar-ring spec-${spec.specialistId}`;
    el("specialistDept").textContent = spec.department;
    el("specialistName").textContent = spec.name;
    el("specialistRole").textContent = spec.role;
    el("activeLangChip").textContent = inc.activeLanguage;
    el("activeActorChip").textContent = spec.actorLabel;

    // Trip Card
    const r = inc.reservation;
    el("caseNumberLabel").textContent = `CASE ${inc.caseNumber} · ${r.city.toUpperCase()} · ${r.checkInTime}`;
    el("originalPropName").textContent = r.propertyName;
    el("originalPropMeta").textContent = `${r.neighborhood} · ${r.nights} nights · $${r.totalPaidUsd} paid (Conf ${r.confirmationCode})`;
    el("issueSummaryStrip").textContent = `Reported issue: ${r.issueSummary}${inc.listingFlagged ? " · 🚩 Listing flagged by Trust & Safety" : ""}`;

    const pinBadge = el("pinStatusBadge");
    if (inc.pinVerified) {
      pinBadge.textContent = "✓ PIN VERIFIED PRIVATELY";
      pinBadge.className = "pin-badge verified";
    } else {
      pinBadge.textContent = `🔒 PIN REQUIRED (${inc.expectedPin}#)`;
      pinBadge.className = "pin-badge locked";
    }

    const creditBadge = el("creditBadge");
    if (inc.stayCoverCreditUsd > 0) {
      creditBadge.textContent = `✦ $${inc.stayCoverCreditUsd} StayCover Applied`;
      creditBadge.classList.remove("hidden");
    } else {
      creditBadge.classList.add("hidden");
    }

    // Shared Handoff Context
    const handoffBox = el("handoffBox");
    if (inc.handoffNotes && inc.handoffNotes.length > 0) {
      handoffBox.classList.remove("hidden");
      el("handoffNotesList").innerHTML = inc.handoffNotes
        .map((n) => `<li>${esc(n)}</li>`)
        .join("");
    } else {
      handoffBox.classList.add("hidden");
    }

    // Smart Lock Card
    const lockCard = el("smartLockCard");
    if (inc.smartLock) {
      lockCard.classList.remove("hidden");
      el("lockDeviceModel").textContent = inc.smartLock.deviceModel;
      const lp = el("lockStatusPill");
      if (inc.smartLock.status === "unlocked") {
        lp.textContent = "BACKUP UNLOCKED";
        lp.className = "lock-status-pill unlocked";
      } else {
        lp.textContent = inc.smartLock.errorCode || inc.smartLock.status.toUpperCase();
        lp.className = "lock-status-pill error";
      }
      el("lockBattery").textContent = `${inc.smartLock.batteryPct}%`;
      el("lockBridge").textContent = inc.smartLock.bridgeOnline ? "ONLINE" : "OFFLINE";
      el("lockBackupCode").textContent = inc.smartLock.backupLockboxCode
        ? `${inc.smartLock.backupLockboxCode}`
        : "LOCKED";
      el("lockDiagnosticNote").textContent = inc.smartLock.lastDiagnosticNote;
    } else {
      lockCard.classList.add("hidden");
    }

    // Resolution Confirmation Pass
    const resCard = el("resolutionCard");
    if (inc.status === "resolved") {
      resCard.classList.remove("hidden");
      if (inc.confirmedReplacement) {
        const b = inc.confirmedReplacement;
        el("resolutionTitle").textContent = `Confirmed: ${b.propertyName}`;
        el("resolutionCopy").textContent = `${b.addressHint} · Full $${b.originalRefundUsd} refund + $${b.stayCoverCreditUsd} StayCover credit applied.`;
        el("resolutionPassGrid").innerHTML = `
          <div class="pass-tile"><span>CONFIRMATION</span><strong>${esc(b.confirmationCode)}</strong></div>
          <div class="pass-tile"><span>INSTANT DOOR CODE</span><strong>${esc(b.instantDoorCode)}</strong></div>
          <div class="pass-tile"><span>STAYCOVER CREDIT</span><strong>$${b.stayCoverCreditUsd}</strong></div>
          <div class="pass-tile"><span>YOUR NET DUE</span><strong>$${b.guestNetDueUsd}</strong></div>
        `;
      } else if (inc.locksmithDispatch) {
        const l = inc.locksmithDispatch;
        el("resolutionTitle").textContent = `Locksmith En Route (${l.etaMinutes} min)`;
        el("resolutionCopy").textContent = `${l.technicianName} dispatched to ${r.propertyName}. 100% covered by host.`;
        el("resolutionPassGrid").innerHTML = `
          <div class="pass-tile"><span>DISPATCH TICKET</span><strong>${esc(l.ticketId)}</strong></div>
          <div class="pass-tile"><span>ETA</span><strong>${l.etaMinutes} minutes</strong></div>
          <div class="pass-tile"><span>GUEST COST</span><strong>$0 (Host Covered)</strong></div>
          <div class="pass-tile"><span>STAYCOVER BONUS</span><strong>$${inc.stayCoverCreditUsd}</strong></div>
        `;
      } else if (inc.smartLock?.backupLockboxCode) {
        el("resolutionTitle").textContent = `Backup Lockbox Unlocked: ${inc.smartLock.backupLockboxCode}`;
        el("resolutionCopy").textContent = inc.smartLock.backupLockboxLocation;
        el("resolutionPassGrid").innerHTML = `
          <div class="pass-tile"><span>LOCKBOX CODE</span><strong>${esc(inc.smartLock.backupLockboxCode)}</strong></div>
          <div class="pass-tile"><span>COURTESY CREDIT</span><strong>$${inc.stayCoverCreditUsd}</strong></div>
        `;
      }
    } else {
      resCard.classList.add("hidden");
    }

    // Active Voice Filters + Live Matched Stays
    const f = inc.filters;
    const pills = [];
    if (f.maxPriceUsd) pills.push(`Max $${f.maxPriceUsd}/nt`);
    if (f.minBeds) pills.push(`${f.minBeds}+ Beds`);
    if (f.requireParking) pills.push("Free Parking");
    if (f.requireSelfCheckIn) pills.push("Self Check-In");
    if (f.requirePets) pills.push("Pet-Friendly");
    if (f.excludeNeighborhood) pills.push(`Skip ${f.excludeNeighborhood}`);
    if (f.preferNeighborhood) pills.push(`Near ${f.preferNeighborhood}`);
    el("activeFilterPills").innerHTML = pills
      .map((p) => `<span class="filter-pill">${esc(p)}</span>`)
      .join("");

    el("staysHeading").textContent = `Available Tonight in ${r.city}`;
    el("staysCountChip").textContent = `${inc.matchedStays.length} match${inc.matchedStays.length === 1 ? "" : "es"}`;

    const effectiveCredit = Math.max(inc.stayCoverCreditUsd, 75);
    const staysWrap = el("staysList");
    if (inc.matchedStays.length === 0) {
      staysWrap.innerHTML = `<div class="small muted">No listings match every filter—tell the concierge to widen price or neighborhood.</div>`;
    } else {
      staysWrap.innerHTML = inc.matchedStays
        .map((s) => {
          const newTotal = s.nightlyRateUsd * r.nights;
          const netDue = Math.max(0, newTotal - r.totalPaidUsd - effectiveCredit);
          const isBooked = inc.confirmedReplacement?.stayId === s.id;
          return `
            <div class="stay-row ${isBooked ? "booked" : ""}">
              <div>
                <div class="stay-name">
                  <span class="stay-num">${s.optionNumber}</span>
                  ${esc(s.name)} ${s.superhost ? "★" : ""}
                </div>
                <div class="stay-sub">
                  ${esc(s.neighborhood)} · ${s.distanceMinutes} min away · ${s.beds} bed${s.beds > 1 ? "s" : ""} · ${s.hasParking ? "Free parking" : "Street parking"} · ${s.rating}★
                </div>
                <div class="stay-sub">${esc(s.highlights)}</div>
              </div>
              <div class="stay-price">
                <strong>$${s.nightlyRateUsd}/nt</strong>
                <span class="stay-net">${isBooked ? "✓ CONFIRMED" : netDue === 0 ? "$0 net w/ StayCover" : `$${netDue} net diff`}</span>
              </div>
            </div>`;
        })
        .join("");
    }

    // Persistent Guest SQLite Memory
    el("guestMemoryStats").textContent = `${state.resolvedCount} past rescue${state.resolvedCount === 1 ? "" : "s"} · ${state.callCount} call${state.callCount === 1 ? "" : "s"}`;
    const prefsWrap = el("savedPrefsList");
    if (state.savedPreferences && state.savedPreferences.length > 0) {
      prefsWrap.innerHTML = state.savedPreferences
        .map((p) => `<span class="pref-chip">✓ ${esc(p)}</span>`)
        .join("");
    } else {
      prefsWrap.innerHTML = `<span class="small muted">Speak preferences like "free parking" or "self check-in" — StayRescue remembers them across calls.</span>`;
    }

    // Live Transcript
    const log = el("transcriptScroll");
    if (!state.transcript || state.transcript.length === 0) {
      log.innerHTML = `
        <div class="empty-chat">
          <strong>Try saying naturally once connected:</strong>
          <ul>
            <li><em>"Check my smart lock error 402"</em></li>
            <li><em>"Transfer me to Marcus in Dispatch for the backup lockbox"</em></li>
            <li><em>"Wait—skip Mission, I need 2 beds with free parking under $250"</em></li>
            <li><em>"Book option 1!"</em></li>
          </ul>
        </div>`;
    } else {
      log.innerHTML = state.transcript
        .map((t) => {
          const isUser = t.role === "user";
          const cls = isUser ? "user" : `spec-${esc(t.specialistId)}`;
          const who = isUser ? "YOU · GUEST" : `${t.specialistName.toUpperCase()} · ${t.language || "en-US"}`;
          return `
            <div class="msg-bubble ${cls}">
              <div class="msg-meta"><span>${esc(who)}</span><span>${t.interrupted ? "INTERRUPTED" : ""}</span></div>
              <div>${esc(t.content)}</div>
            </div>`;
        })
        .join("");
      log.scrollTop = log.scrollHeight;
    }

    updateObjectiveAndSpotlights(state);
  }

  function prependTelemetry(ev) {
    const log = el("telemetryLog");
    const row = document.createElement("div");
    row.className = `tele-row kind-${ev.kind}`;
    const lat = ev.latencyMs ? ` (${ev.latencyMs}ms)` : "";
    row.innerHTML = `<span class="tele-kind">${esc(ev.kind.toUpperCase())}</span>${esc(ev.summary)}${esc(lat)}`;
    log.prepend(row);
    while (log.children.length > 50) log.removeChild(log.lastChild);

    if (ev.latencyMs) el("latencyLabel").textContent = `LLM ${ev.latencyMs}ms`;

    if (ev.kind === "pin_verified") showToast(`✓ ${ev.summary}`, "emerald", 5000);
    else if (ev.kind === "warm_transfer") showToast(`✦ ${ev.summary}`, "amber", 6500);
    else if (ev.kind === "booking_confirmed") showToast(`🎉 ${ev.summary}`, "emerald", 8000);
    else if (ev.kind === "twilio_info" && ev.meta?.name) {
      const n = ev.meta.name;
      const v = ev.meta.value;
      if (n === "agentSpeaking") {
        setWave(v === "on" ? "agent" : "idle", v === "on" ? "CONCIERGE SPEAKING (ELEVENLABS v4)" : "LISTENING · SPEAK OR USE KEYPAD");
      } else if (n === "clientSpeaking") {
        setWave(v === "on" ? "client" : "idle", v === "on" ? "YOU ARE SPEAKING (DEEPGRAM NOVA-3)" : "LISTENING · SPEAK OR USE KEYPAD");
      } else if (n === "mediaPlaying") {
        setWave(v === "on" ? "sfx" : "idle", v === "on" ? "PLAYING CONCIERGE AUDIO CUE" : "LISTENING · SPEAK OR USE KEYPAD");
      }
    }
  }

  function updateCallBtn() {
    const btn = el("primaryCallBtn");
    const lbl = el("primaryCallLabel");
    const mute = el("muteBtn");
    if (activeCall) {
      btn.classList.add("hangup");
      lbl.textContent = "END CALL";
      mute.classList.remove("hidden");
      el("connModeLabel").textContent = "Twilio WebRTC · Live";
    } else if (simConnected) {
      btn.classList.remove("hangup");
      lbl.textContent = "SWITCH TO LIVE WEBRTC VOICE";
      mute.classList.add("hidden");
      el("connModeLabel").textContent = "Judge Text Simulator";
    } else {
      btn.classList.remove("hangup");
      lbl.textContent = "CALL STAYRESCUE CONCIERGE";
      mute.classList.add("hidden");
      el("connModeLabel").textContent = bootstrap?.twilio?.webrtcConfigured
        ? "Twilio WebRTC Ready"
        : "Simulator Mode";
    }
  }

  async function toggleCall() {
    stopAudition();
    if (isConnectingCall) return;
    if (activeCall) {
      activeCall.disconnect();
      return;
    }

    if (!bootstrap?.twilio?.webrtcConfigured || typeof window.Twilio?.Device !== "function") {
      showToast("Twilio WebRTC is not configured yet—opening Protocol Simulator.", "amber");
      el("judgeDrawer").classList.remove("hidden");
      connectSim(false);
      return;
    }

    if (simConnected) disconnectSim();

    isConnectingCall = true;
    el("primaryCallBtn").disabled = true;
    try {
      setWave("sfx", "CONNECTING STAYRESCUE CONCIERGE...");
      el("primaryCallLabel").textContent = "CONNECTING...";
      const res = await fetch("/api/voice-token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identity: GUEST_KEY }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Voice token error");

      if (!twilioDevice) {
        twilioDevice = new window.Twilio.Device(data.token, {
          codecPreferences: ["opus", "pcmu"],
          logLevel: 2,
        });
      } else {
        twilioDevice.updateToken(data.token);
      }

      const call = await twilioDevice.connect({
        params: {
          callerKey: GUEST_KEY,
          entryMode: "webrtc",
          scenarioId: selectedScenarioId,
        },
      });
      activeCall = call;
      muted = false;
      el("muteBtn").textContent = "Mute";
      updateCallBtn();

      call.on("accept", () => {
        setWave("agent", "CONNECTED · CHLOE RIVERA (ELEVENLABS v4)");
        showToast("✦ Connected to StayRescue — zero hold music!", "emerald", 4500);
        if (guestState) renderGuestState(guestState);
      });
      call.on("disconnect", () => {
        activeCall = null;
        muted = false;
        setWave("idle", "CALL ENDED · TAP CALL TO START AGAIN");
        updateCallBtn();
        if (guestState) renderGuestState(guestState);
      });
      call.on("error", (err) => {
        activeCall = null;
        setWave("idle", "CALL ERROR");
        showToast(`Twilio WebRTC error: ${err?.message || err}`, "coral", 6500);
        updateCallBtn();
      });
    } catch (err) {
      setWave("idle", "UNABLE TO CONNECT");
      showToast(err instanceof Error ? err.message : String(err), "coral", 6500);
      updateCallBtn();
    } finally {
      isConnectingCall = false;
      el("primaryCallBtn").disabled = false;
    }
  }

  function sendDigit(digit) {
    if (digit === "#") dtmfDisplay = `${dtmfDisplay}#`;
    else dtmfDisplay = `${dtmfDisplay}${digit}`.slice(-5);
    el("keypadLcd").textContent = dtmfDisplay || "PIN: 4821#";
    window.clearTimeout(dtmfDisplayTimer);
    dtmfDisplayTimer = window.setTimeout(() => {
      dtmfDisplay = "";
      el("keypadLcd").textContent = guestState?.activeIncident?.pinVerified
        ? "OPT: 1# / *1#"
        : "PIN: 4821#";
    }, 2400);

    if (activeCall) {
      activeCall.sendDigits(digit);
      return;
    }
    if (simConnected && simWs && simWs.readyState === WebSocket.OPEN) {
      simWs.send(JSON.stringify({ type: "dtmf", digit }));
      return;
    }
    showToast("Start a call first to send live DTMF tones!", "amber", 3500);
  }

  async function switchScenario(scenarioId) {
    selectedScenarioId = scenarioId;
    if (activeCall) activeCall.disconnect();
    if (simConnected) disconnectSim();
    try {
      const res = await fetch("/api/incident/new", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ callerKey: GUEST_KEY, scenarioId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      if (data.guestState) {
        renderGuestState(data.guestState);
        showToast(`Loaded scenario: ${data.guestState.activeIncident.reservation.propertyName}`, "emerald", 3500);
      }
    } catch (err) {
      showToast(`Failed to switch scenario: ${err instanceof Error ? err.message : String(err)}`, "coral", 5000);
    }
  }

  function connectSim(isReconnect = false) {
    if (simWs && simWs.readyState === WebSocket.OPEN) simWs.close();
    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(`${proto}//${window.location.host}/ws/simulator`);
    simWs = ws;
    if (!isReconnect || !simSessionId) simSessionId = `sim_${Date.now()}`;

    ws.addEventListener("open", () => {
      simConnected = true;
      el("simConnectBtn").textContent = "Disconnect Simulator";
      el("simTextInput").disabled = false;
      el("simSendBtn").disabled = false;
      el("simInterruptBtn").disabled = false;
      el("simReconnectBtn").disabled = false;
      updateCallBtn();
      ws.send(
        JSON.stringify({
          type: "setup",
          sessionId: simSessionId,
          callSid: `CA_SIM_${Date.now()}`,
          from: GUEST_KEY,
          to: "+10000000000",
          direction: "inbound",
          connectionType: isReconnect ? "reconnect" : "initial",
          reconnectAttempt: isReconnect ? 1 : 0,
          customParameters: {
            callerKey: GUEST_KEY,
            entryMode: "simulator",
            scenarioId: selectedScenarioId,
          },
        }),
      );
    });

    ws.addEventListener("message", (evt) => {
      let m;
      try { m = JSON.parse(evt.data); } catch { return; }
      if (m.type === "play" && m.source) {
        const a = new Audio(m.source);
        a.volume = 0.65;
        void a.play().catch(() => {});
      }
    });

    ws.addEventListener("close", () => {
      simConnected = false;
      el("simConnectBtn").textContent = "Connect Simulator";
      el("simTextInput").disabled = true;
      el("simSendBtn").disabled = true;
      el("simInterruptBtn").disabled = true;
      el("simReconnectBtn").disabled = true;
      updateCallBtn();
    });
  }

  function disconnectSim() {
    if (simWs) { simWs.close(); simWs = null; }
    simConnected = false;
    updateCallBtn();
  }

  async function triggerOutbound() {
    const to = el("outboundPhoneInput").value.trim();
    const pin = el("outboundPinInput").value.trim();
    const st = el("outboundStatus");
    if (!to) { st.textContent = "Enter an E.164 phone number (+1...)."; return; }
    st.textContent = "Placing outbound Twilio call...";
    try {
      const r = await fetch("/api/outbound-call", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ to, pin, scenarioId: selectedScenarioId }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "Outbound failed");
      st.textContent = `Ringing! CallSid ${d.callSid} (${d.remainingToday} left today)`;
    } catch (err) {
      st.textContent = err instanceof Error ? err.message : String(err);
    }
  }

  function connectSse() {
    const es = new EventSource(`/api/events?callerKey=${encodeURIComponent(GUEST_KEY)}`);
    es.addEventListener("hello", () => { el("sseStatusLabel").textContent = "SSE: Live"; });
    es.addEventListener("guest_state", (evt) => {
      try {
        renderGuestState(JSON.parse(evt.data));
      } catch (err) {
        console.error("StayRescue SSE guest_state error:", err);
      }
    });
    es.addEventListener("telemetry", (evt) => {
      try {
        prependTelemetry(JSON.parse(evt.data));
      } catch (err) {
        console.error("StayRescue SSE telemetry error:", err);
      }
    });
    es.onerror = () => { el("sseStatusLabel").textContent = "SSE: Reconnecting..."; };
  }

  function bindEvents() {
    el("primaryCallBtn").addEventListener("click", () => void toggleCall());
    el("guideStartBtn").addEventListener("click", () => {
      guideDismissed = true;
      setGuideVisible(false);
      void toggleCall();
    });
    el("dismissGuideBtn").addEventListener("click", () => {
      guideDismissed = true;
      setGuideVisible(false);
    });
    el("toggleGuideBtn").addEventListener("click", () => {
      const hidden = el("quickGuide").classList.contains("hidden");
      guideDismissed = !hidden;
      setGuideVisible(hidden);
    });
    el("muteBtn").addEventListener("click", () => {
      if (!activeCall) return;
      muted = !muted;
      activeCall.mute(muted);
      el("muteBtn").textContent = muted ? "Unmute" : "Mute";
    });
    el("resetCaseBtn").addEventListener("click", () => void switchScenario(selectedScenarioId));

    el("keypadGrid").querySelectorAll(".key-btn").forEach((b) => {
      b.addEventListener("click", () => sendDigit(b.dataset.digit));
    });

    el("openJudgeDrawerBtn").addEventListener("click", () => el("judgeDrawer").classList.remove("hidden"));
    el("closeJudgeDrawerBtn").addEventListener("click", () => el("judgeDrawer").classList.add("hidden"));
    window.addEventListener("keydown", (evt) => {
      if (evt.key === "Escape" && !el("judgeDrawer").classList.contains("hidden")) {
        el("judgeDrawer").classList.add("hidden");
      }
    });
    el("outboundCallBtn").addEventListener("click", () => void triggerOutbound());
    el("simConnectBtn").addEventListener("click", () => (simConnected ? disconnectSim() : connectSim(false)));
    el("simInterruptBtn").addEventListener("click", () => {
      if (!simConnected || !simWs) return;
      simWs.send(JSON.stringify({ type: "interrupt", utteranceUntilInterrupt: "Let me check that", durationUntilInterruptMs: 850 }));
    });
    el("simReconnectBtn").addEventListener("click", () => { if (simSessionId) connectSim(true); });
    el("simForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const inp = el("simTextInput");
      const val = inp.value.trim();
      if (!val || !simConnected || !simWs) return;
      simWs.send(JSON.stringify({ type: "prompt", voicePrompt: val, lang: "en-US", last: true }));
      inp.value = "";
    });
    el("wipeGuestBtn").addEventListener("click", async () => {
      try {
        const r = await fetch("/api/incident/wipe", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ callerKey: GUEST_KEY }),
        });
        const d = await r.json();
        if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
        if (d.guestState) {
          renderGuestState(d.guestState);
          showToast("Guest memory cleared.", "amber", 3000);
        }
      } catch (err) {
        showToast(`Reset failed: ${err instanceof Error ? err.message : String(err)}`, "coral", 5000);
      }
    });
  }

  async function init() {
    initWaveBars();
    bindEvents();
    const res = await fetch(`/api/bootstrap?callerKey=${encodeURIComponent(GUEST_KEY)}`);
    if (!res.ok) throw new Error(`Bootstrap failed (HTTP ${res.status})`);
    bootstrap = await res.json();

    renderAuditions();
    renderGuestState(bootstrap.guestState);
    updateCallBtn();

    el("stackPills").innerHTML = [
      `LLM: ${bootstrap.llm.provider} (${bootstrap.llm.model})`,
      `TTS: ${bootstrap.ttsProvider} v4`,
      `STT: Deepgram nova-3-general`,
      `WebRTC: ${bootstrap.twilio.webrtcConfigured ? "LIVE" : "Setup Pending"}`,
    ]
      .map((p) => `<span class="stack-pill">${esc(p)}</span>`)
      .join("");

    el("pstnNotice").textContent = bootstrap.twilio.phoneNumber
      ? `Direct Dial-In: ${bootstrap.twilio.phoneNumber}`
      : "Connect live over Browser WebRTC or Simulator.";

    if (bootstrap.outboundPinRequired) el("outboundPinInput").classList.remove("hidden");
    (bootstrap.recentTelemetry || []).forEach((ev) => prependTelemetry(ev));
    connectSse();
  }

  void init().catch((err) => showToast(`Init error: ${err.message}`, "coral", 0));
})();
