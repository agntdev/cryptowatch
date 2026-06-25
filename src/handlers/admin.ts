import { Composer } from "grammy";
import type { Ctx } from "../bot.js";
import { inlineButton, inlineKeyboard } from "../toolkit/index.js";
import {
  getAdminMetrics,
  countUsers,
  updateActiveUsers,
} from "../lib/store.js";

function getOwnerId(): number {
  const owner = process.env.OWNER_TELEGRAM_ID;
  if (!owner) return 0;
  return parseInt(owner, 10);
}

function isOwner(ctx: Ctx): boolean {
  const ownerId = getOwnerId();
  if (ownerId === 0) return false;
  return ctx.from?.id === ownerId;
}

const composer = new Composer<Ctx>();

const backToMenu = inlineKeyboard([[inlineButton("⬅️ Back to menu", "menu:main")]]);

composer.command("admin_stats", async (ctx) => {
  if (!isOwner(ctx)) {
    await ctx.reply("Access denied. This command is for the bot owner only.");
    return;
  }

  await updateActiveUsers();
  const metrics = await getAdminMetrics();
  const userCount = await countUsers();

  const recentErrors =
    metrics.recent_errors.length > 0
      ? "\n\nRecent errors:\n" + metrics.recent_errors.slice(0, 5).map((e) => `- ${e}`).join("\n")
      : "\n\nNo recent errors.";

  const msg =
    `📊 Admin Dashboard\n\n` +
    `Active users: ${userCount}\n` +
    `Alerts fired: ${metrics.alert_fire_counts}${recentErrors}`;

  await ctx.reply(msg, { reply_markup: backToMenu });
});

export default composer;
