import { randomBytes, timingSafeEqual } from 'node:crypto';
import type express from 'express';
import type { WebSocket } from 'ws';
import { createPublicAccess } from './internetSharing';
import type { RoundClock } from './roundClock';
import type { GameSession, Player, Quiz } from '../src/types/quiz';
import type { AssignmentProgress } from './assignments';

export const publicAccess = createPublicAccess(process.env.QURIOSO_PUBLIC_TUNNEL_TOKEN);
export const publicSockets = new Set<WebSocket>();
/** Mutable runtime facts shared by the HTTP routes and the server bootstrap. */
export const runtime = { listeningPort: 0 };

// Accountless capabilities: a new presenter may create their own room, never claim an existing PIN.
// Unused creation credentials expire; bound credentials live only in server memory until room deletion.
export const creationTokens = new Map<string, number>();
export interface Room {
  session: GameSession;
  videoQuiz?: Quiz;
  openedQuestions: number;
  hostToken: string;
  playerTokens: Map<string, string>;
  playerExpiries: Map<string, number>;
  roundPlayers: Record<string, Player>;
  revision: number;
  sequence: number;
  round?: RoundClock;
  operations: Map<string, string>;
  /** Participants the presenter removed, and their revoked credentials: a stale host snapshot cannot bring them back. */
  removed: Set<string>;
  removedTokens: Set<string>;
  /** Homework: the private quiz with its images, and every participant's graded answers. */
  assignmentQuiz?: Quiz;
  assignmentAnswers: Record<string, AssignmentProgress>;
  /** Random device code sent with each join. It never leaves the server: the presenter sees only who shares a device. */
  devices: Map<string, string>;
  /** Last request or message from anyone in the room; an abandoned room is swept once it stays idle with nobody connected. */
  lastActivity: number;
}
export const REMOVED = 'Removed by the presenter';
export interface ConnectedClient {
  ws: WebSocket;
  role: 'host' | 'player';
  playerId?: string;
  pin: string;
}
export const sessions = new Map<string, Room>();
export const sessionClients = new Map<string, Set<ConnectedClient>>();
export const secret = () => randomBytes(32).toString('hex');
export function token(value: unknown): string | undefined {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value) ? value : undefined;
}
export function matches(value: unknown, expected: string | undefined): boolean {
  const actual = token(value);
  return Boolean(actual && expected && timingSafeEqual(Buffer.from(actual), Buffer.from(expected)));
}
export function bearer(req: express.Request) {
  return req.headers.authorization?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
}
export function deviceCode(value: unknown) {
  return typeof value === 'string' && /^[a-f0-9]{32}$/.test(value) ? value : undefined;
}
export const parentPort = (process as NodeJS.Process & { parentPort?: { postMessage: (message: unknown) => void } }).parentPort;
