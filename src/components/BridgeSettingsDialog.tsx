import { useEffect, useRef } from "react";
import { attachLightDismissFallback } from "../lib/modernDom";
import { pickExecutableFile } from "../lib/tauriApi";
import type { Locale } from "../i18n/useI18n";
import { MIcon } from "./MIcon";

export interface BridgeAppConfig {
  svgApp: string;
  png512App: string;
  pngPixelApp: string;
}

export const BRIDGE_APPS_STORAGE_KEY = "saraforge_bridge_apps_v1";

export function loadBridgeAppConfig(): BridgeAppConfig {
  try {
    const raw = window.localStorage.getItem(BRIDGE_APPS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<BridgeAppConfig>;
      return {
        svgApp: parsed.svgApp || "",
        png512App: parsed.png512App || "",
        pngPixelApp: parsed.pngPixelApp || "",
      };
    }
  } catch {
    // ignore storage errors
  }
  return { svgApp: "", png512App: "", pngPixelApp: "" };
}

export function saveBridgeAppConfig(cfg: BridgeAppConfig) {
  try {
    window.localStorage.setItem(BRIDGE_APPS_STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    // ignore storage errors
  }
}

interface BridgeSettingsDialogProps {
  open: boolean;
  locale: Locale;
  config: BridgeAppConfig;
  onChange: (next: BridgeAppConfig) => void;
  onClose: () => void;
}

export function BridgeSettingsDialog({
  open,
  locale,
  config,
  onChange,
  onClose,
}: BridgeSettingsDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);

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
    if (open && !dlg.open) dlg.showModal();
    else if (!open && dlg.open) dlg.close();
  }, [open]);

  const browseExe = async (field: keyof BridgeAppConfig) => {
    const exe = await pickExecutableFile();
    if (exe) {
      onChange({ ...config, [field]: exe });
    }
  };

  const rows: Array<{ key: keyof BridgeAppConfig; label: string; placeholder: string }> = [
    {
      key: "svgApp",
      label:
        locale === "th"
          ? "โปรแกรมสำหรับ SVG (เช่น Illustrator / Inkscape)"
          : "SVG Editor (.exe)",
      placeholder: locale === "th" ? "ว่างไว้ = ใช้โปรแกรมเริ่มต้นของ Windows" : "Empty = Windows default app",
    },
    {
      key: "png512App",
      label:
        locale === "th"
          ? "โปรแกรมสำหรับ PNG 1024px (เช่น Photoshop / Clip Studio / Krita)"
          : "PNG 1024px Editor (.exe)",
      placeholder: locale === "th" ? "ว่างไว้ = ใช้โปรแกรมเริ่มต้นของ Windows" : "Empty = Windows default app",
    },
    {
      key: "pngPixelApp",
      label:
        locale === "th"
          ? "โปรแกรมสำหรับ PNG พิกเซล 1:1 (เช่น Aseprite / Photoshop)"
          : "Pixel PNG 1:1 Editor (.exe)",
      placeholder: locale === "th" ? "ว่างไว้ = ใช้โปรแกรมเริ่มต้นของ Windows" : "Empty = Windows default app",
    },
  ];

  return (
    <dialog
      ref={dialogRef}
      className="sf-dialog"
      aria-labelledby="bridge-cfg-title"
      {...({ closedby: "any" } as Record<string, string>)}
    >
      <div className="dialog-header">
        <h1 id="bridge-cfg-title">
          {locale === "th"
            ? "ตั้งค่าโปรแกรมภายนอก (External Bridge)"
            : "External Editor Settings"}
        </h1>
        <button type="button" className="btn btn-sm" onClick={() => dialogRef.current?.close()}>
          {locale === "th" ? "ปิด" : "Close"}
        </button>
      </div>

      <div className="dialog-body" style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
        <p style={{ fontSize: "12.5px", color: "var(--ink-secondary)" }}>
          {locale === "th"
            ? "ระบุไฟล์ .exe ของโปรแกรมโปรดสำหรับแต่ละรูปแบบ หรือปล่อยว่างเพื่อเปิดด้วยโปรแกรมค่าเริ่มต้นของ Windows"
            : "Choose custom .exe executables per format, or leave blank to use your Windows default app."}
        </p>

        {rows.map((r) => (
          <div key={r.key} className="field">
            <label className="field-label" htmlFor={`bridge-${r.key}`}>
              {r.label}
            </label>
            <div style={{ display: "flex", gap: "6px" }}>
              <input
                id={`bridge-${r.key}`}
                className="input mono"
                placeholder={r.placeholder}
                value={config[r.key]}
                onChange={(e) => onChange({ ...config, [r.key]: e.target.value })}
              />
              <button type="button" className="btn btn-sm" onClick={() => void browseExe(r.key)}>
                <MIcon name="folder_open" size={15} />
              </button>
              {config[r.key] && (
                <button
                  type="button"
                  className="btn btn-sm btn-icon btn-ghost-danger"
                  title={locale === "th" ? "ล้างค่า" : "Clear"}
                  onClick={() => onChange({ ...config, [r.key]: "" })}
                >
                  <MIcon name="restart_alt" size={15} />
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </dialog>
  );
}
