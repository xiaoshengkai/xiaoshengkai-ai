import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCompetitorSample, parseCompetitorList, parseCompetitorMenu } from '../merchant-takeout/lib/competitor-sample';
import { groupCompetitorDrafts, applyCompetitorDrafts, mergeCompetitorMenu, validateSampleFiles } from '../merchant-takeout/lib/competitor-import';
import { merchantStoreV5Schema } from '../merchant-takeout/lib/schema';
import { createEmptyStore } from '../merchant-takeout/lib/defaults';

const sample = (name: string, orders = 900) => parseCompetitorSample(JSON.stringify({ name, monthlyOrders: orders, orderText: `${orders}+`, orderKind: 'lower-bound' }));
const token = 'abcdefghijklmnop';

test('列表与菜单模式分开解析，数组结构错误不能伪装识别成功', () => {
  const list = parseCompetitorList(JSON.stringify({ competitors: [{ name: '炸鸡A', monthlyOrders: '900', orderText: '900+', orderKind: 'lower-bound' }, { name: '炸鸡B' }] }));
  assert.equal(list.length, 2);
  assert.equal(list[0].monthlyOrders, 900);
  assert.equal(list[0].orderKind, 'lower-bound');
  const menu = parseCompetitorMenu(JSON.stringify({ products: [{ name: '全鸡（大份）', actualPrice: '20', salesText: '200+' }] }));
  assert.equal(menu[0].actualPrice, 20);
  assert.equal(menu[0].salesText, '200+');
  assert.throws(() => parseCompetitorList('{}'), /竞店列表/);
  assert.throws(() => parseCompetitorMenu('[]'), /商品列表/);
  assert.throws(() => parseCompetitorMenu('{"products":[{}]}'), /名称/);
});

test('滚动列表同分店归组、不同分店保留，冲突不取最大值', () => {
  const groups = groupCompetitorDrafts([
    { draft: sample('三口炸鸡（银泰店）'), images: [token] },
    { draft: sample('三口炸鸡(银泰店)', 2000), images: ['qrstuvwxyzabcdef'] },
    { draft: sample('三口炸鸡(皋埠店)'), images: [token] },
  ]);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].conflict, true);
  assert.equal(groups[0].draft.monthlyOrders, 900);
  assert.equal(groups[0].images.length, 2);
  assert.throws(() => applyCompetitorDrafts([], [{ ...groups[0], selected: true, target: '', resolved: false }], '淘宝闪购', '2026-12-11'), /冲突/);
});

test('建档可保留未知字段，更新明确目标且不覆盖菜单，跳过行不写入', () => {
  const [group] = groupCompetitorDrafts([{ draft: sample('店A'), images: [token] }]);
  const added = applyCompetitorDrafts([], [{ ...group, selected: true, target: '', resolved: true }], '淘宝闪购', '2026-12-11');
  added[0].hotProducts = [{ id: 'dish', name: '鸡腿', actualPrice: 12, monthlySales: 100, note: '原有' }];
  const updated = applyCompetitorDrafts(added, [{ ...group, draft: sample('店A', 1200), selected: true, target: added[0].id, resolved: true }], '淘宝闪购', '2026-12-11');
  assert.equal(updated[0].monthlyOrders, 1200);
  assert.deepEqual(updated[0].hotProducts, added[0].hotProducts);
  assert.deepEqual(applyCompetitorDrafts(added, [{ ...group, selected: false, target: '', resolved: true }], '淘宝闪购', '2026-12-11'), added);
});

test('补菜单按完整名称合并，不动店铺月售与采样，保留规格和菜单来源', () => {
  const [group] = groupCompetitorDrafts([{ draft: sample('店A'), images: [token] }]);
  const [store] = applyCompetitorDrafts([], [{ ...group, selected: true, target: '', resolved: true }], '淘宝闪购', '2026-12-11');
  store.hotProducts = [{ id: 'old', name: '鸡腿（大份）', actualPrice: 12, monthlySales: 100, note: '' }];
  const product = { name: '鸡腿（大份）', actualPrice: 15, monthlySales: null, priceText: '会员15元', salesText: '', note: '' };
  const next = mergeCompetitorMenu(store, [product, { ...product, name: '鸡腿（小份）' }], [token], '淘宝闪购', '2026-12-11');
  assert.equal(next.monthlyOrders, 900);
  assert.deepEqual(next.sample, store.sample);
  assert.equal(next.hotProducts.length, 2);
  assert.equal(next.hotProducts[0].id, 'old');
  assert.equal(next.hotProducts[0].actualPrice, 15);
  assert.equal(next.hotProducts[0].monthlySales, 100);
  assert.equal(next.menuSamples?.[0].observed[0].priceText, '会员15元');
  const schema = merchantStoreV5Schema.shape.locations.element.shape.competitorList.element;
  assert.deepEqual(schema.parse(next), next);
  assert.doesNotThrow(() => merchantStoreV5Schema.parse(createEmptyStore('旧店兼容')));
});

test('选图限制统一，数量、单张、总量超限不截断', () => {
  const image = { size: 1024, type: 'image/png' };
  assert.equal(validateSampleFiles(Array(12).fill(image)), null);
  assert.match(validateSampleFiles(Array(13).fill(image))!, /12/);
  assert.match(validateSampleFiles([{ ...image, size: 9 * 1024 * 1024 }])!, /8MB/);
  assert.match(validateSampleFiles(Array(4).fill({ ...image, size: 7 * 1024 * 1024 }))!, /24MB/);
  assert.match(validateSampleFiles([{ size: 20, type: 'text/html' }])!, /PNG/);
});
