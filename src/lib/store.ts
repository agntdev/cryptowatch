import { createRequire } from "node:module";

interface StoreClient {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<string>;
  del(key: string): Promise<number>;
  keys(pattern: string): Promise<string[]>;
  sadd(key: string, ...members: string[]): Promise<number>;
  srem(key: string, ...members: string[]): Promise<number>;
  smembers(key: string): Promise<string[]>;
}

class InMemoryClient implements StoreClient {
  private data = new Map<string, string>();
  private sets = new Map<string, Set<string>>();

  async get(key: string) { return this.data.get(key) ?? null; }
  async set(key: string, value: string) { this.data.set(key, value); return "OK"; }
  async del(key: string) { return this.data.delete(key) ? 1 : 0; }
  async keys(pattern: string) {
    const prefix = pattern.replace("*", "");
    return [...this.data.keys()].filter((k) => k.startsWith(prefix));
  }
  async sadd(key: string, ...members: string[]) {
    let s = this.sets.get(key);
    if (!s) { s = new Set(); this.sets.set(key, s); }
    let added = 0;
    for (const m of members) { if (!s.has(m)) { s.add(m); added++; } }
    return added;
  }
  async srem(key: string, ...members: string[]) {
    const s = this.sets.get(key);
    if (!s) return 0;
    let removed = 0;
    for (const m of members) { if (s.delete(m)) removed++; }
    return removed;
  }
  async smembers(key: string) {
    const s = this.sets.get(key);
    return s ? [...s] : [];
  }
}

let _client: StoreClient | null = null;

function getClient(): StoreClient {
  if (_client) return _client;
  const redisUrl = process.env.REDIS_URL;
  if (redisUrl) {
    const require = createRequire(import.meta.url);
    const ioredis: unknown = require("ioredis");
    const Redis = (ioredis as { default?: new (url: string) => StoreClient }).default ?? ioredis as new (url: string) => StoreClient;
    _client = new Redis(redisUrl);
    return _client;
  }
  _client = new InMemoryClient();
  return _client;
}

export interface UserProfile {
  telegram_id: number;
  timezone: string;
  quiet_hours_enabled: boolean;
  quiet_hours_start: number;
  quiet_hours_end: number;
  summary_time: string;
  cooldown_minutes: number;
}

export interface WatchlistEntry {
  user_id: number;
  ticker: string;
  display_name: string;
  coin_id: string;
  enabled: boolean;
}

export interface AlertRule {
  id: string;
  user_id: number;
  ticker: string;
  alert_type: "threshold" | "percent";
  direction: "above" | "below";
  value: number;
  timeframe_hours: number;
  last_fired: number;
  enabled: boolean;
}

export interface PriceSnapshot {
  ticker: string;
  timestamp: number;
  price: number;
  source: string;
}

export interface AdminMetrics {
  active_users: number;
  alert_fire_counts: number;
  recent_errors: string[];
}

const prefix = "cryptowatch:";

function userKey(id: number) { return `${prefix}user:${id}`; }
function watchlistKey(userId: number) { return `${prefix}watchlist:${userId}`; }
function alertKey(userId: number) { return `${prefix}alert:${userId}`; }
function alertIdKey(id: string) { return `${prefix}alertid:${id}`; }
function priceKey(ticker: string) { return `${prefix}price:${ticker}`; }
const metricsKey = `${prefix}metrics`;
const userIndexKey = `${prefix}users`;

// --- User profiles ---

export async function getUser(userId: number): Promise<UserProfile | null> {
  const raw = await getClient().get(userKey(userId));
  if (!raw) return null;
  return JSON.parse(raw) as UserProfile;
}

export async function saveUser(profile: UserProfile): Promise<void> {
  const c = getClient();
  await c.set(userKey(profile.telegram_id), JSON.stringify(profile));
  await c.sadd(userIndexKey, String(profile.telegram_id));
}

export async function ensureUser(userId: number): Promise<UserProfile> {
  const existing = await getUser(userId);
  if (existing) return existing;
  const profile: UserProfile = {
    telegram_id: userId,
    timezone: "UTC",
    quiet_hours_enabled: false,
    quiet_hours_start: 22,
    quiet_hours_end: 7,
    summary_time: "09:00",
    cooldown_minutes: 120,
  };
  await saveUser(profile);
  return profile;
}

export async function countUsers(): Promise<number> {
  return (await getClient().smembers(userIndexKey)).length;
}

export async function getAllUserIds(): Promise<number[]> {
  const members = await getClient().smembers(userIndexKey);
  return members.map(Number).filter((n) => !isNaN(n));
}

// --- Watchlist ---

export async function getWatchlist(userId: number): Promise<WatchlistEntry[]> {
  const members = await getClient().smembers(watchlistKey(userId));
  const entries: WatchlistEntry[] = [];
  for (const m of members) {
    const raw = await getClient().get(m);
    if (raw) entries.push(JSON.parse(raw) as WatchlistEntry);
  }
  return entries;
}

export async function addToWatchlist(entry: WatchlistEntry): Promise<void> {
  const c = getClient();
  const wk = `${watchlistKey(entry.user_id)}:${entry.ticker}`;
  await c.set(wk, JSON.stringify(entry));
  await c.sadd(watchlistKey(entry.user_id), wk);
}

export async function removeFromWatchlist(userId: number, ticker: string): Promise<void> {
  const c = getClient();
  const wk = `${watchlistKey(userId)}:${ticker}`;
  await c.del(wk);
  await c.srem(watchlistKey(userId), wk);
}

export async function getWatchlistEntry(userId: number, ticker: string): Promise<WatchlistEntry | null> {
  const raw = await getClient().get(`${watchlistKey(userId)}:${ticker}`);
  if (!raw) return null;
  return JSON.parse(raw) as WatchlistEntry;
}

// --- Alerts ---

export async function getAlerts(userId: number): Promise<AlertRule[]> {
  const members = await getClient().smembers(alertKey(userId));
  const alerts: AlertRule[] = [];
  for (const m of members) {
    const raw = await getClient().get(m);
    if (raw) alerts.push(JSON.parse(raw) as AlertRule);
  }
  return alerts;
}

export async function addAlert(alert: AlertRule): Promise<void> {
  const c = getClient();
  await c.set(alertIdKey(alert.id), JSON.stringify(alert));
  await c.sadd(alertKey(alert.user_id), alertIdKey(alert.id));
}

export async function updateAlert(alertId: string, fields: Partial<AlertRule>): Promise<void> {
  const raw = await getClient().get(alertIdKey(alertId));
  if (!raw) return;
  const alert = JSON.parse(raw) as AlertRule;
  Object.assign(alert, fields);
  await getClient().set(alertIdKey(alertId), JSON.stringify(alert));
}

export async function removeAlert(alertId: string): Promise<void> {
  const c = getClient();
  const raw = await c.get(alertIdKey(alertId));
  if (raw) {
    const alert = JSON.parse(raw) as AlertRule;
    await c.srem(alertKey(alert.user_id), alertIdKey(alertId));
  }
  await c.del(alertIdKey(alertId));
}

export async function getAlertsForTicker(ticker: string): Promise<AlertRule[]> {
  const keys = await getClient().keys(`${prefix}alertid:*`);
  const alerts: AlertRule[] = [];
  for (const k of keys) {
    const raw = await getClient().get(k);
    if (raw) {
      const a = JSON.parse(raw) as AlertRule;
      if (a.ticker.toUpperCase() === ticker.toUpperCase() && a.enabled) {
        alerts.push(a);
      }
    }
  }
  return alerts;
}

// --- Price snapshots ---

export async function getPriceSnapshot(ticker: string): Promise<PriceSnapshot | null> {
  const raw = await getClient().get(priceKey(ticker));
  if (!raw) return null;
  return JSON.parse(raw) as PriceSnapshot;
}

export async function savePriceSnapshot(snapshot: PriceSnapshot): Promise<void> {
  await getClient().set(priceKey(snapshot.ticker), JSON.stringify(snapshot));
}

// --- Admin metrics ---

export async function getAdminMetrics(): Promise<AdminMetrics> {
  const raw = await getClient().get(metricsKey);
  if (!raw) return { active_users: 0, alert_fire_counts: 0, recent_errors: [] };
  return JSON.parse(raw) as AdminMetrics;
}

export async function saveAdminMetrics(metrics: AdminMetrics): Promise<void> {
  await getClient().set(metricsKey, JSON.stringify(metrics));
}

export async function recordAlertFired(): Promise<void> {
  const m = await getAdminMetrics();
  m.alert_fire_counts++;
  await saveAdminMetrics(m);
}

export async function recordError(error: string): Promise<void> {
  const m = await getAdminMetrics();
  m.recent_errors.unshift(error);
  if (m.recent_errors.length > 20) m.recent_errors.length = 20;
  await saveAdminMetrics(m);
}

export async function updateActiveUsers(): Promise<void> {
  const m = await getAdminMetrics();
  m.active_users = await countUsers();
  await saveAdminMetrics(m);
}

export function _resetStore(): void {
  _client = null;
}
