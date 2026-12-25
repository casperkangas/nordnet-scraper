from pathlib import Path
import sys

import pandas as pd

PROJECT_ROOT = Path(__file__).resolve().parent.parent
EXPECTED_URL_PREFIX = "https://www.nordnet.fi/osakkeet/kurssit/"
REQUIRED_EXCEL_COLUMNS = [
    "Ticker",
    "Buy",
    "Hold",
    "Sell",
    "Worst Case",
    "Probable Case",
    "Best Case",
]


def validate_all(project_root: Path = PROJECT_ROOT) -> tuple[list[str], list[str]]:
    """Validate target lists and Manual_Analyst_Ratings.xlsx consistency."""
    errors: list[str] = []
    warnings: list[str] = []

    target_files = sorted(project_root.glob("targets_*.txt"))
    target_tickers: list[str] = []
    seen_targets: dict[str, str] = {}

    if not target_files:
        errors.append(f"No targets_*.txt files found in {project_root}.")
    else:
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

    manual_path = project_root / "Manual_Analyst_Ratings.xlsx"
    if not manual_path.exists():
        errors.append(f"Missing {manual_path.name} in {project_root}.")
        return errors, warnings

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

    return errors, warnings


def main() -> int:
    errors, warnings = validate_all(PROJECT_ROOT)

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
