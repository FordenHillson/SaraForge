import { useEffect, useRef, useState } from "react";
import { attachLightDismissFallback } from "../lib/modernDom";
import { api, pickImageFile, pickSaveFile } from "../lib/tauriApi";
import type { SaraForgeProject, TemplateSheetGroup } from "../types/project";
import type { Locale } from "../i18n/useI18n";

interface TemplateSheetDialogProps {
  open: boolean;
  locale: Locale;
  project: SaraForgeProject;
  onClose: () => void;
  onProjectUpdate: (p: SaraForgeProject) => void;
  onNotify: (msg: string, tone?: "info" | "error") => void;
}

export function TemplateSheetDialog({
  open,
  locale,
  project,
  onClose,
  onProjectUpdate,
  onNotify,
}: TemplateSheetDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [group, setGroup] = useState<TemplateSheetGroup>("thai_consonants");
  const [threshold, setThreshold] = useState(145);
  const [smoothness, setSmoothness] = useState(0.45);
  const [busy, setBusy] = useState(false);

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

  const handleExport = async (fmt: "png" | "svg") => {
    const outPath = await pickSaveFile(`saraforge_template_${group}.${fmt}`, fmt);
    if (!outPath) return;
    setBusy(true);
    try {
      await api.exportTemplateSheet(project, group, fmt, outPath);
      onNotify(
        locale === "th" ? `บันทึกแผ่นเทมเพลต ${fmt.toUpperCase()} แล้ว` : `Saved ${fmt.toUpperCase()} template sheet.`
      );
    } catch (e) {
      onNotify(String(e), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleImportPng = async () => {
    const pngPath = await pickImageFile();
    if (!pngPath) return;
    setBusy(true);
    try {
      const [updated, count] = await api.importTemplateSheet(
        project,
        group,
        pngPath,
        threshold,
        smoothness
      );
      onProjectUpdate(updated);
      onNotify(
        locale === "th"
          ? `ตัดแบ่งและแปลงตัวอักษรจากแผ่นเทมเพลตสำเร็จ ${count} ช่อง`
          : `Sliced and imported ${count} glyphs from template sheet.`
      );
      dialogRef.current?.close();
    } catch (e) {
      onNotify(String(e), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="sf-dialog"
      aria-labelledby="tpl-title"
      {...({ closedby: "any" } as Record<string, string>)}
    >
      <div className="dialog-header">
        <h1 id="tpl-title">
          {locale === "th"
            ? "แผ่นเทมเพลตวาดภายนอก (Procreate / Photoshop / Aseprite)"
            : "Template Sheet Export & Auto-Slicer"}
        </h1>
        <button type="button" className="btn btn-sm" onClick={() => dialogRef.current?.close()}>
          {locale === "th" ? "ปิด" : "Close"}
        </button>
      </div>
      <div className="dialog-body" style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
        <div className="field">
          <label className="field-label" htmlFor="tpl-group">
            {locale === "th" ? "ชุดช่องในแผ่นเทมเพลต" : "Character Sheet Group"}
          </label>
          <select
            id="tpl-group"
            className="select"
            value={group}
            onChange={(e) => setGroup(e.target.value as TemplateSheetGroup)}
          >
            <option value="thai_consonants">
              {locale === "th" ? "พยัญชนะไทย (ก–ฮ)" : "Thai Consonants (ก–ฮ)"}
            </option>
            <option value="thai_vowels_tones">
              {locale === "th" ? "สระ วรรณยุกต์ และเลขไทย" : "Thai Vowels, Tones & Digits"}
            </option>
            <option value="thai_pua">
              {locale === "th" ? "ช่อง PUA เกม (U+F700–U+F71A)" : "Thai PUA Mod Slots (U+F700–U+F71A)"}
            </option>
            <option value="english_and_digits">
              {locale === "th" ? "อังกฤษ A–Z, a–z และ 0–9" : "English A–Z, a–z & Digits"}
            </option>
          </select>
        </div>

        <div className="panel-subtle" style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
          <button type="button" className="btn" disabled={busy} onClick={() => handleExport("png")}>
            {locale === "th" ? "ดาวน์โหลดเทมเพลต .PNG (มีเส้นไกด์สีฟ้า)" : "Export .PNG Sheet"}
          </button>
          <button type="button" className="btn" disabled={busy} onClick={() => handleExport("svg")}>
            {locale === "th" ? "ดาวน์โหลดเทมเพลต .SVG (พร้อมตัวอักษรไกด์)" : "Export .SVG Sheet"}
          </button>
        </div>

        <div className="panel-subtle" style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
          <div className="range-row">
            <div className="range-head">
              <label htmlFor="tpl-thresh">
                {locale === "th" ? "Threshold ความเข้มหมึกตอนสแกน" : "Ink Trace Threshold"}
              </label>
              <span className="range-val">{threshold}</span>
            </div>
            <input
              id="tpl-thresh"
              type="range"
              min={60}
              max={230}
              value={threshold}
              onChange={(e) => setThreshold(Number(e.target.value))}
            />
          </div>

          <div className="range-row">
            <div className="range-head">
              <label htmlFor="tpl-smooth">
                {locale === "th" ? "ความเรียบเส้นโค้ง (โหมด Vector)" : "Vector Smoothness"}
              </label>
              <span className="range-val">{smoothness.toFixed(2)}</span>
            </div>
            <input
              id="tpl-smooth"
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={smoothness}
              onChange={(e) => setSmoothness(Number(e.target.value))}
            />
          </div>

          <button type="button" className="btn btn-blue" disabled={busy} onClick={handleImportPng}>
            {locale === "th"
              ? "นำเข้าภาพ PNG ที่วาดเสร็จแล้ว & ตัดลงทุกช่องอัตโนมัติ"
              : "Import Drawn .PNG & Auto-Slice Into Slots"}
          </button>
        </div>
      </div>
    </dialog>
  );
}
