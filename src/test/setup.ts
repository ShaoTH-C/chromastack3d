import './localStorage';
import { beforeEach } from 'vitest';
import { useAppStore } from '../store/useAppStore';

// isolate is off, so test files share the store
beforeEach(() => {
  localStorage.clear();
  useAppStore.setState(useAppStore.getInitialState(), true);
});
