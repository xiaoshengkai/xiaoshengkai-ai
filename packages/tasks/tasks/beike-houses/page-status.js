// 静态脚本常含 captcha/clogin 模块名，不能据此认定用户正在面对验证墙。
export function pageStatus(html) {
  const visible = html.replace(/<!--[^]*?-->/g, " ")
    .replace(/<(script|style)\b[^>]*>[^]*?<\/\1\s*>/gi, " ");
  const text = visible.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
  const title = /<title\b[^>]*>([^]*?)<\/title>/i.exec(visible)?.[1] || "";
  if (/captcha|安全验证|访问过于频繁|异常访问|人机验证|滑动验证/i.test(title)
    || /安全验证|访问过于频繁|异常访问|人机验证|滑动验证/.test(text)) return "CAPTCHA";
  if (/请先登录|登录后查看/.test(text) || /登录/.test(title)) return "LOGIN_WALL";
  return null;
}
