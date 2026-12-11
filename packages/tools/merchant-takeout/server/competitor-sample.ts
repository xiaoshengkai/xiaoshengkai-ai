import { NextRequest, NextResponse } from "next/server";
import sharp from "sharp";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { callMultimodalLLM } from "@app/shared/llm";
import { addMedia } from "@app/shared/media";
import { readStore } from "../lib/store";
import { parseCompetitorSample, SAMPLE_PROMPT } from "../lib/competitor-sample";
import { withPersistedDataErrors } from "./request";

export const POST = withPersistedDataErrors(async (req: NextRequest) => {
  if (Number(req.headers.get("content-length")) > 26 * 1024 * 1024) return NextResponse.json({ok:false,error:"截图合计不超过24MB"},{status:413});
  const form = await req.formData();
  const id = String(form.get("storeId") ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ ok: false, error: "店铺编号无效" }, { status: 400 });
  if (!readStore(id)) return NextResponse.json({ ok: false, error: "店铺不存在" }, { status: 404 });
  const files = form.getAll("images");
  if (!files.length || files.length > 6 || files.some(f => !(f instanceof File) || f.size > 8 * 1024 * 1024) || (files as File[]).reduce((sum,f)=>sum+f.size,0)>24*1024*1024)
    return NextResponse.json({ ok: false, error: "请上传 1–6 张截图，每张不超过 8MB" }, { status: 400 });
  const buffers: Buffer[] = [];
  try {
    for (const file of files as File[]) {
      const source = Buffer.from(await file.arrayBuffer());
      const meta = await sharp(source, { limitInputPixels: 40_000_000 }).metadata();
      if (!["png", "jpeg", "webp"].includes(meta.format ?? "")) throw new Error("format");
      buffers.push(await sharp(source, { limitInputPixels: 40_000_000 }).rotate().resize({ width: 2000, height: 4000, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 90 }).toBuffer());
    }
  } catch { return NextResponse.json({ ok: false, error: "截图须为有效 PNG、JPEG 或 WebP 图片" }, { status: 400 }); }
  // ponytail: 视觉模型偶发返回空/非 JSON，重试一次兜瞬时抖动；仍失败再报错。
  let draft: ReturnType<typeof parseCompetitorSample> | null = null;
  let lastText = "";
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 2 && !draft; attempt++) {
    try {
      const response = await callMultimodalLLM({ system: SAMPLE_PROMPT, user: "请解析同一家竞店截图。", images: buffers.map(b => `data:image/jpeg;base64,${b.toString("base64")}`), maxTokens: 6000 });
      lastText = typeof response === "string" ? response : response.text;
      draft = parseCompetitorSample(lastText);
    } catch (error) {
      lastError = error;
    }
  }
  if (!draft) {
    console.error("[merchant-sample] 识别失败", lastError instanceof Error ? lastError.message : lastError, "| 返回片段:", lastText.slice(0, 500));
    return NextResponse.json({ ok: false, error: "截图识别失败，请重试或手动录入；竞店数据未修改" }, { status: 502 });
  }
  const images: string[] = [];
  const dir = mkdtempSync(join(tmpdir(), "merchant-sample-"));
  try { for (let i = 0; i < buffers.length; i++) {
    const filePath = join(dir, `${i}.jpg`);
    writeFileSync(filePath, buffers[i]);
    images.push(addMedia({ filePath, title: `竞店截图-${i + 1}`, mime: "image/jpeg", kind: "merchant-sample" }));
  } } finally { rmSync(dir, { recursive: true, force: true }); }
  return NextResponse.json({ ok: true, draft, images });
});
