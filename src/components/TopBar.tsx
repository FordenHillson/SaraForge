import type { Dict, Locale } from "../i18n/useI18n";
import { MIcon } from "./MIcon";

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

const STEP_ICONS = ["tune", "draw", "format_line_spacing", "sports_esports", "output"] as const;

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
            <MIcon name={STEP_ICONS[idx] || "circle"} size={16} filled={activeStep === idx} />
            <span>{label}</span>
          </button>
        ))}
      </nav>

      <div className="topbar-actions">
        <button type="button" className="btn btn-sm" onClick={onOpenProject}>
          <MIcon name="folder_open" size={16} />
          <span>{dict.actions.openProject}</span>
        </button>
        <button type="button" className="btn btn-sm" onClick={onSaveProject}>
          <MIcon name="save" size={16} />
          <span>{dict.actions.saveProject}</span>
        </button>
        <span className="topbar-sep" aria-hidden="true" />
        <button
          type="button"
          className="btn btn-sm tnum"
          aria-label="Toggle UI Language"
          onClick={onToggleLocale}
        >
          <MIcon name="translate" size={15} />
          <span>{locale === "th" ? "TH / EN" : "EN / TH"}</span>
        </button>
        <button
          type="button"
          className="btn btn-sm btn-icon"
          aria-label={theme === "light" ? "Switch to dark theme" : "Switch to light theme"}
          onClick={onToggleTheme}
        >
          <MIcon name={theme === "light" ? "dark_mode" : "light_mode"} size={16} />
        </button>
      </div>
    </header>
  );
}
