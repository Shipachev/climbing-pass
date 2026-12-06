import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyState, flatten, apply, validateTransition } from '../js/data/graph.js';
import { migrate, clone, validate, today } from '../js/domain/model.js';
import { initialRecord, enqueue, rebase } from '../js/data/local.js';
import { addPass, addVisit, visitsFor, deleteVisit } from '../js/passes.js';
import { start, finish } from '../js/workouts.js';
import { parseSource } from '../js/data/migration.js';
import { migrate as legacyState } from './support/legacy.js';
import { start as legacyStart } from './support/workouts.js';

test('новая история без программ: запуск, завершение, возобновление и удаление не теряют проходы', () => {
  const state = migrate([]);
  assert.deepEqual(state, emptyState());
  const pass = addPass(state, today(), '2099-12-31', 8);
  const visit = addVisit(state, pass.id);
  const workout = start(state, visit.id);
  assert.equal(start(state, visit.id), workout);
  assert.equal(workout.content, undefined);
  assert.equal(workout.programId, undefined);
  assert.equal(visitsFor(state, pass.id).length, 1);
  finish(state, visit.id);
  validate(state);
  assert.equal(workout.status, 'completed');
  const startedAt = workout.startedAt;
  finish(state, visit.id, true);
  assert.equal(workout.startedAt, startedAt);
  assert.equal(workout.completedAt, null);
  assert.deepEqual(parseSource(state), state);
  deleteVisit(state, visit.id);
  assert.equal(visitsFor(state, pass.id).length, 0);
});

test('новые тренировки проходят серверную проверку и очередь двух устройств', () => {
  let server = emptyState(),
    revisions = {},
    cursor = 0;
  let first = { ...initialRecord(), initialized: true };
  let second = { ...initialRecord(), initialized: true };
  const send = (change) => {
    const next = clone(first.state);
    change(next);
    first = enqueue(first, next);
    const operation = first.outbox[0];
    const result = apply(flatten(server), revisions, operation);
    validateTransition(server, result.state, operation);
    server = result.state;
    revisions = result.revisions;
    const snapshot = { state: server, revisions, cursor: ++cursor };
    first = rebase(first, snapshot, [operation.id]);
    second = rebase(second, snapshot);
    assert.deepEqual(second.state, server);
    assert.equal(first.outbox.length, 0);
  };
  send((s) => addPass(s, today(), '2099-12-31', 1));
  send((s) => addVisit(s, s.passes[0].id));
  send((s) => start(s, s.visits[0].id));
  send((s) => finish(s, s.visits[0].id));
  send((s) => finish(s, s.visits[0].id, true));
  send((s) => deleteVisit(s, s.visits[0].id));
  assert.equal(server.passes[0].status, 'active');
});

test('завершение старого занятия сохраняет даты, снимок и историю без новой программы', () => {
  const before = legacyState([]);
  const pass = addPass(before, today(), '2099-12-31', 8);
  const visit = addVisit(before, pass.id);
  legacyStart(before, visit.id, 'program-1');
  const record = { ...initialRecord(), initialized: true, state: before, confirmed: clone(before) };
  const next = clone(before);
  finish(next, visit.id);
  const queued = enqueue(record, next);
  const op = queued.outbox[0];
  const result = apply(flatten(before), {}, op);
  validateTransition(before, result.state, op);
  assert.deepEqual(result.state.visits[0].workout.content, visit.workout.content);
  assert.equal(result.state.visits[0].date, visit.date);
  assert.equal(result.state.visits[0].workout.status, 'completed');
});
