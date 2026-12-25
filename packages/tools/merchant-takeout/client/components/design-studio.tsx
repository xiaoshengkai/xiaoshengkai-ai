"use client";

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, Plus, Trash2, LoaderCircle, Paintbrush } from 'lucide-react';
import { BASE } from '../../../client/base';
import { useMerchantApi, merchantErrorMessage } from './api';
import type { DesignDraft, DesignKind, DesignState, DesignRecord } from '../../lib/design';
import type { MerchantStore } from '../../lib/types';

export const designUrl = (storeId: string, kind: DesignKind, id?: string, format: 'png' | 'pdf' = 'png', download = false) =>
  `${BASE}/api/tools/merchant-takeout/design?${new URLSearchParams({ storeId, kind, ...(id ? { id, format } : {}), ...(download ? { download: '1' } : {}) })}`;

export function DesignStudioButton({ store, kind, onFlushSave }: { store: MerchantStore; kind: DesignKind; onFlushSave?: () => Promise<unknown> }) {
  const [open, setOpen] = useState(false), [error, setError] = useState('');
  return <>
    <div className="brutal bg-card p-3 flex flex-wrap items-center justify-between gap-3">
      <div><h3 className="text-sm font-black">{kind === 'menu' ? '线下菜单制作' : '门头招牌制作'}</h3><p className="text-xs text-muted-foreground mt-1">可选辅助功能 · AI 设计 · 生成记录 · 发布到数字店铺</p></div>
      <button type="button" className="brutal-btn bg-yellow-soft px-3 py-2 text-sm font-bold inline-flex items-center gap-2" onClick={async () => {
        try { setError(''); if (onFlushSave) { const saved = await onFlushSave(); if (!saved) throw new Error('请先保存店铺资料'); } setOpen(true); }
        catch (e) { setError(merchantErrorMessage(e, '打开失败') || ''); }
      }}><Paintbrush className="w-4 h-4" />{kind === 'menu' ? '制作线下菜单' : '制作门头'}</button>
      {error && <p role="alert" className="text-sm text-destructive w-full">{error}</p>}
    </div>
    {open && <DesignStudio storeId={store.id} kind={kind} onClose={() => setOpen(false)} />}
  </>;
}

export default function DesignStudio({ storeId, kind, onClose, onPublished, viewPublished = false }: {
  storeId: string; kind: DesignKind; onClose: () => void; onPublished?: () => void; viewPublished?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null), api = useMerchantApi();
  const [state, setState] = useState<DesignState | null>(null), [draft, setDraft] = useState<DesignDraft | null>(null);
  const [tab, setTab] = useState<'edit' | 'records'>(viewPublished ? 'records' : 'edit');
  const [preview, setPreview] = useState<string | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [renaming, setRenaming] = useState<string | null>(null), [recordName, setRecordName] = useState('');
  const [dirty, setDirty] = useState(false), [deleteId, setDeleteId] = useState<string | null>(null);
  const [draftRevision, setDraftRevision] = useState(0);
  const alive = useRef(true);
  const load = async (initial = false) => {
    try {
      const res = await api(designUrl(storeId, kind), { cache: 'no-store' }), data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || '加载失败');
      if (!alive.current) return;
      setState(data.state);
      if (initial) { setDraftRevision(data.state.revision); setDraft(data.state.draft ?? data.initial); setPreview(data.state.publishedId ?? data.state.records.find((r: DesignRecord) => r.status === 'ready')?.id ?? null); }
    } catch (e) { if (alive.current) setError(merchantErrorMessage(e, '加载失败') || ''); }
  };
  useEffect(() => {
    alive.current = true;
    const el = dialog.current!, previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden'; el.showModal();
    void load(true);
    return () => { alive.current = false; el.close(); document.body.style.overflow = overflow; previous?.focus(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storeId, kind]);
  const generating = state?.records.some(r => r.status === 'generating');
  useEffect(() => {
    if (!generating) return;
    const timer = setInterval(() => void load(), 3000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [generating]);
  const [closeConfirm, setCloseConfirm] = useState(false);
  const close = () => dirty ? setCloseConfirm(true) : onClose();
  const patch = (value: Partial<DesignDraft>) => { setDraft(d => d ? { ...d, ...value } : d); setDirty(true); };
  const action = async (body: Record<string, unknown>) => {
    setBusy(true); setError(''); setNotice('');
    try {
      const res = await api(`${BASE}/api/tools/merchant-takeout/design`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ storeId, kind, ...body }) });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || '操作失败');
      if (!alive.current) return;
      setState(data.state);
      if (body.action === 'save' || body.action === 'generate') { setDirty(false); setDraftRevision(data.state.revision); setDraft(data.state.draft); }
      if (body.action === 'generate') { setTab('records'); setPreview(data.state.records[0]?.id ?? null); setNotice('已开始生成，关闭弹窗后仍会继续。'); }
      else if (body.action === 'save') setNotice('草稿已保存');
      else if (body.action === 'publish') { setNotice('已发布到数字店铺'); onPublished?.(); window.dispatchEvent(new Event('mt-design-published')); }
      else if (body.action === 'delete') { setDeleteId(null); if (preview === body.id) setPreview(null); onPublished?.(); window.dispatchEvent(new Event('mt-design-published')); }
      else setRenaming(null);
    } catch (e) { setError(merchantErrorMessage(e, '操作失败') || ''); }
    finally { if (alive.current) setBusy(false); }
  };
  const selected = state?.records.find(r => r.id === preview);
  const field = 'w-full border-2 border-border bg-background px-2 py-1.5 text-sm';
  return createPortal(<dialog ref={dialog} onCancel={e => { e.preventDefault(); close(); }} aria-labelledby="design-studio-title"
    className="merchant-ui fixed inset-0 m-auto h-dvh max-h-dvh w-full max-w-full border-0 p-0 text-foreground bg-card backdrop:bg-black/50 sm:h-[92dvh] sm:max-w-[1440px] sm:w-[96vw] sm:border-2 sm:border-border">
    <div className="flex h-full flex-col">
      <header className="flex items-center justify-between gap-3 border-b-2 border-border bg-yellow-soft px-4 py-3">
        <div><h2 id="design-studio-title" className="font-black">{kind === 'menu' ? '线下菜单制作' : '门头招牌制作'}</h2><p className="text-xs text-muted-foreground mt-1">东亚竖排 · 朱砂红点缀</p></div>
        <button type="button" onClick={close} className="brutal-btn bg-card p-2" aria-label="关闭制作弹窗"><X className="h-4 w-4" /></button>
      </header>
      <div className="flex gap-2 border-b-2 border-border px-4 py-2">
        {(['edit', 'records'] as const).map(t => <button key={t} type="button" className={`brutal-btn px-3 py-1.5 text-sm font-bold ${tab === t ? 'bg-foreground text-background' : 'bg-card'}`} onClick={() => setTab(t)}>{t === 'edit' ? '编辑与制作' : `生成记录 (${state?.records.length ?? 0})`}</button>)}
      </div>
      {(error || notice) && <p role={error ? 'alert' : 'status'} className={`mx-4 mt-3 text-sm ${error ? 'text-destructive' : 'text-muted-foreground'}`}>{error || notice}</p>}
      {closeConfirm && <div className="m-4 brutal bg-orange-soft p-3 text-sm">有未保存的修改，是否放弃？<div className="flex gap-2 mt-2"><button type="button" className="brutal-btn bg-card px-3 py-1" onClick={() => setCloseConfirm(false)}>继续编辑</button><button type="button" className="brutal-btn bg-card px-3 py-1" onClick={onClose}>放弃并关闭</button></div></div>}
      {!draft || !state ? <div className="p-6 text-sm flex gap-2 items-center"><LoaderCircle className="w-4 h-4 animate-spin" />加载制作资料…{error && <button onClick={() => void load(true)}>重试</button>}</div> :
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[minmax(400px,1fr)_minmax(0,1.1fr)] overflow-y-auto lg:overflow-hidden">
        <fieldset disabled={busy} className="p-4 space-y-4 lg:overflow-y-auto min-w-0">
          {tab === 'edit' ? <>
            {kind === 'menu' && <p className="text-sm text-muted-foreground brutal bg-muted p-3">{state.draft ? '线下菜单独立维护，不再自动同步外卖商品和价格。' : '首次带入当前外卖菜单。请核对线下售价，保存后独立维护，不再自动同步。'}</p>}
            <div className="grid grid-cols-2 gap-3">
              <label className="text-sm col-span-2">店名<input className={field} value={draft.name} maxLength={80} onChange={e => patch({ name: e.target.value })} /></label>
              <label className="text-sm">宣传语<input className={field} value={draft.subtitle} maxLength={120} onChange={e => patch({ subtitle: e.target.value })} /></label>
              <label className="text-sm">印章文字<input className={field} value={draft.stamp} maxLength={30} onChange={e => patch({ stamp: e.target.value })} /></label>
              <label className="text-sm col-span-2">底部说明<input className={field} value={draft.footer} maxLength={200} onChange={e => patch({ footer: e.target.value })} /></label>
            </div>
            <fieldset className="space-y-2"><legend className="text-sm font-bold mb-2">画布尺寸</legend><div className="flex flex-wrap gap-2">
              {(kind === 'menu' ? [['A4 竖版', 210, 297], ['A4 横版', 297, 210], ['A3 竖版', 297, 420], ['A3 横版', 420, 297]] : [['3:1', 900, 300], ['4:1', 1200, 300], ['5:1', 1500, 300]]).map(([label, w, h]) => <button key={label} type="button" onClick={() => patch({ widthMm: Number(w), heightMm: Number(h) })} className={`brutal-btn px-2 py-1 text-sm ${draft.widthMm === w && draft.heightMm === h ? 'bg-yellow-soft' : 'bg-card'}`}>{label}</button>)}
            </div><div className="grid grid-cols-2 gap-3"><label className="text-sm">宽度（mm）<input type="number" min={50} max={5000} className={field} value={draft.widthMm} onChange={e => patch({ widthMm: Number(e.target.value) })} /></label><label className="text-sm">高度（mm）<input type="number" min={50} max={5000} className={field} value={draft.heightMm} onChange={e => patch({ heightMm: Number(e.target.value) })} /></label></div></fieldset>
            {kind === 'menu' && <section className="space-y-3"><h3 className="text-sm font-black">线下商品 · {draft.items.length} 项</h3>
              {draft.items.map((item, index) => <div key={item.id} className="brutal bg-card p-3 space-y-2">
                <div className="flex items-center justify-between gap-2"><span className="text-xs font-mono text-muted-foreground">商品 {index + 1}</span><div className="flex gap-2"><button type="button" disabled={index === 0} className="text-xs underline disabled:opacity-40" onClick={() => { const items = [...draft.items]; [items[index - 1], items[index]] = [items[index], items[index - 1]]; patch({ items }); }}>上移</button><button type="button" aria-label={`删除${item.name}`} onClick={() => patch({ items: draft.items.filter(i => i.id !== item.id) })}><Trash2 className="w-4 h-4" /></button></div></div>
                <div className="grid grid-cols-[1fr_110px] gap-2"><label className="text-xs">商品名<input className={field} value={item.name} maxLength={100} onChange={e => patch({ items: draft.items.map(i => i.id === item.id ? { ...i, name: e.target.value } : i) })} /></label><label className="text-xs">线下售价（元）<input type="number" min={0} step="0.01" className={field} value={item.price} onChange={e => patch({ items: draft.items.map(i => i.id === item.id ? { ...i, price: Number(e.target.value) } : i) })} /></label></div>
                <label className="block text-xs">分组<input className={field} value={item.group} maxLength={40} placeholder="例如：招牌套餐" onChange={e => patch({ items: draft.items.map(i => i.id === item.id ? { ...i, group: e.target.value } : i) })} /></label>
                <label className="block text-xs">规格／套餐说明<input className={field} value={item.description} maxLength={300} onChange={e => patch({ items: draft.items.map(i => i.id === item.id ? { ...i, description: e.target.value } : i) })} /></label>
                <label className="text-sm inline-flex items-center gap-2"><input type="checkbox" checked={item.featured} onChange={e => patch({ items: draft.items.map(i => i.id === item.id ? { ...i, featured: e.target.checked } : i) })} />招牌商品</label>
              </div>)}
              <button type="button" disabled={draft.items.length >= 150} className="brutal-btn bg-card px-3 py-2 text-sm inline-flex items-center gap-1" onClick={() => patch({ items: [...draft.items, { id: crypto.randomUUID(), name: '新商品', price: 0, group: '', description: '', featured: false }] })}><Plus className="w-4 h-4" />添加商品</button>
            </section>}
            <label className="block text-sm font-bold">制作要求／修改意见<textarea rows={4} maxLength={3000} className={field} value={draft.requirement} placeholder="例如：突出招牌套餐，价格醒目，店名竖排，多留白。" onChange={e => patch({ requirement: e.target.value })} /></label>
            <div className="flex flex-wrap gap-2 sticky bottom-0 bg-card py-3 border-t-2 border-border">
              <button type="button" disabled={busy} className="brutal-btn bg-card px-4 py-2 text-sm font-bold" onClick={() => void action({ action: 'save', draft, revision: draftRevision })}>保存草稿{dirty ? ' *' : ''}</button>
              <button type="button" disabled={busy || generating || (kind === 'menu' && !draft.items.length)} className="brutal-btn bg-primary text-primary-foreground px-4 py-2 text-sm font-bold inline-flex items-center gap-2 disabled:opacity-50" onClick={() => void action({ action: 'generate', draft, revision: draftRevision })}>{busy || generating ? <LoaderCircle className="w-4 h-4 animate-spin" /> : <Paintbrush className="w-4 h-4" />}{generating ? '正在生成' : '保存并 AI 生成'}</button>
            </div>
          </> : <>
            <p className="text-sm text-muted-foreground">每次生成保留一份记录，只有发布后才更新数字店铺。</p>
            {!state.records.length && <p className="text-sm p-4 bg-muted">还没有生成记录，先到「编辑与制作」开始设计。</p>}
            {state.records.map(r => <article key={r.id} className={`brutal p-3 space-y-2 ${preview === r.id ? 'bg-yellow-soft' : 'bg-card'}`}>
              <div className="flex justify-between items-start gap-2"><button type="button" className="font-bold text-left" onClick={() => setPreview(r.id)}>{r.name}</button>{state.publishedId === r.id && <span className="brutal-chip bg-lime-soft text-xs px-2 py-1">已发布</span>}</div>
              <p className="text-xs text-muted-foreground">{new Date(r.createdAt).toLocaleString('zh-CN')} · {r.input.widthMm} × {r.input.heightMm} mm · {r.status === 'generating' ? '生成中' : r.status === 'ready' ? '已完成' : '生成失败'}</p>
              {r.error && <p className="text-sm text-destructive">{r.error}</p>}
              {renaming === r.id && <div className="flex gap-2"><input aria-label="记录名称" className={field} value={recordName} maxLength={100} onChange={e => setRecordName(e.target.value)} /><button type="button" className="brutal-btn px-2 bg-card text-sm" disabled={busy} onClick={() => void action({ action: 'rename', id: r.id, name: recordName })}>保存</button></div>}
              <div className="flex flex-wrap gap-x-3 gap-y-2 text-sm">
                {r.status === 'ready' && <><button type="button" className="underline" onClick={() => setPreview(r.id)}>预览</button><button type="button" disabled={busy || state.publishedId === r.id} className="underline disabled:opacity-40" onClick={() => void action({ action: 'publish', id: r.id })}>发布到数字店铺</button></>}
                <button type="button" className="underline" onClick={() => { if (dirty) { setError('请先保存当前草稿，再载入历史输入'); return; } setDraft(structuredClone(r.input)); setDirty(true); setTab('edit'); setNotice('已载入该版本内容，修改后重新生成会新增记录'); }}>载入编辑</button>
                <button type="button" className="underline" onClick={() => { setRenaming(r.id); setRecordName(r.name); }}>重命名</button>
                <button type="button" disabled={busy || r.status === 'generating'} className="underline text-destructive disabled:opacity-40" onClick={() => setDeleteId(r.id)}>删除</button>
              </div>
              {deleteId === r.id && <div className="text-sm border-t-2 border-border pt-2">{state.publishedId === r.id ? '这份成品正在数字店铺展示，删除会同时撤下，确定？' : '确定删除这份生成记录和文件？'}<div className="flex gap-2 mt-2"><button type="button" className="brutal-btn bg-card px-2 py-1" onClick={() => setDeleteId(null)}>取消</button><button type="button" disabled={busy} className="brutal-btn bg-card px-2 py-1" onClick={() => void action({ action: 'delete', id: r.id, confirm: true })}>确认删除</button></div></div>}
            </article>)}
          </>}
        </fieldset>
        <section className="min-w-0 p-4 lg:overflow-y-auto border-t-2 lg:border-t-0 lg:border-l-2 border-border bg-muted">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3"><h3 className="text-sm font-black">成品预览{selected ? ` · ${selected.name}` : ''}</h3>{selected?.status === 'ready' && <div className="flex gap-3 text-sm"><a className="underline" href={designUrl(storeId, kind, selected.id)} target="_blank" rel="noreferrer">放大</a>{(['png', 'pdf'] as const).map(format => <a key={format} className="underline" href={designUrl(storeId, kind, selected.id, format, true)}>下载 {format.toUpperCase()}</a>)}</div>}</div>
          {selected?.status === 'ready' ? <img src={designUrl(storeId, kind, selected.id)} alt={selected.name} className="w-full h-auto shadow-lg" /> : <div className="border-2 border-dashed border-border min-h-64 flex items-center justify-center p-6 text-sm text-muted-foreground text-center">{selected?.status === 'generating' ? 'AI 正在排版与渲染，完成后点击记录预览。' : '生成完成后在这里查看成品，满意后发布到数字店铺。'}</div>}
          {selected && <p className="text-xs text-muted-foreground mt-3">预览按比例缩放 · {selected.input.widthMm} × {selected.input.heightMm} mm · PNG / PDF</p>}
          {state.publishedId && state.draft && JSON.stringify(state.records.find(r => r.id === state.publishedId)?.input) !== JSON.stringify(state.draft) && <p className="text-sm mt-3 text-muted-foreground">制作资料已有未发布修改，数字店铺仍显示上次发布成品。</p>}
        </section>
      </div>}
    </div>
  </dialog>, document.body);
}
