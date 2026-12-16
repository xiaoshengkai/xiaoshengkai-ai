"use client";

import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

export default function CompetitorDrawer({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const dialog = ref.current!;
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    dialog.showModal();
    return () => {
      dialog.close();
      document.body.style.overflow = overflow;
      previous?.focus();
    };
  }, []);
  return createPortal(
    <dialog ref={ref} aria-labelledby="competitor-drawer-title" onCancel={e => { e.preventDefault(); closeRef.current(); }}
      onClick={e => { if (e.target === e.currentTarget) closeRef.current(); }}
      className="merchant-ui fixed inset-0 m-0 ml-auto h-dvh max-h-dvh w-full max-w-full border-0 p-0 bg-transparent text-foreground backdrop:bg-black/50 sm:max-w-4xl">
      <div className="flex h-full flex-col border-l-2 border-border bg-card">
        <header className="flex items-center justify-between gap-3 border-b-2 border-border bg-yellow-soft px-4 py-3">
          <h3 id="competitor-drawer-title" className="text-base font-bold">{title}</h3>
          <button type="button" autoFocus aria-label="关闭竞店工作区" className="brutal-btn bg-white p-2 text-black" onClick={onClose}><X className="h-4 w-4" /></button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto p-4">{children}</div>
      </div>
    </dialog>, document.body,
  );
}
