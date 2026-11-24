// Line icons drawn with the current text colour, so they follow the design tokens in light and dark themes.
const PATHS = {
  home: 'M3 11.5 12 4l9 7.5M5.5 10v9.5h5v-5.5h3v5.5h5V10',
  tree: 'M12 3v18M12 8H6.5a2.5 2.5 0 0 0-2.5 2.5V13M12 8h5.5a2.5 2.5 0 0 1 2.5 2.5V13M4 13h4v4H4zM16 13h4v4h-4zM10 3h4v4h-4z',
  plus: 'M12 5v14M5 12h14',
  heart: 'M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10Z',
  games: 'M8 12h4M10 10v4M15 11h.01M17 13h.01M7.5 7h9a4 4 0 0 1 3.9 3.1l1 4.6a2.6 2.6 0 0 1-4.4 2.3L15 15H9l-2 2a2.6 2.6 0 0 1-4.4-2.3l1-4.6A4 4 0 0 1 7.5 7Z',
  people: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM2.5 20a6.5 6.5 0 0 1 13 0M16 4.3a3.5 3.5 0 0 1 0 6.4M18 14a6.5 6.5 0 0 1 3.5 6',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 8a7 7 0 0 1 14 0',
  bell: 'M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15L6 16Zm4 4a2 2 0 0 0 4 0',
  inbox: 'M4 13 6.5 5h11L20 13v6H4v-6Zm0 0h4.5l1 2.5h5l1-2.5H20',
  like: 'M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10Z',
  comment: 'M5 5h14v10H9l-4 4V5Z',
  share: 'M12 4v11M7.5 8.5 12 4l4.5 4.5M5 14v5h14v-5',
  save: 'M7 4h10v16l-5-3.5L7 20V4Z',
  back: 'M9 6l6 6-6 6',
  close: 'M6 6l12 12M18 6 6 18',
  phone: 'M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2Z',
  mail: 'M3 6h18v12H3zM3 7l9 6 9-6',
  whatsapp: 'M5 19l1.2-3.6A7.5 7.5 0 1 1 9 18.3L5 19Zm4.6-9.8c.2 2.4 2.6 4.8 5 5l1-1.2-1.6-.9-.8.8c-.9-.3-1.9-1.3-2.2-2.2l.8-.8-.9-1.6-1.3.9Z',
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, filled = false, size = 22 }: { name: IconName; filled?: boolean; size?: number }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false"
      fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d={PATHS[name]} />
    </svg>
  );
}
