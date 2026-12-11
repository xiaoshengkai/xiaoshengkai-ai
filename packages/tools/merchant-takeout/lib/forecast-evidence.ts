import type { MerchantStore, Competitor } from "./types";
import type { ForecastAssumptions } from "./types";

export const DEFAULT_FORECAST_ASSUMPTIONS: ForecastAssumptions = {
  captureLow: .3, captureBase: .5, captureHigh: .8,
  promotionBudget: 0, incrementalCostLow: null, incrementalCostBase: null, incrementalCostHigh: null,
  dailyCapacity: null, operatingDays: 30,
};

/** 同名同平台仅计一次。截图单位不明/件数不能作为订单锚点；下限独立展示。 */
export function comparableEvidence(store: MerchantStore) {
  const location = store.locations.find(l => l.selected);
  const seen = new Set<string>();
  const included: Competitor[] = [];
  const excluded: string[] = [];
  for (const c of location?.competitorList ?? []) {
    const key = `${c.sample?.platform ?? ''}:${c.name.trim().toLowerCase()}`;
    const observed = c.sample?.confirmed;
    const reason = seen.has(key) ? '同名同平台重复样本' : !sameCategory(store.profile.category, c.category) ? '品类不匹配或未填写' : !(c.monthlyOrders > 0) ? '月售未知'
      : observed?.orderUnit === 'items' ? '月售为商品件数，不能当订单锚点'
      : observed?.distance === null ? '距离未知，需核对是否可比'
      : c.distance > (location?.deliveryRadius ?? 0) ? '超出配送范围' : '';
    if (reason) { excluded.push(`${c.name || '未命名'}：${reason}`); continue; }
    seen.add(key); included.push(c);
  }
  const values = included.map(c=>c.monthlyOrders).sort((a,b)=>a-b);
  const quantile = (q: number) => values.length ? values[Math.round((values.length-1)*q)] : 0;
  const hasLowerBound = included.some(c => c.sample?.confirmed?.orderKind === 'lower-bound');
  return { included, excluded, conservative: quantile(.25), baseline: quantile(.5), optimistic: quantile(.75),
    basis: included.map(c=>`${c.name}：${c.monthlyOrders} 单/月${c.sample?.confirmed?.orderKind === 'lower-bound' ? '（下限）' : ''}，${c.distance}km，${c.sample ? `${c.sample.platform} ${c.sample.sampledAt}` : '手工录入，采样日期未提供'}`),
    warnings: [ ...(included.length < 3 ? ['可比竞店少于3家，样本不足；区间不是统计置信区间'] : []),
      ...(hasLowerBound ? ['部分锚点月售为平台展示下限（如「2000+」），按该下限值作保守估算'] : []),
      '竞店展示月售可能含推广与老客，不代表本店自然单；默认不额外叠加推广订单',
      '竞店经营阶段与采样季节可能不同；新店爬坡、价格与季节系数均为待验证情景假设' ] };
}

// 品类同类判定：精确子串 或 任意 ≥2 字公共子串（「炸鸡汉堡」∩「炸鸡炸物」=「炸鸡」）
function sameCategory(a: string, b: string): boolean {
  const x = a.trim(), y = b.trim();
  if (!x || !y) return false;
  if (x.includes(y) || y.includes(x)) return true;
  const [s, l] = x.length <= y.length ? [x, y] : [y, x];
  for (let i = 0; i <= s.length - 2; i++) {
    for (let j = i + 2; j <= s.length; j++) {
      if (l.includes(s.slice(i, j))) return true;
    }
  }
  return false;
}
