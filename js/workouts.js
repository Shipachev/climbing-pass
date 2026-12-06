import { uid, now } from './domain/model.js';
export function start(state, visitId) {
  const visit = state.visits.find((v) => v.id === visitId);
  if (!visit) throw Error('Сначала зарегистрируйте посещение');
  if (visit.workout) return visit.workout;
  visit.workout = { id: uid(), status: 'active', startedAt: now(), completedAt: null, marks: {} };
  return visit.workout;
}
export function finish(state, visitId, reopen = false) {
  const workout = state.visits.find((v) => v.id === visitId)?.workout;
  if (!workout) throw Error('Тренировка не найдена');
  workout.status = reopen ? 'active' : 'completed';
  workout.completedAt = reopen ? null : now();
}
