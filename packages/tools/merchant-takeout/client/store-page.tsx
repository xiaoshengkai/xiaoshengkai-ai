"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { BASE } from "../../client/base";
import type { MerchantStore } from "../lib/types";
import Workbench from "./components/workbench";
import { merchantErrorMessage, useMerchantApi } from "./components/api";

export default function StorePage() {
  const { id } = useParams<{ id: string }>();
  const api = useMerchantApi();
  const [store, setStore] = useState<MerchantStore | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setStore(null);
    setNotFound(false);
    setError(null);
    (async () => {
      try {
        const res = await api(`${BASE}/api/tools/merchant-takeout?id=${id}`);
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (res.ok && data.ok) setStore(data.store);
        else if (res.status === 404) setNotFound(true);
        else if (res.status !== 401) setError(data.error || "店铺加载失败，请重试");
      } catch (e) {
        if (!cancelled) setError(merchantErrorMessage(e, "店铺加载失败，请重试"));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [api, id]);

  return (
    <div className="flex flex-col h-full">
      <div className="flex-1 overflow-auto">
        {notFound ? (
          <div className="flex flex-col items-center justify-center h-full text-muted-foreground gap-2">
            <span className="text-4xl">🔍</span>
            <p className="text-sm">店铺不存在或已被删除</p>
          </div>
        ) : error ? (
          <div className="flex flex-col items-center justify-center h-full text-muted-foreground gap-2">
            <span className="text-4xl">⚠️</span>
            <p className="text-sm text-orange">{error}</p>
          </div>
        ) : store ? (
          <Workbench initialStore={store} />
        ) : (
          <div className="flex flex-col items-center justify-center h-full text-muted-foreground gap-2">
            <span className="text-3xl">🏪</span>
            <p className="text-sm">加载中…</p>
          </div>
        )}
      </div>
    </div>
  );
}
