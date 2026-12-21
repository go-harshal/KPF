// A tiny "the basket or the addresses changed" signal, so the header reads them again right after a screen saved something.
const listeners = new Set();
export const onBasketChange = fn => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
export const basketChanged = () => listeners.forEach(fn => fn());
