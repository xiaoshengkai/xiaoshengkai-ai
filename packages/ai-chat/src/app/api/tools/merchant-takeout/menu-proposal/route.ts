import { getWorkflowModel } from "@/lib/core/workflow-model";
import { createMenuProposalHandlers } from "@app/tools/merchant-takeout/server/menu-proposal";

const handlers = createMenuProposalHandlers(getWorkflowModel);
export const POST = handlers.POST;
