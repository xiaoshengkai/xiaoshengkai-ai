export default function MerchantLoading({ list = false }: { list?: boolean }) {
  return <div role="status" aria-label="正在加载店铺" className="p-4 sm:p-6 space-y-5 max-w-7xl mx-auto w-full">
    <span className="sr-only">正在加载店铺，请稍候</span>
    <div aria-hidden="true" className="space-y-5 motion-safe:animate-pulse">
      <div className="flex justify-between gap-6"><div className="h-8 w-48 bg-muted border-2 border-border" /><div className="h-8 w-24 bg-muted border-2 border-border" /></div>
      {!list && <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">{Array.from({length:6},(_,i)=><div key={i} className="h-12 bg-muted/60 border-2 border-border" />)}</div>}
      <div className={`grid gap-4 ${list ? 'sm:grid-cols-2 lg:grid-cols-3':'lg:grid-cols-[2fr_1fr]'}`}>{Array.from({length:list?6:2},(_,i)=><div key={i} className="brutal bg-card p-5 space-y-4"><div className="h-5 w-1/2 bg-muted"/><div className={`${list?'h-24':'h-64'} bg-muted/50`}/><div className="h-3 w-3/4 bg-muted"/><div className="h-3 w-1/2 bg-muted"/></div>)}</div>
    </div>
  </div>;
}
