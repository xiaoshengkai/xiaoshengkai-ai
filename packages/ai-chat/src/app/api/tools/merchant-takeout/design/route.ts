import { after } from 'next/server';
import { getWorkflowModel } from '@/lib/core/workflow-model';
import { createDesignHandlers } from '@app/tools/merchant-takeout/server/design';

const handlers = createDesignHandlers(tier => getWorkflowModel(tier, 'low'), task => after(task));
export const GET = handlers.GET;
export const POST = handlers.POST;
export const maxDuration = 600;
