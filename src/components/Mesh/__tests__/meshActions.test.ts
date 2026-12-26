import { expect, it } from 'vitest';
import { loadSampleModel, removeModel } from '../meshActions';
import { useAppStore } from '../../../store/useAppStore';

it('brings a removed model back as it was, even after another one', async () => {
  const state = () => useAppStore.getState();
  await loadSampleModel();
  state().setMeshHeightMm(45);
  state().setMeshColorKind('solid');
  const { mesh } = state();
  const undo = removeModel();
  expect(state().mesh).toBeNull();
  await loadSampleModel();
  undo();
  expect(state().mesh).toBe(mesh);
  expect([state().meshHeightMm, state().meshColorKind, state().meshPlan]).toEqual([45, 'solid', null]);
});
