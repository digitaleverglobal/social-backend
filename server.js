import http from "node:http";
import { Op } from "sequelize";
import { config, checkProductionConfig } from "./src/config/env.js";
import { createApp } from "./src/app.js";
import { sequelize, WebhookLog } from "./src/models/index.js";
import { initSocket } from "./src/sockets/index.js";
import { purgeExpiredTokens } from "./src/services/tokenService.js";
import { logger } from "./src/utils/logger.js";

/** Delete webhook_logs past the retention window (they contain customer messages). */
async function purgeWebhookLogs() {
  if (!config.webhookLogRetentionDays) return;
  const cutoff = new Date(
    Date.now() - config.webhookLogRetentionDays * 86400000,
  );
  const removed = await WebhookLog.destroy({
    where: { created_at: { [Op.lt]: cutoff } },
  });
  if (removed)
    logger.info(
      { removed, days: config.webhookLogRetentionDays },
      "Purged old webhook logs",
    );
}

async function start() {
  const { errors, warnings } = checkProductionConfig();
  warnings.forEach((w) => logger.warn(`Config: ${w}`));
  if (errors.length) {
    errors.forEach((e) => logger.fatal(`Config: ${e}`));
    throw new Error(
      "Refusing to start with an insecure production configuration (see above)",
    );
  }

  await sequelize.authenticate();
  logger.info("Database connection established");

  const app = createApp();
  const server = http.createServer(app);
  const io = initSocket(server);

  server.on("error", (err) => {
    if (err.code === "EADDRINUSE")
      logger.fatal(
        `Port ${config.port} is already in use — set a different PORT in .env`,
      );
    else logger.fatal({ err }, "HTTP server error");
    process.exit(1);
  });

  // Bind to loopback in production: only Nginx on the same host should reach the app
  const host = process.env.HOST || (config.isProd ? "127.0.0.1" : undefined);
  server.listen(config.port, host, () => {
    logger.info(
      `API listening on http://${host || "localhost"}:${config.port} (${config.env})`,
    );
    logger.info(
      `Webhook endpoint: ${config.publicUrl || `http://localhost:${config.port}`}/webhook`,
    );
    // PM2 (wait_ready: true) waits for this before treating a (re)start as successful
    if (process.send) process.send("ready");
  });

  const housekeeping = () => {
    purgeExpiredTokens().catch((err) =>
      logger.error({ err }, "Refresh token purge failed"),
    );
    purgeWebhookLogs().catch((err) =>
      logger.error({ err }, "Webhook log purge failed"),
    );
  };
  setTimeout(housekeeping, 60 * 1000).unref();
  setInterval(housekeeping, 6 * 60 * 60 * 1000).unref();

  const shutdown = (signal) => {
    logger.info(`${signal} received, shutting down`);
    io.close();
    server.close(async () => {
      await sequelize.close().catch(() => {});
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10000).unref();
  };
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

process.on("unhandledRejection", (reason) =>
  logger.error({ err: reason }, "Unhandled promise rejection"),
);
// State may be corrupt after an uncaught exception: log it and let PM2 restart the process
process.on("uncaughtException", (err) => {
  logger.fatal({ err }, "Uncaught exception — exiting");
  setTimeout(() => process.exit(1), 200).unref();
});

start().catch((err) => {
  logger.fatal({ err }, "Failed to start server");
  process.exit(1);
});
