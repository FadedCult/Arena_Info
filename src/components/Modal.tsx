import { useEffect, type ReactNode } from "react";
import { icons } from "../lib/assets";

export function Modal({
  title,
  subtitle,
  onClose,
  children,
  className = "",
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
  className?: string;
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="modal-overlay" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className={`modal-panel ${className}`} role="dialog" aria-modal="true" aria-label={title}>
        <header className="modal-header">
          <div>
            <h2>{title}</h2>
            {subtitle ? <p>{subtitle}</p> : null}
          </div>
          <button className="modal-close" type="button" onClick={onClose} aria-label="Закрыть">
            <img src={icons.close} alt="" />
          </button>
        </header>
        <div className="modal-content">{children}</div>
      </section>
    </div>
  );
}

export function ConfirmDialog({
  title,
  message,
  confirmLabel,
  danger = false,
  busy = false,
  onConfirm,
  onCancel,
}: {
  title: string;
  message: string;
  confirmLabel: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Modal title={title} onClose={onCancel} className="confirm-modal">
      <p className="confirm-message">{message}</p>
      <div className="modal-actions">
        <button className="button ghost" type="button" onClick={onCancel} disabled={busy}>
          Отмена
        </button>
        <button className={`button ${danger ? "danger" : "accent"}`} type="button" onClick={onConfirm} disabled={busy}>
          {busy ? "Выполняется…" : confirmLabel}
        </button>
      </div>
    </Modal>
  );
}
