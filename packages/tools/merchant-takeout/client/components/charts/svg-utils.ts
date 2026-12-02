/**
 * 图表坐标计算纯函数（无 React/无副作用）。
 * 处理全零、跨零、空数组等边界，避免 NaN/Infinity 进入 SVG。
 */

export interface Point {
  x: number;
  y: number;
}

/** 线性比例尺：domain → range；全零域返回恒定中点，避免除零 */
export function linearScale(
  domainMin: number,
  domainMax: number,
  rangeMin: number,
  rangeMax: number,
): (value: number) => number {
  const span = domainMax - domainMin;
  if (!Number.isFinite(span) || Math.abs(span) < 1e-12) {
    const mid = (rangeMin + rangeMax) / 2;
    return () => mid;
  }
  return (v: number) => rangeMin + ((v - domainMin) / span) * (rangeMax - rangeMin);
}

/** 生成「好看」的刻度：取整到 1/2/5 × 10^n，避免小数点噪声 */
export function niceTicks(min: number, max: number, count: number): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max) || count < 1) return [];
  if (min === max) return [min];
  const span = max - min;
  const roughStep = span / Math.max(1, count - 1);
  const mag = Math.pow(10, Math.floor(Math.log10(Math.abs(roughStep))));
  const norm = roughStep / mag;
  const step = (norm >= 5 ? 10 : norm >= 2 ? 5 : norm >= 1 ? 2 : 1) * mag;

  const ticks: number[] = [];
  const start = Math.ceil(min / step) * step;
  for (let v = start; v <= max + 1e-9; v += step) {
    ticks.push(Math.abs(v) < 1e-9 ? 0 : Number(v.toFixed(10)));
    if (ticks.length > 20) break;
  }
  return ticks;
}

/** 折线 SVG path（M/L 线段，足够平滑，不引入曲线依赖） */
export function linePath(points: Point[]): string {
  if (points.length === 0) return "";
  return points
    .map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(2)} ${p.y.toFixed(2)}`)
    .join(" ");
}

/** 跨零域边界：给包含 0 的数据求一个包含 0 的显示域 */
export function paddedDomain(values: number[], padRatio = 0.1): { min: number; max: number } {
  if (values.length === 0) return { min: 0, max: 1 };
  let min = Math.min(...values, 0);
  let max = Math.max(...values, 0);
  if (min === max) {
    const pad = Math.abs(min) * padRatio || 1;
    min -= pad;
    max += pad;
  } else {
    const pad = (max - min) * padRatio;
    min -= pad;
    max += pad;
  }
  return { min, max };
}

/** 过滤非有限数，返回有效数组 */
export function finite(values: number[]): number[] {
  return values.filter((v) => Number.isFinite(v));
}
