import { Composer } from "grammy";
import type { Ctx } from "../bot.js";
import {
  registerMainMenuItem,
  inlineButton,
  inlineKeyboard,
} from "../toolkit/index.js";
import {
  addToWatchlist,
  getWatchlist,
  removeFromWatchlist,
  getWatchlistEntry,
  ensureUser,
} from "../lib/store.js";
import { resolveSymbol, knownCoinId, knownTicker } from "../lib/api.js";

registerMainMenuItem({ label: "➕ Add ticker", data: "ticker:add", order: 10 });
registerMainMenuItem({ label: "📊 My Watchlist", data: "ticker:list", order: 20 });
registerMainMenuItem({ label: "BTC", data: "ticker:quick:btc", order: 30 });
registerMainMenuItem({ label: "ETH", data: "ticker:quick:eth", order: 31 });
registerMainMenuItem({ label: "TON", data: "ticker:quick:ton", order: 32 });

const composer = new Composer<Ctx>();

const backToMenu = inlineKeyboard([[inlineButton("⬅️ Back to menu", "menu:main")]]);

// --- Add ticker flow ---

composer.callbackQuery("ticker:add", async (ctx) => {
  await ctx.answerCallbackQuery();
  ctx.session.addSymbolStep = "awaiting_symbol";
  await ctx.editMessageText("Enter the ticker symbol (e.g. BTC, ETH, SOL):", {
    reply_markup: inlineKeyboard([[inlineButton("❌ Cancel", "menu:main")]]),
  });
});

// --- Quick-add for BTC/ETH/TON ---

async function quickAdd(ctx: Ctx, symbol: string) {
  const userId = ctx.from?.id;
  if (!userId) return;
  const coinId = knownCoinId(symbol);
  if (!coinId) return;

  const existing = await getWatchlistEntry(userId, symbol);
  if (existing) {
    await ctx.editMessageText(`${existing.display_name} (${symbol}) is already in your watchlist.`, {
      reply_markup: inlineKeyboard([
        [inlineButton("🔔 Set alert", `alert:start:${symbol}`)],
        [inlineButton("📊 My Watchlist", "ticker:list")],
        [inlineButton("⬅️ Back to menu", "menu:main")],
      ]),
    });
    return;
  }

  const coins = await resolveSymbol(symbol).catch(() => []);
  const coin = coins[0];
  if (!coin) {
    await ctx.editMessageText(`Could not resolve ${symbol}. The price feed may be unavailable.`, {
      reply_markup: backToMenu,
    });
    return;
  }

  await ensureUser(userId);
  await addToWatchlist({
    user_id: userId,
    ticker: coin.symbol,
    display_name: coin.name,
    coin_id: coin.id,
    enabled: true,
  });

  await ctx.editMessageText(
    `${coin.name} (${coin.symbol}) added to your watchlist!`,
    {
      reply_markup: inlineKeyboard([
        [inlineButton("🔔 Set alert", `alert:start:${coin.symbol}`)],
        [inlineButton("📊 My Watchlist", "ticker:list")],
        [inlineButton("⬅️ Back to menu", "menu:main")],
      ]),
    },
  );
}

composer.callbackQuery("ticker:quick:btc", async (ctx) => {
  await ctx.answerCallbackQuery();
  await quickAdd(ctx, "BTC");
});

composer.callbackQuery("ticker:quick:eth", async (ctx) => {
  await ctx.answerCallbackQuery();
  await quickAdd(ctx, "ETH");
});

composer.callbackQuery("ticker:quick:ton", async (ctx) => {
  await ctx.answerCallbackQuery();
  await quickAdd(ctx, "TON");
});

// --- Symbol text input ---

composer.on("message:text", async (ctx, next) => {
  if (ctx.session.addSymbolStep !== "awaiting_symbol") return await next();

  const query = ctx.message.text.trim().toUpperCase();
  if (!query || query.length > 20) {
    await ctx.reply("Please enter a valid ticker symbol (e.g. BTC, ETH). Try again:", {
      reply_markup: inlineKeyboard([[inlineButton("❌ Cancel", "menu:main")]]),
    });
    return;
  }

  const userId = ctx.from?.id;
  if (!userId) return;

  ctx.session.addSymbolQuery = query;
  ctx.session.addSymbolStep = undefined;

  try {
    const results = await resolveSymbol(query);

    if (results.length === 0) {
      await ctx.reply(`No results found for "${query}". Check the symbol and try again.`, {
        reply_markup: inlineKeyboard([
          [inlineButton("🔄 Try again", "ticker:add")],
          [inlineButton("⬅️ Back to menu", "menu:main")],
        ]),
      });
      return;
    }

    if (results.length === 1) {
      const coin = results[0];
      const existing = await getWatchlistEntry(userId, coin.symbol);
      if (existing) {
        await ctx.reply(`${existing.display_name} (${coin.symbol}) is already in your watchlist.`, {
          reply_markup: inlineKeyboard([
            [inlineButton("🔔 Set alert", `alert:start:${coin.symbol}`)],
            [inlineButton("📊 My Watchlist", "ticker:list")],
            [inlineButton("⬅️ Back to menu", "menu:main")],
          ]),
        });
        return;
      }

      await ensureUser(userId);
      await addToWatchlist({
        user_id: userId,
        ticker: coin.symbol,
        display_name: coin.name,
        coin_id: coin.id,
        enabled: true,
      });

      await ctx.reply(`${coin.name} (${coin.symbol}) added to your watchlist!`, {
        reply_markup: inlineKeyboard([
          [inlineButton("🔔 Set alert", `alert:start:${coin.symbol}`)],
          [inlineButton("📊 My Watchlist", "ticker:list")],
          [inlineButton("⬅️ Back to menu", "menu:main")],
        ]),
      });
    } else {
      const rows = results.map((c) =>
        [inlineButton(`${c.name} (${c.symbol})`, `ticker:select:${c.id}:${c.symbol}:${encodeURIComponent(c.name)}`)],
      );
      rows.push([inlineButton("🔄 Try another", "ticker:add")]);
      rows.push([inlineButton("⬅️ Back to menu", "menu:main")]);
      await ctx.reply(`Multiple results for "${query}" — tap one to add it:`, {
        reply_markup: inlineKeyboard(rows),
      });
    }
  } catch {
    await ctx.reply("Could not contact the price feed. Please try again later.", {
      reply_markup: backToMenu,
    });
  }
});

// --- Select resolved coin from multiple results ---

composer.callbackQuery(/^ticker:select:(.+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const params = ctx.match[1].split(":");
  const coinId = params[0];
  const symbol = params[1];
  const name = decodeURIComponent(params.slice(2).join(":"));
  const userId = ctx.from?.id;
  if (!userId) return;

  const existing = await getWatchlistEntry(userId, symbol);
  if (existing) {
    await ctx.editMessageText(`${existing.display_name} (${symbol}) is already in your watchlist.`, {
      reply_markup: inlineKeyboard([
        [inlineButton("🔔 Set alert", `alert:start:${symbol}`)],
        [inlineButton("📊 My Watchlist", "ticker:list")],
        [inlineButton("⬅️ Back to menu", "menu:main")],
      ]),
    });
    return;
  }

  await ensureUser(userId);
  await addToWatchlist({
    user_id: userId,
    ticker: symbol,
    display_name: name,
    coin_id: coinId,
    enabled: true,
  });

  await ctx.editMessageText(`${name} (${symbol}) added to your watchlist!`, {
    reply_markup: inlineKeyboard([
      [inlineButton("🔔 Set alert", `alert:start:${symbol}`)],
      [inlineButton("📊 My Watchlist", "ticker:list")],
      [inlineButton("⬅️ Back to menu", "menu:main")],
    ]),
  });
});

// --- My Watchlist ---

composer.callbackQuery("ticker:list", async (ctx) => {
  await ctx.answerCallbackQuery();
  const userId = ctx.from?.id;
  if (!userId) return;
  const entries = await getWatchlist(userId);

  if (entries.length === 0) {
    await ctx.editMessageText(
      "Your watchlist is empty.\n\nTap ➕ Add ticker to start tracking coins.",
      {
        reply_markup: inlineKeyboard([
          [inlineButton("➕ Add ticker", "ticker:add")],
          [inlineButton("⬅️ Back to menu", "menu:main")],
        ]),
      },
    );
    return;
  }

  const lines = entries.map(
    (e) => `${e.enabled ? "🟢" : "🔴"} ${e.display_name} (${e.ticker})`,
  );

  const rows: ReturnType<typeof inlineButton>[][] = entries.map((e) => [
    inlineButton(`🔔 Alert ${e.ticker}`, `alert:start:${e.ticker}`),
    inlineButton(`❌ Remove ${e.ticker}`, `ticker:remove:${e.ticker}`),
  ]);
  rows.push([inlineButton("➕ Add ticker", "ticker:add")]);
  rows.push([inlineButton("⬅️ Back to menu", "menu:main")]);

  await ctx.editMessageText(`📊 Your Watchlist\n\n${lines.join("\n")}`, {
    reply_markup: inlineKeyboard(rows),
  });
});

composer.callbackQuery(/^ticker:remove:(.+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const ticker = ctx.match[1];
  const userId = ctx.from?.id;
  if (!userId) return;
  await removeFromWatchlist(userId, ticker);
  await ctx.editMessageText(`${ticker} removed from your watchlist.`, {
    reply_markup: inlineKeyboard([
      [inlineButton("📊 My Watchlist", "ticker:list")],
      [inlineButton("➕ Add ticker", "ticker:add")],
      [inlineButton("⬅️ Back to menu", "menu:main")],
    ]),
  });
});

export default composer;
