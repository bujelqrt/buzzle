import { config } from "./config.js";
import { installFetchGuard } from "./fetch-guard.js";

if (!config.tokenSecret || config.tokenSecret.length < 32) {
  console.error("TOKEN_SECRET wajib diisi minimal 32 karakter di .env");
  process.exit(1);
}

// Harus sebelum modul scraper di-import (scraper menangkap globalThis.fetch).
installFetchGuard();

const { createApp } = await import("./app.js");
const app = createApp();

const server = app.listen(config.port, config.host, () => {
  console.log(
    JSON.stringify({ event: "listen", host: config.host, port: config.port })
  );
});

function shutdown() {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref();
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
