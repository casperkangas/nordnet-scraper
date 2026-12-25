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


def _calc_composite_for_group(group, missing_prior: float = 45.0):
    specs = [
        ("Total Value Score", 0.35, False),
        ("Industry Value Score", 0.20, False),
        ("Expected Upside", 0.30, False),
        ("Risk Spread", 0.15, True),
    ]

    norm_parts = []
    obs_score_parts = []
    obs_weight_parts = []
    total_defined_weight = 0.0

    for col, weight, invert in specs:
        if col in group.columns:
            norm = _normalize_series(group[col], invert=invert)
            norm_parts.append((norm, weight))
            obs_score_parts.append(norm * weight)
            obs_weight_parts.append(norm.notna().astype(float) * weight)
            total_defined_weight += weight

    if not norm_parts or total_defined_weight == 0:
        return pd.Series(np.nan, index=group.index)

    obs_sum = pd.concat(obs_score_parts, axis=1).sum(axis=1, min_count=1)
    obs_weight = pd.concat(obs_weight_parts, axis=1).sum(axis=1)
    obs_avg = obs_sum / obs_weight.replace(0, np.nan)

    fallback = np.minimum(obs_avg, missing_prior)
    filled_sum = pd.concat(
        [norm.fillna(fallback) * weight for norm, weight in norm_parts],
        axis=1,
    ).sum(axis=1, min_count=1)

    result = np.where(obs_weight > 0, filled_sum / total_defined_weight, np.nan)
    return pd.Series(result, index=group.index).round(1)


def calculate_direction_counts(
    df: pd.DataFrame,
    value_col: str,
    up_col: str,
    down_col: str,
    window: int = 20,
) -> pd.DataFrame:
    """Count positive and negative transitions over the last `window` periods per ticker."""
    if (
        df.empty
        or value_col not in df.columns
        or "Ticker" not in df.columns
        or "Date" not in df.columns
    ):
        return pd.DataFrame(columns=["Ticker", up_col, down_col])

    pivot = df.pivot_table(
        index="Ticker",
        columns="Date",
        values=value_col,
        aggfunc="last",
        dropna=False,
    )
    if pivot.empty:
        return pd.DataFrame(columns=["Ticker", up_col, down_col])

    sorted_cols = sorted(pivot.columns)
    recent_cols = sorted_cols[-(window + 1) :] if window and window > 0 else sorted_cols
    recent = pivot[recent_cols]

    records = []
    for ticker, row in recent.iterrows():
        diffs = row.dropna().diff().dropna()
        records.append(
            {
                "Ticker": ticker,
                up_col: int((diffs > 0).sum()),
                down_col: int((diffs < 0).sum()),
            }
        )
    return pd.DataFrame(records)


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


def get_non_partial_dates(
    df: pd.DataFrame,
    min_coverage_ratio: float = 0.5,
) -> list[str]:
    """Return sorted dates whose ticker count meets the median coverage threshold."""
    if df.empty or "Date" not in df.columns:
        return []

    counts = (
        df.groupby("Date")["Ticker"].nunique()
        if "Ticker" in df.columns
        else df.groupby("Date").size()
    )
    dates = sorted(counts.index.tolist())
    if len(dates) < 3:
        return [d if isinstance(d, str) else str(d) for d in dates]

    median_count = float(counts.median())
    threshold = median_count * min_coverage_ratio
    return [
        d if isinstance(d, str) else str(d)
        for d in dates
        if float(counts.loc[d]) >= threshold
    ]


def get_active_trading_dates(
    df: pd.DataFrame,
    same_price_threshold: float = 0.95,
    min_common: int = 10,
    min_coverage_ratio: float = 0.5,
) -> list[str]:
    """Exclude partial scrapes and market-closed holiday dates with unchanged prices."""
    candidate_dates = get_non_partial_dates(df, min_coverage_ratio=min_coverage_ratio)
    if (
        not candidate_dates
        or "Current Price" not in df.columns
        or "Ticker" not in df.columns
    ):
        return candidate_dates

    active_dates: list[str] = []
    prev_prices: pd.Series | None = None

    for run_date in candidate_dates:
        day_rows = df[df["Date"] == run_date].dropna(subset=["Current Price"])
        cur_prices = (
            day_rows.drop_duplicates(subset=["Ticker"], keep="last")
            .set_index("Ticker")["Current Price"]
        )
        cur_prices = pd.to_numeric(cur_prices, errors="coerce").dropna()

        if prev_prices is None:
            active_dates.append(run_date)
            if not cur_prices.empty:
                prev_prices = cur_prices
            continue

        common = cur_prices.index.intersection(prev_prices.index)
        if len(common) >= min_common:
            same_ratio = float(
                (cur_prices.loc[common] == prev_prices.loc[common]).mean()
            )
            if same_ratio >= same_price_threshold:
                continue

        active_dates.append(run_date)
        if not cur_prices.empty:
            prev_prices = cur_prices

    return active_dates


def format_rank_change(current_rank, previous_rank):
    if pd.isna(previous_rank):
        return "-"
    delta = int(previous_rank) - int(current_rank)
    if delta > 0:
        return f"↑ {delta}"
    if delta < 0:
        return f"↓ {abs(delta)}"
    return "-"
