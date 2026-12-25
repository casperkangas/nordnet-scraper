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
let lastModalTrigger = null;
let activeTooltipTrigger = null;

const THEME_STORAGE_KEY = "nordnet-theme";
const COLUMNS_STORAGE_KEY = "nordnet-columns-v2";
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
  if (header === "Expected Upside" || header === "1M %" || header === "3M %") {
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
  if (!trendOpen && !glossaryOpen) {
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
  if (pts6.length >= 5) {
    let lo = Infinity;
    let hi = -Infinity;
    for (const pt of pts6) {
      if (pt.price < lo) lo = pt.price;
      if (pt.price > hi) hi = pt.price;
    }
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
  };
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
  const currentRank =
    typeof stock?.["Current Rank"] === "number"
      ? `#${Math.round(stock["Current Rank"])}`
      : "-";
  const compositeScore =
    typeof stock?.["⭐ Composite Score"] === "number"
      ? stock["⭐ Composite Score"].toFixed(1)
      : "-";
  const currentPrice =
    typeof stock?.["Current Price"] === "number"
      ? formatPrice(stock["Current Price"])
      : "-";

  const validPrices = rangedSeries
    .map((pt) => pt.price)
    .filter((p) => typeof p === "number" && !Number.isNaN(p));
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

  const rangeLabel =
    activeTrendRange === "ALL" ? "Period Change" : `${activeTrendRange} Change`;

  statsContainer.innerHTML = `
    <div class="modal-stat">
      <span class="modal-stat__label">Current Rank</span>
      <span class="modal-stat__value">${escapeHtml(currentRank)}</span>
    </div>
    <div class="modal-stat">
      <span class="modal-stat__label">Composite Score</span>
      <span class="modal-stat__value">${escapeHtml(compositeScore)}</span>
    </div>
    <div class="modal-stat">
      <span class="modal-stat__label">Current Price</span>
      <span class="modal-stat__value">${escapeHtml(currentPrice)}</span>
    </div>
    <div class="modal-stat">
      <span class="modal-stat__label">${escapeHtml(rangeLabel)}</span>
      <span class="modal-stat__value${periodChangeClass}">${escapeHtml(periodChangeText)}</span>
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
  modalTitle.textContent = `${ticker}${sectorSuffix} — Historical Trend`;

  const fullSeries = getTickerSeries(ticker);
  const rangedSeries = filterSeriesByRange(fullSeries, activeTrendRange);

  updateModalControlsUI();
  updateModalStats(ticker, rangedSeries);
  renderTrendChart(rangedSeries);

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

document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if (activeModalTicker) {
    closeTrendModal();
    return;
  }
  const methodologyModal = document.getElementById("methodologyModal");
  if (methodologyModal && !methodologyModal.classList.contains("hidden")) {
    closeMethodologyModal();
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
    const [snapRes, histRes] = await Promise.all([
      fetch("data/web_today_snapshot.json"),
      fetch("data/web_historical_timeseries.json").catch(() => null),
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
      const derived = computeDerivedHistoryMetrics(normalized.Ticker);
      Object.assign(normalized, derived);
      const { matched, signalScore } = evaluateStockSignals(normalized);
      normalized._signals = matched;
      normalized._signalScore = signalScore;
      normalized.Consensus = normalized["Adjusted Analyst Rating"] ?? null;
      normalized.Signals = matched.length ? matched.join(",") : null;
      return normalized;
    });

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
    applyFilters();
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
        const safeTicker = escapeHtml(stock.Ticker ?? cellValue ?? "-");
        renderedCell = `<button type="button" data-ticker="${safeTicker}" class="ticker-link" title="Inspect ${safeTicker} historical trend">${safeTicker}</button>`;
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
      } else if (header === "Expected Upside" || header === "1M %" || header === "3M %") {
        if (typeof cellValue === "number" && !Number.isNaN(cellValue)) {
          if (cellValue > 0) classes.push("upside--pos");
          else if (cellValue < 0) classes.push("upside--neg");
        }
        renderedCell = escapeHtml(formatCellValue(header, cellValue, stock));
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
    return matchesSearch && matchesIndustry;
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

initDashboard();
