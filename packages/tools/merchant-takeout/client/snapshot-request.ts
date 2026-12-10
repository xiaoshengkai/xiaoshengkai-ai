import type { MerchantStore } from "../lib/types";

export const buildCreateSnapshotRequest = (store: Pick<MerchantStore, "id">, label: string) => ({
  storeId: store.id,
  label,
});
