"use client";

import { createContext, useCallback, useContext, useMemo } from "react";
import type { Dispatch, ReactNode, SetStateAction } from "react";
import type { MerchantStore, EvidenceTarget, FieldEvidence } from "../../lib/types";
import { updateByUser, applyReference, resolveReference, type ReferenceBand } from "../../lib/reference";

interface ReferenceContextValue {
  store: MerchantStore;
  updateStore: Dispatch<SetStateAction<MerchantStore>>;
  setUserValue: (target: EvidenceTarget, value: number) => void;
  applyBand: (target: EvidenceTarget, band: ReferenceBand) => void;
  getEvidence: (target: EvidenceTarget) => FieldEvidence | undefined;
}

const ReferenceContext = createContext<ReferenceContextValue | null>(null);

export function ReferenceProvider({
  store,
  updateStore,
  children,
}: {
  store: MerchantStore;
  updateStore: Dispatch<SetStateAction<MerchantStore>>;
  children: ReactNode;
}) {
  const setUserValue = useCallback(
    (target: EvidenceTarget, value: number) => updateStore(updateByUser(store, target, value)),
    [store, updateStore],
  );
  const applyBand = useCallback(
    (target: EvidenceTarget, band: ReferenceBand) => {
      const r = resolveReference(store, target);
      if (!r) return;
      const next = applyReference(store, target, r, "preset", band);
      if (next) updateStore(next);
    },
    [store, updateStore],
  );
  const getEvidence = useCallback(
    (target: EvidenceTarget) => store.fieldEvidence?.[target],
    [store.fieldEvidence],
  );
  const value = useMemo(
    () => ({ store, updateStore, setUserValue, applyBand, getEvidence }),
    [store, updateStore, setUserValue, applyBand, getEvidence],
  );
  return <ReferenceContext.Provider value={value}>{children}</ReferenceContext.Provider>;
}

export function useReference(): ReferenceContextValue {
  const ctx = useContext(ReferenceContext);
  if (!ctx) throw new Error("useReference 必须在 ReferenceProvider 内使用");
  return ctx;
}
