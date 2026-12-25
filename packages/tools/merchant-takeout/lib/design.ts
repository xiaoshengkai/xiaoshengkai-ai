import { z } from 'zod';
import type { MerchantStore } from './types';

export const designKindSchema = z.enum(['menu', 'sign']);
export type DesignKind = z.infer<typeof designKindSchema>;
export const designDraftSchema = z.strictObject({
  name: z.string().trim().min(1).max(80),
  subtitle: z.string().max(120), stamp: z.string().max(30), footer: z.string().max(200),
  widthMm: z.number().finite().min(50).max(5000), heightMm: z.number().finite().min(50).max(5000),
  requirement: z.string().max(3000),
  items: z.array(z.strictObject({ id: z.string().min(1).max(80), name: z.string().trim().min(1).max(100),
    price: z.number().finite().min(0).max(100000), group: z.string().max(40), description: z.string().max(300), featured: z.boolean() })).max(150),
}).refine(d => new Set(d.items.map(i => i.id)).size === d.items.length, '商品 ID 不能重复');
export type DesignDraft = z.infer<typeof designDraftSchema>;
export function newDesignItem(): DesignDraft['items'][number] {
  return { id: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`,
    name: '新商品', price: 0, group: '', description: '', featured: false };
}
export const designRecordSchema = z.strictObject({
  id: z.string().uuid(), name: z.string().trim().min(1).max(100), createdAt: z.number(),
  status: z.enum(['generating', 'ready', 'failed']), error: z.string().nullable(), input: designDraftSchema,
});
export type DesignRecord = z.infer<typeof designRecordSchema>;
export const designStateSchema = z.strictObject({
  revision: z.number().int().nonnegative(), draft: designDraftSchema.nullable(),
  publishedId: z.string().uuid().nullable(), records: z.array(designRecordSchema),
}).refine(s => new Set(s.records.map(r => r.id)).size === s.records.length &&
  (!s.publishedId || s.records.some(r => r.id === s.publishedId && r.status === 'ready')), '发布记录无效');
export type DesignState = z.infer<typeof designStateSchema>;

export function initialDesignDraft(store: MerchantStore, kind: DesignKind): DesignDraft {
  return { name: store.profile.name || '我的店铺', subtitle: '', stamp: '', footer: '',
    widthMm: kind === 'menu' ? 210 : 1200, heightMm: kind === 'menu' ? 297 : 300, requirement: '',
    items: kind === 'menu' ? store.products.map(p => ({ id: p.id, name: p.name || '未命名商品', price: p.price,
      group: '', description: p.optionGroups.map(g => `${g.name}：${g.options.map(o => o.name).join(' / ')}`).join('；'), featured: false })) : [] };
}

export const escapeDesignText = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

/** AI 只提交静态布局；可信内容由服务端绑定，不让模型重写商品与价格。 */
export function bindDesignTemplate(template: string, css: string, draft: DesignDraft, kind: DesignKind): string {
  if (template.length + css.length > 120000 || /[<>]/.test(css) || /(?:url\s*\(|@import|expression\s*\(|javascript:|behavior\s*:)/i.test(css)) throw new Error('设计包含不允许的样式');
  const tags = template.match(/<[^>]*>/g) || [];
  for (const tag of tags) {
    if (!/^<\/?(?:main|section|div|header|footer|h[1-6]|p|span|b|strong|small|em|i|hr|br)(?:\s+class\s*=\s*(?:"[\w\s-]*"|'[\w\s-]*'))?\s*\/?>$/i.test(tag)) throw new Error('设计只能包含静态排版标签');
  }
  if (template.replace(/<[^>]*>/g, '').replace(/\{\{(?:name|subtitle|stamp|footer|menu)\}\}/g, '').trim()) throw new Error('设计中的文字必须使用可信数据槽');
  if (kind === 'sign' && template.includes('{{menu}}')) throw new Error('门头不能包含菜单数据槽');
  const required = kind === 'menu' ? ['name', 'menu'] : ['name'];
  for (const key of ['subtitle', 'stamp', 'footer'] as const) if (draft[key]) required.push(key);
  for (const key of required) if (template.split(`{{${key}}}`).length !== 2) throw new Error(`设计必须包含且仅包含一个 ${key} 数据槽`);
  const groups = [...new Set(draft.items.map(i => i.group || '菜单'))];
  const menu = groups.map(group => `<section class="menu-group"><h2>${escapeDesignText(group)}</h2>${draft.items.filter(i => (i.group || '菜单') === group).map(i =>
    `<div class="menu-item" data-item="${escapeDesignText(i.id)}"><div class="item-copy"><span class="item-name">${i.featured ? '<b class="featured">招牌</b>' : ''}${escapeDesignText(i.name)}</span><span class="item-description">${escapeDesignText(i.description)}</span></div><span class="item-leader"></span><strong class="item-price">¥${i.price.toFixed(2)}</strong></div>`).join('')}</section>`).join('');
  const values: Record<string, string> = { name: escapeDesignText(draft.name), subtitle: escapeDesignText(draft.subtitle), stamp: escapeDesignText(draft.stamp), footer: escapeDesignText(draft.footer), menu };
  if (/\{\{(?!name\}\}|subtitle\}\}|stamp\}\}|footer\}\}|menu\}\})/.test(template)) throw new Error('设计含未知数据槽');
  const ratio = draft.heightMm / draft.widthMm;
  const width = kind === 'menu' ? (ratio < 1 ? 1400 : 1000) : 1800;
  const height = Math.round(width * ratio);
  if (height < 200 || height > 4500) throw new Error('画布比例超出支持范围，请调整尺寸');
  return `<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data:;"><style>
  *{box-sizing:border-box}html,body{margin:0;width:${width}px;height:${height}px}body{color:#302822;background:#f5f0e5;font-family:"Noto Serif CJK SC","Songti SC",serif}#design{width:100%;height:100%;position:relative;overflow:hidden}h1,h2,p{margin:0}.menu-item{display:flex;align-items:baseline;gap:12px;break-inside:avoid}.item-copy{display:flex;flex-wrap:wrap;gap:8px;min-width:0}.item-name{font-size:22px}.item-description{font-size:16px;color:#75685b}.item-leader{flex:1;border-bottom:1px solid #d5c7af}.item-price{white-space:nowrap;color:#b63529;font-size:26px}.featured{font-size:14px;background:#b63529;color:#fff;padding:2px 5px;margin-right:6px}h2{font-size:26px}.menu-group{margin-top:30px}.menu-item{margin-top:18px}
  ${css}</style></head><body><div id="design">${template.replace(/\{\{(\w+)\}\}/g, (_, key) => values[key] ?? '')}</div></body></html>`;
}
