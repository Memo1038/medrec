import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach } from 'vitest';
import { cleanup } from '@testing-library/react';

beforeEach(() => {
  localStorage.clear();
  window.location.hash = '';
});
afterEach(() => cleanup());

// jsdom has no canvas; components must cope with getContext returning null.
HTMLCanvasElement.prototype.getContext = (() => null) as never;
