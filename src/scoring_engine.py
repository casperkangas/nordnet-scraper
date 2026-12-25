import numpy as np
import pandas as pd

MAX_MISSING_PENALTY = 0.20
PE_LOWER_FLOOR = 8.0
EARNINGS_YIELD_CAP = 100.0 / PE_LOWER_FLOOR  # 12.5%
DIVIDEND_YIELD_CAP = 12.0
MIN_INDUSTRY_PEERS = 4
EBIT_MARGIN_EXEMPT_SECTORS = frozenset({"Finance", "Real Estate"})


def apply_weighted_scoring(df: pd.DataFrame, verbose: bool = True) -> pd.DataFrame:
    """
    Apply a scale-independent, sector-fair weighted percentile scoring model
    tailored for long-term quality and valuation discipline.
    """
    if verbose:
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
    # 2. DERIVED SCALE-INDEPENDENT PROFITABILITY & YIELD METRICS
    # =========================================================
    if {"EBIT", "Liikevaihto"}.issubset(df.columns):
        ebit_margin = np.where(
            (df["Liikevaihto"] > 0) & df["EBIT"].notna(),
            (df["EBIT"] / df["Liikevaihto"]) * 100.0,
            np.nan,
        )
        df["EBIT Margin %"] = pd.Series(ebit_margin, index=df.index, dtype=float).round(2)
    else:
        df["EBIT Margin %"] = np.nan

    if "Reporting Currency" in df.columns:
        is_eur = (
            df["Reporting Currency"]
            .fillna("EUR")
            .astype(str)
            .str.strip()
            .str.upper()
            .eq("EUR")
        )
    else:
        is_eur = pd.Series(True, index=df.index, dtype=bool)

    pe_series = (
        df["P/E"]
        if "P/E" in df.columns
        else pd.Series(np.nan, index=df.index, dtype=float)
    )
    eps_series = (
        df["EPS"]
        if "EPS" in df.columns
        else pd.Series(np.nan, index=df.index, dtype=float)
    )
    price_series = (
        df["Current Price"]
        if "Current Price" in df.columns
        else pd.Series(np.nan, index=df.index, dtype=float)
    )

    # Prefer live TTM P/E yield (currency-neutral), falling back to EUR FY EPS/Price
    ttm_ey = np.where(pe_series > 0, 100.0 / pe_series, np.nan)
    fy_ey = np.where(
        is_eur & (price_series > 0) & eps_series.notna(),
        (eps_series / price_series) * 100.0,
        np.nan,
    )
    raw_ey = np.where(pd.notna(ttm_ey), ttm_ey, fy_ey)
    df["Earnings Yield %"] = pd.Series(raw_ey, index=df.index, dtype=float).round(2)
    ey_eff = pd.Series(raw_ey, index=df.index, dtype=float).clip(
        upper=EARNINGS_YIELD_CAP
    )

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
    all_applicable = pd.Series(True, index=df.index, dtype=bool)
    ebit_applicable = (
        ~df["Industry"].isin(EBIT_MARGIN_EXEMPT_SECTORS)
        if "Industry" in df.columns
        else all_applicable
    )
    ebit_margin_for_score = df["EBIT Margin %"].where(ebit_applicable, np.nan)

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
    div_eff = (
        df["Osinkotuotto"].where(df["Osinkotuotto"] >= 0).clip(upper=DIVIDEND_YIELD_CAP)
        if "Osinkotuotto" in df.columns
        else pd.Series(np.nan, index=df.index, dtype=float)
    )

    # Tuple: (label, transformed_series, higher_is_better, weight, applicable_mask, is_optional)
    metric_specs = [
        ("Earnings Yield %", ey_eff, True, 0.22, all_applicable, False),
        ("P/S", ps_eff, False, 0.16, all_applicable, False),
        ("P/B", pb_eff, False, 0.14, all_applicable, False),
        ("PEG", peg_eff, False, 0.06, all_applicable, True),
        ("EBIT Margin %", ebit_margin_for_score, True, 0.18, ebit_applicable, False),
        ("Osinkotuotto", div_eff, True, 0.08, all_applicable, False),
        ("Adjusted Analyst Rating", df["Adjusted Analyst Rating"], True, 0.16, all_applicable, False),
    ]

    # =========================================================
    # 5. PERCENTILE RANKING ENGINE
    # =========================================================
    total_points = pd.Series(0.0, index=df.index, dtype=float)
    total_weights = pd.Series(0.0, index=df.index, dtype=float)
    total_max_weights = pd.Series(0.0, index=df.index, dtype=float)
    total_comp_weights = pd.Series(0.0, index=df.index, dtype=float)
    ind_points = pd.Series(0.0, index=df.index, dtype=float)
    ind_weights = pd.Series(0.0, index=df.index, dtype=float)
    ind_max_weights = pd.Series(0.0, index=df.index, dtype=float)
    ind_comp_weights = pd.Series(0.0, index=df.index, dtype=float)

    for _label, series, higher_better, weight, applicable, is_optional in metric_specs:
        if weight <= 0:
            continue

        applicable_series = series.where(applicable)
        t_rank = applicable_series.rank(ascending=higher_better, pct=True)
        valid_t = t_rank.notna() & applicable
        total_points[valid_t] += t_rank[valid_t] * weight
        total_weights[valid_t] += weight
        if not is_optional:
            total_max_weights += np.where(applicable, weight, 0.0)
            total_comp_weights += np.where(valid_t, weight, 0.0)

        if "Industry" in df.columns:
            ind_counts = applicable_series.groupby(
                df["Industry"], dropna=False
            ).transform("count")
            eligible_i = applicable & (ind_counts >= MIN_INDUSTRY_PEERS)
            i_rank = (
                applicable_series.groupby(df["Industry"], dropna=False)
                .rank(ascending=higher_better, pct=True)
                .where(eligible_i, np.nan)
            )
            valid_i = i_rank.notna()
            ind_points[valid_i] += i_rank[valid_i] * weight
            ind_weights[valid_i] += weight
            if not is_optional:
                ind_max_weights += np.where(eligible_i, weight, 0.0)
                ind_comp_weights += np.where(valid_i, weight, 0.0)

    # =========================================================
    # 6. FINAL CALCULATION & GENTLE COMPLETENESS FACTOR
    # =========================================================
    raw_total_score = np.where(
        total_weights > 0, (total_points / total_weights) * 100.0, np.nan
    )
    raw_ind_score = np.where(
        ind_weights > 0, (ind_points / ind_weights) * 100.0, np.nan
    )

    coverage_ratio = np.where(
        total_max_weights > 0,
        total_comp_weights / total_max_weights,
        np.where(total_weights > 0, 1.0, 0.0),
    )
    coverage_ratio = np.clip(coverage_ratio, 0.0, 1.0)

    ind_coverage_ratio = np.where(
        ind_max_weights > 0,
        ind_comp_weights / ind_max_weights,
        np.where(ind_weights > 0, 1.0, 0.0),
    )
    ind_coverage_ratio = np.clip(ind_coverage_ratio, 0.0, 1.0)

    total_multiplier = (1.0 - MAX_MISSING_PENALTY) + MAX_MISSING_PENALTY * coverage_ratio
    ind_multiplier = (1.0 - MAX_MISSING_PENALTY) + MAX_MISSING_PENALTY * ind_coverage_ratio

    df["Total Value Score"] = pd.Series(
        raw_total_score * total_multiplier, index=df.index, dtype=float
    ).round(2)
    df["Industry Value Score"] = pd.Series(
        raw_ind_score * ind_multiplier, index=df.index, dtype=float
    ).round(2)
    df["Data Completeness %"] = pd.Series(
        coverage_ratio * 100.0, index=df.index, dtype=float
    ).round(0)

    return df
