const paths = {
  summary: 'M3 12 12 4l9 8M5 10v10h14V10',
  movements: 'M4 7h13m-3-3 3 3-3 3M20 17H7m3-3-3 3 3 3',
  accounts: 'M3 7h18v12H3zM3 11h18M7 15h3',
  tools: 'M14.5 6.5a4 4 0 0 0-5 5L4 17l3 3 5.5-5.5a4 4 0 0 0 5-5l-2.5 2.5-2-2z',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  collapse: 'm14 7-5 5 5 5',
  rows: 'M4 6h16M4 12h16M4 18h16',
  chart: 'M4 20V10m6 10V4m6 16v-7m4 7H3',
  theme: 'M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z',
  logout: 'M9 4H5v16h4m5-12 4 4-4 4m4-4H9'
};

export function Icon({ name, className = 'ico' }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
      <path d={paths[name]} />
    </svg>
  );
}
