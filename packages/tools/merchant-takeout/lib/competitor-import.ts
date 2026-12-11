import type { Competitor } from './types';
import type { CompetitorSample } from './competitor-sample';

export type SampleProduct = CompetitorSample['hotProducts'][number];
export type ImportSource = { draft: CompetitorSample; images: string[] };
export type ImportGroup = ImportSource & { variants: ImportSource[]; conflict: boolean };
export const competitorNameKey = (name: string) => name.trim().toLowerCase().replace(/[（]/g, '(').replace(/[）]/g, ')').replace(/\s+/g, '');
export const sampleUid = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;

export function validateSampleFiles(files: readonly { size: number; type: string }[]): string | null {
  if (!files.length || files.length > 12) return '每批请选择 1–12 张图片，已选图片保持不变。';
  if (files.some(f => !['image/png', 'image/jpeg', 'image/webp'].includes(f.type))) return '请选择 PNG、JPEG 或 WebP 图片。';
  if (files.some(f => f.size > 8 * 1024 * 1024)) return '单张图片不得超过 8MB，已选图片保持不变。';
  if (files.reduce((n, f) => n + f.size, 0) > 24 * 1024 * 1024) return '本批图片合计不得超过 24MB，已选图片保持不变。';
  return null;
}

export function groupCompetitorDrafts(sources: ImportSource[]): ImportGroup[] {
  const groups = new Map<string, ImportGroup>();
  for (const source of sources) {
    const key = competitorNameKey(source.draft.name);
    if (!key) throw new Error('识别结果缺少店名，请核对图片后重试。');
    const existing = groups.get(key);
    if (!existing) {
      groups.set(key, { ...source, draft: structuredClone(source.draft), images: [...source.images], variants: [source], conflict: source.draft.conflicts.length > 0 });
      continue;
    }
    for (const field of ['monthlyOrders', 'orderText', 'orderKind', 'orderUnit', 'distance', 'category', 'avgTicket', 'rating'] as const) {
      const a = existing.draft[field], b = source.draft[field];
      const known = (v: unknown) => v !== null && v !== '' && v !== 'unknown';
      if (known(a) && known(b) && a !== b) existing.conflict = true;
      if (!known(a) && known(b)) Object.assign(existing.draft, { [field]: b });
    }
    existing.conflict ||= source.draft.conflicts.length > 0;
    existing.variants.push(source);
    existing.images = [...new Set([...existing.images, ...source.images])];
  }
  return [...groups.values()];
}

export type ImportSelection = ImportGroup & { selected: boolean; target: string; resolved: boolean };

export function applyCompetitorDrafts(current: Competitor[], rows: ImportSelection[], platform: string, sampledAt: string): Competitor[] {
  if (!platform.trim() || platform.length > 80 || !/^\d{4}-\d{2}-\d{2}$/.test(sampledAt)) throw new Error('请核对采样平台和日期。');
  const result = [...current];
  const targets = new Set<string>();
  for (const row of rows.filter(r => r.selected)) {
    if (!row.draft.name.trim()) throw new Error('请填写竞店名称。');
    if (row.conflict && !row.resolved) throw new Error(`${row.draft.name}：请先核对月售等冲突。`);
    const index = row.target ? result.findIndex(c => c.id === row.target) : -1;
    if (row.target && index < 0) throw new Error('目标竞店已不存在，请重新选择。');
    if (row.target && targets.has(row.target)) throw new Error('多行不能同时更新同一家竞店，请合并或跳过重复行。');
    if (row.target) targets.add(row.target);
    if (!row.target && result.some(c => competitorNameKey(c.name) === competitorNameKey(row.draft.name) && (!c.sample || c.sample.platform === platform))) throw new Error(`${row.draft.name} 已存在，请明确选择更新或跳过；不同分店请补全店名。`);
    const old = result[index];
    const d = row.draft;
    const confirmed = { ...d, category: d.category || old?.category || '', distance: d.distance ?? old?.sample?.confirmed.distance ?? null,
      monthlyOrders: d.monthlyOrders ?? old?.sample?.confirmed.monthlyOrders ?? null };
    const next: Competitor = {
      ...(old ?? {}), id: old?.id ?? sampleUid(), name: d.name.trim(),
      category: d.category || old?.category || '', distance: d.distance ?? old?.distance ?? 0,
      monthlyOrders: d.monthlyOrders ?? old?.monthlyOrders ?? 0, avgTicket: d.avgTicket ?? old?.avgTicket ?? 0,
      rating: d.rating ?? old?.rating ?? 0, activities: d.activities || old?.activities || '',
      hours: d.hours || old?.hours || '', note: d.note || old?.note || '', hotProducts: old?.hotProducts ?? [],
      sample: { platform: platform.trim(), sampledAt, images: [...new Set([...(old?.sample?.images ?? []), ...row.images])].slice(-12), observed: row.variants[0].draft, confirmed, sources: row.variants },
    };
    if (index >= 0) result[index] = next; else result.push(next);
  }
  return result;
}

export function mergeCompetitorMenu(current: Competitor, products: SampleProduct[], images: string[], platform: string, sampledAt: string, observed = products): Competitor {
  if (!platform.trim() || platform.length > 80 || !/^\d{4}-\d{2}-\d{2}$/.test(sampledAt)) throw new Error('请核对采样平台和日期。');
  const hotProducts = [...current.hotProducts];
  for (const product of products) {
    if (!product.name.trim()) throw new Error('请填写商品名称及规格。');
    const i = hotProducts.findIndex(p => competitorNameKey(p.name) === competitorNameKey(product.name));
    const old = hotProducts[i];
    const next = { id: old?.id ?? sampleUid(), name: product.name.trim(), actualPrice: product.actualPrice ?? old?.actualPrice ?? 0,
      monthlySales: product.monthlySales ?? old?.monthlySales ?? 0,
      note: [old?.note, product.priceText, product.salesText, product.note].filter(Boolean).join('；') };
    if (i >= 0) hotProducts[i] = next; else hotProducts.push(next);
  }
  return { ...current, hotProducts, menuSamples: [...(current.menuSamples ?? []), { platform, sampledAt, images: [...new Set(images)], observed, confirmed: products }] };
}
