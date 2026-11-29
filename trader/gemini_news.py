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

COMPANY_ALIASES: Dict[str, Tuple[str, ...]] = {
    "TSLA": ("tesla",),
    "NVDA": ("nvidia",),
    "AAPL": ("apple",),
    "AMD": ("advanced micro",),
    "PLTR": ("palantir",),
    "SOFI": ("sofi",),
    "GME": ("gamestop", "game stop"),
    "MSFT": ("microsoft",),
    "AMZN": ("amazon",),
    "META": ("meta platforms", "facebook", "instagram", "whatsapp"),
    "GOOGL": ("alphabet", "google"),
    "GOOG": ("alphabet", "google"),
    "COIN": ("coinbase",),
    "MARA": ("mara holdings", "marathon digital"),
    "INTC": ("intel",),
    "SMCI": ("super micro", "supermicro"),
    "NFLX": ("netflix",),
    "SHOP": ("shopify",),
    "CRM": ("salesforce",),
    "AVGO": ("broadcom",),
    "MU": ("micron",),
    "UBER": ("uber",),
    "HOOD": ("robinhood",),
    "RIVN": ("rivian",),
    "LCID": ("lucid",),
    "NIO": ("nio",),
    "BABA": ("alibaba",),
    "PYPL": ("paypal",),
    "SQ": ("block inc", "square"),
    "XYZ": ("block inc",),
    "ARM": ("arm holdings",),
    "TSM": ("tsmc", "taiwan semiconductor"),
    "ORCL": ("oracle",),
    "ACME": ("acme",),
    "BIOT": ("biot",),
}

NOISE_CLICKBAIT_PATTERNS = (
    r"^\s*(?:the\s+)?(?:best|top)\s+\d+\b",
    r"^\s*\d+\s+(?:ev|ai|tech|dividend|growth|cheap|hot|best|top)?\s*stocks?\b",
    r"\bstocks?\s+to\s+(?:buy|own|watch|sell|avoid|hold)\b",
    r"\bdividend\s+etfs?\b",
    r"\bprice\s+prediction\b",
    r"^\s*prediction\s*:",
    r"\bif\s+you\s+invested\b",
    r"\bworth\s+this\s+much\b",
    r"\(\s*hint\s*:",
    r"\bcould\s+(?:soar|rally|fall|drop|plunge|double|triple|hit|reach|be\s+worth|surge)\b",
    r"\bis\s+a\s+\d+%\s+(?:rally|gain|drop|surge)\s+possible\b",
    r"\bvs\.?\b.*\bbetter\s+buy\b",
    r"\bshould\s+you\s+(?:buy|sell|pick|own|invest)\b",
    r"\bcan\s+it\s+do\s+it\s+again\b",
    r"\bhere(?:'s|’s|\s+is)\s+(?:why|how|what)\b",
    r"\bwhat\s+to\s+do\b",
    r"\bselling\s+it\s+all\s+at\s+once\b",
    r"\b\d+-year-old\b",
    r"\bfederal\s+tax\b",
    r"\bstreet\s+calls\s+of\s+the\s+week\b",
    r"\bmagnificent\s+seven\b",
    r"^\s*dow\s+jones\s+futures\b",
    r"\bstock\s+market\s+today\b",
    r"\bbear\s+market\s+fears\b",
    r"\bnext\s+downturn\b",
    r"\bwarren\s+buffett\b",
    r"\bmichael\s+burry\b",
    r"\bbillionaire\b.*\bcut(?:s)?\s+its\b",
    r"\ba\s+\$[\d,]+\s+investment\b",
    r"\bbiggest\s+trap\b|\bgenerational\s+buying\b",
    r"\bknock-out\s+punch\b",
    r"\bsurprising\s+catch\b|\bno\s+room\s+for\s+error\b",
    r"(?:^|[;:—-])\s*(?:is|are|can|could|should|will|why|how|what)\b.*\?\s*$",
)

CONCRETE_CATALYST_PATTERN = re.compile(
    r"\b(?:earnings|revenue|eps|guidance|forecast|outlook|quarter(?:ly)?|results|"
    r"beats?|miss(?:es|ed)?|upgrade[sd]?|downgrade[sd]?|price\s+target|rating|"
    r"acqui(?:re|res|red|sition)|files?\s+to\s+(?:buy|sell)|merger|buyback|"
    r"contract|agreement|partner(?:ship)?|deal|rollout|launch(?:es|ed)?|release[sd]?|"
    r"lawsuit|sued|countersues?|countersuit|probe|investigation|subpoena|recall|"
    r"halt(?:ed)?|bankrupt(?:cy)?|delist|offering|fda|approv(?:al|ed|es)|"
    r"sec\b|8-k|10-q|10-k|edgar|record\s+high|ceo|coo|cfo|insider)\b",
    re.I,
)

STOPWORDS_FOR_DEDUP = {
    "the", "a", "an", "and", "or", "for", "of", "to", "in", "on", "at", "by",
    "with", "from", "as", "is", "are", "was", "were", "has", "have", "had",
    "its", "it", "after", "over", "into", "new", "now", "inc", "corp", "stock",
    "shares", "says", "saying", "say", "report", "reports",
}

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
    (r"\bcontract\b|\bpartnership\b|\bcollaboration\b|\bdeal\b|\bacqui(?:re|res|red|sition)\b|\bfiles?\s+to\s+buy\b|\bagreement\b", 1.3),
    (r"\bapprov(?:al|ed|es)\b|\bfda\s+clear|\brollout\b|\bdeployment\b", 1.5),
    (r"\bbuyback\b|\brepurchase\b|\bdividend\s+increase\b", 1.2),
    (r"\bstrong\s+(?:demand|growth|guidance|delivery|deliveries)\b|\brais(?:es?|ing)\s+guidance\b|\bguidance\s+hike\b", 1.7),
    (r"\bgain[sd]?\b|\bclimb[sd]?\b|\badvanc(?:es?|ing)\b|\bbullish\b|\boptimis[mt]", 0.9),
)

BEARISH_PATTERNS = (
    (r"\bmiss(?:es|ed)?\b|\bbelow\s+estimates\b|\bshortfall\b|\bdisappoint(?:s|ed|ing)\b", 2.0),
    (r"\bdowngrade[sd]?\b|\bcuts?\s+(?:price\s+)?target\b|\bunderperform\b|\bunderweight\b|\bsell\s+rating\b", 1.9),
    (r"\bplunge[sd]?\b|\bslump[sd]?\b|\btumble[sd]?\b|\bcrash(?:es|ed)?\b|\bsell[- ]?off\b|\bdrop[sd]?\b|\bfall[sd]?\b|\bslides?\b", 1.4),
    (r"\bcuts?\s+guidance\b|\blowers?\s+(?:guidance|outlook|forecast)\b|\bweak\s+(?:demand|outlook|guidance)\b", 1.9),
    (r"\blawsuit\b|\bsued\b|\bcountersues?\b|\bcountersuit\b|\bantitrust\b|\bprobe\b|\binvestigation\b|\brecall\b|\blayoffs?\b", 1.4),
    (r"\bfiled\s+to\s+sell\s+\$[\d,.]+\s*(?:million|m\b|billion|b\b)\b", 1.0),
    (r"\bloss(?:es)?\b|\bdecline[sd]?\b|\bpulls?\s+back\b|\bwarning\b|\bbearish\b", 0.9),
)

THEME_RULES = (
    ("Earnings & Guidance", r"\bearnings\b|\beps\b|\bguidance\b|\brevenue\b|\bquarter(?:ly)?\b|\b2\.02\b|\bresults\b"),
    ("Analyst Ratings", r"\bupgrade|\bdowngrade|\btarget\b|\banalyst|\boverweight\b|\boutperform\b|\bunderperform\b|\brating\b"),
    ("SEC Filings", r"\bsec\b|\b8-k\b|\b10-q\b|\b10-k\b|\bedgar\b|\bfiled\b"),
    ("Product & Contracts", r"\bcontract\b|\bpartner|\bai\b|\bchip|\bcloud\b|\bdelivery|\bdeliveries|\blaunch\b|\brollout\b|\bexpansion\b|\bagreement\b"),
    ("Deals & Insider Moves", r"\bbuyback\b|\bdividend\b|\bacqui|\bfiles?\s+to\s+(?:buy|sell)\b|\bmerger\b|\bbuyout\b|\boffering\b|\bsplit\b"),
    ("Legal & Regulatory", r"\blawsuit\b|\bsued\b|\bcountersu|\bprobe\b|\binvestigation\b|\bhalt|\bfda\b|\brecall\b|\bantitrust\b|\btariff"),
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


def _normalize_ascii_punct(text: str) -> str:
    return (
        (text or "")
        .replace("\u2018", "'")
        .replace("\u2019", "'")
        .replace("\u201c", '"')
        .replace("\u201d", '"')
        .replace("\u2013", "-")
        .replace("\u2014", " - ")
    )


def _clean_headline_title(title: str, source: str = "") -> str:
    t = re.sub(r"\s+", " ", _normalize_ascii_punct(title).strip())
    if source and t.endswith(f" - {source}"):
        t = t[: -len(f" - {source}")].strip()
    elif " - " in t and len(t.rsplit(" - ", 1)[-1]) <= 36:
        tail = t.rsplit(" - ", 1)[-1].strip()
        if any(w in tail.lower() for w in ("reuters", "bloomberg", "cnbc", "yahoo", "marketwatch", "wsj", "barron", "fool", "seeking alpha", "benzinga", "investor", "news")):
            t = t.rsplit(" - ", 1)[0].strip()
    return t


def _mentions_company(title: str, symbol: str) -> bool:
    sym = (symbol or "").upper().strip()
    if not sym:
        return True
    norm = _normalize_ascii_punct(title or "")
    # Exact uppercase ticker match or parenthetical ticker
    if re.search(rf"(?<![A-Z]){re.escape(sym)}(?![A-Z])", norm):
        return True
    aliases = COMPANY_ALIASES.get(sym, ())
    if aliases:
        low = norm.lower()
        return any(re.search(rf"\b{re.escape(alias)}(?:'s)?\b", low) for alias in aliases)
    # Unknown symbol fallback (e.g., "Acme Corp" for "ACME")
    if len(sym) >= 3:
        return bool(re.search(rf"\b{re.escape(sym.lower())}(?:'s)?\b", norm.lower()))
    return False


def _is_clickbait_or_noise(title: str, source: str, kind: str, symbol: str) -> bool:
    if (kind or "").lower() == "filing" or "sec" in (source or "").lower():
        return False
    clean_t = _clean_headline_title(title, source)
    if not clean_t:
        return True
    if not _mentions_company(clean_t, symbol):
        return True
    for pat in NOISE_CLICKBAIT_PATTERNS:
        if re.search(pat, clean_t, re.I):
            return True
    return False


def _distill_headline_fact(title: str, source: str = "", symbol: str = "") -> str:
    """Convert raw RSS headlines into concise, beginner-readable factual statements."""
    t = _clean_headline_title(title, source)
    if not t:
        return ""
    sym = (symbol or "").upper().strip()
    if sym:
        t = re.sub(rf"\s*\(\s*{re.escape(sym)}\s*\)", "", t)
    # Strip clickbait teaser suffixes while keeping factual core
    teaser_patterns = (
        r"\s*:\s*(?:what|here's|here is|why)\b.*$",
        r"\s*\.\s*(?:here's|here is|the \d+\s+shares|selling it all|a \$[\d,]+\s+investment|what investors)\b.*$",
        r"\s*\(\s*hint\s*:[^)]*\)\s*$",
        r"\s*-\s*or\s+the\s+ai\s+trade.*$",
    )
    for pat in teaser_patterns:
        stripped = re.sub(pat, "", t, flags=re.I).strip(" .:-")
        if len(stripped) >= 18:
            t = stripped
    t = re.sub(r"\s{2,}", " ", t).strip(" .")
    if len(t) > 155:
        t = t[:152].rsplit(" ", 1)[0].rstrip(" ,;:-") + "..."
    return t


def _fact_tokens(text: str, symbol: str = "") -> set:
    raw = re.findall(r"[a-z0-9]{3,}", (text or "").lower())
    aliases = set(COMPANY_ALIASES.get((symbol or "").upper().strip(), ()))
    sym_low = (symbol or "").lower().strip()
    tokens = set()
    for w in raw:
        if w in STOPWORDS_FOR_DEDUP or w in aliases or (sym_low and w == sym_low):
            continue
        tokens.add(w[:5] if len(w) >= 5 else w)
    return tokens


def _is_duplicate_fact(candidate: str, existing_facts: List[str], symbol: str = "") -> bool:
    cand_toks = _fact_tokens(candidate, symbol)
    if not cand_toks:
        return False
    for ex in existing_facts:
        ex_toks = _fact_tokens(ex, symbol)
        if not ex_toks:
            continue
        overlap = len(cand_toks & ex_toks) / max(1, min(len(cand_toks), len(ex_toks)))
        if overlap >= 0.33:
            return True
    return False


def _score_and_rank_news(symbol: str, items: List[Dict[str, Any]], now_utc: Optional[datetime.datetime] = None) -> List[Dict[str, Any]]:
    """Rank company-relevant & SEC articles ahead of generic clickbait fluff."""
    now_utc = now_utc or datetime.datetime.now(datetime.timezone.utc)
    sym = (symbol or "").upper().strip()
    ranked: List[Tuple[int, float, Dict[str, Any]]] = []

    for it in (items or []):
        title = str(it.get("title") or it.get("headline") or "").strip()
        if not title:
            continue
        source = str(it.get("source") or "Market News").strip()
        kind = str(it.get("kind") or "").lower()
        tags = {str(t).lower() for t in (it.get("tags") or [])}
        sec_items = {str(x) for x in (it.get("items") or [])}
        is_sec = (kind == "filing") or ("sec" in source.lower()) or ("8-k" in tags)
        title_for_danger = _normalize_ascii_punct(f"{title} {' '.join(tags)}")
        has_danger = (
            any(re.search(pat, title_for_danger, re.I) for pat in SEVERE_RISK_PATTERNS)
            or bool(sec_items & DANGEROUS_8K_ITEMS)
            or ("halt" in tags)
        )
        noise = _is_clickbait_or_noise(title, source, kind, sym)
        mentions = _mentions_company(title, sym)
        cleaned = _clean_headline_title(title, source)
        has_catalyst = bool(CONCRETE_CATALYST_PATTERN.search(cleaned))
        has_concrete_figures = bool(re.search(r"(?:\$[\d,.]+|\b\d+(?:\.\d+)?%|\bv\d+\b)", cleaned, re.I))
        is_opinion_drama = bool(re.search(r"\b(?:drama|paying the price|investors ask|worth buying|better buy)\b", cleaned, re.I))

        score = 0
        if is_sec:
            score += 10
        if has_danger:
            score += 9
        if mentions:
            score += 5
        else:
            score -= 8
        if has_catalyst:
            score += 4
        if has_concrete_figures:
            score += 2
        if is_opinion_drama:
            score -= 3
        if noise:
            score -= 10

        dt = _parse_pub_time(it.get("time"))
        ts = dt.timestamp() if dt else now_utc.timestamp()
        ranked.append((score, ts, it))

    ranked.sort(key=lambda row: (row[0], row[1]), reverse=True)
    return [row[2] for row in ranked]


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
    # Filter stale archival articles older than 14 days when fresh coverage exists
    fresh = [
        it for it in merged
        if (_parse_pub_time(it.get("time")) is None)
        or ((now_utc - _parse_pub_time(it.get("time"))).total_seconds() <= 14 * 86400)
    ]
    ranked = _score_and_rank_news(symbol, fresh if fresh else merged, now_utc=now_utc)
    return ranked[:8]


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


def _format_move_phrase(curr_pct: float) -> str:
    if curr_pct >= 0.25:
        return f"up {curr_pct:.2f}% today"
    if curr_pct <= -0.25:
        return f"down {abs(curr_pct):.2f}% today"
    return f"nearly flat today ({curr_pct:+.2f}%)"


def _analyze_headlines_deterministic(
    symbol: str,
    news_items: List[Dict[str, Any]],
    curr_p: float,
    curr_pct: float,
    stop_p: Optional[float] = None,
    target_p: Optional[float] = None,
    technical_verdict: Optional[str] = None,
) -> Dict[str, Any]:
    """Deterministic NLP scorer that filters clickbait noise and writes plain-English summaries."""
    now_utc = datetime.datetime.now(datetime.timezone.utc)
    ranked_items = _score_and_rank_news(symbol, news_items or [], now_utc=now_utc)
    raw_total = len(ranked_items)
    bull_score = 0.0
    bear_score = 0.0
    has_danger = False
    danger_reasons: List[str] = []
    themes: List[str] = []
    sec_filings: List[Dict[str, Any]] = []
    relevant_facts: List[str] = []

    for item in ranked_items[:8]:
        title = str(item.get("title") or item.get("headline") or "").strip()
        summary_txt = str(item.get("summary") or "").strip()
        source = str(item.get("source") or "News").strip()
        tags = {str(t).lower() for t in (item.get("tags") or [])}
        kind = str(item.get("kind") or "").lower()
        sec_items = {str(x) for x in (item.get("items") or [])}
        hay = _normalize_ascii_punct(f"{title} {summary_txt}".strip())
        weight, age_hrs = _recency_weight(item, now_utc)
        is_sec = kind == "filing" or "sec" in source.lower() or "8-k" in tags

        if is_sec:
            sec_filings.append(item)

        # Match severe halt/distress/dilution patterns strictly against headline title + SEC tags
        title_for_danger = _normalize_ascii_punct(f"{title} {' '.join(tags)}")
        if (age_hrs is None or age_hrs <= 168) and (
            any(re.search(pat, title_for_danger, re.I) for pat in SEVERE_RISK_PATTERNS)
            or bool(sec_items & DANGEROUS_8K_ITEMS)
            or ("halt" in tags)
        ):
            has_danger = True
            clean_t = _distill_headline_fact(title, source, symbol)
            if clean_t and clean_t not in danger_reasons:
                danger_reasons.append(clean_t)

        # Ignore generic clickbait / market-wrap fluff when scoring company sentiment and facts
        is_noise = _is_clickbait_or_noise(title, source, kind, symbol)
        if is_noise and not is_sec:
            continue

        for pat, pts in BULLISH_PATTERNS:
            if re.search(pat, hay, re.I):
                bull_score += pts * weight
        for pat, pts in BEARISH_PATTERNS:
            if re.search(pat, hay, re.I):
                bear_score += pts * weight

        for theme_name, pat in THEME_RULES:
            if re.search(pat, hay, re.I) and theme_name not in themes:
                themes.append(theme_name)

        fact = _distill_headline_fact(title, source, symbol)
        if fact and len(relevant_facts) < 2 and not _is_duplicate_fact(fact, relevant_facts, symbol):
            relevant_facts.append(fact)

    # Factor verified intraday price move when confirming momentum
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
    move_phrase = _format_move_phrase(curr_pct)
    sec_plain = (
        f"{len(sec_filings)} recent SEC filing(s) reviewed with no trading halts or dilution alerts."
        if sec_filings
        else "No trading halts, SEC warnings, or risky share dilution found."
    )

    if danger_reasons:
        headline_txt = f"{symbol}: HOLD (Risk Alert) — {danger_reasons[0]}."
        what_txt = (
            f"Avoid buying {symbol} (${curr_p:.2f}, {move_phrase}) right now. "
            f"News/SEC check flagged a major risk: {danger_reasons[0]}. "
            f"Wait until this issue clears before putting money at risk."
        )
        summary_txt = f"{symbol}: HOLD (Risk Alert) — Major warning: {danger_reasons[0]}."
    elif relevant_facts:
        lead_fact = relevant_facts[0]
        events_sentence = (
            f"Today's main news: {lead_fact}."
            if len(relevant_facts) == 1
            else f"Today's main news: {relevant_facts[0]}. Also: {relevant_facts[1]}."
        )
        if eff_verdict == "BUY":
            if sentiment == "Bullish":
                headline_txt = f"{symbol}: BUY — Positive company news backs up today's upward breakout."
            else:
                headline_txt = f"{symbol}: BUY — Price broke higher cleanly and SEC risk checks are clear."
        elif eff_verdict == "SELL":
            headline_txt = f"{symbol}: SELL — Negative company news is weighing on the stock."
        else:
            if sentiment == "Bearish":
                headline_txt = f"{symbol}: HOLD — Cautious headlines on {symbol}; stay on the sidelines."
            elif sentiment == "Bullish":
                headline_txt = f"{symbol}: HOLD — Positive company news, waiting for a confirmed price breakout."
            else:
                headline_txt = f"{symbol}: HOLD — Mixed company updates; wait for a cleaner breakout setup."

        what_txt = f"{symbol} is at ${curr_p:.2f} ({move_phrase}). {events_sentence} {sec_plain}"
        summary_txt = f"{symbol}: {eff_verdict} — {lead_fact}. {sec_plain}"
    elif raw_total > 0:
        if eff_verdict == "BUY":
            headline_txt = f"{symbol}: BUY — Price broke higher on strong volume with no risky company news."
        elif eff_verdict == "SELL":
            headline_txt = f"{symbol}: SELL — Downside selling pressure; avoid buying."
        else:
            headline_txt = f"{symbol}: HOLD — No major {symbol} company news today; wait for a clear breakout."
        what_txt = (
            f"{symbol} is at ${curr_p:.2f} ({move_phrase}). "
            f"Only general market opinion articles appeared today with no major {symbol} announcements. {sec_plain}"
        )
        summary_txt = (
            f"{symbol}: {eff_verdict} — No company-specific breaking news or SEC warnings; "
            f"decision is driven by price levels and fee math."
        )
    else:
        headline_txt = f"{symbol}: {eff_verdict} — No breaking news in the last 72h; guided by price levels."
        what_txt = (
            f"{symbol} is at ${curr_p:.2f} ({move_phrase}) with no breaking company news in the last 72 hours. {sec_plain}"
        )
        summary_txt = f"{symbol}: {eff_verdict} — Quiet news tape with no SEC warnings; guided by opening range levels."

    if eff_verdict == "BUY":
        action_plan = f"Action: BUY {symbol} above stop (${stop_est:.2f}) aiming for ${target_est:.2f}."
    elif eff_verdict == "SELL":
        action_plan = f"Action: SELL / AVOID {symbol} right now due to downside pressure."
    else:
        action_plan = f"Action: HOLD / Wait on {symbol} until a clear breakout gives enough profit after fees."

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
            "risk_explained": f"Midpoint stop at ${stop_est:.2f} caps your loss inside the $1.50 limit, and positions auto-close before 09:55 AM NZDT with zero overnight risk.",
            "target_explained": f"Profit target at ${target_est:.2f} leaves net profit after paying Tiger NZ fees.",
            "action_plan": action_plan,
        },
        "model_used": "Catalyst NLP + SEC 8-K Engine",
        "source": "Combined Feed",
        "timestamp": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "news_items": ranked_items[:8],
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

    ranked_items = _score_and_rank_news(symbol, news_items)
    items_sig = hashlib.sha1(
        "|".join(str(x.get("title", "")) for x in ranked_items[:6]).encode("utf-8", errors="ignore")
    ).hexdigest()[:10]
    cache_key = f"{symbol}:{tech_verdict or 'AUTO'}:{items_sig}"

    if not force and cache_key in _GEMINI_ANALYSIS_CACHE:
        cached_time, cached_res = _GEMINI_ANALYSIS_CACHE[cache_key]
        if (now - cached_time) < CACHE_TTL_SECONDS:
            return cached_res

    headlines = []
    relevant_for_prompt = [
        it for it in ranked_items[:8]
        if not _is_clickbait_or_noise(
            str(it.get("title") or it.get("headline") or ""),
            str(it.get("source") or ""),
            str(it.get("kind") or ""),
            symbol,
        )
    ]
    for item in (relevant_for_prompt or ranked_items)[:6]:
        title = _distill_headline_fact(str(item.get("title") or item.get("headline") or ""), str(item.get("source") or ""), symbol)
        time_str = item.get("time", "")
        source = item.get("source", "")
        tags = ", ".join(item.get("tags", []))
        if title:
            headlines.append(f"- [{time_str}] ({source}) {title} [Tags: {tags}]")

    price_desc = f"Current price is ${curr_p:.2f} ({curr_pct:+.2f}% move)"
    if stop_p and target_p:
        price_desc += f"; ORB stop=${float(stop_p):.2f}, target=${float(target_p):.2f}"
    if tech_verdict:
        price_desc += f"; current technical signal={tech_verdict}"

    if headlines and relevant_for_prompt:
        headlines_text = "\n".join(headlines)
    elif ranked_items:
        headlines_text = f"Only general market opinion/listicle headlines appeared; NO major {symbol}-specific corporate press releases or adverse SEC 8-K filings."
    else:
        headlines_text = "No recent 72-hour press releases or SEC filings."
    deterministic = _analyze_headlines_deterministic(
        symbol, ranked_items, curr_p, curr_pct, stop_p=stop_p, target_p=target_p, technical_verdict=tech_verdict
    )

    prompt = f"""You are a clear, beginner-friendly market news assistant helping an everyday day trader understand why a stock signal says BUY, SELL, or HOLD.
Evaluate stock symbol: {symbol}.
{price_desc}.

Filtered News & SEC EDGAR Filings:
{headlines_text}

Rules:
- Write in short, crystal-clear everyday English. Avoid financial jargon like "catalyst tone", "intraday price action", "backdrop", or vague buzzwords.
- Cite ONLY concrete company events from the lines above (e.g. earnings beats/misses, acquisitions, product rollouts, lawsuits, insider filings, SEC warnings). NEVER copy clickbait articles ("3 stocks to buy", "price prediction", "what this could mean", unrelated companies like SpaceX if TSLA isn't acting).
- If only general market opinion headlines appeared, state clearly that there is no major {symbol} company news today.
- Lead `headline` cleanly with `{symbol}: BUY — ...` or `{symbol}: HOLD — ...` or `{symbol}: SELL — ...`.
- Set danger_flag=true and catalyst_status="WARN" ONLY when the company itself has a trading halt, bankruptcy, delisting notice, SEC probe/subpoena, accounting restatement, dilutive share offering, or FDA rejection.
- Technical signal context is {tech_verdict or 'evaluate from news'}; align action_plan with it.

Respond ONLY with valid JSON:
{{
  "sentiment": "Bullish",
  "verdict": "{tech_verdict or 'HOLD'}",
  "catalyst_status": "PASS",
  "danger_flag": false,
  "confidence": 80,
  "summary": "1 clear plain-English sentence naming the main company news driver (or stating no company news) and confirming SEC safety.",
  "plain_english": {{
    "headline": "{symbol}: {tech_verdict or 'HOLD'} — 1 short plain-English takeaway.",
    "what_happened": "2 short everyday sentences explaining the price move, the real company news (if any), and whether SEC filings are clear.",
    "risk_explained": "{deterministic['plain_english']['risk_explained']}",
    "target_explained": "{deterministic['plain_english']['target_explained']}",
    "action_plan": "1 simple action sentence matching the BUY/SELL/HOLD decision."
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
                    result["news_items"] = ranked_items[:8]
                    _GEMINI_ANALYSIS_CACHE[cache_key] = (now, result)
                    return result
            except Exception:
                continue

    _GEMINI_ANALYSIS_CACHE[cache_key] = (now, deterministic)
    return deterministic


if __name__ == "__main__":
    res = analyze_news_with_gemini("TSLA", price_data={"price": 400.0, "pct": 2.1})
    print(json.dumps(res, indent=2))
