"use client";

import { GraduationCap, House, BriefcaseBusiness, ChevronDown, Sparkles } from 'lucide-react';
import type { MerchantStore, StoreProfile, AudienceBucket } from '../../lib/types';
import { canConfirmAudience, inferAudienceMix, normalizeAudience } from '../../lib/audience';
import { DEFAULT_AUDIENCE_POTENTIAL } from '../../lib/audience-potential';
import { capacityFlow } from '../../lib/demand-flow';
import { marketCapacity } from '../../lib/market-capacity';
import NumberField from './number-field';

const buckets: { key: AudienceBucket; label: string; color: string }[] = [
  { key: 'students', label: '大学生', color: '#2563eb' }, { key: 'residents', label: '居民', color: '#059669' },
  { key: 'workers', label: '上班族', color: '#d97706' }, { key: 'shoppers', label: '商圈', color: '#9333ea' }, { key: 'other', label: '其他', color: '#64748b' },
];
const kinds = [
  { key: 'students', name: '大学生', unit: '人 / 校区', icon: GraduationCap },
  { key: 'residents', name: '居民', unit: '入住户 / 小区', icon: House },
  { key: 'workers', name: '上班族', unit: '人 / 办公主体', icon: BriefcaseBusiness },
] as const;
const inputClass = 'min-w-0 w-full rounded-lg border border-border/20 bg-background px-3 py-2 text-sm tabular-nums outline-none focus:border-blue focus:ring-2 focus:ring-blue/20';

export default function AudienceMixEditor({ store, onChange }: { store: MerchantStore; onChange: (profile: StoreProfile) => void }) {
  const loc = store.locations.find(l => l.selected) ?? store.locations[0];
  const assumptions = store.profile.audiencePotential ?? DEFAULT_AUDIENCE_POTENTIAL;
  const capacityMode = store.profile.marketCapacity?.mode === 'capacity';
  const market = marketCapacity(store);
  const flow = capacityFlow(store);
  const audience = capacityMode ? flow.audience : store.profile.audience;
  const inferred = inferAudienceMix(loc, store.profile.category, store.deliveryDemand ?? undefined, assumptions);
  const total = buckets.reduce((n, b) => n + audience[b.key], 0);
  const complete = canConfirmAudience(audience);
  return <section className="space-y-5 text-foreground">
    <div className="rounded-2xl border border-border/15 bg-card p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-base font-bold">客群构成</h3><span className="rounded-full bg-blue/10 px-3 py-1 text-xs text-muted-foreground">{capacityMode ? '由范围内主体需求自动推导' : '手动客群情景'}</span></div>
      <div className="my-4 flex h-3 overflow-hidden rounded-full bg-muted" aria-label="客群需求占比">{buckets.map(b => <div key={b.key} style={{ width: `${audience[b.key]}%`, backgroundColor: b.color }} />)}</div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">{buckets.map(b => <div key={b.key} className="min-w-0"><div className="mb-1 flex items-center gap-2 text-xs text-muted-foreground"><span className="h-2 w-2 rounded-full" style={{ backgroundColor: b.color }} />{b.label}</div>{capacityMode ? <p className="text-2xl font-semibold tabular-nums">{audience[b.key].toFixed(1)}<span className="ml-1 text-xs font-normal text-muted-foreground">%</span></p> : <NumberField value={audience[b.key]} max={100} onChange={v => onChange({ ...store.profile, audience: normalizeAudience({ ...audience, [b.key]: v }) })} />}</div>)}</div>
      <div className="mt-4 flex flex-wrap justify-between gap-2 border-t border-border/10 pt-3 text-xs text-muted-foreground"><span>{capacityMode ? '调整下方人口、频次和可服务比例，结果自动更新。' : '占比合计需为100%。'}</span><span className="tabular-nums">合计 {total.toFixed(1)}%</span></div>
      {!complete && <p role="status" className="mt-2 text-xs text-orange">{capacityMode ? '暂无有效需求，请核对主体和参数。' : '客群占比合计需为100%。'}</p>}
      {!capacityMode && <div className="mt-3 flex flex-wrap items-center gap-3 text-xs"><button type="button" className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-blue px-3 py-2 font-semibold text-white" onClick={() => onChange({ ...store.profile, audience: { ...inferred.audience, confirmed: false } })}><Sparkles className="h-4 w-4" />按主体生成建议</button><label className="flex items-center gap-2"><input type="checkbox" checked={audience.confirmed} disabled={!complete} onChange={e => onChange({ ...store.profile, audience: { ...audience, confirmed: e.target.checked } })} />确认客群构成</label></div>}
    </div>

    <div><div className="mb-3"><h3 className="text-sm font-bold">需求参数 <span className="ml-2 text-xs font-normal text-muted-foreground">{store.profile.category || '当前品类'}</span></h3><p className="mt-1 text-xs leading-5 text-muted-foreground">情景假设，不是已核实人口；月购买频次以30天营业为基准。</p></div>
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">{kinds.map(({ key: kind, name, unit, icon: Icon }) => <div key={kind} className="min-w-0 rounded-xl border border-border/15 bg-card p-4">
        <div className="mb-4 flex items-center gap-3"><span className="rounded-lg bg-muted p-2"><Icon className="h-5 w-5" /></span><div><h4 className="text-sm font-semibold">{name}</h4><p className="text-xs text-muted-foreground">{unit}</p></div></div>
        <div className="grid grid-cols-2 gap-3">{(['size', 'youngShare', 'frequency', 'reachable'] as const).map(key => {
          const percent = key === 'youngShare' || key === 'reachable';
          const label = { size: '未知规模假设', youngShare: '目标年龄比例', frequency: '品类月频次', reachable: '可服务比例' }[key];
          return <label key={key} className="min-w-0 text-xs text-muted-foreground"><span className="mb-1.5 block">{label} · {percent ? '%' : key === 'frequency' ? '次/月' : kind === 'residents' ? '户' : '人'}</span><input aria-label={`${kind}-${key}`} type="number" min={key === 'size' ? 1 : 0} max={percent ? 100 : undefined} step={key === 'size' ? 100 : percent ? 1 : .1} value={percent ? Number((assumptions[kind][key] * 100).toFixed(6)) : assumptions[kind][key]} className={inputClass} onChange={e => {
            const n = Number(e.target.value), value = percent ? n / 100 : n;
            if (!Number.isFinite(value) || value < 0 || key === 'size' && value <= 0 || percent && value > 1) return;
            onChange({ ...store.profile, audiencePotential: { ...assumptions, [kind]: { ...assumptions[kind], [key]: value } } });
          }} /></label>;
        })}</div>
        <p className="mt-3 text-xs text-muted-foreground">{assumptions[kind].frequency > 0 ? `约每 ${Math.round(30 / assumptions[kind].frequency)} 天购买一次该品类` : '当前频次为0，不产生需求'}</p>
        {kind === 'residents' && <label className="mt-3 flex items-center justify-between gap-3 border-t border-border/10 pt-3 text-xs text-muted-foreground">每入住户人数<input aria-label="每户人数假设" type="number" min="0.1" step="0.1" className={`${inputClass} max-w-24`} value={assumptions.householdPeople} onChange={e => { const n = Number(e.target.value); if (Number.isFinite(n) && n > 0) onChange({ ...store.profile, audiencePotential: { ...assumptions, householdPeople: n } }); }} /></label>}
      </div>)}</div>
    </div>

    {!!market.campuses.length && <details className="rounded-xl border border-border/15 bg-card p-4" open><summary className="cursor-pointer text-sm font-semibold">校园覆盖核对 <span className="ml-2 text-xs font-normal text-muted-foreground">{market.campuses.length} 个已识别校园</span></summary><div className="mt-3 divide-y divide-border/10">{market.campuses.map(c => <div key={c.name} className="flex flex-wrap items-center justify-between gap-2 py-3 text-xs"><div className="min-w-0"><p className="font-medium">{c.name}</p><p className="mt-1 text-muted-foreground">{c.entrance}</p></div><div className="flex items-center gap-3"><span className="tabular-nums">骑行 {c.distance.toFixed(2)}km</span><span className={`rounded-full px-2 py-1 ${c.status === '已纳入' ? 'bg-lime/10 text-lime' : 'bg-orange/10 text-orange'}`}>{c.status}</span></div></div>)}</div><p className="mt-2 text-xs leading-5 text-muted-foreground">按校门／取餐点骑行距离与配送上限核对。校区POI只是暂用点；路线缺失时距离为估算，不代表已核实可配送。</p></details>}

    <details className="rounded-xl border border-border/15 bg-card p-4"><summary className="flex cursor-pointer items-center gap-2 text-sm font-semibold"><ChevronDown className="h-4 w-4" />主体贡献与计算依据</summary><div className="mt-4 space-y-4 text-xs">
      <div className="divide-y divide-border/10">{market.rows.slice(0, 5).map(r => <div key={r.id} className="flex items-center justify-between gap-3 py-3"><div className="min-w-0"><p className="break-words font-medium">{r.name}</p><p className="mt-1 text-muted-foreground">{r.known ? '数值规模' : '假设规模'} · {Math.round(r.people).toLocaleString()}人 · {r.distance.toFixed(2)}km</p></div><span className="shrink-0 tabular-nums">{Math.round(r.potential).toLocaleString()} 次/月</span></div>)}</div>
      <p className="leading-6 text-muted-foreground">人数 × 目标年龄比例 × 品类频次 × 可服务比例 × 距离衰减。真实数值优先；小／中／大规模按0.4／1／2折算。假期由季节模型处理，不重复扣减；商圈与其他客流缺少数据时不外推。</p>
      <details><summary className="cursor-pointer font-medium">资料提醒 · {market.warnings.length}条</summary><ul className="mt-2 space-y-2 leading-5 text-muted-foreground">{market.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul></details>
    </div></details>
  </section>;
}
