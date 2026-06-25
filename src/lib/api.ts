const COINGECKO_BASE = "https://api.coingecko.com/api/v3";

const COIN_IDS: Record<string, string> = {
  BTC: "bitcoin",
  ETH: "ethereum",
  TON: "the-open-network",
};

const TICKER_FROM_ID: Record<string, string> = {
  bitcoin: "BTC",
  ethereum: "ETH",
  "the-open-network": "TON",
};

export interface CoinInfo {
  id: string;
  symbol: string;
  name: string;
}

export interface PriceData {
  id: string;
  symbol: string;
  name: string;
  price_usd: number;
  change_1h_pct: number | null;
  change_24h_pct: number | null;
}

export interface ResolvedCoin {
  id: string;
  symbol: string;
  name: string;
}

async function fetchWithRetry(url: string, retries = 2): Promise<Response> {
  let lastError: Error | null = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const resp = await fetch(url, {
        headers: { Accept: "application/json" },
      });
      if (resp.ok) return resp;
      if (resp.status === 429) {
        const backoff = Math.pow(2, attempt) * 1000;
        await new Promise((r) => setTimeout(r, backoff));
        continue;
      }
      if (resp.status >= 500 && attempt < retries) {
        await new Promise((r) => setTimeout(r, 500));
        continue;
      }
      throw new Error(`CoinGecko returned ${resp.status}`);
    } catch (e) {
      lastError = e instanceof Error ? e : new Error(String(e));
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 500));
      }
    }
  }
  throw lastError ?? new Error("fetch failed");
}

export function knownCoinId(symbol: string): string | null {
  return COIN_IDS[symbol.toUpperCase()] ?? null;
}

export function knownTicker(coinId: string): string | null {
  return TICKER_FROM_ID[coinId] ?? null;
}

export async function resolveSymbol(query: string): Promise<ResolvedCoin[]> {
  const upper = query.toUpperCase().trim();

  if (COIN_IDS[upper]) {
    const id = COIN_IDS[upper];
    const resp = await fetchWithRetry(`${COINGECKO_BASE}/coins/${id}`);
    const data = (await resp.json()) as { id: string; symbol: string; name: string };
    return [{ id: data.id, symbol: data.symbol.toUpperCase(), name: data.name }];
  }

  const resp = await fetchWithRetry(
    `${COINGECKO_BASE}/search?query=${encodeURIComponent(query)}`,
  );
  const data = (await resp.json()) as { coins?: Array<{ id: string; symbol: string; name: string }> };
  const coins = (data.coins ?? []).slice(0, 5);
  return coins.map((c) => ({ id: c.id, symbol: c.symbol.toUpperCase(), name: c.name }));
}

export async function getPrices(coinIds: string[]): Promise<PriceData[]> {
  if (coinIds.length === 0) return [];
  const ids = coinIds.join(",");
  const resp = await fetchWithRetry(
    `${COINGECKO_BASE}/simple/price?ids=${encodeURIComponent(ids)}&vs_currencies=usd&include_24hr_change=true`,
  );
  const data = (await resp.json()) as Record<
    string,
    { usd: number; usd_24h_change?: number }
  >;

  const results: PriceData[] = [];
  for (const [id, p] of Object.entries(data)) {
    const symbol = TICKER_FROM_ID[id] ?? id.toUpperCase();
    results.push({
      id,
      symbol,
      name: id,
      price_usd: p.usd,
      change_1h_pct: null,
      change_24h_pct: p.usd_24h_change ?? null,
    });
  }
  return results;
}

export async function getCoinInfo(coinId: string): Promise<CoinInfo | null> {
  try {
    const resp = await fetchWithRetry(`${COINGECKO_BASE}/coins/${coinId}`);
    const data = (await resp.json()) as { id: string; symbol: string; name: string };
    return { id: data.id, symbol: data.symbol.toUpperCase(), name: data.name };
  } catch {
    return null;
  }
}
