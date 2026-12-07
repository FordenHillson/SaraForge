import { useCallback, useEffect, useRef, useState } from "react";
import { getDict, type Locale } from "./i18n/useI18n";
import { api, pickProjectOpen, pickProjectSave } from "./lib/tauriApi";
import type { CoverageReport, SaraForgeProject } from "./types/project";
import { TopBar } from "./components/TopBar";
import { ToastRegion, type ToastMessage } from "./components/ToastRegion";
import { Step1Sources } from "./steps/Step1Sources";
import { Step2GlyphStudio } from "./steps/Step2GlyphStudio";
import { Step3ThaiMetrics } from "./steps/Step3ThaiMetrics";
import { Step4GamePreview } from "./steps/Step4GamePreview";
import { Step5Export } from "./steps/Step5Export";

export function App() {
  const [locale, setLocale] = useState<Locale>("th");
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const [activeStep, setActiveStep] = useState<number>(0);
  const [project, setProject] = useState<SaraForgeProject | null>(null);
  const [coverage, setCoverage] = useState<CoverageReport | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const pendingFlushRef = useRef<(() => Promise<SaraForgeProject | null>) | null>(null);

  const dict = getDict(locale);

  const notify = useCallback((text: string, tone: "info" | "error" = "info") => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts((prev) => [...prev, { id, text, tone }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 5000);
  }, []);

  // Initialize default project from Rust core
  useEffect(() => {
    api
      .createBlankProject("hybrid", "SaraForge Game")
      .then(setProject)
      .catch((e) => notify(String(e), "error"));
  }, [notify]);

  // Sync HTML lang & data-theme attributes
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  // Refresh glyph coverage when project changes
  useEffect(() => {
    if (!project) return;
    let cancelled = false;
    api
      .getCoverageAndSlots(project)
      .then((c) => {
        if (!cancelled) setCoverage(c);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [project]);

  const registerFlush = useCallback(
    (fn: (() => Promise<SaraForgeProject | null>) | null) => {
      pendingFlushRef.current = fn;
    },
    []
  );

  const handleSelectStep = useCallback(async (nextStep: number) => {
    if (pendingFlushRef.current) {
      await pendingFlushRef.current();
    }
    setActiveStep(nextStep);
  }, []);

  const handleOpenProject = async () => {
    const path = await pickProjectOpen();
    if (!path) return;
    try {
      const loaded = await api.loadProject(path);
      setProject(loaded);
      notify(locale === "th" ? "เปิดไฟล์โปรเจกต์แล้ว" : "Project loaded.");
    } catch (e) {
      notify(String(e), "error");
    }
  };

  const handleSaveProject = async () => {
    if (!project) return;
    const latestProject = pendingFlushRef.current
      ? (await pendingFlushRef.current()) || project
      : project;
    const path = await pickProjectSave(latestProject.family_name || "saraforge_project");
    if (!path) return;
    try {
      await api.saveProject(latestProject, path);
      notify(locale === "th" ? "บันทึกไฟล์โปรเจกต์แล้ว" : "Project saved.");
    } catch (e) {
      notify(String(e), "error");
    }
  };

  if (!project) {
    return (
      <main className="app-shell" style={{ placeItems: "center" }}>
        <span>Loading SaraForge…</span>
      </main>
    );
  }

  return (
    <div className="app-shell">
      <TopBar
        dict={dict}
        locale={locale}
        onToggleLocale={() => setLocale((l) => (l === "th" ? "en" : "th"))}
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === "light" ? "dark" : "light"))}
        activeStep={activeStep}
        onSelectStep={handleSelectStep}
        onOpenProject={handleOpenProject}
        onSaveProject={handleSaveProject}
      />

      <main className={activeStep === 1 ? "workspace-main is-studio" : "workspace-main"}>
        {activeStep === 0 && (
          <Step1Sources
            project={project}
            dict={dict}
            locale={locale}
            coverage={coverage}
            onChange={setProject}
            onNotify={notify}
            onGoStep={handleSelectStep}
          />
        )}
        {activeStep === 1 && (
          <Step2GlyphStudio
            project={project}
            dict={dict}
            locale={locale}
            theme={theme}
            coverage={coverage}
            onChange={setProject}
            onNotify={notify}
            onGoStep={handleSelectStep}
            registerFlush={registerFlush}
          />
        )}
        {activeStep === 2 && (
          <Step3ThaiMetrics
            project={project}
            dict={dict}
            locale={locale}
            coverage={coverage}
            onChange={setProject}
            onNotify={notify}
            onGoStep={handleSelectStep}
          />
        )}
        {activeStep === 3 && (
          <Step4GamePreview
            project={project}
            dict={dict}
            locale={locale}
            coverage={coverage}
            onGoStep={handleSelectStep}
          />
        )}
        {activeStep === 4 && (
          <Step5Export
            project={project}
            dict={dict}
            locale={locale}
            coverage={coverage}
            onChange={setProject}
            onNotify={notify}
            onGoStep={handleSelectStep}
          />
        )}
      </main>

      <ToastRegion
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
      />
    </div>
  );
}
