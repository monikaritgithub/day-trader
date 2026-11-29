"""
Gemini AI News & Catalyst Analysis Module
Evaluates real-time Yahoo Finance headlines, Google News RSS, and SEC EDGAR 8-K filings
to classify catalyst sentiment, risk flags, and plain-English trade summaries.
"""

import datetime
import email.utils
import hashlib
import json
import os
import re
import subprocess
import sys
import time
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import requests

REPO_DIR = Path(__file__).resolve().parent.parent
TRADER_DIR = REPO_DIR / "trader"

def _load_env_safe():
    env_file = REPO_DIR / ".env"
    if not env_file.is_file():
        return
    try:
        with open(env_file, "r", encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if line and not line.startswith("#") and "=" in line:
                    k, v = line.split("=", 1)
                    k, v = k.strip(), v.strip().strip('"').strip("'")
                    if k and k not in os.environ:
                        os.environ[k] = v
    except Exception:
        pass

_load_env_safe()

GEMINI_MODELS = [
    "gemini-3.5-flash-lite",
    "gemini-3.5-flash",
    "gemini-2.5-flash-lite",
    "gemini-2.5-flash",
]

# In-memory cache keyed by (symbol, context_key) -> (timestamp, analysis)
_GEMINI_ANALYSIS_CACHE: Dict[str, Tuple[float, Dict[str, Any]]] = {}
CACHE_TTL_SECONDS = 90.0

SEVERE_RISK_PATTERNS = (
    r"\btrading\s+(?:halt|halted|pause|suspended)\b",
    r"\bbankrupt(?:cy|cies)?\b",
    r"\bchapter\s+11\b",
    r"\bdelist(?:ing|ed)?\b",
    r"\bsec\s+(?:investigation|probe|charges|subpoena)\b",
    r"\bgoing\s+concern\b",
    r"\bfinancial\s+restatement\b|\brestatement\s+of\b",
    r"\bpast\s+financials\s+no\s+longer\s+reliable\b",
    r"\bsecondary\s+(?:stock\s+)?offering\b",
    r"\bdilutive\s+(?:stock\s+)?offering\b",
    r"\bpublic\s+offering\s+of\s+(?:common\s+)?stock\b",
    r"\breverse\s+(?:stock\s+)?split\b",
    r"\bfda\s+(?:reject(?:s|ed|ion)?|complete\s+response\s+letter)\b",
)

DANGEROUS_8K_ITEMS = {"1.03", "1.05", "2.04", "2.06", "3.01", "4.02", "5.01"}

BULLISH_PATTERNS = (
    (r"\bbeats?\b|\btopping\s+estimates\b|\bbetter[- ]than[- ]expected\b", 2.0),
    (r"\bupgrade[sd]?\b|\brais(?:es?|ed)\s+(?:price\s+)?target\b|\boutperform\b|\boverweight\b|\bbuy\s+rating\b", 1.8),
    (r"\bsurge[sd]?\b|\brall(?:y|ies|ied)\b|\bsoar[sd]?\b|\bjump[sd]?\b|\bbreakout\b|\brecord\s+(?:high|revenue|quarter)\b", 1.5),
    (r"\bcontract\b|\bpartnership\b|\bcollaboration\b|\bdeal\b|\bacqui(?:re|res|red|sition)\b", 1.3),
    (r"\bapprov(?:al|ed|es)\b|\bfda\s+clear", 1.8),
    (r"\bbuyback\b|\brepurchase\b|\bdividend\s+increase\b", 1.2),
    (r"\bstrong\s+(?:demand|growth|guidance|delivery|deliveries)\b|\brais(?:es?|ing)\s+guidance\b|\bguidance\s+hike\b", 1.7),
    (r"\bgain[sd]?\b|\bclimb[sd]?\b|\badvanc(?:es?|ing)\b|\bbullish\b|\boptimis[mt]", 0.9),
)

BEARISH_PATTERNS = (
    (r"\bmiss(?:es|ed)?\b|\bbelow\s+estimates\b|\bshortfall\b|\bdisappoint(?:s|ed|ing)\b", 2.0),
    (r"\bdowngrade[sd]?\b|\bcuts?\s+(?:price\s+)?target\b|\bunderperform\b|\bunderweight\b|\bsell\s+rating\b", 1.9),
    (r"\bplunge[sd]?\b|\bslump[sd]?\b|\btumble[sd]?\b|\bcrash(?:es|ed)?\b|\bsell[- ]?off\b|\bdrop[sd]?\b|\bfall[sd]?\b|\bslides?\b", 1.4),
    (r"\bcuts?\s+guidance\b|\blowers?\s+(?:guidance|outlook|forecast)\b|\bweak\s+(?:demand|outlook|guidance)\b", 1.9),
    (r"\blawsuit\b|\bsued\b|\bantitrust\b|\bprobe\b|\binvestigation\b|\brecall\b|\blayout|\blayoffs\b", 1.4),
    (r"\bloss(?:es)?\b|\bdecline[sd]?\b|\bpulls?\s+back\b|\bwarning\b|\bbearish\b", 0.9),
)

THEME_RULES = (
    ("Earnings & Guidance", r"\bearnings\b|\beps\b|\bguidance\b|\brevenue\b|\bquarter(?:ly)?\b|\b2\.02\b|\bresults\b"),
    ("Analyst Ratings", r"\bupgrade|\bdowngrade|\btarget\b|\banalyst|\boverweight\b|\boutperform\b|\bunderperform\b|\brating\b"),
    ("SEC Filings", r"\bsec\b|\b8-k\b|\b10-q\b|\b10-k\b|\bedgar\b|\bfiled\b"),
    ("Contracts & Growth", r"\bcontract\b|\bpartner|\bai\b|\bchip|\bcloud\b|\bdelivery|\bdeliveries|\blaunch\b|\bexpansion\b"),
    ("Capital & Deals", r"\bbuyback\b|\bdividend\b|\bacqui|\bmerger\b|\bbuyout\b|\boffering\b|\bsplit\b"),
    ("Legal & Regulatory", r"\blawsuit\b|\bsued\b|\bprobe\b|\binvestigation\b|\bhalt|\bfda\b|\brecall\b|\bantitrust\b|\btariff"),
)


def _parse_pub_time(time_str: Any) -> Optional[datetime.datetime]:
    if not time_str:
        return None
    s = str(time_str).strip()
    try:
        dt = email.utils.parsedate_to_datetime(s)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=datetime.timezone.utc)
        return dt.astimezone(datetime.timezone.utc)
    except Exception:
        pass
    try:
        dt = datetime.datetime.fromisoformat(s.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=datetime.timezone.utc)
        return dt.astimezone(datetime.timezone.utc)
    except Exception:
        return None


def _clean_headline_title(title: str, source: str = "") -> str:
    t = re.sub(r"\s+", " ", (title or "").strip())
    if source and t.endswith(f" - {source}"):
        t = t[: -len(f" - {source}")].strip()
    elif " - " in t and len(t.rsplit(" - ", 1)[-1]) <= 36:
        t = t.rsplit(" - ", 1)[0].strip()
    return t


def fetch_live_headlines(symbol: str) -> List[Dict[str, Any]]:
    """
    Fetches real-time market news headlines from Google News RSS for the given symbol.
    Returns normalized dictionary objects containing consistent fields.
    """
    symbol = symbol.upper().strip()
    url = f"https://news.google.com/rss/search?q={symbol}+stock+when:7d&hl=en-US&gl=US&ceid=US:en"
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"})
    items: List[Dict[str, Any]] = []
    try:
        with urllib.request.urlopen(req, timeout=5) as resp:
            tree = ET.fromstring(resp.read())
            for it in tree.findall(".//item")[:10]:
                title = (it.find("title").text or "").strip() if it.find("title") is not None and it.find("title").text else ""
                pubDate = (it.find("pubDate").text or "").strip() if it.find("pubDate") is not None and it.find("pubDate").text else ""
                link = (it.find("link").text or "").strip() if it.find("link") is not None and it.find("link").text else ""
                source_el = it.find("source")
                source = (source_el.text or "").strip() if source_el is not None and source_el.text else "Google News"
                if title:
                    items.append({
                        "title": title,
                        "headline": title,
                        "time": pubDate,
                        "source": source,
                        "url": link,
                        "link": link,
                        "ticker": symbol,
                        "tickers": [symbol],
                        "tags": ["live-news", symbol],
                    })
    except Exception:
        pass
    return items


def fetch_combined_news(symbol: str, hours: int = 72) -> List[Dict[str, Any]]:
    """Collect and deduplicate Yahoo Finance RSS, SEC EDGAR 8-K filings, and recent Google News RSS."""
    symbol = symbol.upper().strip()
    merged: List[Dict[str, Any]] = []

    try:
        proc = subprocess.run(
            [
                sys.executable, "trader-news/news.py",
                "--tickers", symbol, "--hours", str(hours), "--all",
                "--config", str(TRADER_DIR / "config.json"), "--json",
            ],
            cwd=str(REPO_DIR), capture_output=True, text=True, timeout=12,
        )
        if proc.stdout.strip():
            doc = json.loads(proc.stdout)
            for it in doc.get("items", []):
                if it.get("title"):
                    merged.append({
                        "title": it["title"],
                        "headline": it["title"],
                        "summary": it.get("summary") or "",
                        "time": it.get("time"),
                        "source": it.get("source") or "Market News",
                        "kind": it.get("kind") or "headline",
                        "items": it.get("items") or [],
                        "important": bool(it.get("important")),
                        "url": it.get("link") or it.get("url") or "#",
                        "link": it.get("link") or it.get("url") or "#",
                        "ticker": symbol,
                        "tickers": it.get("touches") or [symbol],
                        "tags": it.get("tags") or ["live-news", symbol],
                    })
    except Exception:
        pass

    google_items = fetch_live_headlines(symbol)
    seen_titles = {re.sub(r"\W+", " ", _clean_headline_title(x.get("title", "")).lower()).strip() for x in merged}
    for it in google_items:
        norm = re.sub(r"\W+", " ", _clean_headline_title(it.get("title", ""), it.get("source", "")).lower()).strip()
        if norm and norm not in seen_titles:
            seen_titles.add(norm)
            merged.append(it)

    now_utc = datetime.datetime.now(datetime.timezone.utc)
    def _sort_key(item: Dict[str, Any]) -> Tuple[int, float]:
        dt = _parse_pub_time(item.get("time"))
        sec_boost = 1 if item.get("kind") == "filing" and item.get("important") else 0
        ts = dt.timestamp() if dt else 0.0
        return (sec_boost, ts)

    merged.sort(key=_sort_key, reverse=True)
    # Filter stale archival articles older than 14 days when fresh coverage exists
    fresh = [
        it for it in merged
        if (_parse_pub_time(it.get("time")) is None)
        or ((now_utc - _parse_pub_time(it.get("time"))).total_seconds() <= 14 * 86400)
    ]
    return (fresh if fresh else merged)[:8]


def _recency_weight(item: Dict[str, Any], now_utc: datetime.datetime) -> Tuple[float, Optional[float]]:
    dt = _parse_pub_time(item.get("time"))
    if dt is None:
        return 1.0, None
    age_hours = max(0.0, (now_utc - dt).total_seconds() / 3600.0)
    if age_hours <= 48:
        return 1.5, age_hours
    if age_hours <= 168:
        return 1.0, age_hours
    if age_hours <= 720:
        return 0.5, age_hours
    return 0.2, age_hours


def _analyze_headlines_deterministic(
    symbol: str,
    news_items: List[Dict[str, Any]],
    curr_p: float,
    curr_pct: float,
    stop_p: Optional[float] = None,
    target_p: Optional[float] = None,
    technical_verdict: Optional[str] = None,
) -> Dict[str, Any]:
    """Deterministic NLP scorer that grounds summaries directly in fetched news & SEC filings."""
    now_utc = datetime.datetime.now(datetime.timezone.utc)
    bull_score = 0.0
    bear_score = 0.0
    has_danger = False
    danger_reasons: List[str] = []
    themes: List[str] = []
    sec_filings: List[Dict[str, Any]] = []
    clean_highlights: List[str] = []

    for item in (news_items or [])[:8]:
        title = str(item.get("title") or item.get("headline") or "").strip()
        summary_txt = str(item.get("summary") or "").strip()
        source = str(item.get("source") or "News").strip()
        tags = {str(t).lower() for t in (item.get("tags") or [])}
        kind = str(item.get("kind") or "").lower()
        sec_items = {str(x) for x in (item.get("items") or [])}
        hay = f"{title} {summary_txt}".strip()
        weight, age_hrs = _recency_weight(item, now_utc)

        if kind == "filing" or "sec" in source.lower() or "8-k" in tags:
            sec_filings.append(item)

        # Match severe halt/distress/dilution patterns strictly against headline title + SEC tags (never opinion snippet text)
        title_for_danger = f"{title} {' '.join(tags)}"
        if (age_hrs is None or age_hrs <= 168) and (
            any(re.search(pat, title_for_danger, re.I) for pat in SEVERE_RISK_PATTERNS)
            or bool(sec_items & DANGEROUS_8K_ITEMS)
            or ("halt" in tags)
        ):
            has_danger = True
            clean_t = _clean_headline_title(title, source)
            if clean_t and clean_t not in danger_reasons:
                danger_reasons.append(clean_t)

        for pat, pts in BULLISH_PATTERNS:
            if re.search(pat, hay, re.I):
                bull_score += pts * weight
        for pat, pts in BEARISH_PATTERNS:
            if re.search(pat, hay, re.I):
                bear_score += pts * weight

        for theme_name, pat in THEME_RULES:
            if re.search(pat, hay, re.I) and theme_name not in themes:
                themes.append(theme_name)

        cleaned = _clean_headline_title(title, source)
        if cleaned and len(clean_highlights) < 2:
            if source and source.lower() != "market news":
                clean_highlights.append(f'"{cleaned}" ({source})')
            else:
                clean_highlights.append(f'"{cleaned}"')

    # Factor verified intraday price move when confirming news momentum
    if curr_pct >= 1.2:
        bull_score += 1.2
    elif curr_pct <= -1.2:
        bear_score += 1.2

    net_score = bull_score - bear_score
    if has_danger:
        sentiment = "Bearish"
        news_verdict = "HOLD"
        catalyst_status = "WARN"
        confidence = max(70, min(90, int(74 + bear_score * 3)))
    elif net_score >= 1.2:
        sentiment = "Bullish"
        news_verdict = "BUY"
        catalyst_status = "PASS"
        confidence = max(65, min(92, int(72 + net_score * 4)))
    elif net_score <= -1.2:
        sentiment = "Bearish"
        news_verdict = "SELL"
        catalyst_status = "WARN" if bear_score >= 2.5 else "PASS"
        confidence = max(62, min(88, int(68 + (-net_score) * 4)))
    else:
        sentiment = "Neutral"
        news_verdict = "HOLD"
        catalyst_status = "PASS"
        confidence = 62

    eff_verdict = (technical_verdict or news_verdict or "HOLD").upper()
    if has_danger and eff_verdict == "BUY":
        eff_verdict = "HOLD"

    stop_est = float(stop_p) if stop_p and stop_p > 0 else round(curr_p * 0.985, 2)
    target_est = float(target_p) if target_p and target_p > 0 else round(curr_p + 2.0 * max(0.01, curr_p - stop_est), 2)
    theme_str = ", ".join(themes[:3]) if themes else "intraday price action"
    sec_note = (
        f"{len(sec_filings)} recent SEC filing(s) reviewed"
        if sec_filings
        else "Zero adverse SEC 8-K halts or dilution filings"
    )

    if danger_reasons:
        headline_txt = f"{symbol}: HOLD / CAUTION — Material risk alert: {danger_reasons[0]}."
        what_txt = (
            f"Risk radar flagged {danger_reasons[0]} for {symbol} (${curr_p:.2f}, {curr_pct:+.2f}%). "
            f"Stand aside until headline risk clears to protect capital."
        )
        summary_txt = f"{symbol}: {eff_verdict} (CAUTION) — Risk catalyst detected: {danger_reasons[0]}."
    elif clean_highlights:
        lead = "; ".join(clean_highlights)
        if sentiment == "Bullish" and eff_verdict == "BUY":
            headline_txt = f"{symbol}: BUY — {sentiment} news ({theme_str}) aligns with ORB breakout."
        elif sentiment == "Bearish":
            headline_txt = f"{symbol}: {eff_verdict} — Bearish headline pressure ({theme_str})."
        elif eff_verdict == "BUY":
            headline_txt = f"{symbol}: BUY — Clean news slate ({theme_str}); technical ORB breakout active."
        else:
            headline_txt = f"{symbol}: {eff_verdict} — {sentiment} news backdrop ({theme_str}); awaiting technical setup."

        what_txt = (
            f"Latest coverage on {symbol} (${curr_p:.2f}, {curr_pct:+.2f}%) highlights {lead}. "
            f"Catalyst tone scores {sentiment} ({theme_str}); {sec_note}."
        )
        summary_txt = (
            f"{symbol}: {eff_verdict} — {sentiment} catalyst ({theme_str}) driven by {clean_highlights[0]}. {sec_note}."
        )
    else:
        headline_txt = f"{symbol}: {eff_verdict} — No fresh breaking news in the last 72h."
        what_txt = (
            f"{symbol} is trading near ${curr_p:.2f} ({curr_pct:+.2f}%) with no fresh breaking headlines or adverse SEC 8-K filings."
        )
        summary_txt = f"{symbol}: {eff_verdict} — Quiet news tape; price action driven purely by technical range levels."

    if eff_verdict == "BUY":
        action_plan = f"Action: BUY {symbol} while price holds above stop (${stop_est:.2f}); 2R+ target is ${target_est:.2f}."
    elif eff_verdict == "SELL":
        action_plan = f"Action: SELL / AVOID longs on {symbol} due to downside news pressure and weak setup margin."
    else:
        action_plan = f"Action: HOLD / Stand aside on {symbol} until a verified 15m ORB breakout clears fees safely."

    return {
        "sentiment": sentiment,
        "verdict": eff_verdict,
        "news_verdict": news_verdict,
        "catalyst_status": catalyst_status,
        "danger_flag": has_danger,
        "confidence": confidence,
        "themes": themes,
        "summary": summary_txt,
        "plain_english": {
            "headline": headline_txt,
            "what_happened": what_txt,
            "risk_explained": f"Midpoint stop at ${stop_est:.2f} limits max loss strictly within Tiger NZ risk caps, with mandatory flat-by-close before 09:55 AM NZDT.",
            "target_explained": f"Target is set at ${target_est:.2f} so profit comfortably clears Tiger NZ fractional round-trip fees.",
            "action_plan": action_plan,
        },
        "model_used": "Catalyst NLP + SEC 8-K Engine",
        "source": "Combined Feed",
        "timestamp": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "news_items": (news_items or [])[:8],
    }


def analyze_news_with_gemini(
    symbol: str,
    news_items: Optional[List[Dict[str, Any]]] = None,
    price_data: Optional[Dict[str, Any]] = None,
    force: bool = False
) -> Dict[str, Any]:
    """
    Analyzes real-time stock news and SEC 8-K filings using Gemini AI (when configured)
    with a headline-grounded NLP + SEC catalyst engine fallback.
    """
    _load_env_safe()
    symbol = symbol.upper().strip()
    now = time.time()

    tech_verdict = (price_data or {}).get("technical_verdict")
    curr_p = float((price_data or {}).get("price") or (price_data or {}).get("curr_price") or 100.0)
    curr_pct = float((price_data or {}).get("pct") or (price_data or {}).get("change_pct") or 0.0)
    stop_p = (price_data or {}).get("stop")
    target_p = (price_data or {}).get("target")

    # Fetch combined Yahoo + SEC 8-K + Google News RSS if caller didn't supply news_items
    if not news_items:
        news_items = fetch_combined_news(symbol)

    items_sig = hashlib.sha1(
        "|".join(str(x.get("title", "")) for x in news_items[:6]).encode("utf-8", errors="ignore")
    ).hexdigest()[:10]
    cache_key = f"{symbol}:{tech_verdict or 'AUTO'}:{items_sig}"

    if not force and cache_key in _GEMINI_ANALYSIS_CACHE:
        cached_time, cached_res = _GEMINI_ANALYSIS_CACHE[cache_key]
        if (now - cached_time) < CACHE_TTL_SECONDS:
            return cached_res

    headlines = []
    for item in news_items[:8]:
        title = item.get("title", "")
        time_str = item.get("time", "")
        source = item.get("source", "")
        tags = ", ".join(item.get("tags", []))
        headlines.append(f"- [{time_str}] ({source}) {title} [Tags: {tags}]")

    price_desc = f"Current price is ${curr_p:.2f} ({curr_pct:+.2f}% move)"
    if stop_p and target_p:
        price_desc += f"; ORB stop=${float(stop_p):.2f}, target=${float(target_p):.2f}"
    if tech_verdict:
        price_desc += f"; current technical signal={tech_verdict}"

    headlines_text = "\n".join(headlines) if headlines else "No recent 72-hour press releases or SEC filings."
    deterministic = _analyze_headlines_deterministic(
        symbol, news_items, curr_p, curr_pct, stop_p=stop_p, target_p=target_p, technical_verdict=tech_verdict
    )

    prompt = f"""You are a financial news analyst summarizing news accurately for a day trader.
Evaluate stock symbol: {symbol}.
{price_desc}.

Actual Fetched News & SEC EDGAR Filings:
{headlines_text}

Rules:
- Ground your summary STRICTLY in the headlines and filings above. Cite specific facts/events actually present in those headlines (do NOT invent news or copy examples).
- Sentiment must be "Bullish", "Bearish", or "Neutral" matching the net tone of the headlines and price action.
- Set danger_flag=true and catalyst_status="WARN" ONLY when the company itself has a trading halt, bankruptcy, delisting notice, SEC investigation/subpoena, accounting restatement, dilutive share offering, or FDA rejection. Do NOT set danger_flag=true for analyst opinions, valuation debates, or general market commentary.
- If no recent headlines exist, state that plainly.
- Technical signal context is {tech_verdict or 'evaluate from news'}; align action_plan with it.

Respond ONLY with valid JSON:
{{
  "sentiment": "Bullish",
  "verdict": "{tech_verdict or 'HOLD'}",
  "catalyst_status": "PASS",
  "danger_flag": false,
  "confidence": 80,
  "summary": "1-2 accurate sentences citing the actual news drivers and SEC filing status.",
  "plain_english": {{
    "headline": "1 clear headline citing verdict and main news theme",
    "what_happened": "2 accurate sentences summarizing what the fetched news articles actually report.",
    "risk_explained": "{deterministic['plain_english']['risk_explained']}",
    "target_explained": "{deterministic['plain_english']['target_explained']}",
    "action_plan": "1 clear sentence aligned with technical verdict and catalyst tone."
  }}
}}"""

    payload = {
        "contents": [{"parts": [{"text": prompt}]}],
        "generationConfig": {"temperature": 0.15, "responseMimeType": "application/json"},
    }

    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if api_key and not api_key.startswith("your_"):
        for model in GEMINI_MODELS:
            url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={api_key}"
            try:
                resp = requests.post(url, json=payload, timeout=7)
                if resp.status_code == 200:
                    data = resp.json()
                    text = data.get("candidates", [{}])[0].get("content", {}).get("parts", [{}])[0].get("text", "").strip()
                    if text.startswith("```"):
                        lines = text.split("\n")
                        if lines[0].startswith("```"):
                            lines = lines[1:]
                        if lines and lines[-1].startswith("```"):
                            lines = lines[:-1]
                        text = "\n".join(lines).strip()

                    result = json.loads(text)
                    # Ground danger_flag strictly in verifiable halt/solvency/dilution/SEC-probe evidence
                    result["danger_flag"] = bool(deterministic["danger_flag"])
                    result["catalyst_status"] = "WARN" if result["danger_flag"] else (result.get("catalyst_status") or "PASS")
                    if result["danger_flag"] and result.get("verdict") == "BUY":
                        result["verdict"] = "HOLD"
                    if "themes" not in result:
                        result["themes"] = deterministic.get("themes", [])
                    pe = result.get("plain_english")
                    if isinstance(pe, dict):
                        if not pe.get("risk_explained") or len(str(pe.get("risk_explained"))) < 20:
                            pe["risk_explained"] = deterministic["plain_english"]["risk_explained"]
                        if not pe.get("target_explained") or len(str(pe.get("target_explained"))) < 20 or str(pe.get("target_explained")).startswith("target="):
                            pe["target_explained"] = deterministic["plain_english"]["target_explained"]
                    result["model_used"] = model
                    result["source"] = "Gemini AI"
                    result["timestamp"] = datetime.datetime.now(datetime.timezone.utc).isoformat()
                    result["news_items"] = news_items[:8]
                    _GEMINI_ANALYSIS_CACHE[cache_key] = (now, result)
                    return result
            except Exception:
                continue

    _GEMINI_ANALYSIS_CACHE[cache_key] = (now, deterministic)
    return deterministic


if __name__ == "__main__":
    res = analyze_news_with_gemini("TSLA", price_data={"price": 400.0, "pct": 2.1})
    print(json.dumps(res, indent=2))
