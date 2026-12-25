/** 手动集成检查：真实 Chromium，默认不调用付费模型；--ai 使用当前宿主模型真实生成。 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';

async function main() {
  const root = mkdtempSync(path.join(os.tmpdir(), 'merchant-design-check-'));
  process.env.MERCHANT_TAKEOUT_DESIGNS_DIR = root;
  const { createEmptyStore } = await import('../merchant-takeout/lib/defaults');
  const { initialDesignDraft, bindDesignTemplate } = await import('../merchant-takeout/lib/design');
  const { saveDesignDraft, addDesignRecord, readDesignState, designAssetPath } = await import('../merchant-takeout/lib/design-store');
  const { renderDesign, generateDesign } = await import('../merchant-takeout/lib/design-render');
  const store = createEmptyStore('旺拾聚·炸鸡');
  store.products = ['炸鸡套餐', '全翅根套餐', '全无骨套餐', '脆皮翅根', '无骨鸡柳', '黄金鸡块', '薯条', '鸡米花', '脆皮年糕', '脆皮烤肠'].map((name, i) => ({ id: `p${i}`, name, price: 17.88 - i, packagingFee: 0, recipe: [], optionGroups: [] }));
  try {
    for (const kind of ['menu', 'sign'] as const) {
      const draft = initialDesignDraft(store, kind);
      draft.subtitle = '吃得落胃'; draft.stamp = '绍兴味'; draft.footer = '现点现炸';
      if (kind === 'menu') draft.items.forEach((item, i) => { item.group = i < 3 ? '招牌套餐' : '单点小食'; item.description = '中份'; });
      saveDesignDraft(store.id, kind, draft, 0);
      const record = addDesignRecord(store.id, kind);
      if (process.argv.includes('--ai')) {
        const { getWorkflowModel } = await import('../../ai-chat/src/lib/core/workflow-model');
        await generateDesign(store.id, kind, record, tier => getWorkflowModel(tier, 'low'));
        const result = readDesignState(store.id, kind).records[0];
        console.log(kind, result.status, result.error);
        assert.equal(result.status, 'ready');
        if (process.env.DESIGN_CHECK_OUTPUT) for (const format of ['png', 'pdf'] as const) writeFileSync(path.join(process.env.DESIGN_CHECK_OUTPUT, `${kind}.${format}`), readFileSync(designAssetPath(store.id, kind, record.id, format)));
      } else {
        const html = bindDesignTemplate(kind === 'menu' ? '<main><header><h1>{{name}}</h1><p>{{subtitle}}</p><span>{{stamp}}</span></header>{{menu}}<footer>{{footer}}</footer></main>' : '<main><h1>{{name}}</h1><p>{{subtitle}}</p><span>{{stamp}}</span><footer>{{footer}}</footer></main>', 'main{height:100%;padding:64px}h1{font-size:64px}header{margin-bottom:40px}.menu-item{margin-top:14px}footer{margin-top:32px}', draft, kind);
        const assets = await renderDesign(html, record, kind);
        assert.ok(assets.png.length > 10000); assert.equal(Buffer.from(assets.pdf).subarray(0, 4).toString(), '%PDF');
        console.log(kind, '真实 Chromium PNG/PDF 渲染通过');
      }
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
