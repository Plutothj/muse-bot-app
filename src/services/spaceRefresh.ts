/** Socket handlers cannot use React Query hooks; the mounted sync hook subscribes here. */
const listeners = new Set<() => void>();

export function requestSpaceRefresh(): void {
  listeners.forEach((listener) => listener());
}

export function subscribeSpaceRefresh(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
