import numpy as np
import pandas as pd

MAX_MISSING_PENALTY = 0.20
PE_LOWER_FLOOR = 8.0


def apply_weighted_scoring(df: pd.DataFrame) -> pd.DataFrame:
    """
    Apply a scale-independent, sector-fair weighted percentile scoring model
    tailored for long-term quality and valuation discipline.
    """
    print("Calculating weighted Total and Industry percentile scores...")
    df = df.copy()

    numeric_columns = [
        "Current Price",
        "P/E",
        "EPS",
        "Osinko/osake",
        "Osinkotuotto",
        "P/B",
        "PEG",
        "P/S",
        "Liikevaihto",
        "EBIT",
        "Omistajia Nordnetissä*",
        "Analyst Rating",
        "Total Analysts",
        "Worst Case",
        "Probable Case",
        "Best Case",
    ]
    for col in numeric_columns:
        if col in df.columns:
            df[col] = pd.to_numeric(df[col], errors="coerce")

    # =========================================================
    # 1. RISK METRICS & EXPECTED UPSIDE (PERT)
    # =========================================================
    if {"Worst Case", "Probable Case", "Best Case"}.issubset(df.columns):
        df["Expected Upside"] = (
            df["Worst Case"] + (4 * df["Probable Case"]) + df["Best Case"]
        ) / 6
        df["Expected Upside"] = df["Expected Upside"].fillna(df["Probable Case"])
        df["Risk Spread"] = (df["Best Case"] - df["Worst Case"]).abs()
    else:
        df["Expected Upside"] = np.nan
        if "Worst Case" not in df.columns:
            df["Worst Case"] = np.nan
        df["Risk Spread"] = np.nan

    # =========================================================
    # 2. DERIVED SCALE-INDEPENDENT PROFITABILITY METRICS
    # =========================================================
    if {"EBIT", "Liikevaihto"}.issubset(df.columns):
        ebit_margin = np.where(
            (df["Liikevaihto"] > 0) & df["EBIT"].notna(),
            (df["EBIT"] / df["Liikevaihto"]) * 100.0,
            np.nan,
        )
        df["EBIT Margin %"] = pd.Series(ebit_margin, index=df.index).round(2)
    else:
        df["EBIT Margin %"] = np.nan

    if {"EPS", "Current Price"}.issubset(df.columns):
        earnings_yield = np.where(
            (df["Current Price"] > 0) & df["EPS"].notna(),
            (df["EPS"] / df["Current Price"]) * 100.0,
            np.nan,
        )
        df["Earnings Yield %"] = pd.Series(earnings_yield, index=df.index).round(2)
    else:
        df["Earnings Yield %"] = np.nan

    # =========================================================
    # 3. BAYESIAN ADJUSTMENT FOR ANALYST RATINGS
    # =========================================================
    if {"Analyst Rating", "Total Analysts"}.issubset(df.columns):
        covered_mask = df["Total Analysts"].fillna(0) > 0
        C = df.loc[covered_mask, "Total Analysts"].mean() if covered_mask.any() else np.nan
        m = df.loc[covered_mask, "Analyst Rating"].mean() if covered_mask.any() else np.nan

        if pd.isna(m):
            m = 3.0
        if pd.isna(C) or C == 0:
            C = 1.0

        v = df["Total Analysts"].fillna(0)
        R = df["Analyst Rating"]
        df["Adjusted Analyst Rating"] = np.where(
            v > 0,
            (C * m + v * R) / (C + v),
            np.nan,
        )
    elif "Analyst Rating" in df.columns:
        df["Adjusted Analyst Rating"] = df["Analyst Rating"]
    else:
        df["Adjusted Analyst Rating"] = np.nan

    # =========================================================
    # 4. METRIC SPECS & MULTIPLIER WEIGHTS (SUM = 1.00)
    # =========================================================
    pe_eff = (
        df["P/E"].where(df["P/E"] > 0).clip(lower=PE_LOWER_FLOOR)
        if "P/E" in df.columns
        else pd.Series(np.nan, index=df.index, dtype=float)
    )
    ps_eff = (
        df["P/S"].where(df["P/S"] > 0)
        if "P/S" in df.columns
        else pd.Series(np.nan, index=df.index, dtype=float)
    )
    pb_eff = (
        df["P/B"].where(df["P/B"] > 0)
        if "P/B" in df.columns
        else pd.Series(np.nan, index=df.index, dtype=float)
    )
    peg_eff = (
        df["PEG"].where(df["PEG"] > 0)
        if "PEG" in df.columns
        else pd.Series(np.nan, index=df.index, dtype=float)
    )
    div_yield = (
        df["Osinkotuotto"]
        if "Osinkotuotto" in df.columns
        else pd.Series(np.nan, index=df.index, dtype=float)
    )

    # Tuple format: (label, transformed_series, higher_is_better, weight)
    metric_specs = [
        ("P/E", pe_eff, False, 0.15),
        ("P/S", ps_eff, False, 0.15),
        ("P/B", pb_eff, False, 0.12),
        ("PEG", peg_eff, False, 0.08),
        ("Earnings Yield %", df["Earnings Yield %"], True, 0.15),
        ("EBIT Margin %", df["EBIT Margin %"], True, 0.15),
        ("Osinkotuotto", div_yield, True, 0.05),
        ("Adjusted Analyst Rating", df["Adjusted Analyst Rating"], True, 0.15),
    ]

    # =========================================================
    # 5. PERCENTILE RANKING ENGINE
    # =========================================================
    total_points = pd.Series(0.0, index=df.index)
    total_weights = pd.Series(0.0, index=df.index)
    ind_points = pd.Series(0.0, index=df.index)
    ind_weights = pd.Series(0.0, index=df.index)
    ind_max_weights = pd.Series(0.0, index=df.index)

    max_possible_weight = sum(weight for _, _, _, weight in metric_specs)

    for _label, series, higher_better, weight in metric_specs:
        if weight <= 0:
            continue

        t_rank = series.rank(ascending=higher_better, pct=True)
        valid_t = t_rank.notna()
        total_points[valid_t] += t_rank[valid_t] * weight
        total_weights[valid_t] += weight

        if "Industry" in df.columns:
            ind_counts = series.groupby(df["Industry"], dropna=False).transform("count")
            i_rank = series.groupby(df["Industry"], dropna=False).rank(
                ascending=higher_better, pct=True
            )
            i_rank = i_rank.where(ind_counts >= 2, np.nan)
            valid_i = i_rank.notna()
            ind_points[valid_i] += i_rank[valid_i] * weight
            ind_weights[valid_i] += weight
            ind_max_weights += np.where(ind_counts >= 2, weight, 0.0)

    # =========================================================
    # 6. FINAL CALCULATION & GENTLE COMPLETENESS FACTOR
    # =========================================================
    raw_total_score = np.where(
        total_weights > 0, (total_points / total_weights) * 100.0, np.nan
    )
    raw_ind_score = np.where(
        ind_weights > 0, (ind_points / ind_weights) * 100.0, np.nan
    )

    coverage_ratio = (
        total_weights / max_possible_weight if max_possible_weight > 0 else 0.0
    )
    ind_coverage_ratio = np.where(
        ind_max_weights > 0, ind_weights / ind_max_weights, 0.0
    )

    total_multiplier = (1.0 - MAX_MISSING_PENALTY) + MAX_MISSING_PENALTY * coverage_ratio
    ind_multiplier = (1.0 - MAX_MISSING_PENALTY) + MAX_MISSING_PENALTY * ind_coverage_ratio

    df["Total Value Score"] = pd.Series(
        raw_total_score * total_multiplier, index=df.index
    ).round(2)
    df["Industry Value Score"] = pd.Series(
        raw_ind_score * ind_multiplier, index=df.index
    ).round(2)
    df["Data Completeness %"] = (coverage_ratio * 100.0).round(0)

    return df
