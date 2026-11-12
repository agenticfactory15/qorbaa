// The «دوائر القُربى» mark (D-067), drawn from design-system/logos/qurba-mark.svg with token colours so it follows light and dark themes.
export function LogoMark({ size = 56, title }: { size?: number; title?: string }) {
  return (
    <svg className="logo-mark" width={size} height={size} viewBox="0 0 100 100" role={title ? 'img' : undefined} aria-label={title} aria-hidden={title ? undefined : true}>
      <circle className="ring-outer" cx="50" cy="50" r="42" strokeDasharray="214 50" transform="rotate(-62 50 50)" />
      <circle className="ring-middle" cx="50" cy="50" r="30" strokeDasharray="150 38.5" transform="rotate(-22 50 50)" />
      <circle className="ring-inner" cx="50" cy="50" r="18" strokeDasharray="88 25" transform="rotate(18 50 50)" />
      <circle className="dot" cx="50" cy="50" r="7.5" />
    </svg>
  );
}
