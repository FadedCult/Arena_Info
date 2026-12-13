import { useEffect, useRef } from "react";

export type ToastState = { id: number; message: string; tone: "info" | "error" } | null;

export function Toast({ toast, onDone }: { toast: ToastState; onDone: () => void }) {
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => onDoneRef.current(), 4200);
    return () => window.clearTimeout(timer);
  }, [toast?.id]);

  if (!toast) return null;
  return (
    <div className={`toast ${toast.tone}`} role="status">
      {toast.message}
    </div>
  );
}
