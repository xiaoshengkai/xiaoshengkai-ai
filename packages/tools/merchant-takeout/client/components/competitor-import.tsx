"use client";
import { useEffect, useState, type ReactNode } from "react";
import { Camera, X, ChevronLeft, ChevronRight, Loader2 } from "lucide-react";
import type { Competitor } from "../../lib/types";
import { competitorSampleSchema, type CompetitorSample } from "../../lib/competitor-sample";
import { BASE } from "../../../client/base";
import { useMerchantApi } from "./api";

const MAX_FILES = 6;
const MAX_SIZE = 8 * 1024 * 1024;
const INPUT_CLS = "w-full px-2 py-1.5 text-sm border-2 border-border bg-card";

// ponytail: HTTP 站点无 crypto.randomUUID，退化到时间戳+随机数
const uid = () =>
  typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="text-[11px] text-muted-foreground block mb-1">{label}</span>
      {children}
    </label>
  );
}

function GroupTitle({ children }: { children: ReactNode }) {
  return <div className="text-[11px] font-bold text-foreground mb-1.5">{children}</div>;
}

export default function CompetitorImport({ storeId, competitors, onChange }: { storeId: string; competitors: Competitor[]; onChange: (rows: Competitor[]) => void }) {
  const api = useMerchantApi();
  const [draft, setDraft] = useState<CompetitorSample | null>(null);
  const [observed, setObserved] = useState<CompetitorSample | null>(null);
  const [images, setImages] = useState<string[]>([]);
  const [pending, setPending] = useState<{ file: File; url: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [platform, setPlatform] = useState("淘宝闪购");
  const [date, setDate] = useState(()=>{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;});
  const [target, setTarget] = useState("");
  const [reviewed, setReviewed] = useState(false);

  useEffect(() => {
    const urls = pending.map(p => p.url);
    return () => urls.forEach(u => URL.revokeObjectURL(u));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const patch = (p: Partial<CompetitorSample>) => { setDraft(d => d ? { ...d, ...p } : d); setReviewed(false); };

  const addFiles = (files: FileList | null) => {
    if (!files?.length) return;
    setError("");
    const incoming = [...files];
    if (incoming.some(f => f.size > MAX_SIZE)) { setError("每张不超过 8MB"); return; }
    setPending(prev => {
      const room = MAX_FILES - prev.length;
      if (incoming.length > room) setError(`最多 ${MAX_FILES} 张，已选 ${prev.length} 张`);
      return [...prev, ...incoming.slice(0, Math.max(0, room)).map(f => ({ file: f, url: URL.createObjectURL(f) }))];
    });
  };

  const removePending = (i: number) => setPending(prev => { URL.revokeObjectURL(prev[i].url); return prev.filter((_, j) => j !== i); });

  const movePending = (i: number, dir: -1 | 1) => setPending(prev => {
    const j = i + dir;
    if (j < 0 || j >= prev.length) return prev;
    const next = [...prev]; [next[i], next[j]] = [next[j], next[i]]; return next;
  });

  const recognize = async () => {
    if (!pending.length || busy) return;
    setBusy(true); setError(""); setDraft(null); setReviewed(false);
    const form = new FormData(); form.set("storeId", storeId);
    pending.forEach(p => form.append("images", p.file));
    try {
      const res = await api(`${BASE}/api/tools/merchant-takeout/competitor-sample`, { method: "POST", body: form });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || "识别失败");
      setDraft(data.draft); setObserved(data.draft); setImages(data.images); setTarget("");
      setPending(prev => { prev.forEach(p => URL.revokeObjectURL(p.url)); return []; });
    } catch (e) { setError(e instanceof Error ? e.message : "识别失败"); }
    finally { setBusy(false); }
  };

  const submit = () => {
    if (!draft || !observed || !reviewed || !draft.name.trim()) return;
    if (!competitorSampleSchema.safeParse(draft).success) {setError('数值或评分无效，请检查后提交');return;}
    const old = competitors.find(c => c.id === target);
    const row: Competitor = { id: old?.id ?? uid(), name: draft.name, category: draft.category,
      distance: draft.distance ?? 0, monthlyOrders: draft.monthlyOrders ?? 0, avgTicket: draft.avgTicket ?? 0, rating: draft.rating ?? 0,
      activities: draft.activities, hours: draft.hours, note: draft.note,
      hotProducts: draft.hotProducts.map(p => ({ id: uid(), name: p.name, actualPrice: p.actualPrice ?? 0, monthlySales: p.monthlySales ?? 0, note: [p.priceText, p.salesText, p.note].filter(Boolean).join("；") })),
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
        <p className="text-[11px] text-muted-foreground">选好同一家店的多张截图，一次性识别</p>
      </div>
    </div>

    <label className="block cursor-pointer border-2 border-dashed border-border bg-card p-4 text-center hover:bg-muted/40">
      <span className="font-bold text-foreground">添加竞店截图</span>
      <span className="block text-muted-foreground mt-0.5">请只上传同一家竞店的截图（不同店铺请分次采样）· 最多 6 张，每张 ≤8MB</span>
      <input aria-label="竞店截图" type="file" accept="image/png,image/jpeg,image/webp" multiple disabled={busy} onChange={e => addFiles(e.target.files)} className="sr-only" />
    </label>

    {pending.length > 0 && (
      <div>
        <div className="text-[11px] font-bold text-foreground mb-1.5">待识别（{pending.length}/{MAX_FILES}）</div>
        <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
          {pending.map((p, i) => (
            <div key={p.url} className="relative border-2 border-border bg-card group">
              <img src={p.url} alt={`待识别截图 ${i + 1}`} className="w-full h-16 object-cover" />
              <div className="flex items-center justify-between p-0.5">
                <button type="button" onClick={() => movePending(i, -1)} disabled={i === 0 || busy} aria-label="前移" className="brutal-btn p-0.5 text-muted-foreground disabled:opacity-30"><ChevronLeft className="w-3 h-3" /></button>
                <button type="button" onClick={() => movePending(i, 1)} disabled={i === pending.length - 1 || busy} aria-label="后移" className="brutal-btn p-0.5 text-muted-foreground disabled:opacity-30"><ChevronRight className="w-3 h-3" /></button>
              </div>
              <button type="button" onClick={() => removePending(i)} disabled={busy} aria-label="移除截图" className="absolute -top-1.5 -right-1.5 w-5 h-5 border-2 border-border bg-destructive text-white flex items-center justify-center rounded-full"><X className="w-3 h-3" /></button>
            </div>
          ))}
        </div>
        <button
          type="button"
          onClick={() => void recognize()}
          disabled={busy}
          className="brutal-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-blue text-white mt-2 disabled:opacity-50"
        >
          {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Camera className="w-3.5 h-3.5" />}
          {busy ? "识别中…" : "识别截图"}
        </button>
      </div>
    )}

    {busy && !pending.length && <p role="status">正在识别截图，尚未修改竞店数据…</p>}
    {error && <p role="alert" className="text-orange">{error}</p>}
    {!draft && competitors.some(c=>c.sample) && <div className="flex flex-wrap gap-2">{competitors.filter(c=>c.sample).map(c=><button key={c.id} type="button" disabled={busy} className="brutal-btn bg-card px-2 py-1" onClick={()=>{
      setDraft(c.sample!.confirmed);setObserved(c.sample!.observed);setImages(c.sample!.images);setTarget(c.id);setPlatform(c.sample!.platform);setDate(c.sample!.sampledAt);setReviewed(false);
    }}>编辑采样：{c.name}</button>)}</div>}

    {draft && <div className="brutal bg-card p-3 space-y-3">
      {images.length > 0 && (
        <div className="flex gap-2 overflow-auto pb-1">
          {images.map(token => <a key={token} href={`${BASE}/m/${token}`} target="_blank" rel="noreferrer"><img src={`${BASE}/m/${token}`} alt="竞店来源截图，点击查看原图" className="max-h-44 border-2 border-border" /></a>)}
        </div>
      )}

      <div className="grid grid-cols-2 gap-2">
        <Field label="采样平台"><input value={platform} onChange={e => {setPlatform(e.target.value);setReviewed(false);}} className={INPUT_CLS} /></Field>
        <Field label="采样日期"><input type="date" value={date} onChange={e => {setDate(e.target.value);setReviewed(false);}} className={INPUT_CLS} /></Field>
      </div>

      <div>
        <GroupTitle>基本信息</GroupTitle>
        <div className="grid grid-cols-2 gap-2">
          <Field label="店名"><input value={draft.name} onChange={e => patch({ name: e.target.value })} className={INPUT_CLS} /></Field>
          <Field label="品类"><input value={draft.category} onChange={e => patch({ category: e.target.value })} className={INPUT_CLS} /></Field>
        </div>
      </div>

      <div>
        <GroupTitle>月售信息</GroupTitle>
        <Field label="月售原文"><input value={draft.orderText} onChange={e => patch({ orderText: e.target.value })} className={INPUT_CLS} /></Field>
        <div className="grid grid-cols-3 gap-2 mt-2">
          <Field label="月售数值"><input type="number" min="0" value={draft.monthlyOrders ?? ''} placeholder="未知" onChange={e => patch({ monthlyOrders: e.target.value === '' ? null : Number(e.target.value) })} className={INPUT_CLS} /></Field>
          <Field label="月售性质"><select value={draft.orderKind} onChange={e => patch({ orderKind: e.target.value as CompetitorSample['orderKind'] })} className={INPUT_CLS}><option value="unknown">未知</option><option value="exact">精确展示值</option><option value="lower-bound">下限（+）</option></select></Field>
          <Field label="月售单位"><select value={draft.orderUnit} onChange={e => patch({ orderUnit: e.target.value as CompetitorSample['orderUnit'] })} className={INPUT_CLS}><option value="unknown">未说明</option><option value="orders">订单</option><option value="items">商品件数</option></select></Field>
        </div>
      </div>

      <div>
        <GroupTitle>距离与评分</GroupTitle>
        <div className="grid grid-cols-3 gap-2">
          <Field label="距离（km）"><input type="number" min="0" value={draft.distance ?? ''} placeholder="未知" onChange={e => patch({ distance: e.target.value === '' ? null : Number(e.target.value) })} className={INPUT_CLS} /></Field>
          <Field label="客单价（元）"><input type="number" min="0" value={draft.avgTicket ?? ''} placeholder="未知" onChange={e => patch({ avgTicket: e.target.value === '' ? null : Number(e.target.value) })} className={INPUT_CLS} /></Field>
          <Field label="评分 0–5"><input type="number" min="0" max="5" step="0.1" value={draft.rating ?? ''} placeholder="未知" onChange={e => patch({ rating: e.target.value === '' ? null : Number(e.target.value) })} className={INPUT_CLS} /></Field>
        </div>
      </div>

      <div>
        <GroupTitle>经营信息</GroupTitle>
        <div className="space-y-2">
          <Field label="营业时间"><input value={draft.hours} onChange={e => patch({ hours: e.target.value })} className={INPUT_CLS} /></Field>
          <Field label="活动"><input value={draft.activities} onChange={e => patch({ activities: e.target.value })} className={INPUT_CLS} /></Field>
          <Field label="备注"><input value={draft.note} onChange={e => patch({ note: e.target.value })} className={INPUT_CLS} /></Field>
        </div>
      </div>

      <p className="text-[11px] text-muted-foreground">未知可清空。月售+不能当精确值，商品件数不能当订单。普通竞店字段中的 0 表示暂无数值，采样记录保留空值与原文。</p>
      {draft.conflicts.map((c,i) => <p key={i} className="text-orange">待核对：{c}</p>)}

      <details className="border-2 border-border p-2">
        <summary className="cursor-pointer font-bold">商品明细（可修改或删除）</summary>
        <div className="space-y-2 mt-2">
          {draft.hotProducts.map((p,i) => (
            <div key={i} className="border-2 border-border p-2 space-y-1.5">
              <div className="grid grid-cols-2 gap-2">
                <Field label="商品名"><input aria-label={`商品${i}名称`} value={p.name} onChange={e => patch({ hotProducts: draft.hotProducts.map((x,j) => j === i ? { ...x, name: e.target.value } : x) })} className={INPUT_CLS} /></Field>
                <Field label="到手价"><input aria-label={`商品${i}到手价`} type="number" min="0" value={p.actualPrice ?? ''} placeholder="未知" onChange={e => patch({ hotProducts: draft.hotProducts.map((x,j) => j === i ? { ...x, actualPrice: e.target.value === '' ? null : Number(e.target.value) } : x) })} className={INPUT_CLS} /></Field>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Field label="月销量"><input aria-label={`商品${i}月销量`} type="number" min="0" value={p.monthlySales ?? ''} placeholder="未知" onChange={e => patch({ hotProducts: draft.hotProducts.map((x,j) => j === i ? { ...x, monthlySales: e.target.value === '' ? null : Number(e.target.value) } : x) })} className={INPUT_CLS} /></Field>
                <Field label="价格原文"><input aria-label={`商品${i}价格原文`} value={p.priceText} onChange={e => patch({ hotProducts: draft.hotProducts.map((x,j) => j === i ? { ...x, priceText: e.target.value } : x) })} className={INPUT_CLS} /></Field>
              </div>
              <Field label="销量原文"><input aria-label={`商品${i}销量原文`} value={p.salesText} onChange={e => patch({ hotProducts: draft.hotProducts.map((x,j) => j === i ? { ...x, salesText: e.target.value } : x) })} className={INPUT_CLS} /></Field>
              <Field label="备注"><input aria-label={`商品${i}备注`} value={p.note} onChange={e => patch({ hotProducts: draft.hotProducts.map((x,j) => j === i ? { ...x, note: e.target.value } : x) })} className={INPUT_CLS} /></Field>
              <button type="button" onClick={() => patch({ hotProducts: draft.hotProducts.filter((_,j) => j !== i) })} className="brutal-btn bg-card px-2 py-1 text-muted-foreground">删除商品</button>
            </div>
          ))}
        </div>
        <button type="button" onClick={() => patch({ hotProducts: [...draft.hotProducts,{ name:'',actualPrice:null,monthlySales:null,priceText:'',salesText:'',note:'' }] })} className="brutal-btn bg-card px-2 py-1 mt-2">添加商品</button>
      </details>

      <div className="border-t-2 border-border pt-3 space-y-2">
        <Field label="提交方式"><select value={target} onChange={e => { setTarget(e.target.value); setReviewed(false); }} className={INPUT_CLS}><option value="">新增竞店</option>{competitors.map(c => <option key={c.id} value={c.id}>更新：{c.name}</option>)}</select></Field>
        {competitors.some(c => c.name === draft.name) && !target && <p className="text-orange">已有同名店，请确认是否应更新，避免重复计数。</p>}
        {target && <p className="text-muted-foreground">将替换所选竞店卡片；旧数据：{JSON.stringify(competitors.find(c=>c.id===target))}</p>}
        <label className="flex items-center gap-2 cursor-pointer">
          <input type="checkbox" checked={reviewed} onChange={e => setReviewed(e.target.checked)} className="accent-foreground" />
          已对照截图核对字段、口径与冲突，确认提交以上修改
        </label>
        <div className="flex gap-2 pt-1">
          <button type="button" disabled={!reviewed || !draft.name.trim() || !date || !platform.trim()} onClick={submit} className="brutal-btn px-3 py-2 text-sm font-bold bg-card text-foreground disabled:opacity-40">确认提交采样</button>
          <button type="button" onClick={() => setDraft(null)} className="brutal-btn px-3 py-2 text-sm font-bold bg-card text-muted-foreground">取消</button>
        </div>
      </div>
    </div>}
  </section>;
}
