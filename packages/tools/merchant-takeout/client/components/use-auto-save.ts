"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { MerchantStore } from "../../lib/types";
import { createSaveQueue, flushWithDirty } from "./save-queue";
import { isMerchantAuthError, isMerchantSaveConflictError, mergeAppliedForecast } from "../../lib/client-state";

export type SaveStatus = "idle" | "dirty" | "saving" | "saved" | "error" | "conflict";

/**
 * 自动保存：value 变化后防抖保存（默认 800ms）。
 * - 序号计数器丢弃过期响应：旧保存晚于新保存返回时不会覆盖新状态。
 * - saveNow() 立即保存（删除地址/商品等关键操作）。
 * - 卸载时若仍 dirty 则 best-effort 补一次保存。
 * - 409 冲突进入 conflict 状态，停止自动保存，由界面提供加载最新/覆盖保存。
 */
export function useAutoSave(
  value: MerchantStore,
  save: (store: MerchantStore) => Promise<MerchantStore>,
  opts?: { delayMs?: number; onSaved?: (store: MerchantStore, requested: MerchantStore) => void },
): {
  status: SaveStatus;
  saveNow: (store?: MerchantStore) => Promise<MerchantStore | undefined>;
  acceptForecast: (saved: MerchantStore, requested: MerchantStore) => MerchantStore;
  error: string | null;
  markConflict: (message?: string) => void;
  resetBaseline: (store: MerchantStore) => void;
} {
  const delayMs = opts?.delayMs ?? 800;
  const [status, setStatus] = useState<SaveStatus>("idle");
  const [error, setError] = useState<string | null>(null);

  const valueRef = useRef(value);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dirtyRef = useRef(false);
  const savingRef = useRef(false);
  const conflictRef = useRef(false);
  const firstRef = useRef(true);
  const saveRef = useRef(save);
  const onSavedRef = useRef(opts?.onSaved);
  const acknowledgedRef = useRef<MerchantStore | null>(null);
  const queueRef = useRef<ReturnType<typeof createSaveQueue> | null>(null);
  saveRef.current = save;
  onSavedRef.current = opts?.onSaved;
  if (!queueRef.current) queueRef.current = createSaveQueue((store) => saveRef.current(store));

  const markConflict = useCallback((message = "店铺已在其他标签页更新，请加载最新版本或以本页覆盖保存") => {
    conflictRef.current = true;
    if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
    setStatus("conflict");
    setError(message);
  }, []);

  const resetBaseline = useCallback((next: MerchantStore) => {
    if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
    dirtyRef.current = false;
    conflictRef.current = false;
    valueRef.current = next;
    acknowledgedRef.current = next;
    setStatus("idle");
    setError(null);
  }, []);

  const doSave = useCallback(async (store: MerchantStore) => {
    savingRef.current = true;
    setStatus("saving");
    try {
      const { requested, saved } = await flushWithDirty(() => queueRef.current!.flush(store), dirtyRef);
      acknowledgedRef.current = saved;
      valueRef.current = saved;
      conflictRef.current = false;
      setStatus("saved");
      setError(null);
      onSavedRef.current?.(saved, requested);
      return saved;
    } catch (e) {
      if (isMerchantSaveConflictError(e)) {
        conflictRef.current = true;
        setStatus("conflict");
        setError(e.message || "店铺已在其他标签页更新，请加载最新版本");
      } else {
        setStatus(isMerchantAuthError(e) ? "idle" : "error");
        setError(isMerchantAuthError(e) ? null : e instanceof Error ? e.message : "保存失败");
      }
      return undefined;
    } finally {
      savingRef.current = false;
    }
  }, []);

  const saveNow = useCallback(async (store?: MerchantStore) => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    return doSave(store ?? valueRef.current);
  }, [doSave]);

  const acceptForecast = useCallback((saved: MerchantStore, requested: MerchantStore) => {
    const next = mergeAppliedForecast(valueRef.current, requested, saved);
    if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
    valueRef.current = next;
    // 完整响应被采用时是已保存基准；请求期间的新编辑仍由原串行队列补存。
    acknowledgedRef.current = next === saved ? next : null;
    dirtyRef.current = next !== saved;
    setStatus(next === saved ? "saved" : "dirty");
    setError(null);
    return next;
  }, []);

  useEffect(() => {
    valueRef.current = value;
    if (value === acknowledgedRef.current) {
      acknowledgedRef.current = null;
      return;
    }
    if (firstRef.current) {
      firstRef.current = false;
      return;
    }
    dirtyRef.current = true;
    if (conflictRef.current) return;
    setStatus("dirty");
    if (savingRef.current) {
      queueRef.current!.enqueue(value);
      return;
    }
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      if (!conflictRef.current) void doSave(valueRef.current);
    }, delayMs);
  }, [value, delayMs, doSave]);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      // ponytail: best-effort 补存，失败忽略（页面已卸载无处提示）；冲突时不得覆盖他处更新
      if (dirtyRef.current && !conflictRef.current) void queueRef.current!.flush(valueRef.current);
    };
  }, []);

  return { status, saveNow, acceptForecast, error, markConflict, resetBaseline };
}
