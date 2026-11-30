"use client";

import { createContext, useContext, type ComponentType, type ReactNode } from "react";

export interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  loading?: boolean;
  loadingLabel?: string;
  tone?: "destructive" | "primary";
  onConfirm: () => void;
}

const ToolsUiContext = createContext<{
  ConfirmDialog: ComponentType<ConfirmDialogProps>;
} | null>(null);

export function ToolsUiProvider({
  ConfirmDialog,
  children,
}: {
  ConfirmDialog: ComponentType<ConfirmDialogProps>;
  children: ReactNode;
}) {
  return (
    <ToolsUiContext.Provider value={{ ConfirmDialog }}>
      {children}
    </ToolsUiContext.Provider>
  );
}

export function useToolsUi() {
  const value = useContext(ToolsUiContext);
  if (!value) throw new Error("ToolsUiProvider is missing");
  return value;
}
