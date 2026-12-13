import { useEffect } from "react";

export type ToastState = { id: number; message: string; tone: "info" | "error" } | null;

export function Toast({ toast, onDone }: { toast: ToastState; onDone: () => void }) {
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(onDone, 4200);
    return () => window.clearTimeout(timer);
  }, [toast, onDone]);

  if (!toast) return null;
  return (
    <div className={`toast ${toast.tone}`} role="status">
      {toast.message}
    </div>
  );
}
