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
            "PEG": [1.0, np.nan],
            "P/E": [15.0, 15.0],
            "EPS": [2.0, np.nan],
        }
        df = pd.DataFrame(data)
        result_df = apply_weighted_scoring(df)

        comp_full = result_df.loc[result_df["Ticker"] == "FULL", "Data Completeness %"].iloc[0]
        comp_miss = result_df.loc[result_df["Ticker"] == "MISSING", "Data Completeness %"].iloc[0]
        self.assertGreater(comp_full, comp_miss)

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

    def test_industry_ranking_requires_at_least_two_peers(self):
        df = pd.DataFrame(
            {
                "Ticker": ["PH_PEG", "PH_NO_PEG", "TECH_1", "TECH_2"],
                "Industry": ["Pharma", "Pharma", "Tech", "Tech"],
                "P/E": [15.0, 15.0, 15.0, 15.0],
                "P/S": [2.0, 2.0, 2.0, 2.0],
                "PEG": [1.0, np.nan, 0.8, 2.0],
            }
        )
        res = apply_weighted_scoring(df).set_index("Ticker")

        # In Pharma, only 1 stock has PEG -> PEG excluded from Pharma industry ranking
        self.assertAlmostEqual(
            res.loc["PH_PEG", "Industry Value Score"],
            res.loc["PH_NO_PEG", "Industry Value Score"],
        )
        # In Tech, 2 stocks have PEG -> TECH_1 (lower PEG) beats TECH_2
        self.assertGreater(
            res.loc["TECH_1", "Industry Value Score"],
            res.loc["TECH_2", "Industry Value Score"],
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
