"use client";

import { createContext, useCallback, useContext, useMemo } from "react";
import type { Dispatch, ReactNode, SetStateAction } from "react";
import type { MerchantStore, EvidenceTarget } from "../../lib/types";
import { applyReference, setBusinessValue, resolveReference, type ReferenceBand } from "../../lib/reference";

interface ReferenceContextValue {
  store: MerchantStore;
  updateStore: Dispatch<SetStateAction<MerchantStore>>;
  setUserValue: (target: EvidenceTarget, value: number) => void;
  applyBand: (target: EvidenceTarget, band: ReferenceBand) => void;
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
    (target: EvidenceTarget, value: number) => updateStore((current) => setBusinessValue(current, target, value)),
    [updateStore],
  );
  const applyBand = useCallback(
    (target: EvidenceTarget, band: ReferenceBand) => updateStore((current) => {
      const reference = resolveReference(current, target);
      const next = reference && applyReference(current, target, reference, "preset", band);
      return next ?? current;
    }),
    [updateStore],
  );
  const value = useMemo(
    () => ({ store, updateStore, setUserValue, applyBand }),
    [store, updateStore, setUserValue, applyBand],
  );
  return <ReferenceContext.Provider value={value}>{children}</ReferenceContext.Provider>;
}

export function useReference(): ReferenceContextValue {
  const ctx = useContext(ReferenceContext);
  if (!ctx) throw new Error("useReference 必须在 ReferenceProvider 内使用");
  return ctx;
}
