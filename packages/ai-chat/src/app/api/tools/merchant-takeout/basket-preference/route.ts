import { getWorkflowModel } from "@/lib/core/workflow-model";
import { createBasketPreferenceHandlers } from "@app/tools/merchant-takeout/server/basket-preference";

const handlers = createBasketPreferenceHandlers(getWorkflowModel);
export const POST = handlers.POST;
