interface LogoProps {
  size?: number;
  className?: string;
}

export function Logo({ size = 22, className = "" }: LogoProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-label="Lumen"
    >
      <circle cx="16" cy="16" r="11" stroke="currentColor" strokeWidth="1.6" />
      <circle cx="12" cy="13" r="4.5" fill="currentColor" />
    </svg>
  );
}
