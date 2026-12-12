const paths = {
  curve: "M2 18l6-7 4 4 9-10M16 5h5v5",
  candles: "M6 3v5m0 9v4M3 8h6v9H3zM17 2v3m0 9v5m-3-14h6v9h-6z",
  focus: "M3 9V5a2 2 0 0 1 2-2h4m6 0h4a2 2 0 0 1 2 2v4m0 6v4a2 2 0 0 1-2 2h-4M9 21H5a2 2 0 0 1-2-2v-4",
  center: "M3 9V4h5m8 0h5v5m0 6v5h-5M8 20H3v-5M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0",
  search: "M17 17l4 4 M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0",
  settings: "M4 7h6m4 0h6M4 17h10m4 0h2M14 7a2 2 0 1 1-4 0 2 2 0 0 1 4 0M18 17a2 2 0 1 1-4 0 2 2 0 0 1 4 0",
  panel: "M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2M15 5v14",
  profile: "M4 4h7v3H4zM4 10h16v3H4zM4 16h11v3H4z",
  indicators: "M3 19V5M3 19H21M6 14l4-5 4 3 6-8",
  more: "M4 12h.5m7.5 0h.5m7.5 0h.5",
  down: "M6 9l6 6 6-6",
  export: "M4 15v4q0 2 2 2h12q2 0 2-2v-4M12 3v12m-5-5 5 5 5-5",
  grid: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  layers: "m2 8 10-5 10 5-10 5zM2 12l10 5 10-5M2 16l10 5 10-5",
  pencil: "M4 16 17 3l4 4L8 20l-5 1zM14 6l4 4",
  flow: "M5 5v14M12 2v20M19 7v10",
};
export function TerminalIcon({ name, size = 18 }: { name: keyof typeof paths; size?: number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth={name === "more" ? 3 : 1.7} strokeLinecap="round" strokeLinejoin="round">
    <path d={paths[name]} />
  </svg>;
}
