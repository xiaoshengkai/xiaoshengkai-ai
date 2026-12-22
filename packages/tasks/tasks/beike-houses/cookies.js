// 仅重放目标URL适用的普通Cookie；分区Cookie需要浏览器上下文，不能自行推断。
export function cookieHeader(jar, target, now = Date.now()) {
  if (jar?.version !== 2 || !Array.isArray(jar.cookies)) throw new Error("Cookie旧格式或无效，请重新运行 export-cookies.js 导出");
  const url = new URL(target);
  if (url.origin !== "https://sx.ke.com") throw new Error("Cookie仅允许用于 https://sx.ke.com");
  const selected = [];
  for (const cookie of jar.cookies) {
    const { name, value, domain, path, expires, secure } = cookie;
    if (typeof name !== "string" || !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name)
      || typeof value !== "string" || /[\x00-\x20\x7f;]/.test(value)
      || typeof domain !== "string" || typeof path !== "string" || !path.startsWith("/")
      || typeof secure !== "boolean" || !Number.isFinite(expires)) throw new Error("Cookie属性无效，请重新导出");
    const host = domain.startsWith(".") ? domain.slice(1) : domain;
    if (!(url.hostname === host || (domain.startsWith(".") && url.hostname.endsWith(`.${host}`)))) continue;
    if (!(url.pathname === path || (url.pathname.startsWith(path) && (path.endsWith("/") || url.pathname[path.length] === "/")))) continue;
    if (!cookie.session && expires >= 0 && expires * 1000 <= now) continue;
    if (secure && url.protocol !== "https:") continue;
    if (cookie.partitionKey || cookie.partitionKeyOpaque) throw new Error("目标存在分区Cookie，无法在Node中准确重放；保持暂停，请使用受支持的访问方式");
    selected.push(cookie);
  }
  // RFC路径更长的在前；相同路径保留浏览器导出顺序，不按名称覆盖。
  selected.sort((a,b) => b.path.length-a.path.length);
  return selected.map(c => `${c.name}=${c.value}`).join("; ");
}
