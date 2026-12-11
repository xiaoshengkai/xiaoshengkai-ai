"use client";

import { useState } from 'react';
import { Plus, Camera, Pencil, Trash2, Utensils } from 'lucide-react';
import type { Competitor, StoreLocation } from '../../lib/types';
import CompetitorEditor, { emptyCompetitor } from './competitor-editor';
import CompetitorImport from './competitor-import';
import CompetitorDrawer from './competitor-drawer';
import { useToolsUi } from '../../../client/ui';
import { BASE } from '../../../client/base';

type View = { mode: 'list' } | { mode: 'edit'; draft: Competitor } | { mode: 'menu'; id: string };
const btn = 'brutal-btn inline-flex items-center gap-1.5 bg-white px-3 py-2 text-xs font-bold text-black disabled:opacity-40';

export default function CompetitorSection({ storeId, location, onChange, onSave }: {
  storeId?: string; location: StoreLocation; onChange: (patch: Partial<StoreLocation>) => void;
  onSave?: (competitors: Competitor[]) => Promise<void>;
}) {
  const { ConfirmDialog } = useToolsUi();
  const [view, setView] = useState<View | null>(null);
  const [dirty, setDirty] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const rows = location.competitorList;
  const pending = rows.filter(c => !c.name.trim() || !c.category.trim() || !c.monthlyOrders || (c.sample && c.sample.confirmed.distance === null)).length;
  const open = (next: View) => { setView(next); setDirty(false); setError(''); };
  const close = () => { if (saving) return; if (confirmClose) { setConfirmClose(false); return; } if (dirty) setConfirmClose(true); else setView(null); };
  async function commit(next: Competitor[]) {
    setSaving(true); setError('');
    try {
      if (!onSave) throw new Error('当前页面未接入保存，请返回店铺工作台后重试。');
      await onSave(next);
      setDirty(false); setView(null);
    } finally { setSaving(false); }
  }
  async function saveEdit() {
    if (view?.mode !== 'edit') return;
    if (!view.draft.name.trim()) { setError('请填写竞店名称（保留分店），月售等未知数据可稍后补充。'); return; }
    const exists = rows.some(c => c.id === view.draft.id);
    try { await commit(exists ? rows.map(c => c.id === view.draft.id ? view.draft : c) : [...rows, view.draft]); }
    catch (e) { setError(`${e instanceof Error ? e.message : '保存失败'}，编辑草稿已保留，请重试。`); }
  }
  return <div className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-3 border-2 border-border bg-blue-soft p-3">
      <div><h4 className="font-bold">竞店采样工作区</h4><p className="mt-1 text-xs">已录入 {rows.length} 家 · 待补资料 {pending} 家 · 已有菜单 {rows.filter(c => c.hotProducts.length).length} 家</p></div>
      <div className="flex flex-wrap gap-2">{storeId && <button type="button" className={btn} onClick={() => open({ mode: 'list' })}><Camera className="h-4 w-4" />批量录入竞店</button>}<button type="button" className={btn} onClick={() => open({ mode: 'edit', draft: emptyCompetitor() })}><Plus className="h-4 w-4" />手工添加</button></div>
    </div>
    <p className="text-xs text-muted-foreground">先用店铺列表截图批量建档，再选择一家店补充菜单。录入成功不等于已满足预测条件：品类、月售口径、距离仍需核对。</p>
    {!rows.length && <p className="border-2 border-dashed border-border p-5 text-center text-sm">还没有竞店。可一次上传多张搜索列表截图，核对后批量入库。</p>}
    <ul className="space-y-2">{rows.map(c => <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 border-2 border-border bg-card p-3">
      <div className="min-w-0"><h5 className="font-bold">{c.name || '未命名竞店'}</h5><p className="mt-1 text-xs text-muted-foreground">{c.category || '品类待补'} · 月售 {c.monthlyOrders || '未知'}{c.sample?.confirmed.orderKind === 'lower-bound' ? '+' : ''} · {c.sample?.confirmed.distance === null ? '距离待补' : `${c.distance}km`} · {c.hotProducts.length} 个商品{c.sample?.confirmed.orderUnit === 'items' ? ' · 月售为商品件数' : ''}</p></div>
      <div className="flex gap-2"><button type="button" className={btn} onClick={() => open({ mode: 'edit', draft: structuredClone(c) })}><Pencil className="h-3 w-3" />编辑</button>{storeId && <button type="button" className={btn} onClick={() => open({ mode: 'menu', id: c.id })}><Utensils className="h-3 w-3" />补充菜单</button>}<button type="button" className={btn} aria-label={`删除 ${c.name}`} onClick={() => setDeleteId(c.id)}><Trash2 className="h-3 w-3" /></button></div>
    </li>)}</ul>
    <details className="text-xs"><summary className="cursor-pointer font-bold">竞店整体备注</summary><textarea aria-label="竞店整体备注" value={location.competitors} onChange={e => onChange({ competitors: e.target.value })} rows={3} className="mt-2 w-full border-2 border-border bg-card p-2" /></details>
    {error && !view && <p role="alert" className="text-sm text-red-700">{error}</p>}
    {view && <CompetitorDrawer title={view.mode === 'list' ? '批量录入竞店 · 多张列表截图' : view.mode === 'menu' ? `补充菜单 · ${rows.find(c => c.id === view.id)?.name ?? '竞店'}` : '编辑竞店'} onClose={close}>
      {view.mode === 'edit' ? <div className="space-y-4">
        <p className="text-sm text-muted-foreground">补全店名、月售与分店信息。未知数据可以留待后补；修改后点击保存，失败时草稿保留。</p>
        <CompetitorEditor single competitors={[view.draft]} onChange={next => { setView({ mode: 'edit', draft: next[0] }); setDirty(true); }} />
        {view.draft.menuSamples?.length ? <details className="text-xs"><summary className="cursor-pointer">菜单采样来源（{view.draft.menuSamples.length} 批）</summary>{view.draft.menuSamples.map((sample, i) => <p key={i}>{sample.platform} · {sample.sampledAt} · {sample.images.map(t => <a key={t} className="mr-2 underline" href={`${BASE}/m/${t}`} target="_blank" rel="noreferrer">来源图片</a>)}</p>)}</details> : null}
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <div className="sticky bottom-0 flex gap-3 border-t-2 border-border bg-card py-3"><button type="button" disabled={saving} className={btn} onClick={() => void saveEdit()}>{saving ? '正在保存…' : '保存竞店'}</button><button type="button" disabled={saving} className={btn} onClick={close}>取消</button></div>
      </div> : view.mode === 'menu' && !rows.some(c => c.id === view.id) ? <p role="alert">目标竞店已不存在，请关闭后重新选择。</p> : storeId && <CompetitorImport storeId={storeId} competitors={rows} competitor={view.mode === 'menu' ? rows.find(c => c.id === view.id) : undefined} onCommit={commit} onDirty={setDirty} onCancel={close} />}
      {confirmClose && <div role="alertdialog" aria-modal="true" aria-label="放弃未提交的采样草稿？" className="absolute inset-0 flex items-center justify-center bg-black/50 p-4"><div className="brutal max-w-md space-y-4 bg-card p-5"><h4 className="font-bold">放弃未提交的采样草稿？</h4><p className="text-sm">还有未提交的识别结果或编辑。放弃后本批草稿将丢失，已保存竞店不受影响。</p><div className="flex gap-3"><button type="button" className={btn} onClick={() => setConfirmClose(false)}>继续核对</button><button type="button" className={btn} onClick={() => { setConfirmClose(false); setDirty(false); setView(null); }}>放弃草稿</button></div></div></div>}
    </CompetitorDrawer>}
    <ConfirmDialog open={!!deleteId} onOpenChange={open => { if (!open) setDeleteId(null); }} title="删除这家竞店？" description="删除将影响竞店样本与菜单价格参考。" confirmLabel="删除" loading={saving} onConfirm={() => { if (!deleteId) return; void commit(rows.filter(c => c.id !== deleteId)).then(() => setDeleteId(null)).catch(e => setError(e instanceof Error ? e.message : '删除保存失败')); }} />
  </div>;
}
