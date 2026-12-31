/**
 * Small inline icons. Drawn rather than typed, because a glyph like ⚙ renders
 * differently on every platform and often looks muddy at this size.
 */
export function Gear({ size = 17 }) {
  // Eight teeth, evenly spaced around the rim.
  const teeth = [0, 45, 90, 135, 180, 225, 270, 315];
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
      {teeth.map((angle) => (
        <rect
          key={angle}
          x="10.9"
          y="1.6"
          width="2.2"
          height="4"
          rx="1.1"
          fill="currentColor"
          transform={`rotate(${angle} 12 12)`}
        />
      ))}
      <circle cx="12" cy="12" r="7.4" stroke="currentColor" strokeWidth="2.1" />
      <circle cx="12" cy="12" r="2.7" fill="currentColor" />
    </svg>
  );
}

/** A small robot head — used wherever something was done by an agent. */
export function Bot({ size = 13 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
      {/* antenna */}
      <path d="M12 2.5v3" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      <circle cx="12" cy="2.4" r="1.6" fill="currentColor" />
      {/* head */}
      <rect x="3.5" y="6" width="17" height="13" rx="4" stroke="currentColor" strokeWidth="2" />
      {/* eyes */}
      <circle cx="9" cy="12.5" r="1.7" fill="currentColor" />
      <circle cx="15" cy="12.5" r="1.7" fill="currentColor" />
    </svg>
  );
}

/** The frame every line icon below shares: a 24-unit box, round 2-unit strokes. */
function Line({ size, children, width = 2, ...rest }) {
  return (
    <svg
      width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth={width} strokeLinecap="round" strokeLinejoin="round"
      aria-hidden="true" focusable="false" {...rest}
    >
      {children}
    </svg>
  );
}

export const Search = ({ size = 15 }) => (
  <Line size={size}><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" /></Line>
);

export const Plus = ({ size = 14 }) => <Line size={size}><path d="M12 5v14M5 12h14" /></Line>;

export const Close = ({ size = 14 }) => <Line size={size}><path d="M6.5 6.5l11 11M17.5 6.5l-11 11" /></Line>;

export const Check = ({ size = 12 }) => <Line size={size} width={2.6}><path d="M5 12.5l4.5 4.5L19 7.5" /></Line>;

/** Points right when shut, down when open. */
export const Chevron = ({ size = 12, open = true }) => (
  <Line size={size} width={2.4} style={{ transform: open ? 'rotate(90deg)' : 'none', transition: 'transform 0.12s' }}>
    <path d="M9.5 6l6 6-6 6" />
  </Line>
);

export const Arrow = ({ size = 12, up = false }) => (
  <Line size={size} width={2.4}><path d={up ? 'M12 19V5M6 11l6-6 6 6' : 'M12 5v14M6 13l6 6 6-6'} /></Line>
);

/** Six dots: something you can pick up and drag. */
export function Grip({ size = 12 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false">
      {[9, 15].flatMap((x) => [5.5, 12, 18.5].map((y) => <circle key={`${x}-${y}`} cx={x} cy={y} r="1.9" />))}
    </svg>
  );
}

export const Alert = ({ size = 11 }) => (
  <Line size={size} width={2.4}><path d="M12 4L2.8 19.5h18.4z" /><path d="M12 10v4" /><path d="M12 17h.01" /></Line>
);

export const Calendar = ({ size = 11 }) => (
  <Line size={size} width={2.2}><rect x="3.5" y="5" width="17" height="15.5" rx="2.5" /><path d="M3.5 10h17M8 3v4M16 3v4" /></Line>
);

export const Checklist = ({ size = 11 }) => (
  <Line size={size} width={2.2}><rect x="3.5" y="3.5" width="17" height="17" rx="3.5" /><path d="M8 12.2l2.8 2.8L16.5 9" /></Line>
);

export const Flag = ({ size = 11 }) => (
  <Line size={size} width={2.2}><path d="M5.5 21V4" /><path d="M5.5 4.5h11l-2.2 4 2.2 4h-11" /></Line>
);

export const Attention = ({ size = 14 }) => (
  <Line size={size}><circle cx="12" cy="12" r="8.5" /><path d="M12 7.8v5" /><path d="M12 16.2h.01" /></Line>
);

export const Clock = ({ size = 13 }) => (
  <Line size={size}><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></Line>
);

export const BoardIcon = ({ size = 15 }) => (
  <Line size={size}><rect x="3.5" y="4" width="5" height="16" rx="1.5" /><rect x="9.5" y="4" width="5" height="11" rx="1.5" /><rect x="15.5" y="4" width="5" height="7" rx="1.5" /></Line>
);

export const NotesIcon = ({ size = 15 }) => (
  <Line size={size}><path d="M4.5 4.5h15v9l-6 6h-9z" /><path d="M19.5 13.5h-6v6" /></Line>
);

export const ChartIcon = ({ size = 15 }) => (
  <Line size={size}><path d="M4 20h16" /><path d="M7 16v-5M12 16V6M17 16v-8" /></Line>
);

export const ArchiveIcon = ({ size = 15 }) => (
  <Line size={size}><rect x="3" y="4" width="18" height="5" rx="1.5" /><path d="M5 9v9.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V9" /><path d="M10 13h4" /></Line>
);
