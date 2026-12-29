(function (global) {
  "use strict";

  const MONTH_NAMES = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];

  function asArray(value) {
    return Array.isArray(value) ? value : [];
  }

  function asObject(value) {
    return value && typeof value === "object" && !Array.isArray(value)
      ? value
      : null;
  }

  function asFiniteNumber(value) {
    return typeof value === "number" && Number.isFinite(value) ? value : null;
  }

  function asNonEmptyString(value, fallback = null) {
    if (typeof value !== "string") return fallback;
    const trimmed = value.trim();
    return trimmed ? trimmed : fallback;
  }

  function parseIsoDateParts(dateStr) {
    if (typeof dateStr !== "string") return null;
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr.trim());
    if (!match) return null;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (
      !Number.isInteger(year) ||
      !Number.isInteger(month) ||
      !Number.isInteger(day) ||
      month < 1 ||
      month > 12 ||
      day < 1 ||
      day > 31
    ) {
      return null;
    }
    return { year, month, day };
  }

  function formatShortDate(dateStr, includeYear = false) {
    const parts = parseIsoDateParts(dateStr);
    if (!parts) return asNonEmptyString(dateStr, "-") || "-";
    const mon = MONTH_NAMES[parts.month - 1];
    return includeYear
      ? `${mon} ${parts.day}, ${parts.year}`
      : `${mon} ${parts.day}`;
  }

  function formatShortDateRange(startStr, endStr) {
    const start = parseIsoDateParts(startStr);
    const end = parseIsoDateParts(endStr);
    if (!start && !end) return "-";
    if (!start) return formatShortDate(endStr, true);
    if (!end) return formatShortDate(startStr, true);
    const sameYear = start.year === end.year;
    return `${formatShortDate(startStr, !sameYear)} → ${formatShortDate(endStr, true)}`;
  }

  function normalizePriceMover(item) {
    const obj = asObject(item);
    if (!obj) return null;
    const ticker = asNonEmptyString(obj.ticker);
    if (!ticker) return null;
    return {
      ticker,
      industry: asNonEmptyString(obj.industry, "-") || "-",
      start_price: asFiniteNumber(obj.start_price),
      end_price: asFiniteNumber(obj.end_price),
      change_pct: asFiniteNumber(obj.change_pct),
      composite_score: asFiniteNumber(obj.composite_score),
      rank: asFiniteNumber(obj.rank),
      note: asNonEmptyString(obj.note, "") || "",
    };
  }

  function normalizeScoreMover(item) {
    const obj = asObject(item);
    if (!obj) return null;
    const ticker = asNonEmptyString(obj.ticker);
    if (!ticker) return null;
    return {
      ticker,
      industry: asNonEmptyString(obj.industry, "-") || "-",
      start_score: asFiniteNumber(obj.start_score),
      end_score: asFiniteNumber(obj.end_score),
      score_delta: asFiniteNumber(obj.score_delta),
      start_rank: asFiniteNumber(obj.start_rank),
      end_rank: asFiniteNumber(obj.end_rank),
      rank_delta: asFiniteNumber(obj.rank_delta),
      price_change_pct: asFiniteNumber(obj.price_change_pct),
      note: asNonEmptyString(obj.note, "") || "",
    };
  }

  function normalizeSector(item) {
    const obj = asObject(item);
    if (!obj) return null;
    const industry = asNonEmptyString(obj.industry);
    if (!industry) return null;
    return {
      industry,
      count: asFiniteNumber(obj.count),
      avg_price_change_pct: asFiniteNumber(obj.avg_price_change_pct),
      avg_composite: asFiniteNumber(obj.avg_composite),
      top_ticker: asNonEmptyString(obj.top_ticker),
      top_change_pct: asFiniteNumber(obj.top_change_pct),
      lagging_ticker: asNonEmptyString(obj.lagging_ticker),
      lagging_change_pct: asFiniteNumber(obj.lagging_change_pct),
    };
  }

  function normalizeWatchItem(item) {
    const obj = asObject(item);
    if (!obj) return null;
    const ticker = asNonEmptyString(obj.ticker);
    const company = asNonEmptyString(obj.company);
    if (!ticker && !company) return null;
    return {
      ticker: ticker || "-",
      company: company || ticker || "-",
      sector: asNonEmptyString(obj.sector, "-") || "-",
      market: asNonEmptyString(obj.market, "") || "",
      category: asNonEmptyString(obj.category, "Watch") || "Watch",
      note: asNonEmptyString(obj.note, "") || "",
    };
  }

  function normalizeReport(raw) {
    const obj = asObject(raw);
    if (!obj) return null;
    const id = asNonEmptyString(obj.id);
    if (!id) return null;
    const pulseRaw = asObject(obj.market_pulse) || {};

    return {
      id,
      title: asNonEmptyString(obj.title, `Weekly Market Brief (${id})`) || `Weekly Market Brief (${id})`,
      published_at: asNonEmptyString(obj.published_at, "") || "",
      period_start: asNonEmptyString(obj.period_start, "") || "",
      period_end: asNonEmptyString(obj.period_end, "") || "",
      trading_sessions: asFiniteNumber(obj.trading_sessions),
      sentiment: asNonEmptyString(obj.sentiment, "neutral").toLowerCase(),
      sentiment_label: asNonEmptyString(obj.sentiment_label, "Neutral") || "Neutral",
      executive_summary: asNonEmptyString(obj.executive_summary, "") || "",
      highlights: asArray(obj.highlights)
        .map((h) => asNonEmptyString(h))
        .filter(Boolean),
      market_pulse: {
        tracked_count: asFiniteNumber(pulseRaw.tracked_count),
        compared_count: asFiniteNumber(pulseRaw.compared_count),
        mean_return_pct: asFiniteNumber(pulseRaw.mean_return_pct),
        median_return_pct: asFiniteNumber(pulseRaw.median_return_pct),
        advancers: asFiniteNumber(pulseRaw.advancers),
        decliners: asFiniteNumber(pulseRaw.decliners),
        flat: asFiniteNumber(pulseRaw.flat),
        top_sector: asNonEmptyString(pulseRaw.top_sector),
        top_sector_return_pct: asFiniteNumber(pulseRaw.top_sector_return_pct),
        lagging_sector: asNonEmptyString(pulseRaw.lagging_sector),
        lagging_sector_return_pct: asFiniteNumber(pulseRaw.lagging_sector_return_pct),
        top_ranked_ticker: asNonEmptyString(pulseRaw.top_ranked_ticker),
        top_ranked_score: asFiniteNumber(pulseRaw.top_ranked_score),
      },
      price_gainers: asArray(obj.price_gainers)
        .map(normalizePriceMover)
        .filter(Boolean),
      price_decliners: asArray(obj.price_decliners)
        .map(normalizePriceMover)
        .filter(Boolean),
      score_risers: asArray(obj.score_risers)
        .map(normalizeScoreMover)
        .filter(Boolean),
      score_fallers: asArray(obj.score_fallers)
        .map(normalizeScoreMover)
        .filter(Boolean),
      sectors: asArray(obj.sectors).map(normalizeSector).filter(Boolean),
      market_watch: asArray(obj.market_watch)
        .map(normalizeWatchItem)
        .filter(Boolean),
    };
  }

  function compareReportsDesc(a, b) {
    const pubCmp = (b.published_at || "").localeCompare(a.published_at || "");
    if (pubCmp !== 0) return pubCmp;
    const endCmp = (b.period_end || "").localeCompare(a.period_end || "");
    if (endCmp !== 0) return endCmp;
    return (b.id || "").localeCompare(a.id || "");
  }

  function normalizeWeeklyPayload(payload) {
    const obj = asObject(payload);
    if (!obj) {
      return { version: 1, updatedAt: null, reports: [] };
    }
    const version = asFiniteNumber(obj.version) ?? 1;
    const updatedAt = asNonEmptyString(obj.updated_at, null);
    const reports = asArray(obj.reports)
      .map(normalizeReport)
      .filter(Boolean)
      .sort(compareReportsDesc);
    return { version, updatedAt, reports };
  }

  function getReportById(normalized, reportId) {
    const reports = asArray(normalized?.reports);
    if (!reports.length) return null;
    if (reportId) {
      const match = reports.find((r) => r.id === reportId);
      if (match) return match;
    }
    return reports[0];
  }

  function formatEditionOptionLabel(report) {
    if (!report) return "";
    const range = formatShortDateRange(report.period_start, report.period_end);
    if (range === "-") return report.id;
    return `${report.id} · ${range}`;
  }

  function formatShortBadge(report) {
    if (!report) return "";
    const weekMatch = /W(\d{1,2})$/i.exec(report.id || "");
    if (weekMatch) {
      return `W${weekMatch[1].padStart(2, "0")}`;
    }
    if (report.period_end) {
      return formatShortDate(report.period_end, false);
    }
    return report.id.slice(0, 6);
  }

  function mapSentimentTier(sentiment) {
    const s = String(sentiment || "")
      .trim()
      .toLowerCase();
    if (s === "bullish") return "strong";
    if (s === "constructive" || s === "positive") return "good";
    if (s === "mixed" || s === "neutral") return "mixed";
    if (s === "bearish" || s === "cautious" || s === "negative") return "weak";
    return "neutral";
  }

  function selectPriceMovers(report, filter) {
    if (!report) return [];
    const gainers = asArray(report.price_gainers).map((item) => ({
      ...item,
      _direction: "up",
    }));
    const decliners = asArray(report.price_decliners).map((item) => ({
      ...item,
      _direction: "down",
    }));
    if (filter === "decliners") return decliners;
    if (filter === "all") return [...gainers, ...decliners];
    return gainers;
  }

  function selectScoreMovers(report, filter) {
    if (!report) return [];
    const risers = asArray(report.score_risers).map((item) => ({
      ...item,
      _direction: "up",
    }));
    const fallers = asArray(report.score_fallers).map((item) => ({
      ...item,
      _direction: "down",
    }));
    if (filter === "fallers") return fallers;
    if (filter === "all") return [...risers, ...fallers];
    return risers;
  }

  const api = {
    normalizeWeeklyPayload,
    getReportById,
    formatEditionOptionLabel,
    formatShortBadge,
    mapSentimentTier,
    selectPriceMovers,
    selectScoreMovers,
    formatShortDateRange,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    global.NordnetWeeklyBrief = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
