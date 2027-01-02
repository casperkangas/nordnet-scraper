import argparse
from datetime import date, datetime
import json
from pathlib import Path
import sys
from zoneinfo import ZoneInfo

import openpyxl
import pandas as pd

from scraper_utils import get_non_partial_dates

PROJECT_ROOT = Path(__file__).resolve().parent.parent
EXPECTED_URL_PREFIX = "https://www.nordnet.fi/osakkeet/kurssit/"
MAX_RATINGS_AGE_DAYS = 30
HELSINKI_TZ = ZoneInfo("Europe/Helsinki")
REQUIRED_EXCEL_COLUMNS = [
    "Ticker",
    "Buy",
    "Hold",
    "Sell",
    "Worst Case",
    "Probable Case",
    "Best Case",
]
REQUIRED_MASTER_COLUMNS = (
    "Date",
    "Ticker",
    "Industry",
    "Current Price",
    "⭐ Composite Score",
)


def _reject_nan_inf(token: str) -> None:
    raise ValueError(f"Non-standard JSON numeric token rejected: {token}")


def _collect_target_tickers(project_root: Path) -> tuple[list[str], list[str]]:
    """Parse targets_*.txt files and return (tickers, errors)."""
    target_files = sorted(project_root.glob("targets_*.txt"))
    errors: list[str] = []
    target_tickers: list[str] = []
    seen_targets: dict[str, str] = {}

    if not target_files:
        errors.append(f"No targets_*.txt files found in {project_root}.")
        return target_tickers, errors

    for file_path in target_files:
        with file_path.open("r", encoding="utf-8") as handle:
            for line_no, raw_line in enumerate(handle, start=1):
                clean_line = raw_line.strip()
                if not clean_line or clean_line.startswith("#"):
                    continue
                parts = clean_line.split(",")
                if len(parts) != 2 or not parts[0].strip() or not parts[1].strip():
                    errors.append(
                        f"{file_path.name}:{line_no}: malformed target line '{clean_line}'."
                    )
                    continue

                ticker = parts[0].strip()
                url = parts[1].strip()
                if not url.startswith(EXPECTED_URL_PREFIX):
                    errors.append(
                        f"{file_path.name}:{line_no}: unexpected URL for {ticker}: '{url}'."
                    )
                if ticker in seen_targets:
                    errors.append(
                        f"Duplicate ticker '{ticker}' in {file_path.name}:{line_no} "
                        f"(already seen in {seen_targets[ticker]})."
                    )
                else:
                    seen_targets[ticker] = f"{file_path.name}:{line_no}"
                target_tickers.append(ticker)

    return target_tickers, errors


def validate_all(
    project_root: Path = PROJECT_ROOT,
    reference_date: date | None = None,
    max_ratings_age_days: int = MAX_RATINGS_AGE_DAYS,
) -> tuple[list[str], list[str]]:
    """Validate target lists and Manual_Analyst_Ratings.xlsx consistency."""
    target_tickers, errors = _collect_target_tickers(project_root)
    warnings: list[str] = []

    manual_path = project_root / "Manual_Analyst_Ratings.xlsx"
    if not manual_path.exists():
        errors.append(f"Missing {manual_path.name} in {project_root}.")
        return errors, warnings

    wb = None
    modified = None
    try:
        wb = openpyxl.load_workbook(manual_path, read_only=True)
        modified = getattr(wb.properties, "modified", None)
    except Exception as exc:
        warnings.append(f"Could not read modified date from {manual_path.name}: {exc}")
    finally:
        if wb is not None:
            wb.close()

    if modified is not None:
        ref_date = reference_date or datetime.now(HELSINKI_TZ).date()
        age_days = (ref_date - modified.date()).days
        if age_days > max_ratings_age_days:
            warnings.append(
                f"{manual_path.name} was last modified {age_days} days ago "
                f"({modified.date().isoformat()}); consider refreshing analyst ratings."
            )

    manual_df = pd.read_excel(manual_path)
    missing_cols = [col for col in REQUIRED_EXCEL_COLUMNS if col not in manual_df.columns]
    if missing_cols:
        errors.append(
            f"{manual_path.name} is missing required columns: {', '.join(missing_cols)}."
        )
        return errors, warnings

    if manual_df["Ticker"].isna().any():
        errors.append(f"{manual_path.name} contains blank Ticker rows.")

    excel_tickers_series = manual_df["Ticker"].dropna().astype(str).str.strip()
    dup_excel = sorted(excel_tickers_series[excel_tickers_series.duplicated()].unique())
    if dup_excel:
        errors.append(
            f"Duplicate tickers in {manual_path.name}: {', '.join(dup_excel)}."
        )

    target_set = set(target_tickers)
    excel_set = set(excel_tickers_series)

    missing_in_excel = sorted(target_set - excel_set)
    if missing_in_excel:
        errors.append(
            f"Tickers in targets_*.txt missing from {manual_path.name}: "
            f"{', '.join(missing_in_excel)}."
        )

    extra_in_excel = sorted(excel_set - target_set)
    if extra_in_excel:
        errors.append(
            f"Tickers in {manual_path.name} missing from targets_*.txt: "
            f"{', '.join(extra_in_excel)}."
        )

    for _, row in manual_df.iterrows():
        ticker = str(row["Ticker"]).strip() if pd.notna(row["Ticker"]) else "<BLANK>"

        analyst_counts = []
        for col in ("Buy", "Hold", "Sell"):
            val = pd.to_numeric(row[col], errors="coerce")
            if pd.isna(val):
                errors.append(f"{ticker}: '{col}' is missing or non-numeric.")
            elif val < 0:
                errors.append(f"{ticker}: '{col}' is negative ({val}).")
            else:
                analyst_counts.append(val)

        for col in ("Worst Case", "Probable Case", "Best Case"):
            if pd.notna(row[col]) and pd.isna(pd.to_numeric(row[col], errors="coerce")):
                errors.append(f"{ticker}: '{col}' is non-numeric ({row[col]!r}).")

        def _opt_float(value) -> float | None:
            num = pd.to_numeric(value, errors="coerce")
            return None if pd.isna(num) else float(num)

        worst = _opt_float(row["Worst Case"])
        probable = _opt_float(row["Probable Case"])
        best = _opt_float(row["Best Case"])

        if worst is not None and probable is not None and worst > probable:
            errors.append(f"{ticker}: Worst Case ({worst}) > Probable Case ({probable}).")
        if probable is not None and best is not None and probable > best:
            errors.append(f"{ticker}: Probable Case ({probable}) > Best Case ({best}).")
        if worst is not None and best is not None and worst > best:
            errors.append(f"{ticker}: Worst Case ({worst}) > Best Case ({best}).")

        if len(analyst_counts) == 3:
            total_analysts = sum(analyst_counts)
            if total_analysts == 0 and any(v is not None for v in (worst, probable, best)):
                warnings.append(
                    f"{ticker}: 0 analysts (Buy+Hold+Sell=0) but price targets are populated."
                )
            if total_analysts > 0 and probable is None:
                warnings.append(
                    f"{ticker}: {int(total_analysts)} analyst(s) but Probable Case is blank."
                )
            if total_analysts == 1 and (worst is not None or best is not None):
                warnings.append(
                    f"{ticker}: only 1 analyst but Worst Case or Best Case is populated."
                )
            if total_analysts >= 2 and (worst is None or best is None):
                warnings.append(
                    f"{ticker}: {int(total_analysts)} analyst(s) but Worst Case or Best Case is blank."
                )

    return errors, warnings


def validate_weekly_reports(
    weekly_path: Path,
) -> tuple[list[str], list[str]]:
    """Validate web_weekly_reports.json schema strictly when present."""
    errors: list[str] = []
    warnings: list[str] = []

    try:
        payload = json.loads(
            weekly_path.read_text(encoding="utf-8"),
            parse_constant=_reject_nan_inf,
        )
    except Exception as exc:
        errors.append(f"Failed to parse {weekly_path.name}: {exc}")
        return errors, warnings

    if (
        not isinstance(payload, dict)
        or not isinstance(payload.get("version"), int)
        or isinstance(payload.get("version"), bool)
        or not isinstance(payload.get("reports"), list)
    ):
        errors.append(
            f"{weekly_path.name} must be an object with integer version and reports list."
        )
        return errors, warnings

    required_keys = (
        "id",
        "title",
        "published_at",
        "period_start",
        "period_end",
        "executive_summary",
        "market_pulse",
        "price_gainers",
        "price_decliners",
        "score_risers",
        "score_fallers",
        "sectors",
    )
    list_keys = (
        "price_gainers",
        "price_decliners",
        "score_risers",
        "score_fallers",
        "sectors",
    )
    optional_list_keys = ("highlights", "market_watch")

    seen_ids: set[str] = set()
    for idx, report in enumerate(payload["reports"]):
        if not isinstance(report, dict):
            errors.append(
                f"{weekly_path.name}: report at index {idx} must be an object."
            )
            continue

        missing = [key for key in required_keys if key not in report]
        if missing:
            errors.append(
                f"{weekly_path.name}: report at index {idx} missing required keys: {', '.join(missing)}."
            )

        report_id = report.get("id")
        if not isinstance(report_id, str) or not report_id.strip():
            errors.append(
                f"{weekly_path.name}: report at index {idx} has missing or invalid id."
            )
        elif report_id in seen_ids:
            errors.append(
                f"{weekly_path.name}: duplicate report id '{report_id}'."
            )
        else:
            seen_ids.add(report_id)

        if "market_pulse" in report and not isinstance(report["market_pulse"], dict):
            errors.append(
                f"{weekly_path.name}: report '{report_id}' market_pulse must be an object."
            )

        for key in list_keys:
            if key in report and not isinstance(report[key], list):
                errors.append(
                    f"{weekly_path.name}: report '{report_id}' field '{key}' must be a list."
                )

        for key in optional_list_keys:
            if key in report and not isinstance(report[key], list):
                errors.append(
                    f"{weekly_path.name}: report '{report_id}' optional field '{key}' must be a list."
                )

    return errors, warnings


def validate_history(
    project_root: Path = PROJECT_ROOT,
    allow_snapshot_target_drift: bool = False,
) -> tuple[list[str], list[str]]:
    """Validate master history JSONL and exported static dashboard JSON datasets."""
    errors: list[str] = []
    warnings: list[str] = []

    master_path = project_root / "data" / "Stock_Analysis_Master.jsonl"
    snapshot_path = project_root / "web_dashboard" / "data" / "web_today_snapshot.json"
    timeseries_path = (
        project_root / "web_dashboard" / "data" / "web_historical_timeseries.json"
    )
    weekly_path = project_root / "web_dashboard" / "data" / "web_weekly_reports.json"

    if not master_path.exists():
        errors.append(f"Missing {master_path}.")
    else:
        try:
            master_df = pd.read_json(master_path, lines=True)
        except Exception as exc:
            errors.append(f"Failed to parse {master_path.name}: {exc}")
            master_df = None

        if master_df is not None:
            if master_df.empty:
                errors.append(f"{master_path.name} is empty.")
            else:
                missing_master_cols = [
                    col for col in REQUIRED_MASTER_COLUMNS if col not in master_df.columns
                ]
                if missing_master_cols:
                    errors.append(
                        f"{master_path.name} missing required columns: "
                        f"{', '.join(missing_master_cols)}."
                    )
                else:
                    norm = master_df.copy()
                    norm["Date"] = pd.to_datetime(norm["Date"]).dt.strftime("%Y-%m-%d")
                    dups = int(norm.duplicated(subset=["Date", "Ticker"]).sum())
                    if dups > 0:
                        errors.append(
                            f"{master_path.name} contains {dups} duplicate (Date, Ticker) row(s)."
                        )
                    if "Real_estate" in set(norm["Industry"].dropna()):
                        errors.append(
                            f"{master_path.name} contains unnormalized 'Real_estate' Industry value."
                        )
                    all_dates = sorted(str(d) for d in norm["Date"].dropna().unique())
                    valid_dates = set(get_non_partial_dates(norm))
                    partial_dates = [d for d in all_dates if d not in valid_dates]
                    if partial_dates:
                        errors.append(
                            f"{master_path.name} contains partial-scrape date(s): "
                            f"{', '.join(partial_dates)}."
                        )

    target_tickers, _target_errs = _collect_target_tickers(project_root)
    target_set = set(target_tickers)

    if not snapshot_path.exists():
        errors.append(f"Missing {snapshot_path}.")
    else:
        try:
            snap = json.loads(
                snapshot_path.read_text(encoding="utf-8"),
                parse_constant=_reject_nan_inf,
            )
        except Exception as exc:
            errors.append(f"Failed to parse {snapshot_path.name}: {exc}")
            snap = None

        if snap is not None:
            required_snap_keys = {"date", "ratings_updated", "stocks"}
            if not isinstance(snap, dict) or not required_snap_keys.issubset(snap.keys()):
                errors.append(
                    f"{snapshot_path.name} must be an object containing date, ratings_updated, stocks."
                )
            else:
                stocks = snap.get("stocks")
                if not isinstance(stocks, list) or len(stocks) == 0:
                    errors.append(f"{snapshot_path.name} stocks array is empty or invalid.")
                else:
                    snap_tickers = [
                        row.get("Ticker") for row in stocks if isinstance(row, dict)
                    ]
                    if len(snap_tickers) != len(stocks) or any(not t for t in snap_tickers):
                        errors.append(
                            f"{snapshot_path.name} contains malformed stock row without Ticker."
                        )
                    snap_set = set(snap_tickers)
                    if len(snap_set) != len(snap_tickers):
                        errors.append(f"{snapshot_path.name} contains duplicate tickers.")
                    if target_set and snap_set != target_set:
                        missing = sorted(target_set - snap_set)
                        extra = sorted(snap_set - target_set)
                        if allow_snapshot_target_drift:
                            warnings.append(
                                f"{snapshot_path.name} tickers differ from targets_*.txt "
                                f"(missing={missing}, extra={extra}); expected until the next scrape runs."
                            )
                        else:
                            errors.append(
                                f"{snapshot_path.name} tickers differ from targets_*.txt "
                                f"(missing={missing}, extra={extra})."
                            )

    if not timeseries_path.exists():
        errors.append(f"Missing {timeseries_path}.")
    else:
        try:
            hist = json.loads(
                timeseries_path.read_text(encoding="utf-8"),
                parse_constant=_reject_nan_inf,
            )
        except Exception as exc:
            errors.append(f"Failed to parse {timeseries_path.name}: {exc}")
            hist = None

        if hist is not None:
            if (
                not isinstance(hist, dict)
                or not isinstance(hist.get("dates"), list)
                or not isinstance(hist.get("tickers"), dict)
            ):
                errors.append(
                    f"{timeseries_path.name} must contain dates list and tickers map."
                )
            else:
                dates = hist["dates"]
                if not dates:
                    errors.append(f"{timeseries_path.name} dates list is empty.")
                elif dates != sorted(dates) or len(set(dates)) != len(dates):
                    errors.append(
                        f"{timeseries_path.name} dates must be strictly sorted and unique."
                    )

                max_idx = len(dates) - 1
                required_series_keys = ("idx", "price", "composite", "value", "rank")
                for ticker, entry in hist["tickers"].items():
                    if not isinstance(entry, dict) or not all(
                        isinstance(entry.get(k), list) for k in required_series_keys
                    ):
                        errors.append(
                            f"{timeseries_path.name}: malformed series entry for {ticker}."
                        )
                        continue
                    lengths = {len(entry[k]) for k in required_series_keys}
                    if len(lengths) != 1:
                        errors.append(
                            f"{timeseries_path.name}: mismatched array lengths for {ticker}: {lengths}."
                        )
                    idx_list = entry["idx"]
                    if any(
                        not isinstance(i, int) or i < 0 or i > max_idx for i in idx_list
                    ):
                        errors.append(
                            f"{timeseries_path.name}: out-of-range date index for {ticker}."
                        )
                    elif idx_list != sorted(idx_list) or len(set(idx_list)) != len(idx_list):
                        errors.append(
                            f"{timeseries_path.name}: non-increasing idx values for {ticker}."
                        )

    if weekly_path.exists():
        weekly_errors, weekly_warnings = validate_weekly_reports(weekly_path)
        errors.extend(weekly_errors)
        warnings.extend(weekly_warnings)

    return errors, warnings


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    """Parse CLI options for data validation."""
    parser = argparse.ArgumentParser(
        description="Validate Nordnet targets, manual ratings, and exported datasets."
    )
    parser.add_argument(
        "--check-history",
        action="store_true",
        help="Also validate Stock_Analysis_Master.jsonl and web_dashboard/data/*.json.",
    )
    parser.add_argument(
        "--allow-target-drift",
        action="store_true",
        help="Warn instead of failing when web_today_snapshot.json lags behind targets_*.txt.",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    errors, warnings = validate_all(PROJECT_ROOT)
    if args.check_history:
        hist_errors, hist_warnings = validate_history(
            PROJECT_ROOT,
            allow_snapshot_target_drift=args.allow_target_drift,
        )
        errors.extend(hist_errors)
        warnings.extend(hist_warnings)

    if warnings:
        print(f"Warnings ({len(warnings)}):")
        for msg in warnings:
            print(f"  [WARN] {msg}")

    if errors:
        print(f"Errors ({len(errors)}):")
        for msg in errors:
            print(f"  [ERROR] {msg}")
        return 1

    print(f"Validation passed with 0 errors and {len(warnings)} warning(s).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
