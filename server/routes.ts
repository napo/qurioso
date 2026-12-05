import express from 'express';
import os from 'os';
import { participantRouteAllowed } from './internetSharing';
import { nicknameAllowed } from '../src/services/nicknameFilter';
import type { Quiz } from '../src/types/quiz';
import { PLAYER_CREDENTIAL_TTL_MS } from '../src/types/playerCredential';
import { MAX_ASSIGNMENT_BYTES, MAX_MESSAGE_BYTES, MAX_PLAYERS, ProtocolError, check, object, id, pin as validatePin,
  player as validatePlayer, session as validateSession, videoQuizDefinition, assignmentQuizDefinition, assignmentSubmission } from './sessionProtocol';
import { ASSIGNMENT_GRACE_MS, assignmentFeedback, assignmentOpen, assignmentTotals, assignmentView, deadlineAllowed, gradeAssignmentAnswer } from './assignments';
import { clientKey, createLimiter } from './rateLimit';
import { flushAssignments, saveAssignments } from './persistence';
import { REMOVED, bearer, creationTokens, deviceCode, publicAccess, publicSockets, runtime, secret, sessionClients, sessions, type Room } from './roomStore';
import { allowedOrigin, broadcast, broadcastState, envelope, presenterDevice, reader, receiveAnswer, requireHost, requirePlayer, roomFor, startRound, remember, updateRoom } from './rooms';

/** Mounts the whole HTTP API: access rules and CORS, body limits, session, homework and desktop routes, and the JSON error handler. */
export function installApi(app: express.Express) {
  /** Every page opened from a participant device starts in participant mode. */
  function participantEntry(req: express.Request, pin?: string) {
    if (req.method !== 'GET' || (req.path !== '/' && req.query.app === undefined)) return undefined;
    if (req.query.role === 'player' && req.query.app === undefined) return undefined;
    const target = new URL(req.originalUrl, 'http://localhost');
    target.searchParams.delete('app');
    target.searchParams.set('role', 'player');
    if (pin) target.searchParams.set('pin', pin);
    return target.pathname + target.search;
  }

  app.use('/api', (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  // Electron forwards assets as well as APIs from its stable origin to the loopback server.
  // Give its module/script responses the same narrowly scoped CORS headers as its API responses.
  app.use((req, res, next) => {
    if (publicAccess.isPublic(req)) {
      if (!publicAccess.originAllowed(req) || !publicAccess.routeAllowed(req.method, new URL(req.url, 'http://localhost').pathname)) {
        res.status(403).json({ error: 'Internet sharing permits participants in the shared session only' }); return;
      }
      // The public entry always opens participant mode; the local teacher library stays local.
      const entry = participantEntry(req, publicAccess.snapshot()!.pin);
      if (entry) { res.redirect(entry); return; }
      next(); return;
    }
    if (!presenterDevice(req)) {
      if (!participantRouteAllowed(req.method, new URL(req.url, 'http://localhost').pathname)) {
        res.status(403).json({ error: 'Presenter features are available only on the teacher computer' }); return;
      }
      const entry = participantEntry(req);
      if (entry) { res.redirect(entry); return; }
    }
    if (!allowedOrigin(req.headers.origin, req.headers.host, req.socket.remoteAddress)) {
      res.status(403).json({ error: 'Origin not allowed' }); return;
    }
    if (req.headers.origin) {
      res.set('Access-Control-Allow-Origin', req.headers.origin);
      res.vary('Origin');
    }
    res.set('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    res.set('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    if (req.method === 'OPTIONS') { res.sendStatus(204); return; }
    next();
  });
  // Generous enough for a class sharing one address (30 joins, a burst of answers), tight enough to stop a script.
  const limits = [
    { match: /^\/api\/session\/\d{6}\/join$/, hit: createLimiter(60, 60_000) },
    { match: /^\/api\/session\/\d{6}\/(?:answer|assignment\/answer)$/, hit: createLimiter(600, 60_000) },
  ];
  app.use((req, res, next) => {
    const limit = req.method === 'POST' ? limits.find(({ match }) => match.test(req.path)) : undefined;
    const wait = limit?.hit(clientKey(req, publicAccess.isPublic(req)));
    if (wait) { res.set('Retry-After', String(wait)).status(429).json({ error: 'Too many requests, try again shortly' }); return; }
    next();
  });
  const smallJson = express.json({ limit: MAX_MESSAGE_BYTES, strict: true });
  // Homework carries its images. Only the teacher computer reaches this route: the checks above stop everyone else.
  const homeworkJson = express.json({ limit: MAX_ASSIGNMENT_BYTES, strict: true });
  app.use((req, res, next) => (req.method === 'POST' && req.path === '/api/assignment/create' ? homeworkJson : smallJson)(req, res, next));

  // Only the native app knows this credential. Never accepted through the public tunnel.
  app.post('/api/desktop/internet-sharing', (req, res) => {
    if (!publicAccess.controlAllowed(req)) { res.status(403).json({ error: 'Native authorization required' }); return; }
    try {
      if (req.body?.share !== null) roomFor(validatePin(req.body?.share?.pin));
      publicAccess.configure(req.body?.share);
      for (const ws of publicSockets) ws.close(1008, 'Internet sharing changed');
      res.json({ success: true });
    } catch { res.status(400).json({ error: 'Invalid share or session' }); }
  });

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', app: 'Qurioso', port: runtime.listeningPort, uptime: process.uptime(), activeSessions: [...sessions.values()].filter(room => !room.assignmentQuiz).length });
  });
  app.get('/api/server-info', (req, res) => {
    const localIps = Object.values(os.networkInterfaces()).flatMap(networks => (networks || [])
      .filter(net => net.family === 'IPv4' && !net.internal).map(net => net.address));
    const protocol = req.protocol || 'http';
    const host = req.headers.host || `localhost:${runtime.listeningPort}`;
    res.json({ status: 'ok', port: runtime.listeningPort, protocol, host, localIps, fullUrl: `${protocol}://${host}` });
  });

  app.post('/api/presenter-token', (_req, res) => {
    for (const [credential, expires] of creationTokens) if (expires < Date.now()) creationTokens.delete(credential);
    if (creationTokens.size >= 256 || sessions.size >= 100) {
      res.status(429).json({ error: 'Too many sessions or pending presenters' }); return;
    }
    const hostToken = secret();
    creationTokens.set(hostToken, Date.now() + 5 * 60 * 1000);
    res.json({ hostToken });
  });

  app.post('/api/session/create', (req, res) => {
    const body = object(req.body);
    const pin = validatePin(object(body.session).pin);
    const existing = sessions.get(pin);
    const credential = bearer(req);
    if (existing) {
      requireHost(existing, credential);
      if (body.videoQuiz !== undefined) check(JSON.stringify(videoQuizDefinition(body.videoQuiz)) === JSON.stringify(existing.videoQuiz), 'Cannot replace private quiz');
      updateRoom(existing, body.session, body.revision, body.operationId);
      res.json({ success: true, pin, ...envelope(existing, true) }); return;
    }
    const expires = credential && creationTokens.get(credential);
    if (!expires || expires < Date.now()) throw new ProtocolError(403, 'Presenter creation credential required');
    if (sessions.size >= 100) throw new ProtocolError(429, 'Too many sessions');
    const session = validateSession(body.session);
    check(session.mode !== 'assignment', 'Homework has its own creation request');
    const videoQuiz = session.mode === 'video' ? videoQuizDefinition(body.videoQuiz) : undefined;
    if (videoQuiz) check(session.status === 'lobby' && videoQuiz.id === session.quizId && videoQuiz.questions.length === session.totalQuestions, 'Invalid video setup');
    const room: Room = { session, videoQuiz, openedQuestions: 0, hostToken: credential!, playerTokens: new Map(), playerExpiries: new Map(), roundPlayers: structuredClone(session.players), revision: 0, sequence: 0, operations: new Map(), removed: new Set(), removedTokens: new Set(), assignmentAnswers: {}, devices: new Map(), lastActivity: Date.now() };
    if (body.operationId !== undefined) id(body.operationId);
    if (session.status === 'question') startRound(room);
    remember(room, body.operationId, body.session, body.revision);
    creationTokens.delete(credential!);
    sessions.set(pin, room);
    sessionClients.set(pin, new Set());
    res.json({ success: true, pin, ...envelope(room, true) });
  });
  app.get('/api/session/:pin', (req, res) => {
    const room = roomFor(req.params.pin);
    const identity = reader(room, req);
    res.json({ success: true, ...envelope(room, identity.host, identity.playerId) });
  });
  app.get('/api/session/:pin/presenter', (req, res) => {
    const room = roomFor(req.params.pin);
    requireHost(room, bearer(req));
    // The homework report follows the quiz as it was assigned, even if the library copy changed since. Images stay out.
    const quiz = room.assignmentQuiz && { ...room.assignmentQuiz, questions: room.assignmentQuiz.questions.map(({ mediaUrl: _image, ...question }) => question) };
    res.json({ success: true, ...envelope(room, true), ...(quiz ? { assignmentQuiz: quiz } : {}) });
  });
  app.post('/api/session/:pin/join', (req, res) => {
    const room = roomFor(req.params.pin);
    if (room.session.status === 'finished') throw new ProtocolError(410, 'Session finished');
    const player = validatePlayer(object(req.body).player, true);
    let playerToken = room.playerTokens.get(player.id);
    if (Object.hasOwn(room.session.players, player.id)) {
      requirePlayer(room, player.id, bearer(req)); // A public player ID is never a reconnect credential.
    } else {
      if (room.removed.has(player.id)) throw new ProtocolError(403, REMOVED);
      if (!nicknameAllowed(player.nickname)) throw new ProtocolError(400, 'Nickname not allowed');
      // In a team game a new participant joins one of its teams; otherwise any team sent is dropped.
      if (room.session.teams?.length) check(room.session.teams.some(team => team.id === player.teamId), 'Team required');
      else delete player.teamId;
      if (Object.keys(room.session.players).length >= MAX_PLAYERS) throw new ProtocolError(429, 'Too many players');
      playerToken = secret();
      room.playerTokens.set(player.id, playerToken);
      // A homework credential lasts until the deadline, so a participant can finish it another day.
      room.playerExpiries.set(player.id, room.session.assignment ? room.session.assignment.deadline + ASSIGNMENT_GRACE_MS : Date.now() + PLAYER_CREDENTIAL_TTL_MS);
      room.session.players[player.id] = player;
      const device = deviceCode(object(req.body).deviceId);
      if (device) room.devices.set(player.id, device);
      room.sequence++;
      // Only the presenter needs join events containing the private player record.
      broadcast(req.params.pin, { type: 'PLAYER_JOIN', pin: req.params.pin, player }, true);
      broadcastState(room);
      if (room.assignmentQuiz) saveAssignments();
    }
    res.json({ success: true, playerToken, playerExpiresAt: room.playerExpiries.get(player.id), ...envelope(room, false, player.id) });
  });

  // Recover without joining or mutating players, rounds, answers, deadlines or scores.
  app.get('/api/session/:pin/player/:playerId', (req, res) => {
    const room = roomFor(req.params.pin), playerId = id(req.params.playerId);
    requirePlayer(room, playerId, bearer(req));
    // A returning participant may read their final result, without rejoining the game.
    res.json({ success: true, playerExpiresAt: room.playerExpiries.get(playerId), ...envelope(room, false, playerId) });
  });
  app.post('/api/session/:pin/player/:playerId/leave', (req, res) => {
    const room = roomFor(req.params.pin), playerId = id(req.params.playerId);
    requirePlayer(room, playerId, bearer(req));
    room.playerTokens.delete(playerId); room.playerExpiries.delete(playerId);
    // Retain historical answers and scores. Disconnecting alone never revokes anything.
    for (const client of sessionClients.get(req.params.pin) || []) {
      if (client.role === 'player' && client.playerId === playerId) client.ws.close(1000, 'Player left');
    }
    res.json({ success: true });
  });

  // The presenter removes a participant: their name leaves the game and the ranking, their device returns to the PIN form.
  app.post('/api/session/:pin/player/:playerId/remove', (req, res) => {
    const room = roomFor(req.params.pin), playerId = id(req.params.playerId);
    requireHost(room, bearer(req));
    const token = room.playerTokens.get(playerId);
    if (token) room.removedTokens.add(token);
    room.removed.add(playerId);
    room.playerTokens.delete(playerId); room.playerExpiries.delete(playerId);
    delete room.session.players[playerId]; delete room.roundPlayers[playerId]; delete room.session.answersForCurrentQuestion[playerId];
    delete room.assignmentAnswers[playerId]; room.devices.delete(playerId);
    if (room.assignmentQuiz) saveAssignments();
    for (const client of sessionClients.get(req.params.pin) || []) {
      if (client.role === 'player' && client.playerId === playerId) client.ws.close(4003, REMOVED);
    }
    room.sequence++;
    broadcastState(room);
    res.json({ success: true, ...envelope(room, true) });
  });

  app.post('/api/session/:pin/answer', (req, res) => {
    receiveAnswer(roomFor(req.params.pin), req.body, bearer(req));
    res.json({ success: true, received: true });
  });
  app.post('/api/session/:pin/bot-answer', (req, res) => {
    receiveAnswer(roomFor(req.params.pin), req.body, bearer(req), undefined, true);
    res.json({ success: true });
  });
  app.post('/api/session/:pin/state', (req, res) => {
    const room = roomFor(req.params.pin);
    requireHost(room, bearer(req));
    const body = object(req.body);
    updateRoom(room, body.session, body.revision, body.operationId);
    res.json({ success: true, ...envelope(room, true) });
  });
  app.delete('/api/session/:pin', (req, res) => {
    const room = roomFor(req.params.pin);
    requireHost(room, bearer(req));
    sessions.delete(req.params.pin);
    if (room.assignmentQuiz) saveAssignments();
    const clients = sessionClients.get(req.params.pin);
    sessionClients.delete(req.params.pin);
    for (const client of clients || []) client.ws.close(1000, 'Session ended');
    res.json({ success: true });
  });
  // Homework: created whole, then each participant moves through it alone. The presenter only reads, closes or extends it.
  app.post('/api/assignment/create', (req, res) => {
    const body = object(req.body), credential = bearer(req);
    const expires = credential && creationTokens.get(credential);
    if (!expires || expires < Date.now()) throw new ProtocolError(403, 'Presenter creation credential required');
    if (sessions.size >= 100) throw new ProtocolError(429, 'Too many sessions');
    const session = validateSession(body.session), quiz = assignmentQuizDefinition(body.assignmentQuiz);
    check(session.mode === 'assignment' && session.status === 'lobby' && !Object.keys(session.players).length && !session.assignment!.closed, 'Invalid homework');
    check(quiz.id === session.quizId && quiz.questions.length === session.totalQuestions, 'Invalid homework');
    check(deadlineAllowed(session.assignment!.deadline), 'Invalid deadline');
    check(!sessions.has(session.pin), 'PIN in use');
    const room: Room = { session: { ...session, currentQuestion: undefined, answersForCurrentQuestion: {} }, assignmentQuiz: quiz, assignmentAnswers: {}, devices: new Map(), openedQuestions: 0,
      hostToken: credential!, playerTokens: new Map(), playerExpiries: new Map(), roundPlayers: {}, revision: 0, sequence: 0, operations: new Map(), removed: new Set(), removedTokens: new Set(), lastActivity: Date.now() };
    creationTokens.delete(credential!);
    sessions.set(session.pin, room);
    sessionClients.set(session.pin, new Set());
    flushAssignments();
    res.json({ success: true, pin: session.pin, ...envelope(room, true) });
  });
  function homework(pin: string) {
    const room = roomFor(pin);
    if (!room.assignmentQuiz) throw new ProtocolError(404, 'Homework not found');
    return room as Room & { assignmentQuiz: Quiz };
  }
  app.get('/api/session/:pin/assignment', (req, res) => {
    const room = homework(req.params.pin), { playerId } = reader(room, req);
    if (!playerId) throw new ProtocolError(403, 'Player authorization required');
    res.json({ success: true, assignment: assignmentView(room.assignmentQuiz, room.session, room.assignmentAnswers[playerId]) });
  });
  app.post('/api/session/:pin/assignment/answer', (req, res) => {
    const room = homework(req.params.pin), data = assignmentSubmission(req.body);
    requirePlayer(room, data.playerId, bearer(req));
    const answers = room.assignmentAnswers[data.playerId] ?? {};
    // A retry of an answer already recorded is acknowledged even after the deadline; a new one is not.
    if (!answers[data.questionId] && !assignmentOpen(room.session)) throw new ProtocolError(410, 'Homework closed');
    const { playerId, questionId, ...choice } = data;
    const { answer, fresh } = gradeAssignmentAnswer(room.assignmentQuiz, answers, questionId, choice);
    if (fresh) {
      room.assignmentAnswers[playerId] = { ...answers, [questionId]: answer };
      const totals = assignmentTotals(room.assignmentQuiz, room.assignmentAnswers[playerId]), player = room.session.players[playerId];
      if (player) room.session.players[playerId] = { ...player, score: totals.score, correctAnswersCount: totals.correct };
      room.sequence++;
      broadcastState(room);
      saveAssignments();
    }
    res.json({ success: true, feedback: assignmentFeedback(room.assignmentQuiz, questionId, answer, room.session.assignment!.showFeedback),
      assignment: assignmentView(room.assignmentQuiz, room.session, room.assignmentAnswers[playerId]) });
  });
  app.post('/api/session/:pin/assignment/close', (req, res) => {
    const room = homework(req.params.pin);
    requireHost(room, bearer(req));
    room.session = { ...room.session, status: 'finished', assignment: { ...room.session.assignment!, closed: true } };
    room.sequence++;
    broadcastState(room);
    flushAssignments();
    res.json({ success: true, ...envelope(room, true) });
  });
  // A new deadline also reopens a closed homework; participant credentials follow it.
  app.post('/api/session/:pin/assignment/extend', (req, res) => {
    const room = homework(req.params.pin);
    requireHost(room, bearer(req));
    const deadline = Number(object(req.body).deadline);
    check(deadlineAllowed(deadline), 'Invalid deadline');
    room.session = { ...room.session, status: 'lobby', assignment: { deadline, showFeedback: room.session.assignment!.showFeedback } };
    for (const player of room.playerExpiries.keys()) room.playerExpiries.set(player, deadline + ASSIGNMENT_GRACE_MS);
    room.sequence++;
    broadcastState(room);
    flushAssignments();
    res.json({ success: true, ...envelope(room, true) });
  });

  // Every API error is JSON, including invalid JSON and oversized bodies. Never expose a stack trace.
  app.use('/api', (err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const status = err instanceof ProtocolError ? err.status : err.type === 'entity.too.large' ? 413 : err instanceof SyntaxError ? 400 : 500;
    res.status(status).json({ error: err instanceof ProtocolError ? err.message : status === 413 ? 'Message too large' : status === 400 ? 'Invalid JSON' : 'Internal server error' });
  });
}
