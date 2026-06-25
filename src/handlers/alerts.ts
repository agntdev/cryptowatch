import { Composer } from "grammy";
import type { Ctx } from "../bot.js";
import {
  registerMainMenuItem,
  inlineButton,
  inlineKeyboard,
} from "../toolkit/index.js";
import {
  addAlert,
  getAlerts,
  removeAlert,
  updateAlert,
  getWatchlistEntry,
} from "../lib/store.js";

registerMainMenuItem({ label: "🔔 My Alerts", data: "alert:list", order: 15 });

const composer = new Composer<Ctx>();

const backToMenu = inlineKeyboard([[inlineButton("⬅️ Back to menu", "menu:main")]]);

// --- Start alert creation ---

composer.callbackQuery(/^alert:start:(.+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const ticker = ctx.match[1];
  const userId = ctx.from?.id;
  if (!userId) return;

  const entry = await getWatchlistEntry(userId, ticker);
  if (!entry) {
    await ctx.editMessageText(`${ticker} is not in your watchlist. Add it first.`, {
      reply_markup: backToMenu,
    });
    return;
  }

  ctx.session.alertFlow = {
    ticker: entry.ticker,
    coinId: entry.coin_id,
    coinName: entry.display_name,
    step: "awaiting_type",
  };

  await ctx.editMessageText(
    `🔔 Set alert for ${entry.display_name} (${entry.ticker})\n\nChoose alert type:`,
    {
      reply_markup: inlineKeyboard([
        [inlineButton("💲 Price threshold", "alert:type:threshold")],
        [inlineButton("📈 Percent change", "alert:type:percent")],
        [inlineButton("❌ Cancel", "menu:main")],
      ]),
    },
  );
});

// --- Alert type selection ---

composer.callbackQuery("alert:type:threshold", async (ctx) => {
  await ctx.answerCallbackQuery();
  const flow = ctx.session.alertFlow;
  if (!flow) return;
  flow.alertType = "threshold";
  flow.step = "awaiting_direction";

  await ctx.editMessageText(
    `🔔 Price threshold alert for ${flow.coinName} (${flow.ticker})\n\nWhen the price goes:`,
    {
      reply_markup: inlineKeyboard([
        [inlineButton("📈 Above", "alert:dir:above")],
        [inlineButton("📉 Below", "alert:dir:below")],
        [inlineButton("❌ Cancel", "menu:main")],
      ]),
    },
  );
});

composer.callbackQuery("alert:type:percent", async (ctx) => {
  await ctx.answerCallbackQuery();
  const flow = ctx.session.alertFlow;
  if (!flow) return;
  flow.alertType = "percent";
  flow.step = "awaiting_value";

  await ctx.editMessageText(
    `🔔 Percent change alert for ${flow.coinName} (${flow.ticker})\n\nEnter the percent change that should trigger an alert (e.g. 5 for 5%):`,
    {
      reply_markup: inlineKeyboard([[inlineButton("❌ Cancel", "menu:main")]]),
    },
  );
});

// --- Direction selection (threshold alerts) ---

composer.callbackQuery("alert:dir:above", async (ctx) => {
  await ctx.answerCallbackQuery();
  const flow = ctx.session.alertFlow;
  if (!flow) return;
  flow.direction = "above";
  flow.step = "awaiting_value";

  await ctx.editMessageText(
    `🔔 Threshold alert for ${flow.coinName} (${flow.ticker})\n\nEnter the price in USD that should trigger the alert:`,
    {
      reply_markup: inlineKeyboard([[inlineButton("❌ Cancel", "menu:main")]]),
    },
  );
});

composer.callbackQuery("alert:dir:below", async (ctx) => {
  await ctx.answerCallbackQuery();
  const flow = ctx.session.alertFlow;
  if (!flow) return;
  flow.direction = "below";
  flow.step = "awaiting_value";

  await ctx.editMessageText(
    `🔔 Threshold alert for ${flow.coinName} (${flow.ticker})\n\nEnter the price in USD that should trigger the alert:`,
    {
      reply_markup: inlineKeyboard([[inlineButton("❌ Cancel", "menu:main")]]),
    },
  );
});

// --- Value input (text) ---

composer.on("message:text", async (ctx, next) => {
  const flow = ctx.session.alertFlow;
  if (!flow || flow.step !== "awaiting_value") return await next();

  const text = ctx.message.text.trim();
  const value = parseFloat(text);
  if (isNaN(value) || value <= 0) {
    await ctx.reply("Please enter a valid positive number:", {
      reply_markup: inlineKeyboard([[inlineButton("❌ Cancel", "menu:main")]]),
    });
    return;
  }

  const alertId = `alert_${ctx.from?.id}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const alert = {
    id: alertId,
    user_id: ctx.from!.id,
    ticker: flow.ticker,
    alert_type: flow.alertType!,
    direction: flow.direction ?? "above",
    value,
    timeframe_hours: flow.alertType === "percent" ? 1 : 0,
    last_fired: 0,
    enabled: true,
  };

  await addAlert(alert);
  ctx.session.alertFlow = undefined;

  const desc =
    flow.alertType === "threshold"
      ? `Price ${flow.direction} $${value.toFixed(2)}`
      : `${value}% ${flow.direction} move`;

  await ctx.reply(
    `✅ Alert created for ${flow.coinName} (${flow.ticker}):\n\n${desc}`,
    {
      reply_markup: inlineKeyboard([
        [inlineButton("📊 My Alerts", "alert:list")],
        [inlineButton("⬅️ Back to menu", "menu:main")],
      ]),
    },
  );
});

// --- My Alerts ---

composer.callbackQuery("alert:list", async (ctx) => {
  await ctx.answerCallbackQuery();
  const userId = ctx.from?.id;
  if (!userId) return;
  const alerts = await getAlerts(userId);

  if (alerts.length === 0) {
    await ctx.editMessageText(
      "No alerts set.\n\nAdd a ticker to your watchlist, then tap 🔔 Set alert to create one.",
      {
        reply_markup: inlineKeyboard([
          [inlineButton("➕ Add ticker", "ticker:add")],
          [inlineButton("⬅️ Back to menu", "menu:main")],
        ]),
      },
    );
    return;
  }

  const lines = alerts.map((a) => {
    const desc =
      a.alert_type === "threshold"
        ? `Price ${a.direction} $${a.value.toFixed(2)}`
        : `${a.value}% ${a.direction === "above" ? "up" : "down"} move`;
    return `${a.enabled ? "🟢" : "🔴"} ${a.ticker}: ${desc}`;
  });

  const rows: ReturnType<typeof inlineButton>[][] = alerts.map((a) => [
    inlineButton(
      a.enabled ? "🔴 Disable" : "🟢 Enable",
      `alert:toggle:${a.id}`,
    ),
    inlineButton(`❌ Remove`, `alert:delete:${a.id}`),
  ]);
  rows.push([inlineButton("⬅️ Back to menu", "menu:main")]);

  await ctx.editMessageText(`🔔 Your Alerts\n\n${lines.join("\n")}`, {
    reply_markup: inlineKeyboard(rows),
  });
});

composer.callbackQuery(/^alert:toggle:(.+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const alertId = ctx.match[1];
  const userId = ctx.from?.id;
  if (!userId) return;
  const alerts = await getAlerts(userId);
  const alert = alerts.find((a) => a.id === alertId);
  if (!alert) return;

  await updateAlert(alertId, { enabled: !alert.enabled });
  await ctx.editMessageText(
    `${alert.ticker} alert ${alert.enabled ? "disabled" : "enabled"}.`,
    {
      reply_markup: inlineKeyboard([
        [inlineButton("📊 My Alerts", "alert:list")],
        [inlineButton("⬅️ Back to menu", "menu:main")],
      ]),
    },
  );
});

composer.callbackQuery(/^alert:delete:(.+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const alertId = ctx.match[1];
  const userId = ctx.from?.id;
  if (!userId) return;
  await removeAlert(alertId);
  await ctx.editMessageText("Alert removed.", {
    reply_markup: inlineKeyboard([
      [inlineButton("📊 My Alerts", "alert:list")],
      [inlineButton("⬅️ Back to menu", "menu:main")],
    ]),
  });
});

export default composer;
