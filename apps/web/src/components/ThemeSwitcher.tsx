import { useStore } from "zustand";
import { themeStore } from "../store/theme";
import { THEMES, THEME_LABEL } from "../store/themeCatalog";

/** La miniature hérite des mêmes variables CSS que le terminal pour ce thème. */
export function ThemeSwitcher() {
  const theme = useStore(themeStore, (s) => s.theme);
  const setTheme = useStore(themeStore, (s) => s.setTheme);

  return (
    <div className="axiom-themes" role="group" aria-label="Thème">
      {THEMES.map((id) => (
        <button key={id} type="button" aria-pressed={theme === id} onClick={() => setTheme(id)}>
          <svg data-axiom-swatch={id} aria-hidden="true" viewBox="0 0 36 28" width="36" height="28">
            <rect width="36" height="28" fill="var(--bg)" />
            <path fill="var(--surface)" d="M0 0h36v6H0z" />
            <path stroke="var(--accent)" strokeWidth="2" strokeLinecap="round" d="M4 3h8" />
            <g stroke="var(--candle-up)" strokeLinecap="round">
              <path d="M6 15v10m12-12v10m6-15v10" />
              <path strokeWidth="3.5" d="M6 18v4m12-7v5m6-10v5" />
            </g>
            <g stroke="var(--candle-down)" strokeLinecap="round">
              <path d="M12 17v9m18-16v10" />
              <path strokeWidth="3.5" d="M12 19v4m18-7v-3" />
            </g>
          </svg>
          {THEME_LABEL[id]}
          {theme === id && (
            <svg aria-hidden="true" viewBox="0 0 16 16" width="14" height="14" fill="none"
              stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
              <path d="m2.5 8 3.5 3.5 7-7" />
            </svg>
          )}
        </button>
      ))}
    </div>
  );
}
