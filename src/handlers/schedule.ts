import { Composer } from "grammy";
import type { Ctx } from "../bot.js";
import {
  registerMainMenuItem,
  inlineButton,
  inlineKeyboard,
} from "../toolkit/index.js";
import {
  getUser,
  saveUser,
  ensureUser,
  getWatchlist,
  getAlerts,
  getAlertsForTicker,
  getAllUserIds,
  getPriceSnapshot,
  savePriceSnapshot,
  recordAlertFired,
  recordError,
  updateAlert,
} from "../lib/store.js";
import { getPrices } from "../lib/api.js";

registerMainMenuItem({ label: "⚙️ Settings", data: "schedule:settings", order: 90 });

const composer = new Composer<Ctx>();

const backToMenu = inlineKeyboard([[inlineButton("⬅️ Back to menu", "menu:main")]]);

// --- Settings menu ---

composer.callbackQuery("schedule:settings", async (ctx) => {
  await ctx.answerCallbackQuery();
  const userId = ctx.from?.id;
  if (!userId) return;
  const profile = await ensureUser(userId);

  const tz = profile.timezone || "UTC";
  const summary = profile.summary_time || "09:00";
  const quiet = profile.quiet_hours_enabled
    ? `${profile.quiet_hours_start}:00-${profile.quiet_hours_end}:00 UTC`
    : "Off";
  const cooldown = profile.cooldown_minutes || 120;

  await ctx.editMessageText(
    `⚙️ Settings\n\n` +
      `Timezone: ${tz}\n` +
      `Daily summary: ${summary} UTC\n` +
      `Quiet hours: ${quiet}\n` +
      `Alert cooldown: ${cooldown}m`,
    {
      reply_markup: inlineKeyboard([
        [inlineButton("🕐 Timezone", "schedule:set:timezone")],
        [inlineButton("📅 Summary time", "schedule:set:summary")],
        [inlineButton("🔇 Quiet hours", "schedule:quiet")],
        [inlineButton("↩️ Redirect", "schedule:show:redirect")],
        [inlineButton("⬅️ Back to menu", "menu:main")],
      ]),
    },
  );
});

// --- Timezone setting ---

composer.callbackQuery("schedule:set:timezone", async (ctx) => {
  await ctx.answerCallbackQuery();
  ctx.session.settingsStep = "awaiting_timezone";
  await ctx.editMessageText(
    "Enter your timezone offset from UTC (e.g. -5 for EST, 3 for MSK, 0 for UTC):",
    {
      reply_markup: inlineKeyboard([[inlineButton("❌ Cancel", "schedule:settings")]]),
    },
  );
});

// --- Summary time setting ---

composer.callbackQuery("schedule:set:summary", async (ctx) => {
  await ctx.answerCallbackQuery();
  ctx.session.settingsStep = "awaiting_summary_time";
  await ctx.editMessageText(
    "Enter your preferred daily summary time as HH:MM (UTC time, e.g. 09:00):",
    {
      reply_markup: inlineKeyboard([[inlineButton("❌ Cancel", "schedule:settings")]]),
    },
  );
});

// --- Quiet hours ---

composer.callbackQuery("schedule:quiet", async (ctx) => {
  await ctx.answerCallbackQuery();
  const userId = ctx.from?.id;
  if (!userId) return;
  const profile = await getUser(userId);

  if (profile?.quiet_hours_enabled) {
    await saveUser({ ...profile, quiet_hours_enabled: false });
    await ctx.editMessageText("🔇 Quiet hours disabled.", {
      reply_markup: inlineKeyboard([
        [inlineButton("⚙️ Back to settings", "schedule:settings")],
        [inlineButton("⬅️ Back to menu", "menu:main")],
      ]),
    });
    return;
  }

  await ctx.editMessageText(
    "Set quiet hours to suppress notifications during a block of time.\n\nQuiet hours are in UTC. Enter the START hour (0-23):",
    {
      reply_markup: inlineKeyboard([[inlineButton("❌ Cancel", "schedule:settings")]]),
    },
  );
  ctx.session.settingsStep = "awaiting_quiet_start";
});

// --- Text input handling for settings ---

composer.on("message:text", async (ctx, next) => {
  const step = ctx.session.settingsStep;
  if (!step) return await next();

  const userId = ctx.from?.id;
  if (!userId) return;

  const profile = await ensureUser(userId);
  const text = ctx.message.text.trim();

  if (step === "awaiting_timezone") {
    const offset = parseInt(text, 10);
    if (isNaN(offset) || offset < -12 || offset > 14) {
      await ctx.reply("Please enter a valid UTC offset between -12 and 14 (e.g. -5, 0, 3):", {
        reply_markup: inlineKeyboard([[inlineButton("❌ Cancel", "schedule:settings")]]),
      });
      return;
    }
    const tz = offset >= 0 ? `UTC+${offset}` : `UTC${offset}`;
    await saveUser({ ...profile, timezone: tz });
    ctx.session.settingsStep = undefined;
    await ctx.reply(`Timezone set to ${tz}.`, {
      reply_markup: inlineKeyboard([
        [inlineButton("⚙️ Back to settings", "schedule:settings")],
        [inlineButton("⬅️ Back to menu", "menu:main")],
      ]),
    });
    return;
  }

  if (step === "awaiting_summary_time") {
    if (!/^\d{2}:\d{2}$/.test(text)) {
      await ctx.reply("Please enter a valid time in HH:MM format (e.g. 09:00):", {
        reply_markup: inlineKeyboard([[inlineButton("❌ Cancel", "schedule:settings")]]),
      });
      return;
    }
    const [h, m] = text.split(":").map(Number);
    if (h < 0 || h > 23 || m < 0 || m > 59) {
      await ctx.reply("Invalid time. Hours 0-23, minutes 0-59 (e.g. 09:00):", {
        reply_markup: inlineKeyboard([[inlineButton("❌ Cancel", "schedule:settings")]]),
      });
      return;
    }
    await saveUser({ ...profile, summary_time: text });
    ctx.session.settingsStep = undefined;
    await ctx.reply(`Daily summary time set to ${text} UTC.`, {
      reply_markup: inlineKeyboard([
        [inlineButton("⚙️ Back to settings", "schedule:settings")],
        [inlineButton("⬅️ Back to menu", "menu:main")],
      ]),
    });
    return;
  }

  if (step === "awaiting_quiet_start") {
    const start = parseInt(text, 10);
    if (isNaN(start) || start < 0 || start > 23) {
      await ctx.reply("Enter a valid hour (0-23):", {
        reply_markup: inlineKeyboard([[inlineButton("❌ Cancel", "schedule:settings")]]),
      });
      return;
    }
    ctx.session.settingsStep = "awaiting_quiet_end";
    await saveUser({ ...profile, quiet_hours_start: start });
    await ctx.reply("Now enter the quiet hours END hour (0-23):", {
      reply_markup: inlineKeyboard([
        [inlineButton("❌ Cancel", "schedule:settings")],
      ]),
    });
    return;
  }

  if (step === "awaiting_quiet_end") {
    const end = parseInt(text, 10);
    if (isNaN(end) || end < 0 || end > 23) {
      await ctx.reply("Enter a valid hour (0-23):", {
        reply_markup: inlineKeyboard([[inlineButton("❌ Cancel", "schedule:settings")]]),
      });
      return;
    }
    await saveUser({
      ...profile,
      quiet_hours_end: end,
      quiet_hours_enabled: true,
    });
    ctx.session.settingsStep = undefined;
    await ctx.reply(
      `🔇 Quiet hours set: ${profile.quiet_hours_start}:00–${end}:00 UTC. Alerts and summaries will be suppressed during this time.`,
      {
        reply_markup: inlineKeyboard([
          [inlineButton("⚙️ Back to settings", "schedule:settings")],
          [inlineButton("⬅️ Back to menu", "menu:main")],
        ]),
      },
    );
    return;
  }

  return await next();
});

// --- Daily summary generation (triggered by scheduler or button) ---

export async function generateDailySummary(
  api: Ctx["api"],
  userId: number,
) {
  const profile = await getUser(userId);
  if (!profile) return;

  const now = new Date();
  const currentHour = now.getUTCHours();
  if (profile.quiet_hours_enabled) {
    const { quiet_hours_start, quiet_hours_end } = profile;
    if (quiet_hours_start < quiet_hours_end) {
      if (currentHour >= quiet_hours_start && currentHour < quiet_hours_end) return;
    } else {
      if (currentHour >= quiet_hours_start || currentHour < quiet_hours_end) return;
    }
  }

  const entries = await getWatchlist(userId);
  if (entries.length === 0) return;

  const alerts = await getAlerts(userId);
  const activeAlerts = alerts.filter((a) => a.enabled);

  try {
    const coinIds = entries.map((e) => e.coin_id);
    const prices = await getPrices(coinIds);
    const priceMap = new Map(prices.map((p) => [p.id, p]));

    const lines = entries.map((e) => {
      const p = priceMap.get(e.coin_id);
      if (!p) return `${e.display_name} (${e.ticker}): unavailable`;
      let line = `${e.display_name} (${e.ticker}): $${p.price_usd.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
      if (p.change_24h_pct !== null) {
        const sign = p.change_24h_pct >= 0 ? "+" : "";
        line += ` (24h: ${sign}${p.change_24h_pct.toFixed(2)}%)`;
      }
      return line;
    });

    let msg = `📊 Daily Summary\n\n${lines.join("\n")}`;

    if (activeAlerts.length > 0) {
      const alertLines = activeAlerts.map((a) => {
        const desc =
          a.alert_type === "threshold"
            ? `Price ${a.direction} $${a.value.toFixed(2)}`
            : `${a.value}% ${a.direction === "above" ? "up" : "down"} move`;
        return `${a.ticker}: ${desc} (${a.enabled ? "active" : "paused"})`;
      });
      msg += `\n\n🔔 Active alerts:\n${alertLines.join("\n")}`;
    }

    await api.sendMessage(userId, msg);
  } catch {
    // Silent retry on next cycle
  }
}

export async function checkAndFireAlerts(api: Ctx["api"]) {
  try {
    const userIds = await getAllUserIds();
    const now = Date.now();

    // Collect all unique tickers from all users' alerts
    const tickerSet = new Set<string>();
    for (const uid of userIds) {
      const alerts = await getAlerts(uid);
      for (const a of alerts) {
        if (a.enabled) tickerSet.add(a.ticker);
      }
    }

    if (tickerSet.size === 0) return;

    // Fetch current prices for all tracked tickers at once
    const tickers = [...tickerSet];
    // Map ticker to coin_id via watchlist entries
    const tickerToCoinId = new Map<string, string>();
    for (const uid of userIds) {
      const watchlist = await getWatchlist(uid);
      for (const w of watchlist) {
        if (w.enabled && tickerSet.has(w.ticker) && !tickerToCoinId.has(w.ticker)) {
          tickerToCoinId.set(w.ticker, w.coin_id);
        }
      }
    }

    const coinIds = [...new Set(tickerToCoinId.values())];
    if (coinIds.length === 0) return;

    const prices = await getPrices(coinIds);
    const priceMap = new Map(prices.map((p) => [p.id, p]));
    // Also index by ticker
    const priceByTicker = new Map<string, number>();
    for (const [ticker, coinId] of tickerToCoinId) {
      const p = priceMap.get(coinId);
      if (p) priceByTicker.set(ticker, p.price_usd);
    }

    // Save snapshots for price change tracking
    for (const p of prices) {
      if (p.price_usd) {
        await savePriceSnapshot({
          ticker: p.symbol,
          timestamp: now,
          price: p.price_usd,
          source: "coingecko",
        });
      }
    }

    // Evaluate alerts for each user
    for (const uid of userIds) {
      const profile = await getUser(uid);
      if (!profile) continue;

      // Respect quiet hours
      const currentHour = new Date().getUTCHours();
      if (profile.quiet_hours_enabled) {
        const { quiet_hours_start, quiet_hours_end } = profile;
        const inQuiet =
          quiet_hours_start < quiet_hours_end
            ? currentHour >= quiet_hours_start && currentHour < quiet_hours_end
            : currentHour >= quiet_hours_start || currentHour < quiet_hours_end;
        if (inQuiet) continue;
      }

      const alerts = await getAlerts(uid);
      const cooldownMs = (profile.cooldown_minutes || 120) * 60 * 1000;

      for (const alert of alerts) {
        if (!alert.enabled) continue;

        const currentPrice = priceByTicker.get(alert.ticker);
        if (currentPrice === undefined) continue;

        // Check cooldown
        if (alert.last_fired > 0 && now - alert.last_fired < cooldownMs) continue;

        let triggered = false;

        if (alert.alert_type === "threshold") {
          if (alert.direction === "above" && currentPrice >= alert.value) triggered = true;
          if (alert.direction === "below" && currentPrice <= alert.value) triggered = true;
        } else {
          // Percent change: compare against previous snapshot
          const snapshot = await getPriceSnapshot(alert.ticker);
          if (snapshot && snapshot.timestamp > 0 && snapshot.price > 0) {
            const pctChange = Math.abs((currentPrice - snapshot.price) / snapshot.price) * 100;
            if (pctChange >= alert.value) triggered = true;
          }
        }

        if (triggered) {
          const directionText = alert.alert_type === "threshold"
            ? `is ${alert.direction} $${alert.value.toFixed(2)}`
            : `moved ${alert.value}% (currently $${currentPrice.toFixed(2)})`;
          const msg =
            `🚨 Alert triggered!\n\n` +
            `${alert.ticker} price ${directionText}\n` +
            `Current price: $${currentPrice.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

          try {
            await api.sendMessage(uid, msg);
            await updateAlert(alert.id, { last_fired: now });
            await recordAlertFired();
          } catch (e) {
            await recordError(`Alert send failed for user ${uid}: ${String(e)}`);
          }
        }
      }
    }
  } catch (e) {
    await recordError(`Alert check failed: ${String(e)}`);
  }
}

export default composer;
