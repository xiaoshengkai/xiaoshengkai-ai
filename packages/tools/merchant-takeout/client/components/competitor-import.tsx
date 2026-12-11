"use client";

import { useEffect, useRef, useState } from 'react';
import { Camera, Loader2, X } from 'lucide-react';
import type { Competitor } from '../../lib/types';
import { sampleProductSchema, competitorSampleSchema } from '../../lib/competitor-sample';
import { applyCompetitorDrafts, competitorNameKey, groupCompetitorDrafts, mergeCompetitorMenu, sampleUid, validateSampleFiles, type ImportSelection, type SampleProduct } from '../../lib/competitor-import';
import { BASE } from '../../../client/base';
import { useMerchantApi } from './api';

type Picture = { id: string; file: File; url: string; status: 'pending' | 'running' | 'success' | 'error'; error?: string; images: string[] };
type MenuRow = { product: SampleProduct; variants: SampleProduct[]; selected: boolean; conflict: boolean; resolved: boolean };
const input = 'w-full min-w-0 border-2 border-border bg-white px-2 py-1.5 text-sm text-black';
const button = 'brutal-btn bg-white px-3 py-2 text-sm font-bold text-black disabled:opacity-40';
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

export default function CompetitorImport({ storeId, competitors, competitor, onCommit, onDirty, onCancel }: {
  storeId: string; competitors: Competitor[]; competitor?: Competitor;
  onCommit: (next: Competitor[]) => Promise<void>; onDirty: (dirty: boolean) => void; onCancel: () => void;
}) {
  const api = useMerchantApi();
  const mode = competitor ? 'menu' : 'list';
  const [pictures, setPictures] = useState<Picture[]>([]);
  const [rows, setRows] = useState<ImportSelection[]>([]);
  const [menu, setMenu] = useState<MenuRow[]>([]);
  const [platform, setPlatform] = useState('淘宝闪购');
  const [date, setDate] = useState(today);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [reviewed, setReviewed] = useState(false);
  const [progress, setProgress] = useState('');
  const running = useRef(false);
  const urls = useRef(new Set<string>());
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; urls.current.forEach(url => URL.revokeObjectURL(url)); }; }, []);
  useEffect(() => onDirty(pictures.length > 0 || rows.length > 0 || menu.length > 0), [pictures.length, rows.length, menu.length, onDirty]);
  const dirty = () => setReviewed(false);

  function addFiles(files: FileList | null) {
    if (!files?.length || busy || saving) return;
    if (rows.length || menu.length) { setError('已有核对草稿，请先提交或取消本批，再添加图片；失败图片可直接重试。'); return; }
    const next = [...pictures.map(p => p.file), ...files];
    const validation = validateSampleFiles(next);
    if (validation) { setError(validation); return; }
    setError(''); dirty();
    const added = [...files].map(file => { const url = URL.createObjectURL(file); urls.current.add(url); return { id: sampleUid(), file, url, status: 'pending' as const, images: [] }; });
    setPictures(prev => [...prev, ...added]);
  }

  async function recognize(retry = false) {
    if (running.current || busy || saving) return;
    const queue = pictures.filter(p => retry ? p.status === 'error' : p.status === 'pending');
    if (!queue.length) return;
    running.current = true;
    setBusy(true); setError(''); dirty();
    for (const [i, picture] of queue.entries()) {
      if (!alive.current) break;
      setProgress(`正在识别第 ${i + 1}/${queue.length} 张截图，竞店资料尚未修改。`);
      setPictures(prev => prev.map(p => p.id === picture.id ? { ...p, status: 'running', error: undefined } : p));
      try {
        const form = new FormData();
        form.set('storeId', storeId); form.set('mode', mode); form.set('images', picture.file);
        if (competitor) form.set('competitorId', competitor.id);
        const response = await api(`${BASE}/api/tools/merchant-takeout/competitor-sample`, { method: 'POST', body: form });
        const data = await response.json();
        if (!response.ok || !data.ok) throw new Error(data.error || '识别失败，请重试该图片。');
        if (!alive.current) break;
        const images: string[] = data.images;
        if (mode === 'list') {
          const groups = groupCompetitorDrafts(data.drafts.map((draft: unknown) => ({ draft: competitorSampleSchema.parse(draft), images })));
          if (!groups.length) throw new Error('这张图没有识别到店铺，请确认上传的是店铺列表。');
          setRows(prev => {
            const result = [...prev];
            for (const group of groups) {
              const index = result.findIndex(r => competitorNameKey(r.draft.name) === competitorNameKey(group.draft.name));
              const existing = index >= 0 ? result[index] : undefined;
              if (existing) {
                const combined = groupCompetitorDrafts([...existing.variants, ...group.variants])[0];
                result[index] = { ...existing, images: combined.images, variants: combined.variants, conflict: existing.conflict || combined.conflict, resolved: combined.conflict ? false : existing.resolved };
              } else {
                const target = competitors.find(c => competitorNameKey(c.name) === competitorNameKey(group.draft.name) && (!c.sample || c.sample.platform === platform));
                result.push({ ...group, target: target?.id ?? '', selected: !target, resolved: !group.conflict });
              }
            }
            return result;
          });
        } else {
          const products: SampleProduct[] = data.products.map((p: unknown) => sampleProductSchema.parse(p));
          if (!products.length) throw new Error('这张图没有识别到商品，请确认上传的是菜单。');
          setMenu(prev => {
            const result = [...prev];
            for (const product of products) {
              const index = result.findIndex(r => competitorNameKey(r.product.name) === competitorNameKey(product.name));
              if (index < 0) result.push({ product, variants: [product], selected: true, conflict: false, resolved: true });
              else {
                const existing = result[index];
                const conflict = JSON.stringify(existing.variants[0]) !== JSON.stringify(product);
                result[index] = { ...existing, variants: [...existing.variants, product], conflict: existing.conflict || conflict, resolved: conflict ? false : existing.resolved };
              }
            }
            return result;
          });
        }
        setPictures(prev => prev.map(p => p.id === picture.id ? { ...p, status: 'success', images } : p));
      } catch (e) {
        if (alive.current) setPictures(prev => prev.map(p => p.id === picture.id ? { ...p, status: 'error', error: e instanceof Error ? e.message : '识别失败' } : p));
      }
    }
    running.current = false;
    if (alive.current) { setBusy(false); setProgress(''); }
  }

  const patchRow = (index: number, patch: Partial<ImportSelection>) => { dirty(); setRows(prev => prev.map((r, i) => i === index ? { ...r, ...patch } : r)); };
  const patchMenu = (index: number, patch: Partial<MenuRow>) => { dirty(); setMenu(prev => prev.map((r, i) => i === index ? { ...r, ...patch } : r)); };
  const selected = mode === 'list' ? rows.filter(r => r.selected) : menu.filter(r => r.selected);
  const unresolved = selected.some(r => r.conflict && !r.resolved);
  const failed = pictures.filter(p => p.status === 'error');
  const success = pictures.filter(p => p.status === 'success').length;

  async function submit() {
    if (!reviewed || !selected.length || unresolved || busy || saving) return;
    setSaving(true); setError('');
    try {
      let next: Competitor[];
      if (competitor) {
        const current = competitors.find(c => c.id === competitor.id);
        if (!current) throw new Error('目标竞店不存在，请重新选择。');
        const products = menu.filter(r => r.selected).map(r => r.product);
        const result = mergeCompetitorMenu(current, products, pictures.flatMap(p => p.images), platform, date, menu.flatMap(r => r.variants));
        next = competitors.map(c => c.id === current.id ? result : c);
      } else next = applyCompetitorDrafts(competitors, rows, platform, date);
      await onCommit(next);
    } catch (e) { setError(`${e instanceof Error ? e.message : '保存失败'} 核对结果已保留，请重试保存。`); }
    finally { if (alive.current) setSaving(false); }
  }

  return <div className="space-y-4">
    <p className="border-2 border-border bg-blue-soft p-3 text-sm">{competitor ? `正在为「${competitor.name}」补充菜单。请只上传这家店的菜单或商品截图，可上传多张；不会覆盖店铺月售。` : '上传外卖平台的店铺搜索列表截图，可包含多家竞店；支持多张滚动截图。请尽量保留店名、月售和分店名称。'}</p>
    <fieldset disabled={busy || saving} className="space-y-3">
      <div className="grid grid-cols-2 gap-3"><label className="text-xs">采样平台（本批应来自同一平台）<input className={input} value={platform} maxLength={80} disabled={rows.length > 0 || menu.length > 0} onChange={e => { setPlatform(e.target.value); dirty(); }} /></label><label className="text-xs">采样日期<input className={input} type="date" value={date} onChange={e => { setDate(e.target.value); dirty(); }} /></label></div>
      <label onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); addFiles(e.dataTransfer.files); }} className="block cursor-pointer border-2 border-dashed border-border bg-yellow-soft p-5 text-center focus-within:ring-2 focus-within:ring-foreground">
        <Camera className="mx-auto mb-2 h-6 w-6" /><span className="font-bold">点击或拖拽添加多张截图</span>
        <span className="mt-1 block text-xs">每批最多 12 张，单张 ≤8MB，合计 ≤24MB。选好后再点击识别。</span>
        <input aria-label="添加采样截图" type="file" accept="image/png,image/jpeg,image/webp" multiple className="sr-only" onChange={e => { addFiles(e.target.files); e.target.value = ''; }} />
      </label>
      <p className="text-xs">已选 {pictures.length}/12 张，共 {(pictures.reduce((n, p) => n + p.file.size, 0) / 1024 / 1024).toFixed(1)}/24MB。</p>
      <div className="grid grid-cols-3 gap-3 sm:grid-cols-6">{pictures.map(p => <div key={p.id} className="relative min-w-0 border-2 border-border bg-white p-1 text-black">
        <img src={p.url} alt={p.file.name} className="h-20 w-full object-contain" /><p className="truncate text-[10px]">{p.file.name}</p>
        <p className={`text-xs ${p.status === 'error' ? 'text-red-700' : ''}`}>{({ pending: '待识别', running: '识别中…', success: '已识别', error: '失败' })[p.status]}</p>
        {p.error && <p className="break-words text-[10px] text-red-700">{p.error}</p>}
        {p.status === 'pending' && <button type="button" aria-label={`移除 ${p.file.name}`} className="absolute right-0 top-0 bg-white p-1" onClick={() => { URL.revokeObjectURL(p.url); urls.current.delete(p.url); setPictures(prev => prev.filter(x => x.id !== p.id)); }}><X className="h-4 w-4" /></button>}
      </div>)}</div>
      <div className="flex flex-wrap gap-2"><button type="button" className={button} disabled={!pictures.some(p => p.status === 'pending')} onClick={() => void recognize()}>{busy && <Loader2 className="mr-1 inline h-4 w-4 animate-spin" />}识别全部截图</button>
        {failed.length > 0 && <button type="button" className={button} onClick={() => void recognize(true)}>重试失败的 {failed.length} 张</button>}</div>
    </fieldset>
    {progress && <p role="status" className="text-sm">{progress}</p>}
    {success > 0 && <p role="status" className="text-xs">已识别 {success} 张，{failed.length} 张失败。成功结果已保留，可重试失败图片或先核对已有结果。</p>}
    {error && <p role="alert" className="border-2 border-red-600 bg-white p-3 text-sm text-red-700">{error}</p>}
    {(rows.length > 0 || menu.length > 0) && <fieldset disabled={busy || saving} className="space-y-4">
      <h4 className="font-bold">核对识别结果 · 确认前不会修改竞店资料</h4>
      <p className="text-xs text-muted-foreground">「900+」表示至少 900，保留为下限；截图未说明单/件时暂记未知。商品件数不等于店铺订单。缺少品类或距离可先建档，预测可用性另行检查。</p>
      {!competitor && rows.map((row, index) => <section key={index} className="space-y-3 border-2 border-border bg-white p-3 text-black">
        <div className="flex items-center gap-2"><input aria-label={`选择竞店 ${row.draft.name}`} type="checkbox" checked={row.selected} onChange={e => patchRow(index, { selected: e.target.checked })} /><strong className="flex-1">{row.draft.name}</strong><span className="text-xs">{row.variants.length} 份来源{row.target ? ' · 已存在，默认跳过' : ' · 新竞店'}</span></div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {(['name', 'category', 'orderText'] as const).map((key, i) => <label key={key} className="text-xs">{['店名（保留分店）', '品类', '月售原文'][i]}<input className={input} value={row.draft[key]} onChange={e => patchRow(index, { draft: { ...row.draft, [key]: e.target.value } })} /></label>)}
          {(['monthlyOrders', 'distance'] as const).map((key, i) => <label key={key} className="text-xs">{['月售数值', '距离 km'][i]}<input className={input} type="number" min="0" value={row.draft[key] ?? ''} placeholder="未知，可后补" onChange={e => patchRow(index, { draft: { ...row.draft, [key]: e.target.value === '' ? null : Number(e.target.value) } })} /></label>)}
          <label className="text-xs">入库方式<select className={input} value={row.target} onChange={e => patchRow(index, { target: e.target.value })}><option value="">新增竞店</option>{competitors.map(c => <option key={c.id} value={c.id}>更新：{c.name}</option>)}</select></label>
          <label className="text-xs">月售性质<select className={input} value={row.draft.orderKind} onChange={e => patchRow(index, { draft: { ...row.draft, orderKind: e.target.value as typeof row.draft.orderKind } })}><option value="unknown">未知</option><option value="exact">精确展示值</option><option value="lower-bound">下限（+）</option></select></label>
          <label className="text-xs">月售单位<select className={input} value={row.draft.orderUnit} onChange={e => patchRow(index, { draft: { ...row.draft, orderUnit: e.target.value as typeof row.draft.orderUnit } })}><option value="unknown">未说明</option><option value="orders">订单</option><option value="items">商品件数</option></select></label>
        </div>
        {row.conflict && <div className="space-y-2 border-l-4 border-orange-500 pl-2"><p className="text-xs">不同截图数据存在冲突，请选择来源或手动修改；系统不会自动取最大值。</p>
          {row.variants.map((v, i) => <button type="button" key={i} className={`${button} mr-2`} onClick={() => patchRow(index, { draft: structuredClone(v.draft), resolved: true })}>采用来源 {i + 1}：{v.draft.orderText || v.draft.monthlyOrders || '未知月售'} / {v.draft.distance ?? '?'}km</button>)}
          <label className="block text-xs"><input type="checkbox" checked={row.resolved} onChange={e => patchRow(index, { resolved: e.target.checked })} /> 已手动核对所有冲突</label></div>}
        <details className="text-xs"><summary className="cursor-pointer">查看来源截图与原始识别</summary><div className="flex gap-2 overflow-auto">{row.images.map(t => <a key={t} href={`${BASE}/m/${t}`} target="_blank" rel="noreferrer"><img src={`${BASE}/m/${t}`} alt="竞店列表来源截图" className="h-32" /></a>)}</div><pre className="overflow-auto whitespace-pre-wrap">{JSON.stringify(row.variants.map(v => v.draft), null, 2)}</pre></details>
      </section>)}
      {competitor && <><p className="text-xs">会员价、券后价可能有使用条件，请核对后采用；同名同规格商品会合并，名称请保留份量/套餐区别。</p>{menu.map((row, index) => <section key={index} className="space-y-2 border-2 border-border bg-white p-3 text-black">
        <label className="flex gap-2 font-bold"><input type="checkbox" checked={row.selected} onChange={e => patchMenu(index, { selected: e.target.checked })} /> 商品 {index + 1} · {row.variants.length} 份来源</label>
        <div className="grid grid-cols-2 gap-2">{(['name', 'priceText', 'salesText', 'note'] as const).map((key, i) => <label key={key} className="text-xs">{['商品名称与规格', '价格原文和条件', '销量原文', '备注'][i]}<input className={input} value={row.product[key]} onChange={e => patchMenu(index, { product: { ...row.product, [key]: e.target.value } })} /></label>)}
          {(['actualPrice', 'monthlySales'] as const).map((key, i) => <label key={key} className="text-xs">{['普适到手价（未知留空）', '商品月销量（非店铺订单）'][i]}<input type="number" min="0" className={input} value={row.product[key] ?? ''} onChange={e => patchMenu(index, { product: { ...row.product, [key]: e.target.value === '' ? null : Number(e.target.value) } })} /></label>)}</div>
        {row.conflict && <div className="space-y-2"><p className="text-xs text-orange-700">跨图商品资料不一致，请核对规格和价格。若实际为不同规格，可另存一行并补全名称。</p>{row.variants.map((v, i) => <div key={i} className="flex flex-wrap gap-2"><button type="button" className={button} onClick={() => patchMenu(index, { product: structuredClone(v), resolved: true })}>采用来源 {i + 1}：{v.name} / ¥{v.actualPrice ?? '?'}</button><button type="button" className={button} onClick={() => { dirty(); setMenu(prev => [...prev, { product: { ...v, name: `${v.name}（请补规格）` }, variants: [v], selected: true, conflict: false, resolved: true }]); }}>另存为不同规格</button></div>)}<label className="block text-xs"><input type="checkbox" checked={row.resolved} onChange={e => patchMenu(index, { resolved: e.target.checked })} /> 已核对冲突</label></div>}
      </section>)}</>}
      <div className="sticky bottom-0 space-y-3 border-2 border-border bg-yellow-soft p-3">
        <p className="text-sm">{competitor ? `将合并 ${selected.length} 个商品到「${competitor.name}」，不会覆盖店铺月售。` : `本次新增 ${rows.filter(r => r.selected && !r.target).length} 家、更新 ${rows.filter(r => r.selected && r.target).length} 家、跳过 ${rows.filter(r => !r.selected).length} 家。`}</p>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={reviewed} onChange={e => setReviewed(e.target.checked)} /> 已对照截图核对店名、月售/价格口径与冲突，确认提交以上修改</label>
        {unresolved && <p className="text-xs text-red-700">还有未核对冲突，处理后才能提交。</p>}
        <div className="flex gap-3"><button type="button" className={button} disabled={!reviewed || !selected.length || unresolved || !platform.trim() || !date} onClick={() => void submit()}>{saving ? '正在保存…' : '确认提交采样'}</button><button type="button" className={button} onClick={onCancel}>取消</button></div>
      </div>
    </fieldset>}
  </div>;
}
