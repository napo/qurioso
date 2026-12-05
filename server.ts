import 'dotenv/config';
import express from 'express';
import http from 'http';
import { WebSocket } from 'ws';
import path from 'path';
import { fileURLToPath } from 'url';
import os from 'os';
import { announceHomework, flushAssignments, restoreAssignments } from './server/persistence';
import { parentPort, runtime, sessions } from './server/roomStore';
import { roomFor, sweepIdleRooms } from './server/rooms';
import { installApi } from './server/routes';
import { attachWsUpgrade, wss } from './server/websocket';

// Entry point: the room state lives in server/roomStore.ts, the rules in server/rooms.ts,
// the HTTP API in server/routes.ts, the WebSocket protocol in server/websocket.ts and homework persistence in server/persistence.ts.
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const app = express();
const requestedPort = Number(process.env.PORT ?? 0);
if (!Number.isInteger(requestedPort) || requestedPort < 0 || requestedPort > 65535) {
  throw new Error('PORT must be an integer between 0 and 65535');
}
runtime.listeningPort = requestedPort;

restoreAssignments();
// Deadlines pass with nobody connected: check every minute.
setInterval(() => { for (const pin of sessions.keys()) roomFor(pin, false); sweepIdleRooms(); announceHomework(); }, 60_000).unref();
process.on('SIGTERM', () => { flushAssignments(); process.exit(0); });
process.on('beforeExit', flushAssignments);
installApi(app);
setInterval(() => {
  for (const ws of wss.clients) if (ws.readyState === WebSocket.OPEN) ws.ping();
}, 30000).unref();

// Mounting Vite in development or static serving in production
async function startServer() {
  const isProduction = process.env.NODE_ENV === 'production';
  const server = http.createServer(app);
  attachWsUpgrade(server);

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR === 'true' ? false : { server },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = process.env.QURIOSO_DIST_PATH || path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distPath, 'index.html'));
    });
  }

  // The native app asks for the previous port: links and saved participant credentials of open homework keep working.
  const preferredPort = Number(process.env.QURIOSO_PREFERRED_PORT ?? 0);
  let fallback = requestedPort === 0 && Number.isInteger(preferredPort) && preferredPort > 0 && preferredPort <= 65535;
  server.on('error', (error: NodeJS.ErrnoException) => {
    if (fallback && ['EADDRINUSE', 'EACCES'].includes(error.code || '')) { fallback = false; server.listen(requestedPort, '0.0.0.0'); return; }
    console.error('Unable to start Qurioso:', error.message);
    process.exit(1);
  });
  server.listen(fallback ? preferredPort : requestedPort, '0.0.0.0');
  server.once('listening', () => {
    runtime.listeningPort = (server.address() as import('net').AddressInfo).port;
    parentPort?.postMessage({ type: 'ready', port: runtime.listeningPort });
    announceHomework();
    console.log(`Qurioso: http://localhost:${runtime.listeningPort}`);
    for (const networks of Object.values(os.networkInterfaces())) {
      for (const net of networks || []) {
        if (net.family === 'IPv4' && !net.internal) console.log(`Wi-Fi / LAN: http://${net.address}:${runtime.listeningPort}`);
      }
    }
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
