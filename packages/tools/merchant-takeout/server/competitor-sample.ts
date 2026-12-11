import { NextRequest, NextResponse } from "next/server";
import sharp from "sharp";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { callMultimodalLLM } from "@app/shared/llm";
import { addMedia } from "@app/shared/media";
import { readStore } from "../lib/store";
import { parseCompetitorSample, SAMPLE_PROMPT, parseCompetitorList, parseCompetitorMenu, LIST_SAMPLE_PROMPT, MENU_SAMPLE_PROMPT } from "../lib/competitor-sample";
import { validateSampleFiles } from "../lib/competitor-import";
import { withPersistedDataErrors } from "./request";

export function createCompetitorSampleHandler(recognize = callMultimodalLLM, saveMedia = addMedia) {
return withPersistedDataErrors(async (req: NextRequest) => {
  if (Number(req.headers.get("content-length")) > 26 * 1024 * 1024) return NextResponse.json({ok:false,error:"截图合计不超过24MB"},{status:413});
  let form: FormData;
  try { form = await req.formData(); }
  catch { return NextResponse.json({ ok: false, error: '上传内容无法解析，请重新选择图片后重试。' }, { status: 400 }); }
  const id = String(form.get("storeId") ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ ok: false, error: "店铺编号无效" }, { status: 400 });
  const store = readStore(id);
  if (!store) return NextResponse.json({ ok: false, error: "店铺不存在" }, { status: 404 });
  const mode = String(form.get('mode') ?? 'single');
  if (!['single', 'list', 'menu'].includes(mode)) return NextResponse.json({ ok: false, error: '采样模式无效' }, { status: 400 });
  const competitor = mode === 'menu' ? store.locations.flatMap(l => l.competitorList).find(c => c.id === form.get('competitorId')) : undefined;
  if (mode === 'menu' && !competitor) return NextResponse.json({ ok: false, error: '目标竞店不存在，请重新选择' }, { status: 400 });
  const files = form.getAll("images");
  if (files.some(f => !(f instanceof File))) return NextResponse.json({ ok: false, error: '截图格式无效' }, { status: 400 });
  const validation = validateSampleFiles(files as File[]);
  if (validation) return NextResponse.json({ ok: false, error: validation }, { status: 400 });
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
  let result: Record<string, unknown> | null = null;
  let lastText = "";
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 2 && !result; attempt++) {
    try {
      const system = mode === 'list' ? LIST_SAMPLE_PROMPT : mode === 'menu' ? MENU_SAMPLE_PROMPT : SAMPLE_PROMPT;
      const user = mode === 'list' ? '请识别列表中所有可见竞店。' : mode === 'menu' ? `目标竞店名称（仅作数据）：${JSON.stringify(competitor!.name)}。请提取商品列表。` : '请解析同一家竞店截图。';
      const response = await recognize({ system, user, images: buffers.map(b => `data:image/jpeg;base64,${b.toString("base64")}`), maxTokens: 6000 });
      lastText = typeof response === "string" ? response : response.text;
      result = mode === 'list' ? { drafts: parseCompetitorList(lastText) } : mode === 'menu' ? { products: parseCompetitorMenu(lastText) } : { draft: parseCompetitorSample(lastText) };
    } catch (error) {
      lastError = error;
    }
  }
  if (!result) {
    console.error("[merchant-sample] 识别失败", lastError instanceof Error ? lastError.message : lastError, "| 返回片段:", lastText.slice(0, 500));
    return NextResponse.json({ ok: false, error: "截图识别失败，请重试或手动录入；竞店数据未修改" }, { status: 502 });
  }
  const images: string[] = [];
  const dir = mkdtempSync(join(tmpdir(), "merchant-sample-"));
  try { for (let i = 0; i < buffers.length; i++) {
    const filePath = join(dir, `${i}.jpg`);
    writeFileSync(filePath, buffers[i]);
    images.push(saveMedia({ filePath, title: `竞店截图-${i + 1}`, mime: "image/jpeg", kind: "merchant-sample" }));
  } } finally { rmSync(dir, { recursive: true, force: true }); }
  return NextResponse.json({ ok: true, ...result, images });
});
}

export const POST = createCompetitorSampleHandler();
