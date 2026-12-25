import numpy as np
import pandas as pd


def sort_for_ranking(df: pd.DataFrame) -> pd.DataFrame:
    """Sort rows deterministically for daily ranking and tie-breaking."""
    if df.empty:
        return df.copy()

    sort_cols = []
    ascending = []
    if "⭐ Composite Score" in df.columns:
        sort_cols.append("⭐ Composite Score")
        ascending.append(False)
    if "Total Value Score" in df.columns:
        sort_cols.append("Total Value Score")
        ascending.append(False)
    if "Ticker" in df.columns:
        sort_cols.append("Ticker")
        ascending.append(True)

    if not sort_cols:
        return df.copy()

    return df.sort_values(
        by=sort_cols,
        ascending=ascending,
        kind="mergesort",
        na_position="last",
    )


def assign_daily_ranks(df: pd.DataFrame) -> pd.Series:
    """Compute 1-based deterministic daily ranks aligned to df.index."""
    ranks = pd.Series(np.nan, index=df.index, dtype=float)
    if df.empty:
        return ranks

    if "Date" not in df.columns:
        ordered = sort_for_ranking(df)
        ranks.loc[ordered.index] = np.arange(1, len(ordered) + 1, dtype=float)
        return ranks

    for run_date in sorted(df["Date"].dropna().unique()):
        day_df = sort_for_ranking(df[df["Date"] == run_date])
        ranks.loc[day_df.index] = np.arange(1, len(day_df) + 1, dtype=float)

    return ranks


def build_rankings_by_date(df: pd.DataFrame) -> dict:
    """Build {date: {ticker: rank}} lookup using deterministic tie-breaking."""
    rankings = {}

    for run_date in sorted(df["Date"].dropna().unique()):
        day_df = sort_for_ranking(df[df["Date"] == run_date]).reset_index(drop=True)
        day_df["Rank"] = day_df.index + 1
        rankings[run_date] = dict(zip(day_df["Ticker"], day_df["Rank"]))

    return rankings


def _normalize_series(s, invert=False, clip_pct=(5, 95)):
    clean_s = s.dropna()
    if clean_s.empty:
        return pd.Series(np.nan, index=s.index)
    lo = np.nanpercentile(clean_s, clip_pct[0])
    hi = np.nanpercentile(clean_s, clip_pct[1])
    if hi == lo:
        return pd.Series(np.where(s.notna(), 50.0, np.nan), index=s.index)
    clipped = s.clip(lower=lo, upper=hi)
    scaled = (clipped - lo) / (hi - lo) * 100
    return (100 - scaled) if invert else scaled


def _calc_composite_for_group(group):
    W_TOTAL = 0.35
    W_INDUSTRY = 0.20
    W_UPSIDE = 0.30
    W_RISK = 0.15

    score_parts = []
    weight_parts = []

    if "Total Value Score" in group.columns:
        norm = _normalize_series(group["Total Value Score"])
        score_parts.append(norm * W_TOTAL)
        weight_parts.append(norm.notna().astype(float) * W_TOTAL)
    if "Industry Value Score" in group.columns:
        norm = _normalize_series(group["Industry Value Score"])
        score_parts.append(norm * W_INDUSTRY)
        weight_parts.append(norm.notna().astype(float) * W_INDUSTRY)
    if "Expected Upside" in group.columns:
        norm = _normalize_series(group["Expected Upside"])
        score_parts.append(norm * W_UPSIDE)
        weight_parts.append(norm.notna().astype(float) * W_UPSIDE)
    if "Risk Spread" in group.columns:
        norm = _normalize_series(group["Risk Spread"], invert=True)
        score_parts.append(norm * W_RISK)
        weight_parts.append(norm.notna().astype(float) * W_RISK)

    if score_parts:
        raw_sum = pd.concat(score_parts, axis=1).sum(axis=1, min_count=1)
        total_weight = pd.concat(weight_parts, axis=1).sum(axis=1)
        return (raw_sum / total_weight.replace(0, np.nan)).round(1)
    return pd.Series(np.nan, index=group.index)


def calculate_momentum_score(df: pd.DataFrame) -> pd.Series:
    """Compute 0-100 Momentum Score, renormalizing when one component is unavailable."""
    W_PRICE = 0.50
    W_SCORE = 0.50

    score_parts = []
    weight_parts = []

    if "Price ↑" in df.columns and "Price ↓" in df.columns:
        total_price_obs = df["Price ↑"] + df["Price ↓"]
        price_ratio = (df["Price ↑"] / total_price_obs.replace(0, np.nan)) * 100
        score_parts.append(price_ratio * W_PRICE)
        weight_parts.append(price_ratio.notna().astype(float) * W_PRICE)

    if "Score ↑" in df.columns and "Score ↓" in df.columns:
        total_score_obs = df["Score ↑"] + df["Score ↓"]
        score_ratio = (df["Score ↑"] / total_score_obs.replace(0, np.nan)) * 100
        score_parts.append(score_ratio * W_SCORE)
        weight_parts.append(score_ratio.notna().astype(float) * W_SCORE)

    if not score_parts:
        return pd.Series(np.nan, index=df.index, dtype=float)

    raw_sum = pd.concat(score_parts, axis=1).sum(axis=1, min_count=1)
    total_weight = pd.concat(weight_parts, axis=1).sum(axis=1)
    return (raw_sum / total_weight.replace(0, np.nan)).round(1)


def format_rank_change(current_rank, previous_rank):
    if pd.isna(previous_rank):
        return "-"
    delta = int(previous_rank) - int(current_rank)
    if delta > 0:
        return f"↑ {delta}"
    if delta < 0:
        return f"↓ {abs(delta)}"
    return "-"
