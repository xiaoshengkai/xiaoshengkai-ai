import type { MerchantStore } from "../../lib/types";

export function reconcileSavedStore(current: MerchantStore, requested: MerchantStore, saved: MerchantStore): MerchantStore {
  if (saved.updatedAt < current.updatedAt) return current;
  return current === requested ? saved : { ...current, updatedAt: saved.updatedAt };
}

export async function flushWithDirty<T>(flush: () => Promise<T>, dirty: { current: boolean }): Promise<T> {
  dirty.current = false;
  try {
    const saved = await flush();
    dirty.current = false;
    return saved;
  } catch (error) {
    dirty.current = true;
    throw error;
  }
}

export function createSaveQueue(save: (store: MerchantStore) => Promise<MerchantStore>) {
  let latest: MerchantStore | null = null;
  let running: Promise<{ requested: MerchantStore; saved: MerchantStore }> | null = null;

  const drain = async () => {
    let requested = latest!;
    let saved = requested;
    while (latest) {
      requested = latest;
      latest = null;
      saved = await save(requested);
      const pending = latest as MerchantStore | null;
      if (pending) latest = { ...pending, updatedAt: saved.updatedAt };
    }
    return { requested, saved };
  };

  return {
    enqueue(store: MerchantStore) {
      latest = store;
    },
    flush(store: MerchantStore) {
      latest = store;
      if (!running) running = drain().finally(() => { running = null; });
      return running;
    },
  };
}
