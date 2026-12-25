let masterData = [];
let scoreTrendData = [];
let priceTrendData = [];
let currentSortKey = "⭐ Composite Score";
let isAscending = false;
let chartInstance = null;
let trendChartInstance = null;
let activeModalTicker = null;

const THEME_STORAGE_KEY = "nordnet-theme";
const SORT_KEY_MAP = {
  "Rank Change": "Rank Change Value",
  "7-Day Rank Change": "7-Day Rank Change Value",
};
const ASCENDING_DEFAULT_KEYS = new Set(["Current Rank", "Ticker", "Industry"]);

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
]; // Never show in table

// Columns to hide by default on first load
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
  "EPS",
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

// --- TREND MODAL LOGIC ---
function openTrendModal(ticker) {
  const modal = document.getElementById("trendModal");
  const modalTitle = document.getElementById("trendModalTitle");
  activeModalTicker = ticker;
  modal.classList.remove("hidden");
  modalTitle.textContent = `${ticker} - Historical Trend`;

  const scoreRow = scoreTrendData.find((r) => r.Ticker === ticker);
  const priceRow = priceTrendData.find((r) => r.Ticker === ticker);

  if (!scoreRow && !priceRow) {
    console.warn("No trend data found for", ticker);
    return;
  }

  let dates = [];
  if (scoreRow) {
    dates = Object.keys(scoreRow)
      .filter((k) => k.match(/^\d{4}-\d{2}-\d{2}$/))
      .sort();
  } else if (priceRow) {
    dates = Object.keys(priceRow)
      .filter((k) => k.match(/^\d{4}-\d{2}-\d{2}$/))
      .sort();
  }

  const todayDateStr =
    masterData.length > 0 && masterData[0].Date ? masterData[0].Date : "Today";
  if (!dates.includes(todayDateStr)) {
    dates.push(todayDateStr);
  }

  const scores = dates.map((d) => {
    if (d === todayDateStr) return scoreRow ? scoreRow["Current Score"] : null;
    return scoreRow ? scoreRow[d] : null;
  });

  const prices = dates.map((d) => {
    if (d === todayDateStr) return priceRow ? priceRow["Current Price"] : null;
    return priceRow ? priceRow[d] : null;
  });

  renderTrendChart(dates, scores, prices);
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

function renderTrendChart(labels, scoreData, priceData) {
  const ctx = document.getElementById("trendChartCanvas").getContext("2d");
  const textColor = getThemeColor("--chart-tick");
  const gridColor = getThemeColor("--chart-grid");
  const legendColor = getThemeColor("--chart-legend");

  if (trendChartInstance) {
    trendChartInstance.destroy();
  }

  trendChartInstance = new Chart(ctx, {
    type: "line",
    data: {
      labels: labels,
      datasets: [
        {
          label: "⭐ Composite Score",
          data: scoreData,
          borderColor: "#22c55e",
          backgroundColor: "#22c55e",
          tension: 0.2,
          yAxisID: "y",
        },
        {
          label: "Current Price",
          data: priceData,
          borderColor: "#3b82f6",
          backgroundColor: "#3b82f6",
          tension: 0.2,
          yAxisID: "y1",
        },
      ],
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
      },
      scales: {
        x: { ticks: { color: textColor }, grid: { color: gridColor } },
        y: {
          type: "linear",
          display: true,
          position: "left",
          title: { display: true, text: "Score", color: textColor },
          ticks: { color: textColor },
          grid: { color: gridColor },
        },
        y1: {
          type: "linear",
          display: true,
          position: "right",
          title: { display: true, text: "Price (€)", color: textColor },
          ticks: { color: textColor },
          grid: { drawOnChartArea: false },
        },
      },
    },
  });
}

async function initDashboard() {
  try {
    const [snapRes, scoreRes, priceRes] = await Promise.all([
      fetch("data/web_today_snapshot.json").catch(() => null),
      fetch("data/web_score_trend.json").catch(() => null),
      fetch("data/web_price_trend.json").catch(() => null),
    ]);

    if (snapRes && snapRes.ok) masterData = await snapRes.json();
    if (scoreRes && scoreRes.ok) scoreTrendData = await scoreRes.json();
    if (priceRes && priceRes.ok) priceTrendData = await priceRes.json();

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

    visibleColumns = allColumns.filter((col) => !defaultHidden.includes(col));

    buildColumnToggles();
    populateIndustryDropdown(masterData);
    applyFilters();
  } catch (error) {
    console.error("Error loading data:", error);
    document.getElementById("table-body").innerHTML = `
      <tr><td class="px-4 py-4 text-red-500 font-medium">Failed to load real-time analytics data.</td></tr>`;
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
    headerHTML += `
      <th data-sort-key="${safeHeader}" aria-sort="${ariaSort}" class="table-header-cell">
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
      } else {
        if (cellValue === null || cellValue === undefined) {
          cellValue = "-";
        } else if (
          typeof cellValue === "number" &&
          !Number.isInteger(cellValue)
        ) {
          cellValue = cellValue.toFixed(2);
        }

        if (header === "Ticker") {
          const safeTicker = escapeHtml(stock.Ticker ?? cellValue);
          renderedCell = `<button type="button" data-ticker="${safeTicker}" class="ticker-link" title="View historical trend">${escapeHtml(cellValue)} 📈</button>`;
        } else {
          renderedCell = escapeHtml(cellValue);
        }
      }

      if (header === "⭐ Composite Score") {
        cellClass += " font-bold";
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

initDashboard();
