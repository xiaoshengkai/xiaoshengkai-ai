import test from 'node:test';
import assert from 'node:assert/strict';
import { getModelContextWindow, MODEL_CATALOG } from '../llm/models.js';

test('模型窗口集中维护，具体型号匹配并支持端点覆盖', () => {
  assert.equal(getModelContextWindow('MiniMax-M4'), 1_000_000);
  assert.equal(getModelContextWindow('deepseek-v4-pro'), 1_000_000);
  assert.equal(getModelContextWindow('glm-5.2'), 1_000_000);
  assert.equal(getModelContextWindow('future-model'), 32_768);
  assert.equal(getModelContextWindow('MiniMax-M4', { 'MiniMax-M4': 128_000 }), 128_000);
  assert.equal(getModelContextWindow('MiniMax-M4', { 'MiniMax-M4': NaN }), 1_000_000);
  assert.ok(MODEL_CATALOG['minimax-m4'].source.startsWith('https://'));
});
