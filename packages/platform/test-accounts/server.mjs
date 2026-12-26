// Starts the stand-in for Accounts. README.md describes its settings and the test API.
// @ts-check
import http from 'node:http';
import { createApp } from './src/app.mjs';

const { PORT = '8080', PUBLIC_URL, APP, CLIENT_SECRET, FEATURES, LIMITS } = process.env;
const url = (PUBLIC_URL || `http://localhost:${PORT}`).replace(/\/$/, '');
const app = createApp({
  url,
  app: APP || undefined,
  clientSecret: CLIENT_SECRET || undefined,
  features: FEATURES?.split(',')
    .map((f) => f.trim())
    .filter(Boolean),
  limits: LIMITS ? JSON.parse(LIMITS) : undefined,
});
const server = http
  .createServer(app)
  .listen(Number(PORT), () => console.log(`test-accounts on ${url}`));
for (const signal of ['SIGINT', 'SIGTERM'])
  process.on(signal, () => server.close(() => process.exit(0)).closeAllConnections());
