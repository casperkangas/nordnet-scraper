from datetime import date, datetime
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import pandas as pd

import validate_data
from validate_data import validate_all, validate_history


class TestValidateData(unittest.TestCase):
    def _create_fixture(
        self,
        root: Path,
        targets_content: str,
        excel_rows: list[dict],
        filename: str = "targets_tech.txt",
    ) -> None:
        (root / filename).write_text(targets_content, encoding="utf-8")
        pd.DataFrame(excel_rows).to_excel(
            root / "Manual_Analyst_Ratings.xlsx",
            index=False,
        )

    def test_clean_fixture_with_expected_warnings(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            root = Path(tmpdir)
            targets = (
                "NOKIA,https://www.nordnet.fi/osakkeet/kurssit/nokia-xhel?details\n"
                "CTY1S,https://www.nordnet.fi/osakkeet/kurssit/citycon-cty1s-xhel?details\n"
                "BOREO,https://www.nordnet.fi/osakkeet/kurssit/boreo-xhel?details\n"
            )
            rows = [
                {
                    "Ticker": "NOKIA",
                    "Buy": 10,
                    "Hold": 2,
                    "Sell": 1,
                    "Worst Case": -5.0,
                    "Probable Case": 20.0,
                    "Best Case": 50.0,
                },
                {
                    "Ticker": "CTY1S",
                    "Buy": 0,
                    "Hold": 0,
                    "Sell": 1,
                    "Worst Case": None,
                    "Probable Case": None,
                    "Best Case": None,
                },
                {
                    "Ticker": "BOREO",
                    "Buy": 1,
                    "Hold": 0,
                    "Sell": 0,
                    "Worst Case": 10.0,
                    "Probable Case": 20.0,
                    "Best Case": 30.0,
                },
            ]
            self._create_fixture(root, targets, rows)

            errors, warnings = validate_all(root)
            self.assertEqual(errors, [])
            self.assertEqual(len(warnings), 2)
            self.assertTrue(any("CTY1S" in w for w in warnings))
            self.assertTrue(any("BOREO" in w for w in warnings))

    def test_detects_missing_extra_duplicate_url_and_bounds_errors(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            root = Path(tmpdir)
            targets = (
                "ALPHA,https://www.nordnet.fi/osakkeet/kurssit/alpha-xhel\n"
                "ALPHA,https://wrong-domain.example.com/alpha\n"
                "ONLY_TARGET,https://www.nordnet.fi/osakkeet/kurssit/only-target\n"
                "MALFORMED_LINE_NO_COMMA\n"
            )
            rows = [
                {
                    "Ticker": "ALPHA",
                    "Buy": -1,
                    "Hold": 0,
                    "Sell": 0,
                    "Worst Case": 40.0,
                    "Probable Case": 20.0,
                    "Best Case": 10.0,
                },
                {
                    "Ticker": "ONLY_EXCEL",
                    "Buy": 0,
                    "Hold": 0,
                    "Sell": 0,
                    "Worst Case": None,
                    "Probable Case": 15.0,
                    "Best Case": None,
                },
                {
                    "Ticker": "ONLY_EXCEL",
                    "Buy": 1,
                    "Hold": 0,
                    "Sell": 0,
                    "Worst Case": None,
                    "Probable Case": 10.0,
                    "Best Case": None,
                },
            ]
            self._create_fixture(root, targets, rows)

            errors, warnings = validate_all(root)
            joined = "\n".join(errors)
            self.assertIn("malformed target line", joined)
            self.assertIn("unexpected URL", joined)
            self.assertIn("Duplicate ticker 'ALPHA'", joined)
            self.assertIn("Duplicate tickers in Manual_Analyst_Ratings.xlsx: ONLY_EXCEL", joined)
            self.assertIn("missing from Manual_Analyst_Ratings.xlsx: ONLY_TARGET", joined)
            self.assertIn("missing from targets_*.txt: ONLY_EXCEL", joined)
            self.assertIn("negative", joined)
            self.assertIn("Worst Case (40.0) > Probable Case (20.0)", joined)
            self.assertIn("Probable Case (20.0) > Best Case (10.0)", joined)
            self.assertTrue(any("ONLY_EXCEL: 0 analysts" in w for w in warnings))

    def test_multi_analyst_missing_bounds_and_stale_ratings_warnings(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            root = Path(tmpdir)
            targets = "REMEDY,https://www.nordnet.fi/osakkeet/kurssit/remedy-xhel?details\n"
            rows = [
                {
                    "Ticker": "REMEDY",
                    "Buy": 3,
                    "Hold": 0,
                    "Sell": 0,
                    "Worst Case": None,
                    "Probable Case": 34.1,
                    "Best Case": None,
                }
            ]
            self._create_fixture(root, targets, rows)

            # Force reference_date > 30 days ahead of today's newly saved workbook
            errors, warnings = validate_all(
                root,
                reference_date=date(2030, 1, 1),
                max_ratings_age_days=30,
            )
            self.assertEqual(errors, [])
            joined_warn = "\n".join(warnings)
            self.assertIn("REMEDY: 3 analyst(s) but Worst Case or Best Case is blank.", joined_warn)
            self.assertIn("consider refreshing analyst ratings", joined_warn)

    def test_validate_history_clean_and_corruption_detection(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            root = Path(tmpdir)
            data_dir = root / "data"
            web_dir = root / "web_dashboard" / "data"
            data_dir.mkdir(parents=True)
            web_dir.mkdir(parents=True)

            (root / "targets_tech.txt").write_text(
                "ALPHA,https://www.nordnet.fi/osakkeet/kurssit/alpha-xhel\n"
                "BETA,https://www.nordnet.fi/osakkeet/kurssit/beta-xhel\n",
                encoding="utf-8",
            )
            pd.DataFrame(
                [
                    {
                        "Ticker": "ALPHA",
                        "Buy": 2,
                        "Hold": 1,
                        "Sell": 0,
                        "Worst Case": 5.0,
                        "Probable Case": 20.0,
                        "Best Case": 40.0,
                    },
                    {
                        "Ticker": "BETA",
                        "Buy": 1,
                        "Hold": 1,
                        "Sell": 1,
                        "Worst Case": -10.0,
                        "Probable Case": 10.0,
                        "Best Case": 25.0,
                    },
                ]
            ).to_excel(root / "Manual_Analyst_Ratings.xlsx", index=False)

            master_path = data_dir / "Stock_Analysis_Master.jsonl"
            master_df = pd.DataFrame(
                [
                    {
                        "Date": "2026-12-22",
                        "Ticker": "ALPHA",
                        "Industry": "Tech",
                        "Current Price": 10.0,
                        "⭐ Composite Score": 80.0,
                    },
                    {
                        "Date": "2026-12-22",
                        "Ticker": "BETA",
                        "Industry": "Tech",
                        "Current Price": 20.0,
                        "⭐ Composite Score": 60.0,
                    },
                    {
                        "Date": "2026-12-23",
                        "Ticker": "ALPHA",
                        "Industry": "Tech",
                        "Current Price": 10.5,
                        "⭐ Composite Score": 81.0,
                    },
                    {
                        "Date": "2026-12-23",
                        "Ticker": "BETA",
                        "Industry": "Tech",
                        "Current Price": 19.5,
                        "⭐ Composite Score": 59.0,
                    },
                ]
            )
            master_df.to_json(master_path, orient="records", lines=True)

            snapshot_path = web_dir / "web_today_snapshot.json"
            snapshot_path.write_text(
                json.dumps(
                    {
                        "date": "2026-12-23",
                        "ratings_updated": "2026-12-20",
                        "stocks": [
                            {"Ticker": "ALPHA", "Current Price": 10.5},
                            {"Ticker": "BETA", "Current Price": 19.5},
                        ],
                    }
                ),
                encoding="utf-8",
            )

            ts_path = web_dir / "web_historical_timeseries.json"
            ts_path.write_text(
                json.dumps(
                    {
                        "dates": ["2026-12-22", "2026-12-23"],
                        "tickers": {
                            "ALPHA": {
                                "idx": [0, 1],
                                "price": [10.0, 10.5],
                                "composite": [80.0, 81.0],
                                "value": [70.0, 71.0],
                                "rank": [1, 1],
                            },
                            "BETA": {
                                "idx": [0, 1],
                                "price": [20.0, 19.5],
                                "composite": [60.0, 59.0],
                                "value": [50.0, 49.0],
                                "rank": [2, 2],
                            },
                        },
                    }
                ),
                encoding="utf-8",
            )

            h_errs, _ = validate_history(root)
            self.assertEqual(h_errs, [])

            with patch.object(validate_data, "PROJECT_ROOT", root):
                self.assertEqual(validate_data.main(["--check-history"]), 0)

            # Corrupt history: duplicate + Real_estate + partial date + NaN JSON + mismatched timeseries length
            bad_master = pd.concat(
                [
                    master_df,
                    pd.DataFrame(
                        [
                            {
                                "Date": "2026-12-23",
                                "Ticker": "BETA",
                                "Industry": "Real_estate",
                                "Current Price": 19.5,
                                "⭐ Composite Score": 59.0,
                            },
                            {
                                "Date": "2026-12-23",
                                "Ticker": "GAMMA",
                                "Industry": "Tech",
                                "Current Price": 15.0,
                                "⭐ Composite Score": 50.0,
                            },
                            {
                                "Date": "2026-12-24",
                                "Ticker": "ALPHA",
                                "Industry": "Tech",
                                "Current Price": 10.6,
                                "⭐ Composite Score": 82.0,
                            },
                            {
                                "Date": "2026-12-25",
                                "Ticker": "ALPHA",
                                "Industry": "Tech",
                                "Current Price": 10.7,
                                "⭐ Composite Score": 83.0,
                            },
                            {
                                "Date": "2026-12-25",
                                "Ticker": "BETA",
                                "Industry": "Tech",
                                "Current Price": 19.0,
                                "⭐ Composite Score": 58.0,
                            },
                            {
                                "Date": "2026-12-25",
                                "Ticker": "GAMMA",
                                "Industry": "Tech",
                                "Current Price": 15.5,
                                "⭐ Composite Score": 51.0,
                            },
                        ]
                    ),
                ],
                ignore_index=True,
            )
            bad_master.to_json(master_path, orient="records", lines=True)
            snapshot_path.write_text('{"date":"2026-12-23","ratings_updated":null,"stocks":[{"Ticker":"ALPHA","x":NaN}]}', encoding="utf-8")
            ts_path.write_text(
                json.dumps(
                    {
                        "dates": ["2026-12-22", "2026-12-23"],
                        "tickers": {
                            "ALPHA": {
                                "idx": [0, 5],
                                "price": [10.0],
                                "composite": [80.0, 81.0],
                                "value": [70.0, 71.0],
                                "rank": [1, 1],
                            }
                        },
                    }
                ),
                encoding="utf-8",
            )

            bad_errs, _ = validate_history(root)
            joined_bad = "\n".join(bad_errs)
            self.assertIn("duplicate (Date, Ticker)", joined_bad)
            self.assertIn("Real_estate", joined_bad)
            self.assertIn("partial-scrape date(s): 2026-12-24", joined_bad)
            self.assertIn("Non-standard JSON numeric token rejected", joined_bad)
            self.assertIn("mismatched array lengths", joined_bad)
            self.assertIn("out-of-range date index", joined_bad)

            with patch.object(validate_data, "PROJECT_ROOT", root):
                self.assertEqual(validate_data.main(["--check-history"]), 1)

    def test_validate_weekly_reports_valid_and_invalid(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            root = Path(tmpdir)
            data_dir = root / "data"
            web_dir = root / "web_dashboard" / "data"
            data_dir.mkdir(parents=True)
            web_dir.mkdir(parents=True)

            (root / "targets_tech.txt").write_text(
                "ALPHA,https://www.nordnet.fi/osakkeet/kurssit/alpha-xhel\n",
                encoding="utf-8",
            )
            pd.DataFrame(
                [
                    {
                        "Ticker": "ALPHA",
                        "Buy": 1,
                        "Hold": 0,
                        "Sell": 0,
                        "Worst Case": None,
                        "Probable Case": 10.0,
                        "Best Case": None,
                    }
                ]
            ).to_excel(root / "Manual_Analyst_Ratings.xlsx", index=False)

            pd.DataFrame(
                [
                    {
                        "Date": "2026-12-29",
                        "Ticker": "ALPHA",
                        "Industry": "Tech",
                        "Current Price": 10.0,
                        "⭐ Composite Score": 75.0,
                    }
                ]
            ).to_json(data_dir / "Stock_Analysis_Master.jsonl", orient="records", lines=True)
            (web_dir / "web_today_snapshot.json").write_text(
                json.dumps(
                    {
                        "date": "2026-12-29",
                        "ratings_updated": "2026-12-26",
                        "stocks": [{"Ticker": "ALPHA"}],
                    }
                ),
                encoding="utf-8",
            )
            (web_dir / "web_historical_timeseries.json").write_text(
                json.dumps(
                    {
                        "dates": ["2026-12-29"],
                        "tickers": {
                            "ALPHA": {
                                "idx": [0],
                                "price": [10.0],
                                "composite": [75.0],
                                "value": [70.0],
                                "rank": [1],
                            }
                        },
                    }
                ),
                encoding="utf-8",
            )

            weekly_path = web_dir / "web_weekly_reports.json"
            valid_payload = {
                "version": 1,
                "updated_at": "2026-12-29T23:55:00+02:00",
                "reports": [
                    {
                        "id": "2026-W53",
                        "title": "Test Brief",
                        "published_at": "2026-12-29",
                        "period_start": "2026-12-21",
                        "period_end": "2026-12-29",
                        "executive_summary": "Summary text.",
                        "market_pulse": {"mean_return_pct": 1.0},
                        "price_gainers": [],
                        "price_decliners": [],
                        "score_risers": [],
                        "score_fallers": [],
                        "sectors": [],
                        "highlights": [],
                        "market_watch": [],
                    }
                ],
            }
            weekly_path.write_text(json.dumps(valid_payload), encoding="utf-8")
            errs, _ = validate_history(root)
            self.assertEqual(errs, [])

            invalid_payload = {
                "version": 1,
                "reports": [
                    {
                        "id": "2026-W53",
                        "title": "First",
                        "published_at": "2026-12-29",
                        "period_start": "2026-12-21",
                        "period_end": "2026-12-29",
                        "executive_summary": "Ok",
                        "market_pulse": {},
                        "price_gainers": "not-a-list",
                        "price_decliners": [],
                        "score_risers": [],
                        "score_fallers": [],
                        "sectors": [],
                    },
                    {
                        "id": "2026-W53",
                        "title": "Duplicate",
                    },
                ],
            }
            weekly_path.write_text(json.dumps(invalid_payload), encoding="utf-8")
            bad_errs, _ = validate_history(root)
            joined = "\n".join(bad_errs)
            self.assertIn("must be a list", joined)
            self.assertIn("duplicate report id '2026-W53'", joined)
            self.assertIn("missing required keys", joined)

    def test_allow_snapshot_target_drift(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            root = Path(tmpdir)
            data_dir = root / "data"
            web_dir = root / "web_dashboard" / "data"
            data_dir.mkdir(parents=True)
            web_dir.mkdir(parents=True)

            (root / "targets_tech.txt").write_text(
                "ALPHA,https://www.nordnet.fi/osakkeet/kurssit/alpha-xhel\n"
                "BETA,https://www.nordnet.fi/osakkeet/kurssit/beta-xhel\n",
                encoding="utf-8",
            )
            pd.DataFrame(
                [
                    {
                        "Ticker": "ALPHA",
                        "Buy": 1,
                        "Hold": 0,
                        "Sell": 0,
                        "Worst Case": None,
                        "Probable Case": 10.0,
                        "Best Case": None,
                    },
                    {
                        "Ticker": "BETA",
                        "Buy": 0,
                        "Hold": 0,
                        "Sell": 0,
                        "Worst Case": None,
                        "Probable Case": None,
                        "Best Case": None,
                    },
                ]
            ).to_excel(root / "Manual_Analyst_Ratings.xlsx", index=False)

            pd.DataFrame(
                [
                    {
                        "Date": "2026-12-30",
                        "Ticker": "ALPHA",
                        "Industry": "Tech",
                        "Current Price": 10.0,
                        "⭐ Composite Score": 75.0,
                    }
                ]
            ).to_json(data_dir / "Stock_Analysis_Master.jsonl", orient="records", lines=True)
            (web_dir / "web_today_snapshot.json").write_text(
                json.dumps(
                    {
                        "date": "2026-12-30",
                        "ratings_updated": "2026-12-26",
                        "stocks": [{"Ticker": "ALPHA"}],
                    }
                ),
                encoding="utf-8",
            )
            (web_dir / "web_historical_timeseries.json").write_text(
                json.dumps(
                    {
                        "dates": ["2026-12-30"],
                        "tickers": {
                            "ALPHA": {
                                "idx": [0],
                                "price": [10.0],
                                "composite": [75.0],
                                "value": [70.0],
                                "rank": [1],
                            }
                        },
                    }
                ),
                encoding="utf-8",
            )

            strict_errs, _ = validate_history(root, allow_snapshot_target_drift=False)
            self.assertTrue(any("tickers differ from targets_*.txt" in e for e in strict_errs))

            drift_errs, drift_warns = validate_history(root, allow_snapshot_target_drift=True)
            self.assertEqual(drift_errs, [])
            self.assertTrue(
                any("expected until the next scrape runs" in w for w in drift_warns)
            )

            with patch.object(validate_data, "PROJECT_ROOT", root):
                self.assertEqual(
                    validate_data.main(["--check-history", "--allow-target-drift"]),
                    0,
                )


if __name__ == "__main__":
    unittest.main()
