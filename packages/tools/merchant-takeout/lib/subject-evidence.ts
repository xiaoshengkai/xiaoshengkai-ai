import { z } from "zod";

export const subjectEvidenceSchema = z.strictObject({
  value: z.number().finite().positive(), unit: z.enum(["households", "people"]),
  metric: z.enum(["planned-households", "occupied-households", "residents", "students", "workers", "young-people"]),
  scope: z.string().min(1).max(300), date: z.string().max(100),
  sourceUrl: z.string().url().refine(v => /^https?:/.test(v)),
  quote: z.string().min(4).max(1000),
});
export type SubjectEvidence = z.infer<typeof subjectEvidenceSchema>;

/** 引用须来自实际抓取正文，模型自报链接和无原文数字不得作为候选。 */
export function parseSubjectEvidence(text: string, sources: Array<{ url: string; text: string }>): SubjectEvidence[] {
  const body = JSON.parse(text.trim().replace(/^```(?:json)?\s*/, "").replace(/\s*```$/, ""));
  const rows = z.strictObject({ candidates: z.array(subjectEvidenceSchema).max(12) }).parse(body).candidates;
  return rows.filter(r => {
    const source = sources.find(s => s.url === r.sourceUrl);
    const compact = (s: string) => s.replace(/\s|,/g, "");
    return source && compact(source.text).includes(compact(r.quote))
      && compact(r.quote).includes(String(r.value));
  });
}
