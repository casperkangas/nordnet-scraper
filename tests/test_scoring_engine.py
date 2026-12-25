import unittest
import numpy as np
import pandas as pd

from scoring_engine import apply_weighted_scoring


class TestScoringEngine(unittest.TestCase):
    def test_bayesian_analyst_adjustment(self):
        data = {
            "Ticker": ["STOCK_A", "STOCK_B", "STOCK_C"],
            "Industry": ["Tech", "Tech", "Tech"],
            "Analyst Rating": [5.0, 4.5, 3.0],
            "Total Analysts": [1.0, 20.0, 5.0],
        }
        df = pd.DataFrame(data)
        result_df = apply_weighted_scoring(df)

        score_a = result_df.loc[result_df["Ticker"] == "STOCK_A", "Adjusted Analyst Rating"].iloc[0]
        score_b = result_df.loc[result_df["Ticker"] == "STOCK_B", "Adjusted Analyst Rating"].iloc[0]

        self.assertGreater(
            score_b,
            score_a,
            f"Expected Stock B ({score_b:.2f}) to have a better adjusted rating than Stock A ({score_a:.2f})",
        )

        total_a = result_df.loc[result_df["Ticker"] == "STOCK_A", "Total Value Score"].iloc[0]
        total_b = result_df.loc[result_df["Ticker"] == "STOCK_B", "Total Value Score"].iloc[0]
        self.assertGreater(
            total_b,
            total_a,
            "Expected Stock B to have a better Total Value Score than Stock A",
        )

    def test_pert_expected_upside_and_risk_spread(self):
        data = {
            "Ticker": ["STOCK_1", "STOCK_2", "STOCK_3"],
            "Industry": ["Tech", "Tech", "Tech"],
            "Worst Case": [10.0, np.nan, 5.0],
            "Probable Case": [20.0, 30.0, 10.0],
            "Best Case": [40.0, np.nan, 20.0],
        }
        df = pd.DataFrame(data)
        result_df = apply_weighted_scoring(df)

        upside_1 = result_df.loc[result_df["Ticker"] == "STOCK_1", "Expected Upside"].iloc[0]
        self.assertAlmostEqual(upside_1, (10 + 4 * 20 + 40) / 6)

        risk_1 = result_df.loc[result_df["Ticker"] == "STOCK_1", "Risk Spread"].iloc[0]
        self.assertEqual(risk_1, 30.0)

        upside_2 = result_df.loc[result_df["Ticker"] == "STOCK_2", "Expected Upside"].iloc[0]
        self.assertEqual(upside_2, 30.0)

        risk_2 = result_df.loc[result_df["Ticker"] == "STOCK_2", "Risk Spread"].iloc[0]
        self.assertTrue(np.isnan(risk_2))

    def test_pe_valuation_floor_ranking(self):
        data = {
            "Ticker": ["PE_4", "PE_8", "PE_10", "PE_15", "PE_30", "PE_NEG"],
            "Industry": ["Tech"] * 6,
            "P/E": [4.0, 8.0, 10.0, 15.0, 30.0, -5.0],
        }
        df = pd.DataFrame(data)
        result_df = apply_weighted_scoring(df).set_index("Ticker")

        self.assertEqual(result_df.loc["PE_4", "Total Value Score"], result_df.loc["PE_8", "Total Value Score"])
        self.assertGreater(result_df.loc["PE_10", "Total Value Score"], result_df.loc["PE_15", "Total Value Score"])
        self.assertGreater(result_df.loc["PE_15", "Total Value Score"], result_df.loc["PE_30", "Total Value Score"])
        self.assertTrue(np.isnan(result_df.loc["PE_NEG", "Total Value Score"]))

    def test_data_completeness_penalty(self):
        data = {
            "Ticker": ["FULL", "MISSING"],
            "Industry": ["Tech", "Tech"],
            "Current Price": [10.0, 10.0],
            "P/E": [15.0, 15.0],
            "P/S": [2.0, 2.0],
            "P/B": [1.5, np.nan],
            "Liikevaihto": [100.0, np.nan],
            "EBIT": [20.0, np.nan],
            "Osinkotuotto": [4.0, 4.0],
            "Analyst Rating": [4.0, 4.0],
            "Total Analysts": [5.0, 5.0],
        }
        df = pd.DataFrame(data)
        result_df = apply_weighted_scoring(df)

        comp_full = result_df.loc[result_df["Ticker"] == "FULL", "Data Completeness %"].iloc[0]
        comp_miss = result_df.loc[result_df["Ticker"] == "MISSING", "Data Completeness %"].iloc[0]
        self.assertEqual(comp_full, 100.0)
        self.assertLess(comp_miss, 100.0)

        score_full = result_df.loc[result_df["Ticker"] == "FULL", "Total Value Score"].iloc[0]
        score_miss = result_df.loc[result_df["Ticker"] == "MISSING", "Total Value Score"].iloc[0]
        self.assertGreater(score_full, score_miss)
        # Gentle completeness factor preserves >= 80% of raw rank even with sparse metrics
        self.assertGreater(score_miss, 60.0)

    def test_ebit_margin_and_earnings_yield_remove_size_and_price_bias(self):
        df = pd.DataFrame(
            {
                "Ticker": ["SMALL_QUALITY", "MEGA_LOW_MARGIN"],
                "Industry": ["Industrial", "Industrial"],
                "Current Price": [5.0, 100.0],
                "EPS": [0.50, 2.00],  # Earnings Yield: 10% vs 2%
                "Liikevaihto": [20_000_000.0, 10_000_000_000.0],
                "EBIT": [5_000_000.0, 400_000_000.0],  # EBIT Margin: 25% vs 4%
            }
        )
        res = apply_weighted_scoring(df).set_index("Ticker")

        self.assertAlmostEqual(res.loc["SMALL_QUALITY", "EBIT Margin %"], 25.0)
        self.assertAlmostEqual(res.loc["MEGA_LOW_MARGIN", "EBIT Margin %"], 4.0)
        self.assertAlmostEqual(res.loc["SMALL_QUALITY", "Earnings Yield %"], 10.0)
        self.assertAlmostEqual(res.loc["MEGA_LOW_MARGIN", "Earnings Yield %"], 2.0)
        self.assertGreater(
            res.loc["SMALL_QUALITY", "Total Value Score"],
            res.loc["MEGA_LOW_MARGIN", "Total Value Score"],
        )

    def test_industry_ranking_requires_at_least_four_peers(self):
        df = pd.DataFrame(
            {
                "Ticker": [
                    "PH_1",
                    "PH_2",
                    "PH_3",
                    "PH_4",
                    "TECH_1",
                    "TECH_2",
                    "TECH_3",
                    "TECH_4",
                ],
                "Industry": ["Pharma"] * 4 + ["Tech"] * 4,
                "P/E": [15.0] * 8,
                "P/S": [1.0, 2.0, 3.0, np.nan, 1.0, 2.0, 3.0, 4.0],
            }
        )
        res = apply_weighted_scoring(df).set_index("Ticker")

        # In Pharma, only 3 peers have P/S (< 4 required) -> P/S excluded from Pharma industry ranking
        self.assertAlmostEqual(
            res.loc["PH_1", "Industry Value Score"],
            res.loc["PH_3", "Industry Value Score"],
        )
        # In Tech, 4 peers have P/S -> TECH_1 (lowest P/S) beats TECH_4
        self.assertGreater(
            res.loc["TECH_1", "Industry Value Score"],
            res.loc["TECH_4", "Industry Value Score"],
        )

    def test_unified_ttm_earnings_yield_precedence_cap_and_currency_guard(self):
        df = pd.DataFrame(
            {
                "Ticker": [
                    "TTM_PREF",
                    "CAP_PE_4",
                    "CAP_PE_8",
                    "SEK_TTM",
                    "SEK_NO_PE",
                    "EUR_NEG_EPS",
                ],
                "Industry": ["Industrial"] * 6,
                "Reporting Currency": ["EUR", "EUR", "EUR", "SEK", "SEK", "EUR"],
                "Current Price": [6.8, 10.0, 10.0, 4.0, 4.0, 10.0],
                "P/E": [13.0, 4.0, 8.0, 10.0, np.nan, np.nan],
                "EPS": [1.48, 2.50, 1.25, 1.00, 1.00, -0.50],
            }
        )
        res = apply_weighted_scoring(df).set_index("Ticker")

        # P/E > 0 uses live TTM 100 / P/E instead of stale FY EPS / Price
        self.assertAlmostEqual(res.loc["TTM_PREF", "Earnings Yield %"], round(100.0 / 13.0, 2))
        self.assertAlmostEqual(res.loc["SEK_TTM", "Earnings Yield %"], 10.0)
        # Non-EUR stock without P/E must NOT divide SEK EPS by EUR Current Price
        self.assertTrue(np.isnan(res.loc["SEK_NO_PE", "Earnings Yield %"]))
        # EUR loss-maker without positive P/E falls back to negative FY EPS / Price
        self.assertAlmostEqual(res.loc["EUR_NEG_EPS", "Earnings Yield %"], -5.0)
        # Cap at 12.5% (P/E = 8.0 floor) gives P/E=4 and P/E=8 identical Value Scores
        self.assertAlmostEqual(
            res.loc["CAP_PE_4", "Total Value Score"],
            res.loc["CAP_PE_8", "Total Value Score"],
        )

    def test_finance_and_real_estate_ebit_margin_fairness(self):
        df = pd.DataFrame(
            {
                "Ticker": ["BANK", "ASSET_MGR", "RE_CO"],
                "Industry": ["Finance", "Finance", "Real Estate"],
                "Current Price": [10.0, 10.0, 10.0],
                "P/E": [12.0, 12.0, 12.0],
                "P/S": [2.0, 2.0, 2.0],
                "P/B": [1.0, 1.0, 1.0],
                "Liikevaihto": [1000.0, 1000.0, 1000.0],
                "EBIT": [np.nan, 500.0, 600.0],
                "Osinkotuotto": [5.0, 5.0, 5.0],
                "Analyst Rating": [4.0, 4.0, 4.0],
                "Total Analysts": [10.0, 10.0, 10.0],
            }
        )
        res = apply_weighted_scoring(df).set_index("Ticker")

        # Raw EBIT Margin % still computed for display where revenue & EBIT exist
        self.assertTrue(np.isnan(res.loc["BANK", "EBIT Margin %"]))
        self.assertAlmostEqual(res.loc["ASSET_MGR", "EBIT Margin %"], 50.0)
        self.assertAlmostEqual(res.loc["RE_CO", "EBIT Margin %"], 60.0)
        # Exempt sectors receive 100% core completeness and equal Total Value Score
        self.assertEqual(res.loc["BANK", "Data Completeness %"], 100.0)
        self.assertAlmostEqual(
            res.loc["BANK", "Total Value Score"],
            res.loc["ASSET_MGR", "Total Value Score"],
        )
        self.assertAlmostEqual(
            res.loc["BANK", "Total Value Score"],
            res.loc["RE_CO", "Total Value Score"],
        )

    def test_optional_peg_no_completeness_penalty_and_dividend_cap(self):
        df = pd.DataFrame(
            {
                "Ticker": ["NO_PEG", "DIV_12", "DIV_16"],
                "Industry": ["Industrial", "Industrial", "Industrial"],
                "Current Price": [10.0, 10.0, 10.0],
                "P/E": [12.0, 12.0, 12.0],
                "P/S": [2.0, 2.0, 2.0],
                "P/B": [1.0, 1.0, 1.0],
                "PEG": [np.nan, 1.2, 1.2],
                "Liikevaihto": [1000.0, 1000.0, 1000.0],
                "EBIT": [100.0, 100.0, 100.0],
                "Osinkotuotto": [12.0, 12.0, 16.0],
                "Analyst Rating": [4.0, 4.0, 4.0],
                "Total Analysts": [5.0, 5.0, 5.0],
            }
        )
        res = apply_weighted_scoring(df).set_index("Ticker")

        self.assertEqual(res.loc["NO_PEG", "Data Completeness %"], 100.0)
        self.assertEqual(res.loc["DIV_12", "Data Completeness %"], 100.0)
        self.assertEqual(res.loc["DIV_16", "Osinkotuotto"], 16.0)
        self.assertAlmostEqual(
            res.loc["DIV_12", "Total Value Score"],
            res.loc["DIV_16", "Total Value Score"],
        )

    def test_bayesian_ignores_zero_analyst_stocks_in_prior(self):
        covered_only = pd.DataFrame(
            {
                "Ticker": ["STOCK_A", "STOCK_B"],
                "Industry": ["Tech", "Tech"],
                "Analyst Rating": [5.0, 4.0],
                "Total Analysts": [2.0, 10.0],
            }
        )
        with_uncovered = pd.DataFrame(
            {
                "Ticker": ["STOCK_A", "STOCK_B", "NO_COV_1", "NO_COV_2", "NO_COV_3"],
                "Industry": ["Tech", "Tech", "Tech", "Tech", "Tech"],
                "Analyst Rating": [5.0, 4.0, np.nan, np.nan, np.nan],
                "Total Analysts": [2.0, 10.0, 0.0, 0.0, 0.0],
            }
        )
        res_covered = apply_weighted_scoring(covered_only)
        res_with_uncov = apply_weighted_scoring(with_uncovered)

        for ticker in ("STOCK_A", "STOCK_B"):
            val_1 = res_covered.loc[res_covered["Ticker"] == ticker, "Adjusted Analyst Rating"].iloc[0]
            val_2 = res_with_uncov.loc[res_with_uncov["Ticker"] == ticker, "Adjusted Analyst Rating"].iloc[0]
            self.assertAlmostEqual(val_1, val_2)

        uncov_adj = res_with_uncov.loc[res_with_uncov["Ticker"] == "NO_COV_1", "Adjusted Analyst Rating"].iloc[0]
        self.assertTrue(np.isnan(uncov_adj))

    def test_does_not_mutate_input_and_preserves_worst_case_without_best(self):
        df = pd.DataFrame(
            {
                "Ticker": ["STOCK_1"],
                "Industry": ["Tech"],
                "P/E": ["15.0"],
                "Worst Case": [12.0],
            }
        )
        original_cols = list(df.columns)
        result = apply_weighted_scoring(df)

        self.assertEqual(list(df.columns), original_cols)
        self.assertEqual(df["P/E"].iloc[0], "15.0")
        self.assertEqual(result["Worst Case"].iloc[0], 12.0)


if __name__ == "__main__":
    unittest.main()
