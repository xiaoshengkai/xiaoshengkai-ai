import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyStore } from '../merchant-takeout/lib/defaults';
import { initialDesignDraft, bindDesignTemplate, newDesignItem } from '../merchant-takeout/lib/design';
import { readDesignState, saveDesignDraft, addDesignRecord, updateDesignRecord, publishDesignRecord, deleteDesignRecord } from '../merchant-takeout/lib/design-store';
import { NextRequest } from 'next/server';
import { createDesignHandlers } from '../merchant-takeout/server/design';
import { createStore } from '../merchant-takeout/lib/store';

test('HTTP 非安全上下文缺少 crypto.randomUUID 时仍可新增商品', () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  try {
    Object.defineProperty(globalThis, 'crypto', { configurable: true, value: {} });
    const a = newDesignItem(), b = newDesignItem();
    assert.ok(a.id); assert.notEqual(a.id, b.id); assert.equal(a.name, '新商品');
  } finally { if (descriptor) Object.defineProperty(globalThis, 'crypto', descriptor); }
});

test('线下菜单保存后独立维护，空菜单也不会重新同步；并发旧 revision 拒绝', () => {
  const store = createEmptyStore('测试店');
  store.products.push({ id: 'p1', name: '炸鸡', price: 18, packagingFee: 0, recipe: [], optionGroups: [] });
  const draft = initialDesignDraft(store, 'menu');
  assert.equal(draft.items[0].price, 18);
  const state = saveDesignDraft(store.id, 'menu', { ...draft, items: [] }, 0);
  assert.deepEqual(readDesignState(store.id, 'menu').draft?.items, []);
  assert.throws(() => saveDesignDraft(store.id, 'menu', draft, 0), /已更新/);
  assert.equal(state.revision, 1);
});

test('每次生成保留输入快照，未完成不能发布；删除发布版本需确认', () => {
  const store = createEmptyStore('测试店');
  const draft = initialDesignDraft(store, 'sign');
  saveDesignDraft(store.id, 'sign', draft, 0);
  const record = addDesignRecord(store.id, 'sign');
  assert.throws(() => publishDesignRecord(store.id, 'sign', record.id), /未完成/);
  updateDesignRecord(store.id, 'sign', record.id, { status: 'ready' });
  publishDesignRecord(store.id, 'sign', record.id);
  saveDesignDraft(store.id, 'sign', { ...draft, name: '另一个店名' }, readDesignState(store.id, 'sign').revision);
  assert.equal(readDesignState(store.id, 'sign').records[0].input.name, '测试店');
  assert.throws(() => deleteDesignRecord(store.id, 'sign', record.id, false), /撤下/);
  deleteDesignRecord(store.id, 'sign', record.id, true);
  assert.equal(readDesignState(store.id, 'sign').publishedId, null);
});

test('AI 模板只能绑定可信商品且拒绝脚本、外链和重复数据槽', () => {
  const store = createEmptyStore('<店名>');
  const draft = initialDesignDraft(store, 'menu');
  draft.items = [{ id: 'p1', name: '<炸鸡>', price: 17.88, group: '招牌', description: '两块', featured: true }];
  const html = bindDesignTemplate('<main><h1>{{name}}</h1>{{menu}}</main>', 'main{padding:20px}', draft, 'menu');
  assert.ok(html.includes('&lt;炸鸡&gt;'));
  assert.ok(html.includes('17.88'));
  assert.ok(!html.includes('<炸鸡>'));
  for (const template of ['<script>alert(1)</script>{{menu}}', '<img src="https://x.test">{{menu}}', '{{menu}}{{menu}}', '<div class=x onclick=alert(1)>{{name}}{{menu}}</div>', '<div hidden>{{name}}{{menu}}</div>']) {
    assert.throws(() => bindDesignTemplate(template, '', draft, 'menu'));
  }
  assert.throws(() => bindDesignTemplate('<h1>{{name}}</h1>{{menu}}', '', { ...draft, footer: '请当面核对价格' }, 'menu'), /footer/);
});

test('HTTP 生成先保存独立草稿，后台执行由宿主调度；记录更新不使草稿产生假冲突', async () => {
  const store = createStore('接口测试店');
  let scheduled = 0;
  const handlers = createDesignHandlers(() => { throw new Error('不应在请求内调用模型'); }, () => { scheduled++; });
  const request = (body: unknown) => new NextRequest('http://localhost/api/design', { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });
  const draft = initialDesignDraft(store, 'sign');
  const response = await handlers.POST(request({ action: 'generate', storeId: store.id, kind: 'sign', draft, revision: 0 }));
  assert.equal(response.status, 200);
  assert.equal(scheduled, 1);
  const { state } = await response.json();
  assert.equal(state.records[0].status, 'generating');
  updateDesignRecord(store.id, 'sign', state.records[0].id, { status: 'failed', error: '模型不可用' });
  assert.equal(readDesignState(store.id, 'sign').revision, state.revision);
  const saved = await handlers.POST(request({ action: 'save', storeId: store.id, kind: 'sign', draft: { ...draft, subtitle: '线下' }, revision: state.revision }));
  assert.equal(saved.status, 200);
  const stale = await handlers.POST(request({ action: 'save', storeId: store.id, kind: 'sign', draft, revision: state.revision }));
  assert.equal(stale.status, 409);
  const invalid = await handlers.POST(request({ action: 'save', storeId: '../bad', kind: 'sign', draft, revision: 0 }));
  assert.equal(invalid.status, 400);
});
