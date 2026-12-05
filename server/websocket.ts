import http from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import { MAX_MESSAGE_BYTES, ProtocolError, check, object, id, pin as validatePin } from './sessionProtocol';
import { ConnectedClient, matches, publicAccess, publicSockets, sessionClients, token } from './roomStore';
import { clientKey, createLimiter } from './rateLimit';
import { allowedOrigin, broadcast, envelope, presenterDevice, receiveAnswer, requireHost, requirePlayer, roomFor, send, updateRoom } from './rooms';

export const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES, perMessageDeflate: false });
// A class reconnecting after a Wi-Fi drop opens many sockets from one address at once: generous, but not unlimited.
const connectionLimit = createLimiter(120, 60_000);
/** Per socket, in a 10 second window: ordinary play sends a handful of messages, so this only stops a flood. */
export const MESSAGES_PER_WINDOW = 200, REACTIONS_PER_WINDOW = 10, MESSAGE_WINDOW_MS = 10_000;
export function attachWsUpgrade(httpServer: http.Server) {
  httpServer.on('upgrade', (request, socket, head) => {
    try {
      const url = new URL(request.url || '', `http://${request.headers.host || 'localhost'}`);
      if (url.pathname !== '/ws') return; // Vite owns its HMR upgrade path.
      if (connectionLimit(clientKey(request, publicAccess.isPublic(request)))) {
        socket.end('HTTP/1.1 429 Too Many Requests\r\nRetry-After: 60\r\nConnection: close\r\n\r\n'); return;
      }
      if (publicAccess.isPublic(request)) {
        if (!publicAccess.originAllowed(request)) { socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); return; }
        wss.handleUpgrade(request, socket, head, ws => wss.emit('connection', ws, request)); return;
      }
      if (!allowedOrigin(request.headers.origin, request.headers.host, request.socket.remoteAddress)) {
        socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        return;
      }
      wss.handleUpgrade(request, socket, head, ws => wss.emit('connection', ws, request));
    } catch { socket.destroy(); }
  });
}

wss.on('connection', (ws: WebSocket, request: http.IncomingMessage) => {
  const publicShare = publicAccess.isPublic(request) ? publicAccess.snapshot() : null;
  if (publicShare) { publicSockets.add(ws); ws.once('close', () => publicSockets.delete(ws)); }
  let client: ConnectedClient | undefined;
  let credential: string | undefined;
  const deadline = setTimeout(() => ws.close(1008, 'Registration required'), 10000);
  deadline.unref();
  ws.on('error', () => {}); // Includes maxPayload violations; ws closes with 1009.
  const messageLimit = createLimiter(MESSAGES_PER_WINDOW, MESSAGE_WINDOW_MS), reactionLimit = createLimiter(REACTIONS_PER_WINDOW, MESSAGE_WINDOW_MS);
  ws.on('message', (message, isBinary) => {
    try {
      if (messageLimit('messages')) { ws.close(1008, 'Too many messages'); return; }
      if (publicShare && publicAccess.snapshot() !== publicShare) { ws.close(1008, 'Internet sharing stopped'); return; }
      if (isBinary) throw new ProtocolError(400, 'Text messages required');
      let parsed: unknown;
      try { parsed = JSON.parse(message.toString()); } catch { throw new ProtocolError(400, 'Invalid JSON'); }
      const data = object(parsed);
      check(typeof data.type === 'string' && data.type.length <= 64, 'Invalid message type');
      if (data.type === 'REGISTER') {
        const pin = validatePin(data.pin), room = roomFor(pin);
        if (publicShare && (pin !== publicShare.pin || data.role !== 'player')) throw new ProtocolError(403, 'Public access is for participants in the shared session only');
        const supplied = token(data.token);
        // Derive privileges from the credential. A declared role cannot elevate a player.
        let role: 'host' | 'player';
        let playerId: string | undefined;
        if (matches(supplied, room.hostToken)) {
          if (!presenterDevice(request)) throw new ProtocolError(403, 'Presenter access is available only on the teacher computer');
          role = 'host'; check(data.role === 'host');
        } else {
          playerId = id(data.playerId);
          requirePlayer(room, playerId, supplied);
          role = 'player';
          if (data.role !== role) throw new ProtocolError(403, 'Role not authorized');
        }
        if (client) sessionClients.get(client.pin)?.delete(client);
        client = { ws, pin, role, playerId };
        credential = supplied;
        sessionClients.get(pin)!.add(client);
        clearTimeout(deadline);
        send(ws, envelope(room, role === 'host', playerId)); return;
      }
      if (!client) throw new ProtocolError(403, 'Registration required');
      const room = roomFor(client.pin);
      if (client.role === 'host') requireHost(room, credential);
      else requirePlayer(room, client.playerId!, credential);
      if (data.pin !== undefined && data.pin !== client.pin) throw new ProtocolError(403, 'Session mismatch');
      if (data.type === 'SESSION_STATE_UPDATE') {
        requireHost(room, credential);
        updateRoom(room, data.session, data.revision, data.operationId); return;
      }
      if (data.type === 'PLAYER_ANSWER') {
        if (client.role !== 'player') throw new ProtocolError(403, 'Player authorization required');
        if (!receiveAnswer(room, data, credential, client.playerId)) send(ws, envelope(room, false, client.playerId));
        return;
      }
      if (data.type === 'REQUEST_SESSION_SYNC') {
        send(ws, envelope(room, client.role === 'host', client.playerId)); return;
      }
      if (data.type === 'REACTION') {
        if (client.role !== 'player' || data.playerId !== client.playerId) throw new ProtocolError(403, 'Player identity mismatch');
        if (reactionLimit('reactions')) throw new ProtocolError(429, 'Too many reactions');
        check(typeof data.emoji === 'string' && ['👏', '🎉', '🔥', '❤️', '👍', '😮'].includes(data.emoji));
        broadcast(client.pin, { type: 'REACTION', pin: client.pin, playerId: client.playerId, emoji: data.emoji }); return;
      }
      throw new ProtocolError(400, 'Unsupported message type');
    } catch (error) {
      send(ws, { type: 'ERROR', status: error instanceof ProtocolError ? error.status : 500,
        error: error instanceof ProtocolError ? error.message : 'Internal server error' });
    }
  });
  ws.on('close', () => {
    clearTimeout(deadline);
    if (!client) return;
    const clients = sessionClients.get(client.pin);
    clients?.delete(client);
    if (client.role === 'player' && ![...(clients || [])].some(other => other.playerId === client!.playerId)) {
      broadcast(client.pin, { type: 'PLAYER_DISCONNECTED', pin: client.pin, playerId: client.playerId }, true);
    }
  });
  send(ws, { type: 'PING' });
});
setInterval(() => {
  for (const ws of wss.clients) if (ws.readyState === WebSocket.OPEN) ws.ping();
}, 30000).unref();
