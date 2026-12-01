const token = (name) => `rgb(var(--ch-${name}) / <alpha-value>)`;

/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  // El tema se fija siempre en <html data-theme="dark|light"> (script de index.html y useTheme)
  darkMode: ['selector', '[data-theme="dark"]'],
  theme: {
    extend: {
      colors: {
        ground: token('ground'),
        surface: token('surface'),
        raised: token('raised'),
        active: token('active'),
        'box-border': token('box-border'),
        border: token('border'),
        rule: token('rule'),
        grid: token('grid'),
        control: token('control'),
        text: token('text'),
        muted: token('muted'),
        faint: token('faint'),
        accent: token('accent'),
        warn: token('warn'),
        ingreso: token('ingreso'),
        gasto: token('gasto'),
        neto: token('neto'),
        cambiario: token('cambiario'),
        ajuste: token('ajuste'),
        apertura: token('apertura'),
        'primary-bg': token('primary-bg'),
        'primary-fg': token('primary-fg')
      },
      fontFamily: {
        sans: ['"IBM Plex Sans"', 'system-ui', 'sans-serif'],
        mono: ['"IBM Plex Mono"', 'ui-monospace', 'monospace']
      },
      borderRadius: { box: '14px', tip: '10px', ctl: '8px', row: '6px', chip: '6px', bar: '4px', sheet: '20px' }
    }
  },
  plugins: []
};
