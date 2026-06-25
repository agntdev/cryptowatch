import { Composer } from "grammy";
import type { Ctx } from "../bot.js";
import {
  registerMainMenuItem,
  inlineButton,
  inlineKeyboard,
} from "../toolkit/index.js";
import {
  getWatchlist,
  getPriceSnapshot,
  savePriceSnapshot,
} from "../lib/store.js";
import { getPrices } from "../lib/api.js";

registerMainMenuItem({ label: "💵 Check prices", data: "price:check", order: 5 });

const composer = new Composer<Ctx>();

const backToMenu = inlineKeyboard([[inlineButton("⬅️ Back to menu", "menu:main")]]);

async function buildPriceReply(ctx: Ctx, edit: boolean) {
  const userId = ctx.from?.id;
  if (!userId) return;
  const entries = await getWatchlist(userId);
  if (entries.length === 0) {
    const msg =
      "Your watchlist is empty.\n\nTap ➕ Add ticker to start tracking coins, then use /price to check them.";
    const kb = inlineKeyboard([
      [inlineButton("➕ Add ticker", "ticker:add")],
      [inlineButton("⬅️ Back to menu", "menu:main")],
    ]);
    if (edit && ctx.callbackQuery) {
      await ctx.editMessageText(msg, { reply_markup: kb });
    } else {
      await ctx.reply(msg, { reply_markup: kb });
    }
    return;
  }

  const coinIds = entries.map((e) => e.coin_id);
  const now = Date.now();
  let staleWarnings: string[] = [];

  try {
    const prices = await getPrices(coinIds);
    const priceMap = new Map(prices.map((p) => [p.id, p]));

    for (const p of prices) {
      const prevSnapshot = await getPriceSnapshot(p.symbol);
      if (p.price_usd) {
        await savePriceSnapshot({
          ticker: p.symbol,
          timestamp: now,
          price: p.price_usd,
          source: "coingecko",
        });
        if (prevSnapshot && prevSnapshot.timestamp > 0) {
          const ageMs = now - prevSnapshot.timestamp;
          const ageHr = ageMs / 3600000;
          if (ageHr > 1) {
            staleWarnings.push(`Previous price for ${p.symbol} is ${ageHr.toFixed(1)}h old.`);
          }
        }
      }
    }

    const lines = entries.map((e) => {
      const p = priceMap.get(e.coin_id);
      if (!p) return `${e.ticker}: unavailable`;
      let line = `${e.ticker}: $${p.price_usd.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
      if (p.change_24h_pct !== null) {
        const sign = p.change_24h_pct >= 0 ? "+" : "";
        line += ` (24h: ${sign}${p.change_24h_pct.toFixed(2)}%)`;
      }
      return line;
    });

    let msg = `💵 Prices (USD)\n\n${lines.join("\n")}`;
    if (staleWarnings.length > 0) {
      msg += `\n\n⚠️ ${staleWarnings.join("\n")}`;
    }

    const kb = inlineKeyboard([
      [inlineButton("🔄 Refresh", "price:check")],
      [inlineButton("⬅️ Back to menu", "menu:main")],
    ]);

    if (edit && ctx.callbackQuery) {
      await ctx.editMessageText(msg, { reply_markup: kb });
    } else {
      await ctx.reply(msg, { reply_markup: kb });
    }
  } catch {
    const msg = "Could not fetch prices right now. Please try again later.";
    if (edit && ctx.callbackQuery) {
      await ctx.editMessageText(msg, { reply_markup: backToMenu });
    } else {
      await ctx.reply(msg, { reply_markup: backToMenu });
    }
  }
}

composer.command("price", async (ctx) => {
  await buildPriceReply(ctx, false);
});

composer.callbackQuery("price:check", async (ctx) => {
  await ctx.answerCallbackQuery();
  await buildPriceReply(ctx, true);
});

export default composer;
