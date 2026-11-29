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

    def test_clickbait_and_noise_filtered_in_favor_of_real_company_news(self):
        items = [
            {
                "title": "Billionaire Izzy Englander’s Millennium Cut Its SpaceX Shares 89% to 1.9 Million",
                "source": "Yahoo Finance",
                "time": self.now_iso,
                "tags": ["live-news", "TSLA"],
            },
            {
                "title": "Tesla Stock Price Prediction: Is a 30% Rally Possible in 2027?",
                "source": "Yahoo Finance",
                "time": self.now_iso,
                "tags": ["live-news", "TSLA"],
            },
            {
                "title": "3 EV Stocks To Own In November 2026",
                "source": "Yahoo Finance",
                "time": self.now_iso,
                "tags": ["live-news", "TSLA"],
            },
            {
                "title": "Tesla Full Self-Driving V15 Rollout: What the December Update Could Mean for TSLA Stock",
                "source": "Yahoo Finance",
                "time": self.now_iso,
                "tags": ["live-news", "TSLA"],
            },
            {
                "title": "Tesla Files to Buy German Machine Maker EMAG’s Assets to Build Optimus Robots",
                "source": "Yahoo Finance",
                "time": self.now_iso,
                "tags": ["live-news", "TSLA"],
            },
        ]
        with mock.patch.dict("os.environ", {"GEMINI_API_KEY": ""}, clear=False):
            res = analyze_news_with_gemini(
                "TSLA",
                news_items=items,
                price_data={"price": 400.0, "pct": 5.22, "stop": 389.95, "target": 420.10, "technical_verdict": "BUY"},
                force=True,
            )
        combined_text = f"{res['plain_english']['headline']} {res['plain_english']['what_happened']} {res['summary']}"
        self.assertNotIn("Billionaire", combined_text)
        self.assertNotIn("SpaceX", combined_text)
        self.assertNotIn("Price Prediction", combined_text)
        self.assertNotIn("3 EV Stocks", combined_text)
        self.assertNotIn("Catalyst tone", combined_text)
        self.assertIn("EMAG", combined_text)
        self.assertIn("Full Self-Driving V15 Rollout", combined_text)
        self.assertTrue(res["plain_english"]["headline"].startswith("TSLA: BUY"))

    def test_all_noise_headlines_honestly_reported_as_no_company_news(self):
        items = [
            {
                "title": "The Best 3 Dividend ETFs to Buy for Income in 2027",
                "source": "Yahoo Finance",
                "time": self.now_iso,
                "tags": ["live-news", "NVDA"],
            },
            {
                "title": "Bear Market Fears Are Back. Here's How I'm Preparing for the Next Downturn.",
                "source": "Yahoo Finance",
                "time": self.now_iso,
                "tags": ["live-news", "NVDA"],
            },
        ]
        with mock.patch.dict("os.environ", {"GEMINI_API_KEY": ""}, clear=False):
            res = analyze_news_with_gemini(
                "NVDA",
                news_items=items,
                price_data={"price": 155.38, "pct": 1.85, "stop": 152.00, "target": 162.14, "technical_verdict": "BUY"},
                force=True,
            )
        what = res["plain_english"]["what_happened"]
        self.assertNotIn("Dividend ETFs", what)
        self.assertNotIn("Bear Market Fears", what)
        self.assertIn("no major NVDA announcements", what)


if __name__ == "__main__":
    unittest.main()
