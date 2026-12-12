/** Symboles locaux, sans chargement d'images ni appel à une source de marché. */
export function AssetIcon({ symbol, size = 26 }: { symbol: string; size?: number }) {
  const base = symbol.replace(/^([A-Z0-9]+?)[/-]?(USDT|USDC|USD|EUR)$/, "$1");
  const commun = { width: size, height: size, viewBox: "0 0 32 32", "aria-hidden": true, style: { flexShrink: 0 } };
  switch (base) {
    case "BTC":
    case "XBT":
      return <svg {...commun}>
        <circle cx="16" cy="16" r="16" fill="#f7931a" />
        <g transform="rotate(14 16 16)" fill="#fff">
          <path fillRule="evenodd" d="M9 8h9c4 0 6 1.4 6 4 0 2-1 3-2.7 3.5 2.4.6 3.4 1.9 3.4 4 0 3-2 4.5-6.7 4.5H9v-2h2V10H9Zm6 2.6v4.1h2.1c2 0 3-.8 3-2.1s-1.1-2-3.1-2Zm0 6.4v4.4h2.2c2.3 0 3.5-.7 3.5-2.2S19.5 17 17.2 17Z" />
          <path stroke="white" strokeWidth="1.8" d="M14 5v4m4-4v4m-4 14v4m4-4v4" />
        </g>
      </svg>;
    case "ETH":
      return <svg {...commun}>
        <circle cx="16" cy="16" r="16" fill="#617be2" />
        <path d="M16 4 8.5 16.3 16 20.6Zm0 18-7.5-4.3L16 28Z" fill="white" />
        <path d="M16 4 23.5 16.3 16 20.6Zm0 18 7.5-4.3L16 28Z" fill="#d0d8ff" />
        <path d="M8.5 16.3 16 13l7.5 3.3-7.5 4.3Z" fill="#6a7fd5" opacity=".28" />
      </svg>;
    case "SOL":
      return <svg {...commun}>
        <circle cx="16" cy="16" r="16" fill="#232538" />
        <path d="M10 8h16l-4 4H6Z" fill="#68ffbe" />
        <path d="M6 14h16l4 4H10Z" fill="#62c8ff" />
        <path d="M10 20h16l-4 4H6Z" fill="#aa79ff" />
      </svg>;
    case "BNB":
      return <svg {...commun}>
        <circle cx="16" cy="16" r="16" fill="#edb51f" />
        <path fill="#fff" d="m16 5 7 7-2.7 2.7L16 10.4l-4.3 4.3L9 12Zm0 22-7-7 2.7-2.7 4.3 4.3 4.3-4.3L23 20ZM5 16l2.7-2.7 2.7 2.7-2.7 2.7Zm8.3 0 2.7-2.7 2.7 2.7-2.7 2.7Zm8.3 0 2.7-2.7L27 16l-2.7 2.7Z" />
      </svg>;
    case "XRP":
      return <svg {...commun}>
        <circle cx="16" cy="16" r="16" fill="#3b414c" />
        <path stroke="white" fill="none" strokeWidth="2.5" d="m7 9 6 5q3 2.5 6 0l6-5M7 23l6-5q3-2.5 6 0l6 5" />
      </svg>;
    case "LINK":
      return <svg {...commun}>
        <circle cx="16" cy="16" r="16" fill="#3763ef" />
        <path stroke="white" fill="none" strokeWidth="3" d="m16 6 9 5v10l-9 5-9-5V11Z" />
      </svg>;
    case "AVAX":
      return <svg {...commun}>
        <circle cx="16" cy="16" r="16" fill="#e84f52" />
        <path fill="#fff" d="M5.5 23 15.7 5l4.2 7.4L13.8 23Zm11.4 0 4.5-8 4.6 8Z" />
      </svg>;
    default:
      return <svg {...commun}>
        <circle cx="16" cy="16" r="16" fill="var(--accent)" opacity=".15" />
        <text x="16" y="21" textAnchor="middle" fontWeight="600" fontSize="14" fill="var(--text)">{base[0]?.toUpperCase()}</text>
      </svg>;
  }
}
