import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { designStateSchema, designDraftSchema, type DesignKind, type DesignDraft, type DesignState, type DesignRecord } from './design';
import { InvalidPersistedDataError, persistedDataIssues } from './data-error';

const ROOT = process.env.MERCHANT_TAKEOUT_DESIGNS_DIR || path.resolve(process.cwd(), '../..', 'data/merchant-takeout/designs');
export function designDir(storeId: string, kind: DesignKind): string {
  if (!/^[0-9a-f-]{36}$/i.test(storeId) || !['menu', 'sign'].includes(kind)) throw new Error('非法制作路径');
  return path.join(ROOT, storeId, kind);
}
export function designAssetPath(storeId: string, kind: DesignKind, id: string, format: 'png' | 'pdf'): string {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error('非法记录 ID');
  return path.join(designDir(storeId, kind), `${id}.${format}`);
}
export function readDesignState(storeId: string, kind: DesignKind): DesignState {
  const file = path.join(designDir(storeId, kind), 'index.json');
  if (!existsSync(file)) return { revision: 0, draft: null, publishedId: null, records: [] };
  try { return designStateSchema.parse(JSON.parse(readFileSync(file, 'utf8'))); }
  catch (error) { throw new InvalidPersistedDataError('Design', persistedDataIssues(error)); }
}
function writeState(storeId: string, kind: DesignKind, state: DesignState): DesignState {
  const next = designStateSchema.parse(state);
  const dir = designDir(storeId, kind);
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'index.json'), tmp = `${file}.${randomUUID()}.tmp`;
  writeFileSync(tmp, JSON.stringify(next)); renameSync(tmp, file);
  return next;
}
export function saveDesignDraft(storeId: string, kind: DesignKind, draft: DesignDraft, revision: number): DesignState {
  const state = readDesignState(storeId, kind);
  if (revision !== state.revision) throw new Error('制作资料已更新，请重新打开后修改');
  state.draft = designDraftSchema.parse(draft);
  state.revision++;
  return writeState(storeId, kind, state);
}
export function addDesignRecord(storeId: string, kind: DesignKind): DesignRecord {
  const state = readDesignState(storeId, kind);
  if (!state.draft) throw new Error('请先保存制作内容');
  if (kind === 'menu' && !state.draft.items.length) throw new Error('请先添加线下菜单商品');
  if (state.records.some(r => r.status === 'generating' && Date.now() - r.createdAt < 600000)) throw new Error('已有生成任务，请等待完成');
  const record: DesignRecord = { id: randomUUID(), name: `${kind === 'menu' ? '菜单' : '门头'} ${state.records.length + 1}`, createdAt: Date.now(), status: 'generating', error: null, input: structuredClone(state.draft) };
  state.records.unshift(record); writeState(storeId, kind, state);
  return record;
}
export function updateDesignRecord(storeId: string, kind: DesignKind, id: string, patch: Partial<Pick<DesignRecord, 'name' | 'status' | 'error'>>): void {
  const state = readDesignState(storeId, kind), record = state.records.find(r => r.id === id);
  if (!record) return;
  Object.assign(record, patch); writeState(storeId, kind, state);
}
export function publishDesignRecord(storeId: string, kind: DesignKind, id: string): DesignState {
  const state = readDesignState(storeId, kind);
  if (!state.records.some(r => r.id === id && r.status === 'ready')) throw new Error('记录未完成，不能发布');
  state.publishedId = id; return writeState(storeId, kind, state);
}
export function deleteDesignRecord(storeId: string, kind: DesignKind, id: string, confirm: boolean): DesignState {
  const state = readDesignState(storeId, kind);
  if (state.publishedId === id && !confirm) throw new Error('请确认撤下正在展示的成品');
  if (state.publishedId === id) state.publishedId = null;
  state.records = state.records.filter(r => r.id !== id);
  const next = writeState(storeId, kind, state);
  for (const format of ['png', 'pdf'] as const) rmSync(designAssetPath(storeId, kind, id, format), { force: true });
  return next;
}
export function deleteDesignData(storeId: string): void {
  rmSync(path.dirname(designDir(storeId, 'menu')), { recursive: true, force: true });
}
