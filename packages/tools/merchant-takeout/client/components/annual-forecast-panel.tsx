"use client";

import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { toast } from "sonner";
import { Loader2, Wand2, Check, RotateCcw } from "lucide-react";
import type { MerchantStore, BusinessHour, AnnualSalesForecast } from "../../lib/types";
import { BASE } from "../../../client/base";
import { merchantErrorMessage, useMerchantApi } from "./api";
import AnnualForecastChart from "./charts/annual-forecast-chart";
import { createForecastConfigKey, isCurrentRequest, mergeAppliedForecast } from "../../lib/client-state";

const HOURS: { key: BusinessHour; label: string }[] = [
  { key: "lunch", label: "午市" },
  { key: "dinner", label: "晚市" },
  { key: "lateNight", label: "夜宵" },
];

export default function AnnualForecastPanel({
  store,
  onUpdate,
}: {
  store: MerchantStore;
  onUpdate: Dispatch<SetStateAction<MerchantStore>>;
}) {
  const api = useMerchantApi();
  const [predicting, setPredicting] = useState(false);
  const [applying, setApplying] = useState(false);
  const [forecast, setForecast] = useState<AnnualSalesForecast | null>(store.annualForecast ?? null);

  const openMonth = store.profile.openMonth ?? "";
  const businessHours = store.profile.businessHours ?? [];
  const audience = store.profile.audience;
  const audienceReady = !!audience?.confirmed;
  const configReady = openMonth.trim() !== "" && audienceReady && businessHours.length > 0;
  const configKey = createForecastConfigKey(openMonth, audience, businessHours);
  const currentConfigKeyRef = useRef(configKey);
  currentConfigKeyRef.current = configKey;
  const forecastConfigKeyRef = useRef(
    store.annualForecast
      ? createForecastConfigKey(store.annualForecast.config.openMonth, store.annualForecast.config.audience, store.annualForecast.config.businessHours)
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
        disabled={!configReady || predicting}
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

      {forecast && (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="text-sm font-bold text-foreground">年度预测结果</div>
            <span className="text-xs font-mono text-muted-foreground">
              全年基准 {totalBaseline.toLocaleString("zh-CN")} 单 · 推广 {totalBudget.toLocaleString("zh-CN")} 元
            </span>
          </div>

          <AnnualForecastChart months={forecast.months} />

          <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
            {forecast.months.map((m) => (
              <div key={m.monthIndex} className="brutal bg-card p-1.5 text-center">
                <div className="text-[10px] text-muted-foreground">{m.calendarMonth.split("-")[1]}月</div>
                <div className="text-[11px] font-bold font-mono">{m.baseline}</div>
                {m.seasonTags[0] && <div className="text-[9px] text-orange truncate">{m.seasonTags[0]}</div>}
              </div>
            ))}
          </div>

          {forecast.assumptions.length > 0 && (
            <div className="text-[11px] text-muted-foreground">
              {forecast.assumptions.map((a) => (
                <div key={a}>· {a}</div>
              ))}
            </div>
          )}

          <div className="flex items-center gap-2">
            <button
              onClick={() => void apply()}
              disabled={applying}
              className="brutal-btn inline-flex items-center gap-1.5 px-3 py-2 text-sm font-bold bg-lime text-foreground disabled:opacity-50"
            >
              {applying ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
              确认采用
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
