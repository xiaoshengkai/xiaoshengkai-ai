import { getWorkflowModel } from "@/lib/core/workflow-model";
import { createPlatformRulesHandlers } from "@app/tools/merchant-takeout/server/platform-rules";

const handlers = createPlatformRulesHandlers(getWorkflowModel);
export const POST = handlers.POST;
