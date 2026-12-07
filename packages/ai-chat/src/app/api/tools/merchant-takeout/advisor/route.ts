import { getWorkflowModel } from "@/lib/core/workflow-model";
import { createAdvisorHandlers } from "@app/tools/merchant-takeout/server/advisor";

const handlers = createAdvisorHandlers(getWorkflowModel);
export const GET = handlers.GET;
export const POST = handlers.POST;
export const DELETE = handlers.DELETE;
