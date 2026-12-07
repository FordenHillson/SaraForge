import { FolderOpen, Moon, Save, Sun } from "lucide-react";
import type { Dict, Locale } from "../i18n/useI18n";

interface TopBarProps {
  dict: Dict;
  locale: Locale;
  onToggleLocale: () => void;
  theme: "light" | "dark";
  onToggleTheme: () => void;
  activeStep: number;
  onSelectStep: (step: number) => void;
  onOpenProject: () => void;
  onSaveProject: () => void;
}

export function TopBar({
  dict,
  locale,
  onToggleLocale,
  theme,
  onToggleTheme,
  activeStep,
  onSelectStep,
  onOpenProject,
  onSaveProject,
}: TopBarProps) {
  return (
    <header className="topbar">
      <div className="brand" translate="no">
        <div className="brand-mark" aria-hidden="true">
          ส
        </div>
        <span className="brand-name">SaraForge</span>
      </div>

      <nav className="step-rail" aria-label="Workflow steps">
        {dict.steps.map((label, idx) => (
          <button
            key={label}
            type="button"
            className="step-btn"
            aria-current={activeStep === idx ? "step" : undefined}
            onClick={() => onSelectStep(idx)}
          >
            {label}
          </button>
        ))}
      </nav>

      <div className="topbar-actions">
        <button type="button" className="btn btn-sm" onClick={onOpenProject}>
          <FolderOpen size={14} aria-hidden="true" />
          <span>{dict.actions.openProject}</span>
        </button>
        <button type="button" className="btn btn-sm" onClick={onSaveProject}>
          <Save size={14} aria-hidden="true" />
          <span>{dict.actions.saveProject}</span>
        </button>
        <button
          type="button"
          className="btn btn-sm tnum"
          aria-label="Toggle UI Language"
          onClick={onToggleLocale}
        >
          {locale === "th" ? "TH / EN" : "EN / TH"}
        </button>
        <button
          type="button"
          className="btn btn-sm btn-icon"
          aria-label={theme === "light" ? "Switch to dark theme" : "Switch to light theme"}
          onClick={onToggleTheme}
        >
          {theme === "light" ? <Moon size={14} aria-hidden="true" /> : <Sun size={14} aria-hidden="true" />}
        </button>
      </div>
    </header>
  );
}
