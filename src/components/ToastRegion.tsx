import { MIcon } from "./MIcon";

export interface ToastMessage {
  id: number;
  text: string;
  tone: "info" | "error";
}

interface ToastRegionProps {
  toasts: ToastMessage[];
  onDismiss: (id: number) => void;
}

export function ToastRegion({ toasts, onDismiss }: ToastRegionProps) {
  return (
    <div className="toast-region" aria-live="polite" aria-atomic="false">
      {toasts.map((t) => (
        <div key={t.id} className="toast-item" data-tone={t.tone}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: "8px", minInlineSize: 0 }}>
            <MIcon
              name={t.tone === "error" ? "error" : "check_circle"}
              filled
              size={17}
              style={{ color: t.tone === "error" ? "var(--accent-red)" : "var(--accent-emerald)" }}
            />
            <span>{t.text}</span>
          </span>
          <button
            type="button"
            className="btn btn-sm btn-icon"
            aria-label="Close notification"
            onClick={() => onDismiss(t.id)}
          >
            <MIcon name="close" size={15} />
          </button>
        </div>
      ))}
    </div>
  );
}
