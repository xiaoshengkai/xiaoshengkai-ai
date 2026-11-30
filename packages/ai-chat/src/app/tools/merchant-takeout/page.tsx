"use client";

import MerchantTakeoutPage from "@app/tools/merchant-takeout/client";
import { ToolsUiProvider } from "@app/tools/client/ui";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";

export default function Page() {
  return (
    <ToolsUiProvider ConfirmDialog={ConfirmDialog}>
      <MerchantTakeoutPage />
    </ToolsUiProvider>
  );
}
