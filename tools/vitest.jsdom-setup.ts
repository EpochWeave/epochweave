import { configure } from '@testing-library/react';

/**
 * Browser APIs that jsdom lacks and the shadcn/Radix/cmdk components use for layout and pointer
 * handling. They do nothing here: tests check behaviour, not layout.
 */
globalThis.ResizeObserver ??= class {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
};
Object.assign(Element.prototype, {
  scrollIntoView: (): void => undefined,
  hasPointerCapture: (): boolean => false,
  releasePointerCapture: (): void => undefined,
});

// CI machines are slower and busier than a laptop: a page that loads after a few queries can take
// more than the default second to show. Waiting longer changes no assertion, only the patience.
configure({ asyncUtilTimeout: 5000 });
