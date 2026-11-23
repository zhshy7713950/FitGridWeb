import type { SVGProps } from "react";

export function GridIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true" {...props}>
      <rect x="3" y="3" width="7" height="7" rx="1" />
      <rect x="14" y="3" width="7" height="7" rx="1" />
      <rect x="3" y="14" width="7" height="7" rx="1" />
      <rect x="14" y="14" width="7" height="7" rx="1" />
    </svg>
  );
}

export function BrandMark({
  size = 28,
  className,
  ...props
}: SVGProps<SVGSVGElement> & { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      aria-hidden="true"
      className={className}
      {...props}
    >
      <rect
        x="2"
        y="2"
        width="60"
        height="60"
        rx="6"
        fill="var(--surface-raised)"
        stroke="var(--line-strong)"
        strokeWidth="2.5"
      />
      <path
        d="M16 14H48V21H23V29H41V35H23V50H16V14Z"
        fill="var(--logo-spine)"
      />
      <path
        d="M35 39H48V50H31V44H42V39H35Z"
        fill="var(--action)"
      />
      <rect x="42" y="27" width="6" height="6" fill="var(--positive)" />
    </svg>
  );
}
