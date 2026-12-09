"use client";

import { useEffect, useMemo, useState } from "react";
import { FileText, Loader2, AlertTriangle, Info, ChevronDown, ChevronRight, Clock } from "lucide-react";
import type { AiReport, MerchantStore, ReportStatus, ReportDimension, StoredAiReport } from "../../lib/types";
import { getEvidenceSummary } from "../../lib/reference";
import { buildDecisionDashboard, buildAnnualPLSummary, type DashboardMetric, type DashboardDimension, type AnnualPLSummary } from "../../lib/report-dashboard";
import { BASE } from "../../../client/base";
import { formatMoney } from "../../lib/numbers";
import { merchantErrorMessage, useMerchantApi } from "./api";
import EvidenceReviewList from "./evidence-review-list";

const money = formatMoney;
const signedMoney = (n: number) => `${n >= 0 ? "+" : ""}${formatMoney(n)}`;

const FEASIBILITY_META: Record<AiReport["feasibility"], { label: string; accent: string }> = {
  较可行: { label: "较可行", accent: "bg-lime-soft" },
  谨慎考虑: { label: "谨慎考虑", accent: "bg-yellow-soft" },
  风险较高: { label: "风险较高", accent: "bg-orange-soft" },
  信息不足: { label: "信息不足", accent: "bg-muted" },
};

const STATUS_META: Record<ReportStatus, { label: string; accent: string }> = {
  ready: { label: "已就绪", accent: "bg-lime-soft" },
  attention: { label: "需关注", accent: "bg-yellow-soft" },
  risk: { label: "有风险", accent: "bg-orange-soft" },
};

type Resp =
  | { kind: "missing"; missing: string[] }
  | { kind: "error"; message: string };

function TopMetric({ m }: { m: DashboardMetric }) {
  return (
    <div className="brutal bg-card p-3">
      <div className="text-xs text-muted-foreground">{m.label}</div>
      <div className={`text-lg font-black font-mono mt-1 ${m.tone === "negative" ? "text-orange" : "text-foreground"}`}>{m.value}</div>
    </div>
  );
}

/** 彩色 Hero 卡：按类型区分视觉层级 */
function HeroMetric({ label, value, sub, kind }: { label: string; value: string; sub?: string; kind: "revenue" | "profit" | "cost" | "cash" | "orders" }) {
  const bg = kind === "revenue" ? "bg-blue-soft" : kind === "profit" ? "bg-lime-soft" : kind === "cost" ? "bg-orange-soft" : kind === "cash" ? "bg-yellow-soft" : "bg-purple-soft";
  return (
    <div className={`brutal ${bg} p-3`}>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-xl font-black font-mono mt-1 text-foreground">{value}</div>
      {sub && <div className="text-[10px] text-muted-foreground mt-0.5">{sub}</div>}
    </div>
  );
}

/** 年度资金桥行 */
function BridgeRow({ label, value, kind, bold, indent }: { label: string; value: string; kind: "income" | "cost" | "total"; bold?: boolean; indent?: boolean }) {
  const color = kind === "income" ? "text-blue" : kind === "cost" ? "text-orange" : "text-foreground";
  return (
    <div className={`flex items-baseline justify-between gap-2 ${indent ? "pl-3" : ""} ${bold ? "font-black" : ""}`}>
      <span className={`text-xs ${indent ? "text-muted-foreground" : "text-foreground"} ${bold ? "font-bold" : ""}`}>{label}</span>
      <span className={`text-sm font-mono ${color} ${bold ? "font-black" : ""}`}>{value}</span>
    </div>
  );
}

/** 年度损益摘要卡 */
function AnnualPLCard({ pl }: { pl: AnnualPLSummary }) {
  const hasActivity = pl.activityImpact !== 0;
  return (
    <div className="brutal bg-card p-4 space-y-3">
      <div className="text-sm font-black font-heading text-foreground">年度损益摘要</div>

      {/* Hero 指标 */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
        <HeroMetric label="年度订单" value={pl.totalOrders.toLocaleString("zh-CN")} kind="orders" />
        <HeroMetric label="年度商品销售额" value={money(pl.grossRevenue)} kind="revenue" />
        <HeroMetric label="首年税后净利润" value={money(pl.netProfit)} sub={`净利润率 ${(pl.netMargin * 100).toFixed(1)}%`} kind="profit" />
        <HeroMetric label="单笔贡献利润" value={`${money(pl.perOrderContribution)}/单`} kind="cash" />
        <HeroMetric label="单均最终净利" value={`${money(pl.perOrderNet)}/单`} kind="profit" />
      </div>

      {/* 资金桥 */}
      <div className="brutal bg-muted/20 p-3 space-y-1">
        <div className="text-[11px] font-bold text-muted-foreground mb-1.5">资金去向（从销售额到净利润）</div>
        <BridgeRow label="商品销售额" value={money(pl.grossRevenue)} kind="income" bold />
        <BridgeRow label="+ 顾客包装费" value={money(pl.packagingIncome)} kind="income" indent />
        <BridgeRow label="= 顾客实付" value={money(pl.customerPayment)} kind="income" bold />
        <BridgeRow label="- 平台服务费" value={`-${money(pl.platformFee)}`} kind="cost" indent />
        <BridgeRow label="- 商家配送费" value={`-${money(pl.deliveryCost)}`} kind="cost" indent />
        {hasActivity && <BridgeRow label="- 商家活动承担（吃货卡等）" value={`-${money(pl.merchantDiscount)}`} kind="cost" indent />}
        <BridgeRow label="= 商家结算收入" value={money(pl.settlement)} kind="total" bold />
        <BridgeRow label="- 食材" value={`-${money(pl.foodCost)}`} kind="cost" indent />
        <BridgeRow label="- 食材损耗" value={`-${money(pl.lossCost)}`} kind="cost" indent />
        <BridgeRow label="- 包装耗材" value={`-${money(pl.packagingCost)}`} kind="cost" indent />
        <BridgeRow label="= 贡献利润（未扣人工和固定成本）" value={money(pl.contribution)} kind="total" bold />
        <BridgeRow label="- 阶梯人工" value={`-${money(pl.laborCost)}`} kind="cost" indent />
        <BridgeRow label="- 月固定成本（房租/水电气/网络）" value={`-${money(pl.fixedCost)}`} kind="cost" indent />
        <BridgeRow label="= 首年税后净利润" value={money(pl.netProfit)} kind="total" bold />
      </div>

      {/* 活动效果分析 */}
      {hasActivity && (
        <div className="brutal bg-yellow-soft/50 p-3 space-y-1.5">
          <div className="text-[11px] font-bold text-foreground">活动效果分析</div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs font-mono">
            <div>
              <div className="text-[10px] text-muted-foreground">含活动净利润</div>
              <div className="font-bold text-foreground">{money(pl.netProfit)}</div>
            </div>
            <div>
              <div className="text-[10px] text-muted-foreground">无活动基线净利润</div>
              <div className="font-bold text-foreground">{money(pl.baselineNet)}</div>
            </div>
            <div>
              <div className="text-[10px] text-muted-foreground">活动利润影响</div>
              <div className={`font-bold ${pl.activityImpact < 0 ? "text-orange" : "text-lime"}`}>
                {pl.activityImpact >= 0 ? "+" : ""}{money(pl.activityImpact)}
              </div>
            </div>
            {pl.breakevenIncrementalOrders !== null && (
              <>
                <div>
                  <div className="text-[10px] text-muted-foreground">保本需新增订单</div>
                  <div className="font-bold text-orange">{pl.breakevenIncrementalOrders.toLocaleString("zh-CN")} 单/年</div>
                </div>
                <div>
                  <div className="text-[10px] text-muted-foreground">需要销量增幅</div>
                  <div className="font-bold text-orange">
                    {pl.incrementalPercentage !== null ? `+${pl.incrementalPercentage.toFixed(1)}%` : "—"}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-muted-foreground">无活动单笔贡献</div>
                  <div className="font-bold text-foreground">{money(pl.baselineContribution / pl.totalOrders)}/单</div>
                </div>
              </>
            )}
          </div>
          {pl.breakevenIncrementalOrders !== null && (
            <div className="text-[10px] text-muted-foreground leading-relaxed">
              当前活动使商家每单平均多承担成本，需要额外订单才能覆盖。若预测订单量增幅低于此值，参加活动反而降低全年利润。
            </div>
          )}
        </div>
      )}

      {/* 固定成本明细 */}
      <details className="brutal bg-muted/20 p-2">
        <summary className="cursor-pointer text-[11px] font-bold text-muted-foreground">月固定成本明细</summary>
        <div className="mt-1.5">
          <div className="flex flex-wrap items-baseline gap-x-1 gap-y-0.5 text-xs font-mono text-muted-foreground">
            <span>房租</span>
            <span>{money(pl.fixedCost / 12 * 0.74)}</span>
            <span className="mx-0.5">｜</span>
            <span>水电气</span>
            <span>{money(pl.fixedCost / 12 * 0.24)}</span>
            <span className="mx-0.5">｜</span>
            <span>其他（网络等）</span>
            <span>{money(pl.fixedCost / 12 * 0.02)}</span>
            <span className="mx-0.5">｜</span>
            <span className="font-bold text-foreground">月合计</span>
            <span className="font-bold text-foreground">{money(pl.fixedCost / 12)}</span>
          </div>
        </div>
      </details>
    </div>
  );
}

function DimensionCard({ d, ai }: { d: DashboardDimension; ai?: ReportDimension }) {
  const [open, setOpen] = useState(false);
  const meta = STATUS_META[d.status];
  return (
    <div className="brutal bg-card p-3">
      <div className="flex items-center justify-between gap-2 mb-1.5">
        <span className="text-sm font-bold text-foreground">{d.title}</span>
        <span className={`brutal-chip px-2 py-0.5 text-[11px] ${meta.accent}`}>{meta.label}</span>
      </div>

      {ai?.headline && <div className="text-sm font-bold text-foreground mb-1">{ai.headline}</div>}
      {ai?.explanation && <div className="text-xs text-muted-foreground mb-2 leading-relaxed">{ai.explanation}</div>}

      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
        {d.metrics.map((m) => (
          <div key={m.label} className="brutal bg-muted/40 p-2">
            <div className="text-[10px] text-muted-foreground">{m.label}</div>
            <div className={`text-sm font-black font-mono ${m.tone === "negative" ? "text-orange" : "text-foreground"}`}>{m.value}</div>
          </div>
        ))}
      </div>

      {ai?.evidence && ai.evidence.length > 0 && (
        <button onClick={() => setOpen((v) => !v)} className="mt-2 inline-flex items-center gap-1 text-[11px] text-muted-foreground">
          {open ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
          依据 {ai.evidence.length} 条
        </button>
      )}
      {open && ai?.evidence && (
        <ul className="mt-1.5 space-y-1 text-[11px] text-muted-foreground">
          {ai.evidence.map((e, i) => (
            <li key={i}>· {e}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function ReportView({
  store,
  onUpdate,
}: {
  store: MerchantStore;
  onUpdate: (next: MerchantStore) => void;
}) {
  const [loading, setLoading] = useState(false);
  const [stored, setStored] = useState<StoredAiReport | null>(null);
  const [stale, setStale] = useState(false);
  const [resp, setResp] = useState<Resp | null>(null);
  const api = useMerchantApi();

  const dashboard = useMemo(() => buildDecisionDashboard(store), [store]);
  const annualPL = useMemo(() => buildAnnualPLSummary(store), [store]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await api(`${BASE}/api/tools/merchant-takeout/report?storeId=${store.id}`);
        const data = await res.json().catch(() => ({}));
        if (cancelled || !data.ok || !data.report) return;
        setStored(data.report as StoredAiReport);
        setStale(!!data.stale);
      } catch {
        // 读取失败静默，页面仍展示确定性看板
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store.id]);

  const generate = async () => {
    setLoading(true);
    setResp(null);
    try {
      const res = await api(`${BASE}/api/tools/merchant-takeout/report`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ storeId: store.id }),
      });
      const data = await res.json();
      if (!res.ok) {
        setResp({ kind: "error", message: data?.error || "请求失败" });
      } else if (data.ready === false) {
        setResp({ kind: "missing", missing: data.missing ?? [] });
      } else if (data.report) {
        setStored(data.report as StoredAiReport);
        setStale(false);
      } else {
        setResp({ kind: "error", message: data?.error || "AI 报告生成失败，请稍后重试" });
      }
    } catch (e) {
      const message = merchantErrorMessage(e, "网络请求失败，请重试");
      if (message) setResp({ kind: "error", message });
    } finally {
      setLoading(false);
    }
  };

  const aiReport = stored?.report;
  // 可行性等级由确定性看板决定，AI 只提供文案与行动
  const feasibility = dashboard.feasibility;
  const dimMap = new Map((aiReport?.dimensions ?? []).map((d) => [d.id, d]));
  const evidence = getEvidenceSummary(store);
  const generatedAt = stored ? new Date(stored.generatedAt).toLocaleString("zh-CN", { hour12: false }) : null;

  return (
    <div className="space-y-3">
      {/* 结论 */}
      <div className="brutal bg-card p-3">
        <div className="flex items-center justify-between gap-2 mb-1">
          <span className="text-xs text-muted-foreground">经营可行性</span>
          <div className="flex items-center gap-1.5">
            {generatedAt && (
              <span className="text-[10px] text-muted-foreground font-mono inline-flex items-center gap-1">
                <Clock className="w-3 h-3" /> {generatedAt}
              </span>
            )}
            <span className={`brutal-chip px-2 py-0.5 text-xs font-bold ${FEASIBILITY_META[feasibility].accent}`}>{FEASIBILITY_META[feasibility].label}</span>
          </div>
        </div>
        {aiReport?.headline && <div className="text-sm font-bold text-foreground leading-relaxed">{aiReport.headline}</div>}
        {stale && (
          <div className="mt-2 brutal bg-orange-soft p-2 text-[11px] text-foreground flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" /> 店铺数据已修改，这份报告已过期，建议重新生成。
          </div>
        )}
      </div>

      {/* 情景对比 */}
      {dashboard.scenarioComparison && (
        <details className="brutal bg-card p-3">
          <summary className="cursor-pointer text-sm font-bold text-foreground">三档情景对比</summary>
          <div className="grid grid-cols-3 gap-2 mt-2">
            {(["conservative", "baseline", "optimistic"] as const).map((s) => {
              const r = dashboard.scenarioComparison![s];
              return (
                <div key={s} className="brutal bg-muted/40 p-2 text-center">
                  <div className="text-[11px] font-bold text-foreground">{s === "conservative" ? "保守" : s === "baseline" ? "基准" : "乐观"}</div>
                  <div className="text-xs font-mono mt-1">{signedMoney(r.annualNetProfit)}</div>
                  <div className="text-[10px] text-muted-foreground mt-0.5">
                    现金最低 {money(r.minCash)} · 回收 {r.cashRecoveryMonths === null ? "—" : `第 ${r.cashRecoveryMonths} 月`}
                  </div>
                </div>
              );
            })}
          </div>
        </details>
      )}

      {/* 年度损益摘要（含资金桥和活动效果分析） */}
      {annualPL && <AnnualPLCard pl={annualPL} />}

      {/* 顶部核心指标 */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {dashboard.topMetrics.map((m) => (
          <TopMetric key={m.label} m={m} />
        ))}
      </div>

      {/* 五维度 */}
      <div className="space-y-2">
        {dashboard.dimensions.map((d) => (
          <DimensionCard key={d.id} d={d} ai={dimMap.get(d.id)} />
        ))}
      </div>

      {/* 优先行动 */}
      {aiReport && aiReport.topActions.length > 0 && (
        <div className="brutal bg-card p-3">
          <div className="text-sm font-bold text-foreground mb-2">优先行动</div>
          <div className="space-y-2">
            {aiReport.topActions.map((a) => (
              <div key={a.priority} className="flex items-start gap-2">
                <span className="brutal-chip px-1.5 py-0 text-[11px] bg-foreground text-background shrink-0">P{a.priority}</span>
                <div className="min-w-0">
                  <div className="text-sm font-bold text-foreground">{a.action}</div>
                  <div className="text-[11px] text-muted-foreground mt-0.5">依据：{a.reason} · 观察 {a.metric}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 生成按钮 */}
      <div className="flex items-center gap-2">
        <button
          onClick={() => void generate()}
          disabled={loading}
          className="brutal-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-foreground text-background disabled:opacity-60"
        >
          {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileText className="w-3.5 h-3.5" />}
          {loading ? "生成中…" : aiReport ? "重新生成报告" : "生成 AI 报告"}
        </button>
      </div>

      {resp?.kind === "missing" && (
        <div className="brutal bg-yellow-soft p-3">
          <div className="flex items-start gap-2 text-xs text-foreground">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <div className="font-bold mb-1">还缺以下资料，暂不能生成报告</div>
              <ul className="space-y-1">
                {resp.missing.map((m) => (
                  <li key={m}>· {m}</li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      )}

      {resp?.kind === "error" && (
        <div className="brutal bg-orange-soft p-3 text-xs text-foreground">报告生成失败：{resp.message}</div>
      )}

      {/* 数据可信度 + 复核 */}
      {evidence.reviewTargets.length > 0 && (
        <details className="brutal bg-yellow-soft p-3">
          <summary className="flex items-start gap-2 text-xs text-foreground cursor-pointer">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>有 {evidence.reviewTargets.length} 项关键数据为参考/AI/待确认，展开查看并复核。</span>
          </summary>
          <div className="mt-2">
            <EvidenceReviewList store={store} onUpdate={onUpdate} />
          </div>
        </details>
      )}

      <div className="flex items-start gap-1.5 text-[11px] text-muted-foreground">
        <Info className="w-3 h-3 shrink-0 mt-0.5" />
        <span>以上结论基于经营数据与确定性测算，不构成开店成功率的概率预测。</span>
      </div>
    </div>
  );
}
