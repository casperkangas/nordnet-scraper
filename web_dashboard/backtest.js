(function (global) {
  "use strict";

  function isFinitePositive(val) {
    return typeof val === "number" && Number.isFinite(val) && val > 0;
  }

  function isFiniteNumber(val) {
    return typeof val === "number" && Number.isFinite(val);
  }

  function average(nums) {
    if (!nums.length) return null;
    let sum = 0;
    for (let i = 0; i < nums.length; i++) sum += nums[i];
    return sum / nums.length;
  }

  function median(nums) {
    if (!nums.length) return null;
    const sorted = [...nums].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 0
      ? (sorted[mid - 1] + sorted[mid]) / 2
      : sorted[mid];
  }

  function averageRanks(values) {
    const n = values.length;
    const order = Array.from({ length: n }, (_, i) => i).sort(
      (a, b) => values[a] - values[b],
    );
    const ranks = new Array(n);
    let i = 0;
    while (i < n) {
      let j = i;
      while (j + 1 < n && values[order[j + 1]] === values[order[i]]) {
        j++;
      }
      const avgRank = (i + j) / 2 + 1;
      for (let k = i; k <= j; k++) {
        ranks[order[k]] = avgRank;
      }
      i = j + 1;
    }
    return ranks;
  }

  function computeSpearmanRankIC(xVals, yVals) {
    if (!Array.isArray(xVals) || !Array.isArray(yVals)) return null;
    const xs = [];
    const ys = [];
    const len = Math.min(xVals.length, yVals.length);
    for (let i = 0; i < len; i++) {
      if (isFiniteNumber(xVals[i]) && isFiniteNumber(yVals[i])) {
        xs.push(xVals[i]);
        ys.push(yVals[i]);
      }
    }
    const n = xs.length;
    if (n < 5) return null;

    const rx = averageRanks(xs);
    const ry = averageRanks(ys);

    let sumX = 0;
    let sumY = 0;
    for (let i = 0; i < n; i++) {
      sumX += rx[i];
      sumY += ry[i];
    }
    const meanX = sumX / n;
    const meanY = sumY / n;

    let num = 0;
    let denX = 0;
    let denY = 0;
    for (let i = 0; i < n; i++) {
      const dx = rx[i] - meanX;
      const dy = ry[i] - meanY;
      num += dx * dy;
      denX += dx * dx;
      denY += dy * dy;
    }
    const denom = Math.sqrt(denX * denY);
    if (denom === 0 || !Number.isFinite(denom)) return null;
    return num / denom;
  }

  function buildBacktestMatrix(historicalData, minTickersPerDate = 100) {
    const rawDates = historicalData?.dates;
    const rawTickers = historicalData?.tickers;
    if (!Array.isArray(rawDates) || !rawTickers || !rawDates.length) {
      return { dates: [], snapshots: [], allTickers: [] };
    }

    const priceCounts = new Array(rawDates.length).fill(0);
    const tickerNames = Object.keys(rawTickers).sort();
    for (const ticker of tickerNames) {
      const entry = rawTickers[ticker];
      if (!entry || !Array.isArray(entry.idx)) continue;
      for (let i = 0; i < entry.idx.length; i++) {
        const dIdx = entry.idx[i];
        if (
          dIdx >= 0 &&
          dIdx < rawDates.length &&
          isFinitePositive(entry.price?.[i])
        ) {
          priceCounts[dIdx]++;
        }
      }
    }

    let keptIndices = [];
    for (let i = 0; i < rawDates.length; i++) {
      if (priceCounts[i] >= minTickersPerDate) keptIndices.push(i);
    }
    if (keptIndices.length < 15) {
      keptIndices = [];
      for (let i = 0; i < rawDates.length; i++) {
        if (priceCounts[i] > 0) keptIndices.push(i);
      }
    }

    const indexToSnapPos = new Map();
    const snapshots = keptIndices.map((origIdx, pos) => {
      indexToSnapPos.set(origIdx, pos);
      return {
        date: rawDates[origIdx],
        prices: new Map(),
        composite: new Map(),
        value: new Map(),
        tickerCount: 0,
      };
    });

    for (const ticker of tickerNames) {
      const entry = rawTickers[ticker];
      if (!entry || !Array.isArray(entry.idx)) continue;
      for (let i = 0; i < entry.idx.length; i++) {
        const pos = indexToSnapPos.get(entry.idx[i]);
        if (pos === undefined) continue;
        const snap = snapshots[pos];
        const p = entry.price?.[i];
        const c = entry.composite?.[i];
        const v = entry.value?.[i];
        if (isFinitePositive(p)) snap.prices.set(ticker, p);
        if (isFiniteNumber(c)) snap.composite.set(ticker, c);
        if (isFiniteNumber(v)) snap.value.set(ticker, v);
      }
    }

    for (const snap of snapshots) {
      snap.tickerCount = snap.prices.size;
    }

    return {
      dates: snapshots.map((s) => s.date),
      snapshots,
      allTickers: tickerNames,
    };
  }

  function runForwardHorizonAnalysis(
    matrix,
    { scoreKey = "composite", horizon = 20 } = {},
  ) {
    const snapshots = matrix?.snapshots || [];
    const nDates = snapshots.length;
    const minCrossSection = 20;

    const rolling = [];
    const qSums = [0, 0, 0, 0, 0];
    const qCounts = [0, 0, 0, 0, 0];
    const icList = [];
    const top10List = [];
    const top20List = [];
    const marketList = [];
    const bottom10List = [];
    const bottom20List = [];
    let beatMarketCount = 0;
    let beatBottomCount = 0;
    let positiveICCount = 0;

    for (let t = 0; t + horizon < nDates; t++) {
      const startSnap = snapshots[t];
      const endSnap = snapshots[t + horizon];
      const scoreMap = startSnap[scoreKey];
      if (!scoreMap) continue;

      const pairs = [];
      for (const [ticker, score] of scoreMap.entries()) {
        if (!isFiniteNumber(score)) continue;
        const p0 = startSnap.prices.get(ticker);
        const p1 = endSnap.prices.get(ticker);
        if (!isFinitePositive(p0) || !isFinitePositive(p1)) continue;
        pairs.push({
          ticker,
          score,
          ret: ((p1 - p0) / p0) * 100.0,
        });
      }

      if (pairs.length < minCrossSection) continue;

      const ic = computeSpearmanRankIC(
        pairs.map((p) => p.score),
        pairs.map((p) => p.ret),
      );

      pairs.sort((a, b) => b.score - a.score || a.ticker.localeCompare(b.ticker));
      const m = pairs.length;
      const top10 = average(pairs.slice(0, Math.min(10, m)).map((p) => p.ret));
      const top20 = average(pairs.slice(0, Math.min(20, m)).map((p) => p.ret));
      const bottom10 = average(
        pairs.slice(Math.max(0, m - 10)).map((p) => p.ret),
      );
      const bottom20 = average(
        pairs.slice(Math.max(0, m - 20)).map((p) => p.ret),
      );
      const market = average(pairs.map((p) => p.ret));

      // Quintiles Q1 (lowest score) .. Q5 (highest score)
      const qBuckets = [[], [], [], [], []];
      for (let i = 0; i < m; i++) {
        const ascRank = m - 1 - i;
        const q = Math.min(4, Math.floor((ascRank * 5) / m));
        qBuckets[q].push(pairs[i].ret);
      }
      for (let q = 0; q < 5; q++) {
        if (qBuckets[q].length) {
          qSums[q] += average(qBuckets[q]);
          qCounts[q]++;
        }
      }

      if (ic !== null) {
        icList.push(ic);
        if (ic > 0) positiveICCount++;
      }
      top10List.push(top10);
      top20List.push(top20);
      marketList.push(market);
      bottom10List.push(bottom10);
      bottom20List.push(bottom20);
      if (top10 > market) beatMarketCount++;
      if (top10 > bottom10) beatBottomCount++;

      rolling.push({
        date: startSnap.date,
        endDate: endSnap.date,
        ic,
        top10,
        top20,
        market,
        bottom10,
        bottom20,
        count: m,
      });
    }

    const quintileLabels = [
      "Q1 (Lowest)",
      "Q2",
      "Q3",
      "Q4",
      "Q5 (Highest)",
    ];
    const quintiles = quintileLabels.map((label, idx) => ({
      label,
      avgReturn: qCounts[idx] > 0 ? qSums[idx] / qCounts[idx] : null,
    }));

    const windowCount = rolling.length;
    const avgTop10 = average(top10List);
    const avgTop20 = average(top20List);
    const avgMarket = average(marketList);
    const avgBottom10 = average(bottom10List);
    const avgBottom20 = average(bottom20List);

    return {
      windowCount,
      meanIC: average(icList),
      positiveICRate: icList.length > 0 ? (positiveICCount / icList.length) * 100.0 : null,
      avgTop10,
      avgTop20,
      avgMarket,
      avgBottom10,
      avgBottom20,
      top10Alpha:
        avgTop10 !== null && avgMarket !== null ? avgTop10 - avgMarket : null,
      topBottomSpread:
        avgTop10 !== null && avgBottom10 !== null
          ? avgTop10 - avgBottom10
          : null,
      beatMarketRate:
        windowCount > 0 ? (beatMarketCount / windowCount) * 100.0 : null,
      beatBottomRate:
        windowCount > 0 ? (beatBottomCount / windowCount) * 100.0 : null,
      quintiles,
      rolling,
    };
  }

  function runRebalancedStrategy(
    matrix,
    { scoreKey = "composite", cadence = 20, initialCapital = 10000 } = {},
  ) {
    const snapshots = matrix?.snapshots || [];
    const nDates = snapshots.length;
    if (nDates < 2) {
      return {
        dates: [],
        rebalanceDates: [],
        series: { top10: [], top20: [], market: [], bottom10: [] },
        summary: {},
      };
    }

    const keys = ["top10", "top20", "market", "bottom10"];
    const state = {};
    for (const k of keys) {
      state[k] = {
        cash: initialCapital,
        shares: new Map(),
        lastPrices: new Map(),
        equity: [],
        maxEquity: initialCapital,
        maxDrawdownPct: 0,
      };
    }

    const rebalanceDates = [];

    for (let t = 0; t < nDates; t++) {
      const snap = snapshots[t];

      // 1. Mark current holdings to market at date t
      for (const k of keys) {
        const st = state[k];
        let nav = st.cash;
        for (const [ticker, qty] of st.shares.entries()) {
          const liveP = snap.prices.get(ticker);
          const p = isFinitePositive(liveP) ? liveP : st.lastPrices.get(ticker);
          if (isFinitePositive(liveP)) {
            st.lastPrices.set(ticker, liveP);
          }
          if (isFinitePositive(p)) {
            nav += qty * p;
          }
        }
        st.equity.push(Number(nav.toFixed(2)));
        if (nav > st.maxEquity) st.maxEquity = nav;
        if (st.maxEquity > 0) {
          const dd = ((nav - st.maxEquity) / st.maxEquity) * 100.0;
          if (dd < st.maxDrawdownPct) st.maxDrawdownPct = dd;
        }
      }

      // 2. Rebalance on schedule (strictly using date t scores & prices, zero look-ahead)
      if (t % cadence === 0 && t < nDates - 1) {
        const scoreMap = snap[scoreKey];
        const eligible = [];
        if (scoreMap) {
          for (const [ticker, score] of scoreMap.entries()) {
            const p = snap.prices.get(ticker);
            if (isFiniteNumber(score) && isFinitePositive(p)) {
              eligible.push({ ticker, score, price: p });
            }
          }
        }
        eligible.sort((a, b) => b.score - a.score || a.ticker.localeCompare(b.ticker));
        if (eligible.length > 0) {
          const m = eligible.length;
          const baskets = {
            top10: eligible.slice(0, Math.min(10, m)),
            top20: eligible.slice(0, Math.min(20, m)),
            market: eligible,
            bottom10: eligible.slice(Math.max(0, m - 10)),
          };
          for (const k of keys) {
            const st = state[k];
            const currentNav = st.equity[st.equity.length - 1];
            const basket = baskets[k];
            st.shares.clear();
            st.lastPrices.clear();
            if (basket.length > 0) {
              const alloc = currentNav / basket.length;
              for (const item of basket) {
                st.shares.set(item.ticker, alloc / item.price);
                st.lastPrices.set(item.ticker, item.price);
              }
              st.cash = 0;
            } else {
              st.cash = currentNav;
            }
          }
          rebalanceDates.push(snap.date);
        }
      }
    }

    const series = {};
    const summary = {};
    for (const k of keys) {
      const st = state[k];
      const finalValue = st.equity[st.equity.length - 1];
      series[k] = st.equity;
      summary[k] = {
        finalValue,
        totalReturnPct: ((finalValue - initialCapital) / initialCapital) * 100.0,
        maxDrawdownPct: st.maxDrawdownPct,
      };
    }

    return {
      dates: matrix.dates,
      rebalanceDates,
      series,
      summary,
    };
  }

  function buildTopPickReportCard(
    matrix,
    masterStocksByTicker,
    { scoreKey = "composite", topN = 10, minDays = 5, activeOnly = false } = {},
  ) {
    const snapshots = matrix?.snapshots || [];
    const nDates = snapshots.length;
    if (!nDates) {
      return {
        picks: [],
        summary: {
          total: 0,
          positiveCount: 0,
          beatMarketCount: 0,
          avgReturnPct: null,
          medianReturnPct: null,
          avgAlphaPct: null,
        },
      };
    }

    const tracker = new Map();

    for (let t = 0; t < nDates; t++) {
      const snap = snapshots[t];
      const scoreMap = snap[scoreKey];
      if (!scoreMap) continue;

      const ranked = [];
      for (const [ticker, score] of scoreMap.entries()) {
        const p = snap.prices.get(ticker);
        if (isFiniteNumber(score) && isFinitePositive(p)) {
          ranked.push({ ticker, score, price: p });
        }
      }
      ranked.sort((a, b) => b.score - a.score || a.ticker.localeCompare(b.ticker));

      const limit = Math.min(topN, ranked.length);
      for (let idx = 0; idx < limit; idx++) {
        const item = ranked[idx];
        const rank = idx + 1;
        let rec = tracker.get(item.ticker);
        if (!rec) {
          rec = {
            ticker: item.ticker,
            firstEntryIdx: t,
            firstEntryDate: snap.date,
            entryPrice: item.price,
            daysInTopN: 0,
            bestRank: rank,
            lastTopIdx: t,
          };
          tracker.set(item.ticker, rec);
        }
        rec.daysInTopN++;
        if (rank < rec.bestRank) rec.bestRank = rank;
        rec.lastTopIdx = t;
      }
    }

    const lastSnap = snapshots[nDates - 1];
    const latestRanked = [];
    if (lastSnap[scoreKey]) {
      for (const [ticker, score] of lastSnap[scoreKey].entries()) {
        const p = lastSnap.prices.get(ticker);
        if (isFiniteNumber(score) && isFinitePositive(p)) {
          latestRanked.push({ ticker, score });
        }
      }
      latestRanked.sort(
        (a, b) => b.score - a.score || a.ticker.localeCompare(b.ticker),
      );
    }
    const latestRankMap = new Map();
    latestRanked.forEach((item, idx) => {
      latestRankMap.set(item.ticker, idx + 1);
    });

    const allPicks = [];
    for (const rec of tracker.values()) {
      let latestIdx = -1;
      let latestPrice = null;
      for (let t = nDates - 1; t >= rec.firstEntryIdx; t--) {
        const p = snapshots[t].prices.get(rec.ticker);
        if (isFinitePositive(p)) {
          latestIdx = t;
          latestPrice = p;
          break;
        }
      }
      if (latestIdx < 0 || !isFinitePositive(latestPrice)) continue;

      let peakPrice = rec.entryPrice;
      for (let t = rec.firstEntryIdx; t <= latestIdx; t++) {
        const p = snapshots[t].prices.get(rec.ticker);
        if (isFinitePositive(p) && p > peakPrice) {
          peakPrice = p;
        }
      }

      const startPrices = snapshots[rec.firstEntryIdx].prices;
      const endPrices = snapshots[latestIdx].prices;
      const mktRets = [];
      for (const [mTicker, p0] of startPrices.entries()) {
        const p1 = endPrices.get(mTicker);
        if (isFinitePositive(p0) && isFinitePositive(p1)) {
          mktRets.push(((p1 - p0) / p0) * 100.0);
        }
      }
      const marketReturnPct = average(mktRets);
      const returnPct = ((latestPrice - rec.entryPrice) / rec.entryPrice) * 100.0;
      const peakReturnPct = ((peakPrice - rec.entryPrice) / rec.entryPrice) * 100.0;
      const alphaPct =
        marketReturnPct !== null ? returnPct - marketReturnPct : null;
      const latestRank = latestRankMap.get(rec.ticker) ?? null;
      const isCurrentlyTopN = latestRank !== null && latestRank <= topN;

      const stockMeta = masterStocksByTicker?.get(rec.ticker);

      allPicks.push({
        ticker: rec.ticker,
        industry: stockMeta?.Industry || "-",
        firstEntryDate: rec.firstEntryDate,
        daysInTopN: rec.daysInTopN,
        bestRank: rec.bestRank,
        latestRank,
        isCurrentlyTopN,
        entryPrice: rec.entryPrice,
        latestPrice,
        returnPct,
        marketReturnPct,
        alphaPct,
        peakReturnPct,
      });
    }

    const filtered = allPicks.filter((p) => {
      if (activeOnly) return p.isCurrentlyTopN;
      return p.daysInTopN >= minDays;
    });

    filtered.sort(
      (a, b) => b.returnPct - a.returnPct || a.ticker.localeCompare(b.ticker),
    );

    const rets = filtered.map((p) => p.returnPct).filter(isFiniteNumber);
    const alphas = filtered.map((p) => p.alphaPct).filter(isFiniteNumber);

    return {
      picks: filtered,
      summary: {
        total: filtered.length,
        positiveCount: filtered.filter((p) => p.returnPct > 0).length,
        beatMarketCount: filtered.filter(
          (p) => p.alphaPct !== null && p.alphaPct > 0,
        ).length,
        avgReturnPct: average(rets),
        medianReturnPct: median(rets),
        avgAlphaPct: average(alphas),
      },
    };
  }

  const api = {
    computeSpearmanRankIC,
    buildBacktestMatrix,
    runForwardHorizonAnalysis,
    runRebalancedStrategy,
    buildTopPickReportCard,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    global.NordnetBacktest = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
