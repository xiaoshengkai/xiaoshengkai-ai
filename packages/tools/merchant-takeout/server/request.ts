import { NextRequest, NextResponse } from "next/server";
import { gzip } from "node:zlib";
import { promisify } from 'node:util';
import type { z } from "zod";
import { InvalidPersistedDataError } from "../lib/data-error";

const gzipAsync = promisify(gzip);
export async function jsonResponse(req: Request, data: unknown, init?: ResponseInit): Promise<NextResponse> {
  const body = JSON.stringify(data);
  const headers = new Headers(init?.headers);
  headers.set("Content-Type", "application/json");
  if ((req.headers.get("accept-encoding") ?? "").includes("gzip")) {
    headers.set("Content-Encoding", "gzip");
    headers.set('Vary', 'Accept-Encoding');
    return new NextResponse(await gzipAsync(body), { ...init, headers });
  }
  return new NextResponse(body, { ...init, headers });
}

export function persistedDataErrorResponse(error: unknown): NextResponse | null {
  if(error instanceof InvalidPersistedDataError) console.error("[merchant-takeout] persisted_data_invalid",{errorType:error.name,issueCount:error.issues.length});
  return error instanceof InvalidPersistedDataError
    ? NextResponse.json({ ok: false, error: "店铺数据损坏", details: error.issues }, { status: 500 })
    : null;
}

export function withPersistedDataErrors<T extends unknown[]>(handler: (...args: T) => Response | Promise<Response>) {
  return async (...args: T): Promise<Response> => {
    try {
      return await handler(...args);
    } catch (error) {
      const response = persistedDataErrorResponse(error);
      if (response) return response;
      console.error("[merchant-takeout] handler_exception",{handler:handler.name || "anonymous",errorType:error instanceof Error ? error.name : typeof error,code:(error as {code?:string})?.code || null});
      throw error;
    }
  };
}

export async function parseJsonRequest<T extends z.ZodType>(req: NextRequest, schema: T): Promise<z.infer<T> | NextResponse> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "JSON 格式无效", details: [] }, { status: 400 });
  }
  const parsed = schema.safeParse(body);
  return parsed.success
    ? parsed.data
    : NextResponse.json({ ok: false, error: "请求数据无效", details: parsed.error.issues }, { status: 400 });
}
