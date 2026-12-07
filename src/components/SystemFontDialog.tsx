import { useEffect, useMemo, useRef, useState } from "react";
import { attachLightDismissFallback, isImeComposing } from "../lib/modernDom";
import { api } from "../lib/tauriApi";
import type { SystemFontItem } from "../types/project";
import type { Locale } from "../i18n/useI18n";

interface SystemFontDialogProps {
  open: boolean;
  locale: Locale;
  preferThaiOnly?: boolean;
  onClose: () => void;
  onSelect: (item: SystemFontItem) => void;
}

export function SystemFontDialog({
  open,
  locale,
  preferThaiOnly = false,
  onClose,
  onSelect,
}: SystemFontDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [fonts, setFonts] = useState<SystemFontItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState("");
  const [thaiOnly, setThaiOnly] = useState(preferThaiOnly);

  useEffect(() => {
    setThaiOnly(preferThaiOnly);
  }, [preferThaiOnly]);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    const cleanup = attachLightDismissFallback(dlg);
    const onCloseEvt = () => onClose();
    dlg.addEventListener("close", onCloseEvt);
    return () => {
      cleanup();
      dlg.removeEventListener("close", onCloseEvt);
    };
  }, [onClose]);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open && !dlg.open) {
      dlg.showModal();
      if (fonts.length === 0) {
        setLoading(true);
        api
          .listSystemFonts()
          .then(setFonts)
          .catch(() => {})
          .finally(() => setLoading(false));
      }
    } else if (!open && dlg.open) {
      dlg.close();
    }
  }, [open, fonts.length]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return fonts.filter((f) => {
      if (thaiOnly && !f.has_thai) return false;
      if (!q) return true;
      return (
        f.family_name.toLowerCase().includes(q) ||
        f.style_name.toLowerCase().includes(q) ||
        f.path.toLowerCase().includes(q)
      );
    });
  }, [fonts, query, thaiOnly]);

  return (
    <dialog
      ref={dialogRef}
      className="sf-dialog"
      aria-labelledby="sysfont-title"
      {...({ closedby: "any" } as Record<string, string>)}
    >
      <div className="dialog-header">
        <h1 id="sysfont-title">
          {locale === "th" ? "เลือกฟอนต์จาก Windows" : "Select Windows System Font"}
        </h1>
        <button type="button" className="btn btn-sm" onClick={() => dialogRef.current?.close()}>
          {locale === "th" ? "ปิด" : "Close"}
        </button>
      </div>

      <div className="dialog-body" style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
        <div style={{ display: "flex", gap: "10px", alignItems: "center" }}>
          <input
            type="search"
            className="input"
            aria-label={locale === "th" ? "ค้นหาชื่อฟอนต์" : "Search system font"}
            placeholder={locale === "th" ? "ค้นหาชื่อฟอนต์ เช่น Leelawadee, Segoe…" : "Search family name…"}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !isImeComposing(e) && filtered[0]) {
                onSelect(filtered[0]);
                dialogRef.current?.close();
              }
            }}
          />
          <label className="check-row" style={{ flexShrink: 0 }}>
            <input
              type="checkbox"
              checked={thaiOnly}
              onChange={(e) => setThaiOnly(e.target.checked)}
            />
            <span>{locale === "th" ? "เฉพาะฟอนต์รองรับไทย" : "Thai support only"}</span>
          </label>
        </div>

        <div
          style={{
            maxBlockSize: "380px",
            overflowY: "auto",
            display: "flex",
            flexDirection: "column",
            gap: "4px",
          }}
        >
          {loading && (
            <p style={{ color: "var(--ink-secondary)", padding: "12px" }}>
              {locale === "th" ? "กำลังอ่านรายการฟอนต์ในเครื่อง…" : "Scanning installed fonts…"}
            </p>
          )}
          {!loading &&
            filtered.slice(0, 120).map((item) => (
              <button
                key={`${item.path}#${item.face_index}`}
                type="button"
                className="btn"
                style={{ justifyContent: "space-between", width: "100%", paddingBlock: "8px" }}
                onClick={() => {
                  onSelect(item);
                  dialogRef.current?.close();
                }}
              >
                <span style={{ display: "flex", gap: "8px", alignItems: "baseline" }}>
                  <strong>{item.family_name}</strong>
                  <span style={{ color: "var(--ink-secondary)", fontSize: "12px" }}>
                    {item.style_name}
                  </span>
                </span>
                <span style={{ display: "flex", gap: "6px" }}>
                  {item.has_thai && (
                    <span className="status-pill" data-tone="ok">
                      TH
                    </span>
                  )}
                  {item.has_latin && <span className="status-pill">EN</span>}
                </span>
              </button>
            ))}
          {!loading && filtered.length === 0 && (
            <p style={{ color: "var(--ink-secondary)", padding: "12px" }}>
              {locale === "th" ? "ไม่พบฟอนต์ที่ตรงเงื่อนไข" : "No matching fonts found."}
            </p>
          )}
        </div>
      </div>
    </dialog>
  );
}
