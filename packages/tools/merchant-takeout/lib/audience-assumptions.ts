import { z } from 'zod';
const assumption=z.strictObject({ size:z.number().finite().positive(),youngShare:z.number().min(0).max(1),frequency:z.number().finite().nonnegative(),reachable:z.number().min(0).max(1) });
export const audiencePotentialSchema=z.strictObject({students:assumption,residents:assumption,workers:assumption,householdPeople:z.number().finite().positive()});
export type AudiencePotentialAssumptions=z.infer<typeof audiencePotentialSchema>;
// 待用户校正的起始情景，不是人口调查或行业统计。
export const DEFAULT_AUDIENCE_POTENTIAL:AudiencePotentialAssumptions={students:{size:8000,youngShare:.95,frequency:2.5,reachable:.7},residents:{size:500,youngShare:.3,frequency:1.2,reachable:.9},workers:{size:500,youngShare:.6,frequency:1.5,reachable:.8},householdPeople:2.5};
