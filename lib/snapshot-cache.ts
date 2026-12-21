export function createSnapshotCache<T>(fetcher: () => Promise<T>, ttl = 60000) {
  let snapshot: T | undefined;
  let expires = 0;
  let pending: Promise<T> | undefined;
  let generation = 0;
  return {
    peek: () => snapshot,
    invalidate() { expires = 0; generation++; pending = undefined; },
    load(): Promise<T> {
      if (snapshot !== undefined && Date.now() < expires) return Promise.resolve(snapshot);
      if (pending) return pending;
      const version = generation;
      const request = fetcher().then(value => {
        if (version === generation) { snapshot = value; expires = Date.now() + ttl; }
        return value;
      }).finally(() => { if (pending === request) pending = undefined; });
      pending = request;
      return request;
    },
  };
}
