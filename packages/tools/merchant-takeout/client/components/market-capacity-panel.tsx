"use client";

import { useRef, useState, type Dispatch, type SetStateAction } from 'react';
import type { MerchantStore } from '../../lib/types';
import type { CapacityAdvice } from '../../lib/capacity-advice';
import { adoptCapacityShares, capacityReviewKey, forecastBlockers, marketCapacity } from '../../lib/market-capacity';
import { comparableEvidence } from '../../lib/forecast-evidence';
import { forecastEvidenceKey } from '../../lib/forecast-utils';
import { BASE } from '../../../client/base';
import { merchantErrorMessage, useMerchantApi } from './api';
import { DEFAULT_FORECAST_ASSUMPTIONS } from '../../lib/forecast-evidence';
import { operatingDays } from '../../lib/demand-flow';
import MarketReviewPanel from './market-review-panel';

export default function MarketCapacityPanel({ store, onChange, onFlushSave }: { store: MerchantStore; onChange: Dispatch<SetStateAction<MerchantStore>>; onFlushSave?: () => Promise<MerchantStore | undefined> }) {
  const api = useMerchantApi();
  const [suggestion, setSuggestion] = useState<{ advice: CapacityAdvice; evidenceKey: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const currentKey = forecastEvidenceKey(store);
  const keyRef = useRef(currentKey);
  keyRef.current = currentKey;
  const requestRef = useRef(false);
  const config = store.profile.marketCapacity ?? { mode: 'competitor' as const, shareLow: null, shareBase: null, shareHigh: null, confirmed: false };
  const capacity = marketCapacity(store);
  const evidence = comparableEvidence(store);
   const update = (patch: Partial<typeof config>) => onChange({ ...store,
     ...(patch.mode === 'capacity' && store.deliveryDemand ? { deliveryDemand: { ...store.deliveryDemand, analyzedAt: null, distanceMix: { ...store.deliveryDemand.distanceMix, confirmed: false } } } : {}),
     profile: { ...store.profile, marketCapacity: { ...config, ...patch } } });
  const valid = config.shareLow !== null && config.shareBase !== null && config.shareHigh !== null && config.shareLow <= config.shareBase && config.shareBase <= config.shareHigh;
  const confirmed = config.confirmed && config.reviewedKey === capacityReviewKey(store);
  const suggestionStale = !!suggestion && suggestion.evidenceKey !== currentKey;
  async function estimate() {
    if (requestRef.current) return;
    requestRef.current = true; setBusy(true); setError(''); setSuggestion(null);
    const requestedKey = currentKey;
    try {
      if (!onFlushSave) throw new Error('请从店铺工作台打开估算。');
      const saved = await onFlushSave();
      if (!saved) throw new Error('当前编辑保存失败，请保存成功后再估算。');
      if (forecastEvidenceKey(saved) !== requestedKey || keyRef.current !== requestedKey) throw new Error('保存期间资料变化，请重新估算。');
      const response = await api(`${BASE}/api/tools/merchant-takeout/capacity-advice`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ storeId: saved.id, evidenceKey: requestedKey }) });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.error || 'AI估算失败');
      if (keyRef.current !== requestedKey || data.evidenceKey !== requestedKey) throw new Error('估算期间资料或份额被修改，旧建议不予采用，请重新估算。');
      setSuggestion({ advice: data.advice, evidenceKey: requestedKey });
    } catch (e) { setError(merchantErrorMessage(e, 'AI估算失败，原参数未修改。') ?? ''); }
    finally { requestRef.current = false; setBusy(false); }
  }
  function adopt() {
    if (!suggestion || suggestionStale) return;
    onChange(current => adoptCapacityShares(current, suggestion.evidenceKey, suggestion.advice.shares));
    setSuggestion(null);
  }
  return <section className="brutal space-y-3 bg-blue-soft p-4 text-sm">
    <h4 className="font-bold">市场容量推演 · 周边经营参照</h4>
    {config.mode !== 'capacity' && <div className="space-y-2"><p>该店保留的是旧规则配置。新预测统一使用市场容量，请先核对区域需求，再估算并确认本店份额；旧销量不会自动改写。</p><button type="button" className="brutal-btn bg-white px-3 py-2 font-bold text-black" onClick={() => update({ mode: 'capacity', confirmed: false })}>开始市场容量估算</button></div>}
    <p className="text-xs">周边经营参照：{evidence.baseline} 单/月，{evidence.included.length} 家样本。仅作校验及AI份额估算依据，不相加、不平均、不按竞店销量封顶。</p>
    {config.mode === 'capacity' && <>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="border-2 border-border bg-white p-3 text-black"><p className="text-xs">区域目标客群月需求（情景）</p><strong className="text-2xl">{Math.round(capacity.total).toLocaleString()}</strong><p className="text-xs">有效主体 {capacity.rows.length} 个；其中 {capacity.unknown} 个是假设规模</p></div>
        <div className="border-2 border-border bg-white p-3 text-black"><p className="text-xs">本店成熟期月单（季节/爬坡前）</p><strong className="text-2xl">{config.shareBase === null ? '待填份额' : Math.round(capacity.baseline * operatingDays(store) / 30).toLocaleString()}</strong><p className="text-xs">按{operatingDays(store)}天营业，未扣产能上限，价格系数另计</p></div>
        <div className="border-2 border-border bg-white p-3 text-black"><p className="text-xs">获取份额情景（30天基准）</p><strong>{Math.round(capacity.conservative).toLocaleString()}–{Math.round(capacity.optimistic).toLocaleString()}</strong><p className="text-xs">固定同一需求，只改变三档本店份额</p></div>
      </div>
      <p className="text-xs">公式：人数（居民户数×每户人数）×目标年龄比例×品类月频次×可服务比例×距离衰减×本店获取份额。此处为30天营业基准，年度预测再按有效营业天数/30折算。客群及主体分配由同一需求自动推导。</p>
      <button type="button" disabled={busy || capacity.total <= 0} className="brutal-btn bg-blue px-3 py-2 font-bold text-white disabled:opacity-50" onClick={() => void estimate()}>{busy ? '正在估算，请稍候…' : 'AI 估算本店获取份额'}</button>
      <p className="text-xs">预览依据后点击「采用份额并确认」，即可生成年度预测，无需重复勾选。份额尚未由真实经营订单校准。</p>
      <details className="text-xs"><summary className="cursor-pointer font-semibold">人口压力测试与同口径参照</summary><div className="mt-2 space-y-2"><p>同为1%获取份额：约 {Math.round(capacity.total * .01 * operatingDays(store) / 30).toLocaleString()} 单/月（季节／爬坡前）。比较店铺时先统一份额，避免获客假设改变排名。</p><p>同时改变未知规模0.5–2倍、行为参数0.75–1.25倍及获取份额，极端边界约 {Math.round(capacity.stressLow)}–{Math.round(capacity.stressHigh)} 单／30天；不是主预测区间或统计置信区间。</p><p>数值规模主体 {capacity.rows.length - capacity.unknown}/{capacity.rows.length}；搜索{store.deliveryDemand?.poiSearch?.complete ? '已完成（不代表已核实人口）' : '非全量或完整性未知'}。</p></div></details>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {suggestion && <div className="space-y-3 border-2 border-border bg-white p-3 text-black">
        <h5 className="font-bold">AI 成熟期份额建议（非实测）</h5>
        <div className="overflow-auto"><table className="w-full text-left text-xs"><thead><tr><th>情景</th><th>获取份额</th><th>成熟期单/月</th><th>单/营业日</th></tr></thead><tbody>{(['low', 'base', 'high'] as const).map((key, i) => <tr key={key}><th className="py-2">{['保守', '基准', '较好'][i]}</th><td>{(suggestion.advice.shares[key] * 100).toFixed(4)}%</td><td>{suggestion.advice.orders[key].toLocaleString()}</td><td>{(suggestion.advice.orders[key] / (store.profile.forecastAssumptions ?? DEFAULT_FORECAST_ASSUMPTIONS).operatingDays).toFixed(1)}</td></tr>)}</tbody></table></div>
        <p className="text-xs">区域需求基准：{Math.round(suggestion.advice.demand).toLocaleString()} 单/月；月单 = 份额 × 区域需求。{suggestion.advice.competitorCalibrated ? '竞店辅助校准：依赖竞店资料，不是独立市场验证。' : 'AI未标注竞店辅助校准，仍是待核对情景。'}</p>
        {suggestion.advice.overCapacity && <p className="text-xs text-red-700">建议订单超过已填月产能 {suggestion.advice.monthlyCapacity} 单；建议未被暗中截断，年度推演会按产能封顶。</p>}
        <p className="text-xs">当前 {capacity.unknown}/{capacity.rows.length} 个主体使用假设规模，先检查学院/楼栋和小区分期是否重复；人口假设越多，建议越不确定。</p>
        {([['basis', '依据'], ['limitations', '限制'], ['missing', '缺失资料']] as const).map(([key, label]) => <div key={key} className="text-xs"><strong>{label}</strong><ul className="list-disc pl-4">{suggestion.advice[key].map((text, i) => <li key={i}>{text}</li>)}</ul></div>)}
        {suggestionStale && <p role="status" className="text-xs text-red-700">资料或手工份额已变化，此建议过期，请重新估算。</p>}
        <button type="button" disabled={suggestionStale || busy} className="brutal-btn bg-white px-3 py-2 font-bold text-black disabled:opacity-40" onClick={adopt}>采用份额并确认</button>
      </div>}
      <div className="grid grid-cols-3 gap-3">{(['shareLow', 'shareBase', 'shareHigh'] as const).map((key, i) => <label key={key} className="text-xs">{['保守', '基准', '较好'][i]}本店获取份额（%）<input aria-label={`${key}-percent`} className="mt-1 w-full border-2 border-border bg-white p-2 text-black" type="number" min="0" max="100" step="0.1" placeholder="需自行填写" value={config[key] === null ? '' : Number((config[key]! * 100).toFixed(6))} onChange={e => { const n = e.target.value === '' ? null : Number(e.target.value) / 100; if (n === null || Number.isFinite(n) && n >= 0 && n <= 1) update({ [key]: n, confirmed: false }); }} /></label>)}</div>
      <p className="text-xs">这里是“区域品类需求中本店能获得多少”，不是原来的“相对竞店销量50%”。无默认值，0%允许表示零获取；三档须从小到大。容量模式的品类频次应对应所选营业时段，不额外乘时段1.1；推广净增未经验证暂记0。</p>
      <details><summary className="cursor-pointer font-bold">有效主体及假设来源（请核对重复人口）</summary><div className="max-h-72 overflow-auto">{capacity.rows.map(r => <p key={r.id} className="border-b border-border py-1 text-xs">{r.name} · {r.known ? '已填数值规模（仍需核对来源）' : '默认/相对假设规模'} · {Math.round(r.people)} 人 · {r.distance.toFixed(2)}km · 月需求 {Math.round(r.potential)}</p>)}</div></details>
      <p className="text-xs font-bold">学院、宿舍、教学楼不应各自重复计整校人口。不能明确归属的点须先在第2关归组/禁用；小区分期也应核对是否重复整小区户数。商圈/其他客流不自动外推。</p>
      {confirmed ? <p role="status" className="text-xs font-semibold text-lime">份额已确认，可生成年度预测。修改份额、主体或需求参数后需重新确认。</p> : <label className="flex items-start gap-2"><input type="checkbox" checked={false} disabled={!valid || !capacity.rows.length} onChange={e => update({ confirmed: e.target.checked, reviewedKey: capacityReviewKey(store) })} />确认手动份额与当前需求假设，允许生成预测。</label>}
      {!valid && <p className="text-xs text-orange-800">请填写三档递增份额后确认。未填写时只展示区域需求，不生成本店预测。</p>}
      {forecastBlockers(store).map(x => <p key={x} className="text-xs text-orange-800">{x}</p>)}
      <MarketReviewPanel store={store} onChange={onChange} />
    </>}
  </section>;
}
