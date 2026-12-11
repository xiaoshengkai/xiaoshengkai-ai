"use client";
import { useState } from "react";
import { Camera } from "lucide-react";
import type { Competitor } from "../../lib/types";
import { competitorSampleSchema, type CompetitorSample } from "../../lib/competitor-sample";
import { BASE } from "../../../client/base";
import { useMerchantApi } from "./api";

export default function CompetitorImport({ storeId, competitors, onChange }: { storeId: string; competitors: Competitor[]; onChange: (rows: Competitor[]) => void }) {
  const api = useMerchantApi();
  const [draft, setDraft] = useState<CompetitorSample | null>(null);
  const [observed, setObserved] = useState<CompetitorSample | null>(null);
  const [images, setImages] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [platform, setPlatform] = useState("淘宝闪购");
  const [date, setDate] = useState(()=>{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;});
  const [target, setTarget] = useState("");
  const [reviewed, setReviewed] = useState(false);
  const patch = (p: Partial<CompetitorSample>) => { setDraft(d => d ? { ...d, ...p } : d); setReviewed(false); };
  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    if (files.length > 6 || [...files].some(f => f.size > 8 * 1024 * 1024)) { setError("最多 6 张，每张不超过 8MB"); return; }
    setBusy(true); setError(""); setDraft(null); setReviewed(false);
    const form = new FormData(); form.set("storeId", storeId);
    [...files].forEach(f => form.append("images", f));
    try {
      const res = await api(`${BASE}/api/tools/merchant-takeout/competitor-sample`, { method: "POST", body: form });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || "识别失败");
      setDraft(data.draft); setObserved(data.draft); setImages(data.images); setTarget("");
    } catch (e) { setError(e instanceof Error ? e.message : "识别失败"); }
    finally { setBusy(false); }
  };
  const submit = () => {
    if (!draft || !observed || !reviewed || !draft.name.trim()) return;
    if (!competitorSampleSchema.safeParse(draft).success) {setError('数值或评分无效，请检查后提交');return;}
    const old = competitors.find(c => c.id === target);
    const row: Competitor = { id: old?.id ?? crypto.randomUUID(), name: draft.name, category: draft.category,
      distance: draft.distance ?? 0, monthlyOrders: draft.monthlyOrders ?? 0, avgTicket: draft.avgTicket ?? 0, rating: draft.rating ?? 0,
      activities: draft.activities, hours: draft.hours, note: draft.note,
      hotProducts: draft.hotProducts.map(p => ({ id: crypto.randomUUID(), name: p.name, actualPrice: p.actualPrice ?? 0, monthlySales: p.monthlySales ?? 0, note: [p.priceText, p.salesText, p.note].filter(Boolean).join("；") })),
      sample: { platform, sampledAt: date, images, observed, confirmed: draft } };
    onChange(old ? competitors.map(c => c.id === old.id ? row : c) : [...competitors, row]);
    setDraft(null); setObserved(null);
  };
  return <section className="brutal bg-yellow-soft p-3 space-y-3 text-xs">
    <div className="flex items-center gap-2 border-b-2 border-border pb-2">
      <span className="w-7 h-7 border-2 border-border bg-card flex items-center justify-center shrink-0">
        <Camera className="w-4 h-4" />
      </span>
      <div>
        <h4 className="font-bold text-foreground">截图采样</h4>
        <p className="text-[11px] text-muted-foreground">识别后可修改，确认才提交</p>
      </div>
    </div>
    <label className="block cursor-pointer border-2 border-dashed border-border bg-card p-4 text-center hover:bg-muted/40">
      <span className="font-bold text-foreground">上传同一家竞店的截图</span>
      <span className="block text-muted-foreground mt-0.5">1–6 张，每张 ≤8MB</span>
      <input aria-label="竞店截图" type="file" accept="image/png,image/jpeg,image/webp" multiple disabled={busy} onChange={e => void upload(e.target.files)} className="sr-only" />
    </label>
    {busy && <p role="status">正在识别截图，尚未修改竞店数据…</p>}
    {error && <p role="alert" className="text-orange">{error}</p>}
    {!draft && competitors.some(c=>c.sample) && <div className="flex flex-wrap gap-2">{competitors.filter(c=>c.sample).map(c=><button key={c.id} type="button" disabled={busy} className="brutal-btn px-2 py-1" onClick={()=>{
      setDraft(c.sample!.confirmed);setObserved(c.sample!.observed);setImages(c.sample!.images);setTarget(c.id);setPlatform(c.sample!.platform);setDate(c.sample!.sampledAt);setReviewed(false);
    }}>编辑采样：{c.name}</button>)}</div>}
    {draft && <div className="grid gap-3 md:grid-cols-2">
      <div className="flex gap-2 overflow-auto">{images.map(token => <a key={token} href={`${BASE}/m/${token}`} target="_blank" rel="noreferrer"><img src={`${BASE}/m/${token}`} alt="竞店来源截图，点击查看原图" className="max-h-96 max-w-64 border-2 border-border" /></a>)}</div>
      <div className="space-y-2">
        <div className="grid grid-cols-2 gap-2"><label>采样平台<input value={platform} onChange={e => {setPlatform(e.target.value);setReviewed(false);}} className="w-full border-2 border-border bg-card" /></label><label>采样日期<input type="date" value={date} onChange={e => {setDate(e.target.value);setReviewed(false);}} className="w-full border-2 border-border bg-card" /></label></div>
        {([['name','店名'],['category','品类'],['orderText','月售原文'],['hours','营业时间'],['activities','活动'],['note','备注']] as const).map(([key,label]) => <label key={key} className="block">{label}<input value={draft[key]} onChange={e => patch({ [key]: e.target.value })} className="w-full border-2 border-border bg-card" /></label>)}
        <div className="grid grid-cols-2 gap-2">{([['distance','距离 km'],['monthlyOrders','月售数值'],['avgTicket','客单价'],['rating','评分 0–5']] as const).map(([key,label]) => <label key={key}>{label}<input type="number" min="0" max={key === 'rating' ? 5 : undefined} value={draft[key] ?? ''} placeholder="未知" onChange={e => patch({ [key]: e.target.value === '' ? null : Number(e.target.value) })} className="w-full border-2 border-border bg-card" /></label>)}</div>
        <label>月售性质<select value={draft.orderKind} onChange={e => patch({ orderKind: e.target.value as CompetitorSample['orderKind'] })}><option value="unknown">未知</option><option value="exact">精确展示值</option><option value="lower-bound">下限（+）</option></select></label>
        <label>月售单位<select value={draft.orderUnit} onChange={e => patch({ orderUnit: e.target.value as CompetitorSample['orderUnit'] })}><option value="unknown">未说明</option><option value="orders">订单</option><option value="items">商品件数</option></select></label>
        <p className="text-muted-foreground">未知可清空。月售+不能当精确值，商品件数不能当订单。普通竞店字段中的 0 表示暂无数值，采样记录保留空值与原文。</p>
        {draft.conflicts.map((c,i) => <p key={i} className="text-orange">待核对：{c}</p>)}
        <details><summary>商品明细（可修改或删除）</summary>{draft.hotProducts.map((p,i) => <div key={i} className="border-2 border-border p-2 space-y-1">{(['name','priceText','salesText','note'] as const).map(k => <input key={k} aria-label={`商品${k}`} value={p[k]} onChange={e => patch({ hotProducts: draft.hotProducts.map((x,j) => j === i ? { ...x, [k]: e.target.value } : x) })} className="w-full border bg-card" />)}{(['actualPrice','monthlySales'] as const).map(k => <input key={k} aria-label={k} type="number" min="0" value={p[k] ?? ''} placeholder="未知" onChange={e => patch({ hotProducts: draft.hotProducts.map((x,j) => j === i ? { ...x, [k]: e.target.value === '' ? null : Number(e.target.value) } : x) })} className="w-1/2 border bg-card" />)}<button type="button" onClick={() => patch({ hotProducts: draft.hotProducts.filter((_,j) => j !== i) })}>删除商品</button></div>)}<button type="button" onClick={() => patch({ hotProducts: [...draft.hotProducts,{ name:'',actualPrice:null,monthlySales:null,priceText:'',salesText:'',note:'' }] })}>添加商品</button></details>
        <label className="block">提交方式<select value={target} onChange={e => { setTarget(e.target.value); setReviewed(false); }}><option value="">新增竞店</option>{competitors.map(c => <option key={c.id} value={c.id}>更新：{c.name}</option>)}</select></label>
        {competitors.some(c => c.name === draft.name) && !target && <p className="text-orange">已有同名店，请确认是否应更新，避免重复计数。</p>}
        {target && <p>将替换所选竞店卡片；旧数据：{JSON.stringify(competitors.find(c=>c.id===target))}</p>}
        <label className="block"><input type="checkbox" checked={reviewed} onChange={e => setReviewed(e.target.checked)} /> 已对照截图核对字段、口径与冲突，确认提交以上修改</label>
        <button type="button" disabled={!reviewed || !draft.name.trim() || !date || !platform.trim()} onClick={submit} className="brutal-btn px-3 py-2 bg-primary text-primary-foreground disabled:opacity-40">确认提交采样</button>
        <button type="button" onClick={() => setDraft(null)} className="ml-2">取消</button>
      </div>
    </div>}
  </section>;
}
