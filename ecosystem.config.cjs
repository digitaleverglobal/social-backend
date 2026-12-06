/**
 * PM2 process file for the API.
 *
 *   pm2 start ecosystem.config.cjs --env production
 *   pm2 reload social-inbox-api          # after a deploy
 *   pm2 logs social-inbox-api            # tail (JSON; pipe to `npx pino-pretty`)
 *
 * ONE instance, fork mode — on purpose. Socket.IO rooms/presence, the rate-limit counters
 * and the short webhook retry timers all live in process memory. Cluster mode would split
 * them across processes (agents miss live events, limits multiply). One Node process
 * handles a team inbox comfortably; scale up the VPS before scaling out. Going
 * multi-instance needs the Socket.IO Redis adapter + sticky sessions + a Redis
 * rate-limit store first.
 */
module.exports = {
  apps: [
    {
      name: 'social-inbox-api',
      script: 'server.js',
      cwd: __dirname, // .env and uploads/ are resolved from here
      exec_mode: 'fork',
      instances: 1,

      // Restart policy
      autorestart: true,
      max_memory_restart: '512M',
      exp_backoff_restart_delay: 200, // back off on crash loops (e.g. DB down)
      min_uptime: '10s',
      max_restarts: 20,

      // Graceful start/stop: server.js sends 'ready' once listening, and closes
      // Socket.IO + HTTP + DB on SIGINT within 10 s.
      wait_ready: true,
      listen_timeout: 15000,
      kill_timeout: 12000,

      // Logs: stdout/stderr to files, timestamps added by pino (not PM2)
      out_file: './logs/api.out.log',
      error_file: './logs/api.err.log',
      merge_logs: true,
      time: false,

      env: {
        NODE_ENV: 'development',
      },
      env_production: {
        NODE_ENV: 'production',
      },
    },
  ],
};
