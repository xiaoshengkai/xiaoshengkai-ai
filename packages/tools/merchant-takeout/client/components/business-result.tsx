"use client";

import { ArrowLeft, Printer } from "lucide-react";
import type { MerchantStore } from "../../lib/types";
import { getReportReadiness } from "../../lib/calculate";
import { canOpenBusinessResult } from "../../lib/game";
import { useRouter } from "next/navigation";
import SimulationDashboard from "./simulation-dashboard";
import ReportView from "./report-view";
import ProfitDistributionCard from "./profit-distribution-card";
import DeliveryMap from "./delivery-map";
import { currentDeliveryDemand } from "../../lib/delivery-demand";

interface BusinessResultProps {
  store: MerchantStore;
  onBack: () => void;
  onUpdate: (next: MerchantStore) => void;
}

export default function BusinessResult({ store, onBack, onUpdate }: BusinessResultProps) {
  const router = useRouter();

  const exportPdf = () => {
    router.push(`/tools/merchant-takeout/${store.id}?result=1&print=1`);
  };

  if (!canOpenBusinessResult(store)) {
    const missing = getReportReadiness(store);
    return (
      <div className="flex flex-col items-center justify-center gap-3 p-8 text-center">
        <div className="text-4xl">🔒</div>
        <h2 className="text-lg font-black font-heading text-foreground">经营结算尚未解锁</h2>
        <p className="text-sm text-muted-foreground max-w-md">
          完成全部六个关卡并通过资料校验后，即可查看完整经营沙盘、AI 报告与方案导出。
        </p>
        {missing.length > 0 && (
          <ul className="text-xs text-muted-foreground space-y-1">
            {missing.map((m) => (
              <li key={m}>· {m}</li>
            ))}
          </ul>
        )}
        <button
          onClick={onBack}
          className="brutal-btn px-4 py-2 text-sm font-bold bg-card text-foreground inline-flex items-center gap-1.5"
        >
          <ArrowLeft className="w-3.5 h-3.5" /> 返回关卡地图
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4 p-4">
      <div className="brutal bg-card p-4 flex items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-black font-heading text-foreground">经营结算</h2>
          <p className="text-xs text-muted-foreground">完整沙盘 · AI 报告 · 方案导出</p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={exportPdf}
            className="brutal-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-primary text-primary-foreground"
          >
            <Printer className="w-3.5 h-3.5" /> 导出经营报告 PDF
          </button>
          <button
            onClick={onBack}
            className="brutal-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-card text-foreground shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> 关卡地图
          </button>
        </div>
      </div>

      {/* 1. 经营决策看板（置顶：用户最先看到的结论） */}
      <div className="brutal bg-card p-4">
        <div className="text-sm font-bold text-foreground mb-3">经营决策看板</div>
        <ReportView store={store} onUpdate={onUpdate} />
      </div>

      {/* 2. 预计订单流向与配送利润 */}
      {currentDeliveryDemand(store) && (
        <div className="brutal bg-card p-4">
          <div className="text-sm font-bold text-foreground mb-3">预计订单流向与配送利润</div>
          <ProfitDistributionCard store={store} />
          <div className="mt-4">
            <DeliveryMap store={store} />
          </div>
        </div>
      )}

      {/* 3. 月度经营沙盘 */}
      <div className="brutal bg-card p-4">
        <div className="text-sm font-bold text-foreground mb-3">月度经营沙盘</div>
        <SimulationDashboard store={store} />
      </div>
    </div>
  );
}
