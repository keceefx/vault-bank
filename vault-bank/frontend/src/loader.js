// A tiny shared counter: while anything is loading, the spinner screen is shown.
let count = 0;
const listeners = new Set();
const emit = () => listeners.forEach((fn) => fn(count));

export const startLoading = () => {
  count += 1;
  emit();
};
export const stopLoading = () => {
  count = Math.max(0, count - 1);
  emit();
};
export function subscribeLoading(fn) {
  listeners.add(fn);
  fn(count);
  return () => listeners.delete(fn);
}

// Show the spinner for a moment, then run `action` (used when moving to another page or tab).
export function withSpinner(action, ms = 350) {
  startLoading();
  setTimeout(() => {
    action();
    stopLoading();
  }, ms);
}
