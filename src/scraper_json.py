import argparse
import asyncio
from datetime import datetime, timedelta
import json
import math
import os
from pathlib import Path
import re
import tempfile
import time
from zoneinfo import ZoneInfo

import numpy as np
import openpyxl
import pandas as pd
from playwright.async_api import async_playwright

from scoring_engine import apply_weighted_scoring
from scraper_utils import (
    _calc_composite_for_group,
    assign_daily_ranks,
    calculate_direction_counts,
    calculate_momentum_score,
    format_rank_change,
    get_active_trading_dates,
    get_non_partial_dates,
    sort_for_ranking,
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

DEFAULT_CONCURRENCY = 3
MAX_RETRIES = 2
REQUEST_DELAY_SECONDS = 0.35
MOMENTUM_WINDOW_DAYS = 20
MIN_SUCCESS_RATIO = 0.80
MAX_MISSING_PRICE_RATIO = 0.20

CURRENCY_METRICS = frozenset({"Liikevaihto", "EBIT", "EPS", "Osinko/osake"})
CURRENCY_PATTERN = re.compile(r"\b(EUR|SEK|USD|NOK|DKK)\b", re.IGNORECASE)

SNAPSHOT_DROP_COLUMNS = frozenset(
    {"Date", "Previous Rank", "Analyst Rating", "Rank Change", "7-Day Rank Change"}
)
SNAPSHOT_INT_COLUMNS = frozenset(
    {
        "Current Rank",
        "Rank Change Value",
        "7-Day Rank Change Value",
        "Buy",
        "Hold",
        "Sell",
        "Total Analysts",
        "Price ↑",
        "Price ↓",
        "Score ↑",
        "Score ↓",
        "Omistajia Nordnetissä*",
        "Data Completeness %",
        "Liikevaihto",
        "EBIT",
    }
)
SNAPSHOT_FLOAT_DECIMALS = {
    "Current Price": 4,
    "Expected Upside": 1,
    "Risk Spread": 1,
    "⭐ Composite Score": 1,
    "📈 Momentum Score": 1,
}

DERIVED_SCORE_COLUMNS = [
    "EBIT Margin %",
    "Earnings Yield %",
    "Expected Upside",
    "Risk Spread",
    "Adjusted Analyst Rating",
    "Total Value Score",
    "Industry Value Score",
    "Data Completeness %",
    "⭐ Composite Score",
]


class PermanentScrapeError(RuntimeError):
    """Non-retryable HTTP scrape error such as 404 or 410."""


def _atomic_write_text(path: Path, content: str) -> None:
    """Write UTF-8 text atomically via a temporary sibling file and os.replace."""
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path: str | None = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="w",
            encoding="utf-8",
            dir=path.parent,
            prefix=f".{path.name}.",
            suffix=".tmp",
            delete=False,
        ) as handle:
            tmp_path = handle.name
            handle.write(content)
            handle.flush()
        os.replace(tmp_path, path)
    except Exception:
        if tmp_path is not None and os.path.exists(tmp_path):
            os.unlink(tmp_path)
        raise


def _record_completeness_score(record: dict) -> tuple[int, int]:
    """Score a scraped stock record by (has_price, populated_metric_count)."""
    price = record.get("Current Price")
    has_price = 1 if price is not None and not pd.isna(price) else 0
    metric_count = sum(
        1
        for metric in METRICS_TO_KEEP
        if record.get(metric) is not None and not pd.isna(record.get(metric))
    )
    return has_price, metric_count


def get_today_str(now: datetime | None = None) -> str:
    """Return the trading session date (YYYY-MM-DD) in Europe/Helsinki timezone.

    If run before the 10:00 local market open (for example, after a delayed overnight
    cron), attribute the snapshot to the previous weekday instead of the new day.
    """
    local_now = now.astimezone(HELSINKI_TZ) if now is not None else datetime.now(HELSINKI_TZ)
    session_date = local_now.date()
    if local_now.hour < 10:
        session_date -= timedelta(days=1)
        while session_date.weekday() >= 5:
            session_date -= timedelta(days=1)
    return session_date.isoformat()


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


def parse_metric_aria_label_with_currency(
    aria_label: str | None,
    metrics_to_keep: list[str] | tuple[str, ...] | set[str] = METRICS_TO_KEEP,
) -> tuple[str, float | str | None, str | None] | None:
    """Parse a button aria-label into (metric_name, clean_value, currency_code) if allowlisted."""
    if not aria_label or ":" not in aria_label:
        return None

    raw_name, raw_value = aria_label.split(":", 1)
    metric_name = raw_name.strip()
    if metric_name not in metrics_to_keep:
        return None

    raw_value = raw_value.strip()
    if "Ei käytettävissä" in raw_value:
        return metric_name, None, None

    currency_match = CURRENCY_PATTERN.search(raw_value)
    currency = currency_match.group(1).upper() if currency_match else None

    clean_text = (
        CURRENCY_PATTERN.sub("", raw_value)
        .replace("%", "")
        .replace("\xa0", " ")
        .strip()
    )
    numeric_candidate = re.sub(r"\s+", "", clean_text).replace(",", ".")
    if not numeric_candidate:
        return metric_name, clean_text, currency

    try:
        value = float(numeric_candidate)
        if math.isfinite(value):
            return metric_name, value, currency
    except ValueError:
        pass
    return metric_name, clean_text, currency


def parse_metric_aria_label(
    aria_label: str | None,
    metrics_to_keep: list[str] | tuple[str, ...] | set[str] = METRICS_TO_KEEP,
) -> tuple[str, float | str | None] | None:
    """Parse a button aria-label into (metric_name, clean_value) if allowlisted."""
    parsed = parse_metric_aria_label_with_currency(
        aria_label, metrics_to_keep=metrics_to_keep
    )
    if parsed is None:
        return None
    metric_name, clean_value, _currency = parsed
    return metric_name, clean_value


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

    response = await page.goto(url, wait_until="domcontentloaded", timeout=30000)
    if response is not None:
        status = getattr(response, "status", None)
        if status in (404, 410):
            raise PermanentScrapeError(f"HTTP {status} not found for {ticker} ({url})")
        if status == 429:
            raise RuntimeError(f"HTTP 429 rate limited for {ticker}")
        if status is not None and status >= 500:
            raise RuntimeError(f"HTTP {status} server error for {ticker}")

    price_locator = page.locator("span[class*='typography-title2'][class*='font-extrabold']")
    price_timed_out = False
    try:
        await price_locator.first.wait_for(state="attached", timeout=30000)
    except Exception as exc:
        price_timed_out = True
        print(f"  -> Notice: Price locator wait timed out for {ticker}. Error: {exc}")

    metric_timeout = 5000 if price_timed_out else 30000
    try:
        await page.locator("button[aria-label*=':']").first.wait_for(
            state="attached", timeout=metric_timeout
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
    reporting_currency = None
    for aria_label in aria_labels:
        parsed_metric = parse_metric_aria_label_with_currency(aria_label)
        if parsed_metric is not None:
            metric_name, clean_value, currency = parsed_metric
            stock_data[metric_name] = clean_value
            if metric_name in CURRENCY_METRICS and currency is not None:
                if reporting_currency is None or (
                    reporting_currency == "EUR" and currency != "EUR"
                ):
                    reporting_currency = currency

    stock_data["Reporting Currency"] = reporting_currency or "EUR"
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
                            best_score = (-1, -1)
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
                                        score = _record_completeness_score(record)
                                        if score > best_score:
                                            best_record = record
                                            best_score = score
                                        if score[0] == 1 and score[1] > 0:
                                            break
                                        if attempt < max_retries:
                                            await asyncio.sleep(2.0 * (attempt + 1))
                                    except PermanentScrapeError as exc:
                                        last_error = exc
                                        print(f"Skipping {ticker} after permanent HTTP error: {exc}")
                                        break
                                    except Exception as exc:
                                        last_error = exc
                                        if attempt < max_retries:
                                            await asyncio.sleep(2.0 * (attempt + 1))

                                if best_record is not None:
                                    results[idx] = best_record
                                elif last_error is not None:
                                    print(
                                        f"Failed to retrieve {ticker} after "
                                        f"{max_retries + 1} attempts. Error: {last_error}"
                                    )
                            finally:
                                queue.task_done()
                            if REQUEST_DELAY_SECONDS > 0 and not queue.empty():
                                await asyncio.sleep(REQUEST_DELAY_SECONDS)
                    finally:
                        await page.close()

                await asyncio.gather(*(worker() for _ in range(worker_count)))
            finally:
                await context.close()
        finally:
            print("Closing browser...")
            await browser.close()

    return [results[idx] for idx in sorted(results)]


def get_ratings_updated_date(manual_file: Path = MANUAL_RATINGS_PATH) -> str | None:
    """Read the internal workbook modified date (YYYY-MM-DD) from Manual_Analyst_Ratings.xlsx."""
    if not manual_file.exists():
        return None
    wb = None
    try:
        wb = openpyxl.load_workbook(manual_file, read_only=True)
        modified = getattr(wb.properties, "modified", None)
        if modified is not None:
            return modified.date().isoformat()
    except Exception as exc:
        print(f"Notice: Could not read modified timestamp from {manual_file}: {exc}")
    finally:
        if wb is not None:
            wb.close()
    return None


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
            np.nan,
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
    if not df.empty and "Industry" in df.columns:
        df["Industry"] = df["Industry"].replace({"Real_estate": "Real Estate"})
    return df


def get_existing_snapshot_ratings_updated(
    web_data_dir: Path = WEB_DATA_DIR,
) -> str | None:
    """Return ratings_updated from the current web_today_snapshot.json, if readable."""
    snapshot_path = web_data_dir / "web_today_snapshot.json"
    if not snapshot_path.exists():
        return None
    try:
        payload = json.loads(snapshot_path.read_text(encoding="utf-8"))
    except Exception:
        return None
    if isinstance(payload, dict):
        val = payload.get("ratings_updated")
        return str(val) if val is not None else None
    return None


def is_holiday_duplicate_scrape(
    new_df: pd.DataFrame,
    historical_df: pd.DataFrame | None,
    today_str: str,
    same_price_threshold: float = 0.95,
    min_common: int = 10,
) -> bool:
    """Return True when a new-date scrape duplicates the latest stored snapshot's prices."""
    required_cols = {"Date", "Ticker", "Current Price"}
    if (
        new_df is None
        or new_df.empty
        or historical_df is None
        or historical_df.empty
        or not required_cols.issubset(new_df.columns)
        or not required_cols.issubset(historical_df.columns)
    ):
        return False

    hist_dates = sorted(
        pd.to_datetime(historical_df["Date"]).dt.strftime("%Y-%m-%d").dropna().unique()
    )
    if not hist_dates:
        return False

    latest_date = hist_dates[-1]
    if today_str in hist_dates or today_str <= latest_date:
        return False

    prev_rows = historical_df[
        pd.to_datetime(historical_df["Date"]).dt.strftime("%Y-%m-%d") == latest_date
    ]
    new_tickers = set(new_df["Ticker"].dropna().astype(str))
    prev_tickers = set(prev_rows["Ticker"].dropna().astype(str))
    if new_tickers != prev_tickers:
        return False

    cur_prices = pd.to_numeric(
        new_df.dropna(subset=["Current Price"])
        .drop_duplicates(subset=["Ticker"], keep="last")
        .set_index("Ticker")["Current Price"],
        errors="coerce",
    ).dropna()
    prev_prices = pd.to_numeric(
        prev_rows.dropna(subset=["Current Price"])
        .drop_duplicates(subset=["Ticker"], keep="last")
        .set_index("Ticker")["Current Price"],
        errors="coerce",
    ).dropna()

    common = cur_prices.index.intersection(prev_prices.index)
    if len(common) < min_common:
        return False

    same_ratio = float(
        np.isclose(
            cur_prices.loc[common].to_numpy(dtype=float),
            prev_prices.loc[common].to_numpy(dtype=float),
            rtol=0.0,
            atol=1e-9,
        ).mean()
    )
    return same_ratio >= same_price_threshold


def save_master_history(
    df: pd.DataFrame,
    master_path: Path = MASTER_JSONL_PATH,
) -> None:
    """Persist the master history database as compact sorted JSONL with YYYY-MM-DD dates."""
    out = df.copy()
    out["Date"] = pd.to_datetime(out["Date"]).dt.strftime("%Y-%m-%d")
    out = out.sort_values(["Date", "Ticker"], kind="mergesort").reset_index(drop=True)
    jsonl_content = out.to_json(orient="records", lines=True, force_ascii=False)
    _atomic_write_text(master_path, jsonl_content)


def build_snapshot_export(
    today_df: pd.DataFrame,
    today_str: str,
    ratings_updated: str | None = None,
) -> dict:
    """Build a compact strict-JSON envelope for web_today_snapshot.json."""
    stocks: list[dict] = []
    for raw_record in today_df.to_dict(orient="records"):
        clean_record: dict = {}
        for key, val in raw_record.items():
            if key in SNAPSHOT_DROP_COLUMNS:
                continue
            if key == "Reporting Currency":
                if pd.notna(val):
                    currency = str(val).strip().upper()
                    if currency and currency != "EUR":
                        clean_record[key] = currency
                continue

            if val is None or (not isinstance(val, str) and pd.isna(val)):
                clean_record[key] = None
            elif key in SNAPSHOT_INT_COLUMNS:
                try:
                    num = float(val)
                    clean_record[key] = int(round(num)) if math.isfinite(num) else None
                except (TypeError, ValueError):
                    clean_record[key] = None
            elif isinstance(val, (int, float, np.number)) and not isinstance(val, bool):
                num = float(val)
                if not math.isfinite(num):
                    clean_record[key] = None
                else:
                    decimals = SNAPSHOT_FLOAT_DECIMALS.get(key, 2)
                    rounded = round(num, decimals)
                    clean_record[key] = 0.0 if rounded == 0 else rounded
            else:
                clean_record[key] = val
        stocks.append(clean_record)

    return {
        "date": today_str,
        "ratings_updated": ratings_updated,
        "stocks": stocks,
    }


def build_dashboard_outputs(
    final_df: pd.DataFrame,
    today_str: str,
    ratings_updated: str | None = None,
) -> dict:
    """Compute composite scores, snapshot rankings, trends, momentum, and historical series."""
    df = final_df.copy()
    df["Date"] = pd.to_datetime(df["Date"]).dt.strftime("%Y-%m-%d")
    if not df.empty and "Industry" in df.columns:
        df["Industry"] = df["Industry"].replace({"Real_estate": "Real Estate"})
    df = df.drop_duplicates(subset=["Date", "Ticker"], keep="last").reset_index(drop=True)

    df["⭐ Composite Score"] = df.groupby("Date", group_keys=False).apply(
        _calc_composite_for_group
    )

    today_df = sort_for_ranking(df[df["Date"] == today_str].copy())
    active_tickers = (
        set(today_df["Ticker"].unique()) if not today_df.empty else set(df["Ticker"].unique())
    )

    history_up_to_today = df[df["Date"] <= today_str].copy()
    active_dates = get_active_trading_dates(history_up_to_today)
    active_df = history_up_to_today[history_up_to_today["Date"].isin(active_dates)].copy()
    past_active_dates = [run_date for run_date in active_dates if run_date < today_str]

    if today_str in active_dates:
        last_date = past_active_dates[-1] if past_active_dates else None
    else:
        last_date = (
            past_active_dates[-2]
            if len(past_active_dates) >= 2
            else (past_active_dates[-1] if past_active_dates else None)
        )

    ranked_active_df = active_df.copy()
    ranked_active_df["Rank"] = assign_daily_ranks(ranked_active_df)

    rankings_by_date: dict[str, dict[str, int]] = {}
    for run_date, day_group in ranked_active_df.groupby("Date", sort=False):
        valid_ranks = day_group["Rank"].dropna()
        rankings_by_date[str(run_date)] = {
            ticker: int(rank)
            for ticker, rank in zip(
                day_group.loc[valid_ranks.index, "Ticker"],
                valid_ranks,
            )
        }
    previous_ranks = rankings_by_date.get(last_date, {}) if last_date else {}

    print(
        f"Calculating rolling {MOMENTUM_WINDOW_DAYS}-day momentum counts "
        "(period-over-period consecutive changes)..."
    )
    if "Current Price" in active_df.columns:
        momentum_price = calculate_direction_counts(
            active_df, "Current Price", "Price ↑", "Price ↓", window=MOMENTUM_WINDOW_DAYS
        )
        today_df = today_df.merge(momentum_price, on="Ticker", how="left")

    momentum_score = calculate_direction_counts(
        active_df, "⭐ Composite Score", "Score ↑", "Score ↓", window=MOMENTUM_WINDOW_DAYS
    )
    today_df = today_df.merge(momentum_score, on="Ticker", how="left")

    print("Computing composite and momentum scores...")
    if ("Price ↑" in today_df.columns and "Price ↓" in today_df.columns) or (
        "Score ↑" in today_df.columns and "Score ↓" in today_df.columns
    ):
        today_df["📈 Momentum Score"] = calculate_momentum_score(today_df)

    today_df = sort_for_ranking(today_df)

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
    valid_7d_dates = [run_date for run_date in past_active_dates if run_date <= target_date_7d]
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

    snapshot_export = build_snapshot_export(
        today_df, today_str, ratings_updated=ratings_updated
    )

    def _clean_opt_float(value, decimals: int) -> float | None:
        if pd.isna(value):
            return None
        num = float(value)
        if not math.isfinite(num):
            return None
        return round(num, decimals)

    def _clean_opt_int(value) -> int | None:
        if pd.isna(value):
            return None
        num = float(value)
        if not math.isfinite(num):
            return None
        return int(num)

    export_source = ranked_active_df[ranked_active_df["Ticker"].isin(active_tickers)].copy()
    if "Current Price" in export_source.columns:
        export_source = export_source.dropna(subset=["Current Price"])

    sorted_dates = sorted(str(d) for d in export_source["Date"].dropna().unique())
    date_to_idx = {run_date: idx for idx, run_date in enumerate(sorted_dates)}

    if not export_source.empty:
        export_source = export_source.sort_values(["Ticker", "Date"], kind="mergesort")
        grouped_history = {
            str(ticker): grp
            for ticker, grp in export_source.groupby("Ticker", sort=False)
        }
    else:
        grouped_history = {}

    tickers_payload: dict[str, dict] = {}
    for ticker in sorted(active_tickers):
        ticker_history = grouped_history.get(ticker)
        if ticker_history is None or ticker_history.empty:
            tickers_payload[ticker] = {
                "idx": [],
                "price": [],
                "composite": [],
                "value": [],
                "rank": [],
            }
            continue
        tickers_payload[ticker] = {
            "idx": [date_to_idx[d] for d in ticker_history["Date"]],
            "price": (
                [_clean_opt_float(v, 4) for v in ticker_history["Current Price"]]
                if "Current Price" in ticker_history.columns
                else [None] * len(ticker_history)
            ),
            "composite": (
                [_clean_opt_float(v, 1) for v in ticker_history["⭐ Composite Score"]]
                if "⭐ Composite Score" in ticker_history.columns
                else [None] * len(ticker_history)
            ),
            "value": (
                [_clean_opt_float(v, 2) for v in ticker_history["Total Value Score"]]
                if "Total Value Score" in ticker_history.columns
                else [None] * len(ticker_history)
            ),
            "rank": [_clean_opt_int(v) for v in ticker_history["Rank"]],
        }

    historical_export = {
        "dates": sorted_dates,
        "tickers": tickers_payload,
    }

    return {
        "final_df": df,
        "today_df": today_df,
        "snapshot_export": snapshot_export,
        "historical_export": historical_export,
    }


def export_web_assets(outputs: dict, web_data_dir: Path = WEB_DATA_DIR) -> None:
    """Write static JSON dashboard datasets atomically into web_dashboard/data."""
    print("Exporting compact web-ready JSON panels...")

    snapshot_payload = outputs.get("snapshot_export")
    if snapshot_payload is None:
        today_df = outputs["today_df"]
        fallback_date = (
            str(today_df["Date"].iloc[0])
            if not today_df.empty and "Date" in today_df.columns
            else get_today_str()
        )
        snapshot_payload = build_snapshot_export(today_df, fallback_date)

    _atomic_write_text(
        web_data_dir / "web_today_snapshot.json",
        json.dumps(
            snapshot_payload,
            ensure_ascii=False,
            separators=(",", ":"),
            allow_nan=False,
        ),
    )

    _atomic_write_text(
        web_data_dir / "web_historical_timeseries.json",
        json.dumps(
            outputs["historical_export"],
            ensure_ascii=False,
            separators=(",", ":"),
            allow_nan=False,
        ),
    )

    print("Success! Compact snapshot and Time-Series Library securely routed.")


def build_run_summary_markdown(
    outputs: dict,
    elapsed_seconds: float | None = None,
    scraped_count: int | None = None,
    expected_count: int | None = None,
) -> str:
    """Build a concise Markdown run digest suitable for $GITHUB_STEP_SUMMARY."""
    snapshot = outputs.get("snapshot_export") or {}
    historical = outputs.get("historical_export") or {}
    today_df = outputs.get("today_df")

    snap_date = snapshot.get("date") or get_today_str()
    ratings_updated = snapshot.get("ratings_updated")
    active_dates = historical.get("dates") or []
    stock_count = len(today_df) if today_df is not None else len(snapshot.get("stocks") or [])

    def _fmt_num(val, decimals: int = 1, prefix: str = "", suffix: str = "") -> str:
        if val is None or pd.isna(val):
            return "-"
        num = float(val)
        if not math.isfinite(num):
            return "-"
        return f"{prefix}{num:.{decimals}f}{suffix}"

    def _fmt_signed_pct(val) -> str:
        if val is None or pd.isna(val):
            return "-"
        num = float(val)
        if not math.isfinite(num):
            return "-"
        sign = "+" if num > 0 else ""
        return f"{sign}{num:.1f}%"

    ratings_line = "Not available"
    if ratings_updated:
        try:
            age_days = (
                datetime.strptime(snap_date, "%Y-%m-%d").date()
                - datetime.strptime(ratings_updated, "%Y-%m-%d").date()
            ).days
            stale_note = f" ⚠️ Stale ({age_days}d old)" if age_days > 30 else f" ({age_days}d old)"
            ratings_line = f"`{ratings_updated}`{stale_note}"
        except ValueError:
            ratings_line = f"`{ratings_updated}`"

    lines = [
        f"## Nordnet Daily Quantitative Digest — {snap_date}",
        "",
        f"- **Stocks Exported:** `{stock_count}`"
        + (
            f" (scraped `{scraped_count}/{expected_count}`)"
            if scraped_count is not None and expected_count is not None
            else ""
        ),
        f"- **Active Trading Sessions:** `{len(active_dates)}`"
        + (f" (`{active_dates[0]}` to `{active_dates[-1]}`)" if active_dates else ""),
        f"- **Analyst Ratings Updated:** {ratings_line}",
    ]
    if elapsed_seconds is not None:
        mins = int(elapsed_seconds // 60)
        secs = elapsed_seconds % 60
        lines.append(f"- **Execution Time:** `{mins}m {secs:.2f}s`")

    if today_df is not None and not today_df.empty:
        lines.extend(
            [
                "",
                "### Top 5 Stocks",
                "",
                "| Rank | 1D Δ | Ticker | Sector | Price | Composite | Value | Exp. Upside |",
                "|---:|:---:|---|---|---:|---:|---:|---:|",
            ]
        )
        for _, row in today_df.head(5).iterrows():
            rank = int(row["Current Rank"]) if pd.notna(row.get("Current Rank")) else "-"
            rc = row.get("Rank Change") or "-"
            ticker = row.get("Ticker") or "-"
            industry = row.get("Industry") or "-"
            price = _fmt_num(row.get("Current Price"), decimals=2, prefix="€")
            comp = _fmt_num(row.get("⭐ Composite Score"), decimals=1)
            val = _fmt_num(row.get("Total Value Score"), decimals=1)
            upside = _fmt_signed_pct(row.get("Expected Upside"))
            lines.append(
                f"| #{rank} | {rc} | **{ticker}** | {industry} | {price} | {comp} | {val} | {upside} |"
            )

        if "Rank Change Value" in today_df.columns:
            risers = today_df[today_df["Rank Change Value"] > 0].sort_values(
                by=["Rank Change Value", "Current Rank"],
                ascending=[False, True],
            ).head(3)
            fallers = today_df[today_df["Rank Change Value"] < 0].sort_values(
                by=["Rank Change Value", "Current Rank"],
                ascending=[True, True],
            ).head(3)

            lines.extend(["", "### Biggest 1D Movers", ""])
            riser_text = (
                ", ".join(
                    f"**{r['Ticker']}** ({r['Rank Change']} to #{int(r['Current Rank'])})"
                    for _, r in risers.iterrows()
                )
                or "None"
            )
            faller_text = (
                ", ".join(
                    f"**{r['Ticker']}** ({r['Rank Change']} to #{int(r['Current Rank'])})"
                    for _, r in fallers.iterrows()
                )
                or "None"
            )
            lines.append(f"- **Top Risers:** {riser_text}")
            lines.append(f"- **Top Fallers:** {faller_text}")

        missing_prices = (
            int(today_df["Current Price"].isna().sum())
            if "Current Price" in today_df.columns
            else 0
        )
        non_eur_tickers: list[str] = []
        if "Reporting Currency" in today_df.columns:
            non_eur = today_df[
                today_df["Reporting Currency"].notna()
                & (today_df["Reporting Currency"].astype(str).str.upper() != "EUR")
            ]
            non_eur_tickers = [
                f"{r['Ticker']} ({r['Reporting Currency']})" for _, r in non_eur.iterrows()
            ]
        lines.extend(
            [
                "",
                "### Data Health",
                "",
                f"- **Missing Prices:** `{missing_prices}/{len(today_df)}`",
                "- **Non-EUR Financial Reporting:** "
                + (", ".join(non_eur_tickers) if non_eur_tickers else "None tracked in snapshot"),
            ]
        )

    return "\n".join(lines)


def write_github_step_summary(
    markdown: str,
    summary_path: str | Path | None = None,
) -> bool:
    """Append Markdown digest to GITHUB_STEP_SUMMARY when running in Actions."""
    target = summary_path if summary_path is not None else os.environ.get("GITHUB_STEP_SUMMARY")
    if not target:
        return False
    dest = Path(target)
    dest.parent.mkdir(parents=True, exist_ok=True)
    with dest.open("a", encoding="utf-8") as handle:
        handle.write(markdown.rstrip() + "\n\n")
    return True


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


def rescore_historical_dataframe(
    df: pd.DataFrame,
    target_industries: dict[str, str] | None = None,
) -> pd.DataFrame:
    """Re-apply current scoring logic independently across every historical date."""
    if df.empty:
        return df.copy()

    cleaned = df.copy()
    cleaned["Date"] = pd.to_datetime(cleaned["Date"]).dt.strftime("%Y-%m-%d")
    if "Industry" in cleaned.columns:
        cleaned["Industry"] = cleaned["Industry"].replace({"Real_estate": "Real Estate"})
    if target_industries and {"Ticker", "Industry"}.issubset(cleaned.columns):
        cleaned["Industry"] = (
            cleaned["Ticker"].map(target_industries).fillna(cleaned["Industry"])
        )

    cleaned = cleaned.drop_duplicates(subset=["Date", "Ticker"], keep="last").reset_index(
        drop=True
    )

    valid_dates = get_non_partial_dates(cleaned)
    all_dates = sorted(cleaned["Date"].dropna().unique())
    dropped_dates = sorted(set(all_dates) - set(valid_dates))
    if dropped_dates:
        print(
            "Excluding partial-scrape date(s) from master history: "
            + ", ".join(dropped_dates)
        )
        cleaned = cleaned[cleaned["Date"].isin(valid_dates)].reset_index(drop=True)

    cleaned = cleaned.drop(columns=DERIVED_SCORE_COLUMNS, errors="ignore")

    unique_dates = sorted(cleaned["Date"].dropna().unique())
    if not unique_dates:
        return cleaned

    print(f"Rescoring {len(unique_dates)} historical dates...")
    rescored_groups = []
    for run_date in unique_dates:
        day_df = cleaned[cleaned["Date"] == run_date].copy()
        rescored_groups.append(apply_weighted_scoring(day_df, verbose=False))

    return pd.concat(rescored_groups, ignore_index=True)


def run_pipeline(
    recompute_only: bool = False,
    rescore_history: bool = False,
    concurrency: int = DEFAULT_CONCURRENCY,
    target_date: str | None = None,
    force: bool = False,
) -> dict:
    """Run scraping, historical rescoring, or dashboard recomputation."""
    start_time = time.time()
    ratings_updated = get_ratings_updated_date(MANUAL_RATINGS_PATH)
    scraped_count: int | None = None
    expected_count: int | None = None

    if rescore_history:
        print("Running in --rescore-history mode across all stored historical dates...")
        final_df = load_master_history(MASTER_JSONL_PATH, LEGACY_MASTER_JSON_PATH)
        if final_df is None or final_df.empty:
            raise FileNotFoundError(
                f"No master history found at {MASTER_JSONL_PATH} or {LEGACY_MASTER_JSON_PATH}."
            )
        targets = load_targets(PROJECT_ROOT)
        target_industries = {t["ticker"]: t["industry"] for t in targets}
        rescored_df = rescore_historical_dataframe(
            final_df, target_industries=target_industries
        )
        today_str = target_date or str(rescored_df["Date"].max())
        outputs = build_dashboard_outputs(
            rescored_df, today_str, ratings_updated=ratings_updated
        )
        save_master_history(outputs["final_df"], MASTER_JSONL_PATH)
        export_web_assets(outputs, WEB_DATA_DIR)
    elif recompute_only:
        print("Running in --recompute-only mode from stored master history...")
        final_df = load_master_history(MASTER_JSONL_PATH, LEGACY_MASTER_JSON_PATH)
        if final_df is None or final_df.empty:
            raise FileNotFoundError(
                f"No master history found at {MASTER_JSONL_PATH} or {LEGACY_MASTER_JSON_PATH}."
            )
        today_str = target_date or str(final_df["Date"].max())
        outputs = build_dashboard_outputs(
            final_df, today_str, ratings_updated=ratings_updated
        )
        export_web_assets(outputs, WEB_DATA_DIR)
    else:
        print("⏱️ Starting the scraping engine...")
        today_str = target_date or get_today_str()
        targets = load_targets(PROJECT_ROOT)
        expected_count = len(targets)
        records = asyncio.run(
            scrape_all_stocks(targets, today_str, concurrency=concurrency)
        )
        scraped_count = len(records)
        validate_scrape_results(records, expected_count)

        print("\nConverting data to a table...")
        df = pd.DataFrame(records)
        df = merge_manual_ratings(df, MANUAL_RATINGS_PATH)
        df = apply_weighted_scoring(df)

        historical_df = load_master_history(MASTER_JSONL_PATH, LEGACY_MASTER_JSON_PATH)
        existing_ratings_updated = get_existing_snapshot_ratings_updated(WEB_DATA_DIR)
        ratings_changed = ratings_updated != existing_ratings_updated

        if (
            not force
            and target_date is None
            and not ratings_changed
            and is_holiday_duplicate_scrape(df, historical_df, today_str)
        ):
            latest_stored_date = str(
                sorted(
                    pd.to_datetime(historical_df["Date"])
                    .dt.strftime("%Y-%m-%d")
                    .dropna()
                    .unique()
                )[-1]
            )
            elapsed = time.time() - start_time
            minutes = int(elapsed // 60)
            seconds = elapsed % 60
            print(
                f"Skipping duplicate holiday scrape for {today_str} "
                f"(prices unchanged vs. latest stored date {latest_stored_date})."
            )
            print(f"⏱️ Total execution time: {minutes} minutes and {seconds:.2f} seconds.")
            write_github_step_summary(
                "\n".join(
                    [
                        f"## Nordnet Daily Quantitative Digest — {today_str} (Skipped)",
                        "",
                        f"- **Status:** Skipped holiday duplicate (prices matched `{latest_stored_date}` and analyst ratings unchanged).",
                        f"- **Scraped:** `{scraped_count}/{expected_count}`",
                        f"- **Execution Time:** `{minutes}m {seconds:.2f}s`",
                    ]
                )
            )
            return {
                "skipped_holiday": True,
                "latest_stored_date": latest_stored_date,
            }

        if historical_df is not None and not historical_df.empty:
            combined_df = pd.concat([historical_df, df], ignore_index=True)
        else:
            combined_df = df

        outputs = build_dashboard_outputs(
            combined_df, today_str, ratings_updated=ratings_updated
        )
        save_master_history(outputs["final_df"], MASTER_JSONL_PATH)
        export_web_assets(outputs, WEB_DATA_DIR)
        append_run_log(len(outputs["today_df"]), time.time() - start_time, LOG_PATH)

    elapsed = time.time() - start_time
    minutes = int(elapsed // 60)
    seconds = elapsed % 60
    print(f"⏱️ Total execution time: {minutes} minutes and {seconds:.2f} seconds.")
    write_github_step_summary(
        build_run_summary_markdown(
            outputs,
            elapsed_seconds=elapsed,
            scraped_count=scraped_count,
            expected_count=expected_count,
        )
    )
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
        "--rescore-history",
        action="store_true",
        help="Re-apply the scoring engine across all historical dates and regenerate outputs.",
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
    parser.add_argument(
        "--force",
        action="store_true",
        help="Write snapshot even if prices match the latest stored date.",
    )
    return parser.parse_args(argv)


def main() -> None:
    args = parse_args()
    run_pipeline(
        recompute_only=args.recompute_only,
        rescore_history=args.rescore_history,
        concurrency=args.concurrency,
        target_date=args.target_date,
        force=args.force,
    )


if __name__ == "__main__":
    main()
