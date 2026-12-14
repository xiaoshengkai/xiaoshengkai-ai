import { getWorkflowModel } from '@/lib/core/workflow-model';
import { createCapacityAdviceHandlers } from '@app/tools/merchant-takeout/server/capacity-advice';

export const POST = createCapacityAdviceHandlers(getWorkflowModel).POST;
