import { getWorkflowModel } from "@/lib/core/workflow-model";
import { createReportHandlers } from "@app/tools/merchant-takeout/server/report";

const handlers = createReportHandlers(getWorkflowModel);
export const POST = handlers.POST;
