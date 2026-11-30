"use client";

import FileQrPage from "@app/tools/file-qr/client";
import { ToolsUiProvider } from "@app/tools/client/ui";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";

export default function Page() {
  return (
    <ToolsUiProvider ConfirmDialog={ConfirmDialog}>
      <FileQrPage />
    </ToolsUiProvider>
  );
}
