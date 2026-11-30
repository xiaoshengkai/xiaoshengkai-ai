export interface ToolMeta {
  id: string;
  name: string;
  description: string;
  icon?: string;
  accent?: string;
}

export const TOOLS: readonly ToolMeta[] = [
  {
    id: "file-qr",
    name: "文件转二维码",
    description: "上传视频/图片/PDF 或粘贴链接，生成可分享的公开二维码，可管理（列表/删除）。",
    icon: "qr-code",
    accent: "blue",
  },
  {
    id: "merchant-takeout",
    name: "外卖开店模拟器",
    description: "从品类、选址到平台规则的 AI 外卖店数字沙盘",
    icon: "store",
    accent: "orange",
  },
  {
    id: "server-status",
    name: "服务器状态",
    description: "监控服务器 CPU / 内存 / 磁盘 / 负载 / 网络等实时状态。",
    icon: "activity",
    accent: "lime",
  },
];
