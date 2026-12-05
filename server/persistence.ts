import { assignmentOpen, readAssignmentsFile, writeAssignmentsFile, KEEP_CLOSED_MS, type AssignmentProgress } from './assignments';
import { check, object, id, session as validateSession, assignmentQuizDefinition } from './sessionProtocol';
import { deviceCode, parentPort, sessionClients, sessions } from './roomStore';

// Open homework survives a restart of the app: the native app names a private file in its profile.
const assignmentsFile = process.env.QURIOSO_ASSIGNMENTS_FILE;
let saveTimer: ReturnType<typeof setTimeout> | undefined;
export function flushAssignments() {
  clearTimeout(saveTimer); saveTimer = undefined;
  announceHomework();
  if (!assignmentsFile) return;
  try {
    writeAssignmentsFile(assignmentsFile, [...sessions.values()].filter(room => room.assignmentQuiz).map(room => ({
      session: room.session, quiz: room.assignmentQuiz, hostToken: room.hostToken, answers: room.assignmentAnswers,
      playerTokens: [...room.playerTokens], playerExpiries: [...room.playerExpiries], removed: [...room.removed], removedTokens: [...room.removedTokens], devices: [...room.devices],
    })));
  } catch (error) { console.error('Unable to save homework:', (error as Error).message); }
}
/** Answers arrive in bursts: one write per second at most, and a final one on exit. */
export function saveAssignments() {
  announceHomework();
  if (assignmentsFile && !saveTimer) saveTimer = setTimeout(flushAssignments, 1000);
}
/** Tells the native app how many homework are open, so it keeps the computer awake and warns before quitting. */
export function announceHomework() {
  const open = [...sessions.values()].filter(room => room.assignmentQuiz && assignmentOpen(room.session));
  parentPort?.postMessage({ type: 'homework', open: open.length });
}
export function restoreAssignments() {
  if (!assignmentsFile) return;
  const credential = (value: unknown) => { check(typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)); return value as string; };
  for (const value of readAssignmentsFile(assignmentsFile)) {
    try {
      const record = object(value), session = validateSession(record.session), quiz = assignmentQuizDefinition(record.quiz);
      check(session.mode === 'assignment' && quiz.id === session.quizId && !sessions.has(session.pin));
      if (session.assignment!.deadline + KEEP_CLOSED_MS < Date.now()) continue;
      const answers = object(record.answers) as Record<string, AssignmentProgress>;
      const devices = new Map<string, string>();
      for (const [player, code] of (record.devices ?? []) as [string, unknown][]) { const device = deviceCode(code); if (device) devices.set(id(player), device); }
      sessions.set(session.pin, { session, assignmentQuiz: quiz, assignmentAnswers: answers, devices, openedQuestions: 0, hostToken: credential(record.hostToken),
        playerTokens: new Map((record.playerTokens as [string, unknown][]).map(([player, token]) => [id(player), credential(token)])),
        playerExpiries: new Map((record.playerExpiries as [string, number][]).map(([player, expiry]) => [id(player), Number(expiry)])),
        removed: new Set((record.removed as string[]).map(player => id(player))), removedTokens: new Set((record.removedTokens as unknown[]).map(credential)),
        roundPlayers: {}, revision: 0, sequence: 0, operations: new Map(), lastActivity: Date.now() });
      sessionClients.set(session.pin, new Set());
    } catch (error) { console.error('Unable to restore a homework record:', error instanceof Error ? error.message : String(error)); }
  }
}
process.on('SIGTERM', () => { flushAssignments(); process.exit(0); });
process.on('beforeExit', flushAssignments);
