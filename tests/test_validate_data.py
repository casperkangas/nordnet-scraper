import tempfile
import unittest
from pathlib import Path

import pandas as pd

from validate_data import validate_all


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


if __name__ == "__main__":
    unittest.main()
