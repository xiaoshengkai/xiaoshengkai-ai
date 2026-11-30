import { getWorkflowModel } from "@/lib/core/workflow-model";
import { createSalesPredictionHandlers } from "@app/tools/merchant-takeout/server/sales-prediction";

const handlers = createSalesPredictionHandlers(getWorkflowModel);
export const POST = handlers.POST;
