import type { AudienceBasketPreferences, AudienceMix, BusinessHour, MerchantStore, PlatformRules, StoreBasket } from "./types";

export function applyRuleSearchResult(current: MerchantStore, patch: Partial<PlatformRules>): MerchantStore {
  const fieldEvidence = { ...(current.fieldEvidence ?? {}) };
  if (patch.commissionRate != null) {
    fieldEvidence["platform:commissionRate"] = { source: "web", status: "confirmed", appliedValue: patch.commissionRate, confirmedAt: Date.now() };
  }
  if (patch.merchantDeliveryFee != null) {
    fieldEvidence["platform:merchantDeliveryFee"] = { source: "web", status: "confirmed", appliedValue: patch.merchantDeliveryFee, confirmedAt: Date.now() };
  }
  return { ...current, platformRules: { ...current.platformRules, ...patch }, fieldEvidence };
}

export function sanitizeBasketPreferences(store: MerchantStore, baskets: StoreBasket[]): MerchantStore {
  const demand = store.deliveryDemand;
  if (!demand?.basketPreferences) return { ...store, baskets };
  const ids = new Set(baskets.map((basket) => basket.id));
  const preferences = Object.fromEntries(
    Object.entries(demand.basketPreferences)
      .map(([bucket, weights]) => [bucket, Object.fromEntries(Object.entries(weights ?? {}).filter(([id]) => ids.has(id)))])
      .filter(([, weights]) => Object.keys(weights).length > 0),
  );
  return { ...store, baskets, deliveryDemand: { ...demand, basketPreferences: preferences, preferencesConfirmed: false } };
}

export function patchBasketPreferences(
  current: MerchantStore,
  preferences: AudienceBasketPreferences | undefined,
  confirmed: boolean,
): MerchantStore {
  return current.deliveryDemand
    ? { ...current, deliveryDemand: { ...current.deliveryDemand, basketPreferences: preferences, preferencesConfirmed: confirmed } }
    : current;
}

export function createForecastConfigKey(openMonth: string, audience: AudienceMix | undefined, businessHours: BusinessHour[]): string {
  return JSON.stringify([openMonth, audience ?? null, businessHours]);
}

export function mergeAppliedForecast(
  current: MerchantStore,
  requested: MerchantStore,
  saved: MerchantStore,
): MerchantStore {
  const { updatedAt: _currentUpdatedAt, ...currentBusiness } = current;
  const { updatedAt: _requestedUpdatedAt, ...requestedBusiness } = requested;
  if (JSON.stringify(currentBusiness) === JSON.stringify(requestedBusiness)) return saved;

  const fieldEvidence = Object.fromEntries([
    ...Object.entries(current.fieldEvidence ?? {}).filter(([key]) => !key.startsWith("sales:")),
    ...Object.entries(saved.fieldEvidence ?? {}).filter(([key]) => key.startsWith("sales:")),
  ]);
  return {
    ...current,
    sales: saved.sales,
    annualForecast: saved.annualForecast,
    fieldEvidence,
    updatedAt: saved.updatedAt,
  };
}

export function isCurrentRequest(requestGeneration: number, currentGeneration: number): boolean {
  return requestGeneration === currentGeneration;
}

export function isCurrentNpcRequest(
  requestGeneration: number,
  currentGeneration: number,
  requestSignature: string,
  currentSignature: string | undefined,
): boolean {
  return requestGeneration === currentGeneration && requestSignature === currentSignature;
}

export interface NpcRequestState {
  sending: boolean;
  error: string | null;
  generation?: number;
}

export function finishNpcRequest(
  states: Record<string, NpcRequestState>, npcId: string, generation: number,
): Record<string, NpcRequestState> {
  const current = states[npcId];
  return current?.generation === generation
    ? updateNpcRequestState(states, npcId, { ...current, sending: false })
    : states;
}

export class MerchantAuthError extends Error {
  constructor() {
    super("登录状态已失效");
    this.name = "MerchantAuthError";
  }
}

export function isMerchantAuthError(error: unknown): error is MerchantAuthError {
  return error instanceof MerchantAuthError;
}

export function updateNpcRequestState(
  states: Record<string, NpcRequestState>,
  npcId: string,
  state: NpcRequestState,
): Record<string, NpcRequestState> {
  return { ...states, [npcId]: state };
}

export function createRequestLock() {
  const active = new Set<string>();
  return {
    acquire(key: string): boolean {
      if (active.has(key)) return false;
      active.add(key);
      return true;
    },
    release(key: string): void {
      active.delete(key);
    },
  };
}
