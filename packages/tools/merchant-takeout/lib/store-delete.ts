/**
 * 外卖开店模拟器 — 统一级联删除
 * 单店删除与批量删除共用：店铺 JSON + AI 报告 + 该店全部快照 + 开店助手会话。
 * 独立文件避免 store.ts ↔ snapshots.ts 循环依赖（snapshots.ts 已 import store.ts）。
 */
import { deleteStore } from "./store";
import { deleteReport } from "./report-store";
import { listSnapshots, deleteSnapshot } from "./snapshots";
import { deleteAdvisor } from "./advisor-store";
import { deleteDesignData } from './design-store';

export interface StoreDeleteResult {
  store: boolean;
  report: boolean;
  snapshots: number;
  advisor: boolean;
}

/** 级联删除一家店铺的全部数据；幂等（不存在的部分返回 false/0，不抛错） */
export function deleteStoreData(id: string): StoreDeleteResult {
  const store = deleteStore(id);
  const report = deleteReport(id);
  let snapshots = 0;
  for (const snapshot of listSnapshots(id)) {
    if (deleteSnapshot(snapshot.id)) snapshots++;
  }
  const advisor = deleteAdvisor(id);
  deleteDesignData(id);
  return { store, report, snapshots, advisor };
}
