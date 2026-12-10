import { getWorkflowModel } from "@/lib/core/workflow-model";
import { createSubjectEvidenceHandlers } from "@app/tools/merchant-takeout/server/subject-evidence";
export const POST = createSubjectEvidenceHandlers(getWorkflowModel).POST;
