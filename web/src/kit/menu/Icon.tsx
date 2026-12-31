const paths = {
  menu: 'M4 3v5a3 3 0 0 0 6 0V3M7 3v18m11-18c-3 2-4 6-4 10h4m0-10v18',
  stats: 'M4 20h16M6 16V9m6 7V4m6 12v-5',
  prep: 'M3 10h18l-2 10H5ZM7 10l3-7m7 7-3-7M10 14v2m4-2v2',
  down: 'm6 9 6 6 6-6',
  check: 'm4 12 5 5L20 6',
  search: 'M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 1 1 13 0ZM15 15l6 6',
  close: 'm6 6 12 12M6 18 18 6',
  gallery: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
  list: 'M4 6h1m4 0h11M4 12h1m4 0h11M4 18h1m4 0h11',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  dish: 'M3 11h18c-1 11-17 11-18 0ZM8 21h8M8 7c2-1-1-3 1-4m5 4c2-1-1-3 1-4',
  pending: 'M21 12a9 9 0 1 1-9-9',
};

export function Icon({ name, size = 18 }: { name: keyof typeof paths; size?: number }) {
  return (
    <svg aria-hidden="true" className="gcm-icon shrink-0" data-icon={name} width={size} height={size}
      viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
      strokeLinecap="round" strokeLinejoin="round">
      <path pathLength="1" d={paths[name]} />
    </svg>
  );
}
