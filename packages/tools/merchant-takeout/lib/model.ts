import type { LanguageModel } from "ai";

/** 由宿主（ai-chat）注入的模型工厂，避免工具包反向依赖宿主配置。 */
export type GetWorkflowModel = (tier?: "pro" | "flash") => LanguageModel;
