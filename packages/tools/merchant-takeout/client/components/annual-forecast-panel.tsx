"use client";

import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { toast } from "sonner";
import { Loader2, Wand2, Check, RotateCcw } from "lucide-react";
import type { MerchantStore, BusinessHour, AnnualForecastDraft } from "../../lib/types";
import { BASE } from "../../../client/base";
import { merchantErrorMessage, useMerchantApi } from "./api";
import AnnualForecastChart from "./charts/annual-forecast-chart";
import ForecastEvidencePanel from './forecast-evidence-panel';
import { createForecastConfigKey, isCurrentRequest, mergeAppliedForecast } from "../../lib/client-state";
import { comparableEvidence, DEFAULT_FORECAST_ASSUMPTIONS } from "../../lib/forecast-evidence";
import { buildPhases, calculateSimulation } from "../../lib/calculate";
import { forecastEvidenceKey, isForecastStale, buildScenarioStore } from "../../lib/forecast-utils";

const HOURS: { key: BusinessHour; label: string }[] = [
  { key: "lunch", label: "午市" },
  { key: "dinner", label: "晚市" },
  { key: "lateNight", label: "夜宵" },
];

export default function AnnualForecastPanel({
  store,
  onUpdate,
  onFlushSave,
}: {
  store: MerchantStore;
  onUpdate: Dispatch<SetStateAction<MerchantStore>>;
  onFlushSave?:()=>Promise<MerchantStore|undefined>;
}) {
  const api = useMerchantApi();
  const [predicting, setPredicting] = useState(false);
  const [applying, setApplying] = useState(false);
  const [forecast, setForecast] = useState<AnnualForecastDraft | null>(null);

  const openMonth = store.profile.openMonth ?? "";
  const businessHours = store.profile.businessHours ?? [];
  const audience = store.profile.audience;
  const audienceReady = !!audience?.confirmed;
  const evidence = comparableEvidence(store);
  const simulation = calculateSimulation(store, buildPhases(store));
  const assumptions = store.profile.forecastAssumptions ?? DEFAULT_FORECAST_ASSUMPTIONS;
  const configReady = openMonth.trim() !== "" && audienceReady && businessHours.length > 0;
  const configKey = createForecastConfigKey(openMonth, audience, businessHours) + forecastEvidenceKey(store);
  const currentConfigKeyRef = useRef(configKey);
  currentConfigKeyRef.current = configKey;
  const forecastConfigKeyRef = useRef(
    store.annualForecast
      ? createForecastConfigKey(store.annualForecast.config.openMonth, store.annualForecast.config.audience, store.annualForecast.config.businessHours) + (store.annualForecast.evidenceKey ?? '')
      : "",
  );
  const predictGenerationRef = useRef(0);

  useEffect(() => {
    if (forecastConfigKeyRef.current && forecastConfigKeyRef.current !== configKey) {
      predictGenerationRef.current += 1;
      setPredicting(false);
      setForecast(null);
    }
  }, [configKey]);

  const patchProfile = (p: Partial<MerchantStore["profile"]>) => onUpdate({ ...store, profile: { ...store.profile, ...p } });

  const toggleHour = (key: BusinessHour) => {
    const has = businessHours.includes(key);
    patchProfile({ businessHours: has ? businessHours.filter((h) => h !== key) : [...businessHours, key] });
  };

  const predict = async () => {
    if (!configReady) return;
    const generation = ++predictGenerationRef.current;
    const requestedConfigKey = configKey;
    setPredicting(true);
    setForecast(null);
    try {
      if(onFlushSave && !await onFlushSave())throw new Error('当前编辑保存失败，请保存成功后再生成');
      const res = await api(`${BASE}/api/tools/merchant-takeout/sales-prediction`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ storeId: store.id, config: { openMonth, audience, businessHours } }),
      });
      const data = await res.json();
      if (!data.ok || !data.forecast) {
        toast.error(data.error || "预测失败，请稍后重试");
        return;
      }
      if (!isCurrentRequest(generation, predictGenerationRef.current) || requestedConfigKey !== currentConfigKeyRef.current) return;
      forecastConfigKeyRef.current = requestedConfigKey;
      setForecast(data.forecast);
    } catch (e) {
      const message = merchantErrorMessage(e, "预测失败，请稍后重试");
      if (message) toast.error(message);
    } finally {
      if (isCurrentRequest(generation, predictGenerationRef.current)) setPredicting(false);
    }
  };

  const apply = async () => {
    if (!forecast || forecastConfigKeyRef.current !== configKey) return;
    const requested = store;
    setApplying(true);
    try {
      if(onFlushSave && !await onFlushSave())throw new Error('当前编辑保存失败，请保存成功后再采用');
      const res = await api(`${BASE}/api/tools/merchant-takeout/sales-prediction`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ storeId: store.id, forecast, apply: true }),
      });
      const data = await res.json();
      if (!data.ok || !data.store) {
        toast.error(data.error || "采用失败，请稍后重试");
        return;
      }
      onUpdate((current) => mergeAppliedForecast(current, requested, data.store));
      toast("已采用年度预测，写入经营沙盘");
    } catch (e) {
      const message = merchantErrorMessage(e, "采用失败，请稍后重试");
      if (message) toast.error(message);
    } finally {
      setApplying(false);
    }
  };

  const totalBaseline = forecast ? forecast.months.reduce((s, m) => s + m.baseline, 0) : 0;
  const totalBudget = forecast ? forecast.months.reduce((s, m) => s + m.promotionBudget, 0) : 0;

  return (
    <div className="space-y-4">
      <section className="brutal p-3 text-xs space-y-1">
        {store.annualForecast && isForecastStale(store) && <p className="text-orange">已采用预测的采样或测算依据发生变化，请重新生成；已有销量未被自动改写。</p>}
        <h4 className="font-bold">开店前证据与可行性</h4>
        <p>可比样本 {evidence.included.length} 家 · 成熟竞店月售情景 P25 / 中位 / P75：{evidence.conservative} / {evidence.baseline} / {evidence.optimistic} 单（非准确率或置信区间）</p>
        {evidence.basis.map(x=><p key={x}>{x}</p>)}
        {evidence.excluded.map(x=><p key={x} className="text-orange">未用作锚点：{x}</p>)}
        {evidence.warnings.map(x=><p key={x} className="text-muted-foreground">{x}</p>)}
        <p>开业现金需求 ¥{simulation.openingCapital.openingCashRequirement.toFixed(0)} · 开业后现金余额 ¥{simulation.openingCapital.cashAfterOpening.toFixed(0)}</p>
        <p>当前配置保本月单量：{simulation.months[0]?.result.breakevenOrders?.toFixed(0) ?? '无法保本'}。无样本时请先看保本及手填销量情景，不生成默认销量。</p>
      </section>
      <section className="brutal p-3 text-xs space-y-2">
        <h4 className="font-bold">可调整情景假设（不是 AI 已验证的数据）</h4>
        <p>竞店总月售包含其老客和推广；以下比例是本店相对竞店的基础获客水平。默认 30% / 50% / 80% 仅为待校正的压力情景，不是行业统计。</p>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          {([['captureLow','保守获客比例 0–1'],['captureBase','基准获客比例 0–1'],['captureHigh','较好获客比例 0–1'],['operatingDays','每月营业天数'],['dailyCapacity','日承接上限（未知留空）'],['promotionBudget','月投放预算'],['incrementalCostLow','较低增量成本 元/单'],['incrementalCostBase','基准增量成本 元/单'],['incrementalCostHigh','较高增量成本 元/单']] as const).map(([key,label])=><label key={key}>{label}<input type="number" min="0" step={key.startsWith('capture') ? '.05':'1'} value={assumptions[key] ?? ''} onChange={e=>{
            const next = {...assumptions,[key]:e.target.value === '' && (key==='dailyCapacity'||key.startsWith('incremental')) ? null:Number(e.target.value)};
            onUpdate({...store,profile:{...store.profile,forecastAssumptions:next}});
            setForecast(null);
          }} className="w-full border-2 border-border bg-card p-1"/></label>)}
        </div>
        <p>推广成本必须指净增订单成本，已扣除自然单挤占；未填写则不生成推广订单。预算上限未设置时不启用投放。产能未知时只提示，不凭人员数量推算。</p>
        {assumptions.promotionBudget>0 && <p>推广敏感性：相同预算 ¥{assumptions.promotionBudget}，低/基准/高成本对应约 {[assumptions.incrementalCostLow,assumptions.incrementalCostBase,assumptions.incrementalCostHigh].map(c=>c ? Math.floor(assumptions.promotionBudget/c):'未知').join(' / ')} 单净增（封顶前）。</p>}
      </section>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label className="text-xs text-muted-foreground block mb-1">计划开业月份</label>
          <input
            type="month"
            value={openMonth}
            onChange={(e) => patchProfile({ openMonth: e.target.value })}
            className="w-full px-2 py-1.5 text-sm border-2 border-border bg-card"
          />
        </div>
        <div>
          <div className="text-xs text-muted-foreground block mb-1">营业时段（可多选）</div>
          <div className="flex gap-1.5">
            {HOURS.map((h) => (
              <button
                key={h.key}
                type="button"
                onClick={() => toggleHour(h.key)}
                className={`brutal-btn px-3 py-1.5 text-xs font-bold ${businessHours.includes(h.key) ? "bg-primary text-primary-foreground" : "bg-card text-muted-foreground"}`}
              >
                {h.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <button
        onClick={() => void predict()}
        disabled={!configReady || !evidence.included.length || predicting}
        className="brutal-btn inline-flex items-center gap-1.5 px-3 py-2 text-sm font-bold bg-blue text-white disabled:opacity-50"
      >
        {predicting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wand2 className="w-3.5 h-3.5" />}
        {predicting ? "生成中…" : "生成 12 个月预测"}
      </button>

      {!configReady && (
        <div className="text-[11px] text-muted-foreground">
          需先选择开业月份、确认客群构成并选择营业时段。
        </div>
      )}

      {!forecast && store.annualForecast && <section className="space-y-3"><h3 className="text-sm font-bold">已采用的年度流量趋势{isForecastStale(store)&&<span className="ml-2 text-orange text-xs">依据已变化，待重新测算</span>}</h3><AnnualForecastChart months={store.annualForecast.months}/></section>}
      {forecast && (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="text-sm font-bold text-foreground">年度预测结果</div>
            <span className="text-xs font-mono text-muted-foreground">
              全年基准 {totalBaseline.toLocaleString("zh-CN")} 单 · 推广 {totalBudget.toLocaleString("zh-CN")} 元
            </span>
          </div>

          <AnnualForecastChart months={forecast.months} />
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">{(['conservative','baseline','optimistic'] as const).map((scenario,i)=>{
            const base={...store,annualForecast:{...forecast,appliedAt:0,score:forecast.score??null,suggestions:forecast.suggestions??null}};
            const scenarioStore=buildScenarioStore(base,scenario);
            const sim=calculateSimulation(scenarioStore,buildPhases(scenarioStore));
            const profit=sim.months.reduce((n,m)=>n+m.result.netProfit,0);
            return <div key={scenario} className={`min-w-0 rounded-xl border p-4 sm:p-5 space-y-4 ${scenario==='baseline'?'border-primary bg-primary/5 ring-1 ring-primary/20':'border-border bg-card'}`}>
              <div className="flex justify-between items-center gap-2"><strong className="text-sm">{['保守','基准','较好'][i]}情景</strong>{scenario==='baseline'&&<span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] text-primary">主要参考</span>}</div>
              <div><p className="text-[11px] text-muted-foreground mb-1">全年税后利润</p><p className={`text-2xl sm:text-3xl font-bold tracking-tight tabular-nums break-words ${profit<0?'text-orange':'text-foreground'}`}>¥{Math.round(profit).toLocaleString('zh-CN')}</p></div>
              <div className="flex items-baseline justify-between gap-2 border-t border-border pt-3"><span className="text-muted-foreground">现金回本</span><strong className="text-base">{sim.cashRecoveryMonths ? `${sim.cashRecoveryMonths}个月`:'首年未回收'}</strong></div>
              <dl className="space-y-1.5 text-muted-foreground"><div className="flex justify-between gap-2"><dt>全年订单</dt><dd className="tabular-nums text-foreground">{Math.round(sim.months.reduce((n,m)=>n+m.result.totalOrders,0)).toLocaleString('zh-CN')} 单</dd></div><div className="flex justify-between gap-2"><dt>现金最低点</dt><dd className={`tabular-nums ${sim.minCash<0?'text-orange':'text-foreground'}`}>¥{Math.round(sim.minCash).toLocaleString('zh-CN')}</dd></div></dl>
            </div>;
          })}</div>
          <ForecastEvidencePanel evidence={forecast} />

          <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
            {forecast.months.map((m) => (
              <div key={m.monthIndex} className="brutal bg-card p-1.5 text-center">
                <div className="text-[10px] text-muted-foreground">{m.calendarMonth.split("-")[1]}月</div>
                <div className="text-[11px] font-bold font-mono">{m.baseline}</div>
                {m.seasonTags[0] && <div className="text-[9px] text-orange truncate">{m.seasonTags[0]}</div>}
              </div>
            ))}
          </div>


          <div className="flex items-center gap-2">
            <button
              onClick={() => void apply()}
               disabled={applying || store.annualForecast?.id===forecast.id}
              className="brutal-btn inline-flex items-center gap-1.5 px-3 py-2 text-sm font-bold bg-lime text-foreground disabled:opacity-50"
            >
              {applying ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
               {store.annualForecast?.id===forecast.id?'已采用此预测':'确认采用'}
            </button>
            <button
              onClick={() => void predict()}
              disabled={predicting}
              className="brutal-btn inline-flex items-center gap-1.5 px-3 py-2 text-sm font-bold bg-card text-foreground disabled:opacity-50"
            >
              <RotateCcw className="w-3.5 h-3.5" /> 重新预测
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
