/**
 * The icon set.
 *
 * Drawn here rather than pulled from a library: there are seven of them, they
 * all share one 24px grid and a 1.75 stroke, and a dependency for seven paths
 * is a dependency to keep up to date for no reason.
 */
interface IconProps {
  readonly size?: number;
  readonly className?: string;
}

function svg(size: number, className: string | undefined, children: React.ReactNode) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...(className === undefined ? {} : { className })}
    >
      {children}
    </svg>
  );
}

export function ChevronRight({ size = 18, className }: IconProps) {
  return svg(size, className, <path d="m9 18 6-6-6-6" />);
}

export function ArrowLeft({ size = 18, className }: IconProps) {
  return svg(size, className, <><path d="M19 12H5" /><path d="m12 19-7-7 7-7" /></>);
}

export function ArrowRight({ size = 18, className }: IconProps) {
  return svg(size, className, <><path d="M5 12h14" /><path d="m12 5 7 7-7 7" /></>);
}

export function Check({ size = 18, className }: IconProps) {
  return svg(size, className, <path d="M20 6 9 17l-5-5" />);
}

export function Lock({ size = 18, className }: IconProps) {
  return svg(
    size,
    className,
    <>
      <rect x="4" y="10" width="16" height="11" rx="2.5" />
      <path d="M8 10V7a4 4 0 0 1 8 0v3" />
    </>,
  );
}

export function Clock({ size = 18, className }: IconProps) {
  return svg(size, className, <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>);
}

export function Receipt({ size = 18, className }: IconProps) {
  return svg(
    size,
    className,
    <>
      <path d="M5 3.5h14v17l-2.5-1.5L14 20.5l-2-1.5-2 1.5-2.5-1.5L5 20.5z" />
      <path d="M9 9h6M9 13h4" />
    </>,
  );
}

export function Ban({ size = 18, className }: IconProps) {
  return svg(size, className, <><circle cx="12" cy="12" r="8.5" /><path d="m6 6 12 12" /></>);
}

/** The mark in the top-left. A coin, at 20px. */
export function Mark({ size = 20 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <circle cx="12" cy="12" r="9.5" fill="none" stroke="var(--border-strong)" strokeWidth="2" />
      <path
        d="M12 2.5a9.5 9.5 0 0 1 9.5 9.5"
        fill="none"
        stroke="var(--ink)"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
    </svg>
  );
}
