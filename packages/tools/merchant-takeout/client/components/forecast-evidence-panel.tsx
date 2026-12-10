import { CheckCircle2, AlertTriangle, SlidersHorizontal } from 'lucide-react';

type Evidence = { basis: string[]; missing: string[]; assumptions: string[] };

function readable(text: string) {
  return text.replace(/ordersPerUnit/g, '每户／人订单强度')
    .replace(/priceCharge/g, '按价格计费规则').replace(/orderShare/g, '订单份额')
    .replace(/correction/g, '销量校正系数')
    .replace(/(?<![\w/])\d+\.\d{3,}(?![\w/])/g, value => Number(value).toLocaleString('zh-CN', { maximumFractionDigits: 2 }));
}

export default function ForecastEvidencePanel({ evidence }: { evidence: Evidence }) {
  const seen = new Set<string>();
  // 先列缺口，同一条说明不再重复出现在依据、假设两栏。
  const unique = (values: string[]) => values.map(readable).map(s => s.trim()).filter(s => {
    const key = s.replace(/[\s，,；;。]/g, '');
    if (!key || seen.has(key)) return false;
    seen.add(key); return true;
  });
  const missing = unique(evidence.missing);
  const assumptions = unique(evidence.assumptions);
  const basis = unique(evidence.basis);
  const groups = [
    { title: '数据依据', description: '本次测算参考了什么', rows: basis, icon: CheckCircle2, color: 'text-primary', empty: '暂无额外依据说明' },
    { title: '待补资料', description: '补齐后可减少测算不确定性', rows: missing, icon: AlertTriangle, color: 'text-orange', empty: '未列出待补资料，不代表资料已经完整' },
    { title: '情景假设', description: '这些条件尚未经过实际经营验证', rows: assumptions, icon: SlidersHorizontal, color: 'text-muted-foreground', empty: '暂无额外假设说明' },
  ];
  return <details className="rounded-xl border border-border bg-card text-xs">
    <summary className="cursor-pointer px-4 py-3 font-bold text-foreground">
      测算依据与资料质量
      <span className="ml-2 inline-flex flex-wrap gap-2 font-normal text-[11px] text-muted-foreground">
        <span>依据 {basis.length}</span><span className={missing.length ? 'text-orange' : ''}>待补 {missing.length}</span><span>假设 {assumptions.length}</span>
      </span>
    </summary>
    <div className="grid gap-3 border-t border-border p-3 sm:p-4 lg:grid-cols-3">
      {groups.map(({ title, description, rows, icon: Icon, color, empty }) => <section key={title} className="min-w-0 rounded-lg border border-border bg-muted/10 p-3">
        <h4 className={`flex items-center gap-2 font-bold ${color}`}><Icon className="h-4 w-4 shrink-0" />{title}<span className="ml-auto rounded-full bg-muted px-2 py-0.5 text-[10px] tabular-nums">{rows.length}</span></h4>
        <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">{description}</p>
        <ul className="mt-3 space-y-3">{rows.slice(0, 3).map((row, i) => <li key={i} className="flex gap-2 leading-relaxed text-foreground"><span className={`mt-1.5 h-1 w-1 shrink-0 rounded-full bg-current ${color}`} /><span className="min-w-0 break-words">{row}</span></li>)}</ul>
        {!rows.length && <p className="mt-3 text-muted-foreground">{empty}</p>}
        {rows.length > 3 && <details className="mt-3 border-t border-border pt-2"><summary className="cursor-pointer text-muted-foreground">其余 {rows.length - 3} 条说明</summary><ul className="mt-2 space-y-3">{rows.slice(3).map((row, i) => <li key={i} className="break-words leading-relaxed">{row}</li>)}</ul></details>}
      </section>)}
    </div>
    <details className="mx-4 mb-3 border-t border-border pt-2 text-muted-foreground"><summary className="cursor-pointer text-[11px]">查看完整原始说明</summary><pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap break-words rounded bg-muted/30 p-3 font-sans text-[11px] leading-relaxed">{JSON.stringify(evidence, null, 2)}</pre></details>
  </details>;
}
