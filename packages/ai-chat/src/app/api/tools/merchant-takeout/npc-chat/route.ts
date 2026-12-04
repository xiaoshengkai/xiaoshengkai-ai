import { getWorkflowModel } from "@/lib/core/workflow-model";
import { createNpcChatHandlers } from "@app/tools/merchant-takeout/server/npc-chat";

const handlers = createNpcChatHandlers(getWorkflowModel);

export const POST = handlers.POST;
