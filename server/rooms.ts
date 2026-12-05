import type http from 'http';
import type express from 'express';
import { WebSocket } from 'ws';
import { performance } from 'node:perf_hooks';
import { createHash } from 'node:crypto';
import { loopback } from './internetSharing';
import { remainingMs, receivedTimeMs } from './roundClock';
import { sameChoice, validChoice } from '../src/services/questionTypes';
import type { GameSession } from '../src/types/quiz';
import { applyPlayerAnswer, publicQuestion } from '../src/services/sessionState';
import { playerCredentialExpired } from '../src/types/playerCredential';
import { MAX_PLAYERS, ProtocolError, check, id, pin as validatePin, player as validatePlayer, session as validateSession, submission, participantSession } from './sessionProtocol';
import { assignmentOpen } from './assignments';
import { saveAssignments } from './persistence';
import { REMOVED, matches, bearer, publicAccess, secret, sessionClients, sessions, type Room } from './roomStore';

export function roomFor(pin: string, touch = true): Room {
  validatePin(pin);
  const room = sessions.get(pin);
  if (!room) throw new ProtocolError(404, 'Session not found');
  if (touch) room.lastActivity = Date.now();
  // Homework ends by itself at the deadline: nobody has to be connected for it to close.
  if (room.assignmentQuiz && room.session.status !== 'finished' && !assignmentOpen(room.session)) {
    room.session.status = 'finished'; room.sequence++; saveAssignments();
  }
  return room;
}
export function requireHost(room: Room, credential: unknown) {
  if (!matches(credential, room.hostToken)) throw new ProtocolError(403, 'Presenter authorization required');
}
export function requirePlayer(room: Room, playerId: string, credential: unknown) {
  if (room.removed.has(playerId)) throw new ProtocolError(403, REMOVED);
  if (!matches(credential, room.playerTokens.get(playerId))) throw new ProtocolError(403, 'Player authorization required');
  if (playerCredentialExpired(room.playerExpiries.get(playerId))) throw new ProtocolError(410, 'Player credential expired');
}
// Participants reach the server over the LAN or the tunnel; presenter features answer only on this computer.
// A loopback Host also stops DNS rebinding: a web page cannot borrow its own hostname to reach loopback.
export function presenterDevice(request: http.IncomingMessage) {
  const hostname = (request.headers.host || '').replace(/:\d+$/, '').toLowerCase();
  return loopback(request.socket.remoteAddress) && !publicAccess.isPublic(request) && ['localhost', '127.0.0.1', '[::1]'].includes(hostname);
}
export function reader(room: Room, req: express.Request): { host: boolean; playerId?: string } {
  if (!req.headers.authorization) return { host: false };
  const credential = bearer(req);
  if (matches(credential, room.hostToken)) {
    if (!presenterDevice(req)) throw new ProtocolError(403, 'Presenter access is available only on the teacher computer');
    return { host: true };
  }
  for (const [playerId, expected] of room.playerTokens) if (matches(credential, expected)) { requirePlayer(room, playerId, credential); return { host: false, playerId }; }
  throw new ProtocolError(403, credential && room.removedTokens.has(credential) ? REMOVED : 'Invalid authorization');
}
/** For each participant, the others who joined from the same browser. A hint for the presenter, not a proof. */
function sharedDevices(room: Room) {
  const byCode = new Map<string, string[]>();
  for (const [player, code] of room.devices) if (room.session.players[player]) byCode.set(code, [...(byCode.get(code) ?? []), player]);
  const shared: Record<string, string[]> = {};
  for (const players of byCode.values()) if (players.length > 1) for (const player of players) shared[player] = players.filter(other => other !== player);
  return shared;
}
const sharedField = (room: Room) => { const shared = sharedDevices(room); return Object.keys(shared).length ? { sharedDevices: shared } : {}; };
export function envelope(room: Room, host: boolean, playerId?: string) {
  const visible = host ? { ...room.session } : participantSession(room.session, room.roundPlayers);
  // Homework is private: a participant sees no classmates, names or scores.
  if (room.assignmentQuiz && !host) visible.players = playerId && room.session.players[playerId] ? { [playerId]: room.session.players[playerId] } : {};
  if (room.videoQuiz) visible.videoQuestionsOpened = room.openedQuestions;
  if (room.videoQuiz && ['question_results', 'leaderboard'].includes(visible.status)) {
    const question = room.videoQuiz.questions[visible.currentQuestionIndex];
    // An ordering's solution is its saved order; a poll has none.
    visible.questionResult = { correctOptionIds: question.type === 'ordering' ? question.options.map(o => o.id) : question.options.filter(o => o.isCorrect).map(o => o.id),
      ...(room.videoQuiz.settings.showExplanation ? { explanation: question.explanation } : {}) };
  }
  const own = playerId && room.session.answersForCurrentQuestion[playerId];
  return { type: 'SESSION_STATE_UPDATE', revision: room.revision, sequence: room.sequence,
    clock: room.round ? { roundId: room.session.roundId, questionStartTime: room.session.questionStartTime,
      remainingMs: remainingMs(room.round, performance.now()), durationMs: room.round.durationMs } : undefined,
    ownAnswer: own ? { questionId: own.questionId, optionId: own.optionId, ...(own.optionIds ? { optionIds: own.optionIds } : {}), timeTakenMs: own.timeTakenMs } : undefined,
    session: visible, ...(host && room.assignmentQuiz ? { assignmentAnswers: room.assignmentAnswers } : {}),
    ...(host ? sharedField(room) : {}) };
}
export function send(ws: WebSocket, data: unknown) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(data));
}
export function broadcast(pin: string, data: unknown, hostsOnly = false) {
  for (const client of sessionClients.get(pin) || []) {
    if (!hostsOnly || client.role === 'host') send(client.ws, data);
  }
}
export function broadcastState(room: Room) {
  // Serialize two distinct views, never a presenter payload to participant sockets.
  const host = envelope(room, true);
  for (const client of sessionClients.get(room.session.pin) || []) {
    if (client.role === 'player' && (!room.playerTokens.has(client.playerId!) || playerCredentialExpired(room.playerExpiries.get(client.playerId!)))) {
      client.ws.close(1008, 'Player credential expired'); continue;
    }
    send(client.ws, client.role === 'host' ? host : envelope(room, false, client.playerId));
  }
}
export function allowedOrigin(origin: string | undefined, host: string | undefined, remoteAddress?: string): boolean {
  if (!origin) return true; // Native clients authenticate with the same bearer credentials.
  if (origin === `http://${host}` || origin === `https://${host}`) return true;
  // Electron forwards HTTP to loopback but intentionally retains a stable renderer origin.
  return origin === 'http://qurioso.localhost' && ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(remoteAddress || '');
}
// Retry IDs acknowledge an already applied write without applying its state a second time.
function operationDigest(value: unknown, revision: unknown): string {
  return createHash('sha256').update(JSON.stringify({ session: value, revision })).digest('hex');
}
function replay(room: Room, operationId: unknown, value: unknown, revision: unknown): boolean {
  if (operationId === undefined) return false;
  id(operationId);
  const previous = room.operations.get(operationId as string);
  if (!previous) return false;
  if (previous !== operationDigest(value, revision)) throw new ProtocolError(409, 'Operation ID reused with different input');
  return true;
}
export function remember(room: Room, operationId: unknown, value: unknown, revision: unknown) {
  if (operationId === undefined) return;
  room.operations.set(id(operationId), operationDigest(value, revision));
  if (room.operations.size > 64) room.operations.delete(room.operations.keys().next().value!);
}
export function startRound(room: Room) {
  room.round = { startedAt: performance.now(), durationMs: room.session.timeRemaining * 1000 };
  room.session.roundId = secret();
  room.session.answersForCurrentQuestion = {};
  room.roundPlayers = structuredClone(room.session.players);
}
function validateTransition(previous: GameSession, next: GameSession) {
  const allowed: Record<GameSession['status'], GameSession['status'][]> = {
    lobby: ['lobby', 'countdown', 'question'], countdown: ['countdown', 'question'], video: [],
    question: ['question', 'question_results'], question_results: ['question_results', 'leaderboard', 'question', 'finished'],
    leaderboard: ['leaderboard', 'question', 'finished'], finished: ['finished', 'lobby'],
  };
  if (!allowed[previous.status].includes(next.status)) throw new ProtocolError(409, 'Invalid state transition');
  if (next.status === 'lobby') return;
  if (next.status === 'question' && previous.status !== 'question') {
    const expected = ['lobby', 'countdown'].includes(previous.status) ? 0 : previous.currentQuestionIndex + 1;
    if (next.currentQuestionIndex !== expected) throw new ProtocolError(409, 'Question out of order');
  } else if (next.currentQuestionIndex !== previous.currentQuestionIndex ||
      next.questionStartTime !== previous.questionStartTime || next.currentQuestion?.id !== previous.currentQuestion?.id) {
    throw new ProtocolError(409, 'Cannot replace or reopen the current round');
  }
}
export function updateRoom(room: Room, value: unknown, revision: unknown, operationId?: unknown) {
  if (room.assignmentQuiz) throw new ProtocolError(409, 'Homework is changed only through its own requests');
  if (replay(room, operationId, value, revision)) return;
  check(Number.isSafeInteger(revision), 'Invalid session revision');
  if (revision !== room.revision) throw new ProtocolError(409, 'Stale session revision');
  const next = validateSession(value);
  check(next.pin === room.session.pin, 'Session PIN mismatch');
  check(next.mode === room.session.mode && next.quizId === room.session.quizId && next.totalQuestions === room.session.totalQuestions, 'Cannot replace quiz');
  if (room.videoQuiz) {
    const transitions: Record<GameSession['status'], GameSession['status'][]> = {
      lobby: ['lobby', 'countdown'], countdown: ['countdown', 'video'], video: ['video', 'question', 'finished'],
      question: ['question', 'question_results'], question_results: ['question_results', 'leaderboard', 'video'],
      leaderboard: ['leaderboard', 'video'], finished: ['finished', 'lobby'],
    };
    if (!transitions[room.session.status].includes(next.status)) throw new ProtocolError(409, 'Invalid video transition');
    if (next.status === 'question' && room.session.status === 'video') {
      if (next.currentQuestionIndex !== room.openedQuestions) throw new ProtocolError(409, 'Question out of order');
      const question = room.videoQuiz.questions[next.currentQuestionIndex];
      check(question && next.currentQuestion?.id === question.id, 'Invalid video question');
      next.currentQuestion = publicQuestion(room.videoQuiz, next.currentQuestionIndex);
      next.timeRemaining = question.timeLimit;
    } else if (next.status !== 'lobby' && (next.currentQuestionIndex !== room.session.currentQuestionIndex ||
      next.questionStartTime !== room.session.questionStartTime || next.currentQuestion?.id !== room.session.currentQuestion?.id)) {
      throw new ProtocolError(409, 'Cannot replace or reopen the current round');
    }
    if (next.currentQuestion) next.currentQuestion = publicQuestion(room.videoQuiz, next.currentQuestionIndex);
    if (next.status === 'finished' && room.openedQuestions !== room.videoQuiz.questions.length) throw new ProtocolError(409, 'Unanswered video checkpoints');
  } else validateTransition(room.session, next);
  const sameRound = next.questionStartTime === room.session.questionStartTime &&
    next.currentQuestion?.id === room.session.currentQuestion?.id && next.currentQuestionIndex === room.session.currentQuestionIndex;
  // A host snapshot in flight must not erase a participant joining or submitting in the meantime.
  next.players = { ...room.session.players, ...next.players };
  for (const id of room.removed) { delete next.players[id]; delete next.answersForCurrentQuestion[id]; }
  // Someone who joined after this snapshot keeps their team only if the presenter did not just remove it.
  const teamIds = new Set(next.teams?.map(team => team.id));
  for (const [id, p] of Object.entries(next.players)) if (p.teamId !== undefined && !teamIds.has(p.teamId)) { const { teamId: _team, ...rest } = p; next.players[id] = rest; }
  check(Object.keys(next.players).length <= MAX_PLAYERS, 'Too many players');
  if (sameRound) {
    const incoming = next.answersForCurrentQuestion;
    next.answersForCurrentQuestion = { ...room.session.answersForCurrentQuestion, ...incoming };
    for (const [playerId, received] of Object.entries(room.session.answersForCurrentQuestion)) {
      const supplied = incoming[playerId];
      if (!supplied || !sameChoice(supplied, received) || supplied.questionId !== received.questionId || supplied.timeTakenMs !== received.timeTakenMs) {
        next.answersForCurrentQuestion[playerId] = received;
      }
    }
  }
  if (room.videoQuiz) {
    // Scores/receipts are server-owned. Stale presenter snapshots cannot erase accepted answers.
    // The presenter may still move a participant to another team.
    next.players = Object.fromEntries(Object.entries(next.players).map(([id, p]) => {
      const current = room.session.players[id];
      if (!current) return [id, validatePlayer(p, true)];
      const { teamId: _team, ...rest } = current;
      return [id, p.teamId !== undefined ? { ...rest, teamId: p.teamId } : rest];
    }));
    // Keep explicitly presenter-created bots distinguishable from authenticated students.
    for (const [id, p] of Object.entries(next.players)) if (!room.session.players[id] && !room.playerTokens.has(id)) p.isBot = true;
    next.answersForCurrentQuestion = sameRound ? room.session.answersForCurrentQuestion : {};
  }
  if (sameRound) {
    next.roundId = room.session.roundId;
    if (room.round) next.timeRemaining = room.round.durationMs / 1000; // Never extend a round with a later host snapshot.
  }
  room.session = next;
  if (!sameRound && next.status === 'question') { startRound(room); if (room.videoQuiz) room.openedQuestions++; }
  else if (next.status === 'lobby') { room.round = undefined; room.openedQuestions = 0; }
  room.revision++;
  room.sequence++;
  remember(room, operationId, value, revision);
  broadcastState(room);
}
export function receiveAnswer(room: Room, value: unknown, credential: unknown, registeredPlayerId?: string, bot = false) {
  const data = submission(value);
  if (bot) {
    requireHost(room, credential);
    check(room.videoQuiz && room.session.players[data.playerId]?.isBot, 'Invalid bot');
  } else requirePlayer(room, data.playerId, credential);
  if (registeredPlayerId && registeredPlayerId !== data.playerId) throw new ProtocolError(403, 'Player identity mismatch');
  const session = room.session;
  if (session.roundId !== data.roundId || session.currentQuestion?.id !== data.questionId || !validChoice(session.currentQuestion, data)) {
    throw new ProtocolError(400, 'Invalid answer or question no longer active');
  }
  const previous = session.answersForCurrentQuestion[data.playerId];
  if (previous) {
    if (!sameChoice(previous, data)) throw new ProtocolError(409, 'Answer already submitted');
    return false; // Retries acknowledge the original submission, without scoring twice.
  }
  if (session.status !== 'question' || !room.round || remainingMs(room.round, performance.now()) <= 0) {
    throw new ProtocolError(409, 'Question expired');
  }
  const { playerId, roundId: _roundId, timeTakenMs: _untrustedTime, ...choice } = data;
  const answer = { ...choice, timeTakenMs: receivedTimeMs(room.round, performance.now()) };
  if (room.videoQuiz) room.session = applyPlayerAnswer(session, room.videoQuiz, { playerId, ...answer });
  else session.answersForCurrentQuestion[playerId] = answer;
  room.sequence++;
  broadcast(session.pin, { type: 'PLAYER_ANSWER', pin: session.pin, playerId, ...answer, roundId: session.roundId, questionStartTime: session.questionStartTime }, true);
  broadcastState(room);
  return true;
}

export const ROOM_IDLE_MS = 3 * 60 * 60 * 1000;
/** Drops games nobody has touched for a long time and nobody is connected to, so abandoned rooms never exhaust the session limit. Homework has its own deadline. */
export function sweepIdleRooms(now = Date.now(), maxIdleMs = ROOM_IDLE_MS) {
  for (const [pin, room] of sessions) {
    if (room.assignmentQuiz || now - room.lastActivity < maxIdleMs || sessionClients.get(pin)?.size) continue;
    sessions.delete(pin);
    sessionClients.delete(pin);
  }
}
