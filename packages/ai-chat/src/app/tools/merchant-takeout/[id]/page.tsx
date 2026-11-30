"use client";

import StorePage from "@app/tools/merchant-takeout/client/store-page";
import { ToolsUiProvider } from "@app/tools/client/ui";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";

export default function Page() {
  return (
    <ToolsUiProvider ConfirmDialog={ConfirmDialog}>
      <StorePage />
    </ToolsUiProvider>
  );
}
