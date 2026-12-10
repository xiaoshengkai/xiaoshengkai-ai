/**
 * 外卖开店模拟器 — 周边客群构成推断
 * 纯函数、无副作用。依据 POI 名称关键词分类 + poiStats 分类统计，
 * 产出客群占比建议（合计 100），但必须由用户校正并确认。
 * 规则：
 * 1. 「学校」类 POI 不直接等同大学生：只有名称明确命中高校才计入。
 * 2. 有 poiStats 时住宅/写字楼/商场只按分类统计计数，名称样本不重复累计（高校名称除外——stats 不含高校分类）。
 * 3. 优先归组主体的相对档位与距离信号；无主体时旧 POI 仅作低可信线索，不设高校下限或品类加成。
 */
import type { StoreLocation, AudienceMix, AudienceBucket, DeliveryDemandModel } from "./types";
import { activeDemandSubjects, effectiveDistanceKm, destinationDistanceWeight, SIZE_CLASS_WEIGHTS } from "./delivery-demand";

export type { AudienceBucket };

const STUDENT_KEYWORDS = ["大学", "学院", "职业技术", "高等专科", "大学城", "学生公寓", "师范", "医科大学", "理工学院"];
const WORKER_KEYWORDS = ["写字楼", "产业园", "办公楼", "科技园", "商务", "软件园", "创业园", "大厦", "总部", "孵化器"];
const RESIDENT_KEYWORDS = ["住宅", "小区", "公寓", "社区", "花园", "苑", "家园", "新村", "宿舍", "家属院", "城中村"];
const SHOPPER_KEYWORDS = ["商场", "购物中心", "步行街", "景区", "火车站", "高铁", "地铁站", "商圈", "广场", "万达", "万象城", "大悦城", "奥莱", "商业街"];

/** 分类单条 POI 名称；无法归类返回 null */
export function classifyPoi(name: string): AudienceBucket | null {
  const n = name || "";
  if (STUDENT_KEYWORDS.some((k) => n.includes(k))) return "students";
  if (WORKER_KEYWORDS.some((k) => n.includes(k))) return "workers";
  if (RESIDENT_KEYWORDS.some((k) => n.includes(k))) return "residents";
  if (SHOPPER_KEYWORDS.some((k) => n.includes(k))) return "shoppers";
  return null;
}

function emptyMix(): Omit<AudienceMix, "confirmed"> {
  return { students: 0, workers: 0, residents: 0, shoppers: 0, other: 0 };
}

/** 归一化到 100（整数，余数归给最大项） */
export function normalizeMix(partial: Omit<AudienceMix, "confirmed">): Omit<AudienceMix, "confirmed"> {
  const keys: AudienceBucket[] = ["students", "workers", "residents", "shoppers", "other"];
  const total = keys.reduce((s, k) => s + Math.max(0, partial[k]), 0);
  if (total <= 0) return emptyMix();
  const scaled: Record<string, number> = {};
  let acc = 0;
  for (const k of keys) {
    scaled[k] = Math.floor((Math.max(0, partial[k]) / total) * 100);
    acc += scaled[k];
  }
  const largest = [...keys].sort((a, b) => scaled[b] - scaled[a])[0];
  scaled[largest] += 100 - acc;
  return { students: scaled.students, workers: scaled.workers, residents: scaled.residents, shoppers: scaled.shoppers, other: scaled.other };
}

/** 校验占比合计是否等于 100 */
export function isMixComplete(mix: AudienceMix): boolean {
  const sum = mix.students + mix.workers + mix.residents + mix.shoppers + mix.other;
  return Math.abs(sum - 100) < 1e-9;
}

export function canConfirmAudience(mix: AudienceMix): boolean {
  return isMixComplete(mix);
}

export function normalizeAudience(mix: AudienceMix): AudienceMix {
  return canConfirmAudience(mix) ? mix : { ...mix, confirmed: false };
}

export interface AudienceInference {
  audience: AudienceMix;
  basis: string[];
  confidence: "low" | "medium" | "high";
}

/**
 * 推断周边客群构成：
 * 1. 有 poiStats：住宅/写字楼/商场按分类统计计数；名称样本只用于识别高校（不重复累计）。
 *    无 poiStats（旧数据）：全部按名称关键词分类计数。
 * 2. 不由校园名称推断人口下限，不因品类固定提高学生占比。
 * 3. 归一化到 100。无任何信号返回全 0（低可信）。
 */
export function inferAudienceMix(location: StoreLocation | undefined, category = "", demand?: DeliveryDemandModel): AudienceInference {
  const basis: string[] = [];
  if (location && demand?.locationId === location.id) {
    const counts = emptyMix();
    const rows = activeDemandSubjects(demand.destinations, demand.subjects);
    for (const { subject, destination } of rows) {
      // 不跨户/人数直接比较；只有相对档位参与跨客群信号，数值规模不冒充同单位人口。
      const weight = subject.scale.mode === "class" && subject.scale.sizeClass ? SIZE_CLASS_WEIGHTS[subject.scale.sizeClass] : 3;
      counts[subject.kind] += weight * destinationDistanceWeight(effectiveDistanceKm(location, destination));
    }
    basis.push(`使用 ${demand.radiusKm}km 范围内 ${rows.length} 个启用归组主体，按相对档位和距离加权；不是人口或真实订单比例`);
    basis.push(`${rows.filter(r => r.subject.scale.mode !== 'class').length} 个主体使用默认相对中档；户与人数不跨单位相加`);
    if (!demand.poiSearch?.complete) basis.push("POI 非全量或完整性未知，未对缺失数据外推");
    return { audience: { ...normalizeMix(counts), confirmed: false }, basis, confidence: "low" };
  }
  const names = location?.poi ?? [];
  const ps = location?.poiStats;
  const counts = emptyMix();

  const studentPoi = names.filter((n) => classifyPoi(n) === "students");

  if (ps) {
    // 高校分类不在 poiStats（school 含中小学不映射），名称识别不重复
    counts.students += studentPoi.length;
    counts.residents += Math.max(0, ps.residential || 0);
    counts.workers += Math.max(0, ps.office || 0);
    counts.shoppers += Math.max(0, ps.mall || 0);
    if ((ps.school || 0) > 0) {
      basis.push(`范围内有 ${ps.school} 个学校类 POI，未确认是否高校，不计入大学生`);
    }
  } else {
    for (const n of names) {
      const b = classifyPoi(n);
      if (b) counts[b] += 1;
    }
  }

  if (studentPoi.length > 0) {
    basis.push(`识别到高校类 POI：${studentPoi.slice(0, 3).join("、")}`);
  }
  if (!ps) {
    const workerPoi = names.filter((n) => classifyPoi(n) === "workers");
    if (workerPoi.length > 0) basis.push(`识别到办公类 POI：${workerPoi.slice(0, 3).join("、")}`);
    const residentPoi = names.filter((n) => classifyPoi(n) === "residents");
    if (residentPoi.length > 0) basis.push(`识别到住宅类 POI：${residentPoi.slice(0, 3).join("、")}`);
  }

  const total = Object.values(counts).reduce((s, n) => s + n, 0);
  let mix: Omit<AudienceMix, "confirmed"> = total > 0 ? normalizeMix(counts) : { ...counts };

  basis.push("仅使用选址首批 POI 线索，各类采样口径不一致；建议先完成配送主体管理，不能视为真实客群占比");

  const audience: AudienceMix = { ...mix, confirmed: false };

  let confidence: AudienceInference["confidence"] = "low";
  if (total === 0) basis.push("周边 POI 数据不足，客群占比需手动填写");

  return { audience, basis, confidence };
}
