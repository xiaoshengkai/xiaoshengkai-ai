export default function MerchantLoading({ list = false }: { list?: boolean }) {
  return <div role="status" aria-live="polite" className="flex min-h-64 flex-col items-center justify-center gap-3 pt-8 text-muted-foreground">
    <span aria-hidden="true" className="h-6 w-6 rounded-full border-2 border-orange/20 border-t-orange motion-safe:animate-spin" />
    <p className="text-xs">{list?'正在读取店铺列表':'正在读取店铺数据'}</p>
  </div>;
}
