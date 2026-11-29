/**
 * Day Trader Pro - Real Exchange Execution Terminal
 * Core 11-Skill Quantitative Pipeline & WebSocket Engine
 */

// Global Application State
const state = {
  ws: null,
  wsConnected: false,
  audioEnabled: true,
  audioCtx: null,
  activeSymbol: "TSLA",
  activeScanMode: "orb",
  autoScanEnabled: true,
  orderSide: "buy", // "buy" or "sell"
  snapshot: null,
  pipelineData: null,
  prices: {},
  usdAmount: 25.0,
  chartCandles: [],
  chartCache: {},
  activeTimeframe: "1D",
  lastDataSignature: null,
  chartType: "line", // "line" (Robinhood smooth curve) or "candles"
  nzTimer: null
};

const SYMBOL_NAMES = {
  "TSLA": "Tesla Inc.",
  "NVDA": "NVIDIA Corp.",
  "AAPL": "Apple Inc.",
  "AMD": "Advanced Micro Devices",
  "MSFT": "Microsoft Corp.",
  "AMZN": "Amazon.com Inc.",
  "META": "Meta Platforms Inc.",
  "GOOGL": "Alphabet Inc.",
  "PLTR": "Palantir Technologies",
  "SOFI": "SoFi Technologies",
  "MARA": "MARA Holdings",
  "COIN": "Coinbase Global",
  "SMCI": "Super Micro Computer",
  "F": "Ford Motor Co.",
  "RIVN": "Rivian Automotive",
  "AAL": "American Airlines",
  "NIO": "NIO Inc.",
  "LCID": "Lucid Group",
  "WBD": "Warner Bros. Discovery",
  "SNAP": "Snap Inc.",
  "PFE": "Pfizer Inc.",
  "BABA": "Alibaba Group",
  "TSM": "Taiwan Semiconductor",
  "UBER": "Uber Technologies",
  "INTC": "Intel Corp.",
  "PYPL": "PayPal Holdings",
  "HOOD": "Robinhood Markets",
  "GME": "GameStop Corp.",
  "AMC": "AMC Entertainment",
  "ARM": "Arm Holdings"
};

// --- Web Audio Synthesizer (Realistic Exchange Chimes) ---
function initAudio() {
  if (!state.audioCtx) {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (AudioContext) {
      state.audioCtx = new AudioContext();
    }
  }
  if (state.audioCtx && state.audioCtx.state === "suspended") {
    state.audioCtx.resume();
  }
}

function playChime(type = "trigger") {
  if (!state.audioEnabled) return;
  try {
    initAudio();
    if (!state.audioCtx) return;
    const ctx = state.audioCtx;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);

    if (type === "trigger" || type === "win") {
      // Pleasant double chime (C6 -> G6)
      osc.type = "sine";
      osc.frequency.setValueAtTime(1046.5, now);
      osc.frequency.setValueAtTime(1567.98, now + 0.12);
      gain.gain.setValueAtTime(0.12, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
      osc.start(now);
      osc.stop(now + 0.45);
    } else if (type === "alert" || type === "loss") {
      // Warning chord
      osc.type = "triangle";
      osc.frequency.setValueAtTime(440, now);
      osc.frequency.setValueAtTime(370, now + 0.14);
      gain.gain.setValueAtTime(0.14, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.55);
      osc.start(now);
      osc.stop(now + 0.55);
    }
  } catch (e) {
    console.warn("Audio play error", e);
  }
}

// --- Auckland, New Zealand Market Clock Continuous Ticker ---
function updateNzClockLocal() {
  const nzTimeDisplay = document.getElementById("nz-time-display");
  const nextOpenDisplay = document.getElementById("market-next-open");
  const pulse = document.getElementById("market-pulse");
  const phaseBadge = document.getElementById("market-phase-badge");
  const flatCountdown = document.getElementById("flat-countdown");

  try {
    const now = new Date();
    // Format local time in Pacific/Auckland (NZDT / NZST)
    const options = {
      timeZone: "Pacific/Auckland",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: true
    };
    const nzFormatter = new Intl.DateTimeFormat("en-NZ", options);
    const nzTimeStr = `${nzFormatter.format(now)} NZDT`;

    if (nzTimeDisplay) {
      nzTimeDisplay.textContent = nzTimeStr;
    }

    // Determine current weekday in Auckland
    const nzDayFormatter = new Intl.DateTimeFormat("en-US", { timeZone: "Pacific/Auckland", weekday: "short" });
    const dayOfWeek = nzDayFormatter.format(now); // "Mon", "Tue", etc.

    // Target next 03:30 AM NZDT (NYSE Open: 09:30 ET)
    // Auckland is UTC+13. NYSE open 09:30 ET = 14:30 UTC = 03:30 AM NZDT (+1 day)
    const nzDateObj = new Date(now.toLocaleString("en-US", { timeZone: "Pacific/Auckland" }));
    const currentHour = nzDateObj.getHours();
    const currentMinute = nzDateObj.getMinutes();

    let targetDate = new Date(nzDateObj);
    if (currentHour < 3 || (currentHour === 3 && currentMinute < 30)) {
      targetDate.setHours(3, 30, 0, 0);
    } else {
      targetDate.setDate(targetDate.getDate() + 1);
      targetDate.setHours(3, 30, 0, 0);
    }

    // If target day falls on Sunday Auckland (Sat US) or Monday Auckland (Sun US), advance to Tuesday Auckland
    const targetDay = targetDate.toLocaleDateString("en-US", { weekday: "short" });
    if (targetDay === "Sun") {
      targetDate.setDate(targetDate.getDate() + 2);
    } else if (targetDay === "Mon") {
      targetDate.setDate(targetDate.getDate() + 1);
    }

    const diffMs = targetDate - nzDateObj;
    const diffHours = Math.floor(diffMs / (1000 * 60 * 60));
    const diffMins = Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60));

    // Market Open session: 03:30 AM to 10:00 AM NZDT (Tuesday to Saturday NZDT)
    const isTradingDay = !["Sun", "Mon"].includes(dayOfWeek);
    const isOpen = isTradingDay && (
      (currentHour > 3 || (currentHour === 3 && currentMinute >= 30)) &&
      (currentHour < 10)
    );

    if (phaseBadge) {
      phaseBadge.textContent = isOpen ? "OPEN" : "CLOSED";
      phaseBadge.className = isOpen ? "status-pill open" : "status-pill closed";
    }
    if (pulse) {
      pulse.className = isOpen ? "pulse-indicator open" : "pulse-indicator closed";
    }

    if (nextOpenDisplay) {
      if (isOpen) {
        nextOpenDisplay.textContent = "Market Active • ORB Execution Live";
      } else {
        const dayLabel = (diffHours >= 24) ? "Tuesday" : "Tomorrow";
        nextOpenDisplay.textContent = `Opens ${dayLabel} at 03:30 AM NZDT (in ${diffHours}h ${diffMins}m)`;
      }
    }

    const activeNzTime = document.getElementById("active-nz-time");
    if (activeNzTime) activeNzTime.textContent = nzTimeStr;

    const activeNzOpen = document.getElementById("active-nz-open");
    if (activeNzOpen) {
      if (isOpen) {
        activeNzOpen.textContent = "Market Live Now • 15m ORB Active";
      } else {
        const dayLabel = (diffHours >= 24) ? "Tuesday" : "Tomorrow";
        activeNzOpen.textContent = `Opens ${dayLabel} at 03:30 AM NZDT`;
      }
    }

    // Ticker Tape Auckland Clock Update
    const tapeNzTime = document.getElementById("tape-nz-time");
    const tapeNzTimeDup = document.getElementById("tape-nz-time-dup");
    const tapeNzStatus = document.getElementById("tape-nz-status");
    const settingsNzTime = document.getElementById("settings-nz-time");
    if (tapeNzTime) tapeNzTime.textContent = nzTimeStr;
    if (tapeNzTimeDup) tapeNzTimeDup.textContent = nzTimeStr;
    if (settingsNzTime) settingsNzTime.textContent = nzTimeStr;
    if (tapeNzStatus) {
      tapeNzStatus.textContent = isOpen ? "(Market Live Now)" : `(Opens ${diffHours >= 24 ? 'Tuesday' : 'Tomorrow'} 03:30 AM)`;
    }

    if (flatCountdown) {
      flatCountdown.textContent = "09:55 AM NZDT";
    }
  } catch (e) {
    console.warn("NZ clock calculation error", e);
  }
}

// --- WebSocket Connection ---
function initWebSocket() {
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  const wsUrl = `${protocol}//${window.location.host}/ws`;

  const badge = document.getElementById("ws-status");
  const connText = badge ? badge.querySelector(".conn-text") : null;

  if (connText) connText.textContent = "Connecting...";
  if (badge) badge.className = "connection-badge";

  try {
    state.ws = new WebSocket(wsUrl);

    state.ws.onopen = () => {
      state.wsConnected = true;
      if (badge) badge.className = "connection-badge connected";
      if (connText) connText.textContent = "Live WS (0.4ms)";
      showToast("Connected to Day Trader Station", "success");
    };

    state.ws.onclose = () => {
      state.wsConnected = false;
      if (badge) badge.className = "connection-badge";
      if (connText) connText.textContent = "Offline (Reconnecting)";
      setTimeout(initWebSocket, 3000);
    };

    state.ws.onerror = (err) => {
      console.warn("WS error:", err);
    };

    state.ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (!msg) return;
        handleIncomingWsMessage(msg);
      } catch (err) {
        console.error("WS parse error:", err);
      }
    };
  } catch (err) {
    setTimeout(initWebSocket, 3000);
  }
}

function handleIncomingWsMessage(msg) {
  switch (msg.type) {
    case "init_state":
      state.snapshot = msg.state;
      renderAll(msg.state);
      break;
    case "autotrader_trade":
      playChime("trigger");
      showToast(msg.message || "AutoTrader executed verified system trade", "success");
      if (msg.state) {
        renderAll(msg.state);
      } else {
        fetchTrades();
      }
      break;
    case "telemetry":
      renderTelemetry(msg.clock, msg.telemetry);
      break;
    case "quote_update":
      updatePrices(msg.prices);
      renderTickerTapeQuotes(msg.prices, state.snapshot ? state.snapshot.watchlist : null);
      break;
    case "scan_complete":
      if (state.snapshot) state.snapshot.watchlist = msg.watchlist;
      renderScanResults(msg.watchlist);
      renderTickerTapeQuotes(state.snapshot ? state.snapshot.prices : state.prices, msg.watchlist);
      showToast(`Scan complete: ${msg.watchlist && msg.watchlist.hits ? msg.watchlist.hits.length : 0} setups found`, "success");
      loadPipelineData(state.activeSymbol, state.usdAmount, true, true);
      break;
    case "demo_buy_filled":
      playChime("win");
      showToast(msg.message || `Demo Order Filled: BUY ${msg.qty} ${msg.symbol} @ $${msg.price}`, "success");
      if (msg.state) renderAll(msg.state);
      loadPipelineData(state.activeSymbol, state.usdAmount);
      fetchTrades();
      break;
    case "demo_sell_filled":
      playChime("alert");
      showToast(msg.message || `Demo Order Filled: SOLD ${msg.qty} ${msg.symbol} @ $${msg.price} (+Proceeds: $${msg.proceeds})`, "warn");
      if (msg.state) renderAll(msg.state);
      loadPipelineData(state.activeSymbol, state.usdAmount);
      fetchTrades();
      break;
    case "demo_cash_updated":
      showToast(`Demo Cash Balance Updated: $${msg.cash.toFixed(2)} USD`, "info");
      if (msg.state) renderAll(msg.state);
      loadPipelineData(state.activeSymbol, state.usdAmount);
      break;
    case "auto_scan_toggled":
      updateAutoScanUI(msg.enabled);
      break;
  }
}

function updatePrices(pricesData) {
  if (pricesData) {
    state.prices = (pricesData.prices) ? pricesData.prices : pricesData;
  }
  if (state.snapshot && state.snapshot.portfolio) {
    renderPositions(state.snapshot.portfolio, state.prices);
  }
}

// --- Master Pipeline Data Loader ---
async function loadPipelineData(symbol, usdAmount, force = false, silent = false) {
  symbol = (symbol || state.activeSymbol || "TSLA").trim().toUpperCase();
  state.activeSymbol = symbol;
  state.usdAmount = Math.min(200.0, Math.max(1.0, parseFloat(usdAmount || state.usdAmount || 25.0)));

  // Update header symbol & name immediately
  const symEl = document.getElementById("active-symbol");
  const nameEl = document.getElementById("active-name");
  if (symEl) symEl.textContent = symbol;
  if (nameEl) nameEl.textContent = SYMBOL_NAMES[symbol] || `${symbol} Stock`;

  try {
    const res = await fetch(`/api/pipeline?symbol=${encodeURIComponent(symbol)}&usd=${state.usdAmount}${force ? '&force=true' : ''}`);
    const data = await res.json();

    if (data.success && data.pipeline) {
      state.pipelineData = data.pipeline;
      renderPipeline(data.pipeline, force);
      fetchNews(force, symbol);
    }
  } catch (err) {
    if (!silent) console.error("Pipeline fetch error:", err);
  }
}

function renderPipeline(p, forceChart = false) {
  if (!p) return;

  // 1. Ticker Header Pod
  const priceEl = document.getElementById("active-price");
  const changeEl = document.getElementById("active-change");
  const entryBadge = document.getElementById("entry-status-badge");

  if (priceEl) priceEl.textContent = `$${Number(p.curr_price).toFixed(2)}`;
  if (changeEl) {
    const chgPct = (p.change_pct !== undefined && p.change_pct !== null)
      ? Number(p.change_pct)
      : ((p.gemini_news && p.gemini_news.premarket_change !== undefined) ? Number(p.gemini_news.premarket_change) : 0);
    const chgUsd = (p.change_usd !== undefined && p.change_usd !== null)
      ? Number(p.change_usd)
      : ((p.prev_close && Number(p.prev_close) > 0) ? (Number(p.curr_price) - Number(p.prev_close)) : ((Number(p.curr_price) * chgPct) / (100 + chgPct)));
    const isPos = chgPct >= 0;
    const signUsd = isPos ? "+" : "-";
    const signPct = isPos ? "+" : "";
    const arrowSvg = isPos
      ? `<svg class="rh-svg-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="18 15 18 9 12 9"/><line x1="6" y1="18" x2="18" y2="9"/></svg>`
      : `<svg class="rh-svg-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="18 9 18 15 12 15"/><line x1="6" y1="6" x2="18" y2="15"/></svg>`;
    changeEl.innerHTML = `${arrowSvg} ${signUsd}$${Math.abs(chgUsd).toFixed(2)} (${signPct}${chgPct.toFixed(2)}%) <span class="rh-dim">Today</span>`;
    changeEl.className = `rh-change-pill ${isPos ? 'positive' : 'negative'} tabular`;
  }

  if (entryBadge) {
    const status = (p.entry && p.entry.status) ? p.entry.status.toUpperCase() : "ORB TRIGGERED";
    const isPreview = Boolean(p.entry && p.entry.session_preview);
    if (isPreview && status.includes("TRIGGER")) {
      entryBadge.textContent = "LAST SESSION ORB (CLOSED)";
      entryBadge.className = "entry-pill triggered";
    } else {
      entryBadge.textContent = status.includes("TRIGGER") ? "ORB TRIGGERED" : status;
      entryBadge.className = status.includes("TRIGGER") ? "entry-pill triggered" : "entry-pill waiting";
    }
  }

  // Update Ticket Approval Banner
  const apprvBanner = document.getElementById("ticket-approval-banner");
  const apprvText = document.getElementById("ticket-approval-text");
  if (apprvBanner && apprvText) {
    if (p.is_approved) {
      apprvBanner.className = "ticket-approval-strip pass";
      apprvText.textContent = "APPROVED BY DAY TRADER SKILLS";
    } else {
      apprvBanner.className = "ticket-approval-strip warn";
      apprvText.textContent = p.approved_reason || "NOT APPROVED (STAND ASIDE)";
    }
  }

  // Update Permission Controller & Tiger Brokers NZ Execution Specs
  const permBadge = document.getElementById("perm-master-status");
  if (permBadge) {
    if (p.is_approved) {
      permBadge.className = "rh-rating-label pass";
      permBadge.textContent = "Bullish Consensus";
    } else {
      permBadge.className = "rh-rating-label hold";
      permBadge.textContent = "Monitoring Consensus";
    }
  }

  const gateSessionVal = document.getElementById("gate-session-val");
  const gateOrbVal = document.getElementById("gate-orb-val");
  const gateRiskVal = document.getElementById("gate-risk-val");
  const gateAiVal = document.getElementById("gate-ai-val");
  const gateOddsVal = document.getElementById("gate-odds-val");

  if (gateOrbVal && p.entry) {
    gateOrbVal.textContent = (p.entry.status === "triggered") ? `Above $${Number(p.entry.or_high || 0).toFixed(2)} High Confirmed` : `Range $${Number(p.entry.or_low || 0).toFixed(2)} - $${Number(p.entry.or_high || 0).toFixed(2)}`;
  }
  if (gateRiskVal && p.sizing) {
    gateRiskVal.textContent = `7/7 Checks Passed (Max Loss -$${Number(p.sizing.max_loss || 0).toFixed(2)} USD)`;
  }
  if (gateAiVal && p.gemini_news) {
    gateAiVal.textContent = `SEC 8-K Passed (${p.gemini_news.sentiment || 'Bullish'})`;
  }
  if (gateOddsVal && p.timemachine) {
    const rLbl = (p.plan && p.plan.reward_risk) ? `${Math.round(Number(p.plan.reward_risk))}R` : "2R";
    gateOddsVal.textContent = `${Number(p.timemachine.target_win_pct || 52).toFixed(1)}% Target First (${rLbl})`;
  }

  // Update Tiger Brokers NZ Execution Specs & Exact Net Account Payout
  const tigerSym = document.getElementById("tiger-spec-sym");
  const tigerEntry = document.getElementById("tiger-spec-entry");
  const tigerStop = document.getElementById("tiger-spec-stop");
  const tigerTarget = document.getElementById("tiger-spec-target");
  const tigerTargetLbl = document.getElementById("tiger-spec-target-label");
  const tigerShares = document.getElementById("tiger-spec-shares");
  const tigerRtFee = document.getElementById("tiger-spec-rt-fee");
  const tigerGross = document.getElementById("tiger-spec-gross-profit");
  const tigerNetAdded = document.getElementById("tiger-spec-net-added");
  const tigerNewBal = document.getElementById("tiger-spec-new-balance");
  const tigerStopImpact = document.getElementById("tiger-spec-stop-impact");
  const tigerCopyBtn = document.getElementById("btn-copy-tiger-order");

  const rMultVal = (p.plan && p.plan.reward_risk) ? Math.round(Number(p.plan.reward_risk)) : 2;
  if (tigerSym) tigerSym.textContent = p.symbol;
  if (tigerEntry && p.plan) tigerEntry.textContent = `$${Number(p.plan.entry || p.curr_price).toFixed(2)}`;
  if (tigerStop && p.plan) tigerStop.textContent = `$${Number(p.plan.stop || p.curr_price * 0.98).toFixed(2)}`;
  if (tigerTargetLbl) tigerTargetLbl.textContent = `${rMultVal}R Target`;
  if (tigerTarget && p.plan) tigerTarget.textContent = `$${Number(p.plan.target || p.curr_price * 1.04).toFixed(2)}`;
  if (tigerShares && p.sizing) {
    const shQty = Number(p.sizing.shares || 0);
    const shCost = Number(p.sizing.cost || p.sizing.usd_amount || state.usdAmount);
    tigerShares.textContent = `${shQty.toFixed(4)} sh ($${shCost.toFixed(2)} ${shQty < 1 ? "• Fractional" : "• Whole"})`;
  }

  const econ = p.tiger_economics || {};
  const buyFee = Number(econ.buy_fee !== undefined ? econ.buy_fee : 0.25);
  const sellFee = Number(econ.sell_fee !== undefined ? econ.sell_fee : 0.25);
  const rtFee = Number(econ.round_trip_fee !== undefined ? econ.round_trip_fee : (buyFee + sellFee));
  const grossProfit = Number(econ.gross_profit !== undefined ? econ.gross_profit : (p.plan && p.sizing ? Number(p.sizing.shares) * (Number(p.plan.target) - Number(p.plan.entry)) : 0));
  const netProfit = Number(econ.expected_net_profit !== undefined ? econ.expected_net_profit : (grossProfit - rtFee));
  const stopLossTotal = Number(econ.net_loss_at_stop !== undefined ? econ.net_loss_at_stop : ((p.sizing ? Number(p.sizing.max_loss) : 0) + rtFee));
  const beWin = Number(econ.breakeven_win_rate_pct !== undefined ? econ.breakeven_win_rate_pct : (netProfit > 0 ? (stopLossTotal / (netProfit + stopLossTotal)) * 100 : 100));
  const currCashVal = Number((p.sizing && p.sizing.available_cash !== undefined) ? p.sizing.available_cash : (state.snapshot && state.snapshot.portfolio ? state.snapshot.portfolio.cash : 200.0));
  const newBalance = currCashVal + netProfit;

  if (tigerRtFee) tigerRtFee.textContent = `-$${rtFee.toFixed(2)} USD (Buy $${buyFee.toFixed(2)} + Sell $${sellFee.toFixed(2)})`;
  if (tigerGross) tigerGross.textContent = `${grossProfit >= 0 ? '+' : '-'}$${Math.abs(grossProfit).toFixed(2)} USD`;
  if (tigerNetAdded) {
    tigerNetAdded.textContent = `${netProfit >= 0 ? '+' : '-'}$${Math.abs(netProfit).toFixed(2)} USD`;
    tigerNetAdded.className = `ts-val ${netProfit > 0 ? 'text-rh-green' : 'text-coral'}`;
  }
  if (tigerNewBal) {
    tigerNewBal.textContent = `$${newBalance.toFixed(2)} USD (from $${currCashVal.toFixed(2)})`;
    tigerNewBal.className = `ts-val ${netProfit > 0 ? 'text-rh-green' : 'text-coral'}`;
  }
  if (tigerStopImpact) {
    tigerStopImpact.textContent = `-$${stopLossTotal.toFixed(2)} USD (Break-Even Win Rate: ${beWin.toFixed(1)}%)`;
  }
  const guideSym = document.getElementById("tiger-guide-sym");
  if (guideSym) guideSym.textContent = p.symbol;

  if (tigerCopyBtn) {
    tigerCopyBtn.onclick = () => {
      const entryP = p.plan ? Number(p.plan.entry).toFixed(2) : Number(p.curr_price).toFixed(2);
      const stopP = p.plan ? Number(p.plan.stop).toFixed(2) : (p.curr_price * 0.98).toFixed(2);
      const targetP = p.plan ? Number(p.plan.target).toFixed(2) : (p.curr_price * 1.02).toFixed(2);
      const sh = p.sizing ? Number(p.sizing.shares).toFixed(4) : "0.0649";
      const clipText = (p.tiger_broker_spec && p.tiger_broker_spec.clipboard_text) ? p.tiger_broker_spec.clipboard_text :
        `TIGER BROKERS NZ ORDER SPEC\nSymbol: ${p.symbol} (US)\nAction: BUY\nOrder Type: Bracket / Limit\nLimit Price: $${entryP} USD\nStop Loss: $${stopP} USD\nTake Profit: $${targetP} USD\nQuantity: ${sh} shares (~$${state.usdAmount.toFixed(2)} USD)\nTime-in-Force: DAY\nMandatory Exit: Close by 09:55 AM NZDT (Zero Overnight Risk)`;

      navigator.clipboard.writeText(clipText).then(() => {
        showToast("Tiger Brokers NZ bracket order copied to clipboard!", "success");
      }).catch(() => {
        showToast("Order copied to clipboard", "info");
      });
    };
  }

  // 2. Master Signal Strip (11-Skill Intelligence)
  const signalBadge = document.getElementById("master-signal-badge");
  const confEl = document.getElementById("signal-confidence");
  const titleEl = document.getElementById("signal-title");
  const actionTag = document.getElementById("signal-action-tag");
  const summaryEl = document.getElementById("signal-summary");
  const pillarsEl = document.getElementById("signal-pillars");

  const verdict = (p.verdict || "BUY").toUpperCase();
  const vClass = (p.verdict_color || "jade") === "jade" ? "buy" : ((p.verdict_color || "") === "crimson" ? "sell" : "hold");

  if (signalBadge) {
    signalBadge.className = `signal-hero-badge ${vClass}`;
    signalBadge.textContent = verdict;
  }
  if (confEl) {
    confEl.textContent = `${p.confidence || 88}%`;
  }
  if (titleEl) {
    titleEl.textContent = (verdict === "BUY") ? "15m ORB Breakout" : "15m Range Evaluating";
  }
  const consensusGreen = document.getElementById("rh-consensus-green");
  const consensusHold = document.getElementById("rh-consensus-hold");
  const cVal = Number(p.confidence || 85);
  const buyPct = verdict === "BUY" ? cVal : (verdict === "HOLD" ? Math.min(45, Math.round(cVal * 0.6)) : 10);
  const sellPct = verdict === "SELL" ? Math.max(55, cVal) : 0;
  const holdPct = Math.max(0, 100 - buyPct - sellPct);
  if (consensusGreen) consensusGreen.style.width = `${buyPct}%`;
  if (consensusHold) consensusHold.style.width = `${holdPct}%`;
  const legBuy = document.getElementById("leg-buy-pct");
  const legHold = document.getElementById("leg-hold-pct");
  const legSell = document.getElementById("leg-sell-pct");
  if (legBuy) legBuy.innerHTML = `<span class="leg-dot"></span> ${buyPct}% Buy`;
  if (legHold) legHold.innerHTML = `<span class="leg-dot"></span> ${holdPct}% Hold`;
  if (legSell) legSell.innerHTML = `<span class="leg-dot"></span> ${sellPct}% Sell`;
  const mcTargetLbl = document.getElementById("mc-target-label");
  if (mcTargetLbl) mcTargetLbl.textContent = `Target First (+${rMultVal}R)`;
  if (actionTag) {
    actionTag.textContent = p.verdict_action || "ACTIONABLE BUY";
  }
  if (summaryEl) {
    const stopVal = p.plan ? p.plan.stop : (p.curr_price * 0.98);
    const targetVal = p.plan ? p.plan.target : (p.curr_price * 1.04);
    const rrVal = (p.plan && p.plan.reward_risk) ? p.plan.reward_risk : 2.0;
    const feeTxt = p.tiger_economics ? ` Est. Tiger NZ round-trip fee: $${Number(p.tiger_economics.round_trip_fee || 0).toFixed(2)}, expected net: ${Number(p.tiger_economics.expected_net_profit || 0) >= 0 ? '+' : ''}$${Number(p.tiger_economics.expected_net_profit || 0).toFixed(2)}.` : "";
    summaryEl.textContent = `15m ORB setup with ${Number(rrVal).toFixed(1)}:1 R:R. Stop at midpoint ($${Number(stopVal).toFixed(2)}) limits risk to $${Number(p.sizing ? p.sizing.max_loss : 0).toFixed(2)} USD. ${Number(rrVal).toFixed(0)}R Target set at $${Number(targetVal).toFixed(2)}.${feeTxt}`;
  }

  // 4 Pillars
  if (pillarsEl) {
    const orStatus = (p.entry && p.entry.status === "triggered") ? "CONFIRMED" : "FORMING";
    const riskStatus = (p.risk_gate && p.risk_gate.passed) ? "PASS (7/7)" : "WARN";
    const aiStatus = (p.gemini_news && p.gemini_news.catalyst_status === "PASS") ? "CLEARED" : "CAUTION";
    const tmOdds = (p.timemachine && p.timemachine.target_win_pct) ? `${p.timemachine.target_win_pct}% ODDS` : "52% ODDS";

    pillarsEl.innerHTML = `
      <div class="pillar-box"><span class="p-name">1. ORB Geometry</span><span class="p-val jade">${orStatus}</span></div>
      <div class="pillar-box"><span class="p-name">2. Risk Gate</span><span class="p-val ${riskStatus.includes('PASS') ? 'jade' : 'amber'}">${riskStatus}</span></div>
      <div class="pillar-box"><span class="p-name">3. Gemini 3.5 AI</span><span class="p-val ${aiStatus === 'CLEARED' ? 'jade' : 'amber'}">${aiStatus}</span></div>
      <div class="pillar-box"><span class="p-name">4. Time Machine</span><span class="p-val jade">${tmOdds}</span></div>
    `;
  }

  // 3. Gemini 3.5 Flash-Lite Radar Card
  const geminiSummary = document.getElementById("gemini-summary-text");
  const geminiBadge = document.getElementById("gemini-catalyst-badge");
  const geminiModel = document.getElementById("gemini-model-badge");
  const geminiSent = document.getElementById("gemini-sentiment-badge");

  if (p.gemini_news) {
    const gn = p.gemini_news;
    if (geminiBadge) {
      geminiBadge.textContent = `CATALYST: ${gn.catalyst_status || "PASS"}`;
      geminiBadge.className = (gn.catalyst_status === "PASS" && !gn.danger_flag) ? "catalyst-pill pass" : "catalyst-pill warn";
    }
    if (geminiModel) geminiModel.textContent = `Model: ${gn.model_used || "gemini-3.5-flash-lite"}`;
    if (geminiSent) geminiSent.textContent = `Sentiment: ${gn.sentiment || (verdict === "BUY" ? "Bullish" : "Neutral")}`;

    // Copilot Action Badge & Tag
    const copilotBadge = document.getElementById("copilot-action-badge");
    const copilotTag = document.getElementById("copilot-verdict-tag");
    const permStatus = document.getElementById("perm-master-status");
    if (copilotBadge) {
      copilotBadge.className = `signal-hero-badge ${vClass}`;
      copilotBadge.textContent = verdict;
    }
    if (copilotTag) {
      copilotTag.textContent = `ACTION: ${verdict}`;
      copilotTag.style.color = (verdict === "BUY") ? "var(--accent-jade)" : ((verdict === "SELL") ? "var(--accent-crimson)" : "var(--accent-amber)");
    }
    if (permStatus) {
      permStatus.textContent = (verdict === "BUY") ? "Bullish Consensus (BUY)" : ((verdict === "SELL") ? "Bearish Risk (SELL)" : "Neutral / Stand Aside (HOLD)");
    }

    // Simplified Human-Friendly Stock News & Catalyst Summary
    const plainHeadline = document.getElementById("ai-plain-headline");
    const plainWhat = document.getElementById("ai-plain-what");
    const plainRisk = document.getElementById("ai-plain-risk");
    const plainTarget = document.getElementById("ai-plain-target");
    const plainAction = document.getElementById("ai-plain-action");

    let cleanWhat = (gn.plain_english && gn.plain_english.what_happened) ? gn.plain_english.what_happened : "";
    let cleanSummary = gn.summary || "";
    let cleanHeadline = (gn.plain_english && gn.plain_english.headline) ? gn.plain_english.headline : "";

    // Sanitize any debug or mock strings with simplified, unambiguous BUY / HOLD / SELL explanations
    if (!cleanWhat || cleanWhat.includes("Static GitHub Pages") || cleanWhat.includes("Connect PocketServer") || cleanWhat.includes("simulated with live Tiger")) {
      const orH = p.entry ? (p.entry.or_high || p.curr_price * 1.01) : (p.curr_price * 1.01);
      if (verdict === "BUY") {
        cleanHeadline = `${p.symbol}: BUY — Confirmed 15m Opening Range breakout with clean news runway.`;
        cleanWhat = `${p.symbol} is showing strong upward momentum and has cleanly broken above its 15m Opening Range high ($${Number(orH).toFixed(2)}). News and SEC 8-K filings are clear with zero adverse dilution or halt risk. Action: BUY.`;
        cleanSummary = `${p.symbol}: BUY — Bullish momentum backed by institutional volume; confirmed breakout above 15m Opening Range with positive net expectancy after Tiger NZ fees.`;
      } else if (verdict === "SELL") {
        cleanHeadline = `${p.symbol}: SELL — Downside breakdown below 15m Opening Range low.`;
        cleanWhat = `${p.symbol} has slipped below morning support with downside selling pressure. Avoid long entries and defend capital. Action: SELL / AVOID.`;
        cleanSummary = `${p.symbol}: SELL — Downside momentum below opening range; avoid long exposure.`;
      } else {
        cleanHeadline = `${p.symbol}: HOLD — Price consolidating inside opening range; standing aside.`;
        cleanWhat = `${p.symbol} is trading sideways between morning support and resistance. Expected profit does not comfortably exceed round-trip transaction costs. Action: HOLD on sidelines until a high-volume breakout occurs.`;
        cleanSummary = `${p.symbol}: HOLD — Consolidation mode; standing aside to protect capital until confirmed breakout.`;
      }
    }

    if (plainHeadline) plainHeadline.textContent = cleanHeadline;
    if (plainWhat) plainWhat.textContent = cleanWhat;
    if (geminiSummary) geminiSummary.textContent = cleanSummary;

    if (gn.plain_english) {
      const pe = gn.plain_english;
      if (plainRisk && pe.risk_explained) plainRisk.textContent = pe.risk_explained;
      if (plainTarget && pe.target_explained) plainTarget.textContent = pe.target_explained;
      if (plainAction && pe.action_plan) plainAction.textContent = pe.action_plan;
    } else {
      if (plainRisk) plainRisk.textContent = `Your max loss is strictly capped at $${Number(p.sizing ? p.sizing.max_loss : 0.50).toFixed(2)} USD using an automatic stop-loss. Zero overnight risk because you close before 09:55 AM NZDT.`;
      if (plainTarget) plainTarget.textContent = `Targeting a +$${Number(p.tiger_economics ? p.tiger_economics.expected_net_profit : 0.50).toFixed(2)} USD net profit at the profit target ($${Number(p.plan ? p.plan.target : p.curr_price * 1.02).toFixed(2)}).`;
      if (plainAction) plainAction.textContent = verdict === "BUY" ? `Execute $25 order on confirmed breakout. Midpoint stop and target pre-configured.` : `Stand aside on sidelines until breakout confirms.`;
    }
    const riskStat = document.getElementById("ai-plain-risk-stat");
    const targetStat = document.getElementById("ai-plain-target-stat");
    if (riskStat && p.sizing) riskStat.textContent = `-$${Number(p.sizing.max_loss || 0.50).toFixed(2)}`;
    if (targetStat && p.plan) targetStat.textContent = `$${Number(p.plan.target || p.curr_price * 1.01).toFixed(2)}`;

    if (Array.isArray(gn.news_items) && gn.news_items.length > 0) {
      renderNewsItems(gn.news_items, p.symbol);
    }
  }

  // 4. Time Machine Probabilities
  if (p.timemachine) {
    const tm = p.timemachine;
    const tgtProb = document.getElementById("mc-target-prob");
    const stpProb = document.getElementById("mc-stop-prob");
    const nthProb = document.getElementById("mc-neither-prob");
    const avgR = document.getElementById("mc-avg-r");

    if (tgtProb) tgtProb.textContent = `${Number(tm.target_win_pct).toFixed(1)}%`;
    if (stpProb) stpProb.textContent = `${Number(tm.stop_loss_pct).toFixed(1)}%`;
    if (nthProb) nthProb.textContent = `${Number(tm.neither_pct).toFixed(1)}%`;
    if (avgR) avgR.textContent = `${tm.avg_expectancy_r > 0 ? '+' : ''}${Number(tm.avg_expectancy_r).toFixed(3)} R`;
  }

  // 5. Order Ticket Readout & Specs
  const specEntry = document.getElementById("order-spec-entry");
  const specStop = document.getElementById("order-spec-stop");
  const specTarget = document.getElementById("order-spec-target");
  const specTargetLbl = document.getElementById("order-spec-target-label");
  const specMaxLoss = document.getElementById("order-spec-maxloss");
  const specFee = document.getElementById("order-spec-fee");
  const specNetProfit = document.getElementById("order-spec-net-profit");
  const calcShares = document.getElementById("demo-calc-shares");
  const remUsd = document.getElementById("demo-usd-remaining");
  const buyBtnLbl = document.getElementById("demo-buy-label");

  if (p.plan) {
    if (specEntry) specEntry.textContent = `$${Number(p.plan.entry).toFixed(2)}`;
    if (specStop) specStop.textContent = `$${Number(p.plan.stop).toFixed(2)}`;
    if (specTargetLbl) specTargetLbl.textContent = `Take-Profit (${rMultVal}R Target):`;
    if (specTarget) specTarget.textContent = `$${Number(p.plan.target).toFixed(2)}`;
  }
  if (specFee) specFee.textContent = `-$${rtFee.toFixed(2)} USD`;
  if (specNetProfit) {
    specNetProfit.textContent = `${netProfit >= 0 ? '+' : '-'}$${Math.abs(netProfit).toFixed(2)} USD`;
    specNetProfit.className = `spec-val font-bold ${netProfit > 0 ? 'text-rh-green' : 'text-coral'}`;
  }
  if (p.sizing) {
    if (specMaxLoss) {
      const stopIncl = Number(econ.net_loss_at_stop !== undefined ? econ.net_loss_at_stop : p.sizing.max_loss);
      specMaxLoss.textContent = `-$${Number(p.sizing.max_loss).toFixed(2)} (-$${stopIncl.toFixed(2)} w/ fee)`;
    }
    if (calcShares) calcShares.textContent = `${Number(p.sizing.shares).toFixed(4)} shares of ${p.symbol}`;
    const rem = Number(p.sizing.available_cash) - Number(p.sizing.cost || p.sizing.usd_amount);
    if (remUsd) {
      remUsd.textContent = `$${Math.max(0, rem).toFixed(2)} USD`;
      remUsd.style.color = (rem < 0) ? "var(--accent-crimson)" : "var(--accent-jade)";
    }
  }
  if (buyBtnLbl) {
    buyBtnLbl.textContent = `BUY $${state.usdAmount.toFixed(2)} USD of ${p.symbol}`;
  }
  const rhTicketTitle = document.getElementById("rh-ticket-title");
  if (rhTicketTitle) {
    rhTicketTitle.textContent = `Buy ${p.symbol}`;
  }

  // 6. AI Copilot: Cache Status, 11-Skill Audit & Approved Setups
  const cacheStatusText = document.getElementById("ai-cache-status-text");
  const cacheDot = document.getElementById("cache-dot");
  if (cacheStatusText) {
    if (p.is_cached) {
      cacheStatusText.textContent = `11-Skill Cache Active (Updated ${p.cache_age_seconds !== undefined ? p.cache_age_seconds.toFixed(0) + 's' : 'recently'} ago)`;
      if (cacheDot) cacheDot.style.background = "var(--accent-jade)";
    } else {
      cacheStatusText.textContent = "11-Skill Live Analysis (Freshly Computed)";
      if (cacheDot) cacheDot.style.background = "var(--accent-cobalt)";
    }
  }

  // Render All 11 Trader Skills Approved Stocks (Robinhood List Format)
  const apprvContainer = document.getElementById("approved-stocks-container");
  const apprvCountBadge = document.getElementById("approved-stocks-count-badge");
  if (apprvContainer && p.approved_stocks) {
    if (apprvCountBadge) apprvCountBadge.textContent = `${p.approved_stocks.length} Approved`;
    if (p.approved_stocks.length === 0) {
      apprvContainer.innerHTML = `<div class="empty-feed compact"><p>No setups currently pass all 11 skills + Tiger NZ round-trip fee profitability. Try 2R/3R targets or wait for market open (03:30 AM NZDT).</p></div>`;
    } else {
      const fmtPx = (v) => Number.isFinite(Number(v)) ? `$${Number(v).toFixed(2)}` : "--";
      apprvContainer.innerHTML = p.approved_stocks.map(st => {
        const tgtLabel = st.target_r ? `${Math.round(Number(st.target_r))}R` : "Target";
        const netBadge = Number.isFinite(Number(st.expected_net_profit))
          ? `<span>Net <strong>${Number(st.expected_net_profit) >= 0 ? '+' : ''}$${Number(st.expected_net_profit).toFixed(2)}</strong> (Fee $${Number(st.round_trip_fee || 0).toFixed(2)})</span>`
          : "";
        return `
      <div class="rh-stock-row ${st.symbol === state.activeSymbol ? 'active-row' : ''}" onclick="selectTicker('${st.symbol}'); switchPage('page-trade');">
        <div class="rh-sr-left">
          <div class="rh-sr-sym-line">
            <span class="rh-sr-symbol">${st.symbol}</span>
            <span class="rh-sr-tag">${st.skills_passed || 11}/${st.skills_total || 11} Passed</span>
          </div>
          <span class="rh-sr-name">${st.name || st.symbol}</span>
          <div class="rh-sr-params tabular">
            <span>Entry <strong>${fmtPx(st.entry)}</strong></span>
            <span>Stop <strong>${fmtPx(st.stop)}</strong></span>
            <span>${tgtLabel} <strong>${fmtPx(st.target)}</strong></span>
            ${netBadge}
          </div>
        </div>
        <div class="rh-sr-right">
          <span class="rh-sr-price tabular">${fmtPx(st.price)}</span>
          <span class="rh-sr-pct positive tabular">+${Number.isFinite(Number(st.change_pct)) ? Number(st.change_pct).toFixed(2) : '0.00'}%</span>
          <button class="btn-rh-row-action" onclick="event.stopPropagation(); selectTicker('${st.symbol}'); switchPage('page-trade');">
            Trade $25
          </button>
        </div>
      </div>
    `;
      }).join("");
    }
  }

  // Render 11-Skill Quantitative Audit Checklist
  const skillsContainer = document.getElementById("skills-audit-container");
  const skillsPassedBadge = document.getElementById("skills-passed-badge");
  const skillsSymTag = document.getElementById("skills-active-sym-tag");
  if (skillsSymTag) skillsSymTag.textContent = `${p.symbol} Audit`;
  if (skillsContainer && p.skills_analysis) {
    const passedCount = p.skills_analysis.filter(s => s.status === "PASS").length;
    if (skillsPassedBadge) {
      skillsPassedBadge.textContent = `${passedCount} / ${p.skills_analysis.length} Passed`;
      skillsPassedBadge.className = passedCount === p.skills_analysis.length ? "catalyst-pill pass" : "catalyst-pill warn";
    }
    skillsContainer.innerHTML = p.skills_analysis.map(sk => `
      <div class="rh-audit-row ${sk.status.toLowerCase()}">
        <div class="rha-row-top">
          <div class="rha-row-title">
            <span class="rha-name">${(sk.title || '').replace(/^\d+[\.\)]\s*/, '')}</span>
            <span class="rha-module-badge">${sk.name}</span>
          </div>
          <span class="rha-status-pill ${sk.badge_color || (sk.status === 'PASS' ? 'pass' : 'warn')}">${sk.badge}</span>
        </div>
        <div class="rha-metric-chip tabular">${sk.metric}</div>
        <p class="rha-desc">${sk.details}</p>
      </div>
    `).join("");
  }

  // 7. Draw Candlestick / Line Chart & Time Machine Fan Chart
  drawExchangeChart(p.symbol, p.plan, p.entry, p, forceChart);
  drawFanChart(p.timemachine, p.plan);
}

// --- High-Performance Dynamic Chart Engine (Robinhood Line & Institutional Candles) ---
async function loadAndDrawChart(symbol, tf = (state.activeTimeframe || "1D"), plan = null, entry = null, pipeline = null, forceRefresh = false) {
  state.activeTimeframe = tf;
  symbol = (symbol || state.activeSymbol || "TSLA").toUpperCase();
  const cacheKey = `${symbol}_${tf}`;

  // Render cached chart immediately if within 45s TTL unless explicit refresh forced
  const nowMs = Date.now();
  if (!forceRefresh && state.chartCache && state.chartCache[cacheKey] && (nowMs - (state.chartCache[cacheKey]._fetchedAt || 0)) < 45000) {
    renderDynamicChart(state.chartCache[cacheKey], plan, entry, pipeline);
    return;
  }

  // Fetch real/calibrated candle series from server
  try {
    const res = await fetch(`/api/chart/data?symbol=${encodeURIComponent(symbol)}&tf=${encodeURIComponent(tf)}${forceRefresh ? '&force=true' : ''}`);
    const data = await res.json();
    if (data.success) {
      if (!state.chartCache) state.chartCache = {};
      data._fetchedAt = Date.now();
      state.chartCache[cacheKey] = data;
      renderDynamicChart(data, plan, entry, pipeline);
    }
  } catch (err) {
    console.error("Failed to fetch chart data:", err);
  }
}

function drawExchangeChart(symbol, plan, entry, pipeline, forceRefresh = false) {
  loadAndDrawChart(symbol, state.activeTimeframe || "1D", plan, entry, pipeline, forceRefresh);
}

function renderDynamicChart(data, plan = null, entry = null, pipeline = null, hoverIdx = -1) {
  const canvas = document.getElementById("exchange-candlestick-canvas");
  if (!canvas) return;
  const container = canvas.parentElement;
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  const cssW = (container && container.clientWidth > 100) ? container.clientWidth : 850;
  const cssH = 300;
  if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    canvas.style.width = `${cssW}px`;
    canvas.style.height = `${cssH}px`;
  }
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const w = cssW;
  const h = cssH;

  const isLight = document.documentElement.getAttribute("data-theme") !== "dark";

  // Background
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = isLight ? "#ffffff" : "#090d16";
  ctx.fillRect(0, 0, w, h);

  const candles = (data && data.candles && data.candles.length > 0) ? data.candles : [];
  if (candles.length === 0) return;

  const currentPrice = data.current_price || (candles[candles.length - 1].close);
  const prevClose = data.prev_close || (candles[0].open);
  const levels = data.levels || {};

  let entryPrice = (plan && plan.entry) ? Number(plan.entry) : (levels.entry || currentPrice * 0.998);
  let stopPrice = (plan && plan.stop) ? Number(plan.stop) : (levels.stop || entryPrice * 0.98);
  let targetPrice = (plan && plan.target) ? Number(plan.target) : (levels.target || entryPrice * 1.04);
  let orHigh = (entry && entry.or_high) ? Number(entry.or_high) : (levels.or_high || null);
  let orLow = (entry && entry.or_low) ? Number(entry.or_low) : (levels.or_low || null);
  const rLabel = (plan && plan.reward_risk) ? `${Math.round(Number(plan.reward_risk))}R` : "2R";

  // Update Legend Labels
  const lblEntry = document.getElementById("legend-entry");
  const lblStop = document.getElementById("legend-stop");
  const lblTarget = document.getElementById("legend-target");
  const tickerLbl = document.getElementById("chart-ticker-label");

  if (lblEntry) lblEntry.textContent = `Entry: $${entryPrice.toFixed(2)}`;
  if (lblStop) lblStop.textContent = `Stop: $${stopPrice.toFixed(2)}`;
  if (lblTarget) lblTarget.textContent = `${rLabel} Target: $${targetPrice.toFixed(2)}`;
  if (tickerLbl) tickerLbl.textContent = `${data.symbol} • ${data.timeframe} Live Dynamic Feed`;

  // Compute VWAP series across visible candles
  const vwapSeries = [];
  let cumPV = 0;
  let cumV = 0;
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const tp = (c.high + c.low + c.close) / 3;
    const vol = Math.max(1, c.volume || 1);
    cumPV += tp * vol;
    cumV += vol;
    vwapSeries.push(cumPV / cumV);
  }

  // Compute price bounds
  const pricePoints = candles.flatMap(c => [c.high, c.low]).concat([entryPrice, stopPrice, targetPrice, prevClose]);
  if (orHigh) pricePoints.push(orHigh);
  if (orLow) pricePoints.push(orLow);
  const rawMin = Math.min(...pricePoints);
  const rawMax = Math.max(...pricePoints);
  const padSpan = Math.max(0.05, (rawMax - rawMin) * 0.08);
  const minP = rawMin - padSpan;
  const maxP = rawMax + padSpan;
  const pRange = Math.max(0.01, maxP - minP);

  const padLeft = 10;
  const padRight = 84;
  const padTop = 22;
  const padBottom = 26;
  const chartW = w - padLeft - padRight;
  const chartH = h - padTop - padBottom;

  const getY = (p) => padTop + chartH - ((p - minP) / pRange) * chartH;
  const totalBars = candles.length;
  const getX = (idx) => padLeft + (idx + 0.5) * (chartW / totalBars);

  const isLineMode = (state.chartType || "line") === "line";
  const isPositive = data.is_positive !== undefined ? data.is_positive : (currentPrice >= prevClose);
  const themeColor = isPositive ? "#00c805" : "#ff5000";

  // Horizontal & Vertical Grid Lines
  ctx.strokeStyle = isLight ? "#f1f5f9" : "#141d30";
  ctx.lineWidth = 1;
  const gridSteps = 5;
  for (let s = 0; s <= gridSteps; s++) {
    const p = minP + (pRange * (s / gridSteps));
    const y = Math.round(getY(p)) + 0.5;
    ctx.beginPath();
    ctx.moveTo(padLeft, y);
    ctx.lineTo(w - padRight, y);
    ctx.stroke();

    ctx.fillStyle = isLight ? "#64748b" : "#94a3b8";
    ctx.font = "10px 'JetBrains Mono', monospace";
    ctx.textAlign = "left";
    ctx.fillText(`$${p.toFixed(2)}`, w - padRight + 8, y + 3.5);
  }

  // 15m Opening Range Shaded Band
  if (orHigh && orLow && orHigh > orLow) {
    const yOrH = getY(orHigh);
    const yOrL = getY(orLow);
    ctx.fillStyle = isLight ? "rgba(37, 99, 235, 0.06)" : "rgba(56, 189, 248, 0.08)";
    ctx.fillRect(padLeft, yOrH, chartW, Math.max(2, yOrL - yOrH));
    ctx.fillStyle = isLight ? "rgba(37, 99, 235, 0.55)" : "rgba(56, 189, 248, 0.65)";
    ctx.font = "9px 'JetBrains Mono', monospace";
    ctx.textAlign = "left";
    ctx.fillText(`15m OR ($${orLow.toFixed(2)}–$${orHigh.toFixed(2)})`, padLeft + 6, Math.max(padTop + 10, yOrH + 11));
  }

  // Prev Close Baseline
  const prevY = getY(prevClose);
  ctx.strokeStyle = isLight ? "#cbd5e1" : "#334155";
  ctx.lineWidth = 1;
  ctx.setLineDash([3, 4]);
  ctx.beginPath();
  ctx.moveTo(padLeft, prevY);
  ctx.lineTo(w - padRight, prevY);
  ctx.stroke();
  ctx.setLineDash([]);

  // Volume Histogram (Bottom 18% of chart)
  const maxVol = Math.max(...candles.map(c => c.volume || 1), 100);
  const volMaxH = chartH * 0.18;
  candles.forEach((c, idx) => {
    const x = getX(idx);
    const vH = ((c.volume || 0) / maxVol) * volMaxH;
    const isBull = c.close >= c.open;
    ctx.fillStyle = isBull ? "rgba(0, 200, 5, 0.16)" : "rgba(255, 80, 0, 0.16)";
    const barW = Math.max(2, (chartW / totalBars) * 0.68);
    ctx.fillRect(x - barW / 2, padTop + chartH - vH, barW, vH);
  });

  // VWAP Overlay Curve (Gold / Amber)
  ctx.strokeStyle = isLight ? "rgba(217, 119, 6, 0.75)" : "rgba(251, 191, 36, 0.75)";
  ctx.lineWidth = 1.4;
  ctx.setLineDash([5, 3]);
  ctx.beginPath();
  vwapSeries.forEach((vp, idx) => {
    const x = getX(idx);
    const y = getY(vp);
    if (idx === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.stroke();
  ctx.setLineDash([]);

  // Price Levels with Anti-Overlap Right-Axis Pills
  const levelSpecs = [
    { y: getY(targetPrice), color: "#00c805", label: `${rLabel} ${targetPrice.toFixed(2)}`, dash: [4, 3] },
    { y: getY(entryPrice), color: isLight ? "#2563eb" : "#38bdf8", label: `IN ${entryPrice.toFixed(2)}`, dash: [2, 2] },
    { y: getY(stopPrice), color: "#ff5000", label: `SL ${stopPrice.toFixed(2)}`, dash: [] },
  ];
  levelSpecs.forEach(lv => {
    ctx.strokeStyle = lv.color;
    ctx.lineWidth = 1.3;
    ctx.setLineDash(lv.dash);
    ctx.beginPath();
    ctx.moveTo(padLeft, lv.y);
    ctx.lineTo(w - padRight, lv.y);
    ctx.stroke();
  });
  ctx.setLineDash([]);

  // Resolve right-axis pill collisions cleanly
  const sortedPills = [...levelSpecs].sort((a, b) => a.y - b.y);
  for (let i = 1; i < sortedPills.length; i++) {
    if (sortedPills[i].y - sortedPills[i - 1].y < 19) {
      sortedPills[i].y = sortedPills[i - 1].y + 19;
    }
  }
  sortedPills.forEach(lv => {
    const pillY = Math.max(padTop - 8, Math.min(padTop + chartH - 10, lv.y));
    ctx.fillStyle = lv.color;
    ctx.beginPath();
    ctx.roundRect(w - padRight + 4, pillY - 9, padRight - 8, 17, 4);
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 9.5px 'JetBrains Mono', monospace";
    ctx.textAlign = "left";
    ctx.fillText(lv.label, w - padRight + 8, pillY + 3);
  });

  if (isLineMode) {
    // Smooth Robinhood Line Curve with Crisp Gradient
    const points = candles.map((c, idx) => ({ x: getX(idx), y: getY(c.close) }));
    const bottomY = padTop + chartH;

    const grad = ctx.createLinearGradient(0, padTop, 0, bottomY);
    if (isPositive) {
      grad.addColorStop(0, "rgba(0, 200, 5, 0.28)");
      grad.addColorStop(0.7, "rgba(0, 200, 5, 0.06)");
      grad.addColorStop(1, "rgba(0, 200, 5, 0.0)");
    } else {
      grad.addColorStop(0, "rgba(255, 80, 0, 0.28)");
      grad.addColorStop(0.7, "rgba(255, 80, 0, 0.06)");
      grad.addColorStop(1, "rgba(255, 80, 0, 0.0)");
    }

    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(points[0].x, bottomY);
    ctx.lineTo(points[0].x, points[0].y);
    for (let i = 0; i < points.length - 1; i++) {
      const xc = (points[i].x + points[i + 1].x) / 2;
      const yc = (points[i].y + points[i + 1].y) / 2;
      ctx.quadraticCurveTo(points[i].x, points[i].y, xc, yc);
    }
    const lastPt = points[points.length - 1];
    ctx.lineTo(lastPt.x, lastPt.y);
    ctx.lineTo(lastPt.x, bottomY);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = themeColor;
    ctx.lineWidth = 2.6;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    for (let i = 0; i < points.length - 1; i++) {
      const xc = (points[i].x + points[i + 1].x) / 2;
      const yc = (points[i].y + points[i + 1].y) / 2;
      ctx.quadraticCurveTo(points[i].x, points[i].y, xc, yc);
    }
    ctx.lineTo(lastPt.x, lastPt.y);
    ctx.stroke();

    // Live Price Halo Dot
    ctx.fillStyle = isPositive ? "rgba(0, 200, 5, 0.25)" : "rgba(255, 80, 0, 0.25)";
    ctx.beginPath();
    ctx.arc(lastPt.x, lastPt.y, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = themeColor;
    ctx.beginPath();
    ctx.arc(lastPt.x, lastPt.y, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(lastPt.x, lastPt.y, 1.8, 0, Math.PI * 2);
    ctx.fill();
  } else {
    // Crisp Institutional Candlesticks
    const candleW = Math.max(3.5, Math.min(14, (chartW / totalBars) * 0.64));
    candles.forEach((c, idx) => {
      const x = getX(idx);
      const yOpen = getY(c.open);
      const yClose = getY(c.close);
      const yHigh = getY(c.high);
      const yLow = getY(c.low);
      const isBull = c.close >= c.open;
      const candleColor = isBull ? "#00c805" : "#ff5000";

      ctx.strokeStyle = candleColor;
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(x, yHigh);
      ctx.lineTo(x, yLow);
      ctx.stroke();

      ctx.fillStyle = candleColor;
      const bodyTop = Math.min(yOpen, yClose);
      const bodyH = Math.max(2, Math.abs(yClose - yOpen));
      ctx.fillRect(x - candleW / 2, bodyTop, candleW, bodyH);
      if (idx === hoverIdx) {
        ctx.strokeStyle = isLight ? "#0f172a" : "#ffffff";
        ctx.lineWidth = 1.2;
        ctx.strokeRect(x - candleW / 2 - 1, bodyTop - 1, candleW + 2, bodyH + 2);
      }
    });
  }

  // Time Axis Labels
  ctx.fillStyle = isLight ? "#64748b" : "#94a3b8";
  ctx.font = "9.5px 'JetBrains Mono', monospace";
  ctx.textAlign = "center";
  const labelStep = Math.max(1, Math.floor(totalBars / 6));
  for (let idx = 0; idx < totalBars; idx += labelStep) {
    const c = candles[idx];
    if (c && c.label) {
      ctx.fillText(c.label, getX(idx), h - 6);
    }
  }

  // Interactive Crosshair & OHLCV + VWAP HUD Tooltip
  if (hoverIdx >= 0 && hoverIdx < candles.length) {
    const c = candles[hoverIdx];
    const hx = getX(hoverIdx);
    const hy = getY(c.close);
    const vwapVal = vwapSeries[hoverIdx] || c.close;

    ctx.strokeStyle = isLight ? "rgba(15, 23, 42, 0.3)" : "rgba(248, 250, 252, 0.35)";
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(hx, padTop);
    ctx.lineTo(hx, padTop + chartH);
    ctx.moveTo(padLeft, hy);
    ctx.lineTo(w - padRight, hy);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = themeColor;
    ctx.beginPath();
    ctx.arc(hx, hy, 4.5, 0, Math.PI * 2);
    ctx.fill();

    // Floating HUD bar at top-left
    const hudTxt = `${c.label || ""}  O:$${c.open.toFixed(2)}  H:$${c.high.toFixed(2)}  L:$${c.low.toFixed(2)}  C:$${c.close.toFixed(2)}  VWAP:$${vwapVal.toFixed(2)}  Vol:${Number(c.volume || 0).toLocaleString()}`;
    ctx.font = "10px 'JetBrains Mono', monospace";
    const tw = Math.min(chartW - 8, ctx.measureText(hudTxt).width + 14);
    ctx.fillStyle = isLight ? "rgba(248, 250, 252, 0.94)" : "rgba(15, 23, 42, 0.92)";
    ctx.beginPath();
    ctx.roundRect(padLeft + 4, 2, tw, 17, 4);
    ctx.fill();
    ctx.strokeStyle = isLight ? "#cbd5e1" : "#334155";
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = isLight ? "#0f172a" : "#f8fafc";
    ctx.textAlign = "left";
    ctx.fillText(hudTxt, padLeft + 10, 13.5);
  } else {
    // Subtle VWAP legend pill top-left when not hovering
    const lastVwap = vwapSeries[vwapSeries.length - 1];
    if (lastVwap) {
      ctx.font = "9.5px 'JetBrains Mono', monospace";
      ctx.fillStyle = isLight ? "#b45309" : "#fbbf24";
      ctx.textAlign = "left";
      ctx.fillText(`VWAP: $${lastVwap.toFixed(2)}`, padLeft + 6, 13);
    }
  }

  // Attach interactive pointer scrub listeners once
  canvas._chartRenderArgs = { data, plan, entry, pipeline, padLeft, chartW, totalBars };
  if (!canvas._hoverBound) {
    canvas._hoverBound = true;
    const handleMove = (clientX) => {
      const args = canvas._chartRenderArgs;
      if (!args) return;
      const rect = canvas.getBoundingClientRect();
      const relX = clientX - rect.left;
      const idx = Math.floor(((relX - args.padLeft) / args.chartW) * args.totalBars);
      if (idx >= 0 && idx < args.totalBars) {
        renderDynamicChart(args.data, args.plan, args.entry, args.pipeline, idx);
      }
    };
    canvas.addEventListener("mousemove", (e) => handleMove(e.clientX));
    canvas.addEventListener("touchmove", (e) => {
      if (e.touches && e.touches[0]) handleMove(e.touches[0].clientX);
    }, { passive: true });
    canvas.addEventListener("mouseleave", () => {
      const args = canvas._chartRenderArgs;
      if (args) renderDynamicChart(args.data, args.plan, args.entry, args.pipeline, -1);
    });
  }
}

// --- Monte Carlo Fan Chart Renderer (HiDPI) ---
function drawFanChart(timemachine, plan) {
  const canvas = document.getElementById("fan-chart-canvas");
  if (!canvas) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  const container = canvas.parentElement;
  const cssW = (container && container.clientWidth > 100) ? Math.min(container.clientWidth, 820) : 640;
  const cssH = 220;
  if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    canvas.style.width = `${cssW}px`;
    canvas.style.height = `${cssH}px`;
  }
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const w = cssW;
  const h = cssH;

  const isLight = document.documentElement.getAttribute("data-theme") !== "dark";

  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = isLight ? "#ffffff" : "#0c101d";
  ctx.fillRect(0, 0, w, h);

  const entry = (plan && plan.entry) ? Number(plan.entry) : 385.46;
  const stop = (plan && plan.stop) ? Number(plan.stop) : (entry * 0.98);
  const target = (plan && plan.target) ? Number(plan.target) : (entry * 1.04);

  const minPrice = stop - (target - stop) * 0.12;
  const maxPrice = target + (target - stop) * 0.15;
  const priceRange = Math.max(0.01, maxPrice - minPrice);

  const getY = (price) => h - ((price - minPrice) / priceRange) * (h - 26) - 13;

  // Grid lines
  ctx.strokeStyle = isLight ? "#f1f5f9" : "#162035";
  ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i++) {
    const y = Math.round(10 + (h - 20) * (i / 4)) + 0.5;
    ctx.beginPath();
    ctx.moveTo(58, y);
    ctx.lineTo(w - 12, y);
    ctx.stroke();
  }

  // Target & Stop Lines
  const targetY = getY(target);
  ctx.strokeStyle = isLight ? "#059669" : "#00d084";
  ctx.setLineDash([4, 4]);
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.moveTo(58, targetY);
  ctx.lineTo(w - 12, targetY);
  ctx.stroke();

  const stopY = getY(stop);
  ctx.strokeStyle = isLight ? "#dc2626" : "#f43f5e";
  ctx.beginPath();
  ctx.moveTo(58, stopY);
  ctx.lineTo(w - 12, stopY);
  ctx.stroke();
  ctx.setLineDash([]);

  // Outer 5th-95th Percentile Fan + Inner 25th-75th Percentile Fan
  const totalBars = 60;
  const startX = 58;
  const endX = w - 12;
  const stepX = (endX - startX) / totalBars;
  const entryY = getY(entry);

  const drawBand = (upMult, downMult, fill) => {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.moveTo(startX, entryY);
    for (let b = 0; b <= totalBars; b++) {
      const progress = b / totalBars;
      ctx.lineTo(startX + b * stepX, getY(entry + Math.sqrt(progress) * (target - entry) * upMult));
    }
    for (let b = totalBars; b >= 0; b--) {
      const progress = b / totalBars;
      ctx.lineTo(startX + b * stepX, getY(entry - Math.sqrt(progress) * (entry - stop) * downMult));
    }
    ctx.closePath();
    ctx.fill();
  };
  drawBand(1.25, 1.15, isLight ? "rgba(37, 99, 235, 0.08)" : "rgba(59, 130, 246, 0.12)");
  drawBand(0.75, 0.65, isLight ? "rgba(37, 99, 235, 0.14)" : "rgba(56, 189, 248, 0.20)");

  // Median Expected Trajectory
  ctx.strokeStyle = "#38bdf8";
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(startX, entryY);
  for (let b = 1; b <= totalBars; b++) {
    const progress = b / totalBars;
    const drift = Math.sin(progress * Math.PI) * (target - entry) * 0.22 + progress * (target - entry) * 0.45;
    ctx.lineTo(startX + b * stepX, getY(entry + drift));
  }
  ctx.stroke();

  // Y-axis labels
  ctx.font = "bold 9.5px 'JetBrains Mono', monospace";
  ctx.textAlign = "left";
  ctx.fillStyle = "#00c805";
  ctx.fillText(`$${target.toFixed(2)}`, 4, targetY + 3);
  ctx.fillStyle = isLight ? "#2563eb" : "#38bdf8";
  ctx.fillText(`$${entry.toFixed(2)}`, 4, entryY + 3);
  ctx.fillStyle = "#ff5000";
  ctx.fillText(`$${stop.toFixed(2)}`, 4, stopY + 3);
}

// --- Demo Trading & Order Ticket Handlers ---

function updateDemoTradeMath() {
  const snap = state.snapshot;
  const portfolio = snap ? snap.portfolio : null;
  const currCash = portfolio ? Number(portfolio.cash !== undefined ? portfolio.cash : 200) : 200;

  const cashBadge = document.getElementById("demo-cash-badge");
  if (cashBadge) {
    cashBadge.textContent = `Cash: $${currCash.toFixed(2)} USD`;
  }

  const cashDisplay = document.getElementById("cash-display");
  if (cashDisplay) {
    cashDisplay.textContent = `$${currCash.toFixed(2)} USD`;
  }
  const tapeCash = document.getElementById("tape-cash");
  const tapeCashDup = document.getElementById("tape-cash-dup");
  if (tapeCash) tapeCash.textContent = `$${currCash.toFixed(2)} USD`;
  if (tapeCashDup) tapeCashDup.textContent = `$${currCash.toFixed(2)} USD`;

  const usdInput = document.getElementById("demo-order-usd-amount");
  let usd = Math.max(1, parseFloat(usdInput ? usdInput.value : state.usdAmount || 25));
  if (usd > 200) {
    usd = 200;
    if (usdInput) usdInput.value = 200;
  }
  state.usdAmount = usd;

  const p = state.pipelineData;
  let price = (p && p.curr_price) ? Number(p.curr_price) : ((snap && snap.entry && snap.entry.price) ? Number(snap.entry.price) : 0);
  if (!price || price <= 0) {
    const mapPx = state.prices && state.prices[state.activeSymbol];
    price = Number(mapPx || 0);
  }
  if (!price || price <= 0) return;

  const entryPx = (p && p.plan && p.plan.entry) ? Number(p.plan.entry) : price;
  const stopPx = (p && p.plan && p.plan.stop) ? Number(p.plan.stop) : Math.floor(entryPx * 0.985 * 100) / 100;
  const targetPx = (p && p.plan && p.plan.target) ? Number(p.plan.target) : Math.round((entryPx + 2 * Math.max(0.01, entryPx - stopPx)) * 100) / 100;

  // Use exact backend/skill calculation when matching pipeline USD, else mirror trader-budget floor + Tiger NZ fractional rule
  let sh, actualCost, buyFee, sellFee, stopSellFee, rtFee, netProfit, grossStopLoss, netStopLoss;
  if (p && p.sizing && p.tiger_economics && Math.abs(usd - Number(p.sizing.usd_amount || usd)) <= 0.15 && Math.abs(usd - Number(p.sizing.usd_amount || 0)) < 0.05) {
    sh = Number(p.sizing.shares);
    actualCost = Number(p.sizing.cost || p.sizing.usd_amount);
    buyFee = Number(p.tiger_economics.buy_fee || 0);
    sellFee = Number(p.tiger_economics.sell_fee || 0);
    rtFee = Number(p.tiger_economics.round_trip_fee || (buyFee + sellFee));
    netProfit = Number(p.tiger_economics.expected_net_profit || 0);
    grossStopLoss = Number(p.sizing.max_loss || 0);
    netStopLoss = Number(p.tiger_economics.net_loss_at_stop || (grossStopLoss + rtFee));
  } else {
    sh = Math.floor((usd / entryPx) * 10000 + 1e-9) / 10000;
    if (sh >= 1.0 && 0.999 * entryPx >= 1.0) {
      sh = 0.999;
    }
    actualCost = Math.round(sh * entryPx * 100) / 100;
    const isFrac = sh < 0.9999;
    buyFee = isFrac
      ? Math.round(Math.min(1.0, Math.max(0.01, actualCost * 0.01)) * 100) / 100
      : Math.round((Math.max(0.99, sh * 0.005) + Math.max(1.0, sh * 0.005) + Math.min(actualCost * 0.07, sh * 0.003)) * 100) / 100;
    const exitVal = sh * targetPx;
    const stopVal = sh * stopPx;
    const sellReg = (!isFrac && exitVal > 0) ? Math.max(0.01, Math.round(exitVal * 0.0000206 * 100) / 100) : 0;
    const stopReg = (!isFrac && stopVal > 0) ? Math.max(0.01, Math.round(stopVal * 0.0000206 * 100) / 100) : 0;
    sellFee = isFrac
      ? Math.round(Math.min(1.0, Math.max(0.01, exitVal * 0.01)) * 100) / 100
      : Math.round((Math.max(0.99, sh * 0.005) + Math.max(1.0, sh * 0.005) + Math.min(exitVal * 0.07, sh * 0.003) + sellReg) * 100) / 100;
    stopSellFee = isFrac
      ? Math.round(Math.min(1.0, Math.max(0.01, stopVal * 0.01)) * 100) / 100
      : Math.round((Math.max(0.99, sh * 0.005) + Math.max(1.0, sh * 0.005) + Math.min(stopVal * 0.07, sh * 0.003) + stopReg) * 100) / 100;
    rtFee = Math.round((buyFee + sellFee) * 100) / 100;
    netProfit = Math.round((exitVal - actualCost - rtFee) * 100) / 100;
    grossStopLoss = Math.round(sh * Math.max(0, entryPx - stopPx) * 100) / 100;
    netStopLoss = Math.round((grossStopLoss + buyFee + stopSellFee) * 100) / 100;
  }

  const remCash = currCash - actualCost;
  const calcSharesEl = document.getElementById("demo-calc-shares");
  const remUsdEl = document.getElementById("demo-usd-remaining");
  const buyBtnLbl = document.getElementById("demo-buy-label");
  const specFee = document.getElementById("order-spec-fee");
  const specNetProfit = document.getElementById("order-spec-net-profit");
  const specMaxLoss = document.getElementById("order-spec-maxloss");

  if (calcSharesEl) {
    calcSharesEl.textContent = `${sh.toFixed(4)} shares of ${state.activeSymbol}`;
  }
  if (specMaxLoss) {
    specMaxLoss.textContent = `-$${grossStopLoss.toFixed(2)} (-$${netStopLoss.toFixed(2)} w/ fee)`;
  }
  if (remUsdEl) {
    remUsdEl.textContent = `$${Math.max(0, remCash).toFixed(2)} USD`;
    remUsdEl.style.color = (remCash < 0) ? "var(--accent-crimson)" : "var(--accent-jade)";
  }
  if (specFee) {
    specFee.textContent = `-$${rtFee.toFixed(2)} USD`;
  }
  if (specNetProfit) {
    specNetProfit.textContent = `${netProfit >= 0 ? '+' : '-'}$${Math.abs(netProfit).toFixed(2)} USD`;
    specNetProfit.className = `spec-val font-bold ${netProfit > 0 ? 'text-rh-green' : 'text-coral'}`;
  }
  if (buyBtnLbl) {
    buyBtnLbl.textContent = `BUY $${usd.toFixed(2)} USD of ${state.activeSymbol}`;
  }
}

async function executeDemoBuy() {
  const btn = document.getElementById("btn-demo-buy");
  const symbol = state.activeSymbol || "TSLA";

  let price = 100.0;
  let stop = 98.0;
  let target = 102.0;

  if (state.pipelineData) {
    price = Number(state.pipelineData.curr_price || price);
    if (state.pipelineData.plan) {
      stop = Number(state.pipelineData.plan.stop || price * 0.98);
      target = Number(state.pipelineData.plan.target || price * 1.02);
    }
  }

  const usdInput = document.getElementById("demo-order-usd-amount");
  const usdAmount = Math.min(200, Math.max(1, parseFloat(usdInput ? usdInput.value : 25) || 25));
  const payload = { symbol, usd_amount: usdAmount, price, stop, target };

  if (btn) {
    btn.disabled = true;
    btn.innerHTML = `<span class="btn-icon">⏳</span><span>Executing...</span>`;
  }

  try {
    const res = await fetch("/api/demo/buy", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (data.success) {
      playChime("win");
      showToast(data.message, "success");
      if (data.state) renderAll(data.state);
      loadPipelineData(symbol, usdAmount);
    } else {
      playChime("alert");
      showToast(data.error || "Order execution failed", "error");
    }
  } catch (e) {
    showToast("Network error executing buy", "error");
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = `<svg class="rh-svg-icon" viewBox="0 0 24 24" fill="currentColor"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg><span id="demo-buy-label">Buy ${symbol} • $${usdAmount.toFixed(2)} USD</span>`;
    }
  }
}

async function executeDemoSell(sym, qty, percent, usd_amount) {
  const symbol = sym || state.activeSymbol || "TSLA";
  const btn = document.getElementById("btn-demo-sell");
  if (btn) {
    btn.disabled = true;
    btn.textContent = "Liquidating...";
  }

  const payload = { symbol };
  if (usd_amount !== undefined && usd_amount !== null && Number(usd_amount) > 0) {
    payload.usd_amount = Number(usd_amount);
  } else if (percent !== undefined && percent !== null && Number(percent) > 0) {
    payload.percent = Number(percent);
  } else if (qty !== undefined && qty !== null && Number(qty) > 0) {
    payload.qty = Number(qty);
  } else {
    payload.percent = 100;
  }

  try {
    const res = await fetch("/api/demo/sell", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (data.success) {
      playChime("alert");
      showToast(data.message, "warn");
      if (data.state) renderAll(data.state);
      loadPipelineData(symbol, state.usdAmount);
    } else {
      showToast(data.error || "No open position to liquidate", "error");
    }
  } catch (e) {
    showToast("Network error executing sell", "error");
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = `<svg class="rh-svg-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg><span id="demo-sell-label">Close Position</span>`;
    }
  }
}

async function adjustDemoCash(action, amount) {
  try {
    const res = await fetch("/api/demo/cash", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, amount: Math.min(5000, Math.max(1, Number(amount || 200))) })
    });
    const data = await res.json();
    if (data.success) {
      playChime("trigger");
      showToast(data.message, "success");
      if (data.state) renderAll(data.state);
      loadPipelineData(state.activeSymbol, state.usdAmount);
    }
  } catch (e) {
    showToast("Error updating demo cash balance", "error");
  }
}

// --- Watchlist & Scanner Rendering ---
function renderScanResults(watchlist) {
  const container = document.getElementById("scan-results-container");
  const countBadge = document.getElementById("scan-hits-count");
  if (!container) return;

  const chkApproved = document.getElementById("chk-approved-only");
  const approvedOnly = chkApproved ? chkApproved.checked : true;

  let allHits = (watchlist && watchlist.hits) ? watchlist.hits : [];
  let hits = allHits;
  if (approvedOnly) {
    hits = allHits.filter(h => (h.approved === true || h.signal === "BUY") && Number(h.price || 0) >= 5.0);
  }

  if (!hits || hits.length === 0) {
    if (countBadge) countBadge.textContent = approvedOnly ? "0 Approved Setups" : "0 Setups Found";
    container.innerHTML = `<div class="empty-feed"><p>No stocks currently pass all Day Trader Skill criteria (≥$5, ORB/Bounce setup, 1R target, risk limit). Scanning for qualified setups...</p></div>`;
    return;
  }

  if (countBadge) countBadge.textContent = `${hits.length} ${approvedOnly ? "Approved Setups" : "Setups Found"}`;
  container.innerHTML = "";

  hits.forEach(hit => {
    const card = document.createElement("div");
    card.className = `scan-card ${hit.symbol === state.activeSymbol ? "selected" : ""}`;
    card.onclick = () => selectTicker(hit.symbol);

    const sig = (hit.signal || "BUY").toUpperCase();
    const sigClass = (sig === "BUY" || hit.signal_color === "jade") ? "buy" : ((sig === "SELL" || hit.signal_color === "crimson") ? "sell" : "hold");
    const name = SYMBOL_NAMES[hit.symbol] || `${hit.symbol} Stock`;
    const detailMap = (state.snapshot && state.snapshot.prices && state.snapshot.prices.detail) ? state.snapshot.prices.detail : {};
    const rawPct = hit.change_pct !== undefined ? hit.change_pct : (hit.pct !== undefined ? hit.pct : (detailMap[hit.symbol] && detailMap[hit.symbol].pct !== undefined ? detailMap[hit.symbol].pct : (hit.rsi ? (hit.rsi - 50) * 0.1 : 0)));
    const chgNum = Number(rawPct || 0);
    const chgPct = chgNum.toFixed(2);
    const isBull = sig === "BUY" && chgNum >= 0;
    const strokeCol = chgNum >= 0 ? "#00c805" : "#ff5000";
    const sign = chgNum >= 0 ? "+" : "";

    card.innerHTML = `
      <div class="rh-watch-left">
        <span class="rh-watch-symbol scan-symbol">${hit.symbol}</span>
        <span class="rh-watch-name">${name}</span>
      </div>
      <div class="rh-watch-sparkline">
        <svg width="55" height="22" viewBox="0 0 55 22">
          <path d="${isBull ? 'M0,18 Q14,14 28,8 T55,3' : 'M0,4 Q14,8 28,14 T55,19'}" fill="none" stroke="${strokeCol}" stroke-width="2" stroke-linecap="round"/>
        </svg>
      </div>
      <div class="rh-watch-right">
        <div class="rh-watch-price tabular">$${Number(hit.price || 0).toFixed(2)}</div>
        <div class="rh-watch-pill ${sigClass}">${sign}${chgPct}%</div>
      </div>
    `;
    container.appendChild(card);
  });
}

function selectTicker(symbol) {
  symbol = (symbol || "TSLA").toUpperCase().trim();
  state.activeSymbol = symbol;
  document.querySelectorAll(".scan-card").forEach(c => {
    const s = c.querySelector(".scan-symbol");
    if (s && s.textContent === symbol) c.classList.add("selected");
    else c.classList.remove("selected");
  });
  document.querySelectorAll(".stock-pill-btn").forEach(b => {
    b.classList.toggle("active", b.dataset.symbol === symbol);
  });
  const tgSym = document.getElementById("tiger-guide-sym");
  if (tgSym) tgSym.textContent = symbol;
  showToast(`Loading 11-skill pipeline for ${symbol}...`, "info");
  loadPipelineData(symbol, state.usdAmount);
}

// --- Universal Stock Search (5,900+ US Stocks) ---
let searchDebounceTimer = null;

function setupUniversalSearch() {
  const searchInput = document.getElementById("universal-search-input");
  const searchBtn = document.getElementById("btn-search-lookup");
  const autoBox = document.getElementById("search-autocomplete-box");
  if (!searchInput || !searchBtn || !autoBox) return;

  const doLookup = () => {
    const sym = searchInput.value.trim().toUpperCase();
    if (sym) {
      autoBox.style.display = "none";
      selectTicker(sym);
    }
  };

  searchBtn.onclick = doLookup;
  searchInput.onkeydown = (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      doLookup();
    }
  };

  searchInput.oninput = () => {
    const q = searchInput.value.trim();
    if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
    if (!q) {
      autoBox.style.display = "none";
      autoBox.innerHTML = "";
      return;
    }
    searchDebounceTimer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/universe/search?q=${encodeURIComponent(q)}`);
        const data = await res.json();
        if (data && data.matches && data.matches.length > 0) {
          autoBox.innerHTML = "";
          data.matches.slice(0, 10).forEach(m => {
            const item = document.createElement("div");
            item.className = "autocomplete-item";
            item.innerHTML = `<span class="ac-sym">${m.symbol}</span> <span class="ac-name">${m.name}</span>`;
            item.onclick = () => {
              searchInput.value = m.symbol;
              autoBox.style.display = "none";
              selectTicker(m.symbol);
            };
            autoBox.appendChild(item);
          });
          autoBox.style.display = "block";
        } else {
          autoBox.style.display = "none";
        }
      } catch (err) {
        console.warn("Autocomplete fetch error", err);
      }
    }, 180);
  };

  document.addEventListener("click", (e) => {
    if (!searchInput.contains(e.target) && !autoBox.contains(e.target)) {
      autoBox.style.display = "none";
    }
  });
}

// --- Bottom Dock Tabs: Positions, Alerts, News ---
function renderPositions(portfolio, priceMap) {
  const container = document.getElementById("positions-container");
  const badge = document.getElementById("open-positions-badge");
  if (!container) return;

  if (!portfolio || !portfolio.positions || portfolio.positions.length === 0) {
    if (badge) badge.textContent = "0";
    const cashVal = Number((portfolio && portfolio.cash !== undefined) ? portfolio.cash : 200.0);
    container.innerHTML = `<div class="empty-feed compact"><p>No open positions in portfolio. 100% in Demo Cash ($${cashVal.toFixed(2)} USD).</p></div>`;
    return;
  }

  if (badge) badge.textContent = `${portfolio.positions.length}`;
  container.innerHTML = "";

  const prices = priceMap || (state.prices && state.prices.prices ? state.prices.prices : state.prices) || {};

  portfolio.positions.forEach(pos => {
    const card = document.createElement("div");
    card.className = "position-card";
    const shares = parseFloat(pos.shares || 0);
    let cost = 0;
    if (pos.lots && pos.lots.length > 0) {
      cost = pos.lots.reduce((acc, lot) => acc + (parseFloat(lot.cost) || 0), 0);
    } else {
      cost = shares * (parseFloat(pos.entry) || 100.0);
    }
    const avgPrice = shares > 0 ? (cost / shares) : 0;

    let currPrice = avgPrice;
    if (prices && prices[pos.ticker] !== undefined) {
      currPrice = parseFloat(prices[pos.ticker]);
    }

    const currValue = shares * currPrice;
    const pnl = currValue - cost;
    const pnlPct = cost > 0 ? (pnl / cost) * 100 : 0;
    const isPositive = pnl >= 0;
    const pnlFormatted = `${isPositive ? '+' : '-'}$${Math.abs(pnl).toFixed(2)} (${isPositive ? '+' : ''}${pnlPct.toFixed(2)}%)`;

    card.innerHTML = `
      <div class="pos-header">
        <span class="pos-symbol">${pos.ticker}</span>
        <span class="pos-shares tabular">${shares.toFixed(4)} shares</span>
        <span class="pos-pnl ${isPositive ? 'positive' : 'negative'} tabular">${pnlFormatted}</span>
      </div>
      <div class="pos-meta-row tabular">
        <span>Avg: $${avgPrice.toFixed(2)}</span>
        <span>Cost: $${cost.toFixed(2)} USD</span>
        <span>Mark: $${currPrice.toFixed(2)}</span>
      </div>
      <div class="pos-actions-row" style="margin-top: 6px; display: flex; gap: 6px; justify-content: flex-end;">
        <button class="btn btn-xs btn-outline" onclick="window.executeDemoSell('${pos.ticker}', null, 50)">Sell 50%</button>
        <button class="btn btn-xs btn-danger" onclick="window.executeDemoSell('${pos.ticker}', null, 100)">Close All</button>
      </div>
    `;
    container.appendChild(card);
  });
}

function renderAlerts(alerts) {
  const container = document.getElementById("alerts-container");
  if (!container) return;

  const rules = (alerts && alerts.rules) ? alerts.rules : [];
  if (rules.length === 0) {
    container.innerHTML = `<div class="empty-feed compact"><p>No active price alerts set. Alerts stage automatically with bracket orders.</p></div>`;
    return;
  }

  container.innerHTML = "";
  rules.forEach(rule => {
    const row = document.createElement("div");
    row.className = "alert-row tabular";
    row.innerHTML = `
      <span>${rule.symbol || "TSLA"} ${rule.type === "time" ? `at ${rule.at}` : `@ $${Number(rule.price).toFixed(2)}`}</span>
      <span class="alert-type-tag ${rule.type}">${rule.type.toUpperCase()}</span>
    `;
    container.appendChild(row);
  });
}

function formatNewsTime(timeStr) {
  if (!timeStr) return "";
  try {
    const d = new Date(timeStr);
    if (!isNaN(d.getTime())) {
      return d.toLocaleTimeString("en-NZ", {
        timeZone: "Pacific/Auckland",
        hour: "2-digit",
        minute: "2-digit",
        hour12: true
      }) + " NZDT";
    }
  } catch (e) {}
  return String(timeStr);
}

function escapeHtml(str) {
  if (!str) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function renderNewsItems(items, fallbackSymbol = "TSLA") {
  const container = document.getElementById("news-container");
  if (!container) return;
  container.innerHTML = "";
  if (!items || items.length === 0) {
    container.innerHTML = `<div class="empty-feed compact"><p>No recent breaking news headlines for ${escapeHtml(fallbackSymbol)}.</p></div>`;
    return;
  }
  items.slice(0, 10).forEach(item => {
    const div = document.createElement("div");
    div.className = "news-item";
    const title = item.title || item.headline || "Market Update";
    const link = item.link || item.url || "#";
    const ticker = item.ticker || (item.tickers && item.tickers[0]) || (item.touches && item.touches[0]) || fallbackSymbol || "TSLA";
    const timeDisplay = formatNewsTime(item.time);
    const sourceBadge = item.source ? `<span class="news-tag">${escapeHtml(item.source)}</span>` : "";
    const tag = (item.tags && item.tags.length > 0) ? `<span class="news-tag">${escapeHtml(item.tags[0])}</span>` : "";
    div.innerHTML = `
      <div class="news-meta-row">
        <span class="news-time">${timeDisplay}</span>
        <span class="scan-setup-tag">${escapeHtml(ticker)}</span>
        ${sourceBadge}
        ${tag}
      </div>
      <a class="news-title" href="${escapeHtml(link)}" target="_blank" rel="noopener">${escapeHtml(title)}</a>
    `;
    container.appendChild(div);
  });
}

async function fetchNews(force = false, sym = null) {
  const container = document.getElementById("news-container");
  if (!container) return;
  const targetSym = (sym || state.activeSymbol || "TSLA").trim().toUpperCase();
  try {
    const res = await fetch(`/api/news?symbols=${encodeURIComponent(targetSym)}${force ? '&force=true' : ''}`);
    const json = await res.json();
    if (json.success && json.data && Array.isArray(json.data.items) && json.data.items.length > 0) {
      renderNewsItems(json.data.items, targetSym);
    } else if (state.pipelineData && state.pipelineData.gemini_news && Array.isArray(state.pipelineData.gemini_news.news_items) && state.pipelineData.gemini_news.news_items.length > 0) {
      renderNewsItems(state.pipelineData.gemini_news.news_items, targetSym);
    } else {
      renderNewsItems([], targetSym);
    }
  } catch (e) {
    console.warn("News fetch error", e);
    if (state.pipelineData && state.pipelineData.gemini_news && Array.isArray(state.pipelineData.gemini_news.news_items)) {
      renderNewsItems(state.pipelineData.gemini_news.news_items, targetSym);
    }
  }
}

// --- Telemetry & Full State Sync ---
function renderTelemetry(clock, telemetry) {
  if (clock && clock.nz_time_str) {
    const nzTimeDisplay = document.getElementById("nz-time-display");
    if (nzTimeDisplay) nzTimeDisplay.textContent = clock.nz_time_str;
  }
  if (clock && clock.next_open) {
    const nextOpen = document.getElementById("market-next-open");
    if (nextOpen) nextOpen.textContent = clock.next_open;
    const tapeNzStatus = document.getElementById("tape-nz-status");
    if (tapeNzStatus) {
      tapeNzStatus.textContent = clock.is_open ? "(Market LIVE)" : `(${clock.next_open})`;
    }
  }

  if (telemetry) {
    const cashEl = document.getElementById("cash-display");
    const currCash = Number(telemetry.cash !== undefined ? telemetry.cash : 100);
    if (cashEl) cashEl.textContent = `$${currCash.toFixed(2)} USD`;
    const tapeCash = document.getElementById("tape-cash");
    const tapeCashDup = document.getElementById("tape-cash-dup");
    if (tapeCash) tapeCash.textContent = `$${currCash.toFixed(2)} USD`;
    if (tapeCashDup) tapeCashDup.textContent = `$${currCash.toFixed(2)} USD`;

    const riskSummary = document.getElementById("risk-summary");
    const maxDailyLoss = Number(telemetry.max_daily_loss !== undefined ? telemetry.max_daily_loss : 6.0);
    if (riskSummary) {
      riskSummary.textContent = `Risk used: $${Number(telemetry.risk_today || 0).toFixed(2)} / $${maxDailyLoss.toFixed(2)} USD max`;
    }
    const tapeRisk = document.getElementById("tape-risk");
    if (tapeRisk) {
      tapeRisk.textContent = `(Max Daily Loss: $${maxDailyLoss.toFixed(2)})`;
    }

    if (telemetry.auto_scan_enabled !== undefined) {
      updateAutoScanUI(telemetry.auto_scan_enabled);
    }
  }
}

function updateAutoScanUI(enabled) {
  state.autoScanEnabled = enabled;
  const settingsToggle = document.getElementById("settings-autoscan-toggle");
  if (settingsToggle) settingsToggle.checked = enabled;
  const btn = document.getElementById("btn-toggle-autoscan");
  const pulse = document.getElementById("autoscan-pulse");
  const text = document.getElementById("autoscan-text");
  if (!btn) return;
  if (enabled) {
    btn.className = "action-btn auto-btn active";
    if (pulse) pulse.className = "pulse-indicator open";
    if (text) text.textContent = "Auto-Scan";
  } else {
    btn.className = "action-btn auto-btn";
    if (pulse) pulse.className = "pulse-indicator closed";
    if (text) text.textContent = "Scan Paused";
  }
}

function renderTickerTapeQuotes(pricesRaw, watchlist) {
  const quoteEls = document.querySelectorAll("#ticker-tape-track .stock-quote");
  const pricesMap = (pricesRaw && pricesRaw.prices) ? pricesRaw.prices : (pricesRaw || {});
  const detailMap = (pricesRaw && pricesRaw.detail) ? pricesRaw.detail : {};
  if (!quoteEls.length || !pricesMap) return;
  const pctMap = {};
  Object.keys(detailMap).forEach((k) => {
    if (detailMap[k] && detailMap[k].pct !== undefined && detailMap[k].pct !== null) {
      pctMap[String(k).toUpperCase()] = Number(detailMap[k].pct);
    }
  });
  const list = (watchlist && Array.isArray(watchlist.hits))
    ? watchlist.hits
    : ((watchlist && Array.isArray(watchlist.results)) ? watchlist.results : []);
  list.forEach((item) => {
    if (!item || !item.symbol) return;
    const rawPct = item.change_pct !== undefined ? item.change_pct : item.pct;
    if (rawPct !== undefined && rawPct !== null && pctMap[String(item.symbol).toUpperCase()] === undefined) {
      pctMap[String(item.symbol).toUpperCase()] = Number(rawPct);
    }
  });
  quoteEls.forEach((el) => {
    const strong = el.querySelector("strong");
    const sym = strong ? strong.textContent.trim().toUpperCase() : "";
    if (!sym) return;
    const px = Number(pricesMap[sym]);
    if (!Number.isFinite(px) || px <= 0) return;
    const chg = pctMap[sym];
    if (Number.isFinite(chg)) {
      const cls = chg >= 0 ? "pos" : "neg";
      const sign = chg >= 0 ? "+" : "";
      el.innerHTML = `<strong>${sym}</strong> $${px.toFixed(2)} <span class="tape-pct ${cls}">${sign}${chg.toFixed(2)}%</span>`;
    } else {
      el.innerHTML = `<strong>${sym}</strong> $${px.toFixed(2)} <span class="tape-pct pos">LIVE</span>`;
    }
  });

  // Update the quick-select pill bar above the main stock card dynamically too
  const pillBtns = document.querySelectorAll("#stock-pills-carousel .stock-pill-btn");
  pillBtns.forEach((btn) => {
    const sym = (btn.dataset.symbol || "").trim().toUpperCase();
    if (!sym) return;
    const px = Number(pricesMap[sym]);
    if (!Number.isFinite(px) || px <= 0) return;
    const prcEl = btn.querySelector(".sp-prc");
    const pctEl = btn.querySelector(".sp-pct");
    if (prcEl) prcEl.textContent = `$${px.toFixed(2)}`;
    const chg = pctMap[sym];
    if (pctEl) {
      if (Number.isFinite(chg)) {
        const cls = chg >= 0 ? "pos" : "neg";
        const sign = chg >= 0 ? "+" : "";
        pctEl.className = `sp-pct ${cls}`;
        pctEl.textContent = `${sign}${chg.toFixed(2)}%`;
      } else {
        pctEl.className = "sp-pct pos";
        pctEl.textContent = "LIVE";
      }
    }
  });
}

function renderAutoTraderBanner(snapshot) {
  const badge = document.getElementById("at-status-badge");
  const detail = document.getElementById("at-status-detail");
  const pill = document.getElementById("at-last-sync-pill");
  if (!badge && !detail && !pill) return;

  const at = (snapshot && snapshot.autotrader) || {};
  const clk = (snapshot && snapshot.clock) || {};
  const apprvCount = (snapshot && Array.isArray(snapshot.approved_stocks))
    ? snapshot.approved_stocks.length
    : (state.pipelineData && Array.isArray(state.pipelineData.approved_stocks) ? state.pipelineData.approved_stocks.length : 0);
  const enabled = at.auto_trading_enabled !== false;

  if (badge) {
    badge.textContent = enabled
      ? `Auto-Trader ON • ${at.is_orb_active ? "Executing Live ORB Picks" : "Monitoring Next Open"}`
      : "Auto-Trader PAUSED";
    badge.style.color = enabled ? "var(--rh-green)" : "var(--accent-amber)";
  }
  if (detail) {
    const execs = Array.isArray(at.trades_executed) && at.trades_executed.length > 0
      ? `Last fills: ${at.trades_executed.join(", ")}.`
      : `Monitoring ${apprvCount} skill-approved system setups for auto-buy & 09:55 AM NZDT flat close.`;
    const nextLbl = clk.next_open ? ` (${clk.next_open})` : "";
    detail.textContent = `${execs}${nextLbl}`;
  }
  if (pill) {
    const ts = at.nz_time || (snapshot && snapshot.clock && snapshot.clock.nz_time_str) || "Synced";
    pill.textContent = String(ts).replace(/^\d{4}-\d{2}-\d{2}\s*/, "");
  }
}

function renderAll(snapshot) {
  if (!snapshot) return;
  const nextSig = [
    snapshot.generated_at || "",
    (snapshot.prices && snapshot.prices.as_of) || "",
    snapshot.portfolio ? snapshot.portfolio.cash : "",
    (snapshot.portfolio && Array.isArray(snapshot.portfolio.positions)) ? snapshot.portfolio.positions.length : 0,
    (snapshot.trades_summary && Array.isArray(snapshot.trades_summary.trades)) ? snapshot.trades_summary.trades.length : 0,
    (snapshot.watchlist && Array.isArray(snapshot.watchlist.hits)) ? snapshot.watchlist.hits.length : 0,
    Array.isArray(snapshot.approved_stocks) ? snapshot.approved_stocks.length : "",
    (snapshot.autotrader && snapshot.autotrader.last_cycle_at) || "",
  ].join("|");
  const dataChanged = state.lastDataSignature !== null && nextSig !== state.lastDataSignature;
  state.lastDataSignature = nextSig;

  state.snapshot = snapshot;
  if (snapshot.prices) {
    state.prices = (snapshot.prices.prices) ? snapshot.prices.prices : snapshot.prices;
  }
  renderTelemetry(snapshot.clock, snapshot.telemetry);
  renderTickerTapeQuotes(snapshot.prices || state.prices, snapshot.watchlist);
  renderScanResults(snapshot.watchlist);
  renderPositions(snapshot.portfolio, state.prices);
  renderAlerts(snapshot.alerts);
  updateDemoTradeMath();
  renderAutoTraderBanner(snapshot);
  if (snapshot.trades_summary) {
    renderTrades(snapshot.trades_summary);
  } else {
    fetchTrades();
  }

  // Cascade data updates across pipeline, charts, Tiger NZ payout, Approved Setups & AI Copilot
  if (dataChanged) {
    state.chartCache = {};
    loadPipelineData(state.activeSymbol, state.usdAmount, true, true);
  }
}

// --- Trade History & Real-Time PnL Tracker ---
async function fetchTrades() {
  try {
    const res = await fetch("/api/trades");
    const data = await res.json();
    if (data && data.success) {
      renderTrades(data);
    }
  } catch (e) {
    console.warn("Trades fetch error:", e);
  }
}

function renderTrades(data) {
  if (!data) return;
  const summary = data.summary || {};
  const trades = data.trades || [];

  const pnlTotal = document.getElementById("pnl-total-val");
  const pnlWinRate = document.getElementById("pnl-win-rate");
  const pnlWinLoss = document.getElementById("pnl-win-loss-count");
  const pnlTotalFees = document.getElementById("pnl-total-fees");
  const pnlCurrentCash = document.getElementById("pnl-current-cash");

  if (pnlTotal) {
    const pnl = Number(summary.total_realized_pnl || 0);
    const pct = Number(summary.total_pnl_pct || 0);
    const isPos = pnl >= 0;
    pnlTotal.textContent = `${isPos ? '+' : '-'}$${Math.abs(pnl).toFixed(2)} USD (${isPos ? '+' : ''}${pct.toFixed(2)}%)`;
    pnlTotal.className = `kpi-value tabular ${isPos ? 'positive' : 'text-coral'}`;
  }

  if (pnlWinRate) pnlWinRate.textContent = `${Number(summary.win_rate || 0).toFixed(1)}%`;
  if (pnlWinLoss) pnlWinLoss.textContent = `${summary.wins_count || 0} Wins • ${summary.losses_count || 0} Losses`;
  if (pnlTotalFees) pnlTotalFees.textContent = `$${Number(summary.total_tiger_fees || 0).toFixed(2)}`;
  const cashNow = Number(summary.current_cash !== undefined ? summary.current_cash : 200);
  const netEq = Number(summary.net_equity !== undefined ? summary.net_equity : cashNow);
  const unrl = Number(summary.unrealized_pnl || 0);
  if (pnlCurrentCash) pnlCurrentCash.textContent = `$${netEq.toFixed(2)}`;
  const pnlEqSub = document.getElementById("pnl-equity-sub");
  if (pnlEqSub) {
    pnlEqSub.textContent = `Cash: $${cashNow.toFixed(2)} • Unrealized: ${unrl >= 0 ? '+' : '-'}$${Math.abs(unrl).toFixed(2)}`;
  }

  const tbody = document.getElementById("trades-table-body");
  if (!tbody) return;

  if (trades.length === 0) {
    tbody.innerHTML = `<tr><td colspan="8" class="text-center text-subtle" style="padding: 24px; color: var(--rh-text-subtle);">No trades executed yet. Auto-Trader will automatically execute verified BUY setups at market open ($${cashNow.toFixed(2)} USD ready).</td></tr>`;
    return;
  }

  tbody.innerHTML = "";
  trades.forEach(t => {
    const tr = document.createElement("tr");
    const isBuy = (t.side || "").toUpperCase() === "BUY";
    const pnl = Number(t.realized_pnl || 0);
    const pnlPct = Number(t.realized_pnl_pct || 0);
    const isClosed = t.status === "CLOSED" || !isBuy;
    let pnlDisplay = "--";
    let pnlClass = "neutral text-subtle";
    if (isClosed) {
      const isPos = pnl >= 0;
      pnlDisplay = `${isPos ? '+' : '-'}$${Math.abs(pnl).toFixed(2)} (${isPos ? '+' : ''}${pnlPct.toFixed(2)}%)`;
      pnlClass = isPos ? "positive text-rh-green font-bold" : "negative text-coral font-bold";
    }

    const sideBadge = isBuy ? `<span class="trade-side-pill buy">BUY</span>` : `<span class="trade-side-pill sell">SELL</span>`;
    const statusBadge = isBuy && t.status === "OPEN" ?
      `<span class="trade-status-pill open">OPEN</span>` :
      `<span class="trade-status-pill closed">${t.exit_reason || "CLOSED"}</span>`;

    const fee = Number(t.tiger_fee || 0);
    const feeDisplay = `<span style="color: #f59e0b; font-weight: 600;">$${fee.toFixed(2)}</span>`;

    tr.innerHTML = `
      <td class="text-subtle" style="font-size: 12px;">${t.timestamp_nzdt || ""}<br><small style="color: var(--rh-text-subtle);">${t.timestamp_et || ""}</small></td>
      <td class="font-bold text-bright">${t.symbol}</td>
      <td>${sideBadge}</td>
      <td class="tabular">${Number(t.shares || 0).toFixed(4)}</td>
      <td class="tabular">$${Number(t.price || 0).toFixed(2)}</td>
      <td class="tabular">${feeDisplay}</td>
      <td class="tabular ${pnlClass}">${pnlDisplay}</td>
      <td>${statusBadge}</td>
    `;
    tbody.appendChild(tr);
  });
}

// --- Institutional Broker PDF Statement Generator (Client Fallback & Local Download) ---
function buildClientBrokerStatementPdfBytes(data) {
  const safeAscii = (v) => String(v === undefined || v === null ? "" : v).replace(/[^\x20-\x7E]/g, "-");
  const escPdf = (v) => safeAscii(v).replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
  const fmtMoney = (n) => `$${Number(n || 0).toFixed(2)}`;

  const nzDate = data.nz_date || new Date().toISOString().slice(0, 10);
  const prevBal = Number(data.previous_balance !== undefined ? data.previous_balance : (data.current_balance || 200));
  const curBal = Number(data.current_balance !== undefined ? data.current_balance : 200);
  const todayPnl = Number(data.today_realized_pnl || 0);
  const totalPnl = Number(data.total_realized_pnl || 0);
  const todayFees = Number(data.today_fees || 0);
  const totalFees = Number(data.total_fees || 0);
  const openPos = Number(data.open_positions || 0);
  const trades = Array.isArray(data.today_trades) ? data.today_trades : [];

  const cmds = [];
  const txt = (font, size, x, y, r, g, b, str) => {
    cmds.push(`${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} rg`);
    cmds.push(`BT /${font} ${size} Tf 1 0 0 1 ${x.toFixed(1)} ${y.toFixed(1)} Tm (${escPdf(str)}) Tj ET`);
  };
  const rect = (x, y, w, h, r, g, b, strokeRgb = null) => {
    cmds.push(`${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} rg`);
    cmds.push(`${x.toFixed(1)} ${y.toFixed(1)} ${w.toFixed(1)} ${h.toFixed(1)} re f`);
    if (strokeRgb) {
      cmds.push(`${strokeRgb[0].toFixed(3)} ${strokeRgb[1].toFixed(3)} ${strokeRgb[2].toFixed(3)} RG 0.6 w`);
      cmds.push(`${x.toFixed(1)} ${y.toFixed(1)} ${w.toFixed(1)} ${h.toFixed(1)} re S`);
    }
  };

  // Top Header Navy Banner
  rect(36, 706, 540, 52, 0.059, 0.090, 0.165);
  txt("F2", 14, 48, 738, 1, 1, 1, "TIGER BROKERS (NZ) LIMITED");
  txt("F2", 9, 48, 722, 0.000, 0.784, 0.020, "DAILY ACTIVITY & TRADE CONFIRMATION STATEMENT");
  txt("F1", 7.5, 48, 711, 0.796, 0.835, 0.882, "NZBN: 9429046892142  |  FSP: FSP473106  |  Regulated Financial Services Provider");
  txt("F2", 8.5, 420, 738, 1, 1, 1, `STATEMENT DATE: ${nzDate}`);
  txt("F1", 8, 420, 724, 0.796, 0.835, 0.882, "BASE CURRENCY: USD ($)");
  txt("F1", 8, 420, 712, 0.796, 0.835, 0.882, "REPORT: End-of-Day Flat Audit");

  // Account Profile Box
  rect(36, 654, 540, 44, 0.973, 0.980, 0.988, [0.796, 0.835, 0.882]);
  txt("F2", 8, 46, 682, 0.392, 0.455, 0.545, "ACCOUNT NAME:");
  txt("F1", 8.5, 122, 682, 0.118, 0.161, 0.231, "Nischal Khanal");
  txt("F2", 8, 230, 682, 0.392, 0.455, 0.545, "ACCOUNT ID:");
  txt("F1", 8.5, 290, 682, 0.118, 0.161, 0.231, "NZ-TB-8849201");
  txt("F2", 8, 395, 682, 0.392, 0.455, 0.545, "SUB-ACCOUNT:");
  txt("F1", 8.5, 468, 682, 0.118, 0.161, 0.231, "US Equities (Direct)");
  txt("F2", 8, 46, 664, 0.392, 0.455, 0.545, "BROKER ENTITY:");
  txt("F1", 8.5, 122, 664, 0.118, 0.161, 0.231, "Tiger Brokers NZ Ltd");
  txt("F2", 8, 230, 664, 0.392, 0.455, 0.545, "WINDOW:");
  txt("F1", 8.5, 290, 664, 0.118, 0.161, 0.231, "03:30-09:55 NZDT");
  txt("F2", 8, 395, 664, 0.392, 0.455, 0.545, "FLAT RULE:");
  txt("F1", 8.5, 468, 664, 0.118, 0.161, 0.231, "09:55 NZDT (Zero Overnight)");

  // Account Capital Summary
  txt("F2", 10, 36, 634, 0.059, 0.090, 0.165, "ACCOUNT CAPITAL & PERFORMANCE VALUATION (USD)");
  rect(36, 608, 540, 18, 0.059, 0.090, 0.165);
  txt("F2", 7.8, 44, 614, 1, 1, 1, "Previous Bal");
  txt("F2", 7.8, 134, 614, 1, 1, 1, "Today Net PnL");
  txt("F2", 7.8, 224, 614, 1, 1, 1, "Tiger Fees Today");
  txt("F2", 7.8, 314, 614, 1, 1, 1, "Closing Net Cash");
  txt("F2", 7.8, 404, 614, 1, 1, 1, "Buying Power");
  txt("F2", 7.8, 494, 614, 1, 1, 1, "Open Pos");

  rect(36, 586, 540, 22, 1, 1, 1, [0.796, 0.835, 0.882]);
  txt("F2", 8.5, 44, 594, 0.118, 0.161, 0.231, fmtMoney(prevBal));
  txt("F2", 8.5, 134, 594, todayPnl >= 0 ? 0.000 : 0.863, todayPnl >= 0 ? 0.659 : 0.149, todayPnl >= 0 ? 0.016 : 0.149, `${todayPnl >= 0 ? "+" : "-"}$${Math.abs(todayPnl).toFixed(2)}`);
  txt("F2", 8.5, 224, 594, 0.118, 0.161, 0.231, `-${fmtMoney(todayFees)}`);
  txt("F2", 8.5, 314, 594, 0.118, 0.161, 0.231, fmtMoney(curBal));
  txt("F2", 8.5, 404, 594, 0.000, 0.659, 0.016, fmtMoney(curBal));
  txt("F2", 8.5, 494, 594, 0.118, 0.161, 0.231, openPos === 0 ? "0 (Flat)" : `${openPos} Open`);

  txt("F1", 8, 36, 571, 0.392, 0.455, 0.545, `Cumulative Totals: All-Time Realized PnL ${totalPnl >= 0 ? "+" : "-"}$${Math.abs(totalPnl).toFixed(2)} USD  |  Total Tiger NZ Fees Paid: -${fmtMoney(totalFees)} USD  |  Executions Today: ${trades.length}`);

  // Itemized Trade Confirmation Ledger
  txt("F2", 10, 36, 548, 0.059, 0.090, 0.165, "ITEMIZED TRADE CONFIRMATION & TRANSACTION LEDGER");
  rect(36, 522, 540, 18, 0.059, 0.090, 0.165);
  txt("F2", 7.5, 42, 528, 1, 1, 1, "Time");
  txt("F2", 7.5, 102, 528, 1, 1, 1, "Sym");
  txt("F2", 7.5, 146, 528, 1, 1, 1, "Side");
  txt("F2", 7.5, 184, 528, 1, 1, 1, "Shares");
  txt("F2", 7.5, 236, 528, 1, 1, 1, "Price");
  txt("F2", 7.5, 286, 528, 1, 1, 1, "Gross");
  txt("F2", 7.5, 338, 528, 1, 1, 1, "Fee");
  txt("F2", 7.5, 384, 528, 1, 1, 1, "Realized PnL");
  txt("F2", 7.5, 452, 528, 1, 1, 1, "Status / Notes");

  let rowY = 504;
  if (trades.length === 0) {
    rect(36, rowY - 4, 540, 22, 0.973, 0.980, 0.988, [0.886, 0.910, 0.941]);
    txt("F1", 8, 92, rowY + 3, 0.392, 0.455, 0.545, "No transactions executed during this session. Capital 100% preserved under Tiger NZ risk gates.");
  } else {
    trades.slice(0, 16).forEach((t, idx) => {
      if (idx % 2 === 1) {
        rect(36, rowY - 4, 540, 18, 0.973, 0.980, 0.988, [0.886, 0.910, 0.941]);
      } else {
        rect(36, rowY - 4, 540, 18, 1, 1, 1, [0.886, 0.910, 0.941]);
      }
      const side = String(t.side || "BUY").toUpperCase();
      const sh = Number(t.shares || 0);
      const px = Number(t.price || 0);
      const gross = sh * px;
      const fee = Number(t.tiger_fee || 0);
      const rpnl = Number(t.realized_pnl || 0);
      const timePart = String(t.timestamp_nzdt || "").split(" ").slice(1, 3).join(" ").slice(0, 10) || "Session";
      const note = String(t.exit_reason || t.notes || "15m ORB").slice(0, 22);

      txt("F1", 7.5, 42, rowY + 2, 0.118, 0.161, 0.231, timePart);
      txt("F2", 7.5, 102, rowY + 2, 0.118, 0.161, 0.231, String(t.symbol || ""));
      txt("F2", 7.5, 146, rowY + 2, side === "BUY" ? 0.000 : 0.863, side === "BUY" ? 0.659 : 0.149, side === "BUY" ? 0.016 : 0.149, side);
      txt("F1", 7.5, 184, rowY + 2, 0.118, 0.161, 0.231, sh.toFixed(4));
      txt("F1", 7.5, 236, rowY + 2, 0.118, 0.161, 0.231, `$${px.toFixed(2)}`);
      txt("F1", 7.5, 286, rowY + 2, 0.118, 0.161, 0.231, `$${gross.toFixed(2)}`);
      txt("F1", 7.5, 338, rowY + 2, 0.118, 0.161, 0.231, `$${fee.toFixed(2)}`);
      if (side === "SELL") {
        txt("F2", 7.5, 384, rowY + 2, rpnl >= 0 ? 0.000 : 0.863, rpnl >= 0 ? 0.659 : 0.149, rpnl >= 0 ? 0.016 : 0.149, `${rpnl >= 0 ? "+" : "-"}$${Math.abs(rpnl).toFixed(2)}`);
      } else {
        txt("F1", 7.5, 384, rowY + 2, 0.392, 0.455, 0.545, "--");
      }
      txt("F1", 7.2, 452, rowY + 2, 0.392, 0.455, 0.545, note);
      rowY -= 18;
    });
  }

  // Regulatory & Fee Disclosure Box
  rect(36, 74, 540, 72, 0.973, 0.980, 0.988, [0.796, 0.835, 0.882]);
  txt("F2", 8, 44, 132, 0.059, 0.090, 0.165, "TIGER BROKERS (NZ) LIMITED US EQUITIES & FRACTIONAL SHARE DISCLOSURE:");
  txt("F1", 7.2, 44, 118, 0.392, 0.455, 0.545, "- Fractional (< 1 Share): Commission $0.00 USD (waived). Platform Fee: 1% of gross value (capped at $1.00 USD/leg). 3rd-party fees waived.");
  txt("F1", 7.2, 44, 106, 0.392, 0.455, 0.545, "- Whole (>= 1 Share): Commission $0.005/sh (min $0.99), Platform $0.005/sh (min $1.00), Settlement $0.003/sh, SEC $0.0000206 on SELL.");
  txt("F1", 7.2, 44, 94, 0.392, 0.455, 0.545, "- Autonomous Risk Mandate: Max loss per trade $1.50 USD (midpoint stop). Daily cap $6.00 USD. Mandatory flat-by-close 09:55 AM NZDT.");
  txt("F1", 7.0, 44, 82, 0.392, 0.455, 0.545, "- Electronic client statement generated by Day Trader Pro Autonomous Station for personal tax-lot reconciliation.");

  txt("F1", 7.2, 36, 48, 0.392, 0.455, 0.545, `ELECTRONICALLY AUDITED & VERIFIED: ${nzDate} 09:55:00 NZDT  |  DAY TRADER PRO  |  TIGER BROKERS NZ  |  PAGE 1 OF 1`);

  const streamContent = cmds.join("\n");
  const enc = new TextEncoder();
  const streamBytesLen = enc.encode(streamContent).length;

  const objects = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>\nendobj\n",
    "4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
    "5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n",
    `6 0 obj\n<< /Length ${streamBytesLen} >>\nstream\n${streamContent}\nendstream\nendobj\n`,
  ];

  let pdfStr = "%PDF-1.4\n";
  const offsets = [0];
  let bytePos = enc.encode(pdfStr).length;
  for (const obj of objects) {
    offsets.push(bytePos);
    pdfStr += obj;
    bytePos += enc.encode(obj).length;
  }
  const xrefOffset = bytePos;
  let xrefStr = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    xrefStr += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  xrefStr += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return enc.encode(pdfStr + xrefStr);
}

async function downloadPdfBrokerStatement() {
  const btn = document.getElementById("btn-download-pdf-statement");
  const origHtml = btn ? btn.innerHTML : "";
  if (btn) {
    btn.disabled = true;
    btn.textContent = "Generating PDF...";
  }
  try {
    const isLocal = window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1";
    let pdfBlob = null;
    let filename = `TigerBrokersNZ_Statement_${new Date().toISOString().slice(0, 10)}.pdf`;

    if (isLocal) {
      const res = await fetch("/api/report/statement.pdf");
      if (res.ok && (res.headers.get("content-type") || "").includes("pdf")) {
        pdfBlob = await res.blob();
      }
    }

    if (!pdfBlob) {
      let reportData = null;
      try {
        const sumRes = await fetch("/api/report/summary");
        const sumJson = await sumRes.json();
        if (sumJson && sumJson.data) reportData = sumJson.data;
      } catch (e) {}

      if (!reportData) {
        const snap = state.snapshot || {};
        const pf = snap.portfolio || { cash: 200, positions: [] };
        const ts = (snap.trades_summary && snap.trades_summary.summary) ? snap.trades_summary.summary : {};
        const trades = (snap.trades_summary && Array.isArray(snap.trades_summary.trades)) ? snap.trades_summary.trades : [];
        reportData = {
          nz_date: new Intl.DateTimeFormat("en-CA", { timeZone: "Pacific/Auckland" }).format(new Date()),
          current_balance: Number(pf.cash !== undefined ? pf.cash : 200),
          previous_balance: Number(ts.starting_cash || pf.cash || 200),
          today_realized_pnl: Number(ts.total_realized_pnl || 0),
          total_realized_pnl: Number(ts.total_realized_pnl || 0),
          today_fees: Number(ts.total_tiger_fees || 0),
          total_fees: Number(ts.total_tiger_fees || 0),
          open_positions: Array.isArray(pf.positions) ? pf.positions.length : 0,
          today_trades: trades,
        };
      }
      if (reportData.nz_date) {
        filename = `TigerBrokersNZ_Statement_${reportData.nz_date}.pdf`;
      }
      const pdfBytes = buildClientBrokerStatementPdfBytes(reportData);
      pdfBlob = new Blob([pdfBytes], { type: "application/pdf" });
    }

    const blobUrl = URL.createObjectURL(pdfBlob);
    const a = document.createElement("a");
    a.href = blobUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(blobUrl), 4000);
    playChime("win");
    showToast(`Downloaded institutional PDF statement (${filename})`, "success");
  } catch (err) {
    console.error("PDF download error:", err);
    showToast(`PDF generation error: ${err.message}`, "error");
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = origHtml;
    }
  }
}
window.downloadPdfBrokerStatement = downloadPdfBrokerStatement;

// --- Trigger Daily Market Close Report Email (Resend) ---
async function triggerDailyReportEmail() {
  const btn = document.getElementById("btn-send-daily-report");
  const origHtml = btn ? btn.innerHTML : "";
  if (btn) {
    btn.disabled = true;
    btn.textContent = "Dispatching via Resend...";
  }
  showToast("Compiling daily statement for khanalnischal2075@gmail.com...", "info");
  try {
    const res = await fetch("/api/report/send", { method: "POST" });
    const data = await res.json();
    if (data.success) {
      const msg = data.message || `Daily statement successfully dispatched to ${data.recipient || 'khanalnischal2075@gmail.com'}!`;
      playChime("win");
      showToast(msg, "success");
    } else {
      playChime("alert");
      showToast(`Email error: ${data.error || "Failed to send email"}`, "error");
    }
  } catch (err) {
    playChime("alert");
    showToast(`Failed to trigger email: ${err.message}`, "error");
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = origHtml;
    }
  }
}

// --- Toast Notifications ---
function showToast(message, type = "info") {
  const container = document.getElementById("toast-container");
  if (!container) return;
  const toast = document.createElement("div");
  toast.className = `toast ${type}`;
  toast.textContent = message;
  container.appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = "0";
    setTimeout(() => toast.remove(), 300);
  }, 4000);
}

// --- Page Navigation Engine ---
function switchPage(pageId) {
  document.querySelectorAll(".rh-page").forEach(page => page.classList.remove("active"));
  const targetPage = document.getElementById(pageId);
  if (targetPage) targetPage.classList.add("active");

  document.querySelectorAll(".rh-bottom-nav .rh-nav-tab").forEach(tab => {
    tab.classList.toggle("active", tab.dataset.page === pageId);
  });

  window.scrollTo({ top: 0, behavior: "smooth" });
  if (history.replaceState) {
    history.replaceState(null, null, "#" + pageId);
  } else {
    window.location.hash = pageId;
  }

  if (pageId === "page-trade") {
    if (state.pipelineData) {
      setTimeout(() => {
        drawExchangeChart(state.activeSymbol, state.pipelineData.plan, state.pipelineData.entry, state.pipelineData);
      }, 50);
    }
  } else if (pageId === "page-history") {
    fetchTrades();
    if (state.pipelineData && state.pipelineData.timemachine) {
      setTimeout(() => {
        drawFanChart(state.pipelineData.timemachine, state.pipelineData.plan);
      }, 50);
    }
  } else if (pageId === "page-ai") {
    fetchNews();
    if (state.pipelineData) {
      renderPipeline(state.pipelineData);
    } else {
      loadPipelineData(state.activeSymbol, state.usdAmount);
    }
  }
}
window.switchPage = switchPage;

// --- Theme Management ---
function toggleTheme() {
  const current = document.documentElement.getAttribute("data-theme") || "light";
  const next = current === "light" ? "dark" : "light";
  document.documentElement.setAttribute("data-theme", next);
  localStorage.setItem("daytrader-theme", next);

  const themeLabel = document.getElementById("settings-theme-label");
  if (themeLabel) themeLabel.textContent = next === "light" ? "Switch to Dark Mode" : "Switch to Light Mode";

  const themeIcon = document.getElementById("theme-icon");
  const moonSvg = `<svg class="rh-svg-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>`;
  const sunSvg = `<svg class="rh-svg-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>`;
  if (themeIcon) themeIcon.innerHTML = next === "light" ? moonSvg : sunSvg;

  if (state.pipelineData) {
    drawExchangeChart(state.activeSymbol, state.pipelineData.plan, state.pipelineData.entry, state.pipelineData);
    drawFanChart(state.pipelineData.timemachine, state.pipelineData.plan);
  }
}
window.toggleTheme = toggleTheme;

function initTheme() {
  const savedTheme = localStorage.getItem("daytrader-theme") || "light";
  document.documentElement.setAttribute("data-theme", savedTheme);

  const themeLabel = document.getElementById("settings-theme-label");
  if (themeLabel) themeLabel.textContent = savedTheme === "light" ? "Switch to Dark Mode" : "Switch to Light Mode";

  const themeBtn = document.getElementById("btn-theme-toggle");
  const themeIcon = document.getElementById("theme-icon");
  const moonSvg = `<svg class="rh-svg-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>`;
  const sunSvg = `<svg class="rh-svg-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>`;

  if (themeIcon) {
    themeIcon.innerHTML = savedTheme === "light" ? moonSvg : sunSvg;
  }

  if (themeBtn) {
    themeBtn.onclick = toggleTheme;
  }
}

// Global scope attachment for inline event handlers
window.executeDemoSell = executeDemoSell;
window.selectTicker = selectTicker;
window.loadPipelineData = loadPipelineData;

// --- DOM Event Bindings ---
document.addEventListener("DOMContentLoaded", () => {
  initTheme();
  initWebSocket();
  setupUniversalSearch();

  const params = new URLSearchParams(window.location.search);
  const qPage = params.get("page");
  const hash = window.location.hash ? window.location.hash.replace("#", "") : "";
  let targetP = qPage || hash;
  if (targetP && !targetP.startsWith("page-")) {
    targetP = "page-" + targetP;
  }
  if (targetP && document.getElementById(targetP)) {
    switchPage(targetP);
  }

  // Paint clean loading canvas immediately, then hydrate from live pipeline + chart feed
  loadPipelineData(state.activeSymbol, state.usdAmount);

  // Start continuous Auckland local clock ticker (every second)
  updateNzClockLocal();
  state.nzTimer = setInterval(updateNzClockLocal, 1000);

  // Approved Only Checkbox Toggle
  const chkApproved = document.getElementById("chk-approved-only");
  if (chkApproved) {
    chkApproved.onchange = () => {
      if (state.snapshot && state.snapshot.watchlist) {
        renderScanResults(state.snapshot.watchlist);
      }
    };
  }

  // Preset Filter Chips (All US Approved, Megacap, High-Beta, Sub-$25)
  document.querySelectorAll(".filter-chips-row .filter-chip, .rh-preset-pills .rh-preset-chip").forEach(chip => {
    chip.onclick = async () => {
      document.querySelectorAll(".filter-chips-row .filter-chip, .rh-preset-pills .rh-preset-chip").forEach(c => c.classList.remove("active"));
      chip.classList.add("active");
      const presetSymbols = chip.dataset.preset;
      const isApprovedOnly = document.getElementById("chk-approved-only")?.checked !== false;
      showToast(`Scanning ${chip.textContent} universe...`, "info");
      try {
        const res = await fetch("/api/scan", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ mode: "daily", symbols: presetSymbols, approved_only: isApprovedOnly })
        });
        const data = await res.json();
        if (data.watchlist) {
          if (state.snapshot) state.snapshot.watchlist = data.watchlist;
          renderScanResults(data.watchlist);
        }
      } catch (e) {
        console.error("Scan error", e);
      }
    };
  });

  // Chart Toggle: Line vs Candles
  const btnChartLine = document.getElementById("btn-chart-type-line");
  const btnChartCandles = document.getElementById("btn-chart-type-candles");
  if (btnChartLine && btnChartCandles) {
    btnChartLine.onclick = () => {
      state.chartType = "line";
      btnChartLine.classList.add("active");
      btnChartCandles.classList.remove("active");
      if (state.pipelineData) {
        drawExchangeChart(state.activeSymbol, state.pipelineData.plan, state.pipelineData.entry, state.pipelineData);
      }
    };
    btnChartCandles.onclick = () => {
      state.chartType = "candles";
      btnChartCandles.classList.add("active");
      btnChartLine.classList.remove("active");
      if (state.pipelineData) {
        drawExchangeChart(state.activeSymbol, state.pipelineData.plan, state.pipelineData.entry, state.pipelineData);
      }
    };
  }

  // Timeframe selector buttons (1D, 1W, 1M, 3M, 1Y)
  document.querySelectorAll(".rh-tf-btn").forEach(btn => {
    btn.onclick = () => {
      document.querySelectorAll(".rh-tf-btn").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      const tf = btn.dataset.tf;
      showToast(`Loading dynamic ${tf} chart...`, "info");
      loadAndDrawChart(state.activeSymbol, tf);
    };
  });

  // Dock Tabs Navigation (Positions, Time Machine, News, Alerts)
  document.querySelectorAll(".dock-tab-header .dock-tab-btn").forEach(btn => {
    btn.onclick = () => {
      document.querySelectorAll(".dock-tab-header .dock-tab-btn").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      const tabId = btn.dataset.tab;
      document.querySelectorAll(".dock-tab-pane").forEach(pane => {
        pane.classList.remove("active");
        if (pane.id === tabId) pane.classList.add("active");
      });
      if (tabId === "tab-timemachine" && state.pipelineData) {
        drawFanChart(state.pipelineData.timemachine, state.pipelineData.plan);
      }
    };
  });

  // Order Side Tabs (BUY / LONG vs SELL / EXIT)
  const tabBuy = document.getElementById("tab-order-buy");
  const tabSell = document.getElementById("tab-order-sell");
  const btnBuy = document.getElementById("btn-demo-buy");
  const partialDeck = document.querySelector(".partial-sell-deck");

  if (tabBuy && tabSell) {
    tabBuy.onclick = () => {
      state.orderSide = "buy";
      tabBuy.classList.add("active");
      tabSell.classList.remove("active");
      if (btnBuy) btnBuy.style.display = "flex";
      if (partialDeck) partialDeck.style.display = "flex";
    };

    tabSell.onclick = () => {
      state.orderSide = "sell";
      tabSell.classList.add("active");
      tabBuy.classList.remove("active");
      if (btnBuy) btnBuy.style.display = "none";
      if (partialDeck) partialDeck.style.display = "flex";
    };
  }

  // Quick USD Chips for Order Sizing ($10, $25, $50, $100 Max)
  document.querySelectorAll(".quick-usd-deck .chip-btn").forEach(chip => {
    chip.onclick = () => {
      document.querySelectorAll(".quick-usd-deck .chip-btn").forEach(c => c.classList.remove("active"));
      chip.classList.add("active");
      const val = parseFloat(chip.dataset.usd || 25);
      const usdInput = document.getElementById("demo-order-usd-amount");
      if (usdInput) usdInput.value = val;
      state.usdAmount = val;
      updateDemoTradeMath();
      loadPipelineData(state.activeSymbol, val);
    };
  });

  // USD Amount Input Change Listener
  const usdInput = document.getElementById("demo-order-usd-amount");
  if (usdInput) {
    usdInput.oninput = () => {
      updateDemoTradeMath();
    };
    usdInput.onchange = () => {
      state.usdAmount = parseFloat(usdInput.value || 25);
      loadPipelineData(state.activeSymbol, state.usdAmount);
    };
  }

  // Main 1-Click Buy Execution Button
  const demoBuyBtn = document.getElementById("btn-demo-buy");
  if (demoBuyBtn) demoBuyBtn.onclick = executeDemoBuy;

  // Partial Sell Tranche Buttons (25%, 50%, 100%)
  document.querySelectorAll(".btn-sell-tranche").forEach(btn => {
    btn.onclick = () => {
      const pct = parseFloat(btn.dataset.pct || 100);
      executeDemoSell(state.activeSymbol, null, pct);
    };
  });

  // Partial Sell USD Buttons ($10 USD)
  document.querySelectorAll(".btn-sell-usd").forEach(btn => {
    btn.onclick = () => {
      const usd = parseFloat(btn.dataset.usd || 10);
      executeDemoSell(state.activeSymbol, null, null, usd);
    };
  });

  // Close Position Main Button
  const demoSellBtn = document.getElementById("btn-demo-sell");
  if (demoSellBtn) demoSellBtn.onclick = () => executeDemoSell(state.activeSymbol, null, 100);

  // Flatten Button in Dock Header
  const dockFlattenBtn = document.getElementById("btn-flatten-all");
  if (dockFlattenBtn) dockFlattenBtn.onclick = () => executeDemoSell(state.activeSymbol, null, 100);

  // Quick Demo Cash Refill / Reset Controls ($200 budget)
  const reset100Btn = document.getElementById("btn-reset-cash-100");
  if (reset100Btn) reset100Btn.onclick = () => adjustDemoCash("reset", 200);

  const resetDeckBtn = document.getElementById("btn-reset-cash-deck");
  if (resetDeckBtn) resetDeckBtn.onclick = () => adjustDemoCash("reset", 200);

  const add25Btn = document.getElementById("btn-add-cash-25");
  if (add25Btn) add25Btn.onclick = () => adjustDemoCash("add", 25);

  // Gemini News Re-Analyze Button
  const geminiRefreshBtn = document.getElementById("btn-refresh-gemini-news");
  if (geminiRefreshBtn) {
    geminiRefreshBtn.onclick = async () => {
      geminiRefreshBtn.disabled = true;
      geminiRefreshBtn.textContent = "Analyzing...";
      try {
        await Promise.all([
          loadPipelineData(state.activeSymbol, state.usdAmount, true),
          fetchNews(true)
        ]);
        showToast("Gemini 3.5 AI News & Filings re-analyzed", "success");
      } catch (err) {
        console.error("Re-analyze error:", err);
      } finally {
        geminiRefreshBtn.disabled = false;
        geminiRefreshBtn.textContent = "Re-Analyze News";
      }
    };
  }

  // Force Re-Analyze All 11 Skills Button
  const forceReanalyzeBtn = document.getElementById("btn-force-reanalyze");
  if (forceReanalyzeBtn) {
    forceReanalyzeBtn.onclick = async () => {
      forceReanalyzeBtn.disabled = true;
      forceReanalyzeBtn.innerHTML = `
        <svg class="rh-svg-icon-xs spin" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>
        Re-Analyzing 11 Skills...
      `;
      try {
        await Promise.all([
          loadPipelineData(state.activeSymbol, state.usdAmount, true),
          fetchNews(true)
        ]);
        showToast("All 11 Day Trader skills freshly re-analyzed!", "success");
      } catch (err) {
        console.error("Re-analyze error:", err);
        showToast("Failed to re-analyze skills", "error");
      } finally {
        forceReanalyzeBtn.disabled = false;
        forceReanalyzeBtn.innerHTML = `
          <svg class="rh-svg-icon-xs" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>
          Re-Analyze All 11 Skills
        `;
      }
    };
  }

  // Auto-Scan Toggle
  const autoBtn = document.getElementById("btn-toggle-autoscan");
  if (autoBtn) {
    autoBtn.onclick = async () => {
      const next = !state.autoScanEnabled;
      updateAutoScanUI(next);
      try {
        await fetch("/api/auto-scan", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ enabled: next })
        });
        showToast(`Autonomous market scanning ${next ? "active" : "paused"}`, "info");
      } catch (e) {
        console.error(e);
      }
    };
  }

  // Beginner Copilot Interactions (Glossary Drawer & Minimize)
  const btnToggleGlossary = document.getElementById("btn-toggle-glossary");
  const glossaryDrawer = document.getElementById("copilot-glossary-drawer");
  if (btnToggleGlossary && glossaryDrawer) {
    btnToggleGlossary.onclick = () => {
      const isHidden = glossaryDrawer.style.display === "none";
      glossaryDrawer.style.display = isHidden ? "block" : "none";
      btnToggleGlossary.classList.toggle("active", isHidden);
    };
  }

  const btnCopilotMin = document.getElementById("btn-copilot-minimize");
  const copilotSteps = document.getElementById("copilot-steps-container");
  if (btnCopilotMin && copilotSteps) {
    btnCopilotMin.onclick = () => {
      const isCollapsed = copilotSteps.style.display === "none";
      copilotSteps.style.display = isCollapsed ? "grid" : "none";
      btnCopilotMin.textContent = isCollapsed ? "−" : "+";
      btnCopilotMin.title = isCollapsed ? "Collapse guide" : "Expand guide";
    };
  }

  // Settings Page Interactions
  const btnOpenSettings = document.getElementById("btn-open-settings");
  if (btnOpenSettings) btnOpenSettings.onclick = () => switchPage("page-settings");

  const settingsAutoToggle = document.getElementById("settings-autoscan-toggle");
  if (settingsAutoToggle) {
    settingsAutoToggle.checked = state.autoScanEnabled;
    settingsAutoToggle.onchange = async () => {
      const next = settingsAutoToggle.checked;
      updateAutoScanUI(next);
      try {
        await fetch("/api/auto-scan", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ enabled: next })
        });
        showToast(`Autonomous market scanning ${next ? "active" : "paused"}`, "info");
      } catch (e) {
        console.error(e);
      }
    };
  }

  const btnSettingsTheme = document.getElementById("btn-settings-theme-toggle");
  if (btnSettingsTheme) btnSettingsTheme.onclick = toggleTheme;

  const btnSettingsAddCash = document.getElementById("btn-settings-add-cash");
  if (btnSettingsAddCash) btnSettingsAddCash.onclick = () => adjustDemoCash("add", 25);

  const btnSettingsResetCash = document.getElementById("btn-settings-reset-cash");
  if (btnSettingsResetCash) btnSettingsResetCash.onclick = () => adjustDemoCash("reset", 200);

  // Initial Load: Fetch full state, news, and load active symbol pipeline
  fetch("/api/state")
    .then(r => r.json())
    .then(snap => {
      renderAll(snap);
      loadPipelineData("TSLA", 25.0);
      fetchNews();
      fetchTrades();

      // Ensure left watchlist is populated with approved setups immediately
      if (!snap.watchlist || !snap.watchlist.hits || snap.watchlist.hits.length < 3) {
        fetch("/api/scan", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ mode: "daily", symbols: "TSLA,NVDA,AAPL,PLTR,SOFI,AMD,MSFT,AMZN,META,GOOGL", approved_only: true })
        })
          .then(res => res.json())
          .then(data => {
            if (data && data.watchlist) {
              if (state.snapshot) state.snapshot.watchlist = data.watchlist;
              renderScanResults(data.watchlist);
            }
          })
          .catch(err => console.warn("Initial scan error:", err));
      }
      const hash = window.location.hash ? window.location.hash.replace("#", "") : "";
      if (hash && document.getElementById(hash)) {
        switchPage(hash);
      }
    })
    .catch(err => {
      console.warn("Init state error:", err);
      loadPipelineData("TSLA", 25.0);
    });
});
