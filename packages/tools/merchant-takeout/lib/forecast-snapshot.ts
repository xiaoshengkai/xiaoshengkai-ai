import type { AnnualForecastDraft, AnnualSalesForecast } from './types';

/** 路线折线属于当前地图，不属于历史计费快照。主体存一次、月份只存份额。 */
export function compactForecast<T extends AnnualForecastDraft | AnnualSalesForecast>(forecast: T): T {
  if (forecast.demandSnapshot || !forecast.months.every(m => m.demandFlow)) return forecast;
  const first = forecast.months[0].demandFlow!;
  const ids = first.allocations.map(a => a.destination.id);
  if (!forecast.months.every(m => m.demandFlow!.allocations.length === ids.length && m.demandFlow!.allocations.every((a, i) => a.destination.id === ids[i]))) return forecast;
  const facts = (a: typeof first.allocations[number]) => JSON.stringify([a.destination, a.subject, a.distanceKm]);
  const reference = first.allocations.map(facts);
  if (!forecast.months.every(m => m.demandFlow!.allocations.every((a, i) => facts(a) === reference[i]))) return forecast;
  return {
    ...forecast,
    demandSnapshot: first.allocations.map(a => ({
      destination: { id: a.destination.id, name: a.destination.name, kind: a.destination.kind },
      ...(a.subject ? { subject: a.subject } : {}),
      distanceKm: a.distanceKm ?? a.destination.routeDistanceKm ?? 2.5,
    })),
    months: forecast.months.map(({ demandFlow, ...m }) => ({ ...m, demandWeights: { audience: demandFlow!.audience, shares: demandFlow!.allocations.map(a => a.totalOrderShare) } })),
  };
}
