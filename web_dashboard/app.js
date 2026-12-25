let masterData = [];
let historicalData = { dates: [], tickers: {} };
let currentSortKey = "⭐ Composite Score";
let isAscending = false;
let chartInstance = null;
let riskRewardChartInstance = null;
let trendChartInstance = null;
let activeModalTicker = null;
let activeTrendRange = "ALL";
let activeTrendMode = "score";

const THEME_STORAGE_KEY = "nordnet-theme";
const COLUMNS_STORAGE_KEY = "nordnet-visible-columns";
const SORT_KEY_MAP = {
  "Rank Change": "Rank Change Value",
  "7-Day Rank Change": "7-Day Rank Change Value",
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

// --- DYNAMIC COLUMN STATE ---
let allColumns = [];
let visibleColumns = [];
const hiddenForever = [
  "Date",
  "Rank Change Value",
  "7-Day Rank Change Value",
  "Total Analysts",
  "Analyst Rating",
  "Omistajia Nordnetissä*",
  "Osinko/osake",
  "Previous Rank",
];

const defaultHidden = [
  "Buy",
  "Hold",
  "Sell",
  "Worst Case",
  "Probable Case",
  "Best Case",
  "Liikevaihto",
  "PEG",
  "P/E",
  "P/S",
  "P/B",
  "EBIT",
  "EBIT Margin %",
  "EPS",
  "Earnings Yield %",
  "Price ↑",
  "Price ↓",
  "Score ↑",
  "Score ↓",
  "Data Completeness %",
  "Industry Value Score",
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
    // Ignore storage errors in restricted browsing contexts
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
      // Ignore storage errors in restricted browsing contexts
    }

    if (masterData.length) {
      applyFilters();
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

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

// --- NUMBER FORMATTERS ---
function formatCompactEur(val) {
  const abs = Math.abs(val);
  const sign = val < 0 ? "-" : "";
  if (abs >= 1e9) return `${sign}€${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${sign}€${(abs / 1e6).toFixed(1)}M`;
  if (abs >= 1e3) return `${sign}€${(abs / 1e3).toFixed(0)}K`;
  return `${sign}€${abs.toFixed(0)}`;
}

function formatPrice(val) {
  const abs = Math.abs(val);
  if (abs === 0) return "€0.00";
  if (abs >= 1) return `€${val.toFixed(2)}`;
  if (abs >= 0.1) return `€${val.toFixed(3)}`;
  return `€${val.toFixed(4)}`;
}

function formatPercent(val, decimals = 1) {
  return `${val.toFixed(decimals)}%`;
}

function formatCellValue(header, value) {
  if (value === null || value === undefined) return "-";
  if (typeof value !== "number") return String(value);
  if (Number.isNaN(value)) return "-";

  if (header === "Liikevaihto" || header === "EBIT") {
    return formatCompactEur(value);
  }
  if (header === "Current Price") {
    return formatPrice(value);
  }
  if (header === "Data Completeness %") {
    return formatPercent(value, 0);
  }
  if (
    header === "Osinkotuotto" ||
    header === "EBIT Margin %" ||
    header === "Earnings Yield %" ||
    header === "Worst Case" ||
    header === "Probable Case" ||
    header === "Best Case" ||
    header === "Expected Upside" ||
    header === "Risk Spread"
  ) {
    return formatPercent(value, 1);
  }
  if (header === "Adjusted Analyst Rating") {
    return `${value.toFixed(2)} / 5`;
  }
  if (
    header === "Current Rank" ||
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
    header === "P/S" ||
    header === "EPS"
  ) {
    return value.toFixed(2);
  }
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

// --- COLUMN PERSISTENCE ---
function getDefaultVisibleColumns() {
  return allColumns.filter((col) => !defaultHidden.includes(col));
}

function loadVisibleColumns() {
  try {
    const raw = localStorage.getItem(COLUMNS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const savedSet = new Set(parsed);
        const restored = allColumns.filter((col) => savedSet.has(col));
        if (restored.length > 0) {
          return restored;
        }
      }
    }
  } catch {
    // Ignore storage errors
  }
  return getDefaultVisibleColumns();
}

function saveVisibleColumns() {
  try {
    localStorage.setItem(COLUMNS_STORAGE_KEY, JSON.stringify(visibleColumns));
  } catch {
    // Ignore storage errors
  }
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

function openTrendModal(ticker) {
  const modal = document.getElementById("trendModal");
  const modalTitle = document.getElementById("trendModalTitle");
  activeModalTicker = ticker;
  modal.classList.remove("hidden");
  modalTitle.textContent = `${ticker} — Historical Trend`;

  const fullSeries = getTickerSeries(ticker);
  const rangedSeries = filterSeriesByRange(fullSeries, activeTrendRange);

  updateModalControlsUI();
  updateModalStats(ticker, rangedSeries);
  renderTrendChart(rangedSeries);
}

function closeTrendModal() {
  const modal = document.getElementById("trendModal");
  modal.classList.add("hidden");
  activeModalTicker = null;
}

document
  .getElementById("closeModalBtn")
  .addEventListener("click", closeTrendModal);

document.getElementById("trendModal").addEventListener("click", (e) => {
  if (e.target.id === "trendModal") {
    closeTrendModal();
  }
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && activeModalTicker) {
    closeTrendModal();
  }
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
  const ctx = document.getElementById("trendChartCanvas").getContext("2d");
  const textColor = getThemeColor("--chart-tick");
  const gridColor = getThemeColor("--chart-grid");
  const legendColor = getThemeColor("--chart-legend");

  if (trendChartInstance) {
    trendChartInstance.destroy();
  }

  const labels = series.map((pt) => pt.date);
  const prices = series.map((pt) => pt.price);

  const isRankMode = activeTrendMode === "rank";
  const datasets = isRankMode
    ? [
        {
          label: "Daily Rank",
          data: series.map((pt) => pt.rank),
          borderColor: "#a855f7",
          backgroundColor: "#a855f7",
          pointRadius: 2,
          pointHoverRadius: 5,
          tension: 0.2,
          yAxisID: "y",
        },
        {
          label: "Price (€)",
          data: prices,
          borderColor: "#3b82f6",
          backgroundColor: "#3b82f6",
          pointRadius: 2,
          pointHoverRadius: 5,
          tension: 0.2,
          yAxisID: "y1",
        },
      ]
    : [
        {
          label: "⭐ Composite Score",
          data: series.map((pt) => pt.composite),
          borderColor: "#22c55e",
          backgroundColor: "#22c55e",
          pointRadius: 2,
          pointHoverRadius: 5,
          tension: 0.2,
          yAxisID: "y",
        },
        {
          label: "Total Value Score",
          data: series.map((pt) => pt.value),
          borderColor: "#f59e0b",
          backgroundColor: "#f59e0b",
          borderDash: [5, 4],
          pointRadius: 1.5,
          pointHoverRadius: 4,
          tension: 0.2,
          yAxisID: "y",
        },
        {
          label: "Price (€)",
          data: prices,
          borderColor: "#3b82f6",
          backgroundColor: "#3b82f6",
          pointRadius: 2,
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
        title: { display: true, text: "Score", color: textColor },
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
        legend: { labels: { color: legendColor } },
        tooltip: {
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
  try {
    const [snapRes, histRes] = await Promise.all([
      fetch("data/web_today_snapshot.json").catch(() => null),
      fetch("data/web_historical_timeseries.json").catch(() => null),
    ]);

    if (snapRes && snapRes.ok) masterData = await snapRes.json();
    if (histRes && histRes.ok) historicalData = await histRes.json();

    if (!masterData || masterData.length === 0) return;

    if (masterData[0].Date) {
      document.getElementById("last-updated-date").textContent =
        masterData[0].Date;
    }

    allColumns = Object.keys(masterData[0]).filter(
      (col) => !hiddenForever.includes(col),
    );

    const priorityColumns = [
      "Current Rank",
      "Rank Change",
      "7-Day Rank Change",
      "Ticker",
    ];

    allColumns = [
      ...priorityColumns.filter((col) => allColumns.includes(col)),
      ...allColumns.filter(
        (col) =>
          !priorityColumns.includes(col) && col !== "⭐ Composite Score",
      ),
    ];

    if (Object.keys(masterData[0]).includes("⭐ Composite Score")) {
      allColumns.push("⭐ Composite Score");
    }

    visibleColumns = loadVisibleColumns();

    buildColumnToggles();
    populateIndustryDropdown(masterData);
    applyFilters();
  } catch (error) {
    console.error("Error loading data:", error);
    document.getElementById("table-body").innerHTML = `
      <tr><td class="table-status-error">Failed to load real-time analytics data.</td></tr>`;
  }
}

// --- COLUMN TOGGLE UI ---
function buildColumnToggles() {
  const container = document.getElementById("column-toggles");
  container.innerHTML = "";

  allColumns.forEach((col) => {
    const isActive = visibleColumns.includes(col);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `column-chip ${isActive ? "column-chip--active" : "column-chip--inactive"}`;
    btn.textContent = col;

    btn.onclick = () => {
      if (visibleColumns.includes(col)) {
        visibleColumns = visibleColumns.filter((c) => c !== col);
      } else {
        const originalIndex = allColumns.indexOf(col);
        visibleColumns.splice(originalIndex, 0, col);
        visibleColumns.sort(
          (a, b) => allColumns.indexOf(a) - allColumns.indexOf(b),
        );
      }
      saveVisibleColumns();
      buildColumnToggles();
      applyFilters();
    };

    container.appendChild(btn);
  });
}

function updateSummaryCards(filteredData) {
  document.getElementById("kpi-total").textContent = filteredData.length;

  if (filteredData.length === 0) {
    document.getElementById("kpi-score").textContent = "-";
    document.getElementById("kpi-upside").textContent = "-";
    document.getElementById("kpi-sector").textContent = "-";
    return;
  }

  let totalScore = 0;
  let validScoreCount = 0;
  let totalUpside = 0;
  let validUpsideCount = 0;

  const industryScores = {};

  filteredData.forEach((stock) => {
    const score = stock["⭐ Composite Score"];
    const upside = stock["Expected Upside"];
    const ind = stock["Industry"];

    if (typeof score === "number") {
      totalScore += score;
      validScoreCount++;

      if (ind) {
        if (!industryScores[ind]) industryScores[ind] = { total: 0, count: 0 };
        industryScores[ind].total += score;
        industryScores[ind].count++;
      }
    }
    if (typeof upside === "number") {
      totalUpside += upside;
      validUpsideCount++;
    }
  });

  let topSector = "-";
  let highestAvg = -1;
  for (const [ind, data] of Object.entries(industryScores)) {
    if (data.count >= 2) {
      const avg = data.total / data.count;
      if (avg > highestAvg) {
        highestAvg = avg;
        topSector = ind;
      }
    }
  }
  if (topSector === "-" && Object.keys(industryScores).length > 0) {
    topSector = Object.keys(industryScores)[0];
  }

  document.getElementById("kpi-score").textContent =
    validScoreCount > 0 ? (totalScore / validScoreCount).toFixed(1) : "-";
  document.getElementById("kpi-upside").textContent =
    validUpsideCount > 0
      ? (totalUpside / validUpsideCount).toFixed(1) + "%"
      : "-";
  document.getElementById("kpi-sector").textContent = topSector;
}

function buildTableHeaders() {
  const thead = document.querySelector("#snapshot-table thead");
  let headerHTML = "<tr>";

  visibleColumns.forEach((header) => {
    let arrow = "";
    let ariaSort = "none";
    if (header === currentSortKey) {
      arrow = isAscending ? " ▲" : " ▼";
      ariaSort = isAscending ? "ascending" : "descending";
    }
    const safeHeader = escapeHtml(header);
    const numClass = NUMERIC_COLUMNS.has(header) ? " table-header-cell--num" : "";
    headerHTML += `
      <th data-sort-key="${safeHeader}" aria-sort="${ariaSort}" class="table-header-cell${numClass}">
        ${safeHeader}${arrow}
      </th>`;
  });
  headerHTML += "</tr>";
  thead.innerHTML = headerHTML;
}

function renderTable(dataToRender) {
  const tbody = document.getElementById("table-body");
  let rowsHTML = "";

  dataToRender.forEach((stock) => {
    rowsHTML += '<tr class="table-row">';

    visibleColumns.forEach((header) => {
      let cellValue = stock[header];
      let cellClass = "table-cell";
      if (NUMERIC_COLUMNS.has(header)) {
        cellClass += " table-cell--num";
      }
      let renderedCell = "";

      if (header === "Rank Change" || header === "7-Day Rank Change") {
        const rawChange =
          header === "Rank Change"
            ? (stock["Rank Change Value"] ?? 0)
            : (stock["7-Day Rank Change Value"] ?? 0);

        if (cellValue === null || cellValue === undefined || cellValue === "") {
          cellValue = "-";
        }

        if (rawChange > 0) {
          cellClass += " rank-change rank-change--up";
        } else if (rawChange < 0) {
          cellClass += " rank-change rank-change--down";
        } else {
          cellClass += " rank-change rank-change--flat";
        }
        renderedCell = escapeHtml(cellValue);
      } else if (header === "Ticker") {
        const safeTicker = escapeHtml(stock.Ticker ?? cellValue ?? "-");
        renderedCell = `<button type="button" data-ticker="${safeTicker}" class="ticker-link" title="View historical trend">${safeTicker} 📈</button>`;
      } else {
        renderedCell = escapeHtml(formatCellValue(header, cellValue));
      }

      if (header === "⭐ Composite Score") {
        cellClass += " table-cell--strong";
      }

      rowsHTML += `<td class="${cellClass}">${renderedCell}</td>`;
    });

    rowsHTML += "</tr>";
  });

  tbody.innerHTML = rowsHTML;
}

function updateChart(filteredData) {
  const ctx = document.getElementById("topStocksChart").getContext("2d");

  if (chartInstance) {
    chartInstance.destroy();
  }

  const top10 = [...filteredData]
    .sort((a, b) => {
      const scoreA = a["⭐ Composite Score"] ?? -Infinity;
      const scoreB = b["⭐ Composite Score"] ?? -Infinity;
      return scoreB - scoreA;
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
          label: "Analyst Rating",
          data: analystRatings,
          type: "line",
          borderColor: "#ef4444",
          backgroundColor: "#ef4444",
          pointRadius: 5,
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
          backgroundColor: "#22c55e",
          borderRadius: 4,
          yAxisID: "y",
          order: 2,
        },
        {
          label: "Expected Upside %",
          data: expectedUpsides,
          backgroundColor: "#3b82f6",
          borderRadius: 4,
          yAxisID: "y1",
          order: 3,
        },
        {
          label: "Momentum",
          data: momentumScores,
          backgroundColor: "#a855f7",
          borderRadius: 4,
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
            boxWidth: 10,
            boxHeight: 10,
            padding: 16,
          },
        },
        tooltip: {
          callbacks: {
            label: (context) => {
              const label = context.dataset.label || "";
              const raw = context.parsed.y;
              if (raw === null || raw === undefined) return `${label}: -`;
              if (label === "Analyst Rating") {
                return `${label}: ${(raw / 20).toFixed(2)} / 5`;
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

function updateRiskRewardChart(filteredData) {
  const canvas = document.getElementById("riskRewardChart");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");

  if (riskRewardChartInstance) {
    riskRewardChartInstance.destroy();
  }

  const validStocks = filteredData.filter(
    (stock) =>
      typeof stock["Risk Spread"] === "number" &&
      !Number.isNaN(stock["Risk Spread"]) &&
      typeof stock["Expected Upside"] === "number" &&
      !Number.isNaN(stock["Expected Upside"]),
  );

  let outliers = [];
  if (validStocks.length >= 4) {
    const sortedUpsides = validStocks
      .map((s) => s["Expected Upside"])
      .sort((a, b) => a - b);
    const q1 = quantileSorted(sortedUpsides, 0.25);
    const q3 = quantileSorted(sortedUpsides, 0.75);
    const iqr = q3 - q1;
    const lowerBound = q1 - 2.0 * iqr;
    const upperBound = q3 + 2.0 * iqr;
    outliers = validStocks.filter(
      (s) =>
        s["Expected Upside"] > upperBound || s["Expected Upside"] < lowerBound,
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

  const byIndustry = new Map();
  displayStocks.forEach((stock) => {
    const ind = stock.Industry || "Other";
    if (!byIndustry.has(ind)) byIndustry.set(ind, []);
    byIndustry.get(ind).push({
      x: stock["Risk Spread"],
      y: stock["Expected Upside"],
      ticker: stock.Ticker,
      industry: ind,
      composite: stock["⭐ Composite Score"],
      rank: stock["Current Rank"],
      price: stock["Current Price"],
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
      pointRadius: 6,
      pointHoverRadius: 9,
    };
  });

  const chartGrid = getThemeColor("--chart-grid");
  const chartTick = getThemeColor("--chart-tick");
  const chartLegend = getThemeColor("--chart-legend");

  riskRewardChartInstance = new Chart(ctx, {
    type: "scatter",
    data: { datasets },
    plugins: [zeroLinePlugin],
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
            text: "Risk Spread (Best Case minus Worst Case %)",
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
        legend: {
          display: true,
          position: "top",
          labels: {
            color: chartLegend,
            usePointStyle: true,
            padding: 14,
          },
        },
        tooltip: {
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
              return [
                `Expected Upside: ${p.y.toFixed(1)}%`,
                `Risk Spread: ${p.x.toFixed(1)}%`,
                `Composite Score: ${scoreText} (${rankText})`,
                `Current Price: ${priceText}`,
              ];
            },
          },
        },
      },
    },
  });
}

function populateIndustryDropdown(data) {
  const dropdown = document.getElementById("industryFilter");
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

function applyFilters() {
  const searchTerm = document.getElementById("searchInput").value.toUpperCase();
  const selectedIndustry = document.getElementById("industryFilter").value;

  const filteredData = masterData.filter((stock) => {
    const matchesSearch = stock.Ticker.toUpperCase().includes(searchTerm);
    const matchesIndustry =
      selectedIndustry === "ALL" || stock.Industry === selectedIndustry;
    return matchesSearch && matchesIndustry;
  });

  const filterCountEl = document.getElementById("filter-count");
  if (filterCountEl) {
    filterCountEl.textContent = `Showing ${filteredData.length} of ${masterData.length} stocks`;
  }

  const sortField = SORT_KEY_MAP[currentSortKey] || currentSortKey;
  filteredData.sort((a, b) => {
    const valA = a[sortField];
    const valB = b[sortField];
    const missingA =
      valA === null || valA === undefined || Number.isNaN(valA);
    const missingB =
      valB === null || valB === undefined || Number.isNaN(valB);
    if (missingA && missingB) return 0;
    if (missingA) return 1;
    if (missingB) return -1;
    if (typeof valA === "string" && typeof valB === "string") {
      return isAscending ? valA.localeCompare(valB) : valB.localeCompare(valA);
    }
    return isAscending ? valA - valB : valB - valA;
  });

  buildTableHeaders();
  renderTable(filteredData);

  updateSummaryCards(filteredData);
  updateChart(filteredData);
  updateRiskRewardChart(filteredData);
}

function handleSort(headerKey) {
  if (currentSortKey === headerKey) {
    isAscending = !isAscending;
  } else {
    currentSortKey = headerKey;
    isAscending = ASCENDING_DEFAULT_KEYS.has(headerKey);
  }
  applyFilters();
}

const tableHead = document.querySelector("#snapshot-table thead");
if (tableHead) {
  tableHead.addEventListener("click", (e) => {
    const th = e.target.closest("th[data-sort-key]");
    if (th) {
      handleSort(th.dataset.sortKey);
    }
  });
}

const tableBody = document.getElementById("table-body");
if (tableBody) {
  tableBody.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-ticker]");
    if (btn) {
      openTrendModal(btn.dataset.ticker);
    }
  });
}

document.getElementById("searchInput").addEventListener("input", applyFilters);
document
  .getElementById("industryFilter")
  .addEventListener("change", applyFilters);

document.getElementById("resetFiltersBtn").addEventListener("click", () => {
  document.getElementById("searchInput").value = "";
  document.getElementById("industryFilter").value = "ALL";
  applyFilters();
});

document.getElementById("resetColumnsBtn").addEventListener("click", () => {
  visibleColumns = getDefaultVisibleColumns();
  try {
    localStorage.removeItem(COLUMNS_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
  buildColumnToggles();
  applyFilters();
});

document
  .getElementById("toggleOutliers")
  .addEventListener("change", applyFilters);

initDashboard();
