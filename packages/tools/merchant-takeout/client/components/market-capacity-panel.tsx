"use client";

import type { MerchantStore } from '../../lib/types';
import { capacityReviewKey, forecastBlockers, marketCapacity } from '../../lib/market-capacity';
import { comparableEvidence } from '../../lib/forecast-evidence';

export default function MarketCapacityPanel({ store, onChange }: { store: MerchantStore; onChange: (store: MerchantStore) => void }) {
  const config = store.profile.marketCapacity ?? { mode: 'competitor' as const, shareLow: null, shareBase: null, shareHigh: null, confirmed: false };
  const capacity = marketCapacity(store);
  const evidence = comparableEvidence(store);
  const update = (patch: Partial<typeof config>) => onChange({ ...store, profile: { ...store.profile, marketCapacity: { ...config, ...patch } } });
  const valid = config.shareLow !== null && config.shareBase !== null && config.shareHigh !== null && config.shareLow <= config.shareBase && config.shareBase <= config.shareHigh;
  const confirmed = config.confirmed && config.reviewedKey === capacityReviewKey(store);
  return <section className="brutal space-y-3 bg-blue-soft p-4 text-sm">
    <h4 className="font-bold">预测依据 · 市场容量与竞店参考</h4>
    <label className="block">销量推演模式<select className="ml-2 border-2 border-border bg-white p-2 text-black" value={config.mode} onChange={e => update({ mode: e.target.value as 'capacity' | 'competitor', confirmed: false })}><option value="competitor">竞店参考模式（原规则）</option><option value="capacity">市场容量模式（按有效规模推演）</option></select></label>
    <p className="text-xs">竞店基准参考：{evidence.baseline} 单/月，{evidence.included.length} 家样本。容量模式中只作旁侧校验，不相加、不平均、不按竞店销量封顶。</p>
    {config.mode === 'capacity' && <>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="border-2 border-border bg-white p-3 text-black"><p className="text-xs">区域目标客群月需求（情景）</p><strong className="text-2xl">{Math.round(capacity.total).toLocaleString()}</strong><p className="text-xs">有效主体 {capacity.rows.length} 个；其中 {capacity.unknown} 个是假设规模</p></div>
        <div className="border-2 border-border bg-white p-3 text-black"><p className="text-xs">本店成熟期月单（季节/爬坡前）</p><strong className="text-2xl">{config.shareBase === null ? '待填份额' : Math.round(capacity.baseline).toLocaleString()}</strong><p className="text-xs">未扣产能上限，价格系数在年度公式另计</p></div>
        <div className="border-2 border-border bg-white p-3 text-black"><p className="text-xs">三档情景范围（非置信区间）</p><strong>{Math.round(capacity.conservative).toLocaleString()}–{Math.round(capacity.optimistic).toLocaleString()}</strong><p className="text-xs">未知规模0.5–2倍、行为参数0.75–1.25倍的敏感性，再乘对应本店份额</p></div>
      </div>
      <p className="text-xs">公式：人数（居民户数×每户人数）×目标年龄比例×品类月频次×可服务比例×距离衰减×本店获取份额。请先在客群假设里核对频次和规模；不是大学/小区POI数量乘固定订单。</p>
      <div className="grid grid-cols-3 gap-3">{(['shareLow', 'shareBase', 'shareHigh'] as const).map((key, i) => <label key={key} className="text-xs">{['保守', '基准', '较好'][i]}本店获取份额（%）<input aria-label={`${key}-percent`} className="mt-1 w-full border-2 border-border bg-white p-2 text-black" type="number" min="0" max="100" step="0.1" placeholder="需自行填写" value={config[key] === null ? '' : Number((config[key]! * 100).toFixed(6))} onChange={e => { const n = e.target.value === '' ? null : Number(e.target.value) / 100; if (n === null || Number.isFinite(n) && n >= 0 && n <= 1) update({ [key]: n, confirmed: false }); }} /></label>)}</div>
      <p className="text-xs">这里是“区域品类需求中本店能获得多少”，不是原来的“相对竞店销量50%”。无默认值，0%允许表示零获取；三档须从小到大。容量模式的品类频次应对应所选营业时段，不额外乘时段1.1；推广净增未经验证暂记0。</p>
      <details><summary className="cursor-pointer font-bold">有效主体及假设来源（请核对重复人口）</summary><div className="max-h-72 overflow-auto">{capacity.rows.map(r => <p key={r.id} className="border-b border-border py-1 text-xs">{r.name} · {r.known ? '已填数值规模（仍需核对来源）' : '默认/相对假设规模'} · {Math.round(r.people)} 人 · {r.distance.toFixed(2)}km · 月需求 {Math.round(r.potential)}</p>)}</div></details>
      <p className="text-xs font-bold">学院、宿舍、教学楼不应各自重复计整校人口。不能明确归属的点须先在第2关归组/禁用；小区分期也应核对是否重复整小区户数。商圈/其他客流不自动外推。</p>
      <label className="flex items-start gap-2"><input type="checkbox" checked={confirmed} disabled={!valid || !capacity.rows.length} onChange={e => update({ confirmed: e.target.checked, reviewedKey: capacityReviewKey(store) })} />我已核对主体独立性、规模来源、当前营业时段对应的品类频次及三档本店份额，接受假设驱动的情景结果。</label>
      {!valid && <p className="text-xs text-orange-800">请填写三档递增份额后确认。未填写时只展示区域需求，不生成本店预测。</p>}
      {forecastBlockers(store).map(x => <p key={x} className="text-xs text-orange-800">{x}</p>)}
    </>}
  </section>;
}
