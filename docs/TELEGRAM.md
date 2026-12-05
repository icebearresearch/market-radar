# Telegram alerts

The integration is deployed, but the project does not have a bot token yet. Until configured, the dashboard explains that delivery is unavailable.

1. Open the official [@BotFather](https://t.me/BotFather) in Telegram and send `/newbot`.
2. Choose a bot name and username. Keep its token private; do not paste it into chat or source code.
3. In Vercel → Market Radar → Settings → Environment Variables, add `TELEGRAM_BOT_TOKEN` as a **Secret** for Production.
4. Redeploy the project so both the API and scanner receive the secret.
5. Open the dashboard → Telegram alerts → Create connection link. Open the link and press **Start** in your private chat. The link expires after ten minutes and can be used once.

For local testing, place the token in the ignored `.env` file and restart the server. Use a separate bot for local testing: Telegram polling must have one consumer. If a bot already has a webhook, migrate that integration deliberately before using it here.

Only live alerts are queued. Synthetic replay never sends messages. Disconnect removes the chat mapping, pending pairing links and queued deliveries for that browser workspace. Alert insertion and outbox insertion share a database transaction. Temporary delivery errors retry with backoff and respect Telegram's retry interval; jobs expire after an hour or five attempts. Telegram does not provide an idempotency key, so a successful send followed by a lost response can produce a duplicate on retry.

The scanner runs independently of the browser, within Vercel's runtime quota. The integration has automated tests; real Telegram delivery has not been verified without a user-created bot.
