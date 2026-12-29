let masterData = [];
let currentFilteredData = [];
let historicalData = { dates: [], tickers: {} };
let ratingsUpdatedDate = null;
let currentSortKey = "⭐ Composite Score";
let isAscending = false;
let chartInstance = null;
let riskRewardChartInstance = null;
let trendChartInstance = null;
let activeModalTicker = null;
let activeTrendRange = "ALL";
let activeTrendMode = "score";
let activeSignals = new Set();
let activePreset = "overview";
let activeRiskAxis = "spread";
let watchlist = new Set();
let watchlistOnly = false;
let compareTickers = [];
let compareChartInstance = null;
let activeCompareRange = "ALL";
let activeCompareMode = "indexed";
let compositeBreakdownByTicker = new Map();
let activeView = "screener";
let btScoreKey = "composite";
let btHorizon = 20;
let btCadence = 20;
let btFullUniverseOnly = true;
let btPickFilter = "min5";
let btPickSortKey = "returnPct";
let btPickSortAsc = false;
let btEquityChartInstance = null;
let btQuintileChartInstance = null;
let btRollingIcChartInstance = null;
let btCachedPicks = [];
let watchlistMeta = {};
let showWatchlistPerf = true;
let paperPortfolio = { version: 1, initialCash: 10000, trades: [] };
let pfSide = "BUY";
let pfEquityChartInstance = null;
let latestSnapshotDate = null;
let pfFeedbackTimer = null;
let lastModalTrigger = null;
let activeTooltipTrigger = null;
let weeklyReportsState = { version: 1, updatedAt: null, reports: [] };
let activeWeeklyReportId = null;
let wbPriceFilter = "gainers";
let wbScoreFilter = "risers";
let wbSectorChartInstance = null;

const THEME_STORAGE_KEY = "nordnet-theme";
const COLUMNS_STORAGE_KEY = "nordnet-columns-v2";
const WATCHLIST_STORAGE_KEY = "nordnet-watchlist-v1";
const WATCHLIST_META_STORAGE_KEY = "nordnet-watchlist-meta-v1";
const WATCHLIST_PERF_STORAGE_KEY = "nordnet-watchlist-perf-v1";
const PORTFOLIO_STORAGE_KEY = "nordnet-paper-portfolio-v1";
const COMPARE_STORAGE_KEY = "nordnet-compare-v1";
const MAX_COMPARE_STOCKS = 4;
const COMPARE_COLORS = ["#3b82f6", "#10b981", "#f59e0b", "#ec4899"];
const SORT_KEY_MAP = {
  "Rank Change": "Rank Change Value",
  "7-Day Rank Change": "7-Day Rank Change Value",
  Consensus: "Adjusted Analyst Rating",
  Signals: "_signalScore",
};
const ASCENDING_DEFAULT_KEYS = new Set(["Current Rank", "Ticker", "Industry"]);

const NUMERIC_COLUMNS = new Set([
  "Current Rank",
  "Current Price",
  "Liikevaihto",
  "EBIT",
  "EBIT Margin %",
  "EPS",
  "Earnings Yield %",
  "Osinkotuotto",
  "P/E",
  "P/B",
  "PEG",
  "P/S",
  "Buy",
  "Hold",
  "Sell",
  "Total Analysts",
  "Worst Case",
  "Probable Case",
  "Best Case",
  "Expected Upside",
  "Risk Spread",
  "Total Value Score",
  "Industry Value Score",
  "Data Completeness %",
  "⭐ Composite Score",
  "Adjusted Analyst Rating",
  "Price ↑",
  "Price ↓",
  "Score ↑",
  "Score ↓",
  "📈 Momentum Score",
  "1M %",
  "3M %",
  "6M Range %",
  "20D Volatility",
  "Since Starred",
]);

const INDUSTRY_COLORS = {
  Consumer: "#3b82f6",
  Energy: "#f59e0b",
  Finance: "#10b981",
  Industrial: "#8b5cf6",
  Pharma: "#ec4899",
  "Real Estate": "#06b6d4",
  Tech: "#f97316",
};
const FALLBACK_COLORS = ["#6366f1", "#14b8a6", "#eab308", "#ef4444"];

function isFiniteNum(value) {
  return typeof value === "number" && !Number.isNaN(value) && Number.isFinite(value);
}

const SIGNAL_DEFS = [
  {
    id: "high_conviction",
    label: "High Conviction",
    shortLabel: "Conviction",
    tone: "positive",
    desc: "Composite ≥ 75, Expected Upside ≥ +15%, Risk Spread ≤ 35%, and ≥ 3 analysts.",
    test: (s) =>
      isFiniteNum(s["⭐ Composite Score"]) &&
      s["⭐ Composite Score"] >= 75 &&
      isFiniteNum(s["Expected Upside"]) &&
      s["Expected Upside"] >= 15 &&
      isFiniteNum(s["Risk Spread"]) &&
      s["Risk Spread"] <= 35 &&
      (s["Total Analysts"] ?? 0) >= 3,
  },
  {
    id: "deep_value",
    label: "Deep Value",
    shortLabel: "Deep Val",
    tone: "positive",
    desc: "Total Value Score ≥ 68 and trailing Earnings Yield ≥ 7.0%.",
    test: (s) =>
      isFiniteNum(s["Total Value Score"]) &&
      s["Total Value Score"] >= 68 &&
      isFiniteNum(s["Earnings Yield %"]) &&
      s["Earnings Yield %"] >= 7.0,
  },
  {
    id: "quality",
    label: "Quality Margin",
    shortLabel: "Quality",
    tone: "positive",
    desc: "EBIT Margin ≥ 12% (or Sector Value ≥ 70 for Finance & Real Estate) with Value Score ≥ 55.",
    test: (s) => {
      const val = s["Total Value Score"];
      if (!isFiniteNum(val) || val < 55) return false;
      const ind = s.Industry;
      if (ind === "Finance" || ind === "Real Estate") {
        return isFiniteNum(s["Industry Value Score"]) && s["Industry Value Score"] >= 70;
      }
      return isFiniteNum(s["EBIT Margin %"]) && s["EBIT Margin %"] >= 12;
    },
  },
  {
    id: "dividend",
    label: "Dividend Star",
    shortLabel: "Div Star",
    tone: "positive",
    desc: "Dividend Yield ≥ 5.5% backed by Earnings Yield ≥ 5.0%.",
    test: (s) =>
      isFiniteNum(s.Osinkotuotto) &&
      s.Osinkotuotto >= 5.5 &&
      isFiniteNum(s["Earnings Yield %"]) &&
      s["Earnings Yield %"] >= 5.0,
  },
  {
    id: "analyst_fav",
    label: "Analyst Fav",
    shortLabel: "Analyst Fav",
    tone: "positive",
    desc: "Bayesian Analyst Rating ≥ 4.00 / 5 with at least 4 covering analysts.",
    test: (s) =>
      isFiniteNum(s["Adjusted Analyst Rating"]) &&
      s["Adjusted Analyst Rating"] >= 4.0 &&
      (s["Total Analysts"] ?? 0) >= 4,
  },
  {
    id: "momentum",
    label: "Momentum",
    shortLabel: "Momentum",
    tone: "positive",
    desc: "20D Momentum Score ≥ 52 and 1M Price Return ≥ +5.0%.",
    test: (s) =>
      isFiniteNum(s["📈 Momentum Score"]) &&
      s["📈 Momentum Score"] >= 52 &&
      isFiniteNum(s["1M %"]) &&
      s["1M %"] >= 5.0,
  },
  {
    id: "rank_climber",
    label: "Rank Climber",
    shortLabel: "Climber",
    tone: "positive",
    desc: "Improved 5 or more overall rank spots over the last 7 calendar days.",
    test: (s) => isFiniteNum(s["7-Day Rank Change Value"]) && s["7-Day Rank Change Value"] >= 5,
  },
  {
    id: "near_low",
    label: "Value Dip",
    shortLabel: "6M Dip",
    tone: "neutral",
    desc: "Trading in the bottom 20% of its 6-month price range with Value Score ≥ 55.",
    test: (s) =>
      isFiniteNum(s["6M Range %"]) &&
      s["6M Range %"] <= 20 &&
      isFiniteNum(s["Total Value Score"]) &&
      s["Total Value Score"] >= 55,
  },
  {
    id: "thin_coverage",
    label: "Thin Coverage",
    shortLabel: "Thin Cov",
    tone: "caution",
    desc: "Covered by 0 or 1 analyst (caution: scenario estimates may lack consensus).",
    test: (s) => (s["Total Analysts"] ?? 0) <= 1,
  },
  {
    id: "high_risk",
    label: "High Risk",
    shortLabel: "High Risk",
    tone: "caution",
    desc: "Wide target Risk Spread (≥ 60%), high 20D Volatility (≥ 65%), or negative Earnings Yield.",
    test: (s) =>
      (isFiniteNum(s["Risk Spread"]) && s["Risk Spread"] >= 60) ||
      (isFiniteNum(s["20D Volatility"]) && s["20D Volatility"] >= 65) ||
      (isFiniteNum(s["Earnings Yield %"]) && s["Earnings Yield %"] < 0),
  },
];

const SIGNAL_BY_ID = Object.fromEntries(SIGNAL_DEFS.map((sig) => [sig.id, sig]));

const METRIC_META = {
  // Dashboard UI Panels & KPIs
  filter_signals: {
    label: "Signal Filters",
    desc: "Click signal pills to filter the screener (multiple selections require ALL chosen signals). Counts reflect matches inside your current search and sector.",
    uiOnly: true,
  },
  kpi_total: {
    label: "Total Assets",
    desc: "Count of tracked Nasdaq Helsinki stocks matching your current search and sector filters.",
    uiOnly: true,
  },
  kpi_sector: {
    label: "Top Sector",
    desc: "Industry with the highest average Composite Score among filtered sectors with at least 2 stocks.",
    uiOnly: true,
  },
  kpi_score: {
    label: "Average Composite Score",
    desc: "Mean Composite Score (0–100) across the currently filtered stocks.",
    uiOnly: true,
  },
  kpi_upside: {
    label: "Median Expected Upside",
    desc: "Median analyst PERT expected upside across covered stocks in the current filter. Median avoids skew from extreme penny-stock targets.",
    uiOnly: true,
  },
  chart_top: {
    label: "Top Opportunities",
    desc: "Top 10 stocks in the current filter by Composite Score. Left axis plots 0–100 scores and Analyst Rating (scaled ×20); right axis plots Expected Upside %.",
    uiOnly: true,
  },
  chart_risk_reward: {
    label: "Risk vs. Reward Landscape",
    desc: "Compares analyst scenario spread (X) against PERT expected upside (Y). Ideal candidates cluster toward the upper-left (high upside, tight analyst consensus). Extreme 2× IQR outliers on either axis can be toggled.",
    uiOnly: true,
  },
  table_screener: {
    label: "Screener Matrix",
    desc: "Full quantitative screener with sticky Rank & Ticker columns. Click any column header to sort, or click any stock row to inspect its multi-month history.",
    uiOnly: true,
  },
  bt_ic: {
    label: "Mean Rank IC",
    desc: "Average cross-sectional Spearman rank correlation between model score and subsequent forward return across rolling windows (+0.05 to +0.15 is meaningful positive signal).",
    uiOnly: true,
  },
  bt_spread: {
    label: "Top 10 vs. Bottom 10 Spread",
    desc: "Average forward return gap between the highest-scoring 10 stocks and lowest-scoring 10 stocks over the chosen horizon.",
    uiOnly: true,
  },
  bt_strategy: {
    label: "Top 10 Strategy vs. Market",
    desc: "Cumulative return difference between the periodically rebalanced Top 10 portfolio and the equal-weight tracked market.",
    uiOnly: true,
  },
  bt_hitrate: {
    label: "Beat Bottom 10 Rate",
    desc: "Percentage of rolling forward windows where Top 10 picks outperformed Bottom 10 picks (with Beat-Market rate shown underneath).",
    uiOnly: true,
  },
  bt_equity: {
    label: "Simulated Rebalanced Portfolios",
    desc: "Tracks €10,000 invested with zero look-ahead across equal-weight Top 10, Top 20, All Tracked Market, and Bottom 10 baskets rebalanced at each interval.",
    uiOnly: true,
  },
  bt_quintile: {
    label: "Score Quintile Returns",
    desc: "Splits the universe on each date into 5 equal buckets (Q1 lowest score to Q5 highest score) and plots average forward return.",
    uiOnly: true,
  },
  bt_rolling_ic: {
    label: "Rolling Rank IC",
    desc: "Chronological Spearman rank correlation across every starting date with sufficient forward history; green bars indicate positive predictive ordering.",
    uiOnly: true,
  },
  bt_picks: {
    label: "Top-10 Pick Report Card",
    desc: "Follows every stock from the first active date it entered the Top 10 through its latest price, compared against an equal-weight market return over the exact same dates.",
    uiOnly: true,
  },
  pf_desk: {
    label: "Paper Trading Desk",
    desc: "Place virtual buys or sells at today's or any past active trading date's price. All trades persist in your browser's localStorage and can be exported/imported as JSON.",
    uiOnly: true,
  },
  pf_equity: {
    label: "Total Portfolio Equity",
    desc: "Current market value of open holdings plus remaining virtual cash.",
    uiOnly: true,
  },
  pf_pnl: {
    label: "Total P&L",
    desc: "Combined unrealized and realized price-only profit/loss relative to your starting virtual capital.",
    uiOnly: true,
  },
  pf_alpha: {
    label: "Active Return vs. Market",
    desc: "Portfolio cumulative percentage return minus an equal-weight OMXH portfolio started on your first trade date.",
    uiOnly: true,
  },
  pf_positions: {
    label: "Open Positions",
    desc: "Number of open stock holdings and how many are currently in positive territory.",
    uiOnly: true,
  },
  pf_curve: {
    label: "Portfolio Equity Curve",
    desc: "Daily mark-to-market equity from your first trade date through the latest snapshot compared against equal-weight OMXH.",
    uiOnly: true,
  },
  wb_market: {
    label: "Equal-Weight Market",
    desc: "Average price change across all tracked stocks with valid prices at both ends of the edition window, plus median return.",
    uiOnly: true,
  },
  wb_breadth: {
    label: "Market Breadth",
    desc: "Count of tracked stocks that advanced, declined, or finished flat over the edition window.",
    uiOnly: true,
  },
  wb_sector: {
    label: "Leading Sector",
    desc: "Tracked sector with the highest equal-weight average price change during the edition window.",
    uiOnly: true,
  },
  wb_leader: {
    label: "#1 Ranked Stock",
    desc: "Highest-scoring stock by Composite Score at the end of the edition window. Click to open its tear-sheet.",
    uiOnly: true,
  },
  wb_sector_chart: {
    label: "Sector Weekly Performance",
    desc: "Horizontal bar chart comparing average equal-weight price returns across the 7 tracked Nasdaq Helsinki sectors.",
    uiOnly: true,
  },
  wb_movers: {
    label: "Weekly Price Movers",
    desc: "Top 5 price gainers and bottom 5 decliners over the edition window, paired with current Composite Score, Rank, and context.",
    uiOnly: true,
  },
  wb_scores: {
    label: "Composite Score & Rank Movers",
    desc: "Largest quantitative Composite Score increases and decreases between the start and end of the edition window, highlighting rank shifts and key drivers.",
    uiOnly: true,
  },
  wb_watch: {
    label: "Finnish Market & IPO Watch",
    desc: "Curated updates on recent Nasdaq Helsinki and First North Finland IPOs, notable listings, and exchange transfers.",
    uiOnly: true,
  },

  // Screener Columns & Underlying Metrics
  "Current Rank": {
    label: "#",
    desc: "Overall daily quantitative rank sorted by Composite Score, then Value Score, then Ticker.",
  },
  "Rank Change": {
    label: "1D Δ",
    desc: "Rank change versus the previous active trading date.",
  },
  "7-Day Rank Change": {
    label: "7D Δ",
    desc: "Rank change versus the closest active trading date at least 7 calendar days ago.",
  },
  Ticker: {
    label: "Ticker",
    desc: "Nasdaq Helsinki stock ticker symbol. Click to open full historical trend.",
  },
  Industry: {
    label: "Sector",
    desc: "Sector classification used for peer-relative Industry Value scoring.",
  },
  "Current Price": {
    label: "Price",
    desc: "Latest scraped share price in EUR from Nordnet.",
  },
  "⭐ Composite Score": {
    label: "Composite",
    desc: "Master 0–100 ranking blending Total Value (35%), Sector Value (20%), Expected Upside (30%), and inverted Risk Spread (15%).",
    formula: "Winsorized 5–95th pct; missing upside/risk at min(obs, 45)",
  },
  "Total Value Score": {
    label: "Value Score",
    desc: "Market-wide fundamental percentile score across TTM earnings yield, P/S, P/B, optional PEG, EBIT margin (excl. Finance/Real Estate), dividend yield, and analyst sentiment.",
    formula: "Raw percentile × (0.80 + 0.20 × core completeness)",
  },
  "Industry Value Score": {
    label: "Sector Value",
    desc: "Peer-relative fundamental percentile score computed strictly within each stock's sector (requires ≥4 sector peers per metric).",
  },
  "Expected Upside": {
    label: "Exp. Upside",
    desc: "PERT probability-weighted analyst target return percentage.",
    formula: "(Worst + 4 × Probable + Best) / 6 (fallback: Probable)",
  },
  "Risk Spread": {
    label: "Risk Spread",
    desc: "Difference between Best Case and Worst Case analyst target returns (percentage points). Lower spread signals tighter analyst agreement.",
    formula: "|Best Case − Worst Case|",
  },
  "📈 Momentum Score": {
    label: "Momentum (20d)",
    desc: "Share of positive consecutive active trading-day transitions in Price (50%) and Composite Score (50%) over the last 20 active sessions.",
  },
  "Adjusted Analyst Rating": {
    label: "Analyst Rating",
    desc: "Bayesian-adjusted 1–5 consensus rating pulling small-sample ratings toward the market average across covered stocks.",
    formula: "(C × m + v × R) / (C + v)",
  },
  "Total Analysts": {
    label: "Analysts",
    desc: "Total number of Buy, Hold, and Sell analyst ratings tracked.",
  },
  Osinkotuotto: {
    label: "Div. Yield",
    desc: "Trailing/indicated dividend yield percentage reported on Nordnet (capped at 12.0% in scoring to limit distress-yield distortion).",
  },
  "Osinko/osake": {
    label: "Div / Share",
    desc: "Annual dividend per share in reporting currency (EUR, or SEK for Swedish dual-listed stocks).",
  },
  Liikevaihto: {
    label: "Revenue",
    desc: "Annual company revenue (Liikevaihto) formatted in compact reporting currency (EUR or SEK).",
  },
  EBIT: {
    label: "EBIT",
    desc: "Operating profit (Earnings Before Interest and Taxes) in compact reporting currency (EUR or SEK).",
  },
  "EBIT Margin %": {
    label: "EBIT Margin",
    desc: "Operating profit margin measuring scale-independent profitability (excluded from scoring for Finance & Real Estate, where IFRS EBIT is non-comparable).",
    formula: "(EBIT / Revenue) × 100",
  },
  EPS: {
    label: "EPS",
    desc: "Earnings per share in reporting currency (EUR, or SEK for Swedish dual-listed stocks).",
  },
  "Earnings Yield %": {
    label: "Earnings Yield",
    desc: "Unified trailing earnings yield using live TTM 100/P/E (capped at 12.5% in scoring), falling back to EUR FY EPS/Price when P/E is unavailable.",
    formula: "100 / P/E (TTM primary) · capped at 12.5%",
  },
  "P/E": {
    label: "P/E",
    desc: "Price-to-Earnings ratio (shown for reference; scored via unified TTM Earnings Yield % with a P/E ≥ 8.0 floor / 12.5% cap).",
  },
  "P/S": {
    label: "P/S",
    desc: "Price-to-Sales ratio (lower is cheaper).",
  },
  "P/B": {
    label: "P/B",
    desc: "Price-to-Book ratio (lower is cheaper).",
  },
  PEG: {
    label: "PEG",
    desc: "Price/Earnings-to-Growth ratio (6% optional weight; excluded from completeness penalty so sparse small-cap coverage is not penalized).",
  },
  Buy: {
    label: "Buy",
    desc: "Number of analyst Buy ratings.",
  },
  Hold: {
    label: "Hold",
    desc: "Number of analyst Hold ratings.",
  },
  Sell: {
    label: "Sell",
    desc: "Number of analyst Sell ratings.",
  },
  "Worst Case": {
    label: "Worst Case",
    desc: "Lowest analyst target return percentage.",
  },
  "Probable Case": {
    label: "Probable Case",
    desc: "Consensus/median analyst target return percentage.",
  },
  "Best Case": {
    label: "Best Case",
    desc: "Highest analyst target return percentage.",
  },
  "Price ↑": {
    label: "Price ↑ (20d)",
    desc: "Count of upward price transitions in the last 20 trading periods.",
  },
  "Price ↓": {
    label: "Price ↓ (20d)",
    desc: "Count of downward price transitions in the last 20 trading periods.",
  },
  "Score ↑": {
    label: "Score ↑ (20d)",
    desc: "Count of upward Composite Score transitions in the last 20 trading periods.",
  },
  "Score ↓": {
    label: "Score ↓ (20d)",
    desc: "Count of downward Composite Score transitions in the last 20 trading periods.",
  },
  "Data Completeness %": {
    label: "Data Coverage",
    desc: "Share of core applicable Value Score weight populated by non-missing metrics (excludes optional PEG and N/A sector metrics; drives gentle 0.80–1.00× factor).",
  },
  Consensus: {
    label: "Consensus",
    desc: "Bayesian-adjusted 1–5 analyst rating paired with Buy · Hold · Sell counts and total analysts. Thin 1-analyst coverage shows ⚠.",
  },
  Signals: {
    label: "Signals",
    desc: "Quantitative rule tags summarizing conviction, valuation, profitability, dividend quality, momentum, or risk flags. Click any tag to filter.",
  },
  "1M %": {
    label: "1M %",
    desc: "Trailing 30-calendar-day price return measured between active trading sessions.",
  },
  "3M %": {
    label: "3M %",
    desc: "Trailing 90-calendar-day price return measured between active trading sessions.",
  },
  "6M Range %": {
    label: "6M Range",
    desc: "Current share price position inside its 180-calendar-day trading range (0% = 6M low, 100% = 6M high).",
  },
  "20D Volatility": {
    label: "20D Vol",
    desc: "Annualized volatility estimated from the sample standard deviation of the last 20 active daily returns (× √252).",
  },
  "Since Starred": {
    label: "Since Starred",
    desc: "Theoretical price-only return since you added this stock to your browser Watchlist.",
  },
  "Omistajia Nordnetissä*": {
    label: "Nordnet Owners",
    desc: "Number of Nordnet shareholders holding the stock.",
  },
};

SIGNAL_DEFS.forEach((sig) => {
  METRIC_META[`sig_${sig.id}`] = {
    label: sig.label,
    desc: sig.desc,
    uiOnly: true,
  };
});

function getMetricLabel(key) {
  return METRIC_META[key]?.label || key;
}

// --- DYNAMIC COLUMN & PRESET STATE ---
let allColumns = [];
let visibleColumns = [];
const hiddenForever = [
  "Date",
  "Rank Change Value",
  "7-Day Rank Change Value",
  "Analyst Rating",
  "Omistajia Nordnetissä*",
  "Osinko/osake",
  "Previous Rank",
  "Reporting Currency",
  "_signals",
  "_signalScore",
  "_low6m",
  "_high6m",
  "_payoutRatio",
];

const COLUMN_PRESETS = {
  overview: [
    "Current Rank",
    "Rank Change",
    "7-Day Rank Change",
    "Ticker",
    "Industry",
    "Current Price",
    "Signals",
    "Consensus",
    "Total Value Score",
    "Expected Upside",
    "1M %",
    "📈 Momentum Score",
    "⭐ Composite Score",
  ],
  valuation: [
    "Current Rank",
    "Ticker",
    "Industry",
    "Current Price",
    "Total Value Score",
    "Industry Value Score",
    "Earnings Yield %",
    "P/E",
    "P/S",
    "P/B",
    "PEG",
    "EBIT Margin %",
    "Osinkotuotto",
    "Data Completeness %",
    "⭐ Composite Score",
  ],
  analysts: [
    "Current Rank",
    "Ticker",
    "Industry",
    "Current Price",
    "Consensus",
    "Total Analysts",
    "Buy",
    "Hold",
    "Sell",
    "Worst Case",
    "Probable Case",
    "Best Case",
    "Expected Upside",
    "Risk Spread",
    "⭐ Composite Score",
  ],
  momentum: [
    "Current Rank",
    "Rank Change",
    "7-Day Rank Change",
    "Ticker",
    "Industry",
    "Current Price",
    "1M %",
    "3M %",
    "6M Range %",
    "20D Volatility",
    "Price ↑",
    "Price ↓",
    "Score ↑",
    "Score ↓",
    "📈 Momentum Score",
    "⭐ Composite Score",
  ],
  all: null,
};

const COLUMN_CATEGORIES = [
  {
    name: "Core & Ranking",
    cols: [
      "Current Rank",
      "Rank Change",
      "7-Day Rank Change",
      "Ticker",
      "Industry",
      "Current Price",
      "Signals",
      "⭐ Composite Score",
      "Data Completeness %",
    ],
  },
  {
    name: "Valuation & Fundamentals",
    cols: [
      "Total Value Score",
      "Industry Value Score",
      "Earnings Yield %",
      "P/E",
      "P/S",
      "P/B",
      "PEG",
      "EBIT Margin %",
      "Osinkotuotto",
      "Liikevaihto",
      "EBIT",
      "EPS",
    ],
  },
  {
    name: "Analyst Consensus",
    cols: [
      "Consensus",
      "Adjusted Analyst Rating",
      "Total Analysts",
      "Buy",
      "Hold",
      "Sell",
      "Worst Case",
      "Probable Case",
      "Best Case",
      "Expected Upside",
      "Risk Spread",
    ],
  },
  {
    name: "Momentum & History",
    cols: [
      "1M %",
      "3M %",
      "6M Range %",
      "20D Volatility",
      "Since Starred",
      "📈 Momentum Score",
      "Price ↑",
      "Price ↓",
      "Score ↑",
      "Score ↓",
    ],
  },
];

const root = document.documentElement;
const themeToggle = document.getElementById("theme-toggle");

function getInitialTheme() {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === "dark" || saved === "light") {
      return saved;
    }
  } catch {
    // Ignore storage errors
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}

let currentTheme = getInitialTheme();

function applyTheme(theme) {
  currentTheme = theme;
  root.setAttribute("data-theme", theme);
  if (themeToggle) {
    const nextLabel =
      theme === "dark" ? "Switch to light mode" : "Switch to dark mode";
    themeToggle.setAttribute("aria-label", nextLabel);
    themeToggle.setAttribute("title", nextLabel);
  }
}

applyTheme(currentTheme);

if (themeToggle) {
  themeToggle.addEventListener("click", () => {
    const nextTheme = currentTheme === "dark" ? "light" : "dark";
    applyTheme(nextTheme);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, nextTheme);
    } catch {
      // Ignore storage errors
    }

    if (masterData.length) {
      updateChart(currentFilteredData);
      updateRiskRewardChart(currentFilteredData);
    }
    if (activeModalTicker) {
      openTrendModal(activeModalTicker);
    }
    const compareModal = document.getElementById("compareModal");
    if (compareModal && !compareModal.classList.contains("hidden")) {
      renderCompareChart();
    }
    if (activeView === "backtest" && masterData.length) {
      renderBacktestView();
    }
    if (activeView === "portfolio" && masterData.length) {
      renderPortfolioView();
    }
    if (activeView === "weekly") {
      renderWeeklyView();
    }
  });
}

function getThemeColor(name) {
  return getComputedStyle(document.documentElement)
    .getPropertyValue(name)
    .trim();
}

function getTooltipConfig() {
  return {
    backgroundColor: getThemeColor("--tooltip-bg") || "#0f172a",
    titleColor: getThemeColor("--tooltip-text") || "#f8fafc",
    bodyColor: getThemeColor("--tooltip-muted") || "#cbd5e1",
    borderColor: getThemeColor("--tooltip-border") || "#334155",
    borderWidth: 1,
    cornerRadius: 6,
    padding: 10,
  };
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

// --- NUMBER & DELTA FORMATTERS ---
function formatRankDelta(delta) {
  if (typeof delta !== "number" || Number.isNaN(delta) || delta === 0) {
    return "-";
  }
  return delta > 0 ? `↑ ${Math.round(delta)}` : `↓ ${Math.round(Math.abs(delta))}`;
}

function formatCompactCurrency(val, currency = "EUR") {
  const abs = Math.abs(val);
  const sign = val < 0 ? "-" : "";
  const isEur = !currency || currency === "EUR";
  const prefix = isEur ? `${sign}€` : sign;
  const suffix = isEur ? "" : ` ${currency}`;
  if (abs >= 1e9) return `${prefix}${(abs / 1e9).toFixed(2)}B${suffix}`;
  if (abs >= 1e6) return `${prefix}${(abs / 1e6).toFixed(1)}M${suffix}`;
  if (abs >= 1e3) return `${prefix}${(abs / 1e3).toFixed(0)}K${suffix}`;
  return `${prefix}${abs.toFixed(0)}${suffix}`;
}

function formatPrice(val) {
  const abs = Math.abs(val);
  if (abs === 0) return "€0.00";
  if (abs >= 1) return `€${val.toFixed(2)}`;
  if (abs >= 0.1) return `€${val.toFixed(3)}`;
  return `€${val.toFixed(4)}`;
}

function formatPercent(val, decimals = 1, signed = false) {
  const prefix = signed && val > 0 ? "+" : "";
  return `${prefix}${val.toFixed(decimals)}%`;
}

function computeMedian(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 0) {
    return (sorted[mid - 1] + sorted[mid]) / 2;
  }
  return sorted[mid];
}

function formatCellValue(header, value, stock = null) {
  if (value === null || value === undefined) return "-";
  if (typeof value !== "number") return String(value);
  if (Number.isNaN(value)) return "-";

  const reportingCurrency = stock?.["Reporting Currency"] || "EUR";

  if (header === "Liikevaihto" || header === "EBIT") {
    return formatCompactCurrency(value, reportingCurrency);
  }
  if (header === "EPS") {
    return reportingCurrency !== "EUR"
      ? `${value.toFixed(2)} ${reportingCurrency}`
      : value.toFixed(2);
  }
  if (header === "Current Price") {
    return formatPrice(value);
  }
  if (header === "Data Completeness %" || header === "6M Range %") {
    return formatPercent(value, 0);
  }
  if (header === "Expected Upside" || header === "1M %" || header === "3M %" || header === "Since Starred") {
    return formatPercent(value, 1, true);
  }
  if (
    header === "Osinkotuotto" ||
    header === "EBIT Margin %" ||
    header === "Earnings Yield %" ||
    header === "Worst Case" ||
    header === "Probable Case" ||
    header === "Best Case" ||
    header === "Risk Spread" ||
    header === "20D Volatility"
  ) {
    return formatPercent(value, 1);
  }
  if (header === "Adjusted Analyst Rating") {
    return `${value.toFixed(2)} / 5`;
  }
  if (
    header === "Current Rank" ||
    header === "Total Analysts" ||
    header === "Buy" ||
    header === "Hold" ||
    header === "Sell" ||
    header === "Price ↑" ||
    header === "Price ↓" ||
    header === "Score ↑" ||
    header === "Score ↓"
  ) {
    return String(Math.round(value));
  }
  if (header === "⭐ Composite Score" || header === "📈 Momentum Score") {
    return value.toFixed(1);
  }
  if (
    header === "Total Value Score" ||
    header === "Industry Value Score" ||
    header === "P/E" ||
    header === "P/B" ||
    header === "PEG" ||
    header === "P/S"
  ) {
    return value.toFixed(2);
  }
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

// --- FLOATING TOOLTIP PORTAL ---
const floatingTooltip = document.getElementById("floatingTooltip");
const TOOLTIP_TRIGGER_SELECTOR = "[data-tooltip-key], [data-tooltip-desc]";

function showTooltipFor(trigger) {
  if (!floatingTooltip || !trigger) return;
  let title = "";
  let desc = "";
  let formula = "";

  const key = trigger.dataset.tooltipKey;
  if (key && METRIC_META[key]) {
    title = METRIC_META[key].label;
    desc = METRIC_META[key].desc;
    formula = METRIC_META[key].formula || "";
  } else if (trigger.dataset.tooltipDesc) {
    title = trigger.dataset.tooltipTitle || "Details";
    desc = trigger.dataset.tooltipDesc;
  } else {
    return;
  }

  activeTooltipTrigger = trigger;
  const formulaHtml = formula
    ? `<div class="floating-tooltip__formula">${escapeHtml(formula)}</div>`
    : "";
  floatingTooltip.innerHTML = `
    <div class="floating-tooltip__title">${escapeHtml(title)}</div>
    <div class="floating-tooltip__desc">${escapeHtml(desc)}</div>
    ${formulaHtml}
  `;
  floatingTooltip.classList.remove("hidden");

  const rect = trigger.getBoundingClientRect();
  const tipRect = floatingTooltip.getBoundingClientRect();
  const margin = 8;

  let top = rect.bottom + margin;
  if (top + tipRect.height > window.innerHeight - margin) {
    top = Math.max(margin, rect.top - tipRect.height - margin);
  }
  let left = rect.left + rect.width / 2 - tipRect.width / 2;
  left = Math.max(
    margin,
    Math.min(left, window.innerWidth - tipRect.width - margin),
  );

  floatingTooltip.style.top = `${top}px`;
  floatingTooltip.style.left = `${left}px`;
}

function hideTooltip() {
  if (!floatingTooltip) return;
  floatingTooltip.classList.add("hidden");
  activeTooltipTrigger = null;
}

document.addEventListener("mouseover", (e) => {
  const trigger = e.target.closest(TOOLTIP_TRIGGER_SELECTOR);
  if (trigger) showTooltipFor(trigger);
});

document.addEventListener("mouseout", (e) => {
  const trigger = e.target.closest(TOOLTIP_TRIGGER_SELECTOR);
  if (trigger && trigger === activeTooltipTrigger) {
    hideTooltip();
  }
});

document.addEventListener("focusin", (e) => {
  const trigger = e.target.closest(TOOLTIP_TRIGGER_SELECTOR);
  if (trigger) showTooltipFor(trigger);
});

document.addEventListener("focusout", (e) => {
  const trigger = e.target.closest(TOOLTIP_TRIGGER_SELECTOR);
  if (trigger && trigger === activeTooltipTrigger) {
    hideTooltip();
  }
});

document.addEventListener("click", (e) => {
  const btn = e.target.closest(".info-btn[data-tooltip-key]");
  if (btn) {
    e.stopPropagation();
    if (
      activeTooltipTrigger === btn &&
      !floatingTooltip.classList.contains("hidden")
    ) {
      hideTooltip();
    } else {
      showTooltipFor(btn);
    }
    return;
  }
  if (activeTooltipTrigger) {
    hideTooltip();
  }
});

window.addEventListener("scroll", hideTooltip, true);
window.addEventListener("resize", hideTooltip);

// --- UNIFIED MODAL LIFECYCLE ---
function lockBodyScroll() {
  document.body.style.overflow = "hidden";
}

function syncBodyScroll() {
  const trendOpen = !document
    .getElementById("trendModal")
    .classList.contains("hidden");
  const glossaryOpen = !document
    .getElementById("methodologyModal")
    .classList.contains("hidden");
  const compareOpen = !document
    .getElementById("compareModal")
    ?.classList.contains("hidden");
  const guideOpen = !document
    .getElementById("backtestGuideModal")
    ?.classList.contains("hidden");
  if (!trendOpen && !glossaryOpen && !compareOpen && !guideOpen) {
    document.body.style.overflow = "";
  }
}

function restoreFocus(el) {
  if (el && document.contains(el) && typeof el.focus === "function") {
    el.focus();
  }
}

// --- COLUMN PRESETS & PERSISTENCE ---
function ensureTickerIncluded(cols) {
  const next = [...cols];
  if (allColumns.includes("Ticker") && !next.includes("Ticker")) {
    next.push("Ticker");
  }
  return next.sort((a, b) => allColumns.indexOf(a) - allColumns.indexOf(b));
}

function getPresetColumns(presetName) {
  if (presetName === "all") {
    return [...allColumns];
  }
  const presetCols = COLUMN_PRESETS[presetName] || COLUMN_PRESETS.overview;
  return ensureTickerIncluded(presetCols.filter((col) => allColumns.includes(col)));
}

function getDefaultVisibleColumns() {
  return getPresetColumns("overview");
}

function updatePresetButtonsUI() {
  document
    .querySelectorAll("#columnPresetControls button[data-preset]")
    .forEach((btn) => {
      btn.classList.toggle(
        "segmented-btn--active",
        btn.dataset.preset === activePreset,
      );
    });
}

function applyColumnPreset(presetName) {
  if (!Object.prototype.hasOwnProperty.call(COLUMN_PRESETS, presetName)) {
    return;
  }
  activePreset = presetName;
  visibleColumns = getPresetColumns(presetName);
  updatePresetButtonsUI();
  saveVisibleColumns();
  buildColumnToggles();
  sortAndRenderTable();
}

function loadVisibleColumns() {
  let restored = null;
  let restoredPreset = "overview";
  try {
    const raw = localStorage.getItem(COLUMNS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && Array.isArray(parsed.columns)) {
        const savedSet = new Set(parsed.columns);
        const filtered = allColumns.filter((col) => savedSet.has(col));
        if (filtered.length > 0) {
          restored = ensureTickerIncluded(filtered);
          restoredPreset =
            typeof parsed.preset === "string" &&
            Object.prototype.hasOwnProperty.call(COLUMN_PRESETS, parsed.preset)
              ? parsed.preset
              : null;
        }
      }
    }
  } catch {
    // Ignore storage errors
  }

  if (restored) {
    activePreset = restoredPreset;
    return restored;
  }
  activePreset = "overview";
  return getDefaultVisibleColumns();
}

function saveVisibleColumns() {
  try {
    localStorage.setItem(
      COLUMNS_STORAGE_KEY,
      JSON.stringify({ preset: activePreset, columns: visibleColumns }),
    );
  } catch {
    // Ignore storage errors
  }
}

function updateColumnsButtonLabel() {
  const btn = document.getElementById("toggleColumnsDrawerBtn");
  const drawer = document.getElementById("columnsDrawer");
  if (!btn || !drawer) return;
  const isOpen = !drawer.classList.contains("hidden");
  btn.setAttribute("aria-expanded", String(isOpen));
  btn.textContent = `Columns (${visibleColumns.length}/${allColumns.length}) ${isOpen ? "▴" : "▾"}`;
}

// --- DERIVED HISTORICAL METRICS & RATINGS STALENESS ---
function computeDerivedHistoryMetrics(ticker) {
  const fullSeries = getTickerSeries(ticker);
  const pts = fullSeries.filter(
    (pt) => pt.date && isFiniteNum(pt.price) && pt.price > 0,
  );
  if (!pts.length) {
    return {
      "1M %": null,
      "3M %": null,
      "6M Range %": null,
      "20D Volatility": null,
    };
  }

  const latestPt = pts[pts.length - 1];

  const pctSinceDays = (days) => {
    const dt = new Date(`${latestPt.date}T00:00:00Z`);
    dt.setUTCDate(dt.getUTCDate() - days);
    const cutoff = dt.toISOString().slice(0, 10);
    let basePt = null;
    for (let i = pts.length - 1; i >= 0; i--) {
      if (pts[i].date <= cutoff) {
        basePt = pts[i];
        break;
      }
    }
    if (!basePt || basePt.price <= 0) return null;
    return Number((((latestPt.price - basePt.price) / basePt.price) * 100).toFixed(1));
  };

  const dt6 = new Date(`${latestPt.date}T00:00:00Z`);
  dt6.setUTCDate(dt6.getUTCDate() - 180);
  const cutoff6 = dt6.toISOString().slice(0, 10);
  const pts6 = pts.filter((pt) => pt.date >= cutoff6);
  let range6m = null;
  let low6m = null;
  let high6m = null;
  if (pts6.length >= 5) {
    let lo = Infinity;
    let hi = -Infinity;
    for (const pt of pts6) {
      if (pt.price < lo) lo = pt.price;
      if (pt.price > hi) hi = pt.price;
    }
    low6m = lo;
    high6m = hi;
    range6m = hi > lo ? Math.round(((latestPt.price - lo) / (hi - lo)) * 100) : 50;
  }

  const recent = pts.slice(-21);
  let vol20d = null;
  if (recent.length >= 10) {
    const rets = [];
    for (let i = 1; i < recent.length; i++) {
      rets.push((recent[i].price - recent[i - 1].price) / recent[i - 1].price);
    }
    const mean = rets.reduce((acc, r) => acc + r, 0) / rets.length;
    const variance =
      rets.reduce((acc, r) => acc + (r - mean) ** 2, 0) / (rets.length - 1);
    vol20d = Number((Math.sqrt(variance) * Math.sqrt(252) * 100).toFixed(1));
  }

  return {
    "1M %": pctSinceDays(30),
    "3M %": pctSinceDays(90),
    "6M Range %": range6m,
    "20D Volatility": vol20d,
    _low6m: low6m,
    _high6m: high6m,
  };
}

// --- COMPOSITE BREAKDOWN, WATCHLIST & COMPARISON ---
const COMPOSITE_PILLARS = [
  { key: "Total Value Score", label: "Total Value Score", weight: 0.35, invert: false },
  { key: "Industry Value Score", label: "Sector Value Score", weight: 0.20, invert: false },
  { key: "Expected Upside", label: "PERT Exp. Upside", weight: 0.30, invert: false },
  { key: "Risk Spread", label: "Risk Spread (inv.)", weight: 0.15, invert: true },
];

function computeCompositeBreakdownMap(stocks, missingPrior = 45.0) {
  const result = new Map();
  if (!Array.isArray(stocks) || !stocks.length) return result;

  const boundsByKey = {};
  COMPOSITE_PILLARS.forEach(({ key }) => {
    const vals = stocks
      .map((s) => s[key])
      .filter((v) => isFiniteNum(v))
      .sort((a, b) => a - b);
    if (!vals.length) {
      boundsByKey[key] = null;
    } else {
      boundsByKey[key] = {
        lo: quantileSorted(vals, 0.05),
        hi: quantileSorted(vals, 0.95),
      };
    }
  });

  stocks.forEach((stock) => {
    let obsSum = 0;
    let obsWeight = 0;
    let totalDefinedWeight = 0;

    const norms = COMPOSITE_PILLARS.map((pillar) => {
      const raw = stock[pillar.key];
      const bounds = boundsByKey[pillar.key];
      if (!bounds) {
        return { pillar, raw: isFiniteNum(raw) ? raw : null, norm: null, defined: false };
      }
      totalDefinedWeight += pillar.weight;
      if (!isFiniteNum(raw)) {
        return { pillar, raw: null, norm: null, defined: true };
      }
      let norm;
      if (bounds.hi === bounds.lo) {
        norm = 50.0;
      } else {
        const clipped = Math.max(bounds.lo, Math.min(bounds.hi, raw));
        const scaled = ((clipped - bounds.lo) / (bounds.hi - bounds.lo)) * 100.0;
        norm = pillar.invert ? 100.0 - scaled : scaled;
      }
      obsSum += norm * pillar.weight;
      obsWeight += pillar.weight;
      return { pillar, raw, norm, defined: true };
    });

    const obsAvg = obsWeight > 0 ? obsSum / obsWeight : null;
    const fallback = obsAvg !== null ? Math.min(obsAvg, missingPrior) : null;

    let filledSum = 0;
    const items = norms
      .filter((entry) => entry.defined)
      .map(({ pillar, raw, norm }) => {
        const imputed = norm === null && fallback !== null;
        const effective = norm !== null ? norm : fallback;
        const contribution =
          effective !== null && totalDefinedWeight > 0
            ? (effective * pillar.weight) / totalDefinedWeight
            : null;
        if (effective !== null) {
          filledSum += effective * pillar.weight;
        }
        return {
          key: pillar.key,
          label: pillar.label,
          weight: pillar.weight,
          raw,
          norm,
          effective,
          contribution,
          imputed,
        };
      });

    const total =
      obsWeight > 0 && totalDefinedWeight > 0
        ? Number((filledSum / totalDefinedWeight).toFixed(1))
        : null;

    result.set(stock.Ticker, { total, fallback, items });
  });

  return result;
}

function loadWatchlist(validTickers) {
  const next = new Set();
  try {
    const raw = localStorage.getItem(WATCHLIST_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        parsed.forEach((t) => {
          if (typeof t === "string" && validTickers.has(t)) next.add(t);
        });
      }
    }
  } catch {
    // Ignore storage errors
  }
  return next;
}

function saveWatchlist() {
  try {
    localStorage.setItem(WATCHLIST_STORAGE_KEY, JSON.stringify([...watchlist]));
  } catch {
    // Ignore storage errors
  }
}

function syncModalHeaderActions(ticker) {
  const watchBtn = document.getElementById("modalWatchBtn");
  if (watchBtn && ticker) {
    const watched = watchlist.has(ticker);
    watchBtn.textContent = watched ? "★ Watching" : "☆ Watch";
    watchBtn.classList.toggle("secondary-btn--star-active", watched);
    watchBtn.setAttribute("aria-pressed", String(watched));
  }

  const compareBtn = document.getElementById("modalCompareBtn");
  if (compareBtn && ticker) {
    const inCompare = compareTickers.includes(ticker);
    const full = !inCompare && compareTickers.length >= MAX_COMPARE_STOCKS;
    compareBtn.disabled = full;
    compareBtn.classList.toggle("secondary-btn--compare-active", inCompare);
    compareBtn.setAttribute("aria-pressed", String(inCompare));
    compareBtn.textContent = inCompare
      ? `✓ Comparing (${compareTickers.length}/${MAX_COMPARE_STOCKS})`
      : full
        ? `Max ${MAX_COMPARE_STOCKS} Selected`
        : "+ Compare";
  }
}

function loadWatchlistMeta(validTickers) {
  const clean = {};
  try {
    const raw = localStorage.getItem(WATCHLIST_META_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        for (const [ticker, entry] of Object.entries(parsed)) {
          if (
            validTickers.has(ticker) &&
            entry &&
            typeof entry === "object" &&
            isFiniteNum(entry.addedPrice) &&
            entry.addedPrice > 0
          ) {
            clean[ticker] = {
              addedDate: typeof entry.addedDate === "string" ? entry.addedDate : latestSnapshotDate,
              addedPrice: Number(entry.addedPrice),
            };
          }
        }
      }
    }
  } catch {
    // Ignore storage errors
  }
  return clean;
}

function saveWatchlistMeta() {
  try {
    localStorage.setItem(WATCHLIST_META_STORAGE_KEY, JSON.stringify(watchlistMeta));
  } catch {
    // Ignore storage errors
  }
}

function loadShowWatchlistPerf() {
  try {
    const raw = localStorage.getItem(WATCHLIST_PERF_STORAGE_KEY);
    if (raw === "false") return false;
  } catch {
    // Ignore storage errors
  }
  return true;
}

function saveShowWatchlistPerf() {
  try {
    localStorage.setItem(WATCHLIST_PERF_STORAGE_KEY, String(showWatchlistPerf));
  } catch {
    // Ignore storage errors
  }
}

function buildLatestPricesMap() {
  const map = new Map();
  masterData.forEach((stock) => {
    if (isFiniteNum(stock["Current Price"]) && stock["Current Price"] > 0) {
      map.set(stock.Ticker, stock["Current Price"]);
    }
  });
  return map;
}

function syncWatchlistPerformance() {
  const latestMap = buildLatestPricesMap();
  masterData.forEach((stock) => {
    if (!watchlist.has(stock.Ticker)) {
      stock["Since Starred"] = null;
      return;
    }
    const meta = watchlistMeta[stock.Ticker];
    if (
      meta &&
      isFiniteNum(meta.addedPrice) &&
      meta.addedPrice > 0 &&
      isFiniteNum(stock["Current Price"]) &&
      stock["Current Price"] > 0
    ) {
      stock["Since Starred"] = Number(
        (((stock["Current Price"] - meta.addedPrice) / meta.addedPrice) * 100).toFixed(1),
      );
    } else {
      stock["Since Starred"] = null;
    }
  });

  const bar = document.getElementById("watchlistPerfBar");
  const toggle = document.getElementById("toggleWatchlistPerf");
  const summaryEl = document.getElementById("watchlistPerfSummary");
  if (!bar || !summaryEl) return;

  if (toggle) toggle.checked = showWatchlistPerf;

  const shouldShowBar = watchlistOnly && watchlist.size > 0;
  bar.classList.toggle("hidden", !shouldShowBar);
  if (!shouldShowBar) {
    summaryEl.textContent = "";
    return;
  }

  if (!showWatchlistPerf) {
    summaryEl.textContent = `${watchlist.size} starred stock${watchlist.size === 1 ? "" : "s"} tracked`;
    return;
  }

  const pfLib = window.NordnetPortfolio;
  if (!pfLib) return;
  const stats = pfLib.computeWatchlistPerformance(
    [...watchlist],
    watchlistMeta,
    latestMap,
  );
  if (!stats.validCount) {
    summaryEl.textContent = `${watchlist.size} starred (awaiting price baseline)`;
    return;
  }
  const avgText = formatPercent(stats.avgReturnPct, 2, true);
  const allZero = stats.items.every((it) => it.addedDate === latestSnapshotDate && it.returnPct === 0);
  if (allZero) {
    summaryEl.textContent = `Baseline recorded (${latestSnapshotDate}) · ${stats.validCount} stocks — gains/losses update on future scrapes`;
  } else {
    summaryEl.textContent = `Avg ${avgText} · ${stats.positiveCount}/${stats.validCount} positive since starred`;
  }
}

function updateWatchlistUI() {
  const countEl = document.getElementById("watchlist-count");
  if (countEl) countEl.textContent = String(watchlist.size);

  const filterBtn = document.getElementById("watchlistFilterBtn");
  if (filterBtn) {
    filterBtn.classList.toggle("watchlist-filter-btn--active", watchlistOnly);
    filterBtn.setAttribute("aria-pressed", String(watchlistOnly));
  }

  syncWatchlistPerformance();

  if (activeModalTicker) {
    syncModalHeaderActions(activeModalTicker);
  }
}

function toggleWatchlist(ticker) {
  if (!ticker) return;
  if (watchlist.has(ticker)) {
    watchlist.delete(ticker);
    delete watchlistMeta[ticker];
  } else {
    watchlist.add(ticker);
    const stock = masterData.find((s) => s.Ticker === ticker);
    if (isFiniteNum(stock?.["Current Price"]) && stock["Current Price"] > 0) {
      watchlistMeta[ticker] = {
        addedDate: latestSnapshotDate || historicalData?.dates?.[historicalData.dates.length - 1] || null,
        addedPrice: stock["Current Price"],
      };
    }
  }
  saveWatchlist();
  saveWatchlistMeta();
  updateWatchlistUI();
  if (watchlistOnly) {
    applyFilters();
  } else {
    sortAndRenderTable();
  }
}

function loadCompareTickers(validTickers) {
  const next = [];
  try {
    const raw = localStorage.getItem(COMPARE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        parsed.forEach((t) => {
          if (
            typeof t === "string" &&
            validTickers.has(t) &&
            !next.includes(t) &&
            next.length < MAX_COMPARE_STOCKS
          ) {
            next.push(t);
          }
        });
      }
    }
  } catch {
    // Ignore storage errors
  }
  return next;
}

function saveCompareTickers() {
  try {
    localStorage.setItem(COMPARE_STORAGE_KEY, JSON.stringify(compareTickers));
  } catch {
    // Ignore storage errors
  }
}

function buildCompareChipsHtml(tickers) {
  return tickers
    .map((ticker, idx) => {
      const color = COMPARE_COLORS[idx % COMPARE_COLORS.length];
      const safeTicker = escapeHtml(ticker);
      return `
        <span class="compare-chip">
          <span class="compare-chip__dot" style="background:${color}"></span>
          <span>${safeTicker}</span>
          <button type="button" class="compare-chip__remove" data-remove-compare="${safeTicker}" aria-label="Remove ${safeTicker} from comparison">&times;</button>
        </span>`;
    })
    .join("");
}

function renderCompareDock() {
  const dock = document.getElementById("compareDock");
  const chipsEl = document.getElementById("compareDockChips");
  const hintEl = document.getElementById("compareDockHint");
  const openBtn = document.getElementById("openCompareModalBtn");
  if (!dock || !chipsEl || !hintEl || !openBtn) return;

  const hasAny = compareTickers.length > 0;
  dock.classList.toggle("hidden", !hasAny);
  document.body.classList.toggle("has-compare-dock", hasAny);

  if (!hasAny) {
    chipsEl.innerHTML = "";
    hintEl.textContent = "";
    openBtn.disabled = true;
    openBtn.textContent = "Compare";
    return;
  }

  chipsEl.innerHTML = buildCompareChipsHtml(compareTickers);
  openBtn.disabled = compareTickers.length < 2;
  openBtn.textContent = `Compare (${compareTickers.length})`;
  hintEl.textContent =
    compareTickers.length < 2
      ? "Select at least 1 more stock"
      : `${compareTickers.length}/${MAX_COMPARE_STOCKS} selected`;
}

function toggleCompareTicker(ticker) {
  if (!ticker) return;
  if (compareTickers.includes(ticker)) {
    compareTickers = compareTickers.filter((t) => t !== ticker);
  } else {
    if (compareTickers.length >= MAX_COMPARE_STOCKS) return;
    compareTickers = [...compareTickers, ticker];
  }
  saveCompareTickers();
  renderCompareDock();
  if (activeModalTicker) {
    syncModalHeaderActions(activeModalTicker);
  }
  sortAndRenderTable();

  const compareModal = document.getElementById("compareModal");
  if (compareModal && !compareModal.classList.contains("hidden")) {
    if (compareTickers.length < 2) {
      closeCompareModal();
    } else {
      renderCompareModalContent();
    }
  }
}

function clearCompareTickers() {
  compareTickers = [];
  saveCompareTickers();
  renderCompareDock();
  if (activeModalTicker) {
    syncModalHeaderActions(activeModalTicker);
  }
  sortAndRenderTable();
  const compareModal = document.getElementById("compareModal");
  if (compareModal && !compareModal.classList.contains("hidden")) {
    closeCompareModal();
  }
}

function evaluateStockSignals(stock) {
  const matched = [];
  let signalScore = 0;
  for (const sig of SIGNAL_DEFS) {
    if (sig.test(stock)) {
      matched.push(sig.id);
      if (sig.tone === "positive") signalScore += 2;
      else if (sig.tone === "neutral") signalScore += 1;
      else signalScore -= 1;
    }
  }
  return { matched, signalScore };
}

function renderRatingsBadge(snapshotDateStr, updatedDateStr) {
  const badge = document.getElementById("ratings-status-badge");
  const dateSpan = document.getElementById("ratings-updated-date");
  if (!badge || !dateSpan) return;

  if (!updatedDateStr) {
    badge.classList.add("hidden");
    badge.classList.remove("status-badge--warn");
    return;
  }

  const refDateStr = snapshotDateStr || new Date().toISOString().slice(0, 10);
  const refMs = Date.parse(`${refDateStr}T00:00:00Z`);
  const updMs = Date.parse(`${updatedDateStr}T00:00:00Z`);
  const ageDays =
    Number.isFinite(refMs) && Number.isFinite(updMs)
      ? Math.max(0, Math.round((refMs - updMs) / 86400000))
      : null;

  const isStale = ageDays !== null && ageDays > 30;
  badge.classList.toggle("status-badge--warn", isStale);
  dateSpan.textContent =
    ageDays !== null ? `${updatedDateStr} (${ageDays}d)` : updatedDateStr;
  badge.title = isStale
    ? `Manual_Analyst_Ratings.xlsx was last updated ${updatedDateStr} (${ageDays} days before snapshot) — consider refreshing targets.`
    : `Manual_Analyst_Ratings.xlsx updated ${updatedDateStr}${ageDays !== null ? ` (${ageDays}d old)` : ""}.`;
  badge.classList.remove("hidden");
}

// --- TREND MODAL LOGIC ---
function getTickerSeries(ticker) {
  const dates = historicalData?.dates;
  const entry = historicalData?.tickers?.[ticker];
  if (!Array.isArray(dates) || !entry || !Array.isArray(entry.idx)) {
    return [];
  }

  return entry.idx.map((dateIdx, i) => ({
    date: dates[dateIdx],
    price: entry.price?.[i] ?? null,
    composite: entry.composite?.[i] ?? null,
    value: entry.value?.[i] ?? null,
    rank: entry.rank?.[i] ?? null,
  }));
}

function filterSeriesByRange(series, range) {
  if (!series.length || range === "ALL") return series;
  const daysMap = { "1M": 30, "3M": 90, "6M": 180 };
  const days = daysMap[range];
  if (!days) return series;

  const latestDate = new Date(`${series[series.length - 1].date}T00:00:00Z`);
  latestDate.setUTCDate(latestDate.getUTCDate() - days);
  const cutoffStr = latestDate.toISOString().slice(0, 10);
  return series.filter((pt) => pt.date >= cutoffStr);
}

function updateModalControlsUI() {
  document
    .querySelectorAll("#trendRangeControls button[data-range]")
    .forEach((btn) => {
      btn.classList.toggle(
        "segmented-btn--active",
        btn.dataset.range === activeTrendRange,
      );
    });
  document
    .querySelectorAll("#trendModeControls button[data-mode]")
    .forEach((btn) => {
      btn.classList.toggle(
        "segmented-btn--active",
        btn.dataset.mode === activeTrendMode,
      );
    });
}

function updateModalStats(ticker, rangedSeries) {
  const statsContainer = document.getElementById("trendModalStats");
  if (!statsContainer) return;

  const stock = masterData.find((item) => item.Ticker === ticker);
  const currentRank = isFiniteNum(stock?.["Current Rank"])
    ? `#${Math.round(stock["Current Rank"])}`
    : "-";
  const d1 = stock?.["Rank Change"] ?? "-";
  const d7 = stock?.["7-Day Rank Change"] ?? "-";

  const compositeScore = isFiniteNum(stock?.["⭐ Composite Score"])
    ? stock["⭐ Composite Score"].toFixed(1)
    : "-";
  const valSub = isFiniteNum(stock?.["Total Value Score"])
    ? stock["Total Value Score"].toFixed(1)
    : "-";
  const indSub = isFiniteNum(stock?.["Industry Value Score"])
    ? stock["Industry Value Score"].toFixed(1)
    : "-";

  const currentPrice = isFiniteNum(stock?.["Current Price"])
    ? formatPrice(stock["Current Price"])
    : "-";

  const validPrices = rangedSeries
    .map((pt) => pt.price)
    .filter((p) => isFiniteNum(p));
  let periodChangeText = "-";
  let periodChangeClass = "";
  if (validPrices.length >= 2 && validPrices[0] > 0) {
    const pct =
      ((validPrices[validPrices.length - 1] - validPrices[0]) /
        validPrices[0]) *
      100;
    const sign = pct > 0 ? "+" : "";
    periodChangeText = `${sign}${pct.toFixed(1)}%`;
    if (pct > 0) periodChangeClass = " modal-stat__value--up";
    else if (pct < 0) periodChangeClass = " modal-stat__value--down";
  }
  const rangeLabel = activeTrendRange === "ALL" ? "All" : activeTrendRange;

  const upsideVal = stock?.["Expected Upside"];
  const upsideText = isFiniteNum(upsideVal)
    ? formatPercent(upsideVal, 1, true)
    : "-";
  const upsideClass = isFiniteNum(upsideVal)
    ? upsideVal > 0
      ? " modal-stat__value--up"
      : upsideVal < 0
        ? " modal-stat__value--down"
        : ""
    : "";
  const spreadText = isFiniteNum(stock?.["Risk Spread"])
    ? formatPercent(stock["Risk Spread"], 1)
    : "-";
  const totalAnalysts = Math.round(stock?.["Total Analysts"] ?? 0);

  const momVal = stock?.["📈 Momentum Score"];
  const momText = isFiniteNum(momVal) ? momVal.toFixed(1) : "-";
  const volText = isFiniteNum(stock?.["20D Volatility"])
    ? formatPercent(stock["20D Volatility"], 1)
    : "-";

  statsContainer.innerHTML = `
    <div class="modal-stat">
      <span class="modal-stat__label">Rank</span>
      <span class="modal-stat__value">${escapeHtml(currentRank)}</span>
      <span class="modal-stat__sub">1D ${escapeHtml(d1)} · 7D ${escapeHtml(d7)}</span>
    </div>
    <div class="modal-stat">
      <span class="modal-stat__label">Composite</span>
      <span class="modal-stat__value">${escapeHtml(compositeScore)}</span>
      <span class="modal-stat__sub">Val ${escapeHtml(valSub)} · Sec ${escapeHtml(indSub)}</span>
    </div>
    <div class="modal-stat">
      <span class="modal-stat__label">Price</span>
      <span class="modal-stat__value">${escapeHtml(currentPrice)}</span>
      <span class="modal-stat__sub${periodChangeClass}">${escapeHtml(rangeLabel)}: ${escapeHtml(periodChangeText)}</span>
    </div>
    <div class="modal-stat">
      <span class="modal-stat__label">Exp. Upside</span>
      <span class="modal-stat__value${upsideClass}">${escapeHtml(upsideText)}</span>
      <span class="modal-stat__sub">Spread ${escapeHtml(spreadText)} · ${totalAnalysts}A</span>
    </div>
    <div class="modal-stat">
      <span class="modal-stat__label">Momentum (20d)</span>
      <span class="modal-stat__value">${escapeHtml(momText)}</span>
      <span class="modal-stat__sub">20D Vol ${escapeHtml(volText)}</span>
    </div>
  `;
}

function renderTearSheet(stock) {
  const container = document.getElementById("tearSheetBody");
  if (!container) return;
  if (!stock) {
    container.innerHTML = "";
    return;
  }

  // 1. Score Contribution Card
  const breakdown = compositeBreakdownByTicker.get(stock.Ticker);
  const completenessText = isFiniteNum(stock["Data Completeness %"])
    ? `${Math.round(stock["Data Completeness %"])}%`
    : "-";
  let contribHtml = '<p class="ts-empty">Score breakdown unavailable.</p>';
  if (breakdown && breakdown.items.length) {
    contribHtml = `<div class="contrib-list">${breakdown.items
      .map((item) => {
        const pctWidth = isFiniteNum(item.effective)
          ? Math.max(0, Math.min(100, item.effective))
          : 0;
        const ptsText = isFiniteNum(item.contribution)
          ? `+${item.contribution.toFixed(1)}`
          : "-";
        const rawText = isFiniteNum(item.raw)
          ? item.key === "Expected Upside" || item.key === "Risk Spread"
            ? formatPercent(item.raw, 1, item.key === "Expected Upside")
            : item.raw.toFixed(1)
          : "-";
        const normText = isFiniteNum(item.effective)
          ? `${item.effective.toFixed(0)}/100`
          : "-";
        const imputedHtml = item.imputed
          ? '<span class="contrib-imputed-tag" title="Missing optional analyst data softly imputed at min(observed, 45)">imputed</span>'
          : "";
        return `
          <div class="contrib-row">
            <div class="contrib-row__top">
              <span class="contrib-row__label">${escapeHtml(item.label)} <span class="contrib-row__weight">(${Math.round(item.weight * 100)}%)</span></span>
              <span class="contrib-row__meta">${imputedHtml}<span>${escapeHtml(rawText)} → ${escapeHtml(normText)}</span><span class="contrib-row__pts">${escapeHtml(ptsText)}</span></span>
            </div>
            <div class="contrib-bar-track" aria-hidden="true">
              <div class="contrib-bar-fill${item.imputed ? " contrib-bar-fill--imputed" : ""}" style="width:${pctWidth}%"></div>
            </div>
          </div>`;
      })
      .join("")}</div>`;
  }

  // 2. Analyst Consensus & Implied Price Target Card
  const buy = Math.round(stock.Buy ?? 0);
  const hold = Math.round(stock.Hold ?? 0);
  const sell = Math.round(stock.Sell ?? 0);
  const totalAnalysts = buy + hold + sell;
  const adjRating = isFiniteNum(stock["Adjusted Analyst Rating"])
    ? `${stock["Adjusted Analyst Rating"].toFixed(2)} / 5`
    : "Uncovered";

  let bhsHtml = '<p class="ts-empty">No analyst Buy / Hold / Sell coverage.</p>';
  if (totalAnalysts > 0) {
    const buyPct = (buy / totalAnalysts) * 100;
    const holdPct = (hold / totalAnalysts) * 100;
    const sellPct = (sell / totalAnalysts) * 100;
    bhsHtml = `
      <div class="bhs-bar" aria-label="Analyst recommendation distribution">
        ${buy > 0 ? `<div class="bhs-seg bhs-seg--buy" style="width:${buyPct}%"></div>` : ""}
        ${hold > 0 ? `<div class="bhs-seg bhs-seg--hold" style="width:${holdPct}%"></div>` : ""}
        ${sell > 0 ? `<div class="bhs-seg bhs-seg--sell" style="width:${sellPct}%"></div>` : ""}
      </div>
      <div class="bhs-legend">
        <span class="bhs-legend__item"><span class="bhs-dot bhs-seg--buy"></span>Buy ${buy} (${Math.round(buyPct)}%)</span>
        <span class="bhs-legend__item"><span class="bhs-dot bhs-seg--hold"></span>Hold ${hold} (${Math.round(holdPct)}%)</span>
        <span class="bhs-legend__item"><span class="bhs-dot bhs-seg--sell"></span>Sell ${sell} (${Math.round(sellPct)}%)</span>
      </div>`;
  }

  const price = stock["Current Price"];
  const worst = stock["Worst Case"];
  const probable = stock["Probable Case"];
  const best = stock["Best Case"];
  const pert = stock["Expected Upside"];
  let targetRangeHtml = '<p class="ts-empty">No analyst scenario targets populated.</p>';
  if (
    isFiniteNum(price) &&
    price > 0 &&
    (isFiniteNum(worst) || isFiniteNum(probable) || isFiniteNum(best) || isFiniteNum(pert))
  ) {
    const toTargetPrice = (pct) => price * (1 + pct / 100);
    const markers = [{ key: "current", label: "Current", p: price, pct: null }];
    if (isFiniteNum(worst)) markers.push({ key: "worst", label: "Worst", p: toTargetPrice(worst), pct: worst });
    if (isFiniteNum(probable)) markers.push({ key: "probable", label: "Probable", p: toTargetPrice(probable), pct: probable });
    if (isFiniteNum(pert)) markers.push({ key: "pert", label: "PERT Target", p: toTargetPrice(pert), pct: pert });
    if (isFiniteNum(best)) markers.push({ key: "best", label: "Best", p: toTargetPrice(best), pct: best });

    const allPrices = markers.map((m) => m.p);
    let minP = Math.min(...allPrices);
    let maxP = Math.max(...allPrices);
    if (maxP === minP) {
      minP *= 0.95;
      maxP *= 1.05;
    }
    const toPos = (val) => Math.max(2, Math.min(98, ((val - minP) / (maxP - minP)) * 100));
    const spanLo = isFiniteNum(worst) ? toPos(toTargetPrice(worst)) : toPos(minP);
    const spanHi = isFiniteNum(best) ? toPos(toTargetPrice(best)) : toPos(maxP);

    const curPos = toPos(price);
    const probPos = isFiniteNum(probable) ? toPos(toTargetPrice(probable)) : null;
    const pertPos = isFiniteNum(pert) ? toPos(toTargetPrice(pert)) : null;

    const statItems = markers.map((m) => {
      const cls =
        m.pct === null
          ? ""
          : m.pct > 0
            ? " vr-stat__val--up"
            : m.pct < 0
              ? " vr-stat__val--down"
              : "";
      const pctSuffix = m.pct === null ? "" : ` (${formatPercent(m.pct, 1, true)})`;
      return `
        <div class="vr-stat">
          <span class="vr-stat__label">${escapeHtml(m.label)}</span>
          <span class="vr-stat__val${cls}">${escapeHtml(formatPrice(m.p))}${escapeHtml(pctSuffix)}</span>
        </div>`;
    });

    targetRangeHtml = `
      <div class="visual-range">
        <div class="visual-range__title">Implied Share Price Range (€)</div>
        <div class="visual-range__track" aria-hidden="true">
          <div class="visual-range__span" style="left:${Math.min(spanLo, spanHi)}%;width:${Math.abs(spanHi - spanLo)}%"></div>
          <div class="visual-range__marker visual-range__marker--current" style="left:${curPos}%" title="Current ${formatPrice(price)}"></div>
          ${probPos !== null ? `<div class="visual-range__marker visual-range__marker--probable" style="left:${probPos}%" title="Probable Target ${formatPrice(toTargetPrice(probable))}"></div>` : ""}
          ${pertPos !== null ? `<div class="visual-range__marker visual-range__marker--pert" style="left:${pertPos}%" title="PERT Target ${formatPrice(toTargetPrice(pert))}"></div>` : ""}
        </div>
        <div class="visual-range__labels">${statItems.join("")}</div>
      </div>`;
  }

  // 3. Valuation, Profitability & Ownership Card
  const currency = stock["Reporting Currency"] || "EUR";
  const isExemptSector =
    stock.Industry === "Finance" || stock.Industry === "Real Estate";
  let ebitMarginVal = formatCellValue("EBIT Margin %", stock["EBIT Margin %"], stock);
  if (isExemptSector) {
    ebitMarginVal =
      stock["EBIT Margin %"] !== null && stock["EBIT Margin %"] !== undefined
        ? `${ebitMarginVal} (exempt)`
        : "Exempt";
  }

  const divPerShareVal = isFiniteNum(stock["Osinko/osake"])
    ? currency !== "EUR"
      ? `${stock["Osinko/osake"].toFixed(2)} ${currency}`
      : formatPrice(stock["Osinko/osake"])
    : "-";
  const payoutVal = isFiniteNum(stock._payoutRatio)
    ? `${stock._payoutRatio.toFixed(0)}%`
    : "-";
  const payoutClass =
    isFiniteNum(stock._payoutRatio) && stock._payoutRatio > 100
      ? " kv-item__value--warn"
      : "";
  const ownersVal = isFiniteNum(stock["Omistajia Nordnetissä*"])
    ? Math.round(stock["Omistajia Nordnetissä*"]).toLocaleString("en-US")
    : "-";

  const kvRows = [
    ["Earnings Yield", formatCellValue("Earnings Yield %", stock["Earnings Yield %"], stock), ""],
    ["P/E", formatCellValue("P/E", stock["P/E"], stock), ""],
    ["P/S", formatCellValue("P/S", stock["P/S"], stock), ""],
    ["P/B", formatCellValue("P/B", stock["P/B"], stock), ""],
    ["PEG", formatCellValue("PEG", stock.PEG, stock), ""],
    ["EBIT Margin", ebitMarginVal, isExemptSector ? " kv-item__value--muted" : ""],
    ["Revenue", formatCellValue("Liikevaihto", stock.Liikevaihto, stock), ""],
    ["EBIT", formatCellValue("EBIT", stock.EBIT, stock), ""],
    ["EPS", formatCellValue("EPS", stock.EPS, stock), ""],
    ["Div / Share", divPerShareVal, ""],
    ["Div. Yield", formatCellValue("Osinkotuotto", stock.Osinkotuotto, stock), ""],
    ["Payout Ratio", payoutVal, payoutClass],
    ["Nordnet Owners", ownersVal, ""],
    ["Reporting CCY", currency, ""],
  ];

  const kvHtml = `<div class="kv-grid">${kvRows
    .map(
      ([lbl, val, cls]) => `
        <div class="kv-item">
          <span class="kv-item__label">${escapeHtml(lbl)}</span>
          <span class="kv-item__value${cls}">${escapeHtml(val)}</span>
        </div>`,
    )
    .join("")}</div>`;

  // 4. 6M Price Range & 20D Momentum Breakdown Card
  let range6mHtml = '<p class="ts-empty">Insufficient 6M price history.</p>';
  if (
    isFiniteNum(stock._low6m) &&
    isFiniteNum(stock._high6m) &&
    isFiniteNum(price) &&
    isFiniteNum(stock["6M Range %"])
  ) {
    const pos = Math.max(2, Math.min(98, stock["6M Range %"]));
    range6mHtml = `
      <div class="visual-range">
        <div class="visual-range__title">6M Low–High Trading Range (${Math.round(stock["6M Range %"])}%)</div>
        <div class="visual-range__track" aria-hidden="true">
          <div class="visual-range__span" style="left:0%;width:${pos}%"></div>
          <div class="visual-range__marker visual-range__marker--current" style="left:${pos}%"></div>
        </div>
        <div class="visual-range__labels">
          <div class="vr-stat"><span class="vr-stat__label">6M Low</span><span class="vr-stat__val">${escapeHtml(formatPrice(stock._low6m))}</span></div>
          <div class="vr-stat"><span class="vr-stat__label">1M Return</span><span class="vr-stat__val${isFiniteNum(stock["1M %"]) ? (stock["1M %"] > 0 ? " vr-stat__val--up" : stock["1M %"] < 0 ? " vr-stat__val--down" : "") : ""}">${escapeHtml(formatCellValue("1M %", stock["1M %"], stock))}</span></div>
          <div class="vr-stat"><span class="vr-stat__label">3M Return</span><span class="vr-stat__val${isFiniteNum(stock["3M %"]) ? (stock["3M %"] > 0 ? " vr-stat__val--up" : stock["3M %"] < 0 ? " vr-stat__val--down" : "") : ""}">${escapeHtml(formatCellValue("3M %", stock["3M %"], stock))}</span></div>
          <div class="vr-stat"><span class="vr-stat__label">6M High</span><span class="vr-stat__val">${escapeHtml(formatPrice(stock._high6m))}</span></div>
        </div>
      </div>`;
  }

  const renderTransitionRow = (title, upVal, downVal) => {
    const up = isFiniteNum(upVal) ? Math.round(upVal) : 0;
    const down = isFiniteNum(downVal) ? Math.round(downVal) : 0;
    const tot = up + down;
    const upPct = tot > 0 ? (up / tot) * 100 : 0;
    const downPct = tot > 0 ? (down / tot) * 100 : 0;
    const winText = tot > 0 ? `${Math.round(upPct)}% positive` : "No transitions";
    return `
      <div class="mom-split-row">
        <div class="mom-split-meta">
          <span>${escapeHtml(title)}</span>
          <span>↑ ${up} · ↓ ${down} (${escapeHtml(winText)})</span>
        </div>
        <div class="mom-split-bar" aria-hidden="true">
          ${up > 0 ? `<div class="mom-split-up" style="width:${upPct}%"></div>` : ""}
          ${down > 0 ? `<div class="mom-split-down" style="width:${downPct}%"></div>` : ""}
        </div>
      </div>`;
  };

  const momBreakdownHtml = `
    <div class="mom-split-list">
      ${renderTransitionRow("Price Transitions (20d)", stock["Price ↑"], stock["Price ↓"])}
      ${renderTransitionRow("Composite Score Transitions (20d)", stock["Score ↑"], stock["Score ↓"])}
    </div>`;

  container.innerHTML = `
    <div class="ts-card">
      <div class="ts-card__header">
        <h4 class="ts-card__title">Composite Score Breakdown</h4>
        <span class="ts-card__badge">Coverage ${escapeHtml(completenessText)}</span>
      </div>
      ${contribHtml}
    </div>
    <div class="ts-card">
      <div class="ts-card__header">
        <h4 class="ts-card__title">Analyst Consensus &amp; Target Range</h4>
        <span class="ts-card__badge">${escapeHtml(adjRating)} (${totalAnalysts})</span>
      </div>
      ${bhsHtml}
      ${targetRangeHtml}
    </div>
    <div class="ts-card">
      <div class="ts-card__header">
        <h4 class="ts-card__title">Valuation, Profitability &amp; Ownership</h4>
        <span class="ts-card__badge">${escapeHtml(currency)}</span>
      </div>
      ${kvHtml}
    </div>
    <div class="ts-card">
      <div class="ts-card__header">
        <h4 class="ts-card__title">6M Range &amp; 20D Momentum</h4>
        <span class="ts-card__badge">Vol ${escapeHtml(formatCellValue("20D Volatility", stock["20D Volatility"], stock))}</span>
      </div>
      ${range6mHtml}
      ${momBreakdownHtml}
    </div>
  `;
}

function openTrendModal(ticker, triggerEl = null) {
  const modal = document.getElementById("trendModal");
  const modalTitle = document.getElementById("trendModalTitle");
  const wasClosed = modal.classList.contains("hidden");
  if (wasClosed) {
    lastModalTrigger = triggerEl || document.activeElement;
    lockBodyScroll();
  }
  activeModalTicker = ticker;
  modal.classList.remove("hidden");

  const stock = masterData.find((item) => item.Ticker === ticker);
  const sectorSuffix = stock?.Industry ? ` · ${stock.Industry}` : "";
  modalTitle.textContent = `${ticker}${sectorSuffix}`;

  const signalsEl = document.getElementById("trendModalSignals");
  if (signalsEl) {
    const matched = Array.isArray(stock?._signals) ? stock._signals : [];
    signalsEl.innerHTML = matched
      .map((id) => {
        const def = SIGNAL_BY_ID[id];
        if (!def) return "";
        return `<span class="signal-tag signal-tag--${def.tone}" tabindex="0" data-tooltip-key="sig_${escapeHtml(id)}">${escapeHtml(def.shortLabel)}</span>`;
      })
      .join("");
  }

  syncModalHeaderActions(ticker);

  const fullSeries = getTickerSeries(ticker);
  const rangedSeries = filterSeriesByRange(fullSeries, activeTrendRange);

  updateModalControlsUI();
  updateModalStats(ticker, rangedSeries);
  renderTrendChart(rangedSeries);
  renderTearSheet(stock);

  if (wasClosed) {
    document.getElementById("closeModalBtn")?.focus();
  }
}

function closeTrendModal() {
  const modal = document.getElementById("trendModal");
  if (modal.classList.contains("hidden")) return;
  modal.classList.add("hidden");
  activeModalTicker = null;
  syncBodyScroll();
  const trigger = lastModalTrigger;
  lastModalTrigger = null;
  restoreFocus(trigger);
}

// --- SIDE-BY-SIDE COMPARISON MODAL ---
function updateCompareControlsUI() {
  document
    .querySelectorAll("#compareRangeControls button[data-compare-range]")
    .forEach((btn) => {
      btn.classList.toggle(
        "segmented-btn--active",
        btn.dataset.compareRange === activeCompareRange,
      );
    });
  document
    .querySelectorAll("#compareModeControls button[data-compare-mode]")
    .forEach((btn) => {
      btn.classList.toggle(
        "segmented-btn--active",
        btn.dataset.compareMode === activeCompareMode,
      );
    });
}

function renderCompareChart() {
  const canvas = document.getElementById("compareChartCanvas");
  const emptyEl = document.getElementById("compareChartEmpty");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");

  if (compareChartInstance) {
    compareChartInstance.destroy();
    compareChartInstance = null;
  }

  const perTickerSeries = compareTickers.map((ticker) => ({
    ticker,
    ranged: filterSeriesByRange(getTickerSeries(ticker), activeCompareRange),
  }));

  const dateSet = new Set();
  perTickerSeries.forEach(({ ranged }) => {
    ranged.forEach((pt) => {
      if (pt.date) dateSet.add(pt.date);
    });
  });
  const labels = [...dateSet].sort();

  const datasets = [];
  perTickerSeries.forEach(({ ticker, ranged }, idx) => {
    const color = COMPARE_COLORS[idx % COMPARE_COLORS.length];
    const byDate = new Map(ranged.map((pt) => [pt.date, pt]));

    let basePrice = null;
    if (activeCompareMode === "indexed") {
      for (const pt of ranged) {
        if (isFiniteNum(pt.price) && pt.price > 0) {
          basePrice = pt.price;
          break;
        }
      }
      if (!basePrice) return;
    }

    const data = labels.map((d) => {
      const pt = byDate.get(d);
      if (!pt) return null;
      if (activeCompareMode === "indexed") {
        return isFiniteNum(pt.price) && pt.price > 0
          ? Number(((pt.price / basePrice) * 100).toFixed(2))
          : null;
      }
      if (activeCompareMode === "composite") {
        return isFiniteNum(pt.composite) ? pt.composite : null;
      }
      return isFiniteNum(pt.rank) ? pt.rank : null;
    });

    if (data.some((v) => v !== null)) {
      datasets.push({
        label: ticker,
        data,
        rawSeries: labels.map((d) => byDate.get(d) || null),
        borderColor: color,
        backgroundColor: color,
        borderWidth: 2,
        pointRadius: labels.length > 35 ? 0 : 2.5,
        pointHoverRadius: 5,
        tension: 0.2,
        spanGaps: true,
        fill: false,
      });
    }
  });

  if (!labels.length || !datasets.length) {
    canvas.classList.add("hidden");
    emptyEl?.classList.remove("hidden");
    return;
  }

  canvas.classList.remove("hidden");
  emptyEl?.classList.add("hidden");

  const textColor = getThemeColor("--chart-tick");
  const gridColor = getThemeColor("--chart-grid");
  const legendColor = getThemeColor("--chart-legend");

  const yConfig =
    activeCompareMode === "rank"
      ? {
          type: "linear",
          reverse: true,
          min: 1,
          title: { display: true, text: "Rank (#1 Top)", color: textColor },
          ticks: {
            color: textColor,
            precision: 0,
            callback: (v) => `#${v}`,
          },
          grid: { color: gridColor },
        }
      : activeCompareMode === "composite"
        ? {
            type: "linear",
            min: 0,
            max: 100,
            title: { display: true, text: "Composite Score (0–100)", color: textColor },
            ticks: { color: textColor },
            grid: { color: gridColor },
          }
        : {
            type: "linear",
            title: { display: true, text: "Indexed Price (Start = 100)", color: textColor },
            ticks: { color: textColor },
            grid: { color: gridColor },
          };

  compareChartInstance = new Chart(ctx, {
    type: "line",
    data: { labels, datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: {
          labels: {
            color: legendColor,
            usePointStyle: true,
            boxWidth: 8,
            boxHeight: 8,
          },
        },
        tooltip: {
          ...getTooltipConfig(),
          callbacks: {
            label: (context) => {
              const ticker = context.dataset.label || "";
              const val = context.parsed.y;
              if (val === null || val === undefined) return `${ticker}: -`;
              if (activeCompareMode === "rank") {
                return `${ticker}: #${Math.round(val)}`;
              }
              if (activeCompareMode === "composite") {
                return `${ticker}: ${val.toFixed(1)}`;
              }
              const pct = val - 100;
              const rawPt = context.dataset.rawSeries?.[context.dataIndex];
              const priceText = isFiniteNum(rawPt?.price)
                ? ` · ${formatPrice(rawPt.price)}`
                : "";
              return `${ticker}: ${val.toFixed(1)} (${pct >= 0 ? "+" : ""}${pct.toFixed(1)}%${priceText})`;
            },
          },
        },
      },
      scales: {
        x: {
          ticks: { color: textColor, maxTicksLimit: 10 },
          grid: { color: gridColor },
        },
        y: yConfig,
      },
    },
  });
}

function renderCompareTable() {
  const container = document.getElementById("compareTableContainer");
  if (!container) return;

  const selectedStocks = compareTickers
    .map((t) => masterData.find((s) => s.Ticker === t))
    .filter(Boolean);

  if (!selectedStocks.length) {
    container.innerHTML = "";
    return;
  }

  const sections = [
    {
      title: "Overview & Ranking",
      rows: [
        { label: "Rank", key: "Current Rank", bestDir: "low", format: (s) => formatCellValue("Current Rank", s["Current Rank"], s) },
        { label: "1D Rank Δ", key: "Rank Change", bestDir: null, format: (s) => s["Rank Change"] || "-" },
        { label: "7D Rank Δ", key: "7-Day Rank Change", bestDir: null, format: (s) => s["7-Day Rank Change"] || "-" },
        { label: "Sector", key: "Industry", bestDir: null, format: (s) => s.Industry || "-" },
        { label: "Current Price", key: "Current Price", bestDir: null, format: (s) => formatCellValue("Current Price", s["Current Price"], s) },
        { label: "Composite Score", key: "⭐ Composite Score", bestDir: "high", format: (s) => formatCellValue("⭐ Composite Score", s["⭐ Composite Score"], s) },
        { label: "Value Score", key: "Total Value Score", bestDir: "high", format: (s) => formatCellValue("Total Value Score", s["Total Value Score"], s) },
        { label: "Sector Value", key: "Industry Value Score", bestDir: "high", format: (s) => formatCellValue("Industry Value Score", s["Industry Value Score"], s) },
      ],
    },
    {
      title: "Valuation & Profitability",
      rows: [
        { label: "Earnings Yield", key: "Earnings Yield %", bestDir: "high", format: (s) => formatCellValue("Earnings Yield %", s["Earnings Yield %"], s) },
        { label: "P/E", key: "P/E", bestDir: "low", positiveOnly: true, format: (s) => formatCellValue("P/E", s["P/E"], s) },
        { label: "P/S", key: "P/S", bestDir: "low", positiveOnly: true, format: (s) => formatCellValue("P/S", s["P/S"], s) },
        { label: "P/B", key: "P/B", bestDir: "low", positiveOnly: true, format: (s) => formatCellValue("P/B", s["P/B"], s) },
        { label: "PEG", key: "PEG", bestDir: "low", positiveOnly: true, format: (s) => formatCellValue("PEG", s.PEG, s) },
        { label: "EBIT Margin", key: "EBIT Margin %", bestDir: "high", format: (s) => formatCellValue("EBIT Margin %", s["EBIT Margin %"], s) },
        { label: "Div. Yield", key: "Osinkotuotto", bestDir: "high", format: (s) => formatCellValue("Osinkotuotto", s.Osinkotuotto, s) },
        { label: "Payout Ratio", key: "_payoutRatio", bestDir: null, format: (s) => (isFiniteNum(s._payoutRatio) ? `${s._payoutRatio.toFixed(0)}%` : "-") },
        { label: "Nordnet Owners", key: "Omistajia Nordnetissä*", bestDir: null, format: (s) => (isFiniteNum(s["Omistajia Nordnetissä*"]) ? Math.round(s["Omistajia Nordnetissä*"]).toLocaleString("en-US") : "-") },
      ],
    },
    {
      title: "Analyst Consensus",
      rows: [
        { label: "Adj. Rating", key: "Adjusted Analyst Rating", bestDir: "high", format: (s) => formatCellValue("Adjusted Analyst Rating", s["Adjusted Analyst Rating"], s) },
        { label: "Analysts (N)", key: "Total Analysts", bestDir: "high", format: (s) => formatCellValue("Total Analysts", s["Total Analysts"], s) },
        { label: "Worst Case", key: "Worst Case", bestDir: "high", format: (s) => formatCellValue("Worst Case", s["Worst Case"], s) },
        { label: "Probable Case", key: "Probable Case", bestDir: "high", format: (s) => formatCellValue("Probable Case", s["Probable Case"], s) },
        { label: "Best Case", key: "Best Case", bestDir: "high", format: (s) => formatCellValue("Best Case", s["Best Case"], s) },
        { label: "Exp. Upside", key: "Expected Upside", bestDir: "high", format: (s) => formatCellValue("Expected Upside", s["Expected Upside"], s) },
        { label: "Risk Spread", key: "Risk Spread", bestDir: "low", format: (s) => formatCellValue("Risk Spread", s["Risk Spread"], s) },
      ],
    },
    {
      title: "Momentum & History",
      rows: [
        { label: "Momentum (20d)", key: "📈 Momentum Score", bestDir: "high", format: (s) => formatCellValue("📈 Momentum Score", s["📈 Momentum Score"], s) },
        { label: "1M Return", key: "1M %", bestDir: "high", format: (s) => formatCellValue("1M %", s["1M %"], s) },
        { label: "3M Return", key: "3M %", bestDir: "high", format: (s) => formatCellValue("3M %", s["3M %"], s) },
        { label: "6M Range", key: "6M Range %", bestDir: null, format: (s) => formatCellValue("6M Range %", s["6M Range %"], s) },
        { label: "20D Volatility", key: "20D Volatility", bestDir: "low", format: (s) => formatCellValue("20D Volatility", s["20D Volatility"], s) },
      ],
    },
  ];

  const headerCols = selectedStocks
    .map((s, idx) => {
      const color = COMPARE_COLORS[idx % COMPARE_COLORS.length];
      const safeTicker = escapeHtml(s.Ticker);
      return `<th><button type="button" class="compare-ticker-btn" data-open-tearsheet="${safeTicker}" title="Open ${safeTicker} tear-sheet"><span class="compare-chip__dot" style="background:${color}"></span>${safeTicker}</button></th>`;
    })
    .join("");

  const colCount = selectedStocks.length + 1;
  const bodyHtml = sections
    .map((sec) => {
      const secRow = `<tr class="compare-section-row"><td colspan="${colCount}">${escapeHtml(sec.title)}</td></tr>`;
      const rowsHtml = sec.rows
        .map((row) => {
          let bestVal = null;
          if (row.bestDir) {
            const eligible = selectedStocks
              .map((s) => s[row.key])
              .filter((v) => isFiniteNum(v) && (!row.positiveOnly || v > 0));
            if (eligible.length >= 2) {
              const minV = Math.min(...eligible);
              const maxV = Math.max(...eligible);
              if (minV !== maxV) {
                bestVal = row.bestDir === "high" ? maxV : minV;
              }
            }
          }
          const cells = selectedStocks
            .map((s) => {
              const raw = s[row.key];
              const isBest =
                bestVal !== null &&
                isFiniteNum(raw) &&
                (!row.positiveOnly || raw > 0) &&
                raw === bestVal;
              return `<td class="compare-cell${isBest ? " compare-cell--best" : ""}">${escapeHtml(row.format(s))}</td>`;
            })
            .join("");
          return `<tr><td class="compare-metric-label">${escapeHtml(row.label)}</td>${cells}</tr>`;
        })
        .join("");
      return secRow + rowsHtml;
    })
    .join("");

  container.innerHTML = `
    <table class="compare-table">
      <thead>
        <tr>
          <th>Metric</th>
          ${headerCols}
        </tr>
      </thead>
      <tbody>${bodyHtml}</tbody>
    </table>
  `;
}

function renderCompareModalContent() {
  const headerChipsEl = document.getElementById("compareModalTickers");
  if (headerChipsEl) {
    headerChipsEl.innerHTML = buildCompareChipsHtml(compareTickers);
  }
  updateCompareControlsUI();
  renderCompareChart();
  renderCompareTable();
}

function openCompareModal(triggerEl = null) {
  if (compareTickers.length < 2) return;
  const trendModal = document.getElementById("trendModal");
  if (trendModal && !trendModal.classList.contains("hidden")) {
    trendModal.classList.add("hidden");
    activeModalTicker = null;
  }
  const modal = document.getElementById("compareModal");
  if (!modal) return;
  const wasClosed = modal.classList.contains("hidden");
  if (wasClosed) {
    lastModalTrigger = triggerEl || document.activeElement;
    lockBodyScroll();
  }
  modal.classList.remove("hidden");
  renderCompareModalContent();
  if (wasClosed) {
    document.getElementById("closeCompareModalBtn")?.focus();
  }
}

function closeCompareModal() {
  const modal = document.getElementById("compareModal");
  if (!modal || modal.classList.contains("hidden")) return;
  modal.classList.add("hidden");
  syncBodyScroll();
  const trigger = lastModalTrigger;
  lastModalTrigger = null;
  restoreFocus(trigger);
}

// --- METHODOLOGY GLOSSARY MODAL ---
function buildMethodologyGlossary() {
  const container = document.getElementById("methodologyGlossaryBody");
  if (container) {
    const metricEntries = Object.entries(METRIC_META).filter(
      ([, meta]) => !meta.uiOnly,
    );
    container.innerHTML = metricEntries
      .map(([, meta]) => {
        const formulaHtml = meta.formula
          ? `<div class="glossary-item__formula">${escapeHtml(meta.formula)}</div>`
          : "";
        return `
          <div class="glossary-item">
            <div class="glossary-item__name">${escapeHtml(meta.label)}</div>
            <div class="glossary-item__desc">${escapeHtml(meta.desc)}</div>
            ${formulaHtml}
          </div>
        `;
      })
      .join("");
  }

  const signalsContainer = document.getElementById("methodologySignalsBody");
  if (signalsContainer) {
    signalsContainer.innerHTML = SIGNAL_DEFS.map(
      (sig) => `
        <div class="glossary-item">
          <div class="glossary-item__name">${escapeHtml(sig.label)}</div>
          <div class="glossary-item__desc">${escapeHtml(sig.desc)}</div>
        </div>
      `,
    ).join("");
  }
}

function openMethodologyModal(triggerEl = null) {
  const modal = document.getElementById("methodologyModal");
  if (!modal) return;
  lastModalTrigger = triggerEl || document.activeElement;
  lockBodyScroll();
  modal.classList.remove("hidden");
  document.getElementById("closeMethodologyBtn")?.focus();
}

function closeMethodologyModal() {
  const modal = document.getElementById("methodologyModal");
  if (!modal || modal.classList.contains("hidden")) return;
  modal.classList.add("hidden");
  syncBodyScroll();
  const trigger = lastModalTrigger;
  lastModalTrigger = null;
  restoreFocus(trigger);
}

function openBacktestGuideModal(triggerEl = null) {
  const modal = document.getElementById("backtestGuideModal");
  if (!modal) return;
  lastModalTrigger = triggerEl || document.activeElement;
  lockBodyScroll();
  modal.classList.remove("hidden");
  document.getElementById("closeBacktestGuideBtn")?.focus();
}

function closeBacktestGuideModal() {
  const modal = document.getElementById("backtestGuideModal");
  if (!modal || modal.classList.contains("hidden")) return;
  modal.classList.add("hidden");
  syncBodyScroll();
  const trigger = lastModalTrigger;
  lastModalTrigger = null;
  restoreFocus(trigger);
}

document
  .getElementById("closeModalBtn")
  .addEventListener("click", closeTrendModal);

document.getElementById("trendModal").addEventListener("click", (e) => {
  if (e.target.id === "trendModal") {
    closeTrendModal();
  }
});

document
  .getElementById("openMethodologyBtn")
  .addEventListener("click", (e) => openMethodologyModal(e.currentTarget));

document
  .getElementById("footerMethodologyBtn")
  .addEventListener("click", (e) => openMethodologyModal(e.currentTarget));

document
  .getElementById("closeMethodologyBtn")
  .addEventListener("click", closeMethodologyModal);

document.getElementById("methodologyModal").addEventListener("click", (e) => {
  if (e.target.id === "methodologyModal") {
    closeMethodologyModal();
  }
});

document
  .getElementById("openBacktestGuideBtn")
  ?.addEventListener("click", (e) => openBacktestGuideModal(e.currentTarget));

document
  .getElementById("openBacktestGuideNoteBtn")
  ?.addEventListener("click", (e) => openBacktestGuideModal(e.currentTarget));

document
  .getElementById("closeBacktestGuideBtn")
  ?.addEventListener("click", closeBacktestGuideModal);

document
  .getElementById("backtestGuideModal")
  ?.addEventListener("click", (e) => {
    if (e.target.id === "backtestGuideModal") {
      closeBacktestGuideModal();
    }
  });

document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  const compareModal = document.getElementById("compareModal");
  if (compareModal && !compareModal.classList.contains("hidden")) {
    closeCompareModal();
    return;
  }
  if (activeModalTicker) {
    closeTrendModal();
    return;
  }
  const methodologyModal = document.getElementById("methodologyModal");
  if (methodologyModal && !methodologyModal.classList.contains("hidden")) {
    closeMethodologyModal();
    return;
  }
  const backtestGuideModal = document.getElementById("backtestGuideModal");
  if (backtestGuideModal && !backtestGuideModal.classList.contains("hidden")) {
    closeBacktestGuideModal();
    return;
  }
  hideTooltip();
});

document
  .getElementById("trendRangeControls")
  .addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-range]");
    if (!btn) return;
    activeTrendRange = btn.dataset.range;
    if (activeModalTicker) {
      openTrendModal(activeModalTicker);
    }
  });

document
  .getElementById("trendModeControls")
  .addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-mode]");
    if (!btn) return;
    activeTrendMode = btn.dataset.mode;
    if (activeModalTicker) {
      openTrendModal(activeModalTicker);
    }
  });

function renderTrendChart(series) {
  const canvas = document.getElementById("trendChartCanvas");
  const emptyEl = document.getElementById("trendChartEmpty");
  const ctx = canvas.getContext("2d");

  if (trendChartInstance) {
    trendChartInstance.destroy();
    trendChartInstance = null;
  }

  if (!series || series.length === 0) {
    canvas.classList.add("hidden");
    emptyEl.classList.remove("hidden");
    return;
  }

  canvas.classList.remove("hidden");
  emptyEl.classList.add("hidden");

  const textColor = getThemeColor("--chart-tick");
  const gridColor = getThemeColor("--chart-grid");
  const legendColor = getThemeColor("--chart-legend");

  const labels = series.map((pt) => pt.date);
  const prices = series.map((pt) => pt.price);
  const pointRad = series.length > 35 ? 0 : 2.5;

  const priceGradient = ctx.createLinearGradient(0, 0, 0, 320);
  priceGradient.addColorStop(0, "rgba(59, 130, 246, 0.16)");
  priceGradient.addColorStop(1, "rgba(59, 130, 246, 0)");

  const isRankMode = activeTrendMode === "rank";
  const datasets = isRankMode
    ? [
        {
          label: "Daily Rank",
          data: series.map((pt) => pt.rank),
          borderColor: "#818cf8",
          backgroundColor: "#818cf8",
          borderWidth: 2,
          pointRadius: pointRad,
          pointHoverRadius: 5,
          tension: 0.2,
          yAxisID: "y",
        },
        {
          label: "Price (€)",
          data: prices,
          borderColor: "#3b82f6",
          backgroundColor: priceGradient,
          fill: true,
          borderWidth: 2,
          pointRadius: pointRad,
          pointHoverRadius: 5,
          tension: 0.2,
          yAxisID: "y1",
        },
      ]
    : [
        {
          label: "Composite Score",
          data: series.map((pt) => pt.composite),
          borderColor: "#10b981",
          backgroundColor: "#10b981",
          borderWidth: 2,
          pointRadius: pointRad,
          pointHoverRadius: 5,
          tension: 0.2,
          yAxisID: "y",
        },
        {
          label: "Value Score",
          data: series.map((pt) => pt.value),
          borderColor: "#f59e0b",
          backgroundColor: "#f59e0b",
          borderWidth: 1.75,
          borderDash: [5, 4],
          pointRadius: 0,
          pointHoverRadius: 4,
          tension: 0.2,
          yAxisID: "y",
        },
        {
          label: "Price (€)",
          data: prices,
          borderColor: "#3b82f6",
          backgroundColor: priceGradient,
          fill: true,
          borderWidth: 2,
          pointRadius: pointRad,
          pointHoverRadius: 5,
          tension: 0.2,
          yAxisID: "y1",
        },
      ];

  const leftAxisConfig = isRankMode
    ? {
        type: "linear",
        display: true,
        position: "left",
        reverse: true,
        min: 1,
        title: { display: true, text: "Rank (#1 Top)", color: textColor },
        ticks: {
          color: textColor,
          precision: 0,
          callback: (val) => `#${val}`,
        },
        grid: { color: gridColor },
      }
    : {
        type: "linear",
        display: true,
        position: "left",
        min: 0,
        max: 100,
        title: { display: true, text: "Score (0–100)", color: textColor },
        ticks: { color: textColor },
        grid: { color: gridColor },
      };

  trendChartInstance = new Chart(ctx, {
    type: "line",
    data: {
      labels: labels,
      datasets: datasets,
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: {
        mode: "index",
        intersect: false,
      },
      plugins: {
        legend: {
          labels: {
            color: legendColor,
            usePointStyle: true,
            boxWidth: 8,
            boxHeight: 8,
          },
        },
        tooltip: {
          ...getTooltipConfig(),
          callbacks: {
            label: (context) => {
              const label = context.dataset.label || "";
              const raw = context.parsed.y;
              if (raw === null || raw === undefined) return `${label}: -`;
              if (label === "Price (€)") {
                return `${label}: ${formatPrice(raw)}`;
              }
              if (label === "Daily Rank") {
                return `${label}: #${Math.round(raw)}`;
              }
              return `${label}: ${raw.toFixed(1)}`;
            },
          },
        },
      },
      scales: {
        x: {
          ticks: { color: textColor, maxTicksLimit: 10 },
          grid: { color: gridColor },
        },
        y: leftAxisConfig,
        y1: {
          type: "linear",
          display: true,
          position: "right",
          title: { display: true, text: "Price (€)", color: textColor },
          ticks: {
            color: textColor,
            callback: (val) => formatPrice(val),
          },
          grid: { drawOnChartArea: false },
        },
      },
    },
  });
}

async function initDashboard() {
  buildMethodologyGlossary();

  try {
    const [snapRes, histRes, weeklyRes] = await Promise.all([
      fetch("data/web_today_snapshot.json"),
      fetch("data/web_historical_timeseries.json").catch(() => null),
      fetch("data/web_weekly_reports.json").catch(() => null),
    ]);

    if (!snapRes || !snapRes.ok) {
      throw new Error(
        `Snapshot request failed (${snapRes ? snapRes.status : "network error"})`,
      );
    }

    const snapPayload = await snapRes.json();
    if (histRes && histRes.ok) {
      historicalData = await histRes.json();
    } else {
      console.warn("Historical timeseries unavailable; trend chart will be empty.");
    }

    if (weeklyRes && weeklyRes.ok) {
      try {
        const weeklyPayload = await weeklyRes.json();
        weeklyReportsState = window.NordnetWeeklyBrief
          ? window.NordnetWeeklyBrief.normalizeWeeklyPayload(weeklyPayload)
          : { version: 1, updatedAt: null, reports: [] };
      } catch (weeklyErr) {
        console.warn("Weekly AI Brief JSON could not be parsed:", weeklyErr);
        weeklyReportsState = { version: 1, updatedAt: null, reports: [] };
      }
    } else {
      weeklyReportsState = { version: 1, updatedAt: null, reports: [] };
    }
    activeWeeklyReportId = weeklyReportsState.reports[0]?.id ?? null;

    const rawStocks = Array.isArray(snapPayload)
      ? snapPayload
      : snapPayload?.stocks;
    if (!Array.isArray(rawStocks) || rawStocks.length === 0) {
      throw new Error("Snapshot dataset is empty.");
    }

    ratingsUpdatedDate = Array.isArray(snapPayload)
      ? null
      : (snapPayload?.ratings_updated ?? null);
    const snapshotDate = Array.isArray(snapPayload)
      ? rawStocks[0]?.Date
      : (snapPayload?.date ?? rawStocks[0]?.Date);

    masterData = rawStocks.map((stock) => {
      const normalized = { ...stock };
      if (normalized["Rank Change"] === undefined) {
        normalized["Rank Change"] = formatRankDelta(
          normalized["Rank Change Value"],
        );
      }
      if (normalized["7-Day Rank Change"] === undefined) {
        normalized["7-Day Rank Change"] = formatRankDelta(
          normalized["7-Day Rank Change Value"],
        );
      }
      const divPerShare = normalized["Osinko/osake"];
      const epsVal = normalized.EPS;
      normalized._payoutRatio =
        isFiniteNum(divPerShare) && divPerShare >= 0 && isFiniteNum(epsVal) && epsVal > 0
          ? Number(((divPerShare / epsVal) * 100).toFixed(1))
          : null;
      const derived = computeDerivedHistoryMetrics(normalized.Ticker);
      Object.assign(normalized, derived);
      const { matched, signalScore } = evaluateStockSignals(normalized);
      normalized._signals = matched;
      normalized._signalScore = signalScore;
      normalized.Consensus = normalized["Adjusted Analyst Rating"] ?? null;
      normalized.Signals = matched.length ? matched.join(",") : null;
      return normalized;
    });

    compositeBreakdownByTicker = computeCompositeBreakdownMap(masterData);

    const validTickerSet = new Set(masterData.map((s) => s.Ticker));
    latestSnapshotDate = snapshotDate || historicalData?.dates?.[historicalData.dates.length - 1] || null;
    watchlist = loadWatchlist(validTickerSet);
    watchlistMeta = loadWatchlistMeta(validTickerSet);
    showWatchlistPerf = loadShowWatchlistPerf();

    // Ensure every starred ticker has a baseline snapshot entry
    let metaUpdated = false;
    watchlist.forEach((ticker) => {
      if (!watchlistMeta[ticker]) {
        const stock = masterData.find((s) => s.Ticker === ticker);
        if (isFiniteNum(stock?.["Current Price"]) && stock["Current Price"] > 0) {
          watchlistMeta[ticker] = {
            addedDate: latestSnapshotDate,
            addedPrice: stock["Current Price"],
          };
          metaUpdated = true;
        }
      }
    });
    if (metaUpdated) saveWatchlistMeta();

    masterData.forEach((stock) => {
      stock["Since Starred"] = null;
    });

    compareTickers = loadCompareTickers(validTickerSet);
    paperPortfolio = loadPaperPortfolio(validTickerSet);
    updateWatchlistUI();
    renderCompareDock();
    updatePortfolioNavBadge();

    if (snapshotDate) {
      document.getElementById("last-updated-date").textContent = snapshotDate;
    }
    renderRatingsBadge(snapshotDate, ratingsUpdatedDate);

    const rawKeySet = new Set();
    masterData.forEach((row) => {
      Object.keys(row).forEach((k) => {
        if (!hiddenForever.includes(k)) rawKeySet.add(k);
      });
    });

    const canonicalOrder = COLUMN_CATEGORIES.flatMap((cat) => cat.cols);
    const orderedCols = canonicalOrder.filter((col) => rawKeySet.has(col));
    const remainingCols = [...rawKeySet].filter(
      (col) => !orderedCols.includes(col) && col !== "⭐ Composite Score",
    );
    allColumns = [
      ...orderedCols.filter((col) => col !== "⭐ Composite Score"),
      ...remainingCols,
    ];
    if (rawKeySet.has("⭐ Composite Score")) {
      allColumns.push("⭐ Composite Score");
    }

    visibleColumns = loadVisibleColumns();

    updatePresetButtonsUI();
    buildColumnToggles();
    populateIndustryDropdown(masterData);
    populatePortfolioSelectors();
    updateWeeklyNavBadge();
    populateWeeklyEditionSelector();
    applyFilters();

    if (window.location.hash === "#backtest") {
      setActiveView("backtest", false);
    } else if (window.location.hash === "#portfolio") {
      setActiveView("portfolio", false);
    } else if (window.location.hash === "#weekly") {
      setActiveView("weekly", false);
    }
  } catch (error) {
    console.error("Error loading data:", error);
    document.getElementById("table-body").innerHTML = `
      <tr>
        <td colspan="12" class="table-status-error">
          Failed to load market analytics data.
          <div class="table-empty__actions">
            <button id="retryLoadBtn" type="button" class="secondary-btn secondary-btn--sm">Retry</button>
          </div>
        </td>
      </tr>`;
  }
}

// --- COLUMN TOGGLE UI ---
function buildColumnToggles() {
  const container = document.getElementById("column-toggles");
  if (!container) return;
  container.innerHTML = "";

  const categorizedSet = new Set();
  const sections = COLUMN_CATEGORIES.map((cat) => ({
    name: cat.name,
    cols: cat.cols.filter((col) => {
      if (!allColumns.includes(col)) return false;
      categorizedSet.add(col);
      return true;
    }),
  })).filter((sec) => sec.cols.length > 0);

  const extraCols = allColumns.filter((col) => !categorizedSet.has(col));
  if (extraCols.length > 0) {
    sections.push({ name: "Other Metrics", cols: extraCols });
  }

  sections.forEach((sec) => {
    const sectionEl = document.createElement("div");
    sectionEl.className = "columns-category";

    const headingEl = document.createElement("div");
    headingEl.className = "columns-category__title";
    headingEl.textContent = sec.name;
    sectionEl.appendChild(headingEl);

    const chipsEl = document.createElement("div");
    chipsEl.className = "chip-group";

    sec.cols.forEach((col) => {
      const isActive = visibleColumns.includes(col);
      const isLocked = col === "Ticker";
      const btn = document.createElement("button");
      btn.type = "button";
      btn.dataset.columnKey = col;
      btn.className = `column-chip ${isActive ? "column-chip--active" : "column-chip--inactive"}${isLocked ? " column-chip--locked" : ""}`;
      btn.setAttribute("aria-pressed", String(isActive));
      if (isLocked) {
        btn.setAttribute("aria-disabled", "true");
        btn.title = "Ticker column is pinned and always visible";
      }
      btn.textContent = getMetricLabel(col);

      btn.addEventListener("click", () => {
        if (isLocked) return;

        if (visibleColumns.includes(col)) {
          if (visibleColumns.length <= 1) return;
          visibleColumns = visibleColumns.filter((c) => c !== col);
        } else {
          visibleColumns.push(col);
          visibleColumns.sort(
            (a, b) => allColumns.indexOf(a) - allColumns.indexOf(b),
          );
        }

        const nowActive = visibleColumns.includes(col);
        btn.classList.toggle("column-chip--active", nowActive);
        btn.classList.toggle("column-chip--inactive", !nowActive);
        btn.setAttribute("aria-pressed", String(nowActive));

        activePreset = null;
        updatePresetButtonsUI();
        updateColumnsButtonLabel();
        saveVisibleColumns();
        sortAndRenderTable();
      });

      chipsEl.appendChild(btn);
    });

    sectionEl.appendChild(chipsEl);
    container.appendChild(sectionEl);
  });

  updateColumnsButtonLabel();
}

function updateSummaryCards(filteredData) {
  document.getElementById("kpi-total").textContent = filteredData.length;

  const uniqueSectors = new Set(
    filteredData.map((s) => s.Industry).filter(Boolean),
  );
  document.getElementById("kpi-total-sub").textContent =
    `of ${masterData.length} tracked · ${uniqueSectors.size} sector${uniqueSectors.size === 1 ? "" : "s"}`;

  if (filteredData.length === 0) {
    document.getElementById("kpi-score").textContent = "-";
    document.getElementById("kpi-score-sub").textContent = "No matching stocks";
    document.getElementById("kpi-upside").textContent = "-";
    document.getElementById("kpi-upside-sub").textContent = "No matching stocks";
    document.getElementById("kpi-sector").textContent = "-";
    document.getElementById("kpi-sector-sub").textContent = "No matching stocks";
    return;
  }

  let totalScore = 0;
  let validScoreCount = 0;
  const validUpsides = [];
  const industryScores = {};

  filteredData.forEach((stock) => {
    const score = stock["⭐ Composite Score"];
    const upside = stock["Expected Upside"];
    const ind = stock["Industry"];

    if (typeof score === "number" && !Number.isNaN(score)) {
      totalScore += score;
      validScoreCount++;

      if (ind) {
        if (!industryScores[ind]) industryScores[ind] = { total: 0, count: 0 };
        industryScores[ind].total += score;
        industryScores[ind].count++;
      }
    }
    if (typeof upside === "number" && !Number.isNaN(upside)) {
      validUpsides.push(upside);
    }
  });

  let topSector = "-";
  let topSectorAvg = null;
  let topSectorCount = 0;
  for (const [ind, data] of Object.entries(industryScores)) {
    if (data.count >= 2) {
      const avg = data.total / data.count;
      if (topSectorAvg === null || avg > topSectorAvg) {
        topSectorAvg = avg;
        topSector = ind;
        topSectorCount = data.count;
      }
    }
  }
  if (topSector === "-" && Object.keys(industryScores).length > 0) {
    topSector = Object.keys(industryScores)[0];
    const data = industryScores[topSector];
    topSectorAvg = data.total / data.count;
    topSectorCount = data.count;
  }

  document.getElementById("kpi-sector").textContent = topSector;
  document.getElementById("kpi-sector-sub").textContent =
    topSectorAvg !== null
      ? `Avg ${topSectorAvg.toFixed(1)} · ${topSectorCount} stock${topSectorCount === 1 ? "" : "s"}`
      : "-";

  document.getElementById("kpi-score").textContent =
    validScoreCount > 0 ? (totalScore / validScoreCount).toFixed(1) : "-";
  document.getElementById("kpi-score-sub").textContent =
    `${validScoreCount}/${filteredData.length} scored · 0–100 scale`;

  const medianUpside = computeMedian(validUpsides);
  document.getElementById("kpi-upside").textContent =
    medianUpside !== null
      ? formatPercent(medianUpside, 1, medianUpside > 0)
      : "-";
  document.getElementById("kpi-upside-sub").textContent =
    `${validUpsides.length}/${filteredData.length} analyst covered`;
}

function buildTableHeaders() {
  const table = document.getElementById("snapshot-table");
  const thead = table.querySelector("thead");
  table.classList.toggle(
    "data-table--no-rank",
    !visibleColumns.includes("Current Rank"),
  );

  let headerHTML = "<tr>";

  visibleColumns.forEach((header) => {
    let arrowHtml = "";
    let ariaSort = "none";
    if (header === currentSortKey) {
      const symbol = isAscending ? "▲" : "▼";
      arrowHtml = `<span class="sort-indicator">${symbol}</span>`;
      ariaSort = isAscending ? "ascending" : "descending";
    }

    const safeHeader = escapeHtml(header);
    const safeLabel = escapeHtml(getMetricLabel(header));
    const classes = ["table-header-cell"];
    if (NUMERIC_COLUMNS.has(header)) classes.push("table-header-cell--num");
    if (header === "Current Rank") classes.push("col-sticky-rank");
    if (header === "Ticker") classes.push("col-sticky-ticker");

    const infoHtml = METRIC_META[header]
      ? `<button type="button" class="info-btn" data-tooltip-key="${safeHeader}" aria-label="Explain ${safeLabel}">i</button>`
      : "";

    headerHTML += `
      <th aria-sort="${ariaSort}" class="${classes.join(" ")}">
        <div class="th-inner">
          <button type="button" class="th-sort-btn" data-sort-key="${safeHeader}">
            ${safeLabel}${arrowHtml}
          </button>
          ${infoHtml}
        </div>
      </th>`;
  });

  headerHTML += "</tr>";
  thead.innerHTML = headerHTML;
}

function renderTable(dataToRender) {
  const tbody = document.getElementById("table-body");

  if (!dataToRender.length) {
    const colSpan = Math.max(1, visibleColumns.length);
    tbody.innerHTML = `
      <tr>
        <td colspan="${colSpan}" class="table-empty">
          No stocks match your current search or sector filter.
          <div class="table-empty__actions">
            <button id="emptyResetBtn" type="button" class="secondary-btn secondary-btn--sm">Reset Filters</button>
          </div>
        </td>
      </tr>`;
    return;
  }

  let rowsHTML = "";

  dataToRender.forEach((stock) => {
    const safeRowTicker = escapeHtml(stock.Ticker ?? "");
    rowsHTML += `<tr class="table-row" data-ticker="${safeRowTicker}">`;

    visibleColumns.forEach((header) => {
      let cellValue = stock[header];
      const classes = ["table-cell"];
      if (NUMERIC_COLUMNS.has(header)) classes.push("table-cell--num");
      if (header === "Current Rank") classes.push("col-sticky-rank");
      if (header === "Ticker") classes.push("col-sticky-ticker");

      let renderedCell = "";

      if (header === "Rank Change" || header === "7-Day Rank Change") {
        const rawChange =
          header === "Rank Change"
            ? (stock["Rank Change Value"] ?? 0)
            : (stock["7-Day Rank Change Value"] ?? 0);

        if (cellValue === null || cellValue === undefined || cellValue === "") {
          cellValue = "-";
        }

        classes.push("rank-change");
        if (rawChange > 0) {
          classes.push("rank-change--up");
        } else if (rawChange < 0) {
          classes.push("rank-change--down");
        } else {
          classes.push("rank-change--flat");
        }
        renderedCell = escapeHtml(cellValue);
      } else if (header === "Ticker") {
        const tickerName = stock.Ticker ?? cellValue ?? "-";
        const safeTicker = escapeHtml(tickerName);
        const isWatched = watchlist.has(tickerName);
        const isComparing = compareTickers.includes(tickerName);
        const compareFull = !isComparing && compareTickers.length >= MAX_COMPARE_STOCKS;
        renderedCell = `
          <span class="ticker-cell">
            <button
              type="button"
              class="row-action-btn star-btn${isWatched ? " star-btn--active" : ""}"
              data-watch-ticker="${safeTicker}"
              aria-pressed="${isWatched}"
              aria-label="${isWatched ? "Remove" : "Add"} ${safeTicker} ${isWatched ? "from" : "to"} watchlist"
              title="${isWatched ? "Remove from watchlist" : "Add to watchlist"}"
            >${isWatched ? "★" : "☆"}</button>
            <button
              type="button"
              class="row-action-btn compare-btn${isComparing ? " compare-btn--active" : ""}${compareFull ? " compare-btn--disabled" : ""}"
              data-compare-ticker="${safeTicker}"
              aria-pressed="${isComparing}"
              ${compareFull ? 'aria-disabled="true"' : ""}
              aria-label="${isComparing ? "Remove" : "Add"} ${safeTicker} ${isComparing ? "from" : "to"} comparison"
              title="${compareFull ? `Comparison limit (${MAX_COMPARE_STOCKS}) reached` : isComparing ? "Remove from comparison" : "Add to comparison"}"
            >${isComparing ? "✓" : "+"}</button>
            <button type="button" data-ticker="${safeTicker}" class="ticker-link" title="Open ${safeTicker} tear-sheet">${safeTicker}</button>
          </span>`;
      } else if (header === "Industry") {
        const color = INDUSTRY_COLORS[cellValue] || "#64748b";
        renderedCell = cellValue
          ? `<span class="industry-cell"><span class="industry-dot" style="background:${color}"></span>${escapeHtml(cellValue)}</span>`
          : "-";
      } else if (header === "Consensus") {
        const total = stock["Total Analysts"] ?? 0;
        const adj = stock["Adjusted Analyst Rating"];
        if (total >= 2 && isFiniteNum(adj)) {
          const buy = Math.round(stock.Buy ?? 0);
          const hold = Math.round(stock.Hold ?? 0);
          const sell = Math.round(stock.Sell ?? 0);
          renderedCell = `
            <span class="consensus-cell">
              <span class="consensus-score">${escapeHtml(adj.toFixed(2))}</span>
              <span class="consensus-split">${buy}B·${hold}H·${sell}S</span>
              <span class="consensus-n">(${Math.round(total)})</span>
            </span>`;
        } else if (total === 1 && isFiniteNum(adj)) {
          const singleLabel =
            (stock.Buy ?? 0) > 0 ? "1B" : (stock.Hold ?? 0) > 0 ? "1H" : "1S";
          renderedCell = `
            <span class="consensus-cell" title="Single analyst coverage — consensus may be volatile">
              <span class="consensus-score">${escapeHtml(adj.toFixed(2))}</span>
              <span class="consensus-split">${singleLabel}</span>
              <span class="consensus-warn" aria-label="Single analyst caution">⚠</span>
            </span>`;
        } else {
          renderedCell = '<span class="consensus-none">No coverage</span>';
        }
      } else if (header === "Signals") {
        const matchedIds = Array.isArray(stock._signals) ? stock._signals : [];
        if (matchedIds.length === 0) {
          renderedCell = '<span class="row-signals--empty">-</span>';
        } else {
          const toneRank = { positive: 0, neutral: 1, caution: 2 };
          const sortedIds = [...matchedIds].sort(
            (a, b) =>
              (toneRank[SIGNAL_BY_ID[a]?.tone] ?? 9) -
              (toneRank[SIGNAL_BY_ID[b]?.tone] ?? 9),
          );
          const shownIds = sortedIds.slice(0, 2);
          const extraIds = sortedIds.slice(2);
          const shownHtml = shownIds
            .map((id) => {
              const def = SIGNAL_BY_ID[id];
              if (!def) return "";
              return `<button type="button" class="signal-tag signal-tag--${def.tone}" data-signal-id="${escapeHtml(id)}" data-tooltip-key="sig_${escapeHtml(id)}">${escapeHtml(def.shortLabel)}</button>`;
            })
            .join("");
          const extraHtml =
            extraIds.length > 0
              ? `<span class="signal-tag signal-tag--more" tabindex="0" data-tooltip-title="Additional Signals" data-tooltip-desc="${escapeHtml(extraIds.map((id) => SIGNAL_BY_ID[id]?.label || id).join(" · "))}">+${extraIds.length}</span>`
              : "";
          renderedCell = `<span class="row-signals">${shownHtml}${extraHtml}</span>`;
        }
      } else if (header === "Expected Upside" || header === "1M %" || header === "3M %" || header === "Since Starred") {
        if (typeof cellValue === "number" && !Number.isNaN(cellValue)) {
          if (cellValue > 0) classes.push("upside--pos");
          else if (cellValue < 0) classes.push("upside--neg");
        }
        if (header === "Since Starred" && watchlistMeta[stock.Ticker]?.addedDate) {
          const m = watchlistMeta[stock.Ticker];
          const textVal = escapeHtml(formatCellValue(header, cellValue, stock));
          renderedCell = `<span title="Starred ${escapeHtml(m.addedDate)} at ${escapeHtml(formatPrice(m.addedPrice))}">${textVal}</span>`;
        } else {
          renderedCell = escapeHtml(formatCellValue(header, cellValue, stock));
        }
      } else if (header === "6M Range %") {
        if (typeof cellValue === "number" && !Number.isNaN(cellValue)) {
          const pct = Math.max(0, Math.min(100, cellValue));
          renderedCell = `
            <span class="range-cell">
              <span>${escapeHtml(formatPercent(cellValue, 0))}</span>
              <span class="range-bar-track" aria-hidden="true">
                <span class="range-bar-fill" style="width:${pct}%"></span>
              </span>
            </span>`;
        } else {
          renderedCell = "-";
        }
      } else if (header === "⭐ Composite Score") {
        classes.push("table-cell--strong");
        if (typeof cellValue === "number" && !Number.isNaN(cellValue)) {
          const pct = Math.max(0, Math.min(100, cellValue));
          renderedCell = `
            <span class="score-cell">
              <span>${escapeHtml(cellValue.toFixed(1))}</span>
              <span class="score-bar-track" aria-hidden="true">
                <span class="score-bar-fill" style="width:${pct}%"></span>
              </span>
            </span>`;
        } else {
          renderedCell = "-";
        }
      } else {
        renderedCell = escapeHtml(formatCellValue(header, cellValue, stock));
      }

      rowsHTML += `<td class="${classes.join(" ")}">${renderedCell}</td>`;
    });

    rowsHTML += "</tr>";
  });

  tbody.innerHTML = rowsHTML;
}

function updateChart(filteredData) {
  const canvas = document.getElementById("topStocksChart");
  const emptyEl = document.getElementById("topStocksEmpty");
  const ctx = canvas.getContext("2d");

  if (chartInstance) {
    chartInstance.destroy();
    chartInstance = null;
  }

  if (!filteredData.length) {
    canvas.classList.add("hidden");
    emptyEl.classList.remove("hidden");
    return;
  }

  canvas.classList.remove("hidden");
  emptyEl.classList.add("hidden");

  const top10 = [...filteredData]
    .sort((a, b) => {
      const scoreA = a["⭐ Composite Score"] ?? -Infinity;
      const scoreB = b["⭐ Composite Score"] ?? -Infinity;
      if (scoreB !== scoreA) return scoreB - scoreA;
      const valA = a["Total Value Score"] ?? -Infinity;
      const valB = b["Total Value Score"] ?? -Infinity;
      if (valB !== valA) return valB - valA;
      return String(a.Ticker || "").localeCompare(String(b.Ticker || ""));
    })
    .slice(0, 10);

  const labels = top10.map((stock) => stock.Ticker);
  const compositeScores = top10.map(
    (stock) => stock["⭐ Composite Score"] ?? null,
  );
  const expectedUpsides = top10.map(
    (stock) => stock["Expected Upside"] ?? null,
  );
  const momentumScores = top10.map(
    (stock) => stock["📈 Momentum Score"] ?? null,
  );

  const analystRatings = top10.map((stock) => {
    const val = stock["Adjusted Analyst Rating"] ?? stock["Analyst Rating"];
    return val !== null && val !== undefined ? val * 20 : null;
  });

  const chartGrid = getThemeColor("--chart-grid");
  const chartTick = getThemeColor("--chart-tick");
  const chartLegend = getThemeColor("--chart-legend");

  Chart.defaults.color = chartTick;
  Chart.defaults.borderColor = chartGrid;

  chartInstance = new Chart(ctx, {
    type: "bar",
    data: {
      labels: labels,
      datasets: [
        {
          label: "Analyst Rating (×20)",
          data: analystRatings,
          type: "line",
          borderColor: "#f59e0b",
          backgroundColor: "#f59e0b",
          pointRadius: 4,
          pointHoverRadius: 6,
          borderWidth: 2,
          tension: 0.25,
          fill: false,
          yAxisID: "y",
          order: 1,
        },
        {
          label: "Composite Score",
          data: compositeScores,
          backgroundColor: "#10b981",
          borderRadius: 3,
          yAxisID: "y",
          order: 2,
        },
        {
          label: "Expected Upside %",
          data: expectedUpsides,
          backgroundColor: "#3b82f6",
          borderRadius: 3,
          yAxisID: "y1",
          order: 3,
        },
        {
          label: "Momentum (20d)",
          data: momentumScores,
          backgroundColor: "#818cf8",
          borderRadius: 3,
          yAxisID: "y",
          order: 4,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      onClick: (_event, elements) => {
        if (!elements.length) return;
        const ticker = labels[elements[0].index];
        if (ticker) {
          openTrendModal(ticker);
        }
      },
      onHover: (event, elements) => {
        if (event.native?.target) {
          event.native.target.style.cursor = elements.length
            ? "pointer"
            : "default";
        }
      },
      scales: {
        y: {
          type: "linear",
          position: "left",
          min: 0,
          max: 100,
          title: {
            display: true,
            text: "Score (0–100)",
            color: chartTick,
          },
          border: {
            display: false,
          },
          ticks: {
            color: chartTick,
            padding: 8,
          },
          grid: {
            color: chartGrid,
            drawBorder: false,
          },
        },
        y1: {
          type: "linear",
          position: "right",
          title: {
            display: true,
            text: "Expected Upside %",
            color: chartTick,
          },
          border: {
            display: false,
          },
          ticks: {
            color: chartTick,
            padding: 8,
            callback: (val) => `${val}%`,
          },
          grid: {
            drawOnChartArea: false,
            drawBorder: false,
          },
        },
        x: {
          border: {
            display: false,
          },
          ticks: {
            color: chartTick,
            padding: 8,
          },
          grid: {
            display: false,
            drawBorder: false,
          },
        },
      },
      plugins: {
        legend: {
          display: true,
          position: "top",
          labels: {
            color: chartLegend,
            usePointStyle: true,
            boxWidth: 9,
            boxHeight: 9,
            padding: 14,
          },
        },
        tooltip: {
          ...getTooltipConfig(),
          callbacks: {
            label: (context) => {
              const label = context.dataset.label || "";
              const raw = context.parsed.y;
              if (raw === null || raw === undefined) return `${label}: -`;
              if (label.startsWith("Analyst Rating")) {
                return `Analyst Rating: ${(raw / 20).toFixed(2)} / 5`;
              }
              if (label === "Expected Upside %") {
                return `${label}: ${raw.toFixed(1)}%`;
              }
              return `${label}: ${raw.toFixed(1)}`;
            },
          },
        },
      },
    },
  });
}

function quantileSorted(sorted, q) {
  if (!sorted.length) return NaN;
  const pos = (sorted.length - 1) * q;
  const base = Math.floor(pos);
  const rest = pos - base;
  if (sorted[base + 1] !== undefined) {
    return sorted[base] + rest * (sorted[base + 1] - sorted[base]);
  }
  return sorted[base];
}

const zeroLinePlugin = {
  id: "zeroLinePlugin",
  beforeDatasetsDraw(chart) {
    const { ctx, chartArea, scales } = chart;
    if (!chartArea || !scales.y) return;
    const yScale = scales.y;
    if (0 < yScale.min || 0 > yScale.max) return;
    const yPixel = yScale.getPixelForValue(0);
    ctx.save();
    ctx.beginPath();
    ctx.setLineDash([6, 4]);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = "#ef4444";
    ctx.moveTo(chartArea.left, yPixel);
    ctx.lineTo(chartArea.right, yPixel);
    ctx.stroke();
    ctx.restore();
  },
};

const sweetSpotPlugin = {
  id: "sweetSpotPlugin",
  afterDatasetsDraw(chart) {
    const { ctx, chartArea } = chart;
    if (!chartArea) return;
    const text =
      chart.options?.plugins?.sweetSpot?.text ||
      "Sweet Spot: High Upside · Low Risk Spread";
    ctx.save();
    ctx.font = "600 11px system-ui, -apple-system, sans-serif";
    ctx.fillStyle = getThemeColor("--text-faint") || "#64748b";
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText(text, chartArea.left + 8, chartArea.top + 8);
    ctx.restore();
  },
};

function updateRiskRewardChart(filteredData) {
  const canvas = document.getElementById("riskRewardChart");
  const emptyEl = document.getElementById("riskRewardEmpty");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");

  if (riskRewardChartInstance) {
    riskRewardChartInstance.destroy();
    riskRewardChartInstance = null;
  }

  const isVolAxis = activeRiskAxis === "volatility";
  const xField = isVolAxis ? "20D Volatility" : "Risk Spread";
  const xLabel = isVolAxis
    ? "20D Volatility (Annualized %)"
    : "Risk Spread (Best Case minus Worst Case)";
  const sweetText = isVolAxis
    ? "Sweet Spot: High Upside · Low 20D Volatility"
    : "Sweet Spot: High Upside · Low Spread";

  const subtitleEl = document.getElementById("riskRewardChart")
    ?.closest(".panel")
    ?.querySelector(".panel-subtitle");
  if (subtitleEl) {
    subtitleEl.textContent = isVolAxis
      ? "Annualized 20D price volatility vs. PERT expected upside"
      : "Analyst target spread vs. PERT expected upside";
  }

  const validStocks = filteredData.filter(
    (stock) =>
      isFiniteNum(stock[xField]) && isFiniteNum(stock["Expected Upside"]),
  );

  let outliers = [];
  if (validStocks.length >= 4) {
    const sortedUpsides = validStocks
      .map((s) => s["Expected Upside"])
      .sort((a, b) => a - b);
    const uQ1 = quantileSorted(sortedUpsides, 0.25);
    const uQ3 = quantileSorted(sortedUpsides, 0.75);
    const uIqr = uQ3 - uQ1;
    const uLo = uQ1 - 2.0 * uIqr;
    const uHi = uQ3 + 2.0 * uIqr;

    const sortedX = validStocks.map((s) => s[xField]).sort((a, b) => a - b);
    const xQ1 = quantileSorted(sortedX, 0.25);
    const xQ3 = quantileSorted(sortedX, 0.75);
    const xIqr = xQ3 - xQ1;
    const xLo = xQ1 - 2.0 * xIqr;
    const xHi = xQ3 + 2.0 * xIqr;

    outliers = validStocks.filter(
      (s) =>
        s["Expected Upside"] > uHi ||
        s["Expected Upside"] < uLo ||
        s[xField] > xHi ||
        s[xField] < xLo,
    );
  }

  const outlierSet = new Set(outliers.map((s) => s.Ticker));
  const includeOutliers =
    document.getElementById("toggleOutliers")?.checked ?? false;
  const outlierNote = document.getElementById("outlier-note");

  if (outlierNote) {
    if (outliers.length > 0 && !includeOutliers) {
      outlierNote.textContent = `${outliers.length} outlier${outliers.length === 1 ? "" : "s"} hidden (${outliers.map((s) => s.Ticker).join(", ")})`;
    } else if (outliers.length > 0 && includeOutliers) {
      outlierNote.textContent = `Showing ${outliers.length} outlier${outliers.length === 1 ? "" : "s"} (${outliers.map((s) => s.Ticker).join(", ")})`;
    } else {
      outlierNote.textContent = "";
    }
  }

  const displayStocks = includeOutliers
    ? validStocks
    : validStocks.filter((s) => !outlierSet.has(s.Ticker));

  if (!displayStocks.length) {
    canvas.classList.add("hidden");
    if (emptyEl) {
      emptyEl.textContent = isVolAxis
        ? "No stocks with both volatility and expected upside in the current filter."
        : "No stocks with analyst target ranges in the current filter.";
      emptyEl.classList.remove("hidden");
    }
    return;
  }

  canvas.classList.remove("hidden");
  emptyEl?.classList.add("hidden");

  const byIndustry = new Map();
  displayStocks.forEach((stock) => {
    const ind = stock.Industry || "Other";
    if (!byIndustry.has(ind)) byIndustry.set(ind, []);
    byIndustry.get(ind).push({
      x: stock[xField],
      y: stock["Expected Upside"],
      ticker: stock.Ticker,
      industry: ind,
      composite: stock["⭐ Composite Score"],
      rank: stock["Current Rank"],
      price: stock["Current Price"],
      riskSpread: stock["Risk Spread"],
      volatility: stock["20D Volatility"],
    });
  });

  const sortedIndustries = [...byIndustry.keys()].sort();
  let fallbackIdx = 0;
  const datasets = sortedIndustries.map((ind) => {
    const color =
      INDUSTRY_COLORS[ind] ||
      FALLBACK_COLORS[fallbackIdx++ % FALLBACK_COLORS.length];
    return {
      label: ind,
      data: byIndustry.get(ind),
      backgroundColor: `${color}bf`,
      borderColor: color,
      borderWidth: 1.5,
      pointRadius: 5.5,
      pointHoverRadius: 8.5,
    };
  });

  const chartGrid = getThemeColor("--chart-grid");
  const chartTick = getThemeColor("--chart-tick");
  const chartLegend = getThemeColor("--chart-legend");

  riskRewardChartInstance = new Chart(ctx, {
    type: "scatter",
    data: { datasets },
    plugins: [zeroLinePlugin, sweetSpotPlugin],
    options: {
      responsive: true,
      maintainAspectRatio: false,
      onClick: (_event, elements, chart) => {
        if (!elements.length) return;
        const el = elements[0];
        const point = chart.data.datasets[el.datasetIndex]?.data?.[el.index];
        if (point?.ticker) {
          openTrendModal(point.ticker);
        }
      },
      onHover: (event, elements) => {
        if (event.native?.target) {
          event.native.target.style.cursor = elements.length
            ? "pointer"
            : "default";
        }
      },
      scales: {
        x: {
          title: {
            display: true,
            text: xLabel,
            color: chartTick,
          },
          ticks: {
            color: chartTick,
            callback: (val) => `${val}%`,
          },
          grid: { color: chartGrid },
        },
        y: {
          title: {
            display: true,
            text: "Expected Upside %",
            color: chartTick,
          },
          ticks: {
            color: chartTick,
            callback: (val) => `${val}%`,
          },
          grid: { color: chartGrid },
        },
      },
      plugins: {
        sweetSpot: { text: sweetText },
        legend: {
          display: true,
          position: "top",
          labels: {
            color: chartLegend,
            usePointStyle: true,
            boxWidth: 9,
            boxHeight: 9,
            padding: 12,
          },
        },
        tooltip: {
          ...getTooltipConfig(),
          callbacks: {
            title: (items) => {
              const point = items[0]?.raw;
              return point ? `${point.ticker} (${point.industry})` : "";
            },
            label: (context) => {
              const p = context.raw;
              if (!p) return "";
              const scoreText =
                typeof p.composite === "number" ? p.composite.toFixed(1) : "-";
              const rankText =
                typeof p.rank === "number" ? `#${Math.round(p.rank)}` : "-";
              const priceText =
                typeof p.price === "number" ? formatPrice(p.price) : "-";
              const lines = [
                `Expected Upside: ${p.y.toFixed(1)}%`,
                isVolAxis
                  ? `20D Volatility: ${p.volatility.toFixed(1)}%`
                  : `Risk Spread: ${p.riskSpread.toFixed(1)}%`,
              ];
              if (isVolAxis && isFiniteNum(p.riskSpread)) {
                lines.push(`Risk Spread: ${p.riskSpread.toFixed(1)}%`);
              } else if (!isVolAxis && isFiniteNum(p.volatility)) {
                lines.push(`20D Volatility: ${p.volatility.toFixed(1)}%`);
              }
              lines.push(
                `Composite Score: ${scoreText} (${rankText})`,
                `Current Price: ${priceText}`,
              );
              return lines;
            },
          },
        },
      },
    },
  });
}

function populateIndustryDropdown(data) {
  const dropdown = document.getElementById("industryFilter");
  dropdown.innerHTML = '<option value="ALL">All Industries</option>';
  const uniqueIndustries = [...new Set(data.map((stock) => stock.Industry))]
    .filter(Boolean)
    .sort();
  uniqueIndustries.forEach((ind) => {
    const option = document.createElement("option");
    option.value = ind;
    option.textContent = ind;
    dropdown.appendChild(option);
  });
}

function sortAndRenderTable() {
  const sortField = SORT_KEY_MAP[currentSortKey] || currentSortKey;
  const sorted = [...currentFilteredData].sort((a, b) => {
    const valA = a[sortField];
    const valB = b[sortField];
    const missingA =
      valA === null || valA === undefined || Number.isNaN(valA);
    const missingB =
      valB === null || valB === undefined || Number.isNaN(valB);
    if (missingA && missingB) return 0;
    if (missingA) return 1;
    if (missingB) return -1;

    let cmp = 0;
    if (typeof valA === "string" && typeof valB === "string") {
      cmp = isAscending ? valA.localeCompare(valB) : valB.localeCompare(valA);
    } else {
      cmp = isAscending ? valA - valB : valB - valA;
    }
    if (cmp !== 0) return cmp;

    // Deterministic secondary tie-breaker matching backend
    const compA = a["⭐ Composite Score"] ?? -Infinity;
    const compB = b["⭐ Composite Score"] ?? -Infinity;
    if (compB !== compA) return compB - compA;
    const totalA = a["Total Value Score"] ?? -Infinity;
    const totalB = b["Total Value Score"] ?? -Infinity;
    if (totalB !== totalA) return totalB - totalA;
    return String(a.Ticker || "").localeCompare(String(b.Ticker || ""));
  });

  buildTableHeaders();
  renderTable(sorted);
}

function renderSignalFilterPills(baseFiltered) {
  const container = document.getElementById("signal-filter-pills");
  if (!container) return;

  const counts = {};
  SIGNAL_DEFS.forEach((sig) => {
    counts[sig.id] = 0;
  });
  baseFiltered.forEach((stock) => {
    if (Array.isArray(stock._signals)) {
      stock._signals.forEach((id) => {
        if (Object.prototype.hasOwnProperty.call(counts, id)) {
          counts[id] += 1;
        }
      });
    }
  });

  container.innerHTML = SIGNAL_DEFS.map((sig) => {
    const count = counts[sig.id] || 0;
    const isActive = activeSignals.has(sig.id);
    const isEmpty = count === 0 && !isActive;
    const classes = [
      "signal-pill",
      `signal-pill--${sig.tone}`,
      isActive ? "signal-pill--active" : "",
      isEmpty ? "signal-pill--empty" : "",
    ]
      .filter(Boolean)
      .join(" ");
    return `<button type="button" class="${classes}" data-signal-id="${escapeHtml(sig.id)}" data-tooltip-key="sig_${escapeHtml(sig.id)}" aria-pressed="${isActive}">${escapeHtml(sig.label)} <span class="signal-pill__count">${count}</span></button>`;
  }).join("");
}

function applyFilters() {
  const searchInput = document.getElementById("searchInput");
  const clearBtn = document.getElementById("clearSearchBtn");
  const searchTerm = searchInput.value.trim().toUpperCase();
  const selectedIndustry = document.getElementById("industryFilter").value;

  if (clearBtn) {
    clearBtn.classList.toggle("hidden", searchTerm.length === 0);
  }

  const baseFiltered = masterData.filter((stock) => {
    const ticker = String(stock.Ticker || "").toUpperCase();
    const industry = String(stock.Industry || "").toUpperCase();
    const matchesSearch =
      !searchTerm || ticker.includes(searchTerm) || industry.includes(searchTerm);
    const matchesIndustry =
      selectedIndustry === "ALL" || stock.Industry === selectedIndustry;
    const matchesWatchlist = !watchlistOnly || watchlist.has(stock.Ticker);
    return matchesSearch && matchesIndustry && matchesWatchlist;
  });

  renderSignalFilterPills(baseFiltered);

  if (activeSignals.size > 0) {
    const required = [...activeSignals];
    currentFilteredData = baseFiltered.filter(
      (stock) =>
        Array.isArray(stock._signals) &&
        required.every((id) => stock._signals.includes(id)),
    );
  } else {
    currentFilteredData = baseFiltered;
  }

  const filterCountEl = document.getElementById("filter-count");
  if (filterCountEl) {
    filterCountEl.textContent = `Showing ${currentFilteredData.length} of ${masterData.length}`;
  }

  updateSummaryCards(currentFilteredData);
  updateChart(currentFilteredData);
  updateRiskRewardChart(currentFilteredData);
  sortAndRenderTable();
}

function resetFilters() {
  document.getElementById("searchInput").value = "";
  document.getElementById("industryFilter").value = "ALL";
  activeSignals.clear();
  watchlistOnly = false;
  updateWatchlistUI();
  applyFilters();
}

function handleSort(headerKey) {
  if (currentSortKey === headerKey) {
    isAscending = !isAscending;
  } else {
    currentSortKey = headerKey;
    isAscending = ASCENDING_DEFAULT_KEYS.has(headerKey);
  }
  sortAndRenderTable();
}

const tableHead = document.querySelector("#snapshot-table thead");
if (tableHead) {
  tableHead.addEventListener("click", (e) => {
    if (e.target.closest(".info-btn")) return;
    const sortBtn = e.target.closest("button[data-sort-key]");
    if (sortBtn) {
      handleSort(sortBtn.dataset.sortKey);
    }
  });
}

const tableBody = document.getElementById("table-body");
if (tableBody) {
  tableBody.addEventListener("click", (e) => {
    const watchBtn = e.target.closest("button.star-btn[data-watch-ticker]");
    if (watchBtn) {
      e.stopPropagation();
      toggleWatchlist(watchBtn.dataset.watchTicker);
      return;
    }
    const compareBtn = e.target.closest("button.compare-btn[data-compare-ticker]");
    if (compareBtn) {
      e.stopPropagation();
      toggleCompareTicker(compareBtn.dataset.compareTicker);
      return;
    }
    const signalBtn = e.target.closest("button.signal-tag[data-signal-id]");
    if (signalBtn) {
      e.stopPropagation();
      const id = signalBtn.dataset.signalId;
      if (id) {
        if (activeSignals.has(id)) activeSignals.delete(id);
        else activeSignals.add(id);
        hideTooltip();
        applyFilters();
      }
      return;
    }
    const emptyReset = e.target.closest("#emptyResetBtn");
    if (emptyReset) {
      resetFilters();
      return;
    }
    const retryBtn = e.target.closest("#retryLoadBtn");
    if (retryBtn) {
      initDashboard();
      return;
    }
    const tickerBtn = e.target.closest("button[data-ticker]");
    if (tickerBtn) {
      openTrendModal(tickerBtn.dataset.ticker, tickerBtn);
      return;
    }
    const row = e.target.closest("tr[data-ticker]");
    if (row && row.dataset.ticker) {
      openTrendModal(row.dataset.ticker, row.querySelector("button[data-ticker]") || row);
    }
  });
}

document.getElementById("searchInput").addEventListener("input", applyFilters);
document
  .getElementById("clearSearchBtn")
  .addEventListener("click", () => {
    const input = document.getElementById("searchInput");
    input.value = "";
    input.focus();
    applyFilters();
  });
document
  .getElementById("industryFilter")
  .addEventListener("change", applyFilters);

document
  .getElementById("signal-filter-pills")
  ?.addEventListener("click", (e) => {
    const pill = e.target.closest("button[data-signal-id]");
    if (!pill) return;
    const id = pill.dataset.signalId;
    if (id) {
      if (activeSignals.has(id)) activeSignals.delete(id);
      else activeSignals.add(id);
      applyFilters();
    }
  });

document
  .getElementById("columnPresetControls")
  ?.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-preset]");
    if (!btn) return;
    applyColumnPreset(btn.dataset.preset);
  });

document
  .getElementById("riskAxisControls")
  ?.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-risk-axis]");
    if (!btn) return;
    const nextAxis = btn.dataset.riskAxis;
    if (nextAxis !== "spread" && nextAxis !== "volatility") return;
    activeRiskAxis = nextAxis;
    document
      .querySelectorAll("#riskAxisControls button[data-risk-axis]")
      .forEach((b) => {
        b.classList.toggle("segmented-btn--active", b.dataset.riskAxis === nextAxis);
      });
    updateRiskRewardChart(currentFilteredData);
  });

document
  .getElementById("resetFiltersBtn")
  .addEventListener("click", resetFilters);

document
  .getElementById("toggleColumnsDrawerBtn")
  .addEventListener("click", () => {
    const drawer = document.getElementById("columnsDrawer");
    drawer.classList.toggle("hidden");
    updateColumnsButtonLabel();
  });

document.getElementById("resetColumnsBtn").addEventListener("click", () => {
  try {
    localStorage.removeItem(COLUMNS_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
  applyColumnPreset("overview");
});

document
  .getElementById("toggleOutliers")
  .addEventListener("change", () => updateRiskRewardChart(currentFilteredData));

document
  .getElementById("watchlistFilterBtn")
  ?.addEventListener("click", () => {
    watchlistOnly = !watchlistOnly;
    updateWatchlistUI();
    applyFilters();
  });

document.getElementById("modalWatchBtn")?.addEventListener("click", () => {
  if (activeModalTicker) {
    toggleWatchlist(activeModalTicker);
  }
});

document.getElementById("modalCompareBtn")?.addEventListener("click", () => {
  if (activeModalTicker) {
    toggleCompareTicker(activeModalTicker);
  }
});

document
  .getElementById("compareDockChips")
  ?.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-remove-compare]");
    if (!btn) return;
    toggleCompareTicker(btn.dataset.removeCompare);
  });

document
  .getElementById("openCompareModalBtn")
  ?.addEventListener("click", (e) => openCompareModal(e.currentTarget));

document
  .getElementById("clearCompareBtn")
  ?.addEventListener("click", clearCompareTickers);

document
  .getElementById("closeCompareModalBtn")
  ?.addEventListener("click", closeCompareModal);

document.getElementById("compareModal")?.addEventListener("click", (e) => {
  if (e.target.id === "compareModal") {
    closeCompareModal();
  }
});

document
  .getElementById("compareModalTickers")
  ?.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-remove-compare]");
    if (!btn) return;
    toggleCompareTicker(btn.dataset.removeCompare);
  });

document
  .getElementById("compareRangeControls")
  ?.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-compare-range]");
    if (!btn) return;
    activeCompareRange = btn.dataset.compareRange;
    updateCompareControlsUI();
    renderCompareChart();
  });

document
  .getElementById("compareModeControls")
  ?.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-compare-mode]");
    if (!btn) return;
    activeCompareMode = btn.dataset.compareMode;
    updateCompareControlsUI();
    renderCompareChart();
  });

document
  .getElementById("compareTableContainer")
  ?.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-open-tearsheet]");
    if (!btn) return;
    const ticker = btn.dataset.openTearsheet;
    if (!ticker) return;
    closeCompareModal();
    openTrendModal(ticker);
  });

// --- PHASE C1: MODEL BACKTEST & ACCURACY VIEW ---
const horizontalLinePlugin = {
  id: "horizontalLinePlugin",
  afterDatasetsDraw(chart) {
    const cfg = chart.options?.plugins?.horizontalLine;
    if (!cfg || !chart.chartArea || !chart.scales?.y) return;
    const yScale = chart.scales.y;
    const val = cfg.value;
    if (!isFiniteNum(val) || val < yScale.min || val > yScale.max) return;
    const { ctx, chartArea } = chart;
    const yPixel = yScale.getPixelForValue(val);
    ctx.save();
    ctx.beginPath();
    ctx.setLineDash(cfg.dash || [5, 4]);
    ctx.lineWidth = 1.25;
    ctx.strokeStyle = cfg.color || getThemeColor("--border-strong") || "#64748b";
    ctx.moveTo(chartArea.left, yPixel);
    ctx.lineTo(chartArea.right, yPixel);
    ctx.stroke();
    if (cfg.label) {
      ctx.font = "600 10px system-ui, -apple-system, sans-serif";
      ctx.fillStyle = cfg.color || getThemeColor("--text-faint") || "#64748b";
      ctx.textAlign = "right";
      ctx.textBaseline = "bottom";
      ctx.fillText(cfg.label, chartArea.right - 6, yPixel - 3);
    }
    ctx.restore();
  },
};

function updateBacktestControlsUI() {
  document
    .querySelectorAll("#btScoreControls button[data-bt-score]")
    .forEach((btn) => {
      btn.classList.toggle(
        "segmented-btn--active",
        btn.dataset.btScore === btScoreKey,
      );
    });
  document
    .querySelectorAll("#btHorizonControls button[data-bt-horizon]")
    .forEach((btn) => {
      btn.classList.toggle(
        "segmented-btn--active",
        Number(btn.dataset.btHorizon) === btHorizon,
      );
    });
  document
    .querySelectorAll("#btCadenceControls button[data-bt-cadence]")
    .forEach((btn) => {
      btn.classList.toggle(
        "segmented-btn--active",
        Number(btn.dataset.btCadence) === btCadence,
      );
    });
  document
    .querySelectorAll("#btPickFilterControls button[data-bt-pick-filter]")
    .forEach((btn) => {
      btn.classList.toggle(
        "segmented-btn--active",
        btn.dataset.btPickFilter === btPickFilter,
      );
    });
  const fullToggle = document.getElementById("btFullUniverseToggle");
  if (fullToggle) {
    fullToggle.checked = btFullUniverseOnly;
  }
}

function setSignedKpiClass(el, value) {
  if (!el) return;
  el.classList.remove("kpi-value--success", "kpi-value--danger", "kpi-value--accent");
  if (!isFiniteNum(value)) return;
  if (value > 0) el.classList.add("kpi-value--success");
  else if (value < 0) el.classList.add("kpi-value--danger");
}

function renderBtEquityChart(strategy) {
  const canvas = document.getElementById("btEquityChart");
  const emptyEl = document.getElementById("btEquityEmpty");
  const pillsEl = document.getElementById("btStrategySummary");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");

  if (btEquityChartInstance) {
    btEquityChartInstance.destroy();
    btEquityChartInstance = null;
  }

  if (!strategy || !strategy.dates.length) {
    canvas.classList.add("hidden");
    emptyEl?.classList.remove("hidden");
    if (pillsEl) pillsEl.innerHTML = "";
    return;
  }

  canvas.classList.remove("hidden");
  emptyEl?.classList.add("hidden");

  const specs = [
    { key: "top10", label: "Top 10", color: "#10b981", dash: undefined, width: 2.5 },
    { key: "top20", label: "Top 20", color: "#3b82f6", dash: undefined, width: 2 },
    { key: "market", label: "Market (EW)", color: "#94a3b8", dash: [5, 4], width: 2 },
    { key: "bottom10", label: "Bottom 10", color: "#ef4444", dash: undefined, width: 2 },
  ];

  if (pillsEl) {
    pillsEl.innerHTML = specs
      .map((sp) => {
        const sum = strategy.summary[sp.key];
        if (!sum) return "";
        const retText = formatPercent(sum.totalReturnPct, 1, true);
        const ddText = formatPercent(sum.maxDrawdownPct, 1);
        return `
          <span class="bt-pill" title="Max drawdown: ${escapeHtml(ddText)}">
            <span class="bt-pill__dot" style="background:${sp.color}"></span>
            <span class="bt-pill__label">${escapeHtml(sp.label)}:</span>
            <span class="bt-pill__val">€${Math.round(sum.finalValue).toLocaleString("en-US")} (${escapeHtml(retText)})</span>
          </span>`;
      })
      .join("");
  }

  const textColor = getThemeColor("--chart-tick");
  const gridColor = getThemeColor("--chart-grid");
  const legendColor = getThemeColor("--chart-legend");
  const pointRad = strategy.dates.length > 40 ? 0 : 2;

  btEquityChartInstance = new Chart(ctx, {
    type: "line",
    data: {
      labels: strategy.dates,
      datasets: specs.map((sp) => ({
        label: sp.label,
        data: strategy.series[sp.key],
        borderColor: sp.color,
        backgroundColor: sp.color,
        borderWidth: sp.width,
        borderDash: sp.dash,
        pointRadius: pointRad,
        pointHoverRadius: 5,
        tension: 0.15,
        fill: false,
      })),
    },
    plugins: [horizontalLinePlugin],
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: "index", intersect: false },
      plugins: {
        horizontalLine: { value: 10000, label: "€10,000 Start", dash: [4, 4] },
        legend: {
          labels: {
            color: legendColor,
            usePointStyle: true,
            boxWidth: 8,
            boxHeight: 8,
          },
        },
        tooltip: {
          ...getTooltipConfig(),
          callbacks: {
            label: (context) => {
              const label = context.dataset.label || "";
              const val = context.parsed.y;
              if (!isFiniteNum(val)) return `${label}: -`;
              const pct = ((val - 10000) / 10000) * 100;
              return `${label}: €${Math.round(val).toLocaleString("en-US")} (${pct >= 0 ? "+" : ""}${pct.toFixed(1)}%)`;
            },
          },
        },
      },
      scales: {
        x: {
          ticks: { color: textColor, maxTicksLimit: 10 },
          grid: { color: gridColor },
        },
        y: {
          ticks: {
            color: textColor,
            callback: (val) => `€${Math.round(val).toLocaleString("en-US")}`,
          },
          grid: { color: gridColor },
        },
      },
    },
  });
}

function renderBtQuintileChart(analysis) {
  const canvas = document.getElementById("btQuintileChart");
  const emptyEl = document.getElementById("btQuintileEmpty");
  const subtitleEl = document.getElementById("btQuintileSubtitle");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");

  if (btQuintileChartInstance) {
    btQuintileChartInstance.destroy();
    btQuintileChartInstance = null;
  }

  if (subtitleEl) {
    subtitleEl.textContent = `Average forward return across ${analysis?.windowCount || 0} rolling ${btHorizon}-day windows`;
  }

  const quintiles = analysis?.quintiles || [];
  if (!analysis || analysis.windowCount === 0 || !quintiles.some((q) => isFiniteNum(q.avgReturn))) {
    canvas.classList.add("hidden");
    emptyEl?.classList.remove("hidden");
    return;
  }

  canvas.classList.remove("hidden");
  emptyEl?.classList.add("hidden");

  const textColor = getThemeColor("--chart-tick");
  const gridColor = getThemeColor("--chart-grid");

  btQuintileChartInstance = new Chart(ctx, {
    type: "bar",
    data: {
      labels: quintiles.map((q) => q.label),
      datasets: [
        {
          label: `Avg ${btHorizon}D Forward Return`,
          data: quintiles.map((q) =>
            isFiniteNum(q.avgReturn) ? Number(q.avgReturn.toFixed(2)) : null,
          ),
          backgroundColor: quintiles.map((q) =>
            isFiniteNum(q.avgReturn) && q.avgReturn >= 0
              ? "rgba(16, 185, 129, 0.8)"
              : "rgba(239, 68, 68, 0.8)",
          ),
          borderRadius: 4,
        },
      ],
    },
    plugins: [horizontalLinePlugin],
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        horizontalLine: isFiniteNum(analysis.avgMarket)
          ? {
              value: analysis.avgMarket,
              label: `Mkt ${formatPercent(analysis.avgMarket, 2, true)}`,
              color: "#3b82f6",
              dash: [5, 4],
            }
          : null,
        legend: { display: false },
        tooltip: {
          ...getTooltipConfig(),
          callbacks: {
            label: (context) => {
              const v = context.parsed.y;
              return isFiniteNum(v)
                ? `Avg ${btHorizon}D Return: ${formatPercent(v, 2, true)}`
                : "-";
            },
          },
        },
      },
      scales: {
        x: {
          ticks: { color: textColor },
          grid: { display: false },
        },
        y: {
          ticks: {
            color: textColor,
            callback: (val) => `${val > 0 ? "+" : ""}${val}%`,
          },
          grid: { color: gridColor },
        },
      },
    },
  });
}

function renderBtRollingIcChart(analysis) {
  const canvas = document.getElementById("btRollingIcChart");
  const emptyEl = document.getElementById("btRollingIcEmpty");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");

  if (btRollingIcChartInstance) {
    btRollingIcChartInstance.destroy();
    btRollingIcChartInstance = null;
  }

  const pts = (analysis?.rolling || []).filter((r) => isFiniteNum(r.ic));
  if (!pts.length) {
    canvas.classList.add("hidden");
    emptyEl?.classList.remove("hidden");
    return;
  }

  canvas.classList.remove("hidden");
  emptyEl?.classList.add("hidden");

  const textColor = getThemeColor("--chart-tick");
  const gridColor = getThemeColor("--chart-grid");

  btRollingIcChartInstance = new Chart(ctx, {
    type: "bar",
    data: {
      labels: pts.map((r) => r.date),
      datasets: [
        {
          label: "Spearman Rank IC",
          data: pts.map((r) => Number(r.ic.toFixed(3))),
          backgroundColor: pts.map((r) =>
            r.ic >= 0 ? "rgba(16, 185, 129, 0.78)" : "rgba(239, 68, 68, 0.78)",
          ),
          borderRadius: 2,
        },
      ],
    },
    plugins: [horizontalLinePlugin],
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        horizontalLine: { value: 0, dash: [3, 3] },
        legend: { display: false },
        tooltip: {
          ...getTooltipConfig(),
          callbacks: {
            title: (items) => {
              const idx = items[0]?.dataIndex;
              if (idx === undefined) return "";
              const r = pts[idx];
              return `${r.date} → ${r.endDate} (${r.count} stocks)`;
            },
            label: (context) => {
              const idx = context.dataIndex;
              const r = pts[idx];
              return [
                `Rank IC: ${r.ic >= 0 ? "+" : ""}${r.ic.toFixed(3)}`,
                `Top 10 Fwd: ${formatPercent(r.top10, 2, true)} · Mkt: ${formatPercent(r.market, 2, true)}`,
                `Bottom 10 Fwd: ${formatPercent(r.bottom10, 2, true)}`,
              ];
            },
          },
        },
      },
      scales: {
        x: {
          ticks: { color: textColor, maxTicksLimit: 10 },
          grid: { display: false },
        },
        y: {
          ticks: {
            color: textColor,
            callback: (val) => `${val > 0 ? "+" : ""}${Number(val).toFixed(2)}`,
          },
          grid: { color: gridColor },
        },
      },
    },
  });
}

function renderBtPicksTable() {
  const thead = document.getElementById("bt-picks-head");
  const tbody = document.getElementById("bt-picks-body");
  if (!thead || !tbody) return;

  const cols = [
    { key: "ticker", label: "Ticker", num: false },
    { key: "industry", label: "Sector", num: false },
    { key: "firstEntryDate", label: "First Top 10", num: false },
    { key: "daysInTopN", label: "Days", num: true },
    { key: "latestRank", label: "Now Rank", num: true },
    { key: "entryPrice", label: "Entry €", num: true },
    { key: "latestPrice", label: "Latest €", num: true },
    { key: "returnPct", label: "Return", num: true },
    { key: "marketReturnPct", label: "Mkt Return", num: true },
    { key: "alphaPct", label: "Alpha", num: true },
    { key: "peakReturnPct", label: "Peak Gain", num: true },
  ];

  thead.innerHTML = `<tr>${cols
    .map((c) => {
      let arrow = "";
      let ariaSort = "none";
      if (btPickSortKey === c.key) {
        arrow = `<span class="sort-indicator">${btPickSortAsc ? "▲" : "▼"}</span>`;
        ariaSort = btPickSortAsc ? "ascending" : "descending";
      }
      return `
        <th aria-sort="${ariaSort}" class="table-header-cell${c.num ? " table-header-cell--num" : ""}">
          <div class="th-inner">
            <button type="button" class="th-sort-btn" data-bt-sort="${escapeHtml(c.key)}">${escapeHtml(c.label)}${arrow}</button>
          </div>
        </th>`;
    })
    .join("")}</tr>`;

  if (!btCachedPicks.length) {
    tbody.innerHTML = `<tr><td colspan="${cols.length}" class="table-empty">No historical Top-10 picks match the current filter.</td></tr>`;
    return;
  }

  const sorted = [...btCachedPicks].sort((a, b) => {
    const va = a[btPickSortKey];
    const vb = b[btPickSortKey];
    const ma = va === null || va === undefined || Number.isNaN(va);
    const mb = vb === null || vb === undefined || Number.isNaN(vb);
    if (ma && mb) return 0;
    if (ma) return 1;
    if (mb) return -1;
    let cmp = 0;
    if (typeof va === "string" && typeof vb === "string") {
      cmp = btPickSortAsc ? va.localeCompare(vb) : vb.localeCompare(va);
    } else {
      cmp = btPickSortAsc ? va - vb : vb - va;
    }
    return cmp !== 0 ? cmp : String(a.ticker).localeCompare(String(b.ticker));
  });

  tbody.innerHTML = sorted
    .map((p) => {
      const safeTicker = escapeHtml(p.ticker);
      const activeBadge = p.isCurrentlyTopN
        ? '<span class="bt-active-pill">Active</span>'
        : "";
      const color = INDUSTRY_COLORS[p.industry] || "#64748b";
      const sectorHtml =
        p.industry && p.industry !== "-"
          ? `<span class="industry-cell"><span class="industry-dot" style="background:${color}"></span>${escapeHtml(p.industry)}</span>`
          : "-";
      const retCls = p.returnPct > 0 ? " upside--pos" : p.returnPct < 0 ? " upside--neg" : "";
      const alphaCls = isFiniteNum(p.alphaPct)
        ? p.alphaPct > 0
          ? " upside--pos"
          : p.alphaPct < 0
            ? " upside--neg"
            : ""
        : "";
      const peakCls = p.peakReturnPct > 0 ? " upside--pos" : p.peakReturnPct < 0 ? " upside--neg" : "";
      return `
        <tr class="table-row" data-ticker="${safeTicker}">
          <td class="table-cell"><button type="button" class="ticker-link" data-ticker="${safeTicker}">${safeTicker}</button>${activeBadge}</td>
          <td class="table-cell">${sectorHtml}</td>
          <td class="table-cell">${escapeHtml(p.firstEntryDate)}</td>
          <td class="table-cell table-cell--num">${p.daysInTopN}</td>
          <td class="table-cell table-cell--num">${p.latestRank !== null ? `#${p.latestRank}` : "-"}</td>
          <td class="table-cell table-cell--num">${escapeHtml(formatPrice(p.entryPrice))}</td>
          <td class="table-cell table-cell--num">${escapeHtml(formatPrice(p.latestPrice))}</td>
          <td class="table-cell table-cell--num table-cell--strong${retCls}">${escapeHtml(formatPercent(p.returnPct, 1, true))}</td>
          <td class="table-cell table-cell--num">${isFiniteNum(p.marketReturnPct) ? escapeHtml(formatPercent(p.marketReturnPct, 1, true)) : "-"}</td>
          <td class="table-cell table-cell--num table-cell--strong${alphaCls}">${isFiniteNum(p.alphaPct) ? escapeHtml(formatPercent(p.alphaPct, 1, true)) : "-"}</td>
          <td class="table-cell table-cell--num${peakCls}">${escapeHtml(formatPercent(p.peakReturnPct, 1, true))}</td>
        </tr>`;
    })
    .join("");
}

function renderBacktestVerdict(analysis, strategy, matrix) {
  const cardEl = document.getElementById("btVerdictCard");
  const badgeEl = document.getElementById("btVerdictBadge");
  const textEl = document.getElementById("btVerdictText");
  if (!cardEl || !badgeEl || !textEl) return;

  cardEl.classList.remove(
    "bt-verdict-card--strong",
    "bt-verdict-card--good",
    "bt-verdict-card--mixed",
    "bt-verdict-card--weak",
  );
  badgeEl.classList.remove(
    "bt-verdict-badge--neutral",
    "bt-verdict-badge--strong",
    "bt-verdict-badge--good",
    "bt-verdict-badge--mixed",
    "bt-verdict-badge--weak",
  );

  const t10 = strategy?.summary?.top10;
  const mkt = strategy?.summary?.market;
  const b10 = strategy?.summary?.bottom10;
  if (!analysis || analysis.windowCount === 0 || !t10 || !mkt) {
    badgeEl.classList.add("bt-verdict-badge--neutral");
    badgeEl.textContent = "Insufficient History";
    textEl.textContent =
      "Not enough overlapping historical trading dates yet for the active filter settings. Try unchecking Full universe or picking a shorter forward horizon.";
    return;
  }

  const modelName = btScoreKey === "value" ? "Value Score" : "Composite Score";
  const ic = analysis.meanIC;
  const posIc = Math.round(analysis.positiveICRate ?? 0);
  const spread = analysis.topBottomSpread;
  const beatBot = Math.round(analysis.beatBottomRate ?? 0);
  const excess = t10.totalReturnPct - mkt.totalReturnPct;
  const vsBotEuro = b10 ? Math.round(t10.finalValue - b10.finalValue) : null;

  let tier = "mixed";
  let badgeText = "Mixed Signal";
  if (
    excess > 1.0 &&
    isFiniteNum(ic) &&
    ic >= 0.05 &&
    isFiniteNum(spread) &&
    spread > 0
  ) {
    tier = "strong";
    badgeText = "Outperforming Market & Avoiding Losers";
  } else if (
    isFiniteNum(ic) &&
    ic >= 0.05 &&
    isFiniteNum(spread) &&
    spread >= 1.5
  ) {
    tier = "good";
    badgeText = "Strong Loser Avoidance";
  } else if (
    isFiniteNum(ic) &&
    ic <= 0 &&
    (!isFiniteNum(spread) || spread <= 0)
  ) {
    tier = "weak";
    badgeText = "Weak / Inverted Signal";
  }

  cardEl.classList.add(`bt-verdict-card--${tier}`);
  badgeEl.classList.add(`bt-verdict-badge--${tier}`);
  badgeEl.textContent = badgeText;

  const fmtEur = (val) => `€${Math.round(val).toLocaleString("en-US")}`;
  const icText = isFiniteNum(ic) ? `${ic > 0 ? "+" : ""}${ic.toFixed(3)}` : "-";
  const t10Pct = formatPercent(t10.totalReturnPct, 1, true);
  const mktPct = formatPercent(mkt.totalReturnPct, 1, true);
  const b10Pct = b10 ? formatPercent(b10.totalReturnPct, 1, true) : "-";
  const spreadText = isFiniteNum(spread) ? formatPercent(spread, 1, true) : "-";
  const daysCount = strategy.dates?.length || matrix?.dates?.length || 0;

  let firstSentence = "";
  if (b10 && b10.totalReturnPct < t10.totalReturnPct && vsBotEuro !== null) {
    if (excess >= 0) {
      firstSentence = `Over <strong>${daysCount}</strong> sessions (<strong>${btCadence}D</strong> rebalance), a €10,000 <strong>${escapeHtml(modelName)}</strong> Top-10 basket grew to <strong>${escapeHtml(fmtEur(t10.finalValue))} (${escapeHtml(t10Pct)})</strong>, beating both the market at <strong>${escapeHtml(fmtEur(mkt.finalValue))} (${escapeHtml(mktPct)})</strong> and the Bottom-10 worst-rated stocks at <strong>${escapeHtml(fmtEur(b10.finalValue))} (${escapeHtml(b10Pct)})</strong>.`;
    } else {
      firstSentence = `Over <strong>${daysCount}</strong> sessions (<strong>${btCadence}D</strong> rebalance), €10,000 in the <strong>${escapeHtml(modelName)}</strong> Top 10 ended at <strong>${escapeHtml(fmtEur(t10.finalValue))} (${escapeHtml(t10Pct)})</strong> vs. the market at <strong>${escapeHtml(fmtEur(mkt.finalValue))} (${escapeHtml(mktPct)})</strong>, while the Bottom-10 worst-rated stocks fell sharply to <strong>${escapeHtml(fmtEur(b10.finalValue))} (${escapeHtml(b10Pct)})</strong> &mdash; avoiding those losers saved <strong>€${vsBotEuro.toLocaleString("en-US")}</strong>.`;
    }
  } else if (b10) {
    firstSentence = `Over <strong>${daysCount}</strong> sessions (<strong>${btCadence}D</strong> rebalance), €10,000 in the <strong>${escapeHtml(modelName)}</strong> Top 10 ended at <strong>${escapeHtml(fmtEur(t10.finalValue))} (${escapeHtml(t10Pct)})</strong> vs. the market at <strong>${escapeHtml(fmtEur(mkt.finalValue))} (${escapeHtml(mktPct)})</strong>, while Bottom 10 finished at <strong>${escapeHtml(fmtEur(b10.finalValue))} (${escapeHtml(b10Pct)})</strong>.`;
  }

  let secondSentence = "";
  if (tier === "strong") {
    secondSentence = `Across <strong>${analysis.windowCount}</strong> rolling <strong>${btHorizon}D</strong> windows, higher scores reliably ranked winners ahead of losers (Mean Rank IC <strong>${escapeHtml(icText)}</strong>, positive <strong>${posIc}%</strong> of windows) and Top 10 beat Bottom 10 by <strong>${escapeHtml(spreadText)}</strong> on average (<strong>${beatBot}%</strong> win rate).`;
  } else if (tier === "good") {
    secondSentence = `Across <strong>${analysis.windowCount}</strong> rolling <strong>${btHorizon}D</strong> windows, sorting skill is solid (Mean Rank IC <strong>${escapeHtml(icText)}</strong>, positive <strong>${posIc}%</strong> of windows) and Top 10 beat Bottom 10 by <strong>${escapeHtml(spreadText)}</strong> (<strong>${beatBot}%</strong> win rate)${excess <= 0 ? "; note returns above are price-only and exclude cash dividends" : ""}.`;
  } else if (tier === "weak") {
    secondSentence = `Across <strong>${analysis.windowCount}</strong> rolling <strong>${btHorizon}D</strong> windows, higher ${escapeHtml(modelName)} rankings did not separate winners from losers here (Mean Rank IC <strong>${escapeHtml(icText)}</strong>, Top-vs-Bottom spread <strong>${escapeHtml(spreadText)}</strong>) &mdash; try toggling Score Model or testing a longer horizon.`;
  } else {
    secondSentence = `Across <strong>${analysis.windowCount}</strong> rolling <strong>${btHorizon}D</strong> windows, Mean Rank IC is <strong>${escapeHtml(icText)}</strong> (<strong>${posIc}%</strong> positive) with an average Top-vs-Bottom spread of <strong>${escapeHtml(spreadText)}</strong> (<strong>${beatBot}%</strong> beat rate)${excess <= 0 ? " before cash dividends" : ""}.`;
  }

  textEl.innerHTML = `${firstSentence} ${secondSentence}`;
}

function renderBacktestView() {
  const btLib = window.NordnetBacktest;
  if (!btLib) return;

  updateBacktestControlsUI();

  const matrix = btLib.buildBacktestMatrix(
    historicalData,
    btFullUniverseOnly ? 100 : 1,
  );
  const analysis = btLib.runForwardHorizonAnalysis(matrix, {
    scoreKey: btScoreKey,
    horizon: btHorizon,
  });
  const strategy = btLib.runRebalancedStrategy(matrix, {
    scoreKey: btScoreKey,
    cadence: btCadence,
    initialCapital: 10000,
  });

  const stockMap = new Map(masterData.map((s) => [s.Ticker, s]));
  const report = btLib.buildTopPickReportCard(matrix, stockMap, {
    scoreKey: btScoreKey,
    topN: 10,
    minDays: btPickFilter === "min5" ? 5 : 1,
    activeOnly: btPickFilter === "current",
  });
  btCachedPicks = report.picks;

  // Populate 4 KPI cards
  const icEl = document.getElementById("bt-kpi-ic");
  const icSub = document.getElementById("bt-kpi-ic-sub");
  if (icEl && icSub) {
    if (isFiniteNum(analysis.meanIC)) {
      const sign = analysis.meanIC > 0 ? "+" : "";
      icEl.textContent = `${sign}${analysis.meanIC.toFixed(3)}`;
      setSignedKpiClass(icEl, analysis.meanIC);
      icSub.textContent = `${Math.round(analysis.positiveICRate ?? 0)}% positive windows (${analysis.windowCount} × ${btHorizon}D)`;
    } else {
      icEl.textContent = "-";
      icSub.textContent = "Not enough windows";
    }
  }

  const spreadEl = document.getElementById("bt-kpi-spread");
  const spreadSub = document.getElementById("bt-kpi-spread-sub");
  if (spreadEl && spreadSub) {
    if (isFiniteNum(analysis.topBottomSpread)) {
      spreadEl.textContent = formatPercent(analysis.topBottomSpread, 2, true);
      setSignedKpiClass(spreadEl, analysis.topBottomSpread);
      spreadSub.textContent = `Top10 ${formatPercent(analysis.avgTop10, 2, true)} vs Bot10 ${formatPercent(analysis.avgBottom10, 2, true)}`;
    } else {
      spreadEl.textContent = "-";
      spreadSub.textContent = "Not enough windows";
    }
  }

  const stratEl = document.getElementById("bt-kpi-strategy");
  const stratSub = document.getElementById("bt-kpi-strategy-sub");
  const t10Sum = strategy.summary?.top10;
  const mktSum = strategy.summary?.market;
  if (stratEl && stratSub) {
    if (t10Sum && mktSum) {
      const excess = t10Sum.totalReturnPct - mktSum.totalReturnPct;
      stratEl.textContent = formatPercent(excess, 2, true);
      setSignedKpiClass(stratEl, excess);
      stratSub.textContent = `Top10 ${formatPercent(t10Sum.totalReturnPct, 2, true)} vs Mkt ${formatPercent(mktSum.totalReturnPct, 2, true)} (${strategy.dates.length}d)`;
    } else {
      stratEl.textContent = "-";
      stratSub.textContent = "Not enough dates";
    }
  }

  const hitEl = document.getElementById("bt-kpi-hitrate");
  const hitSub = document.getElementById("bt-kpi-hitrate-sub");
  if (hitEl && hitSub) {
    if (isFiniteNum(analysis.beatBottomRate)) {
      hitEl.textContent = `${analysis.beatBottomRate.toFixed(0)}%`;
      hitSub.textContent = `Beat Market: ${Math.round(analysis.beatMarketRate ?? 0)}% · ${matrix.dates[0]} → ${matrix.dates[matrix.dates.length - 1]}`;
    } else {
      hitEl.textContent = "-";
      hitSub.textContent = "Not enough windows";
    }
  }

  const picksSummaryEl = document.getElementById("btPicksSummary");
  if (picksSummaryEl) {
    const sm = report.summary;
    const avgAlphaText = isFiniteNum(sm.avgAlphaPct)
      ? formatPercent(sm.avgAlphaPct, 1, true)
      : "-";
    picksSummaryEl.textContent = `${sm.total} stocks · ${sm.beatMarketCount}/${sm.total} beat market · Avg alpha ${avgAlphaText}`;
  }

  renderBtEquityChart(strategy);
  renderBtQuintileChart(analysis);
  renderBtRollingIcChart(analysis);
  renderBtPicksTable();
  renderBacktestVerdict(analysis, strategy, matrix);
}

function isTrackedTicker(ticker) {
  if (!ticker || !masterData.length) return false;
  return masterData.some((s) => s.Ticker === ticker);
}

function updateWeeklyNavBadge() {
  const badge = document.getElementById("nav-weekly-badge");
  if (!badge) return;
  const wbLib = window.NordnetWeeklyBrief;
  const latest = weeklyReportsState.reports[0] || null;
  if (!latest || !wbLib) {
    badge.textContent = "";
    badge.classList.add("hidden");
    return;
  }
  const label = wbLib.formatShortBadge(latest);
  badge.textContent = label;
  badge.classList.toggle("hidden", !label);
}

function populateWeeklyEditionSelector() {
  const select = document.getElementById("wbEditionSelect");
  const prevBtn = document.getElementById("wbPrevBtn");
  const nextBtn = document.getElementById("wbNextBtn");
  const wbLib = window.NordnetWeeklyBrief;
  const reports = weeklyReportsState.reports || [];

  if (select) {
    if (!reports.length || !wbLib) {
      select.innerHTML = '<option value="">No editions published</option>';
      select.disabled = true;
    } else {
      select.disabled = false;
      select.innerHTML = reports
        .map(
          (r) =>
            `<option value="${escapeHtml(r.id)}">${escapeHtml(wbLib.formatEditionOptionLabel(r))}</option>`,
        )
        .join("");
      if (!activeWeeklyReportId || !reports.some((r) => r.id === activeWeeklyReportId)) {
        activeWeeklyReportId = reports[0].id;
      }
      select.value = activeWeeklyReportId;
    }
  }

  const idx = reports.findIndex((r) => r.id === activeWeeklyReportId);
  if (prevBtn) prevBtn.disabled = idx < 0 || idx >= reports.length - 1;
  if (nextBtn) nextBtn.disabled = idx <= 0;
}

function formatWeeklySectorCell(industry) {
  const safe = escapeHtml(industry || "-");
  if (!industry || industry === "-") return "-";
  const color = INDUSTRY_COLORS[industry] || "#64748b";
  return `<span class="industry-cell"><span class="industry-dot" style="background:${color}"></span>${safe}</span>`;
}

function formatWeeklyTickerControl(ticker) {
  if (!ticker || ticker === "-") return "-";
  const safeTicker = escapeHtml(ticker);
  if (isTrackedTicker(ticker)) {
    return `<button type="button" class="ticker-link" data-ticker="${safeTicker}">${safeTicker}</button>`;
  }
  return `<span class="wb-watch-card__ticker">${safeTicker}</span>`;
}

function renderWeeklySectorChart(sectors) {
  const canvas = document.getElementById("wbSectorChart");
  const emptyEl = document.getElementById("wbSectorEmpty");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");

  if (wbSectorChartInstance) {
    wbSectorChartInstance.destroy();
    wbSectorChartInstance = null;
  }

  const valid = (sectors || []).filter((s) => isFiniteNum(s.avg_price_change_pct));
  if (!valid.length || typeof Chart === "undefined") {
    canvas.classList.add("hidden");
    if (emptyEl) emptyEl.classList.remove("hidden");
    return;
  }

  canvas.classList.remove("hidden");
  if (emptyEl) emptyEl.classList.add("hidden");

  const sorted = [...valid].sort(
    (a, b) => b.avg_price_change_pct - a.avg_price_change_pct,
  );
  const textColor = getThemeColor("--chart-tick") || "#475569";
  const gridColor = getThemeColor("--chart-grid") || "rgba(148, 163, 184, 0.18)";
  const posColor = getThemeColor("--success") || "#15803d";
  const negColor = getThemeColor("--danger") || "#dc2626";

  wbSectorChartInstance = new Chart(ctx, {
    type: "bar",
    data: {
      labels: sorted.map((s) => s.industry),
      datasets: [
        {
          label: "Avg 1W %",
          data: sorted.map((s) => s.avg_price_change_pct),
          backgroundColor: sorted.map((s) =>
            s.avg_price_change_pct >= 0 ? posColor : negColor,
          ),
          borderRadius: 4,
          maxBarThickness: 28,
        },
      ],
    },
    options: {
      indexAxis: "y",
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          ...getTooltipConfig(),
          callbacks: {
            title: (items) => {
              const s = sorted[items[0]?.dataIndex];
              if (!s) return "";
              return `${s.industry}${isFiniteNum(s.count) ? ` (${s.count} stocks)` : ""}`;
            },
            label: (context) => {
              const s = sorted[context.dataIndex];
              if (!s) return "";
              const lines = [
                `Avg 1W Change: ${formatPercent(s.avg_price_change_pct, 2, true)}`,
              ];
              if (isFiniteNum(s.avg_composite)) {
                lines.push(`Avg Composite: ${s.avg_composite.toFixed(1)}`);
              }
              if (s.top_ticker && isFiniteNum(s.top_change_pct)) {
                lines.push(
                  `Leader: ${s.top_ticker} (${formatPercent(s.top_change_pct, 1, true)})`,
                );
              }
              if (s.lagging_ticker && isFiniteNum(s.lagging_change_pct)) {
                lines.push(
                  `Laggard: ${s.lagging_ticker} (${formatPercent(s.lagging_change_pct, 1, true)})`,
                );
              }
              return lines;
            },
          },
        },
      },
      scales: {
        x: {
          ticks: {
            color: textColor,
            callback: (val) => `${val > 0 ? "+" : ""}${Number(val).toFixed(1)}%`,
          },
          grid: { color: gridColor },
        },
        y: {
          ticks: { color: textColor },
          grid: { display: false },
        },
      },
    },
  });
}

function renderWeeklySectorTable(sectors) {
  const tbody = document.getElementById("wb-sectors-body");
  if (!tbody) return;
  if (!sectors || !sectors.length) {
    tbody.innerHTML =
      '<tr><td colspan="6" class="table-empty">No sector breakdown recorded for this edition.</td></tr>';
    return;
  }

  tbody.innerHTML = sectors
    .map((s) => {
      const avgCls = isFiniteNum(s.avg_price_change_pct)
        ? s.avg_price_change_pct > 0
          ? " upside--pos"
          : s.avg_price_change_pct < 0
            ? " upside--neg"
            : ""
        : "";
      const topHtml = s.top_ticker
        ? `${formatWeeklyTickerControl(s.top_ticker)}${isFiniteNum(s.top_change_pct) ? ` <span class="upside--pos">(${escapeHtml(formatPercent(s.top_change_pct, 1, true))})</span>` : ""}`
        : "-";
      const lagHtml = s.lagging_ticker
        ? `${formatWeeklyTickerControl(s.lagging_ticker)}${isFiniteNum(s.lagging_change_pct) ? ` <span class="upside--neg">(${escapeHtml(formatPercent(s.lagging_change_pct, 1, true))})</span>` : ""}`
        : "-";
      return `
        <tr class="table-row">
          <td class="table-cell">${formatWeeklySectorCell(s.industry)}</td>
          <td class="table-cell table-cell--num">${isFiniteNum(s.count) ? s.count : "-"}</td>
          <td class="table-cell table-cell--num table-cell--strong${avgCls}">${isFiniteNum(s.avg_price_change_pct) ? escapeHtml(formatPercent(s.avg_price_change_pct, 2, true)) : "-"}</td>
          <td class="table-cell table-cell--num">${isFiniteNum(s.avg_composite) ? s.avg_composite.toFixed(1) : "-"}</td>
          <td class="table-cell">${topHtml}</td>
          <td class="table-cell">${lagHtml}</td>
        </tr>`;
    })
    .join("");
}

function renderWeeklyPriceMoversTable(report) {
  const tbody = document.getElementById("wb-price-body");
  const summaryEl = document.getElementById("wbPriceSummary");
  const wbLib = window.NordnetWeeklyBrief;

  document
    .querySelectorAll("#wbPriceFilterControls button[data-wb-price-filter]")
    .forEach((btn) => {
      btn.classList.toggle(
        "segmented-btn--active",
        btn.dataset.wbPriceFilter === wbPriceFilter,
      );
    });

  if (!tbody || !wbLib || !report) return;
  const rows = wbLib.selectPriceMovers(report, wbPriceFilter);
  if (summaryEl) {
    summaryEl.textContent = `${rows.length} stock${rows.length === 1 ? "" : "s"}`;
  }
  if (!rows.length) {
    tbody.innerHTML =
      '<tr><td colspan="8" class="table-empty">No price movers available for this filter.</td></tr>';
    return;
  }

  tbody.innerHTML = rows
    .map((m) => {
      const tracked = isTrackedTicker(m.ticker);
      const safeTicker = escapeHtml(m.ticker);
      const pctCls = isFiniteNum(m.change_pct)
        ? m.change_pct > 0
          ? " upside--pos"
          : m.change_pct < 0
            ? " upside--neg"
            : ""
        : "";
      return `
        <tr class="table-row"${tracked ? ` data-ticker="${safeTicker}"` : ""}>
          <td class="table-cell">${formatWeeklyTickerControl(m.ticker)}</td>
          <td class="table-cell">${formatWeeklySectorCell(m.industry)}</td>
          <td class="table-cell table-cell--num">${isFiniteNum(m.start_price) ? escapeHtml(formatPrice(m.start_price)) : "-"}</td>
          <td class="table-cell table-cell--num">${isFiniteNum(m.end_price) ? escapeHtml(formatPrice(m.end_price)) : "-"}</td>
          <td class="table-cell table-cell--num table-cell--strong${pctCls}">${isFiniteNum(m.change_pct) ? escapeHtml(formatPercent(m.change_pct, 2, true)) : "-"}</td>
          <td class="table-cell table-cell--num">${isFiniteNum(m.composite_score) ? m.composite_score.toFixed(1) : "-"}</td>
          <td class="table-cell table-cell--num">${isFiniteNum(m.rank) ? `#${Math.round(m.rank)}` : "-"}</td>
          <td class="table-cell wb-note-cell">${escapeHtml(m.note || "-")}</td>
        </tr>`;
    })
    .join("");
}

function renderWeeklyScoreMoversTable(report) {
  const tbody = document.getElementById("wb-score-body");
  const summaryEl = document.getElementById("wbScoreSummary");
  const wbLib = window.NordnetWeeklyBrief;

  document
    .querySelectorAll("#wbScoreFilterControls button[data-wb-score-filter]")
    .forEach((btn) => {
      btn.classList.toggle(
        "segmented-btn--active",
        btn.dataset.wbScoreFilter === wbScoreFilter,
      );
    });

  if (!tbody || !wbLib || !report) return;
  const rows = wbLib.selectScoreMovers(report, wbScoreFilter);
  if (summaryEl) {
    summaryEl.textContent = `${rows.length} stock${rows.length === 1 ? "" : "s"}`;
  }
  if (!rows.length) {
    tbody.innerHTML =
      '<tr><td colspan="8" class="table-empty">No score movers available for this filter.</td></tr>';
    return;
  }

  tbody.innerHTML = rows
    .map((m) => {
      const tracked = isTrackedTicker(m.ticker);
      const safeTicker = escapeHtml(m.ticker);
      const scoreShift =
        isFiniteNum(m.start_score) && isFiniteNum(m.end_score)
          ? `${m.start_score.toFixed(1)} → ${m.end_score.toFixed(1)}`
          : "-";
      const scoreDeltaText = isFiniteNum(m.score_delta)
        ? `${m.score_delta > 0 ? "+" : ""}${m.score_delta.toFixed(1)}`
        : "-";
      const scoreDeltaCls = isFiniteNum(m.score_delta)
        ? m.score_delta > 0
          ? " upside--pos"
          : m.score_delta < 0
            ? " upside--neg"
            : ""
        : "";
      const rankShift =
        isFiniteNum(m.start_rank) && isFiniteNum(m.end_rank)
          ? `#${Math.round(m.start_rank)} → #${Math.round(m.end_rank)}`
          : "-";
      let rankDeltaText = "-";
      let rankDeltaCls = "";
      if (isFiniteNum(m.rank_delta)) {
        const rd = Math.round(m.rank_delta);
        if (rd > 0) {
          rankDeltaText = `▲ +${rd}`;
          rankDeltaCls = " upside--pos";
        } else if (rd < 0) {
          rankDeltaText = `▼ ${rd}`;
          rankDeltaCls = " upside--neg";
        } else {
          rankDeltaText = "0";
        }
      }
      const pctCls = isFiniteNum(m.price_change_pct)
        ? m.price_change_pct > 0
          ? " upside--pos"
          : m.price_change_pct < 0
            ? " upside--neg"
            : ""
        : "";

      return `
        <tr class="table-row"${tracked ? ` data-ticker="${safeTicker}"` : ""}>
          <td class="table-cell">${formatWeeklyTickerControl(m.ticker)}</td>
          <td class="table-cell">${formatWeeklySectorCell(m.industry)}</td>
          <td class="table-cell table-cell--num">${escapeHtml(scoreShift)}</td>
          <td class="table-cell table-cell--num table-cell--strong${scoreDeltaCls}">${escapeHtml(scoreDeltaText)}</td>
          <td class="table-cell table-cell--num">${escapeHtml(rankShift)}</td>
          <td class="table-cell table-cell--num table-cell--strong${rankDeltaCls}">${escapeHtml(rankDeltaText)}</td>
          <td class="table-cell table-cell--num${pctCls}">${isFiniteNum(m.price_change_pct) ? escapeHtml(formatPercent(m.price_change_pct, 2, true)) : "-"}</td>
          <td class="table-cell wb-note-cell">${escapeHtml(m.note || "-")}</td>
        </tr>`;
    })
    .join("");
}

function renderWeeklyWatchGrid(report) {
  const panelEl = document.getElementById("wbWatchPanel");
  const gridEl = document.getElementById("wbWatchGrid");
  if (!gridEl) return;
  const items = report?.market_watch || [];
  if (panelEl) panelEl.classList.toggle("hidden", items.length === 0);
  if (!items.length) {
    gridEl.innerHTML = "";
    return;
  }

  gridEl.innerHTML = items
    .map((item) => {
      const catLower = String(item.category || "").toLowerCase();
      const tagMod = catLower.includes("ipo")
        ? "wb-tag--ipo"
        : catLower.includes("listing") || catLower.includes("transfer")
          ? "wb-tag--listing"
          : "wb-tag--watch";
      const tracked = isTrackedTicker(item.ticker);
      const trackedPill = tracked
        ? '<span class="bt-active-pill">Tracked</span>'
        : "";
      const metaParts = [item.sector, item.market].filter(
        (v) => v && v !== "-",
      );
      return `
        <article class="wb-watch-card">
          <div class="wb-watch-card__top">
            <div class="wb-watch-card__id">
              ${formatWeeklyTickerControl(item.ticker)}
              ${trackedPill}
            </div>
            <span class="wb-tag ${tagMod}">${escapeHtml(item.category)}</span>
          </div>
          <div class="wb-watch-card__company">${escapeHtml(item.company)}</div>
          ${metaParts.length ? `<div class="wb-watch-card__meta">${escapeHtml(metaParts.join(" · "))}</div>` : ""}
          <p class="wb-watch-card__note">${escapeHtml(item.note)}</p>
        </article>`;
    })
    .join("");
}

function renderWeeklyView() {
  const wbLib = window.NordnetWeeklyBrief;
  const emptyEl = document.getElementById("wbEmptyState");
  const contentEl = document.getElementById("wbContent");
  const metaEl = document.getElementById("wbMetaText");

  populateWeeklyEditionSelector();

  const report = wbLib
    ? wbLib.getReportById(weeklyReportsState, activeWeeklyReportId)
    : null;

  if (!report) {
    if (emptyEl) emptyEl.classList.remove("hidden");
    if (contentEl) contentEl.classList.add("hidden");
    if (metaEl) metaEl.textContent = "0 editions";
    return;
  }

  activeWeeklyReportId = report.id;
  if (emptyEl) emptyEl.classList.add("hidden");
  if (contentEl) contentEl.classList.remove("hidden");

  const rangeText = wbLib.formatShortDateRange(
    report.period_start,
    report.period_end,
  );
  if (metaEl) {
    const sessText = isFiniteNum(report.trading_sessions)
      ? `${report.trading_sessions} session${report.trading_sessions === 1 ? "" : "s"}`
      : "";
    metaEl.textContent = [rangeText, sessText, `Published ${report.published_at || report.period_end}`]
      .filter(Boolean)
      .join(" · ");
  }

  // Executive summary card reusing bt-verdict-card styles
  const summaryCard = document.getElementById("wbSummaryCard");
  const eyebrowEl = document.getElementById("wbEyebrow");
  const badgeEl = document.getElementById("wbSentimentBadge");
  const headlineEl = document.getElementById("wbHeadline");
  const summaryTextEl = document.getElementById("wbSummaryText");
  const highlightsEl = document.getElementById("wbHighlights");

  const tier = wbLib.mapSentimentTier(report.sentiment);
  if (summaryCard) {
    summaryCard.className = "bt-verdict-card";
    if (tier !== "neutral") summaryCard.classList.add(`bt-verdict-card--${tier}`);
  }
  if (eyebrowEl) {
    eyebrowEl.textContent = `Weekly AI Brief · ${report.id}`;
  }
  if (badgeEl) {
    badgeEl.className = `bt-verdict-badge bt-verdict-badge--${tier}`;
    badgeEl.textContent = report.sentiment_label || "Market Pulse";
  }
  if (headlineEl) headlineEl.textContent = report.title;
  if (summaryTextEl) summaryTextEl.textContent = report.executive_summary || "-";
  if (highlightsEl) {
    highlightsEl.innerHTML = (report.highlights || [])
      .map((item) => `<li>${escapeHtml(item)}</li>`)
      .join("");
    highlightsEl.classList.toggle("hidden", !(report.highlights || []).length);
  }

  // 4 KPI Cards
  const p = report.market_pulse || {};
  const mktEl = document.getElementById("wb-kpi-market");
  const mktSub = document.getElementById("wb-kpi-market-sub");
  if (mktEl && mktSub) {
    if (isFiniteNum(p.mean_return_pct)) {
      mktEl.textContent = formatPercent(p.mean_return_pct, 2, true);
      setSignedKpiClass(mktEl, p.mean_return_pct);
      const medPart = isFiniteNum(p.median_return_pct)
        ? `Median ${formatPercent(p.median_return_pct, 2, true)}`
        : "";
      const cntPart = isFiniteNum(p.compared_count)
        ? `${p.compared_count} stocks`
        : "";
      mktSub.textContent = [medPart, cntPart].filter(Boolean).join(" · ") || "-";
    } else {
      mktEl.textContent = "-";
      mktSub.textContent = "-";
    }
  }

  const breadthEl = document.getElementById("wb-kpi-breadth");
  const breadthSub = document.getElementById("wb-kpi-breadth-sub");
  if (breadthEl && breadthSub) {
    const adv = p.advancers ?? 0;
    const dec = p.decliners ?? 0;
    const flat = p.flat ?? 0;
    const total = adv + dec + flat;
    if (total > 0) {
      const advPct = Math.round((adv / total) * 100);
      breadthEl.textContent = `${advPct}% Up`;
      breadthEl.classList.remove("kpi-value--success", "kpi-value--danger", "kpi-value--accent");
      breadthEl.classList.add(adv >= dec ? "kpi-value--success" : "kpi-value--danger");
      breadthSub.textContent = `${adv} adv · ${dec} dec · ${flat} flat`;
    } else {
      breadthEl.textContent = "-";
      breadthSub.textContent = "-";
    }
  }

  const secEl = document.getElementById("wb-kpi-sector");
  const secSub = document.getElementById("wb-kpi-sector-sub");
  if (secEl && secSub) {
    secEl.textContent = p.top_sector || "-";
    const topPart = isFiniteNum(p.top_sector_return_pct)
      ? formatPercent(p.top_sector_return_pct, 2, true)
      : "";
    const lagPart =
      p.lagging_sector && isFiniteNum(p.lagging_sector_return_pct)
        ? `Lag: ${p.lagging_sector} ${formatPercent(p.lagging_sector_return_pct, 2, true)}`
        : "";
    secSub.textContent = [topPart, lagPart].filter(Boolean).join(" · ") || "-";
  }

  const leaderBtn = document.getElementById("wb-kpi-leader-btn");
  const leaderSub = document.getElementById("wb-kpi-leader-sub");
  if (leaderBtn && leaderSub) {
    const leaderTicker = p.top_ranked_ticker || "";
    leaderBtn.textContent = leaderTicker || "-";
    leaderBtn.dataset.ticker = isTrackedTicker(leaderTicker) ? leaderTicker : "";
    leaderBtn.disabled = !isTrackedTicker(leaderTicker);
    leaderSub.textContent = isFiniteNum(p.top_ranked_score)
      ? `Composite ${p.top_ranked_score.toFixed(1)}`
      : "-";
  }

  renderWeeklySectorChart(report.sectors);
  renderWeeklySectorTable(report.sectors);
  renderWeeklyPriceMoversTable(report);
  renderWeeklyScoreMoversTable(report);
  renderWeeklyWatchGrid(report);
}

function setActiveView(viewName, updateHash = true) {
  const normalized =
    viewName === "backtest"
      ? "backtest"
      : viewName === "portfolio"
        ? "portfolio"
        : viewName === "weekly"
          ? "weekly"
          : "screener";
  activeView = normalized;

  const screenerEl = document.getElementById("screenerView");
  const backtestEl = document.getElementById("backtestView");
  const portfolioEl = document.getElementById("portfolioView");
  const weeklyEl = document.getElementById("weeklyView");
  if (screenerEl) screenerEl.classList.toggle("hidden", normalized !== "screener");
  if (backtestEl) backtestEl.classList.toggle("hidden", normalized !== "backtest");
  if (portfolioEl) portfolioEl.classList.toggle("hidden", normalized !== "portfolio");
  if (weeklyEl) weeklyEl.classList.toggle("hidden", normalized !== "weekly");

  document.querySelectorAll("#viewNav button[data-view]").forEach((btn) => {
    const active = btn.dataset.view === normalized;
    btn.classList.toggle("view-tab--active", active);
    btn.setAttribute("aria-selected", String(active));
  });

  if (updateHash) {
    const targetHash = `#${normalized}`;
    if (window.location.hash !== targetHash && window.history?.replaceState) {
      window.history.replaceState(null, "", targetHash);
    }
  }

  if (normalized === "backtest") {
    if (masterData.length) {
      renderBacktestView();
    }
  } else if (normalized === "portfolio") {
    if (masterData.length) {
      renderPortfolioView();
    }
  } else if (normalized === "weekly") {
    renderWeeklyView();
  } else {
    chartInstance?.resize();
    riskRewardChartInstance?.resize();
  }
}

document.getElementById("viewNav")?.addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-view]");
  if (!btn) return;
  setActiveView(btn.dataset.view);
});

window.addEventListener("hashchange", () => {
  if (window.location.hash === "#backtest") {
    setActiveView("backtest", false);
  } else if (window.location.hash === "#portfolio") {
    setActiveView("portfolio", false);
  } else if (window.location.hash === "#weekly") {
    setActiveView("weekly", false);
  } else if (window.location.hash === "#screener" || !window.location.hash) {
    setActiveView("screener", false);
  }
});

document
  .getElementById("btScoreControls")
  ?.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-bt-score]");
    if (!btn) return;
    btScoreKey = btn.dataset.btScore === "value" ? "value" : "composite";
    renderBacktestView();
  });

document
  .getElementById("btHorizonControls")
  ?.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-bt-horizon]");
    if (!btn) return;
    const val = Number(btn.dataset.btHorizon);
    if ([10, 20, 40, 60].includes(val)) {
      btHorizon = val;
      renderBacktestView();
    }
  });

document
  .getElementById("btCadenceControls")
  ?.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-bt-cadence]");
    if (!btn) return;
    const val = Number(btn.dataset.btCadence);
    if ([10, 20, 40].includes(val)) {
      btCadence = val;
      renderBacktestView();
    }
  });

document
  .getElementById("btFullUniverseToggle")
  ?.addEventListener("change", (e) => {
    btFullUniverseOnly = Boolean(e.target.checked);
    renderBacktestView();
  });

document
  .getElementById("btPickFilterControls")
  ?.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-bt-pick-filter]");
    if (!btn) return;
    const f = btn.dataset.btPickFilter;
    if (f === "min5" || f === "all" || f === "current") {
      btPickFilter = f;
      renderBacktestView();
    }
  });

document
  .getElementById("bt-picks-head")
  ?.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-bt-sort]");
    if (!btn) return;
    const key = btn.dataset.btSort;
    if (btPickSortKey === key) {
      btPickSortAsc = !btPickSortAsc;
    } else {
      btPickSortKey = key;
      btPickSortAsc = key === "ticker" || key === "industry" || key === "latestRank";
    }
    renderBtPicksTable();
  });

document
  .getElementById("bt-picks-body")
  ?.addEventListener("click", (e) => {
    const tickerBtn = e.target.closest("button[data-ticker]");
    if (tickerBtn) {
      openTrendModal(tickerBtn.dataset.ticker, tickerBtn);
      return;
    }
    const row = e.target.closest("tr[data-ticker]");
    if (row && row.dataset.ticker) {
      openTrendModal(
        row.dataset.ticker,
        row.querySelector("button[data-ticker]") || row,
      );
    }
  });

// --- PHASE C2: PAPER PORTFOLIO SIMULATOR ---
function loadPaperPortfolio(validTickerSet) {
  const pfLib = window.NordnetPortfolio;
  if (!pfLib) return { version: 1, initialCash: 10000, trades: [] };
  try {
    const raw = localStorage.getItem(PORTFOLIO_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return pfLib.validateImportedPortfolio(parsed, validTickerSet);
    }
  } catch {
    // Fall back to empty portfolio on corrupted localStorage
  }
  return pfLib.createEmptyPortfolio(pfLib.DEFAULT_INITIAL_CASH);
}

function savePaperPortfolio() {
  try {
    localStorage.setItem(PORTFOLIO_STORAGE_KEY, JSON.stringify(paperPortfolio));
  } catch {
    // Ignore storage errors
  }
}

function updatePortfolioNavBadge() {
  const badge = document.getElementById("nav-portfolio-count");
  if (!badge) return;
  const pfLib = window.NordnetPortfolio;
  if (!pfLib || !masterData.length) {
    badge.classList.add("hidden");
    return;
  }
  const state = pfLib.computePortfolioState(
    paperPortfolio,
    buildLatestPricesMap(),
    historicalData,
    latestSnapshotDate,
  );
  badge.textContent = String(state.openCount);
  badge.classList.toggle("hidden", state.openCount === 0);
}

function showPortfolioFeedback(message, isError = false) {
  const el = document.getElementById("pfOrderFeedback");
  if (!el) return;
  if (pfFeedbackTimer) {
    clearTimeout(pfFeedbackTimer);
    pfFeedbackTimer = null;
  }
  el.textContent = message;
  el.classList.remove("hidden", "pf-feedback--ok", "pf-feedback--error");
  el.classList.add(isError ? "pf-feedback--error" : "pf-feedback--ok");
  pfFeedbackTimer = setTimeout(() => {
    el.classList.add("hidden");
  }, 5000);
}

function populatePortfolioSelectors() {
  const tickerSel = document.getElementById("pfTickerSelect");
  const dateSel = document.getElementById("pfDateSelect");
  if (tickerSel) {
    const prevVal = tickerSel.value;
    const sortedStocks = [...masterData].sort((a, b) =>
      String(a.Ticker || "").localeCompare(String(b.Ticker || "")),
    );
    tickerSel.innerHTML = sortedStocks
      .map((s) => {
        const priceText = isFiniteNum(s["Current Price"])
          ? formatPrice(s["Current Price"])
          : "-";
        return `<option value="${escapeHtml(s.Ticker)}">${escapeHtml(s.Ticker)} — ${escapeHtml(s.Industry || "Other")} (${escapeHtml(priceText)})</option>`;
      })
      .join("");
    if (prevVal && sortedStocks.some((s) => s.Ticker === prevVal)) {
      tickerSel.value = prevVal;
    }
  }

  if (dateSel) {
    const prevDate = dateSel.value;
    const histDates = Array.isArray(historicalData?.dates)
      ? [...historicalData.dates].reverse()
      : [];
    const options = [];
    if (latestSnapshotDate) {
      options.push(
        `<option value="${escapeHtml(latestSnapshotDate)}">${escapeHtml(latestSnapshotDate)} (Latest Snapshot)</option>`,
      );
    }
    histDates.forEach((d) => {
      if (d !== latestSnapshotDate) {
        options.push(`<option value="${escapeHtml(d)}">${escapeHtml(d)}</option>`);
      }
    });
    dateSel.innerHTML = options.join("");
    if (prevDate) {
      const hasPrev = [...dateSel.options].some((o) => o.value === prevDate);
      if (hasPrev) dateSel.value = prevDate;
    }
  }
}

function getPortfolioStateAsOf(dateStr) {
  const pfLib = window.NordnetPortfolio;
  if (!pfLib) return null;
  const subTrades = dateStr
    ? paperPortfolio.trades.filter((t) => t.date <= dateStr)
    : paperPortfolio.trades;
  return pfLib.computePortfolioState(
    { ...paperPortfolio, trades: subTrades },
    buildLatestPricesMap(),
    historicalData,
    dateStr || latestSnapshotDate,
  );
}

function updateOrderPreview() {
  const pfLib = window.NordnetPortfolio;
  const ticker = document.getElementById("pfTickerSelect")?.value;
  const dateStr = document.getElementById("pfDateSelect")?.value || latestSnapshotDate;
  const amount = Number(document.getElementById("pfAmountInput")?.value);
  const previewEl = document.getElementById("pfOrderPreview");
  const submitBtn = document.getElementById("pfExecuteTradeBtn");

  document
    .querySelectorAll("#pfSideControls button[data-pf-side]")
    .forEach((btn) => {
      btn.classList.toggle("segmented-btn--active", btn.dataset.pfSide === pfSide);
    });
  if (submitBtn) {
    submitBtn.textContent = pfSide === "SELL" ? "Execute Sell" : "Execute Buy";
  }

  if (!pfLib || !previewEl || !ticker) return;

  const { price, resolvedDate } = pfLib.getPriceForTickerOnDate(
    ticker,
    dateStr,
    historicalData,
    buildLatestPricesMap(),
    latestSnapshotDate,
  );
  const asOfState = getPortfolioStateAsOf(dateStr);
  const cashAvail = asOfState ? asOfState.cash : paperPortfolio.initialCash;
  const held = asOfState?.holdings.find((h) => h.ticker === ticker);
  const heldShares = held ? held.shares : 0;

  if (!isFiniteNum(price) || price <= 0) {
    previewEl.textContent = `No price data available for ${ticker} on ${dateStr}.`;
    return;
  }

  const sharesEst = isFiniteNum(amount) && amount > 0 ? amount / price : 0;
  const dateNote =
    resolvedDate && resolvedDate !== dateStr ? ` (close ${resolvedDate})` : "";
  if (pfSide === "BUY") {
    previewEl.textContent = `${sharesEst.toFixed(3)} shares @ ${formatPrice(price)}${dateNote} · Cash available: €${cashAvail.toFixed(2)}`;
  } else {
    const heldVal = heldShares * price;
    previewEl.textContent = `${sharesEst.toFixed(3)} shares @ ${formatPrice(price)}${dateNote} · Held on date: ${heldShares.toFixed(3)} sh (€${heldVal.toFixed(2)})`;
  }
}

function executePaperOrder() {
  const pfLib = window.NordnetPortfolio;
  if (!pfLib) return;
  const ticker = document.getElementById("pfTickerSelect")?.value;
  const dateStr = document.getElementById("pfDateSelect")?.value || latestSnapshotDate;
  const amount = Number(document.getElementById("pfAmountInput")?.value);

  if (!ticker || !dateStr) {
    showPortfolioFeedback("Select a valid stock and trade date.", true);
    return;
  }
  if (!isFiniteNum(amount) || amount <= 0) {
    showPortfolioFeedback("Enter a positive EUR amount.", true);
    return;
  }

  const { price } = pfLib.getPriceForTickerOnDate(
    ticker,
    dateStr,
    historicalData,
    buildLatestPricesMap(),
    latestSnapshotDate,
  );
  if (!isFiniteNum(price) || price <= 0) {
    showPortfolioFeedback(`No price found for ${ticker} on ${dateStr}.`, true);
    return;
  }

  const asOfState = getPortfolioStateAsOf(dateStr);
  if (pfSide === "BUY") {
    if (amount > asOfState.cash + 0.01) {
      showPortfolioFeedback(
        `Insufficient cash (€${asOfState.cash.toFixed(2)} available on ${dateStr}).`,
        true,
      );
      return;
    }
    const cleanAmount = Math.min(amount, asOfState.cash);
    const shares = cleanAmount / price;
    paperPortfolio.trades.push({
      id: `tr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      date: dateStr,
      ticker,
      side: "BUY",
      shares,
      price,
      amount: Number(cleanAmount.toFixed(2)),
    });
    showPortfolioFeedback(
      `Bought ${shares.toFixed(3)} ${ticker} @ ${formatPrice(price)} (${dateStr}).`,
    );
  } else {
    const held = asOfState.holdings.find((h) => h.ticker === ticker);
    if (!held || held.shares <= 0) {
      showPortfolioFeedback(`No shares of ${ticker} held on ${dateStr}.`, true);
      return;
    }
    const maxSellValue = held.shares * price;
    if (amount > maxSellValue + 0.05) {
      showPortfolioFeedback(
        `Requested €${amount.toFixed(2)} exceeds held value (€${maxSellValue.toFixed(2)}).`,
        true,
      );
      return;
    }
    const isFullClose = Math.abs(amount - maxSellValue) <= 0.05 || amount >= maxSellValue;
    const shares = isFullClose ? held.shares : amount / price;
    const execAmount = shares * price;
    paperPortfolio.trades.push({
      id: `tr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      date: dateStr,
      ticker,
      side: "SELL",
      shares,
      price,
      amount: Number(execAmount.toFixed(2)),
    });
    showPortfolioFeedback(
      `Sold ${shares.toFixed(3)} ${ticker} @ ${formatPrice(price)} (${dateStr}).`,
    );
  }

  paperPortfolio.trades = pfLib.sortTradesChronologically(paperPortfolio.trades);
  savePaperPortfolio();
  updatePortfolioNavBadge();
  renderPortfolioView();
}

function getTop10TickersForDate(dateStr) {
  if (!dateStr || dateStr === latestSnapshotDate) {
    return [...masterData]
      .sort((a, b) => (a["Current Rank"] ?? 9999) - (b["Current Rank"] ?? 9999))
      .slice(0, 10)
      .map((s) => s.Ticker);
  }
  const dates = historicalData?.dates || [];
  let targetIdx = -1;
  for (let i = dates.length - 1; i >= 0; i--) {
    if (dates[i] <= dateStr) {
      targetIdx = i;
      break;
    }
  }
  if (targetIdx < 0) return [];
  const scored = [];
  for (const [ticker, entry] of Object.entries(historicalData?.tickers || {})) {
    const pos = entry.idx?.indexOf(targetIdx);
    if (pos === undefined || pos < 0) continue;
    const comp = entry.composite?.[pos];
    const p = entry.price?.[pos];
    if (isFiniteNum(comp) && isFiniteNum(p) && p > 0) {
      scored.push({ ticker, comp });
    }
  }
  scored.sort((a, b) => b.comp - a.comp || a.ticker.localeCompare(b.ticker));
  return scored.slice(0, 10).map((item) => item.ticker);
}

function buyBasketEqualWeight(tickers, label, tradeDateOverride = null) {
  const pfLib = window.NordnetPortfolio;
  if (!pfLib) return;
  const dateStr =
    tradeDateOverride || document.getElementById("pfDateSelect")?.value || latestSnapshotDate;
  const latestMap = buildLatestPricesMap();
  const asOfState = getPortfolioStateAsOf(dateStr);
  const availCash = asOfState ? asOfState.cash : paperPortfolio.initialCash;

  if (availCash <= 1) {
    showPortfolioFeedback(
      `No virtual cash available to ${label} (€${availCash.toFixed(2)} left).`,
      true,
    );
    return;
  }

  const eligible = [];
  for (const ticker of tickers) {
    const { price } = pfLib.getPriceForTickerOnDate(
      ticker,
      dateStr,
      historicalData,
      latestMap,
      latestSnapshotDate,
    );
    if (isFiniteNum(price) && price > 0) {
      eligible.push({ ticker, price });
    }
  }

  if (!eligible.length) {
    showPortfolioFeedback(`No eligible priced stocks found for ${label}.`, true);
    return;
  }

  const allocPerStock = availCash / eligible.length;
  eligible.forEach((item, idx) => {
    paperPortfolio.trades.push({
      id: `tr_${Date.now()}_${idx}_${item.ticker}`,
      date: dateStr,
      ticker: item.ticker,
      side: "BUY",
      shares: allocPerStock / item.price,
      price: item.price,
      amount: Number(allocPerStock.toFixed(2)),
    });
  });

  paperPortfolio.trades = pfLib.sortTradesChronologically(paperPortfolio.trades);
  savePaperPortfolio();
  updatePortfolioNavBadge();
  showPortfolioFeedback(
    `${label}: bought ${eligible.length} stocks (~€${allocPerStock.toFixed(0)} each on ${dateStr}).`,
  );
  if (activeView === "portfolio") {
    renderPortfolioView();
  }
}

function renderPfEquityChart(curve, initialCash) {
  const canvas = document.getElementById("pfEquityChart");
  const emptyEl = document.getElementById("pfEquityEmpty");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");

  if (pfEquityChartInstance) {
    pfEquityChartInstance.destroy();
    pfEquityChartInstance = null;
  }

  if (!curve || !curve.dates.length) {
    canvas.classList.add("hidden");
    emptyEl?.classList.remove("hidden");
    return;
  }

  canvas.classList.remove("hidden");
  emptyEl?.classList.add("hidden");

  const textColor = getThemeColor("--chart-tick");
  const gridColor = getThemeColor("--chart-grid");
  const legendColor = getThemeColor("--chart-legend");
  const pointRad = curve.dates.length <= 5 ? 4 : curve.dates.length > 40 ? 0 : 2;

  pfEquityChartInstance = new Chart(ctx, {
    type: "line",
    data: {
      labels: curve.dates,
      datasets: [
        {
          label: "Paper Portfolio (€)",
          data: curve.portfolioEquity,
          borderColor: "#10b981",
          backgroundColor: "rgba(16, 185, 129, 0.14)",
          fill: true,
          borderWidth: 2.5,
          pointRadius: pointRad,
          pointHoverRadius: 5,
          tension: 0.15,
        },
        {
          label: "Equal-Weight Market (€)",
          data: curve.benchmarkEquity,
          borderColor: "#94a3b8",
          backgroundColor: "#94a3b8",
          borderDash: [5, 4],
          borderWidth: 2,
          pointRadius: pointRad,
          pointHoverRadius: 4,
          tension: 0.15,
          fill: false,
        },
      ],
    },
    plugins: [horizontalLinePlugin],
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: "index", intersect: false },
      plugins: {
        horizontalLine: {
          value: initialCash,
          label: `€${Math.round(initialCash).toLocaleString("en-US")} Start`,
          dash: [4, 4],
        },
        legend: {
          labels: {
            color: legendColor,
            usePointStyle: true,
            boxWidth: 8,
            boxHeight: 8,
          },
        },
        tooltip: {
          ...getTooltipConfig(),
          callbacks: {
            label: (context) => {
              const label = context.dataset.label || "";
              const val = context.parsed.y;
              if (!isFiniteNum(val)) return `${label}: -`;
              const pct = initialCash > 0 ? ((val - initialCash) / initialCash) * 100 : 0;
              return `${label}: €${val.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} (${pct >= 0 ? "+" : ""}${pct.toFixed(1)}%)`;
            },
          },
        },
      },
      scales: {
        x: {
          ticks: { color: textColor, maxTicksLimit: 10 },
          grid: { color: gridColor },
        },
        y: {
          ticks: {
            color: textColor,
            callback: (val) => `€${Math.round(val).toLocaleString("en-US")}`,
          },
          grid: { color: gridColor },
        },
      },
    },
  });
}

function renderPfHoldingsTable(state) {
  const tbody = document.getElementById("pf-holdings-body");
  const summaryEl = document.getElementById("pfHoldingsSummary");
  if (!tbody) return;

  if (summaryEl) {
    summaryEl.textContent = `${state.openCount} position${state.openCount === 1 ? "" : "s"} · €${state.holdingsValue.toFixed(2)} invested`;
  }

  if (!state.holdings.length) {
    tbody.innerHTML =
      '<tr><td colspan="10" class="table-empty">No open holdings yet. Use the ticket above or click Buy Top 10.</td></tr>';
    return;
  }

  const sectorByTicker = new Map(masterData.map((s) => [s.Ticker, s.Industry || "-"]));
  tbody.innerHTML = state.holdings
    .map((h) => {
      const safeTicker = escapeHtml(h.ticker);
      const ind = sectorByTicker.get(h.ticker) || "-";
      const color = INDUSTRY_COLORS[ind] || "#64748b";
      const sectorHtml =
        ind !== "-"
          ? `<span class="industry-cell"><span class="industry-dot" style="background:${color}"></span>${escapeHtml(ind)}</span>`
          : "-";
      const pnlCls =
        h.unrealizedPnL > 0 ? " upside--pos" : h.unrealizedPnL < 0 ? " upside--neg" : "";
      const sign = h.unrealizedPnL > 0 ? "+" : h.unrealizedPnL < 0 ? "-" : "";
      const pnlText = `${sign}€${Math.abs(h.unrealizedPnL).toFixed(2)}`;
      return `
        <tr class="table-row" data-ticker="${safeTicker}">
          <td class="table-cell"><button type="button" class="ticker-link" data-ticker="${safeTicker}">${safeTicker}</button></td>
          <td class="table-cell">${sectorHtml}</td>
          <td class="table-cell table-cell--num">${h.shares.toFixed(3)}</td>
          <td class="table-cell table-cell--num">${escapeHtml(formatPrice(h.avgCost))}</td>
          <td class="table-cell table-cell--num">${escapeHtml(formatPrice(h.currentPrice))}</td>
          <td class="table-cell table-cell--num">€${h.marketValue.toFixed(2)}</td>
          <td class="table-cell table-cell--num">${h.weightPct.toFixed(1)}%</td>
          <td class="table-cell table-cell--num table-cell--strong${pnlCls}">${escapeHtml(pnlText)}</td>
          <td class="table-cell table-cell--num table-cell--strong${pnlCls}">${escapeHtml(formatPercent(h.unrealizedPct, 1, true))}</td>
          <td class="table-cell table-cell--num">
            <span class="pf-row-actions">
              <button type="button" class="secondary-btn secondary-btn--sm" data-pf-buy-more="${safeTicker}">+ Buy</button>
              <button type="button" class="secondary-btn secondary-btn--sm" data-pf-sell-all="${safeTicker}">Sell All</button>
            </span>
          </td>
        </tr>`;
    })
    .join("");
}

function renderPfTradesTable(state) {
  const tbody = document.getElementById("pf-trades-body");
  const summaryEl = document.getElementById("pfTradesSummary");
  if (!tbody) return;

  if (summaryEl) {
    summaryEl.textContent = `${state.tradeCount} trade${state.tradeCount === 1 ? "" : "s"}`;
  }

  if (!state.trades.length) {
    tbody.innerHTML =
      '<tr><td colspan="7" class="table-empty">No paper trades recorded yet.</td></tr>';
    return;
  }

  tbody.innerHTML = [...state.trades]
    .reverse()
    .map((t) => {
      const safeTicker = escapeHtml(t.ticker);
      const safeId = escapeHtml(t.id);
      const sideBadge =
        t.side === "BUY"
          ? '<span class="pf-side-badge pf-side-badge--buy">BUY</span>'
          : '<span class="pf-side-badge pf-side-badge--sell">SELL</span>';
      const totalAmt = t.shares * t.price;
      return `
        <tr class="table-row" data-ticker="${safeTicker}">
          <td class="table-cell">${escapeHtml(t.date)}</td>
          <td class="table-cell">${sideBadge}</td>
          <td class="table-cell"><button type="button" class="ticker-link" data-ticker="${safeTicker}">${safeTicker}</button></td>
          <td class="table-cell table-cell--num">${t.shares.toFixed(3)}</td>
          <td class="table-cell table-cell--num">${escapeHtml(formatPrice(t.price))}</td>
          <td class="table-cell table-cell--num">€${totalAmt.toFixed(2)}</td>
          <td class="table-cell table-cell--num">
            <button type="button" class="secondary-btn secondary-btn--sm" data-pf-delete-trade="${safeId}">Undo</button>
          </td>
        </tr>`;
    })
    .join("");
}

function renderPortfolioView() {
  const pfLib = window.NordnetPortfolio;
  if (!pfLib) return;

  const latestMap = buildLatestPricesMap();
  const state = pfLib.computePortfolioState(
    paperPortfolio,
    latestMap,
    historicalData,
    latestSnapshotDate,
  );
  const curve = pfLib.computePortfolioEquityCurve(
    paperPortfolio,
    historicalData,
    latestSnapshotDate,
    latestMap,
  );

  const cashInput = document.getElementById("pfInitialCashInput");
  if (cashInput) cashInput.value = String(Math.round(state.initialCash));

  const buyWlBtn = document.getElementById("pfBuyWatchlistBtn");
  if (buyWlBtn) {
    buyWlBtn.disabled = watchlist.size === 0;
    buyWlBtn.textContent = watchlist.size
      ? `Buy Watchlist (${watchlist.size})`
      : "Buy Watchlist";
  }

  // KPIs
  const eqEl = document.getElementById("pf-kpi-equity");
  const eqSub = document.getElementById("pf-kpi-equity-sub");
  if (eqEl && eqSub) {
    eqEl.textContent = `€${state.totalEquity.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    eqSub.textContent = `Cash €${state.cash.toFixed(2)} · Holdings €${state.holdingsValue.toFixed(2)}`;
  }

  const pnlEl = document.getElementById("pf-kpi-pnl");
  const pnlSub = document.getElementById("pf-kpi-pnl-sub");
  if (pnlEl && pnlSub) {
    const sign = state.totalPnL > 0 ? "+" : state.totalPnL < 0 ? "-" : "";
    pnlEl.textContent = `${sign}€${Math.abs(state.totalPnL).toFixed(2)}`;
    setSignedKpiClass(pnlEl, state.totalPnL);
    pnlSub.textContent = `${formatPercent(state.totalReturnPct, 2, true)} · Realized €${state.realizedPnL.toFixed(2)}`;
  }

  const alphaEl = document.getElementById("pf-kpi-alpha");
  const alphaSub = document.getElementById("pf-kpi-alpha-sub");
  if (alphaEl && alphaSub) {
    if (isFiniteNum(curve.benchmarkReturnPct) && state.tradeCount > 0) {
      const alpha = state.totalReturnPct - curve.benchmarkReturnPct;
      alphaEl.textContent = formatPercent(alpha, 2, true);
      setSignedKpiClass(alphaEl, alpha);
      alphaSub.textContent = `Port ${formatPercent(state.totalReturnPct, 2, true)} vs Mkt ${formatPercent(curve.benchmarkReturnPct, 2, true)}`;
    } else {
      alphaEl.textContent = "-";
      alphaEl.classList.remove("kpi-value--success", "kpi-value--danger");
      alphaSub.textContent = "Place a trade to compare";
    }
  }

  const posEl = document.getElementById("pf-kpi-positions");
  const posSub = document.getElementById("pf-kpi-positions-sub");
  if (posEl && posSub) {
    posEl.textContent = String(state.openCount);
    posSub.textContent =
      state.openCount > 0
        ? `${state.winCount}/${state.openCount} in profit · ${state.tradeCount} trades`
        : `${state.tradeCount} total trades`;
  }

  updateOrderPreview();
  renderPfEquityChart(curve, state.initialCash);
  renderPfHoldingsTable(state);
  renderPfTradesTable(state);
}

document
  .getElementById("toggleWatchlistPerf")
  ?.addEventListener("change", (e) => {
    showWatchlistPerf = Boolean(e.target.checked);
    saveShowWatchlistPerf();
    syncWatchlistPerformance();
    sortAndRenderTable();
  });

document
  .getElementById("watchlistPaperBuyBtn")
  ?.addEventListener("click", () => {
    if (!watchlist.size) return;
    setActiveView("portfolio");
    buyBasketEqualWeight([...watchlist], "Watchlist Basket", latestSnapshotDate);
  });

document.getElementById("modalPaperBuyBtn")?.addEventListener("click", () => {
  const ticker = activeModalTicker;
  if (!ticker) return;
  closeTrendModal();
  setActiveView("portfolio");
  const sel = document.getElementById("pfTickerSelect");
  if (sel) sel.value = ticker;
  const dateSel = document.getElementById("pfDateSelect");
  if (dateSel && latestSnapshotDate) dateSel.value = latestSnapshotDate;
  pfSide = "BUY";
  updateOrderPreview();
  document.getElementById("pfAmountInput")?.focus();
});

document.getElementById("pfTickerSelect")?.addEventListener("change", updateOrderPreview);
document.getElementById("pfDateSelect")?.addEventListener("change", updateOrderPreview);
document.getElementById("pfAmountInput")?.addEventListener("input", updateOrderPreview);

document.getElementById("pfSideControls")?.addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-pf-side]");
  if (!btn) return;
  pfSide = btn.dataset.pfSide === "SELL" ? "SELL" : "BUY";
  updateOrderPreview();
});

document.getElementById("pfMaxAmountBtn")?.addEventListener("click", () => {
  const pfLib = window.NordnetPortfolio;
  const input = document.getElementById("pfAmountInput");
  const ticker = document.getElementById("pfTickerSelect")?.value;
  const dateStr = document.getElementById("pfDateSelect")?.value || latestSnapshotDate;
  if (!pfLib || !input || !ticker) return;
  const asOf = getPortfolioStateAsOf(dateStr);
  if (pfSide === "BUY") {
    const maxCash = Math.max(0, Math.floor((asOf?.cash ?? 0) * 100) / 100);
    input.value = String(maxCash);
  } else {
    const held = asOf?.holdings.find((h) => h.ticker === ticker);
    const { price } = pfLib.getPriceForTickerOnDate(
      ticker,
      dateStr,
      historicalData,
      buildLatestPricesMap(),
      latestSnapshotDate,
    );
    const maxVal =
      held && isFiniteNum(price) && price > 0 ? (held.shares * price).toFixed(2) : "0";
    input.value = maxVal;
  }
  updateOrderPreview();
});

document.getElementById("pfOrderForm")?.addEventListener("submit", (e) => {
  e.preventDefault();
  executePaperOrder();
});

document.getElementById("pfSetCashBtn")?.addEventListener("click", () => {
  const val = Number(document.getElementById("pfInitialCashInput")?.value);
  if (!isFiniteNum(val) || val < 100) {
    showPortfolioFeedback("Starting capital must be at least €100.", true);
    return;
  }
  paperPortfolio.initialCash = val;
  savePaperPortfolio();
  showPortfolioFeedback(`Starting capital set to €${val.toFixed(0)}.`);
  renderPortfolioView();
});

document.getElementById("pfBuyTop10Btn")?.addEventListener("click", () => {
  const dateStr = document.getElementById("pfDateSelect")?.value || latestSnapshotDate;
  const top10 = getTop10TickersForDate(dateStr);
  buyBasketEqualWeight(top10, "Top 10 Basket", dateStr);
});

document.getElementById("pfBuyWatchlistBtn")?.addEventListener("click", () => {
  if (!watchlist.size) {
    showPortfolioFeedback("Star at least one stock on the Screener first.", true);
    return;
  }
  const dateStr = document.getElementById("pfDateSelect")?.value || latestSnapshotDate;
  buyBasketEqualWeight([...watchlist], "Watchlist Basket", dateStr);
});

document.getElementById("pfResetBtn")?.addEventListener("click", () => {
  const pfLib = window.NordnetPortfolio;
  const initVal = Number(document.getElementById("pfInitialCashInput")?.value) || 10000;
  paperPortfolio = pfLib
    ? pfLib.createEmptyPortfolio(initVal)
    : { version: 1, initialCash: initVal, trades: [] };
  savePaperPortfolio();
  updatePortfolioNavBadge();
  showPortfolioFeedback("Paper portfolio reset.");
  renderPortfolioView();
});

document.getElementById("pfExportBtn")?.addEventListener("click", () => {
  const payload = JSON.stringify(paperPortfolio, null, 2);
  const blob = new Blob([payload], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `nordnet-paper-portfolio-${latestSnapshotDate || "backup"}.json`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  showPortfolioFeedback("Exported paper portfolio JSON.");
});

document.getElementById("pfImportBtn")?.addEventListener("click", () => {
  document.getElementById("pfImportInput")?.click();
});

document.getElementById("pfImportInput")?.addEventListener("change", async (e) => {
  const pfLib = window.NordnetPortfolio;
  const file = e.target.files?.[0];
  e.target.value = "";
  if (!file || !pfLib) return;
  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    const validTickers = new Set(masterData.map((s) => s.Ticker));
    paperPortfolio = pfLib.validateImportedPortfolio(parsed, validTickers);
    savePaperPortfolio();
    updatePortfolioNavBadge();
    renderPortfolioView();
    showPortfolioFeedback(
      `Imported ${paperPortfolio.trades.length} trade(s) successfully.`,
    );
  } catch (err) {
    showPortfolioFeedback(err.message || "Failed to import portfolio JSON.", true);
  }
});

document.getElementById("pf-holdings-body")?.addEventListener("click", (e) => {
  const pfLib = window.NordnetPortfolio;
  const buyMoreBtn = e.target.closest("button[data-pf-buy-more]");
  if (buyMoreBtn) {
    e.stopPropagation();
    const ticker = buyMoreBtn.dataset.pfBuyMore;
    const sel = document.getElementById("pfTickerSelect");
    if (sel && ticker) sel.value = ticker;
    pfSide = "BUY";
    updateOrderPreview();
    document.getElementById("pfAmountInput")?.focus();
    return;
  }

  const sellAllBtn = e.target.closest("button[data-pf-sell-all]");
  if (sellAllBtn && pfLib) {
    e.stopPropagation();
    const ticker = sellAllBtn.dataset.pfSellAll;
    const dateStr = latestSnapshotDate || document.getElementById("pfDateSelect")?.value;
    const state = pfLib.computePortfolioState(
      paperPortfolio,
      buildLatestPricesMap(),
      historicalData,
      latestSnapshotDate,
    );
    const held = state.holdings.find((h) => h.ticker === ticker);
    if (!held || held.shares <= 0) return;
    const { price } = pfLib.getPriceForTickerOnDate(
      ticker,
      dateStr,
      historicalData,
      buildLatestPricesMap(),
      latestSnapshotDate,
    );
    if (!isFiniteNum(price) || price <= 0) {
      showPortfolioFeedback(`No latest price found for ${ticker}.`, true);
      return;
    }
    paperPortfolio.trades.push({
      id: `tr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      date: dateStr,
      ticker,
      side: "SELL",
      shares: held.shares,
      price,
      amount: Number((held.shares * price).toFixed(2)),
    });
    paperPortfolio.trades = pfLib.sortTradesChronologically(paperPortfolio.trades);
    savePaperPortfolio();
    updatePortfolioNavBadge();
    showPortfolioFeedback(`Sold all ${held.shares.toFixed(3)} ${ticker} @ ${formatPrice(price)}.`);
    renderPortfolioView();
    return;
  }

  const tickerBtn = e.target.closest("button[data-ticker]");
  if (tickerBtn) {
    openTrendModal(tickerBtn.dataset.ticker, tickerBtn);
    return;
  }
  const row = e.target.closest("tr[data-ticker]");
  if (row && row.dataset.ticker) {
    openTrendModal(
      row.dataset.ticker,
      row.querySelector("button[data-ticker]") || row,
    );
  }
});

document.getElementById("pf-trades-body")?.addEventListener("click", (e) => {
  const delBtn = e.target.closest("button[data-pf-delete-trade]");
  if (delBtn) {
    e.stopPropagation();
    const id = delBtn.dataset.pfDeleteTrade;
    paperPortfolio.trades = paperPortfolio.trades.filter((t) => t.id !== id);
    savePaperPortfolio();
    updatePortfolioNavBadge();
    showPortfolioFeedback("Removed trade from ledger.");
    renderPortfolioView();
    return;
  }

  const tickerBtn = e.target.closest("button[data-ticker]");
  if (tickerBtn) {
    openTrendModal(tickerBtn.dataset.ticker, tickerBtn);
    return;
  }
  const row = e.target.closest("tr[data-ticker]");
  if (row && row.dataset.ticker) {
    openTrendModal(
      row.dataset.ticker,
      row.querySelector("button[data-ticker]") || row,
    );
  }
});

document.getElementById("wbEditionSelect")?.addEventListener("change", (e) => {
  activeWeeklyReportId = e.target.value || null;
  renderWeeklyView();
});

document.getElementById("wbPrevBtn")?.addEventListener("click", () => {
  const reports = weeklyReportsState.reports || [];
  const idx = reports.findIndex((r) => r.id === activeWeeklyReportId);
  if (idx >= 0 && idx < reports.length - 1) {
    activeWeeklyReportId = reports[idx + 1].id;
    renderWeeklyView();
  }
});

document.getElementById("wbNextBtn")?.addEventListener("click", () => {
  const reports = weeklyReportsState.reports || [];
  const idx = reports.findIndex((r) => r.id === activeWeeklyReportId);
  if (idx > 0) {
    activeWeeklyReportId = reports[idx - 1].id;
    renderWeeklyView();
  }
});

document
  .getElementById("wbPriceFilterControls")
  ?.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-wb-price-filter]");
    if (!btn) return;
    const next = btn.dataset.wbPriceFilter;
    if (next === "gainers" || next === "decliners" || next === "all") {
      wbPriceFilter = next;
      const report = window.NordnetWeeklyBrief?.getReportById(
        weeklyReportsState,
        activeWeeklyReportId,
      );
      if (report) renderWeeklyPriceMoversTable(report);
    }
  });

document
  .getElementById("wbScoreFilterControls")
  ?.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-wb-score-filter]");
    if (!btn) return;
    const next = btn.dataset.wbScoreFilter;
    if (next === "risers" || next === "fallers" || next === "all") {
      wbScoreFilter = next;
      const report = window.NordnetWeeklyBrief?.getReportById(
        weeklyReportsState,
        activeWeeklyReportId,
      );
      if (report) renderWeeklyScoreMoversTable(report);
    }
  });

document.getElementById("weeklyView")?.addEventListener("click", (e) => {
  const tickerBtn = e.target.closest("button[data-ticker]");
  if (tickerBtn) {
    const ticker = tickerBtn.dataset.ticker;
    if (ticker && isTrackedTicker(ticker)) {
      openTrendModal(ticker, tickerBtn);
    }
    return;
  }
  const row = e.target.closest("tr[data-ticker]");
  if (row && row.dataset.ticker && isTrackedTicker(row.dataset.ticker)) {
    openTrendModal(
      row.dataset.ticker,
      row.querySelector("button[data-ticker]") || row,
    );
  }
});

initDashboard();
