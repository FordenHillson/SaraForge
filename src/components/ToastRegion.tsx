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
          <span>{t.text}</span>
          <button
            type="button"
            className="btn btn-sm"
            aria-label="Close notification"
            onClick={() => onDismiss(t.id)}
          >
            ×
          </button>
        </div>
      ))}
    </div>
  );
}
