import assert from 'node:assert/strict';
import test from 'node:test';
import { sessions, sessionClients, type Room } from '../server/roomStore';
import { sweepIdleRooms, roomFor } from '../server/rooms';

const room = (pin: string, extra: Partial<Room> = {}, lastActivity = 0) => {
  sessions.set(pin, { session: { pin, mode: 'standard', status: 'lobby', players: {} }, lastActivity, ...extra } as unknown as Room);
  sessionClients.set(pin, new Set());
};

test('idle rooms with nobody connected are swept', () => {
  room('100001'); room('100002', {}, 9_000);
  sweepIdleRooms(10_000, 5_000);
  assert.equal(sessions.has('100001'), false);
  assert.equal(sessionClients.has('100001'), false);
  assert.equal(sessions.has('100002'), true);
});

test('connected rooms and homework are kept', () => {
  room('100003'); sessionClients.get('100003')!.add({} as never);
  room('100004', { assignmentQuiz: {} as never });
  sweepIdleRooms(10_000, 5_000);
  assert.equal(sessions.has('100003'), true);
  assert.equal(sessions.has('100004'), true);
});

test('a request keeps a room alive, the sweeper lookup does not', () => {
  room('100005');
  roomFor('100005', false);
  assert.equal(sessions.get('100005')!.lastActivity, 0);
  roomFor('100005');
  assert.ok(sessions.get('100005')!.lastActivity > 0);
});
