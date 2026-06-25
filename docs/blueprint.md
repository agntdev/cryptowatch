# CryptoWatch — Bot specification

**Archetype:** custom

A personal Telegram bot for tracking crypto price alerts and summaries. Users manage private watchlists with threshold/percent-move alerts, receive on-demand price checks, and optional daily summaries. Admin metrics track user activity and alert frequency.

> This is the complete contract for the bot. Implement EVERY entry point, flow, feature, integration, and edge case below. The completeness review checks the bot against this document after each build pass.

## Primary audience

- Individual crypto traders/investors
- Telegram users seeking price alerts
- Crypto data enthusiasts

## Success criteria

- Users receive accurate price alerts within configured thresholds
- Daily summaries are delivered at user-specified times
- Admin metrics dashboard shows active user counts and top alerts

## Entry points

Every feature must be reachable from the bot's command/button surface (button-first; only /start and /help are slash commands).

- **/start** (command, actor: user, command: /start) — Open main menu with quick-add buttons for BTC/ETH/TON
- **/price** (command, actor: user, command: /price) — Check current prices and price changes for watchlist coins
- **/admin_stats** (command, actor: owner, command: /admin_stats) — Admin view of user metrics and alert statistics
- **Add ticker** (button, actor: user, callback: ticker:add) — Open ticker addition flow with symbol resolution

## Flows

### Onboarding
_Trigger:_ /start

1. Display welcome message
2. Show quick-add buttons for BTC/ETH/TON
3. Prompt for timezone and summary preferences

_Data touched:_ User profile

### Alert creation
_Trigger:_ ticker selection

1. Resolve ticker symbol
2. Prompt for alert type (threshold/percent)
3. Collect parameters via inline buttons
4. Confirm and store alert rule

_Data touched:_ Watchlist entry, Alert rules

### Price check
_Trigger:_ /price

1. Fetch current price data
2. Display prices with 1-hour changes
3. Show stale data warnings if applicable

_Data touched:_ Price snapshot history

### Daily summary
_Trigger:_ scheduled time

1. Generate summary of watchlist prices
2. Highlight 1-hour/24-hour changes
3. Include only active alerts if configured

_Data touched:_ User profile, Price snapshot history

## Data entities

Durable data (must survive a restart) uses the toolkit's persistent store, never in-memory maps.

- **User profile** _(retention: persistent)_ — User preferences and settings
  - fields: telegram_id, timezone, quiet_hours, summary_time, cooldown_settings
- **Watchlist entry** _(retention: persistent)_ — Tracked cryptocurrency symbols
  - fields: user_id, ticker, display_name, enabled
- **Alert rules** _(retention: persistent)_ — Price alert configurations
  - fields: user_id, ticker, alert_type, direction, value, timeframe, last_fired, enabled
- **Price snapshot history** _(retention: persistent)_ — Timestamped price data for change calculations
  - fields: ticker, timestamp, price, source
- **Admin metrics** _(retention: persistent)_ — Aggregated usage statistics
  - fields: active_users, alert_fire_counts, recent_errors

## Integrations

- **Telegram** (required) — Bot API messaging
- **Price feed API** (required) — Cryptocurrency price data
Call external APIs against their real contract (correct endpoints, ids, params); credentials from env. Do not fake responses.

## Owner controls

- /admin_stats command for metrics viewing
- Configurable price feed retry parameters
- Customizable default cooldown periods

## Notifications

- Price threshold alerts with price deltas
- Percent move alerts with timeframes
- Daily summary notifications
- Admin error summaries

## Permissions & privacy

- All user data private by default
- Admin metrics anonymized (no PII)
- Quiet hours suppression respects user preferences

## Edge cases

- Unknown ticker resolution with suggestions
- Price feed failures with silent retries
- Alert cooldown expiration tracking
- Summary suppression during quiet hours

## Required tests

- End-to-end alert triggering with price changes
- Daily summary delivery at configured times
- Quiet hours alert suppression validation
- Admin metrics accuracy verification

## Assumptions

- USD as default currency
- UTC timezone fallback
- 1-hour default for percent alerts
- 2-hour default cooldown period
