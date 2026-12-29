# Nordnet Quantitative Stock Screener

Automated Nasdaq Helsinki (OMXH) equity scraper, quantitative scoring pipeline, and static interactive dashboard hosted on GitHub Pages.

## Repository Structure

```text
.
├── .github/workflows/
│   ├── automate_scraper.yml       # Weekday cloud scrape & data commit
│   ├── ci.yml                     # Pytest, data validation, and JS syntax checks
│   └── deploy_pages.yml           # GitHub Pages deployment for web_dashboard/
├── data/
│   └── Stock_Analysis_Master.jsonl # Append-friendly historical database (JSON Lines)
├── src/
│   ├── scraper_json.py            # Async Playwright scraper & dashboard export pipeline
│   ├── scoring_engine.py          # Fundamental percentile & Bayesian scoring model
│   ├── scraper_utils.py           # Normalization, composite score, momentum, and ranking utils
│   └── validate_data.py           # Target list & manual ratings consistency validator
├── tests/                         # Unit tests (pytest)
├── web_dashboard/                 # Static frontend deployed to GitHub Pages
│   ├── index.html
│   ├── styles.css
│   ├── app.js
│   ├── weekly_brief.js
│   └── data/
│       ├── web_today_snapshot.json
│       ├── web_historical_timeseries.json
│       └── web_weekly_reports.json
├── Manual_Analyst_Ratings.xlsx    # Manual analyst consensus & scenario upside targets
├── targets_*.txt                  # Nordnet stock URLs grouped by sector
├── pytest.ini
├── requirements.txt               # Runtime dependencies
└── requirements-dev.txt           # Runtime + pytest dev dependencies
```

## Local Setup

```bash
python3.13 -m venv venv
source venv/bin/activate
pip install -r requirements-dev.txt
playwright install chromium
```

## Common Commands

- **Run daily scrape & update dashboard JSONs:**

  ```bash
  python src/scraper_json.py
  # Optional: adjust concurrency or override date
  python src/scraper_json.py --concurrency 3 --date 2026-12-25
  ```

- **Recompute dashboard assets without scraping:**

  ```bash
  python src/scraper_json.py --recompute-only
  ```

- **Backfill updated scoring across all historical dates:**

  ```bash
  python src/scraper_json.py --rescore-history
  ```

- **Validate target lists & manual analyst ratings:**

  ```bash
  python src/validate_data.py
  # Also validate master JSONL history and dashboard JSON exports:
  python src/validate_data.py --check-history
  ```

- **Run test suite:**

  ```bash
  pytest -v
  ```

- **Preview dashboard locally:**

  ```bash
  python -m http.server --directory web_dashboard 8000
  ```
  
  Then open `http://localhost:8000`.

## Updating Tickers & Analyst Ratings

1. **Add or edit tracked stocks** in the relevant `targets_<sector>.txt` file using `TICKER,https://www.nordnet.fi/osakkeet/kurssit/...` (one per line).
2. **Update analyst counts & scenario targets** in `Manual_Analyst_Ratings.xlsx` (`Ticker`, `Buy`, `Hold`, `Sell`, `Worst Case`, `Probable Case`, `Best Case` as percentage returns).
3. Run `python src/validate_data.py` to catch typos, missing/extra tickers, or inverted scenario bounds (`Worst Case > Probable Case > Best Case`).
4. Run `python src/scraper_json.py` (or wait for the next scheduled scrape) to merge updated Excel ratings into the new day's snapshot and refresh dashboard outputs (`--recompute-only` recomputes directly from `data/Stock_Analysis_Master.jsonl` without re-reading the Excel file).

## Scoring Methodology

- **Fundamental Value Score (`Total Value Score` / `Industry Value Score`):**
  Weighted percentile ranks across valuation, profitability, dividend yield, and Bayesian analyst consensus (using covered stocks `Total Analysts > 0` for priors):
  - Valuation (`58%`): Unified TTM-first `Earnings Yield %` (`22%`, using `100 / P/E` capped at `12.5%` / `P/E ≥ 8.0` floor, with EUR-guarded `EPS / Price` fallback for unprofitable stocks), `P/S` (`16%`), `P/B` (`14%`), optional `PEG` (`6%`)
  - Profitability & Yield (`26%`): `EBIT Margin %` (`18%`, exempt for `Finance` & `Real Estate`), `Osinkotuotto` (`8%`, capped at `12.0%` in scoring)
  - Analyst Sentiment (`16%`): Bayesian `Adjusted Analyst Rating` (`16%`)
  - Sector-relative metrics require at least `4` non-null peers in that sector, and a gentle `0.80–1.00×` completeness multiplier excludes optional `PEG` and N/A sector metrics from the completeness denominator.
- **Expected Upside & Risk Spread:**
  PERT weighted average `(Worst Case + 4 × Probable Case + Best Case) / 6` (falling back to `Probable Case` when bounds are blank), with `Risk Spread = |Best Case - Worst Case|`.
- **⭐ Composite Score (`0–100`):**
  Winsorized (5th–95th percentile) blend of `Total Value Score` (`35%`), `Industry Value Score` (`20%`), `Expected Upside` (`30%`), and inverted `Risk Spread` (`15%`). Missing optional analyst upside/risk components are softly imputed at `min(observed score, 45)`.
- **20-Day Momentum (`📈 Momentum Score`):**
  50/50 blend of the share of positive consecutive active trading-day transitions in `Current Price` and `⭐ Composite Score` over the last 20 active trading sessions (partial scrapes and market-closed holiday duplicates excluded, renormalized when one component has no observations).

## GitHub Actions Workflows

- **`Daily Nordnet Scraper`** (`.github/workflows/automate_scraper.yml`): Runs weekdays at `17:00 UTC` (`19:00 EET` / `20:00 EEST`), caches Playwright Chromium, validates targets/ratings, executes the scraper, verifies exported JSON/history (`--check-history`), writes a Markdown digest to `$GITHUB_STEP_SUMMARY`, and commits updated `data/Stock_Analysis_Master.jsonl` and `web_dashboard/data/*.json` back to `main`.
- **`Deploy Dashboard to GitHub Pages`** (`.github/workflows/deploy_pages.yml`): Publishes `web_dashboard/` whenever the daily scraper succeeds, when `web_dashboard/**` is pushed to `main`, or on manual dispatch.
- **`CI Checks`** (`.github/workflows/ci.yml`): Runs `pytest -v`, `python src/validate_data.py --check-history`, and `node --check web_dashboard/app.js` on pushes and pull requests.
