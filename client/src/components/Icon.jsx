const paths = {
  helmet: 'M3 17v-2a9 9 0 0 1 7-9m4 0a9 9 0 0 1 7 9v2M10 12V4h4v8M2 17h20v3H2Z',
  pulse: 'M2 13h5l3-10 4 18 3-11 2 3h3',
  pause: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM10 8v8m4-8v8',
  crown: 'M5 20h14M3 6l5 4 4-7 4 7 5-4-2 10H5Z',
  filter: 'M2 4h20l-8 9v7l-4-2v-5Z',
  barcode: 'M3 4v16M7 7v10M10 4v16M14 6v12M17 7v10M21 4v16',
  tag: 'M3 3h9l10 10-9 9L3 12ZM8 8h.2',
  gauge: 'M3 18a10 10 0 1 1 18 0M12 14l5-6M5 11l2 1m5-8v2m7 5-2 1M14 15a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z',
  document: 'M5 2h9l5 5v15H5ZM14 2v6h5M8 12h8M8 16h6',
  info: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM12 11v6m0-10v.3',
  person: 'M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM4 21a8 7 0 0 1 16 0Z',
  reset: 'M12 3a9 9 0 1 1-6 2M2 5h4v4',
  check: 'm4 12 5 5L20 6',
  plus: 'M12 5v14M5 12h14',
  search: 'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0ZM16 16l5 5',
  previous: 'm15 6-6 6 6 6',
  next: 'm9 6 6 6-6 6',
  eye: 'M2 12Q12-4 22 12 12 28 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z',
  eyeOff: 'M3 3l18 18M9 5q7-2 13 7l-3 4M5 8l-3 4q6 9 14 6M10 10a3 3 0 0 0 4 4',
  mail: 'M2 5h20v14H2ZM2 6l10 7 10-7',
  lock: 'M5 10h14v11H5ZM8 10V7a4 4 0 0 1 8 0v3m-4 4v3',
  Dashboard: 'M3 10 12 2l9 8v11h-6v-7H9v7H3Z',
  Outages: 'M10.7 4a1.5 1.5 0 0 1 2.6 0L22 19a1.4 1.4 0 0 1-1.3 2H3.3A1.4 1.4 0 0 1 2 19ZM12 9v5m0 3v.3',
  'Field Crews': 'M15 7a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM6 21v-2a6 6 0 0 1 12 0v2ZM7 8a2 2 0 1 1-4 0 2 2 0 0 1 4 0Zm14 0a2 2 0 1 1-4 0 2 2 0 0 1 4 0ZM6 13H5a4 4 0 0 0-4 4v2h2m15-6h1a4 4 0 0 1 4 4v2h-2',
  'Work Orders': 'M8 5H4v17h16V5h-4M8 3h8v4H8ZM8 12h8m-8 5h6',
  Assets: 'M2 7l10-5 10 5-10 5ZM2 12l10 5 10-5M2 17l10 5 10-5',
  'Service Areas': 'M20 10q0 5-8 12Q4 15 4 10a8 8 0 1 1 16 0Zm-5 0a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z',
  Maintenance: 'M3 5h18v16H3ZM7 3v4m10-4v4M3 10h18M8 15l3 3 5-5',
  Inspections: 'M12 2 3 6v6q0 6 9 10 9-4 9-10V6ZM8 12l3 3 5-6',
  'Shift Handover': 'M3 7h17l-4-4m4 4-4 4M21 17H4l4-4m-4 4 4 4',
  Notifications: 'M5 10a7 7 0 0 1 14 0q0 5 2 7H3q2-2 2-7ZM10 21h4',
  Reports: 'M3 14h4v7H3ZM10 9h4v12h-4ZM17 3h4v18h-4Z',
  Administration: 'M10 2h4l.7 3 2 .9 2.7-1.1 2 3.4-2.3 2v3.6l2.3 2-2 3.4-2.7-1.1-2 .9-.7 3h-4l-.7-3-2-.9-2.7 1.1-2-3.4 2.3-2v-3.6l-2.3-2 2-3.4 2.7 1.1 2-.9ZM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  wrench: 'M14 3a6 6 0 0 0-5 8L2.5 18a2.5 2.5 0 0 0 3.5 3.5l7-6.5a6.5 6.5 0 0 0 8-8l-4 4-4-4 4-4Q15 2 14 3Z',
  history: 'M2 4v6h6M3 10a9.5 9.5 0 1 1 2 8M12 7v6l4 2',
  map: 'M2 6l7-3 6 3 7-3v15l-7 3-6-3-7 3ZM9 3v15m6-12v15',
  calendar: 'M3 5h18v16H3ZM7 2v6m10-6v6M3 11h18m-13 5h.1m4 0h.1m4 0h.1',
  clock: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM12 6v6l4 2',
  arrow: 'M3 12h18m-7-7 7 7-7 7',
  menu: 'M3 5h18M3 12h18M3 19h18',
  close: 'M5 5l14 14M19 5 5 19',
  bolt: 'M17 1 4 14h7l-4 9L21 9h-8Z',
};

export default function Icon({ name }) {
  return (
    <svg className="icon" aria-hidden="true" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d={paths[name]} />
    </svg>
  );
}
