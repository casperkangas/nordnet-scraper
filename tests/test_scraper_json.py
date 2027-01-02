import asyncio
from datetime import datetime
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np
import openpyxl
import pandas as pd

import scraper_json
from scraper_utils import (
    _calc_composite_for_group,
    _normalize_series,
    assign_daily_ranks,
    build_rankings_by_date,
    calculate_direction_counts,
    calculate_momentum_score,
    format_rank_change,
    get_active_trading_dates,
    get_non_partial_dates,
)


class _FakeLocatorNode:
    def __init__(self, text=None, wait_exc=None):
        self._text = text
        self._wait_exc = wait_exc

    async def wait_for(self, state="attached", timeout=30000):
        if self._wait_exc is not None:
            raise self._wait_exc

    async def text_content(self):
        return self._text


class _FakeLocator:
    def __init__(self, texts=None, wait_exc=None):
        self._texts = texts or []
        self._wait_exc = wait_exc
        self.first = _FakeLocatorNode(
            text=self._texts[0] if self._texts else None,
            wait_exc=wait_exc,
        )

    async def count(self):
        return len(self._texts)

    def nth(self, index):
        return _FakeLocatorNode(text=self._texts[index])


class _FakeResponse:
    def __init__(self, status=200):
        self.status = status


class _FakePage:
    def __init__(self, responses):
        self._responses = responses
        self._current_url = None
        self.closed = False
        self.locator_calls = 0

    async def goto(self, url, wait_until="domcontentloaded", timeout=30000):
        self._current_url = url
        handler = self._responses[url]
        self._current_payload = await handler()
        return _FakeResponse(status=self._current_payload.get("status", 200))

    def locator(self, selector):
        self.locator_calls += 1
        if "typography-title2" in selector:
            return _FakeLocator(self._current_payload.get("price_texts", []))
        return _FakeLocator(["ok"])

    async def eval_on_selector_all(self, selector, script):
        return self._current_payload.get("aria_labels", [])

    async def close(self):
        self.closed = True


class _FakeContext:
    def __init__(self, responses):
        self._responses = responses
        self.routes = []
        self.pages_created = 0
        self.closed = False

    async def route(self, pattern, handler):
        self.routes.append((pattern, handler))

    async def new_page(self):
        self.pages_created += 1
        return _FakePage(self._responses)

    async def close(self):
        self.closed = True


class _FakeBrowser:
    def __init__(self, responses):
        self.context = _FakeContext(responses)
        self.closed = False

    async def new_context(self, user_agent=None):
        return self.context

    async def close(self):
        self.closed = True


class _FakeChromium:
    def __init__(self, responses):
        self.browser = _FakeBrowser(responses)

    async def launch(self, headless=True):
        return self.browser


class _FakePlaywrightManager:
    def __init__(self, responses):
        self.chromium = _FakeChromium(responses)

    async def __aenter__(self):
        return self

    async def __aexit__(self, exc_type, exc, tb):
        return False


class TestScraperJsonLogic(unittest.TestCase):
    def test_format_rank_change(self):
        self.assertEqual(format_rank_change(1, 3), "↑ 2")
        self.assertEqual(format_rank_change(5, 4), "↓ 1")
        self.assertEqual(format_rank_change(2, 2), "-")
        self.assertEqual(format_rank_change(10, np.nan), "-")

    def test_normalize_series(self):
        s1 = pd.Series([10, 20, 30])
        res1 = _normalize_series(s1, clip_pct=(0, 100))
        self.assertAlmostEqual(res1.iloc[0], 0.0)
        self.assertAlmostEqual(res1.iloc[1], 50.0)
        self.assertAlmostEqual(res1.iloc[2], 100.0)

        res_inv = _normalize_series(s1, invert=True, clip_pct=(0, 100))
        self.assertAlmostEqual(res_inv.iloc[0], 100.0)
        self.assertAlmostEqual(res_inv.iloc[1], 50.0)
        self.assertAlmostEqual(res_inv.iloc[2], 0.0)

    def test_calc_composite_for_group(self):
        data = {
            "Total Value Score": [100.0, 50.0],
            "Industry Value Score": [100.0, 50.0],
            "Expected Upside": [100.0, 50.0],
            "Risk Spread": [0.0, 100.0],
        }
        group = pd.DataFrame(data)
        res = _calc_composite_for_group(group)
        self.assertGreater(res.iloc[0], res.iloc[1])

    def test_build_rankings_by_date(self):
        data = {
            "Date": ["2026-08-01", "2026-08-01", "2026-08-02", "2026-08-02"],
            "Ticker": ["STOCK_A", "STOCK_B", "STOCK_A", "STOCK_B"],
            "⭐ Composite Score": [80.0, 90.0, 95.0, 85.0],
        }
        df = pd.DataFrame(data)
        rankings = build_rankings_by_date(df)

        self.assertEqual(rankings["2026-08-01"]["STOCK_B"], 1)
        self.assertEqual(rankings["2026-08-01"]["STOCK_A"], 2)
        self.assertEqual(rankings["2026-08-02"]["STOCK_A"], 1)
        self.assertEqual(rankings["2026-08-02"]["STOCK_B"], 2)

    def test_parse_metric_aria_label_with_currency(self):
        self.assertEqual(
            scraper_json.parse_metric_aria_label_with_currency(
                "Liikevaihto: 103\xa0500\xa0000 SEK"
            ),
            ("Liikevaihto", 103500000.0, "SEK"),
        )
        self.assertEqual(
            scraper_json.parse_metric_aria_label_with_currency("EPS: 1,25 SEK"),
            ("EPS", 1.25, "SEK"),
        )
        self.assertEqual(
            scraper_json.parse_metric_aria_label_with_currency("EBIT: 2\xa0500\xa0000 EUR"),
            ("EBIT", 2500000.0, "EUR"),
        )
        self.assertEqual(
            scraper_json.parse_metric_aria_label_with_currency("EPS: 0,40 USD"),
            ("EPS", 0.4, "USD"),
        )
        self.assertEqual(
            scraper_json.parse_metric_aria_label_with_currency("Osinkotuotto: 5,25 %"),
            ("Osinkotuotto", 5.25, None),
        )
        self.assertEqual(
            scraper_json.parse_metric_aria_label_with_currency("PEG: Ei käytettävissä"),
            ("PEG", None, None),
        )

    def test_scrape_stock_on_page_records_reporting_currency(self):
        async def sek_handler():
            return {
                "price_texts": ["8,67"],
                "aria_labels": [
                    "P/E: 17,15",
                    "Liikevaihto: 100\xa0000\xa0000 SEK",
                    "EBIT: 5\xa0000\xa0000 SEK",
                    "EPS: 2,50 SEK",
                ],
            }

        async def eur_handler():
            return {
                "price_texts": ["10,00"],
                "aria_labels": ["P/E: 12,0", "EPS: 0,83 EUR"],
            }

        targets = [
            {"ticker": "SSABBH", "url": "https://example.com/ssabbh", "industry": "Industrial"},
            {"ticker": "EURCO", "url": "https://example.com/eurco", "industry": "Tech"},
        ]
        responses = {
            "https://example.com/ssabbh": sek_handler,
            "https://example.com/eurco": eur_handler,
        }
        fake_manager = _FakePlaywrightManager(responses)

        async def _no_sleep(_seconds):
            return None

        with patch.object(scraper_json, "async_playwright", return_value=fake_manager), patch.object(
            scraper_json.asyncio, "sleep", side_effect=_no_sleep
        ):
            results = asyncio.run(
                scraper_json.scrape_all_stocks(
                    targets, today_str="2026-12-25", concurrency=2, max_retries=0
                )
            )

        by_ticker = {r["Ticker"]: r for r in results}
        self.assertEqual(by_ticker["SSABBH"]["Reporting Currency"], "SEK")
        self.assertEqual(by_ticker["SSABBH"]["Liikevaihto"], 100000000.0)
        self.assertEqual(by_ticker["EURCO"]["Reporting Currency"], "EUR")
        self.assertEqual(scraper_json.parse_price("12,34"), 12.34)
        self.assertEqual(scraper_json.parse_price("1\xa0234,56"), 1234.56)
        self.assertEqual(scraper_json.parse_price(" 49.60 "), 49.6)
        self.assertIsNone(scraper_json.parse_price(None))
        self.assertIsNone(scraper_json.parse_price(""))
        self.assertIsNone(scraper_json.parse_price("N/A"))
        self.assertIsNone(scraper_json.parse_price("nan"))

    def test_parse_metric_aria_label(self):
        self.assertEqual(
            scraper_json.parse_metric_aria_label("P/E: 15,4 EUR"),
            ("P/E", 15.4),
        )
        self.assertEqual(
            scraper_json.parse_metric_aria_label("Osinkotuotto: 5,25 %"),
            ("Osinkotuotto", 5.25),
        )
        self.assertEqual(
            scraper_json.parse_metric_aria_label("Liikevaihto: 1\xa0234\xa0000 EUR"),
            ("Liikevaihto", 1234000.0),
        )
        self.assertEqual(
            scraper_json.parse_metric_aria_label("PEG: Ei käytettävissä"),
            ("PEG", None),
        )
        self.assertEqual(
            scraper_json.parse_metric_aria_label("P/E: custom:text"),
            ("P/E", "custom:text"),
        )
        self.assertIsNone(scraper_json.parse_metric_aria_label("Unrelated: 100"))
        self.assertIsNone(scraper_json.parse_metric_aria_label("NoColonHere"))
        self.assertIsNone(scraper_json.parse_metric_aria_label(None))

    def test_load_targets(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            root = Path(tmpdir)
            (root / "targets_real_estate.txt").write_text(
                "# Comment line\n\nTOIVO, https://www.nordnet.fi/osakkeet/kurssit/toivo\n",
                encoding="utf-8",
            )
            (root / "targets_tech.txt").write_text(
                "NOKIA,https://www.nordnet.fi/osakkeet/kurssit/nokia\n",
                encoding="utf-8",
            )

            targets = scraper_json.load_targets(root)
            self.assertEqual(
                targets,
                [
                    {
                        "ticker": "TOIVO",
                        "url": "https://www.nordnet.fi/osakkeet/kurssit/toivo",
                        "industry": "Real Estate",
                    },
                    {
                        "ticker": "NOKIA",
                        "url": "https://www.nordnet.fi/osakkeet/kurssit/nokia",
                        "industry": "Tech",
                    },
                ],
            )

    def test_validate_scrape_results(self):
        good_records = [
            {"Ticker": "A", "Current Price": 10.0},
            {"Ticker": "B", "Current Price": 20.0},
            {"Ticker": "C", "Current Price": 30.0},
            {"Ticker": "D", "Current Price": 40.0},
            {"Ticker": "E", "Current Price": None},
        ]
        # 5/5 scraped (100% >= 80%), 1/5 missing price (20% <= 20%)
        scraper_json.validate_scrape_results(good_records, expected_count=5)

        with self.assertRaises(RuntimeError):
            scraper_json.validate_scrape_results(good_records[:3], expected_count=5)

        too_many_missing = [
            {"Ticker": "A", "Current Price": 10.0},
            {"Ticker": "B", "Current Price": None},
            {"Ticker": "C", "Current Price": None},
            {"Ticker": "D", "Current Price": 40.0},
            {"Ticker": "E", "Current Price": 50.0},
        ]
        with self.assertRaises(RuntimeError):
            scraper_json.validate_scrape_results(too_many_missing, expected_count=5)

    def test_scrape_all_stocks_concurrency_retry_and_order(self):
        attempts = {"AAA": 0, "BBB": 0, "CCC": 0}

        async def make_handler(ticker, delay, fail_first=False, null_price_first=False):
            attempts[ticker] += 1
            if delay:
                await asyncio.sleep(delay)
            if fail_first and attempts[ticker] == 1:
                raise TimeoutError("transient timeout")
            if null_price_first and attempts[ticker] == 1:
                return {"price_texts": [], "aria_labels": ["P/E: 12,5"]}
            return {
                "price_texts": ["10,50"],
                "aria_labels": ["P/E: 15,0", "EPS: 1,25 EUR"],
            }

        targets = [
            {"ticker": "AAA", "url": "https://example.com/aaa", "industry": "Tech"},
            {"ticker": "BBB", "url": "https://example.com/bbb", "industry": "Tech"},
            {"ticker": "CCC", "url": "https://example.com/ccc", "industry": "Finance"},
        ]
        responses = {
            "https://example.com/aaa": lambda: make_handler("AAA", 0.02, fail_first=True),
            "https://example.com/bbb": lambda: make_handler("BBB", 0.01, null_price_first=True),
            "https://example.com/ccc": lambda: make_handler("CCC", 0.0),
        }

        fake_manager = _FakePlaywrightManager(responses)

        async def _no_sleep(_seconds):
            return None

        with patch.object(scraper_json, "async_playwright", return_value=fake_manager), patch.object(
            scraper_json.asyncio, "sleep", side_effect=_no_sleep
        ):
            results = asyncio.run(
                scraper_json.scrape_all_stocks(
                    targets,
                    today_str="2026-12-24",
                    concurrency=2,
                    max_retries=2,
                )
            )

        self.assertEqual([r["Ticker"] for r in results], ["AAA", "BBB", "CCC"])
        self.assertEqual(attempts["AAA"], 2)
        self.assertEqual(attempts["BBB"], 2)
        self.assertEqual(attempts["CCC"], 1)
        self.assertEqual(results[0]["Current Price"], 10.5)
        self.assertEqual(results[1]["EPS"], 1.25)
        self.assertEqual(fake_manager.chromium.browser.context.pages_created, 2)
        self.assertTrue(fake_manager.chromium.browser.closed)

    def test_scrape_http_429_triggers_immediate_retry_without_locator_wait(self):
        attempts = {"RATE": 0}
        created_pages = []

        async def rate_limited_then_ok():
            attempts["RATE"] += 1
            if attempts["RATE"] == 1:
                return {"status": 429, "price_texts": [], "aria_labels": []}
            return {"status": 200, "price_texts": ["12,34"], "aria_labels": ["P/E: 14,0"]}

        targets = [{"ticker": "RATE", "url": "https://example.com/rate", "industry": "Tech"}]
        responses = {"https://example.com/rate": rate_limited_then_ok}

        class _TrackingContext(_FakeContext):
            async def new_page(self):
                page = await super().new_page()
                created_pages.append(page)
                return page

        fake_manager = _FakePlaywrightManager(responses)
        fake_manager.chromium.browser.context = _TrackingContext(responses)

        async def _no_sleep(_seconds):
            return None

        with patch.object(scraper_json, "async_playwright", return_value=fake_manager), patch.object(
            scraper_json.asyncio, "sleep", side_effect=_no_sleep
        ):
            results = asyncio.run(
                scraper_json.scrape_all_stocks(
                    targets,
                    today_str="2026-12-25",
                    concurrency=1,
                    max_retries=2,
                )
            )

        self.assertEqual(attempts["RATE"], 2)
        self.assertEqual(results[0]["Current Price"], 12.34)
        # First attempt returned 429 and skipped locators; only second attempt called locators twice
        self.assertEqual(created_pages[0].locator_calls, 2)

    def test_save_and_load_master_history_roundtrip(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            master_path = Path(tmpdir) / "Stock_Analysis_Master.jsonl"
            df = pd.DataFrame(
                [
                    {"Date": "2026-12-24", "Ticker": "NOKIA", "Current Price": 7.75},
                    {"Date": "2026-12-23", "Ticker": "HIAB", "Current Price": 49.50},
                    {"Date": "2026-12-23", "Ticker": "NOKIA", "Current Price": 7.60},
                ]
            )
            scraper_json.save_master_history(df, master_path)

            raw_lines = master_path.read_text(encoding="utf-8").strip().splitlines()
            self.assertEqual(len(raw_lines), 3)
            first_record = json.loads(raw_lines[0])
            self.assertEqual(first_record["Date"], "2026-12-23")
            self.assertEqual(first_record["Ticker"], "HIAB")
            self.assertIsInstance(first_record["Date"], str)

            loaded = scraper_json.load_master_history(
                master_path=master_path,
                legacy_path=Path(tmpdir) / "missing.json",
            )
            self.assertEqual(list(loaded["Date"]), ["2026-12-23", "2026-12-23", "2026-12-24"])
            self.assertEqual(list(loaded["Ticker"]), ["HIAB", "NOKIA", "NOKIA"])

    def test_build_dashboard_outputs_end_to_end(self):
        rows = []
        dates = [
            "2026-12-10",
            "2026-12-15",
            "2026-12-23",
            "2026-12-24",
        ]
        # Construct multi-day metrics for two stocks
        for i, run_date in enumerate(dates):
            rows.append(
                {
                    "Date": run_date,
                    "Ticker": "ALPHA",
                    "Industry": "Tech",
                    "Current Price": 10.0 + i,
                    "Total Value Score": 80.0 + i,
                    "Industry Value Score": 75.0 + i,
                    "Expected Upside": 25.0 + i,
                    "Risk Spread": 15.0,
                }
            )
            rows.append(
                {
                    "Date": run_date,
                    "Ticker": "BETA",
                    "Industry": "Tech",
                    "Current Price": 20.0 - i,
                    "Total Value Score": 50.0,
                    "Industry Value Score": 50.0,
                    "Expected Upside": 10.0,
                    "Risk Spread": 30.0,
                }
            )

        outputs = scraper_json.build_dashboard_outputs(pd.DataFrame(rows), "2026-12-24")
        today_df = outputs["today_df"]
        historical_export = outputs["historical_export"]

        self.assertNotIn("trend_df", outputs)
        self.assertNotIn("price_trend_df", outputs)
        self.assertEqual(list(today_df["Ticker"]), ["ALPHA", "BETA"])
        self.assertEqual(list(today_df["Current Rank"]), [1, 2])
        self.assertEqual(today_df.loc[today_df["Ticker"] == "ALPHA", "Rank Change"].iloc[0], "-")
        self.assertEqual(today_df.loc[today_df["Ticker"] == "ALPHA", "7-Day Rank Change"].iloc[0], "-")
        self.assertIn("📈 Momentum Score", today_df.columns)

        self.assertEqual(historical_export["dates"], dates)
        self.assertEqual(sorted(historical_export["tickers"].keys()), ["ALPHA", "BETA"])
        alpha_series = historical_export["tickers"]["ALPHA"]
        self.assertEqual(alpha_series["idx"], [0, 1, 2, 3])
        self.assertEqual(alpha_series["price"], [10.0, 11.0, 12.0, 13.0])
        self.assertEqual(alpha_series["rank"][-1], 1)
        self.assertEqual(len(alpha_series["composite"]), 4)
        self.assertEqual(len(alpha_series["value"]), 4)
        # Must serialize cleanly as strict JSON with no NaN
        serialized = json.dumps(historical_export, allow_nan=False)
        self.assertIn('"ALPHA"', serialized)

        with tempfile.TemporaryDirectory() as tmpdir:
            web_dir = Path(tmpdir)
            scraper_json.export_web_assets(outputs, web_dir)
            exported_names = sorted(p.name for p in web_dir.iterdir())
            self.assertEqual(
                exported_names,
                ["web_historical_timeseries.json", "web_today_snapshot.json"],
            )

    def test_normalize_series_constant_values_preserves_nans(self):
        series = pd.Series([10.0, np.nan, 10.0])
        res = _normalize_series(series)
        self.assertEqual(res.iloc[0], 50.0)
        self.assertTrue(np.isnan(res.iloc[1]))
        self.assertEqual(res.iloc[2], 50.0)

    def test_calculate_momentum_score_renormalizes_and_handles_all_missing(self):
        df = pd.DataFrame(
            {
                "Price ↑": [13, 0, 6],
                "Price ↓": [5, 0, 4],
                "Score ↑": [0, 0, 3],
                "Score ↓": [0, 0, 1],
            }
        )
        scores = calculate_momentum_score(df)
        self.assertAlmostEqual(scores.iloc[0], 72.2)
        self.assertTrue(np.isnan(scores.iloc[1]))
        self.assertAlmostEqual(scores.iloc[2], 67.5)

    def test_deterministic_tie_breaking_in_rankings(self):
        df = pd.DataFrame(
            {
                "Date": ["2026-12-24", "2026-12-24", "2026-12-24"],
                "Ticker": ["BETA", "ZETA", "ALPHA"],
                "⭐ Composite Score": [80.0, 80.0, 80.0],
                "Total Value Score": [60.0, 65.0, 60.0],
            }
        )
        rankings = build_rankings_by_date(df)
        self.assertEqual(rankings["2026-12-24"], {"ZETA": 1, "ALPHA": 2, "BETA": 3})

        daily_ranks = assign_daily_ranks(df)
        self.assertEqual(list(daily_ranks), [3.0, 1.0, 2.0])

    def test_build_dashboard_outputs_normalizes_industry_and_excludes_retired_tickers(self):
        df = pd.DataFrame(
            [
                {
                    "Date": "2026-12-23",
                    "Ticker": "ACTIVE",
                    "Industry": "Real_estate",
                    "Current Price": 10.0,
                    "Total Value Score": 70.0,
                    "Industry Value Score": 70.0,
                    "Expected Upside": 15.0,
                    "Risk Spread": 10.0,
                },
                {
                    "Date": "2026-12-23",
                    "Ticker": "RETIRED",
                    "Industry": "Tech",
                    "Current Price": 5.0,
                    "Total Value Score": 40.0,
                    "Industry Value Score": 40.0,
                    "Expected Upside": 5.0,
                    "Risk Spread": 20.0,
                },
                {
                    "Date": "2026-12-24",
                    "Ticker": "ACTIVE",
                    "Industry": "Real_estate",
                    "Current Price": 11.0,
                    "Total Value Score": 75.0,
                    "Industry Value Score": 75.0,
                    "Expected Upside": 20.0,
                    "Risk Spread": 10.0,
                },
            ]
        )
        outputs = scraper_json.build_dashboard_outputs(df, "2026-12-24")
        self.assertEqual(outputs["today_df"]["Industry"].iloc[0], "Real Estate")
        self.assertNotIn("Real_estate", set(outputs["final_df"]["Industry"]))
        self.assertNotIn("trend_df", outputs)
        self.assertNotIn("price_trend_df", outputs)
        self.assertEqual(list(outputs["historical_export"]["tickers"].keys()), ["ACTIVE"])
        self.assertEqual(outputs["historical_export"]["dates"], ["2026-12-23", "2026-12-24"])
        json.dumps(outputs["historical_export"], allow_nan=False)

    def test_composite_capped_prior_for_missing_analyst_data(self):
        group = pd.DataFrame(
            {
                "Ticker": ["COV_STRONG", "UNCOV_STRONG", "UNCOV_WEAK", "MID_1", "MID_2"],
                "Total Value Score": [90.0, 90.0, 10.0, 50.0, 60.0],
                "Industry Value Score": [90.0, 90.0, 10.0, 50.0, 60.0],
                "Expected Upside": [40.0, np.nan, np.nan, 15.0, 25.0],
                "Risk Spread": [5.0, np.nan, np.nan, 20.0, 15.0],
            }
        )
        scores = _calc_composite_for_group(group, missing_prior=45.0)
        by_ticker = dict(zip(group["Ticker"], scores))

        # Strong covered stock beats equally strong uncovered stock (no free 100s)
        self.assertGreater(by_ticker["COV_STRONG"], by_ticker["UNCOV_STRONG"])
        # Strong uncovered stock stays competitive rather than crushed
        self.assertGreater(by_ticker["UNCOV_STRONG"], 65.0)
        # Weak uncovered stock is not inflated upward toward 45
        self.assertLess(by_ticker["UNCOV_WEAK"], 15.0)

    def test_calculate_direction_counts_rolling_window_and_gap_bridging(self):
        # 25 dates: 4 drops before window, then 20 recent transitions (14 rises + 1 bridged NaN rise + 4 drops)
        dates = [f"2026-11-{day:02d}" for day in range(1, 26)]
        prices = [100.0, 90.0, 80.0, 70.0, 60.0]
        for step in range(1, 15):
            prices.append(60.0 + step)
        prices.append(np.nan)  # gap bridged as rise from 74.0 to 80.0
        prices.append(80.0)
        for step in range(1, 5):
            prices.append(80.0 - step)

        df = pd.DataFrame(
            [{"Date": d, "Ticker": "T1", "Current Price": p} for d, p in zip(dates, prices)]
        )
        counts = calculate_direction_counts(df, "Current Price", "Price ↑", "Price ↓", window=20)
        row = counts.iloc[0]
        self.assertEqual(row["Price ↑"], 15)
        self.assertEqual(row["Price ↓"], 4)

    def test_rescore_historical_dataframe(self):
        raw_df = pd.DataFrame(
            [
                {
                    "Date": "2026-12-23",
                    "Ticker": "A",
                    "Industry": "Real_estate",
                    "Current Price": 10.0,
                    "P/E": 12.0,
                    "EPS": 1.0,
                    "P/B": 1.0,
                    "P/S": 1.5,
                    "EBIT": 20.0,
                    "Liikevaihto": 100.0,
                    "Osinkotuotto": 4.0,
                    "Analyst Rating": 4.0,
                    "Total Analysts": 5.0,
                    "Total Value Score": 1.0,  # stale value to overwrite
                },
                {
                    "Date": "2026-12-24",
                    "Ticker": "A",
                    "Industry": "Real_estate",
                    "Current Price": 10.0,
                    "P/E": 12.0,
                    "EPS": 1.0,
                    "P/B": 1.0,
                    "P/S": 1.5,
                    "EBIT": 20.0,
                    "Liikevaihto": 100.0,
                    "Osinkotuotto": 4.0,
                    "Analyst Rating": 4.0,
                    "Total Analysts": 5.0,
                    "Total Value Score": 1.0,
                },
            ]
        )
        rescored = scraper_json.rescore_historical_dataframe(raw_df)
        self.assertEqual(len(rescored), 2)
        self.assertEqual(list(rescored["Industry"].unique()), ["Real Estate"])
        self.assertAlmostEqual(rescored["EBIT Margin %"].iloc[0], 20.0)
        self.assertAlmostEqual(rescored["Earnings Yield %"].iloc[0], round(100.0 / 12.0, 2))
        self.assertGreater(rescored["Total Value Score"].iloc[0], 50.0)

    def test_get_active_trading_dates_and_holiday_hygiene(self):
        tickers = [f"T{i:02d}" for i in range(12)]
        rows = []
        # Day 1: active baseline
        for i, t in enumerate(tickers):
            rows.append(
                {
                    "Date": "2026-12-21",
                    "Ticker": t,
                    "Industry": "Tech",
                    "Current Price": 10.0 + i,
                    "Total Value Score": 60.0 + i,
                    "Industry Value Score": 60.0,
                    "Expected Upside": 10.0,
                    "Risk Spread": 15.0,
                }
            )
        # Partial date (only 2/12 tickers)
        for i in range(2):
            rows.append(
                {
                    "Date": "2026-12-22",
                    "Ticker": tickers[i],
                    "Industry": "Tech",
                    "Current Price": 99.0,
                    "Total Value Score": 95.0,
                    "Industry Value Score": 95.0,
                    "Expected Upside": 40.0,
                    "Risk Spread": 5.0,
                }
            )
        # Day 3: active trading day (all prices move)
        for i, t in enumerate(tickers):
            rows.append(
                {
                    "Date": "2026-12-23",
                    "Ticker": t,
                    "Industry": "Tech",
                    "Current Price": 11.0 + i,
                    "Total Value Score": 60.0 + (11 - i if i < 2 else i),
                    "Industry Value Score": 60.0,
                    "Expected Upside": 10.0,
                    "Risk Spread": 15.0,
                }
            )
        # Holiday day: 100% identical prices to 2026-12-23
        for i, t in enumerate(tickers):
            rows.append(
                {
                    "Date": "2026-12-24",
                    "Ticker": t,
                    "Industry": "Tech",
                    "Current Price": 11.0 + i,
                    "Total Value Score": 60.0 + (11 - i if i < 2 else i),
                    "Industry Value Score": 60.0,
                    "Expected Upside": 10.0,
                    "Risk Spread": 15.0,
                }
            )

        df = pd.DataFrame(rows)
        self.assertEqual(
            get_non_partial_dates(df), ["2026-12-21", "2026-12-23", "2026-12-24"]
        )
        self.assertEqual(get_active_trading_dates(df), ["2026-12-21", "2026-12-23"])

        outputs = scraper_json.build_dashboard_outputs(df, "2026-12-24")
        self.assertEqual(
            outputs["historical_export"]["dates"], ["2026-12-21", "2026-12-23"]
        )
        today_df = outputs["today_df"].set_index("Ticker")
        # Only 1 active transition (21 -> 23), not 2 (holiday 24 excluded)
        self.assertEqual(today_df.loc["T00", "Price ↑"], 1)
        # 1D Rank Change on holiday uses active comparison 2026-12-23 vs 2026-12-21
        self.assertEqual(today_df.loc["T00", "Rank Change Value"], 11)

    def test_build_snapshot_export_and_ratings_updated_date(self):
        from unittest.mock import MagicMock

        with tempfile.TemporaryDirectory() as tmpdir:
            tmp = Path(tmpdir)
            xlsx_path = tmp / "Manual_Analyst_Ratings.xlsx"
            wb = openpyxl.Workbook()
            ws = wb.active
            ws.append(["Ticker", "Buy", "Hold", "Sell", "Worst Case", "Probable Case", "Best Case"])
            ws.append(["NOKIA", 5, 2, 0, -5.0, 15.0, 35.0])
            ws.append(["UNCOV", 0, 0, 0, np.nan, np.nan, np.nan])
            wb.save(xlsx_path)

            # Live workbook reads non-empty YYYY-MM-DD modified timestamp
            live_modified = scraper_json.get_ratings_updated_date(xlsx_path)
            self.assertRegex(live_modified or "", r"^\d{4}-\d{2}-\d{2}$")

            fake_wb = MagicMock()
            fake_wb.properties.modified = datetime(2026, 11, 19, 21, 49, 47)
            with patch.object(scraper_json.openpyxl, "load_workbook", return_value=fake_wb):
                self.assertEqual(
                    scraper_json.get_ratings_updated_date(xlsx_path), "2026-11-19"
                )

            scraped = pd.DataFrame(
                [
                    {"Ticker": "NOKIA", "Date": "2026-12-25", "Reporting Currency": "EUR"},
                    {"Ticker": "UNCOV", "Date": "2026-12-25", "Reporting Currency": "SEK"},
                ]
            )
            merged = scraper_json.merge_manual_ratings(scraped, xlsx_path)
            self.assertTrue(pd.api.types.is_float_dtype(merged["Analyst Rating"]))
            self.assertTrue(
                pd.isna(merged.loc[merged["Ticker"] == "UNCOV", "Analyst Rating"].iloc[0])
            )

            today_df = pd.DataFrame(
                [
                    {
                        "Ticker": "SSABBH",
                        "Date": "2026-12-25",
                        "Industry": "Industrial",
                        "Reporting Currency": "SEK",
                        "Current Price": 8.671234,
                        "Liikevaihto": 103500000.0,
                        "EBIT": np.nan,
                        "Current Rank": 1.0,
                        "Previous Rank": 2.0,
                        "Rank Change": "↑ 1",
                        "Rank Change Value": 1,
                        "7-Day Rank Change": "-",
                        "7-Day Rank Change Value": 0,
                        "Analyst Rating": 4.0,
                        "Total Analysts": 20.0,
                        "Buy": 12.0,
                        "Hold": 6.0,
                        "Sell": 2.0,
                        "Osinko/osake": 2.6,
                        "Omistajia Nordnetissä*": 17005.0,
                        "⭐ Composite Score": 72.345,
                    },
                    {
                        "Ticker": "NOKIA",
                        "Date": "2026-12-25",
                        "Industry": "Tech",
                        "Reporting Currency": "EUR",
                        "Current Price": 4.5,
                        "Current Rank": 2.0,
                        "Previous Rank": 1.0,
                        "Rank Change": "↓ 1",
                        "Rank Change Value": -1,
                        "7-Day Rank Change": "-",
                        "7-Day Rank Change Value": 0,
                        "Analyst Rating": 3.5,
                        "Total Analysts": 10.0,
                        "Buy": 5.0,
                        "Hold": 3.0,
                        "Sell": 2.0,
                        "Osinko/osake": 0.14,
                        "Omistajia Nordnetissä*": 200000.0,
                        "⭐ Composite Score": 60.12,
                    },
                ]
            )
            snapshot = scraper_json.build_snapshot_export(
                today_df, "2026-12-25", ratings_updated="2026-11-19"
            )
            self.assertEqual(snapshot["date"], "2026-12-25")
            self.assertEqual(snapshot["ratings_updated"], "2026-11-19")
            self.assertEqual(len(snapshot["stocks"]), 2)

            ssabbh = snapshot["stocks"][0]
            nokia = snapshot["stocks"][1]
            for dropped_key in (
                "Date",
                "Previous Rank",
                "Analyst Rating",
                "Rank Change",
                "7-Day Rank Change",
            ):
                self.assertNotIn(dropped_key, ssabbh)
            for kept_key in (
                "Total Analysts",
                "Buy",
                "Hold",
                "Sell",
                "Osinko/osake",
                "Omistajia Nordnetissä*",
                "Rank Change Value",
                "7-Day Rank Change Value",
            ):
                self.assertIn(kept_key, ssabbh)
            self.assertEqual(ssabbh["Reporting Currency"], "SEK")
            self.assertNotIn("Reporting Currency", nokia)
            self.assertEqual(ssabbh["Current Price"], 8.6712)
            self.assertEqual(ssabbh["⭐ Composite Score"], 72.3)
            self.assertIsNone(ssabbh["EBIT"])
            json.dumps(snapshot, allow_nan=False)

    def test_rescore_historical_dataframe_remaps_and_purges_partial(self):
        rows = []
        tickers = ["FIA1S", "ALMA", "T3", "T4"]
        for d in ("2026-08-28", "2026-08-30", "2026-08-31"):
            for t in tickers:
                rows.append(
                    {
                        "Date": d,
                        "Ticker": t,
                        "Industry": "Energy" if t == "FIA1S" else "Industrial",
                        "Current Price": 10.0,
                        "P/E": 12.0,
                    }
                )
        # 1-row partial scrape (25% < 50% of 4)
        rows.append(
            {
                "Date": "2026-08-29",
                "Ticker": "T3",
                "Industry": "Tech",
                "Current Price": 10.0,
                "P/E": 12.0,
            }
        )

        rescored = scraper_json.rescore_historical_dataframe(
            pd.DataFrame(rows),
            target_industries={"FIA1S": "Industrial", "ALMA": "Consumer"},
        )
        self.assertNotIn("2026-08-29", set(rescored["Date"]))
        self.assertEqual(
            set(rescored.loc[rescored["Ticker"] == "FIA1S", "Industry"]),
            {"Industrial"},
        )
        self.assertEqual(
            set(rescored.loc[rescored["Ticker"] == "ALMA", "Industry"]),
            {"Consumer"},
        )

    def test_get_today_str_load_targets_errors_and_validate_zero_expected(self):
        today = scraper_json.get_today_str()
        self.assertRegex(today, r"^\d{4}-\d{2}-\d{2}$")

        with tempfile.TemporaryDirectory() as tmpdir:
            root = Path(tmpdir)
            self.assertEqual(scraper_json.load_targets(root), [])
            (root / "targets_tech.txt").write_text("BAD_LINE_NO_COMMA\n", encoding="utf-8")
            with self.assertRaises(ValueError):
                scraper_json.load_targets(root)

        with self.assertRaises(RuntimeError):
            scraper_json.validate_scrape_results([], expected_count=0)

    def test_scrape_resilience_preserves_richer_attempt_retries_zero_metrics_and_handles_http_errors(self):
        attempts = {"PRESERVE": 0, "ZERO_METRIC": 0, "NOT_FOUND": 0, "SERVER_ERR": 0}
        created_pages = []

        async def preserve_richer():
            attempts["PRESERVE"] += 1
            if attempts["PRESERVE"] == 1:
                # 1st attempt has price AND 0 metrics -> triggers retry, has score (1, 0)
                return {"price_texts": ["10,50"], "aria_labels": []}
            if attempts["PRESERVE"] == 2:
                # 2nd attempt fails price (score (0, 2) < (1, 0)) -> must NOT clobber 1st attempt unless even better
                return {"price_texts": [], "aria_labels": ["P/E: 12,0", "EPS: 1,0"]}
            # 3rd attempt has full data (score (1, 2))
            return {"price_texts": ["10,50"], "aria_labels": ["P/E: 12,0", "EPS: 1,0"]}

        async def zero_then_weaker():
            attempts["ZERO_METRIC"] += 1
            if attempts["ZERO_METRIC"] == 1:
                return {"price_texts": ["22,00"], "aria_labels": ["P/E: 15,0"]}
            return {"price_texts": [], "aria_labels": []}

        async def not_found():
            attempts["NOT_FOUND"] += 1
            return {"status": 404, "price_texts": [], "aria_labels": []}

        async def server_err():
            attempts["SERVER_ERR"] += 1
            if attempts["SERVER_ERR"] == 1:
                return {"status": 503, "price_texts": [], "aria_labels": []}
            return {"status": 200, "price_texts": ["9,90"], "aria_labels": ["P/E: 11,0"]}

        targets = [
            {"ticker": "PRESERVE", "url": "https://example.com/preserve", "industry": "Tech"},
            {"ticker": "NOT_FOUND", "url": "https://example.com/404", "industry": "Tech"},
            {"ticker": "SERVER_ERR", "url": "https://example.com/503", "industry": "Tech"},
        ]
        responses = {
            "https://example.com/preserve": preserve_richer,
            "https://example.com/404": not_found,
            "https://example.com/503": server_err,
        }

        class _TrackingContext(_FakeContext):
            async def new_page(self):
                page = await super().new_page()
                created_pages.append(page)
                return page

        fake_manager = _FakePlaywrightManager(responses)
        fake_manager.chromium.browser.context = _TrackingContext(responses)

        async def _no_sleep(_seconds):
            return None

        with patch.object(scraper_json, "async_playwright", return_value=fake_manager), patch.object(
            scraper_json.asyncio, "sleep", side_effect=_no_sleep
        ):
            results = asyncio.run(
                scraper_json.scrape_all_stocks(
                    targets, today_str="2026-12-25", concurrency=1, max_retries=2
                )
            )

        by_ticker = {r["Ticker"]: r for r in results}
        # 404 stopped on attempt 1 with no retries and omitted from results
        self.assertEqual(attempts["NOT_FOUND"], 1)
        self.assertNotIn("NOT_FOUND", by_ticker)
        # 0-metric initial attempt retried and recovered full data
        self.assertEqual(attempts["PRESERVE"], 3)
        self.assertEqual(by_ticker["PRESERVE"]["P/E"], 12.0)
        # 503 retried once and recovered
        self.assertEqual(attempts["SERVER_ERR"], 2)
        self.assertEqual(by_ticker["SERVER_ERR"]["Current Price"], 9.9)

        # Explicitly test score (1, 0) preserved over subsequent failed/null-price retry
        p_attempts = {"R": 0}

        async def price_first_then_null():
            p_attempts["R"] += 1
            if p_attempts["R"] == 1:
                return {"price_texts": ["15,00"], "aria_labels": []}
            return {"price_texts": [], "aria_labels": ["P/E: 10,0"]}

        mgr2 = _FakePlaywrightManager({"https://example.com/r": price_first_then_null})
        with patch.object(scraper_json, "async_playwright", return_value=mgr2), patch.object(
            scraper_json.asyncio, "sleep", side_effect=_no_sleep
        ):
            res2 = asyncio.run(
                scraper_json.scrape_all_stocks(
                    [{"ticker": "R", "url": "https://example.com/r", "industry": "Tech"}],
                    today_str="2026-12-25",
                    concurrency=1,
                    max_retries=1,
                )
            )
        self.assertEqual(res2[0]["Current Price"], 15.0)

    def test_load_master_history_legacy_and_missing_and_merge_missing_excel(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            tmp = Path(tmpdir)
            missing_master = tmp / "missing.jsonl"
            legacy_json = tmp / "legacy.json"
            self.assertIsNone(
                scraper_json.load_master_history(missing_master, tmp / "nope.json")
            )

            pd.DataFrame(
                [{"Date": "2026-12-24", "Ticker": "TOIVO", "Industry": "Real_estate"}]
            ).to_json(legacy_json, orient="records")
            loaded = scraper_json.load_master_history(missing_master, legacy_json)
            self.assertEqual(loaded["Industry"].iloc[0], "Real Estate")
            self.assertEqual(loaded["Date"].iloc[0], "2026-12-24")

            base = pd.DataFrame([{"Ticker": "NOKIA", "Current Price": 5.0}])
            merged = scraper_json.merge_manual_ratings(base, tmp / "no_ratings.xlsx")
            self.assertEqual(list(merged["Ticker"]), ["NOKIA"])

    def test_atomic_write_text_append_run_log_and_step_summary(self):
        import os

        with tempfile.TemporaryDirectory() as tmpdir:
            tmp = Path(tmpdir)
            target = tmp / "sub" / "data.json"
            scraper_json._atomic_write_text(target, '{"ok":1}')
            self.assertEqual(target.read_text(encoding="utf-8"), '{"ok":1}')
            self.assertEqual(list(target.parent.glob("*.tmp")), [])

            with patch.object(scraper_json.os, "replace", side_effect=OSError("disk full")):
                with self.assertRaises(OSError):
                    scraper_json._atomic_write_text(target, '{"bad":2}')
            # Original content preserved and temp file cleaned up
            self.assertEqual(target.read_text(encoding="utf-8"), '{"ok":1}')
            self.assertEqual(list(target.parent.glob("*.tmp")), [])

            log_path = tmp / "scraper_log.txt"
            scraper_json.append_run_log(118, 125.45, log_path=log_path)
            log_text = log_path.read_text(encoding="utf-8")
            self.assertIn("Scraped 118 stocks | Time: 2m 5.45s", log_text)

            outputs = {
                "snapshot_export": {
                    "date": "2026-12-25",
                    "ratings_updated": "2026-11-19",
                    "stocks": [],
                },
                "historical_export": {"dates": ["2026-12-22", "2026-12-23"], "tickers": {}},
                "today_df": pd.DataFrame(
                    [
                        {
                            "Current Rank": 1,
                            "Rank Change": "↑ 3",
                            "Rank Change Value": 3,
                            "Ticker": "RELAIS",
                            "Industry": "Consumer",
                            "Current Price": 10.05,
                            "⭐ Composite Score": 85.5,
                            "Total Value Score": 70.4,
                            "Expected Upside": 49.0,
                            "Reporting Currency": "EUR",
                        },
                        {
                            "Current Rank": 2,
                            "Rank Change": "↓ 1",
                            "Rank Change Value": -1,
                            "Ticker": "SSABBH",
                            "Industry": "Industrial",
                            "Current Price": 8.67,
                            "⭐ Composite Score": 59.2,
                            "Total Value Score": 58.8,
                            "Expected Upside": 21.9,
                            "Reporting Currency": "SEK",
                        },
                    ]
                ),
            }
            md = scraper_json.build_run_summary_markdown(
                outputs, elapsed_seconds=42.1, scraped_count=2, expected_count=2
            )
            self.assertIn("Nordnet Daily Quantitative Digest — 2026-12-25", md)
            self.assertIn("Stale (36d old)", md)
            self.assertIn("**RELAIS**", md)
            self.assertIn("SSABBH (SEK)", md)

            with patch.dict(os.environ, {}, clear=True):
                self.assertFalse(scraper_json.write_github_step_summary(md))

            summary_file = tmp / "step_summary.md"
            with patch.dict(os.environ, {"GITHUB_STEP_SUMMARY": str(summary_file)}):
                self.assertTrue(scraper_json.write_github_step_summary(md))
            self.assertIn("Top 5 Stocks", summary_file.read_text(encoding="utf-8"))

    def test_run_pipeline_modes_parse_args_and_main(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            tmp = Path(tmpdir)
            (tmp / "targets_tech.txt").write_text(
                "ALPHA,https://www.nordnet.fi/osakkeet/kurssit/alpha-xhel\n",
                encoding="utf-8",
            )
            data_dir = tmp / "data"
            web_dir = tmp / "web_dashboard" / "data"
            master_path = data_dir / "Stock_Analysis_Master.jsonl"
            missing_legacy = web_dir / "Stock_Analysis_Master.json"
            excel_path = tmp / "Manual_Analyst_Ratings.xlsx"
            log_path = tmp / "scraper_log.txt"

            wb = openpyxl.Workbook()
            ws = wb.active
            ws.append(["Ticker", "Buy", "Hold", "Sell", "Worst Case", "Probable Case", "Best Case"])
            ws.append(["ALPHA", 3, 1, 0, -5.0, 20.0, 40.0])
            wb.save(excel_path)

            args = scraper_json.parse_args(
                ["--recompute-only", "--concurrency", "4", "--date", "2026-12-25"]
            )
            self.assertTrue(args.recompute_only)
            self.assertFalse(args.rescore_history)
            self.assertEqual(args.concurrency, 4)
            self.assertEqual(args.target_date, "2026-12-25")

            with patch.object(scraper_json, "PROJECT_ROOT", tmp), patch.object(
                scraper_json, "DATA_DIR", data_dir
            ), patch.object(scraper_json, "WEB_DATA_DIR", web_dir), patch.object(
                scraper_json, "MASTER_JSONL_PATH", master_path
            ), patch.object(
                scraper_json, "LEGACY_MASTER_JSON_PATH", missing_legacy
            ), patch.object(
                scraper_json, "MANUAL_RATINGS_PATH", excel_path
            ), patch.object(
                scraper_json, "LOG_PATH", log_path
            ):
                # Missing master raises FileNotFoundError
                with self.assertRaises(FileNotFoundError):
                    scraper_json.run_pipeline(recompute_only=True)
                with self.assertRaises(FileNotFoundError):
                    scraper_json.run_pipeline(rescore_history=True)

                # Mode 1: Live scrape (mocked async scrape)
                fake_records = [
                    {
                        "Ticker": "ALPHA",
                        "Date": "2026-12-24",
                        "Industry": "Tech",
                        "Reporting Currency": "EUR",
                        "Current Price": 12.0,
                        "P/E": 15.0,
                        "P/S": 2.0,
                        "P/B": 1.5,
                        "Liikevaihto": 100.0,
                        "EBIT": 15.0,
                        "Osinkotuotto": 4.0,
                    }
                ]
                with patch.object(
                    scraper_json, "scrape_all_stocks", return_value=fake_records
                ):
                    live_out = scraper_json.run_pipeline(target_date="2026-12-24")
                self.assertEqual(len(live_out["today_df"]), 1)
                self.assertTrue(master_path.exists())
                self.assertTrue(log_path.exists())
                self.assertTrue((web_dir / "web_today_snapshot.json").exists())

                # Mode 2: Recompute-only
                recomp_out = scraper_json.run_pipeline(recompute_only=True)
                self.assertEqual(recomp_out["snapshot_export"]["date"], "2026-12-24")

                # Mode 3: Rescore-history & CLI main dispatch
                with patch("sys.argv", ["scraper_json.py", "--rescore-history"]):
                    scraper_json.main()
                snap = json.loads(
                    (web_dir / "web_today_snapshot.json").read_text(encoding="utf-8")
                )
                self.assertEqual(snap["stocks"][0]["Ticker"], "ALPHA")

    def test_get_today_str_pre_open_rollover(self):
        from zoneinfo import ZoneInfo

        hel = ZoneInfo("Europe/Helsinki")
        self.assertEqual(
            scraper_json.get_today_str(datetime(2026, 12, 30, 19, 0, tzinfo=hel)),
            "2026-12-30",
        )
        self.assertEqual(
            scraper_json.get_today_str(datetime(2026, 12, 30, 10, 0, tzinfo=hel)),
            "2026-12-30",
        )
        self.assertEqual(
            scraper_json.get_today_str(datetime(2026, 12, 30, 0, 35, tzinfo=hel)),
            "2026-12-29",
        )
        self.assertEqual(
            scraper_json.get_today_str(datetime(2027, 1, 2, 0, 36, tzinfo=hel)),
            "2027-01-01",
        )
        self.assertEqual(
            scraper_json.get_today_str(datetime(2027, 1, 4, 0, 30, tzinfo=hel)),
            "2027-01-01",
        )

    def test_is_holiday_duplicate_scrape_and_pipeline_skip_or_force(self):
        tickers = [f"T{i:02d}" for i in range(12)]
        hist_rows = [
            {
                "Date": "2026-12-30",
                "Ticker": t,
                "Industry": "Tech",
                "Current Price": 10.0 + i,
            }
            for i, t in enumerate(tickers)
        ]
        hist_df = pd.DataFrame(hist_rows)

        same_new_df = pd.DataFrame(
            [
                {
                    "Date": "2026-12-31",
                    "Ticker": t,
                    "Industry": "Tech",
                    "Current Price": 10.0 + i,
                }
                for i, t in enumerate(tickers)
            ]
        )
        self.assertTrue(
            scraper_json.is_holiday_duplicate_scrape(same_new_df, hist_df, "2026-12-31")
        )
        self.assertFalse(
            scraper_json.is_holiday_duplicate_scrape(same_new_df, hist_df, "2026-12-30")
        )
        self.assertFalse(
            scraper_json.is_holiday_duplicate_scrape(same_new_df, hist_df, "2026-12-29")
        )
        moved_df = same_new_df.copy()
        moved_df.loc[0, "Current Price"] = 99.0
        self.assertFalse(
            scraper_json.is_holiday_duplicate_scrape(moved_df, hist_df, "2026-12-31")
        )
        added_df = pd.concat(
            [
                same_new_df,
                pd.DataFrame(
                    [
                        {
                            "Date": "2026-12-31",
                            "Ticker": "NEW1",
                            "Industry": "Tech",
                            "Current Price": 5.0,
                        }
                    ]
                ),
            ],
            ignore_index=True,
        )
        self.assertFalse(
            scraper_json.is_holiday_duplicate_scrape(added_df, hist_df, "2026-12-31")
        )

        with tempfile.TemporaryDirectory() as tmpdir:
            tmp = Path(tmpdir)
            data_dir = tmp / "data"
            web_dir = tmp / "web_dashboard" / "data"
            data_dir.mkdir(parents=True)
            web_dir.mkdir(parents=True)
            master_path = data_dir / "Stock_Analysis_Master.jsonl"
            log_path = tmp / "scraper_log.txt"
            excel_path = tmp / "Manual_Analyst_Ratings.xlsx"

            (tmp / "targets_tech.txt").write_text(
                "\n".join(
                    f"{t},https://www.nordnet.fi/osakkeet/kurssit/{t.lower()}-xhel"
                    for t in tickers
                )
                + "\n",
                encoding="utf-8",
            )
            wb = openpyxl.Workbook()
            ws = wb.active
            ws.append(["Ticker", "Buy", "Hold", "Sell", "Worst Case", "Probable Case", "Best Case"])
            for t in tickers:
                ws.append([t, 1, 0, 0, None, 10.0, None])
            wb.save(excel_path)
            ratings_date = scraper_json.get_ratings_updated_date(excel_path)

            hist_df.assign(
                **{
                    "Liikevaihto": 100.0,
                    "EBIT": 10.0,
                    "EPS": 1.0,
                    "Osinko/osake": 0.2,
                    "Osinkotuotto": 2.0,
                    "P/E": 10.0,
                    "P/B": 1.5,
                    "PEG": 1.0,
                    "P/S": 1.2,
                    "Omistajia Nordnetissä*": 1000.0,
                }
            ).to_json(master_path, orient="records", lines=True)
            (web_dir / "web_today_snapshot.json").write_text(
                json.dumps({"date": "2026-12-30", "ratings_updated": ratings_date, "stocks": []}),
                encoding="utf-8",
            )

            fake_records = [
                {
                    "Ticker": t,
                    "Date": "2026-12-31",
                    "Industry": "Tech",
                    "Current Price": 10.0 + i,
                    "P/E": 10.0,
                    "EPS": 1.0,
                    "Osinko/osake": 0.2,
                    "Osinkotuotto": 2.0,
                    "P/B": 1.5,
                    "PEG": 1.0,
                    "P/S": 1.2,
                    "Liikevaihto": 100.0,
                    "EBIT": 10.0,
                    "Omistajia Nordnetissä*": 1000.0,
                    "Reporting Currency": "EUR",
                }
                for i, t in enumerate(tickers)
            ]

            with patch.object(scraper_json, "PROJECT_ROOT", tmp), patch.object(
                scraper_json, "MASTER_JSONL_PATH", master_path
            ), patch.object(
                scraper_json, "LEGACY_MASTER_JSON_PATH", tmp / "missing.json"
            ), patch.object(
                scraper_json, "MANUAL_RATINGS_PATH", excel_path
            ), patch.object(
                scraper_json, "WEB_DATA_DIR", web_dir
            ), patch.object(
                scraper_json, "LOG_PATH", log_path
            ), patch.object(
                scraper_json, "get_today_str", return_value="2026-12-31"
            ), patch.object(
                scraper_json, "scrape_all_stocks", return_value=fake_records
            ):
                skip_res = scraper_json.run_pipeline()
                self.assertEqual(
                    skip_res,
                    {"skipped_holiday": True, "latest_stored_date": "2026-12-30"},
                )
                self.assertFalse(log_path.exists())

                (web_dir / "web_today_snapshot.json").write_text(
                    json.dumps({"date": "2026-12-30", "ratings_updated": "2020-01-01", "stocks": []}),
                    encoding="utf-8",
                )
                ratings_res = scraper_json.run_pipeline()
                self.assertNotIn("skipped_holiday", ratings_res)
                self.assertEqual(ratings_res["snapshot_export"]["date"], "2026-12-31")

                hist_df.assign(
                    **{
                        "Liikevaihto": 100.0,
                        "EBIT": 10.0,
                        "EPS": 1.0,
                        "Osinko/osake": 0.2,
                        "Osinkotuotto": 2.0,
                        "P/E": 10.0,
                        "P/B": 1.5,
                        "PEG": 1.0,
                        "P/S": 1.2,
                        "Omistajia Nordnetissä*": 1000.0,
                    }
                ).to_json(master_path, orient="records", lines=True)
                (web_dir / "web_today_snapshot.json").write_text(
                    json.dumps({"date": "2026-12-30", "ratings_updated": ratings_date, "stocks": []}),
                    encoding="utf-8",
                )
                force_res = scraper_json.run_pipeline(force=True)
                self.assertNotIn("skipped_holiday", force_res)
                self.assertEqual(force_res["snapshot_export"]["date"], "2026-12-31")

            self.assertTrue(scraper_json.parse_args(["--force"]).force)


if __name__ == "__main__":
    unittest.main()
