import datetime
import unittest
from unittest import mock

from trader.gemini_news import analyze_news_with_gemini


class TestGeminiNewsAccuracy(unittest.TestCase):
    def setUp(self):
        self.now_iso = datetime.datetime.now(datetime.timezone.utc).isoformat()

    def test_bullish_headlines_cited_and_scored_accurately(self):
        items = [
            {
                "title": "NVIDIA beats quarterly revenue estimates and raises Q1 guidance - Reuters",
                "source": "Reuters",
                "time": self.now_iso,
                "tags": ["live-news", "NVDA", "earnings"],
            },
            {
                "title": "Morgan Stanley raises price target on NVIDIA citing strong AI chip demand",
                "source": "Bloomberg",
                "time": self.now_iso,
                "tags": ["analyst", "NVDA"],
            },
        ]
        with mock.patch.dict("os.environ", {"GEMINI_API_KEY": ""}, clear=False):
            res = analyze_news_with_gemini(
                "NVDA",
                news_items=items,
                price_data={"price": 152.40, "pct": 3.1, "stop": 149.80, "target": 157.60, "technical_verdict": "BUY"},
                force=True,
            )
        self.assertEqual(res["sentiment"], "Bullish")
        self.assertEqual(res["verdict"], "BUY")
        self.assertFalse(res["danger_flag"])
        self.assertIn("NVIDIA beats quarterly revenue estimates", res["plain_english"]["what_happened"])
        self.assertIn("Earnings & Guidance", res["themes"])
        self.assertIn("149.80", res["plain_english"]["risk_explained"])

    def test_bearish_headlines_never_default_to_bullish_buy(self):
        items = [
            {
                "title": "Acme Corp misses Q3 earnings estimates and cuts full-year guidance - CNBC",
                "source": "CNBC",
                "time": self.now_iso,
                "tags": ["live-news", "ACME"],
            },
            {
                "title": "Analyst downgrades ACME to Underperform after weak demand outlook",
                "source": "MarketWatch",
                "time": self.now_iso,
                "tags": ["analyst", "ACME"],
            },
        ]
        with mock.patch.dict("os.environ", {"GEMINI_API_KEY": ""}, clear=False):
            res = analyze_news_with_gemini(
                "ACME",
                news_items=items,
                price_data={"price": 42.10, "pct": -4.6, "stop": 41.20, "target": 43.90},
                force=True,
            )
        self.assertEqual(res["sentiment"], "Bearish")
        self.assertIn(res["verdict"], ("SELL", "HOLD"))
        self.assertNotEqual(res["verdict"], "BUY")
        self.assertIn("misses Q3 earnings", res["plain_english"]["what_happened"])

    def test_severe_risk_triggers_danger_flag_and_blocks_buy(self):
        items = [
            {
                "title": "SEC filing 8-K: BIOT announces secondary stock offering and trading halt pending probe",
                "source": "SEC EDGAR",
                "kind": "filing",
                "items": ["3.01"],
                "time": self.now_iso,
                "tags": ["8-K", "halt", "BIOT"],
            }
        ]
        with mock.patch.dict("os.environ", {"GEMINI_API_KEY": ""}, clear=False):
            res = analyze_news_with_gemini(
                "BIOT",
                news_items=items,
                price_data={"price": 18.50, "pct": 0.4, "technical_verdict": "BUY"},
                force=True,
            )
        self.assertTrue(res["danger_flag"])
        self.assertEqual(res["catalyst_status"], "WARN")
        self.assertEqual(res["verdict"], "HOLD")


if __name__ == "__main__":
    unittest.main()
