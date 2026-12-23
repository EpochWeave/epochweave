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
