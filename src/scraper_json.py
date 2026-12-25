import argparse
import asyncio
from datetime import datetime, timedelta
import json
import math
from pathlib import Path
import re
import time
from zoneinfo import ZoneInfo

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
from playwright.async_api import async_playwright

from scoring_engine import apply_weighted_scoring
from scraper_utils import (
    _calc_composite_for_group,
    build_rankings_by_date,
    format_rank_change,
)

PROJECT_ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = PROJECT_ROOT / "data"
WEB_DATA_DIR = PROJECT_ROOT / "web_dashboard" / "data"
MASTER_JSONL_PATH = DATA_DIR / "Stock_Analysis_Master.jsonl"
LEGACY_MASTER_JSON_PATH = WEB_DATA_DIR / "Stock_Analysis_Master.json"
MANUAL_RATINGS_PATH = PROJECT_ROOT / "Manual_Analyst_Ratings.xlsx"
LOG_PATH = PROJECT_ROOT / "scraper_log.txt"

HELSINKI_TZ = ZoneInfo("Europe/Helsinki")

METRICS_TO_KEEP = [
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
]

USER_AGENT = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
)

DEFAULT_CONCURRENCY = 5
MAX_RETRIES = 2
MIN_SUCCESS_RATIO = 0.80
MAX_MISSING_PRICE_RATIO = 0.20


def get_today_str() -> str:
    """Return today's date string in Europe/Helsinki timezone (YYYY-MM-DD)."""
    return datetime.now(HELSINKI_TZ).date().isoformat()


def load_targets(project_root: Path = PROJECT_ROOT) -> list[dict]:
    """Load stock targets and sector names from all targets_*.txt files."""
    target_files = sorted(project_root.glob("targets_*.txt"))
    if not target_files:
        print("No target files found! Make sure they are named like 'targets_finance.txt'")
        return []

    targets = []
    for file_path in target_files:
        industry_name = (
            file_path.name.replace("targets_", "")
            .replace(".txt", "")
            .replace("_", " ")
            .title()
        )
        with file_path.open("r", encoding="utf-8") as handle:
            for line in handle:
                clean_line = line.strip()
                if not clean_line or clean_line.startswith("#"):
                    continue
                if "," not in clean_line:
                    raise ValueError(f"Malformed target line in {file_path.name}: {clean_line}")
                ticker, url = [part.strip() for part in clean_line.split(",", 1)]
                targets.append(
                    {
                        "ticker": ticker,
                        "url": url,
                        "industry": industry_name,
                    }
                )
    return targets


def parse_price(raw_text: str | None) -> float | None:
    """Parse a Nordnet price text string (including Finnish decimals and NBSP) into a float."""
    if not raw_text:
        return None
    clean_price = re.sub(r"[\s\xa0]+", "", raw_text).replace(",", ".")
    if not clean_price:
        return None
    try:
        value = float(clean_price)
    except ValueError:
        return None
    return value if math.isfinite(value) else None


def parse_metric_aria_label(
    aria_label: str | None,
    metrics_to_keep: list[str] | tuple[str, ...] | set[str] = METRICS_TO_KEEP,
) -> tuple[str, float | str | None] | None:
    """Parse a button aria-label into (metric_name, clean_value) if allowlisted."""
    if not aria_label or ":" not in aria_label:
        return None

    raw_name, raw_value = aria_label.split(":", 1)
    metric_name = raw_name.strip()
    if metric_name not in metrics_to_keep:
        return None

    raw_value = raw_value.strip()
    if "Ei käytettävissä" in raw_value:
        return metric_name, None

    clean_text = raw_value.replace("EUR", "").replace("%", "").replace("\xa0", " ").strip()
    numeric_candidate = re.sub(r"\s+", "", clean_text).replace(",", ".")
    if not numeric_candidate:
        return metric_name, clean_text

    try:
        value = float(numeric_candidate)
        if math.isfinite(value):
            return metric_name, value
    except ValueError:
        pass
    return metric_name, clean_text


def validate_scrape_results(
    records: list[dict],
    expected_count: int,
    min_success_ratio: float = MIN_SUCCESS_RATIO,
    max_missing_price_ratio: float = MAX_MISSING_PRICE_RATIO,
) -> None:
    """Guard against partial/broken scrapes overwriting live dashboard data."""
    if expected_count <= 0:
        raise RuntimeError("No target stocks configured (expected_count=0).")

    min_required = expected_count * min_success_ratio
    if len(records) < min_required:
        raise RuntimeError(
            f"Scrape aborted: retrieved {len(records)}/{expected_count} stocks "
            f"(below {min_success_ratio:.0%} threshold)."
        )

    if records:
        missing_prices = sum(
            1
            for record in records
            if record.get("Current Price") is None or pd.isna(record.get("Current Price"))
        )
        missing_ratio = missing_prices / len(records)
        if missing_ratio > max_missing_price_ratio:
            raise RuntimeError(
                f"Scrape aborted: {missing_prices}/{len(records)} stocks missing Current Price "
                f"({missing_ratio:.1%} > {max_missing_price_ratio:.0%} limit)."
            )


async def scrape_stock_on_page(page, target: dict, today_str: str) -> dict:
    """Scrape a single Nordnet stock page using an existing Playwright page."""
    ticker = target["ticker"]
    url = target["url"]

    await page.goto(url, wait_until="domcontentloaded", timeout=30000)

    price_locator = page.locator("span[class*='typography-title2'][class*='font-extrabold']")
    try:
        await price_locator.first.wait_for(state="attached", timeout=30000)
    except Exception as exc:
        print(f"  -> Notice: Price locator wait timed out for {ticker}. Error: {exc}")

    try:
        await page.locator("button[aria-label*=':']").first.wait_for(
            state="attached", timeout=30000
        )
    except Exception as exc:
        print(f"  -> Notice: Financial metric locator wait timed out for {ticker}. Error: {exc}")

    stock_data: dict = {
        "Ticker": ticker,
        "Date": today_str,
        "Industry": target["industry"],
        "Current Price": None,
    }

    try:
        element_count = await price_locator.count()
        for i in range(element_count):
            raw_price = await price_locator.nth(i).text_content()
            parsed_price = parse_price(raw_price)
            if parsed_price is not None:
                stock_data["Current Price"] = parsed_price
                break
    except Exception as exc:
        print(f"  -> Notice: Could not locate price for {ticker}. Error: {exc}")

    aria_labels = await page.eval_on_selector_all(
        "button[aria-label*=':']",
        "els => els.map(e => e.getAttribute('aria-label'))",
    )
    for aria_label in aria_labels:
        parsed_metric = parse_metric_aria_label(aria_label)
        if parsed_metric is not None:
            metric_name, clean_value = parsed_metric
            stock_data[metric_name] = clean_value

    return stock_data


async def scrape_all_stocks(
    targets: list[dict],
    today_str: str,
    concurrency: int = DEFAULT_CONCURRENCY,
    max_retries: int = MAX_RETRIES,
) -> list[dict]:
    """Scrape all target stocks concurrently with bounded workers and retry handling."""
    if not targets:
        return []

    queue: asyncio.Queue[tuple[int, dict]] = asyncio.Queue()
    for idx, target in enumerate(targets):
        queue.put_nowait((idx, target))

    results: dict[int, dict] = {}
    worker_count = min(max(1, concurrency), len(targets))

    print(f"Starting Playwright Headless Browser (concurrency={worker_count})...")
    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch(headless=True)
        try:
            context = await browser.new_context(user_agent=USER_AGENT)
            try:
                async def _route_filter(route):
                    if route.request.resource_type in {"image", "stylesheet", "font", "media"}:
                        await route.abort()
                    else:
                        await route.continue_()

                await context.route("**/*", _route_filter)

                async def worker():
                    page = await context.new_page()
                    try:
                        while True:
                            try:
                                idx, target = queue.get_nowait()
                            except asyncio.QueueEmpty:
                                break

                            ticker = target["ticker"]
                            last_error = None
                            best_record = None
                            try:
                                for attempt in range(max_retries + 1):
                                    try:
                                        if attempt > 0:
                                            print(
                                                f"Retrying {ticker} "
                                                f"(attempt {attempt + 1}/{max_retries + 1})..."
                                            )
                                        else:
                                            print(f"Scraping data for: {ticker}...")
                                        record = await scrape_stock_on_page(page, target, today_str)
                                        best_record = record
                                        if record.get("Current Price") is not None:
                                            break
                                        if attempt < max_retries:
                                            await asyncio.sleep(1.0 * (attempt + 1))
                                    except Exception as exc:
                                        last_error = exc
                                        if attempt < max_retries:
                                            await asyncio.sleep(1.0 * (attempt + 1))

                                if best_record is not None:
                                    results[idx] = best_record
                                elif last_error is not None:
                                    print(
                                        f"Failed to retrieve {ticker} after "
                                        f"{max_retries + 1} attempts. Error: {last_error}"
                                    )
                            finally:
                                queue.task_done()
                    finally:
                        await page.close()

                await asyncio.gather(*(worker() for _ in range(worker_count)))
            finally:
                await context.close()
        finally:
            print("Closing browser...")
            await browser.close()

    return [results[idx] for idx in sorted(results)]


def merge_manual_ratings(
    df: pd.DataFrame,
    manual_file: Path = MANUAL_RATINGS_PATH,
) -> pd.DataFrame:
    """Merge manual analyst ratings and target scenarios into scraped stock data."""
    merged = df.copy()
    if "Ticker" in merged.columns:
        merged["Ticker"] = merged["Ticker"].astype(str).str.strip()

    if manual_file.exists():
        print(f"Found {manual_file}. Merging analyst scores...")
        manual_df = pd.read_excel(manual_file)
        if "Ticker" in manual_df.columns:
            manual_df["Ticker"] = manual_df["Ticker"].astype(str).str.strip()
        merged = pd.merge(merged, manual_df, on="Ticker", how="left")

        merged["Total Analysts"] = merged["Buy"] + merged["Hold"] + merged["Sell"]
        total_points = (merged["Buy"] * 5) + (merged["Hold"] * 3) + (merged["Sell"] * 1)
        merged["Analyst Rating"] = np.where(
            merged["Total Analysts"] > 0,
            total_points / merged["Total Analysts"],
            None,
        )
    else:
        print(f"Notice: {manual_file} not found. Skipping analyst scores.")

    return merged


def load_master_history(
    master_path: Path = MASTER_JSONL_PATH,
    legacy_path: Path = LEGACY_MASTER_JSON_PATH,
) -> pd.DataFrame | None:
    """Load historical master records from JSONL, falling back to legacy JSON if needed."""
    if master_path.exists():
        print(f"Found existing {master_path}. Loading historical data...")
        df = pd.read_json(master_path, lines=True)
    elif legacy_path.exists():
        print(f"Found legacy {legacy_path}. Loading historical data...")
        df = pd.read_json(legacy_path)
    else:
        print(f"No existing history file found. Starting fresh at {master_path}...")
        return None

    if not df.empty and "Date" in df.columns:
        df["Date"] = pd.to_datetime(df["Date"]).dt.strftime("%Y-%m-%d")
    return df


def save_master_history(
    df: pd.DataFrame,
    master_path: Path = MASTER_JSONL_PATH,
) -> None:
    """Persist the master history database as compact sorted JSONL with YYYY-MM-DD dates."""
    master_path.parent.mkdir(parents=True, exist_ok=True)
    out = df.copy()
    out["Date"] = pd.to_datetime(out["Date"]).dt.strftime("%Y-%m-%d")
    out = out.sort_values(["Date", "Ticker"], kind="mergesort").reset_index(drop=True)
    out.to_json(master_path, orient="records", lines=True, force_ascii=False)


def build_dashboard_outputs(final_df: pd.DataFrame, today_str: str) -> dict:
    """Compute composite scores, snapshot rankings, trends, momentum, and historical series."""
    df = final_df.copy()
    df["Date"] = pd.to_datetime(df["Date"]).dt.strftime("%Y-%m-%d")
    df = df.drop_duplicates(subset=["Date", "Ticker"], keep="last").reset_index(drop=True)

    df["⭐ Composite Score"] = df.groupby("Date", group_keys=False).apply(
        _calc_composite_for_group
    )

    today_df = df[df["Date"] == today_str].copy()
    today_df = today_df.sort_values(by="⭐ Composite Score", ascending=False)

    past_dates = sorted(df[df["Date"] < today_str]["Date"].unique())
    last_date = past_dates[-1] if past_dates else None
    rankings_by_date = build_rankings_by_date(df)
    previous_ranks = rankings_by_date.get(last_date, {}) if last_date else {}

    print("Generating the historical score matrix...")
    trend_df = df.pivot(index="Ticker", columns="Date", values="⭐ Composite Score").reset_index()
    if today_str in trend_df.columns:
        trend_df = trend_df.rename(columns={today_str: "Current Score"})
    else:
        trend_df["Current Score"] = np.nan

    recent_past_dates = past_dates[-9:]
    score_cols = ["Ticker", "Current Score"]
    for run_date in recent_past_dates:
        if run_date in trend_df.columns:
            diff_col = f"{run_date} Diff %"
            trend_df[diff_col] = (
                ((trend_df["Current Score"] - trend_df[run_date]) / trend_df[run_date].replace(0, np.nan))
                * 100
            ).round(2)
            score_cols.extend([run_date, diff_col])

    trend_df = trend_df[[col for col in score_cols if col in trend_df.columns]]
    trend_df = trend_df.sort_values(by="Current Score", ascending=False)

    print("Generating the historical price matrix...")
    price_trend_df = pd.DataFrame()
    if "Current Price" in df.columns:
        price_trend_df = df.pivot(index="Ticker", columns="Date", values="Current Price").reset_index()
        if today_str in price_trend_df.columns:
            price_trend_df = price_trend_df.rename(columns={today_str: "Current Price"})
        else:
            price_trend_df["Current Price"] = np.nan

        price_cols = ["Ticker", "Current Price"]
        for run_date in recent_past_dates:
            if run_date in price_trend_df.columns:
                diff_col = f"{run_date} Diff %"
                price_trend_df[diff_col] = (
                    (
                        (price_trend_df["Current Price"] - price_trend_df[run_date])
                        / price_trend_df[run_date].replace(0, np.nan)
                    )
                    * 100
                ).round(2)
                price_cols.extend([run_date, diff_col])

        price_trend_df = price_trend_df[[col for col in price_cols if col in price_trend_df.columns]]
        if recent_past_dates and f"{recent_past_dates[-1]} Diff %" in price_trend_df.columns:
            price_trend_df = price_trend_df.sort_values(
                by=f"{recent_past_dates[-1]} Diff %", ascending=False
            )
        else:
            price_trend_df = price_trend_df.sort_values(by="Current Price", ascending=False)

    print("Calculating momentum counts (period-over-period consecutive changes)...")
    if "Current Price" in df.columns:
        price_pivot = df.pivot_table(
            index="Ticker", columns="Date", values="Current Price", aggfunc="last"
        )
        price_sorted = price_pivot[sorted(price_pivot.columns)]
        price_consec = price_sorted.diff(axis=1).iloc[:, 1:]
        price_pos = (price_consec > 0).sum(axis=1).rename("Price ↑")
        price_neg = (price_consec < 0).sum(axis=1).rename("Price ↓")
        momentum_price = pd.concat([price_pos, price_neg], axis=1).reset_index()
        today_df = today_df.merge(momentum_price, on="Ticker", how="left")

    score_pivot = df.pivot_table(
        index="Ticker", columns="Date", values="⭐ Composite Score", aggfunc="last"
    )
    score_sorted = score_pivot[sorted(score_pivot.columns)]
    score_consec = score_sorted.diff(axis=1).iloc[:, 1:]
    score_pos = (score_consec > 0).sum(axis=1).rename("Score ↑")
    score_neg = (score_consec < 0).sum(axis=1).rename("Score ↓")
    momentum_score = pd.concat([score_pos, score_neg], axis=1).reset_index()
    today_df = today_df.merge(momentum_score, on="Ticker", how="left")

    print("Computing composite and momentum scores...")
    momentum_parts = []
    if "Price ↑" in today_df.columns and "Price ↓" in today_df.columns:
        total_price_obs = today_df["Price ↑"] + today_df["Price ↓"]
        price_ratio = (today_df["Price ↑"] / total_price_obs.replace(0, np.nan)) * 100
        momentum_parts.append(price_ratio * 0.50)

    if "Score ↑" in today_df.columns and "Score ↓" in today_df.columns:
        total_score_obs = today_df["Score ↑"] + today_df["Score ↓"]
        score_ratio = (today_df["Score ↑"] / total_score_obs.replace(0, np.nan)) * 100
        momentum_parts.append(score_ratio * 0.50)

    if momentum_parts:
        today_df["📈 Momentum Score"] = pd.concat(momentum_parts, axis=1).sum(axis=1).round(1)

    if "⭐ Composite Score" in today_df.columns:
        today_df = today_df.sort_values(by="⭐ Composite Score", ascending=False)

    today_df = today_df.reset_index(drop=True)
    today_df["Current Rank"] = today_df.index + 1
    today_df["Previous Rank"] = today_df["Ticker"].map(previous_ranks)

    today_df["Rank Change"] = today_df.apply(
        lambda row: format_rank_change(row["Current Rank"], row["Previous Rank"]),
        axis=1,
    )
    today_df["Rank Change Value"] = today_df.apply(
        lambda row: 0
        if pd.isna(row["Previous Rank"])
        else int(row["Previous Rank"]) - int(row["Current Rank"]),
        axis=1,
    )

    target_date_7d = str(datetime.strptime(today_str, "%Y-%m-%d").date() - timedelta(days=7))
    valid_7d_dates = [run_date for run_date in past_dates if run_date <= target_date_7d]
    date_7d = valid_7d_dates[-1] if valid_7d_dates else None
    previous_7d_ranks = rankings_by_date.get(date_7d, {}) if date_7d else {}

    today_df["Previous Rank 7d"] = today_df["Ticker"].map(previous_7d_ranks)
    today_df["7-Day Rank Change"] = today_df.apply(
        lambda row: format_rank_change(row["Current Rank"], row["Previous Rank 7d"]),
        axis=1,
    )
    today_df["7-Day Rank Change Value"] = today_df.apply(
        lambda row: 0
        if pd.isna(row["Previous Rank 7d"])
        else int(row["Previous Rank 7d"]) - int(row["Current Rank"]),
        axis=1,
    )
    today_df = today_df.drop(columns=["Previous Rank 7d"], errors="ignore")

    historical_export: dict[str, list[dict]] = {}
    ranked_history_df = df.copy()
    ranked_history_df["Rank"] = np.nan

    for run_date in sorted(ranked_history_df["Date"].dropna().unique()):
        day_mask = ranked_history_df["Date"] == run_date
        day_df = ranked_history_df.loc[day_mask].copy()
        day_df = day_df.sort_values(by="⭐ Composite Score", ascending=False).reset_index()
        day_df["Rank"] = day_df.index + 1
        ranked_history_df.loc[day_df["index"], "Rank"] = day_df["Rank"].values

    desired_cols = ["Date", "Current Price", "Total Value Score", "⭐ Composite Score", "Rank"]
    for ticker in df["Ticker"].unique():
        ticker_history = ranked_history_df[ranked_history_df["Ticker"] == ticker].sort_values(
            by="Date"
        )
        existing_cols = [col for col in desired_cols if col in ticker_history.columns]
        if "Current Price" in existing_cols:
            chart_data = ticker_history[existing_cols].dropna(subset=["Current Price"]).copy()
        else:
            chart_data = ticker_history[existing_cols].copy()
        historical_export[ticker] = chart_data.to_dict(orient="records")

    return {
        "final_df": df,
        "today_df": today_df,
        "trend_df": trend_df,
        "price_trend_df": price_trend_df,
        "historical_export": historical_export,
    }


def generate_risk_reward_plot(
    today_df: pd.DataFrame,
    today_str: str,
    output_path: Path,
) -> None:
    """Generate the Risk vs. Reward scatter plot image if sufficient data exists."""
    print("Generating Risk vs. Reward visualization...")
    if (
        today_df.empty
        or "Risk Spread" not in today_df.columns
        or "Expected Upside" not in today_df.columns
    ):
        print("Notice: Skipping Risk vs. Reward plot due to missing columns or empty data.")
        return

    plot_df = today_df.dropna(subset=["Risk Spread", "Expected Upside"]).copy()
    if plot_df.empty:
        print("Notice: Skipping Risk vs. Reward plot (no stocks with Risk Spread & Expected Upside).")
        return

    q1 = plot_df["Expected Upside"].quantile(0.25)
    q3 = plot_df["Expected Upside"].quantile(0.75)
    iqr = q3 - q1
    upper_bound = q3 + 2.0 * iqr
    plot_df = plot_df[plot_df["Expected Upside"] <= upper_bound]
    if plot_df.empty:
        print("Notice: Skipping Risk vs. Reward plot (all points filtered as outliers).")
        return

    x = plot_df["Risk Spread"]
    y = plot_df["Expected Upside"]
    tickers = plot_df["Ticker"]

    plt.figure(figsize=(10, 6))
    plt.scatter(x, y, color="#2196F3", alpha=0.7, edgecolors="black", s=50)

    for i, ticker in enumerate(tickers):
        plt.annotate(
            ticker,
            (x.iloc[i], y.iloc[i]),
            xytext=(5, 5),
            textcoords="offset points",
            fontsize=8,
        )

    plt.title(f"Risk vs. Reward Matrix ({today_str})", fontsize=14, fontweight="bold")
    plt.xlabel("Risk Spread (Best Case minus Worst Case)", fontsize=12)
    plt.ylabel("Expected Upside %", fontsize=12)
    plt.grid(True, linestyle="--", alpha=0.5)
    plt.axhline(0, color="red", linestyle="-", linewidth=1.5, alpha=0.8)

    output_path.parent.mkdir(parents=True, exist_ok=True)
    plt.savefig(output_path, bbox_inches="tight", dpi=150)
    plt.close()
    print(f"Saved visualization as {output_path}")


def export_web_assets(outputs: dict, web_data_dir: Path = WEB_DATA_DIR) -> None:
    """Write static JSON dashboard datasets into web_dashboard/data."""
    print("Saving database and exporting web-ready JSON panels...")
    web_data_dir.mkdir(parents=True, exist_ok=True)

    outputs["today_df"].to_json(
        web_data_dir / "web_today_snapshot.json",
        orient="records",
        force_ascii=False,
        indent=4,
    )
    outputs["trend_df"].to_json(
        web_data_dir / "web_score_trend.json",
        orient="records",
        force_ascii=False,
        indent=4,
    )
    outputs["price_trend_df"].to_json(
        web_data_dir / "web_price_trend.json",
        orient="records",
        force_ascii=False,
        indent=4,
    )

    with (web_data_dir / "web_historical_timeseries.json").open(
        "w", encoding="utf-8"
    ) as handle:
        json.dump(outputs["historical_export"], handle, ensure_ascii=False, indent=4)

    print("Success! JSON panels and interactive Time-Series Library securely routed.")


def append_run_log(
    stock_count: int,
    elapsed_seconds: float,
    log_path: Path = LOG_PATH,
) -> None:
    """Append an execution summary line to scraper_log.txt."""
    minutes = int(elapsed_seconds // 60)
    seconds = elapsed_seconds % 60
    timestamp = datetime.now(HELSINKI_TZ).strftime("%Y-%m-%d %H:%M:%S")
    log_message = (
        f"[{timestamp}] SUCCESS | Scraped {stock_count} stocks | "
        f"Time: {minutes}m {seconds:.2f}s\n"
    )
    with log_path.open("a", encoding="utf-8") as log_file:
        log_file.write(log_message)


def run_pipeline(
    recompute_only: bool = False,
    concurrency: int = DEFAULT_CONCURRENCY,
    target_date: str | None = None,
) -> dict:
    """Run either the full scraping pipeline or recompute outputs from stored history."""
    start_time = time.time()

    if recompute_only:
        print("Running in --recompute-only mode from stored master history...")
        final_df = load_master_history()
        if final_df is None or final_df.empty:
            raise FileNotFoundError(
                f"No master history found at {MASTER_JSONL_PATH} or {LEGACY_MASTER_JSON_PATH}."
            )
        today_str = target_date or str(final_df["Date"].max())
        outputs = build_dashboard_outputs(final_df, today_str)
        generate_risk_reward_plot(
            outputs["today_df"],
            today_str,
            WEB_DATA_DIR / "Risk_Reward_Latest.png",
        )
        export_web_assets(outputs, WEB_DATA_DIR)
    else:
        print("⏱️ Starting the scraping engine...")
        today_str = target_date or get_today_str()
        targets = load_targets(PROJECT_ROOT)
        records = asyncio.run(
            scrape_all_stocks(targets, today_str, concurrency=concurrency)
        )
        validate_scrape_results(records, len(targets))

        print("\nConverting data to a table...")
        df = pd.DataFrame(records)
        df = merge_manual_ratings(df, MANUAL_RATINGS_PATH)
        df = apply_weighted_scoring(df)

        historical_df = load_master_history()
        if historical_df is not None and not historical_df.empty:
            combined_df = pd.concat([historical_df, df], ignore_index=True)
        else:
            combined_df = df

        outputs = build_dashboard_outputs(combined_df, today_str)
        save_master_history(outputs["final_df"], MASTER_JSONL_PATH)
        generate_risk_reward_plot(
            outputs["today_df"],
            today_str,
            WEB_DATA_DIR / "Risk_Reward_Latest.png",
        )
        export_web_assets(outputs, WEB_DATA_DIR)
        append_run_log(len(outputs["today_df"]), time.time() - start_time, LOG_PATH)

    elapsed = time.time() - start_time
    minutes = int(elapsed // 60)
    seconds = elapsed % 60
    print(f"⏱️ Total execution time: {minutes} minutes and {seconds:.2f} seconds.")
    return outputs


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    """Parse command-line options for the scraper pipeline."""
    parser = argparse.ArgumentParser(description="Nordnet quantitative scraper pipeline")
    parser.add_argument(
        "--recompute-only",
        action="store_true",
        help="Recompute dashboard outputs from existing master history without scraping.",
    )
    parser.add_argument(
        "--concurrency",
        type=int,
        default=DEFAULT_CONCURRENCY,
        help=f"Maximum concurrent Playwright pages (default: {DEFAULT_CONCURRENCY}).",
    )
    parser.add_argument(
        "--date",
        dest="target_date",
        default=None,
        help="Override target snapshot date (YYYY-MM-DD).",
    )
    return parser.parse_args(argv)


def main() -> None:
    args = parse_args()
    run_pipeline(
        recompute_only=args.recompute_only,
        concurrency=args.concurrency,
        target_date=args.target_date,
    )


if __name__ == "__main__":
    main()
