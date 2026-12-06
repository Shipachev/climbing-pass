import { migrate as migrateVisits, clone, now } from '../../js/domain/model.js';
import { seeds } from './seeds.js';
export function migrate(legacy) {
  const state = migrateVisits(legacy);
  seeds.forEach((content, i) => {
    const id = `program-${i + 1}`,
      versionId = `${id}-v1`;
    state.programs.push({ id, archived: false, currentVersionId: versionId });
    state.versions.push({
      id: versionId,
      programId: id,
      number: 1,
      savedAt: now(),
      content: clone(content),
    });
  });
  return state;
}
