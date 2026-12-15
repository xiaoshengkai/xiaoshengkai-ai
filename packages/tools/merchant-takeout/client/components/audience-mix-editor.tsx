"use client";

import { AlertTriangle, CheckCircle2, Sparkles } from "lucide-react";
import type { MerchantStore, StoreProfile, AudienceBucket } from "../../lib/types";
import { canConfirmAudience, inferAudienceMix, normalizeAudience } from "../../lib/audience";
import NumberField from "./number-field";
import { audiencePotential,DEFAULT_AUDIENCE_POTENTIAL } from '../../lib/audience-potential';
import { capacityFlow } from '../../lib/demand-flow';

const BUCKETS: { key: AudienceBucket; label: string }[] = [
  { key: "students", label: "大学生" },
  { key: "workers", label: "上班族" },
  { key: "residents", label: "居民" },
  { key: "shoppers", label: "商圈客流" },
  { key: "other", label: "其他" },
];

export default function AudienceMixEditor({
  store,
  onChange,
}: {
  store: MerchantStore;
  onChange: (profile: StoreProfile) => void;
}) {
  const loc = store.locations.find((l) => l.selected) ?? store.locations[0];
  const assumptions=store.profile.audiencePotential??DEFAULT_AUDIENCE_POTENTIAL;
  const inferred = inferAudienceMix(loc, store.profile.category, store.deliveryDemand ?? undefined,assumptions);
  const potential=loc&&store.deliveryDemand?.locationId===loc.id?audiencePotential(loc,store.deliveryDemand,assumptions):null;
  const capacityMode = store.profile.marketCapacity?.mode === 'capacity';
  const audience = capacityMode ? capacityFlow(store).audience : store.profile.audience ?? {
    students: 0, workers: 0, residents: 0, shoppers: 0, other: 0, confirmed: false,
  };

  const total = BUCKETS.reduce((s, b) => s + (audience[b.key] || 0), 0);
  const complete = canConfirmAudience(audience);

  const setBucket = (key: AudienceBucket, value: number) => {
    onChange({ ...store.profile, audience: normalizeAudience({ ...audience, [key]: value }) });
  };
  const applyInfer = () => {
    onChange({ ...store.profile, audience: { ...inferred.audience, confirmed: false } });
  };
  const toggleConfirmed = () => {
    onChange({ ...store.profile, audience: normalizeAudience({ ...audience, confirmed: !audience.confirmed }) });
  };

  return (
    <div className="space-y-3">
      <details className="brutal p-3 text-xs space-y-2" open><summary className="font-bold cursor-pointer">目标人群与品类需求假设（可修改，非已核实统计）</summary>
        <p>一所大学不再与一个小区等权。真实人数优先；未知规模只用于情景计算，不填回主体资料。品类月频次按30天营业基准，年度预测再按当月有效营业天数折算。参数针对当前品类「{store.profile.category}」，更换品类请重新校正频次。</p>
        <div className="overflow-auto"><table className="w-full text-left"><thead><tr><th>类型</th><th>中档规模</th><th>目标年龄比例</th><th>品类月频次（次/月）</th><th>可服务比例</th></tr></thead><tbody>{(['students','residents','workers'] as const).map(kind=><tr key={kind}><th>{kind==='students'?'大学校区(人)':kind==='residents'?'小区(入住户)':'办公主体(人)'}</th>{(['size','youngShare','frequency','reachable'] as const).map(key=><td key={key}><input aria-label={`${kind}-${key}`} type="number" min="0" max={key==='youngShare'||key==='reachable'?1:undefined} step={key==='size'?100:key==='frequency'?0.1:.05} value={assumptions[kind][key]} onChange={e=>{const value=Number(e.target.value);if(!Number.isFinite(value)||(key==='size'&&value<=0)||value<0||((key==='youngShare'||key==='reachable')&&value>1))return;onChange({...store.profile,audiencePotential:{...assumptions,[kind]:{...assumptions[kind],[key]:value}}});}} className="w-24 border-2 border-border bg-card p-1"/></td>)}</tr>)}</tbody></table></div>
        <p className="text-[11px] text-muted-foreground">频次换算：大学生 {assumptions.students.frequency} 次/月 ≈ 每 {assumptions.students.frequency > 0 ? Math.round(30 / assumptions.students.frequency) : "—"} 天 1 次 · 居民 {assumptions.residents.frequency} 次/月 ≈ 每 {assumptions.residents.frequency > 0 ? Math.round(30 / assumptions.residents.frequency) : "—"} 天 1 次 · 办公 {assumptions.workers.frequency} 次/月 ≈ 每 {assumptions.workers.frequency > 0 ? Math.round(30 / assumptions.workers.frequency) : "—"} 天 1 次</p>
        <label>每入住户人数假设<input aria-label="每户人数假设" type="number" min="0.1" step="0.1" value={assumptions.householdPeople} onChange={e=>{const n=Number(e.target.value);if(n>0)onChange({...store.profile,audiencePotential:{...assumptions,householdPeople:n}});}} className="ml-2 w-20 border-2 border-border bg-card"/></label>
        <p>默认校区8000人、小区500户、办公500人；默认月频次大学生 2.5、居民 1.2、办公 1.5（可按实际调整）；大学目标年龄比例95%均为待核对起始假设，不是搜索所得。小/中/大规模乘0.4/1/2。校园配送限制反映在可服务比例中，假期由年度季节模型处理，不重复扣减。商圈客流、其他及非目标年龄消费者不自动推算，采用后请人工校正。</p>
      </details>
      {potential&&<details className="brutal p-3 text-xs"><summary className="font-bold cursor-pointer">建议预览与敏感性（未采用不会修改现有占比）</summary>{(['students','residents','workers'] as const).map(k=><p key={k}>{BUCKETS.find(b=>b.key===k)?.label}：基准 {potential.ranges[k].base.toFixed(1)}% · 敏感性 {potential.ranges[k].low}–{potential.ranges[k].high}%</p>)}<p>未知规模按0.5–2倍、行为参数按0.75–1.25倍计算独立边界；不是统计置信区间，各范围不相加。</p><h4 className="font-bold">影响最大的主体</h4>{potential.rows.slice(0,10).map(r=><p key={r.id}>{r.name} · {r.known?'数值规模':'假设规模'} {Math.round(r.people)}人 · 目标年龄约{Math.round(r.youngPeople)}人 · 距离{r.distance.toFixed(2)}km · 相对需求{r.potential.toFixed(0)}</p>)}</details>}
      {!capacityMode && <button
        type="button"
        onClick={applyInfer}
        className="brutal-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-blue text-white"
      >
        <Sparkles className="w-3.5 h-3.5" /> 按周边主体生成客群建议
      </button>}
      {capacityMode && <p className="text-xs">容量模式：以下占比由配送范围内主体需求自动推导；修改人口、频次或可服务比例即可调整，月度分配另按季节变化。</p>}

      {inferred.basis.length > 0 && (
        <details className="brutal p-3 text-xs">
          <summary className="font-bold cursor-pointer">客群建议依据与提示（{inferred.basis.length} 条）</summary>
          <ul className="mt-2 space-y-0.5 text-[11px] text-muted-foreground">
            {inferred.basis.map((b) => (
              <li key={b}>· {b}</li>
            ))}
          </ul>
        </details>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
        {BUCKETS.map((b) => (
          <div key={b.key}>
            <label className="text-[11px] text-muted-foreground block mb-0.5">{b.label}（%）</label>
            {capacityMode ? <p className="font-mono">{audience[b.key].toFixed(1)}%</p> : <NumberField
              value={audience[b.key] || 0}
              onChange={(v) => setBucket(b.key, v)}
              max={100}
            />}
          </div>
        ))}
      </div>

      <div className="flex items-center justify-between gap-2 text-xs">
        <span className={`font-mono font-bold ${complete ? "text-lime" : "text-orange"}`}>合计 {total}%</span>
        <span className="text-muted-foreground">占比合计需为 100%</span>
      </div>

      {!capacityMode && <label className="flex items-center gap-2 text-xs text-foreground cursor-pointer">
        <input type="checkbox" checked={audience.confirmed} disabled={!complete} onChange={toggleConfirmed} className="accent-foreground disabled:cursor-not-allowed" />
        我已结合实际情况确认客群构成
      </label>}

      {!complete && (
        <div className="flex items-center gap-2 text-[11px] text-orange">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" /> 客群占比合计不是 100%，无法生成预测
        </div>
      )}
      {complete && audience.confirmed && (
        <div className="flex items-center gap-2 text-[11px] text-lime">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> 客群构成已确认
        </div>
      )}
    </div>
  );
}
