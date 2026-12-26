(function (global) {
  "use strict";

  const DEFAULT_INITIAL_CASH = 10000;

  function isFinitePositive(val) {
    return typeof val === "number" && Number.isFinite(val) && val > 0;
  }

  function isFiniteNumber(val) {
    return typeof val === "number" && Number.isFinite(val);
  }

  function createEmptyPortfolio(initialCash = DEFAULT_INITIAL_CASH) {
    const cleanCash = isFinitePositive(initialCash)
      ? Number(initialCash)
      : DEFAULT_INITIAL_CASH;
    return {
      version: 1,
      initialCash: cleanCash,
      trades: [],
    };
  }

  function sortTradesChronologically(trades) {
    if (!Array.isArray(trades)) return [];
    return trades
      .map((trade, origIdx) => ({ trade, origIdx }))
      .sort((a, b) => {
        const da = String(a.trade.date || "");
        const db = String(b.trade.date || "");
        if (da !== db) return da.localeCompare(db);
        const sa = a.trade.side === "SELL" ? 1 : 0;
        const sb = b.trade.side === "SELL" ? 1 : 0;
        if (sa !== sb) return sa - sb;
        return a.origIdx - b.origIdx;
      })
      .map(({ trade }) => ({ ...trade }));
  }

  function getPriceForTickerOnDate(
    ticker,
    dateStr,
    historicalData,
    latestPricesByTicker,
    latestDateStr,
  ) {
    if (!ticker) return { price: null, resolvedDate: null };

    const latestP = latestPricesByTicker?.get(ticker);
    if (!dateStr || (latestDateStr && dateStr >= latestDateStr)) {
      if (isFinitePositive(latestP)) {
        return { price: latestP, resolvedDate: latestDateStr || null };
      }
    }

    const dates = historicalData?.dates;
    const entry = historicalData?.tickers?.[ticker];
    if (Array.isArray(dates) && entry && Array.isArray(entry.idx)) {
      const target = dateStr || dates[dates.length - 1];
      for (let i = entry.idx.length - 1; i >= 0; i--) {
        const dIdx = entry.idx[i];
        const d = dates[dIdx];
        const p = entry.price?.[i];
        if (d && d <= target && isFinitePositive(p)) {
          return { price: p, resolvedDate: d };
        }
      }
    }

    if (isFinitePositive(latestP)) {
      return { price: latestP, resolvedDate: latestDateStr || null };
    }
    return { price: null, resolvedDate: null };
  }

  function applySingleTrade(holdingMap, cashRef, trade) {
    const ticker = trade.ticker;
    const shares = Number(trade.shares);
    const price = Number(trade.price);
    if (!ticker || !isFinitePositive(shares) || !isFinitePositive(price)) {
      return 0;
    }

    if (trade.side === "BUY") {
      const cost = shares * price;
      cashRef.cash -= cost;
      let h = holdingMap.get(ticker);
      if (!h) {
        h = {
          ticker,
          shares: 0,
          costBasis: 0,
          firstBuyDate: trade.date,
          lastPrice: price,
        };
        holdingMap.set(ticker, h);
      }
      h.shares += shares;
      h.costBasis += cost;
      h.lastPrice = price;
      if (!h.firstBuyDate || trade.date < h.firstBuyDate) {
        h.firstBuyDate = trade.date;
      }
      return 0;
    }

    if (trade.side === "SELL") {
      const h = holdingMap.get(ticker);
      if (!h || h.shares <= 0) return 0;
      const sellShares = Math.min(shares, h.shares);
      if (sellShares <= 0) return 0;
      const avgCost = h.costBasis / h.shares;
      const realized = sellShares * (price - avgCost);
      h.costBasis = Math.max(0, h.costBasis - sellShares * avgCost);
      h.shares -= sellShares;
      h.lastPrice = price;
      cashRef.cash += sellShares * price;
      if (h.shares <= 1e-8) {
        holdingMap.delete(ticker);
      }
      return realized;
    }

    return 0;
  }

  function computePortfolioState(
    portfolio,
    latestPricesByTicker,
    historicalData,
    latestDateStr,
  ) {
    const initialCash = isFinitePositive(portfolio?.initialCash)
      ? Number(portfolio.initialCash)
      : DEFAULT_INITIAL_CASH;
    const sortedTrades = sortTradesChronologically(portfolio?.trades || []);

    const cashRef = { cash: initialCash };
    const holdingMap = new Map();
    let realizedPnL = 0;

    for (const trade of sortedTrades) {
      realizedPnL += applySingleTrade(holdingMap, cashRef, trade);
    }

    const holdings = [];
    let holdingsValue = 0;
    let unrealizedPnL = 0;

    for (const h of holdingMap.values()) {
      const liveP = latestPricesByTicker?.get(h.ticker);
      const fallback = getPriceForTickerOnDate(
        h.ticker,
        latestDateStr,
        historicalData,
        latestPricesByTicker,
        latestDateStr,
      ).price;
      const currentPrice = isFinitePositive(liveP)
        ? liveP
        : isFinitePositive(fallback)
          ? fallback
          : h.lastPrice;

      const avgCost = h.shares > 0 ? h.costBasis / h.shares : 0;
      const marketValue = h.shares * currentPrice;
      const uPnL = marketValue - h.costBasis;
      const uPct = h.costBasis > 0 ? (uPnL / h.costBasis) * 100.0 : 0;

      holdingsValue += marketValue;
      unrealizedPnL += uPnL;

      holdings.push({
        ticker: h.ticker,
        shares: h.shares,
        avgCost,
        costBasis: h.costBasis,
        currentPrice,
        marketValue,
        unrealizedPnL: uPnL,
        unrealizedPct: uPct,
        weightPct: 0,
        firstBuyDate: h.firstBuyDate,
      });
    }

    const totalEquity = cashRef.cash + holdingsValue;
    const totalPnL = totalEquity - initialCash;
    const totalReturnPct = initialCash > 0 ? (totalPnL / initialCash) * 100.0 : 0;

    for (const h of holdings) {
      h.weightPct = totalEquity > 0 ? (h.marketValue / totalEquity) * 100.0 : 0;
    }

    holdings.sort(
      (a, b) => b.marketValue - a.marketValue || a.ticker.localeCompare(b.ticker),
    );

    return {
      initialCash,
      cash: cashRef.cash,
      holdingsValue,
      totalEquity,
      totalPnL,
      totalReturnPct,
      unrealizedPnL,
      realizedPnL,
      openCount: holdings.length,
      winCount: holdings.filter((h) => h.unrealizedPnL > 0).length,
      tradeCount: sortedTrades.length,
      firstTradeDate: sortedTrades.length ? sortedTrades[0].date : null,
      holdings,
      trades: sortedTrades,
    };
  }

  function buildPriceLookupByHistDate(historicalData) {
    const rawDates = historicalData?.dates || [];
    const rawTickers = historicalData?.tickers || {};
    const datePriceMaps = rawDates.map(() => new Map());
    const dateStrToIndex = new Map();
    rawDates.forEach((d, idx) => dateStrToIndex.set(d, idx));

    for (const [ticker, entry] of Object.entries(rawTickers)) {
      if (!entry || !Array.isArray(entry.idx)) continue;
      for (let i = 0; i < entry.idx.length; i++) {
        const dIdx = entry.idx[i];
        const p = entry.price?.[i];
        if (dIdx >= 0 && dIdx < rawDates.length && isFinitePositive(p)) {
          datePriceMaps[dIdx].set(ticker, p);
        }
      }
    }

    return { rawDates, dateStrToIndex, datePriceMaps };
  }

  function computePortfolioEquityCurve(
    portfolio,
    historicalData,
    latestDateStr,
    latestPricesByTicker,
  ) {
    const sortedTrades = sortTradesChronologically(portfolio?.trades || []);
    if (!sortedTrades.length) {
      return {
        dates: [],
        portfolioEquity: [],
        benchmarkEquity: [],
        benchmarkReturnPct: null,
      };
    }

    const initialCash = isFinitePositive(portfolio?.initialCash)
      ? Number(portfolio.initialCash)
      : DEFAULT_INITIAL_CASH;
    const startDate = sortedTrades[0].date;

    const { rawDates, dateStrToIndex, datePriceMaps } =
      buildPriceLookupByHistDate(historicalData);

    const evalDateSet = new Set();
    if (startDate) evalDateSet.add(startDate);
    for (const d of rawDates) {
      if (d >= startDate) evalDateSet.add(d);
    }
    if (latestDateStr && latestDateStr >= startDate) {
      evalDateSet.add(latestDateStr);
    }
    const evalDates = [...evalDateSet].sort();

    const getDatePrices = (dateStr) => {
      if (latestDateStr && dateStr === latestDateStr && latestPricesByTicker?.size) {
        return latestPricesByTicker;
      }
      const histIdx = dateStrToIndex.get(dateStr);
      if (histIdx !== undefined) {
        return datePriceMaps[histIdx];
      }
      // Fallback: closest prior historical date in historicalData
      for (let i = rawDates.length - 1; i >= 0; i--) {
        if (rawDates[i] <= dateStr) {
          return datePriceMaps[i];
        }
      }
      return latestPricesByTicker || new Map();
    };

    const cashRef = { cash: initialCash };
    const holdingMap = new Map();
    const lastPrices = new Map();
    let tradeCursor = 0;

    const portfolioEquity = [];
    const benchmarkEquity = [];
    let benchmarkVal = initialCash;
    let prevBenchPrices = null;

    for (let i = 0; i < evalDates.length; i++) {
      const d = evalDates[i];
      while (
        tradeCursor < sortedTrades.length &&
        sortedTrades[tradeCursor].date <= d
      ) {
        const trade = sortedTrades[tradeCursor++];
        applySingleTrade(holdingMap, cashRef, trade);
        if (isFinitePositive(trade.price)) {
          lastPrices.set(trade.ticker, trade.price);
        }
      }

      const dayPrices = getDatePrices(d);
      let nav = cashRef.cash;
      for (const h of holdingMap.values()) {
        const liveP = dayPrices.get(h.ticker);
        const p = isFinitePositive(liveP)
          ? liveP
          : lastPrices.get(h.ticker) || h.lastPrice;
        if (isFinitePositive(liveP)) {
          lastPrices.set(h.ticker, liveP);
        }
        if (isFinitePositive(p)) {
          nav += h.shares * p;
        }
      }
      portfolioEquity.push(Number(nav.toFixed(2)));

      if (i > 0 && prevBenchPrices && dayPrices) {
        let sumRet = 0;
        let cnt = 0;
        for (const [ticker, p0] of prevBenchPrices.entries()) {
          const p1 = dayPrices.get(ticker);
          if (isFinitePositive(p0) && isFinitePositive(p1)) {
            sumRet += (p1 - p0) / p0;
            cnt++;
          }
        }
        if (cnt > 0) {
          benchmarkVal *= 1 + sumRet / cnt;
        }
      }
      benchmarkEquity.push(Number(benchmarkVal.toFixed(2)));
      if (dayPrices && dayPrices.size > 0) {
        prevBenchPrices = dayPrices;
      }
    }

    const benchmarkEnd = benchmarkEquity[benchmarkEquity.length - 1];
    const benchmarkReturnPct =
      initialCash > 0 ? ((benchmarkEnd - initialCash) / initialCash) * 100.0 : null;

    return {
      dates: evalDates,
      portfolioEquity,
      benchmarkEquity,
      benchmarkReturnPct,
    };
  }

  function computeWatchlistPerformance(
    watchlistTickers,
    watchlistMeta,
    latestPricesByTicker,
  ) {
    const items = [];
    let validSum = 0;
    let validCount = 0;
    let positiveCount = 0;

    for (const ticker of watchlistTickers || []) {
      const meta = watchlistMeta?.[ticker];
      const addedPrice = meta?.addedPrice;
      const addedDate = meta?.addedDate || null;
      const currentPrice = latestPricesByTicker?.get(ticker);

      let returnPct = null;
      if (isFinitePositive(addedPrice) && isFinitePositive(currentPrice)) {
        returnPct = ((currentPrice - addedPrice) / addedPrice) * 100.0;
        validSum += returnPct;
        validCount++;
        if (returnPct > 0) positiveCount++;
      }

      items.push({
        ticker,
        addedDate,
        addedPrice: isFinitePositive(addedPrice) ? addedPrice : null,
        currentPrice: isFinitePositive(currentPrice) ? currentPrice : null,
        returnPct,
      });
    }

    return {
      items,
      validCount,
      avgReturnPct: validCount > 0 ? validSum / validCount : null,
      positiveCount,
    };
  }

  function validateImportedPortfolio(raw, validTickerSet) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw new Error("Invalid portfolio JSON: root value must be an object.");
    }
    const initialCash = Number(raw.initialCash);
    if (!isFinitePositive(initialCash)) {
      throw new Error("Invalid portfolio JSON: initialCash must be a positive number.");
    }
    if (!Array.isArray(raw.trades)) {
      throw new Error("Invalid portfolio JSON: trades must be an array.");
    }

    const cleanTrades = raw.trades.map((t, idx) => {
      if (!t || typeof t !== "object") {
        throw new Error(`Trade #${idx + 1} is malformed.`);
      }
      const ticker = String(t.ticker || "").trim();
      if (!ticker || (validTickerSet && !validTickerSet.has(ticker))) {
        throw new Error(`Trade #${idx + 1} references unknown ticker '${ticker}'.`);
      }
      const side = String(t.side || "").toUpperCase();
      if (side !== "BUY" && side !== "SELL") {
        throw new Error(`Trade #${idx + 1} has invalid side '${t.side}'.`);
      }
      const dateStr = String(t.date || "").trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
        throw new Error(`Trade #${idx + 1} has invalid date '${dateStr}' (expected YYYY-MM-DD).`);
      }
      const shares = Number(t.shares);
      const price = Number(t.price);
      if (!isFinitePositive(shares) || !isFinitePositive(price)) {
        throw new Error(`Trade #${idx + 1} must have positive shares and price.`);
      }
      return {
        id:
          typeof t.id === "string" && t.id
            ? t.id
            : `imp_${idx}_${ticker}_${dateStr}`,
        date: dateStr,
        ticker,
        side,
        shares,
        price,
        amount: Number((shares * price).toFixed(2)),
      };
    });

    return {
      version: 1,
      initialCash,
      trades: sortTradesChronologically(cleanTrades),
    };
  }

  const api = {
    DEFAULT_INITIAL_CASH,
    createEmptyPortfolio,
    sortTradesChronologically,
    getPriceForTickerOnDate,
    computePortfolioState,
    computePortfolioEquityCurve,
    computeWatchlistPerformance,
    validateImportedPortfolio,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    global.NordnetPortfolio = api;
  }
})(typeof window !== "undefined" ? window : globalThis);
