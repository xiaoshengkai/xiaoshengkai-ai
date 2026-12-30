import test from 'node:test';
import assert from 'node:assert/strict';
import { generateImage } from '../llm/providers/volcengine.js';

test('Seedream 正式型号、透明参数和旧别名迁移', async () => {
  const original = global.fetch;
  process.env.VOLCENGINE_API_KEY ||= 'test-only';
  const requests = [];
  global.fetch = async (_url, options) => { requests.push(JSON.parse(options.body)); return new Response(JSON.stringify({ data: [{ url: 'https://example.test/image.png' }] })); };
  try {
    for (const [model, expected] of [['doubao-seedream-5.5', 'doubao-seedream-5-5-261028'], ['doubao-seedream-5.0-pro', 'doubao-seedream-5-0-pro-260628'], ['doubao-seedream-5.0-flash', 'doubao-seedream-5-0-flash-260915']]) {
      await generateImage('测试', { model });
      assert.equal(requests.at(-1).model, expected);
      assert.equal(requests.at(-1).stream, false);
    }
    await generateImage('透明贴纸', { model: 'doubao-seedream-5-5-261028', background: 'transparent' });
    assert.equal(requests.at(-1).background, 'transparent');
    assert.equal(requests.at(-1).output_format, 'png');
    await assert.rejects(generateImage('透明', { model: 'doubao-seedream-5.0-pro', background: 'transparent' }), /透明/);
  } finally { global.fetch = original; }
});
