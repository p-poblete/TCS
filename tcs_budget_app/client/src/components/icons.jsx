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
  budget: 'M4 20V9m5 11V4m5 16v-8m5 8V7',
  calendar: 'M4 6h16v14H4zM4 10h16M8 3v4m8-4v4M8 14h2m4 0h2m-8 3h2',
  goal: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm0 5a4 4 0 1 0 0 8 4 4 0 0 0 0-8zm0 3.5v1',
  fx: 'M4 17l5-6 4 3 7-8M16 6h4v4',
  reports: 'M6 3h9l4 4v14H6zM14 3v5h5M9 13h7m-7 4h7',
  bell: 'M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 20a2 2 0 0 0 4 0',
  logout: 'M9 4H5v16h4m5-12 4 4-4 4m4-4H9'
};

export function Icon({ name, className = 'ico' }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
      <path d={paths[name]} />
    </svg>
  );
}
