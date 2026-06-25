import { buildBot } from "./bot.js";
import { setDefaultCommands } from "./toolkit/index.js";
import { generateDailySummary, checkAndFireAlerts } from "./handlers/schedule.js";
import { getUser, getAllUserIds } from "./lib/store.js";
import type { Ctx } from "./bot.js";
import type { Bot } from "grammy";

let bot: Bot<Ctx> | null = null;

function startScheduler() {
  // Check every 60 seconds if any user's scheduled summary time matches
  const interval = setInterval(async () => {
    if (!bot) return;
    try {
      const now = new Date();
      const currentTime = `${String(now.getUTCHours()).padStart(2, "0")}:${String(now.getUTCMinutes()).padStart(2, "0")}`;

      // Scan all users
      const userIds = await getAllUserIds();

      for (const uid of userIds) {
        try {
          const profile = await getUser(uid);
          if (!profile || !profile.summary_time) continue;
          if (profile.summary_time === currentTime) {
            await generateDailySummary(bot.api, profile.telegram_id);
          }
        } catch {
          // Skip individual user errors
        }
      }

      // Check alerts
      await checkAndFireAlerts(bot.api);
    } catch {
      // Scheduler errors are non-fatal
    }
  }, 60_000);

  interval.unref(); // Don't keep the process alive for the scheduler during tests
}

async function main() {
  const token = process.env.BOT_TOKEN;
  if (!token) {
    console.error("BOT_TOKEN is required");
    process.exit(1);
  }
  bot = await buildBot(token);
  // Publish the "/" command list to Telegram (discoverability). A button-first
  // bot exposes only /start + /help; everything else is reached via menu buttons.
  await setDefaultCommands(bot, [
    { command: "price", description: "Check crypto prices" },
    { command: "admin_stats", description: "View admin metrics" },
  ]);
  startScheduler();
  bot.start();
}

main().catch((err) => {
  console.error("fatal:", err);
  process.exit(1);
});
