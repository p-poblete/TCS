// Verifica el contraste WCAG 2 de los tokens de docs/direccion-visual.md.
// Uso: node docs/prototipo/contraste.mjs  (sale con código 1 si algo no alcanza su mínimo)
const lum = (h) => { const c = h.slice(1).match(/../g).map((x) => parseInt(x, 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const temas = {
  oscuro: { fondos: { ground: '#0f0f0e', surface: '#131211', raised: '#171615' },
    texto: { text: '#ebe8e1', muted: '#b3aea4', faint: '#8f8a80', accent: '#f2a93b', warn: '#e6d35a', ingreso: '#3fc4ad', gasto: '#ff8a7a', neto: '#7aa7f5', cambiario: '#e48ad6', ajuste: '#a9a39a', apertura: '#d9d4c9' },
    control: { control: '#6e6a62' } },
  claro: { fondos: { ground: '#f3eee3', surface: '#f8f4eb', raised: '#faf7f0' },
    texto: { text: '#1d1b17', muted: '#57524a', faint: '#6b665c', accent: '#8f5300', warn: '#7a6500', ingreso: '#0b7566', gasto: '#b4413c', neto: '#2f5fb3', cambiario: '#9a3a8f', ajuste: '#6e685e', apertura: '#3d3a34' },
    control: { control: '#8a8273' } },
};
let fallos = 0;
for (const [tema, t] of Object.entries(temas)) {
  console.log(`\n${tema}`);
  for (const [grupo, minimo] of [['texto', 4.5], ['control', 3]]) for (const [k, c] of Object.entries(t[grupo])) {
    const r = Object.entries(t.fondos).map(([n, f]) => [n, ratio(c, f)]);
    const ok = r.every(([, v]) => v >= minimo); if (!ok) fallos++;
    console.log(`${ok ? 'ok ' : 'NO '} ${k.padEnd(10)} ${c}  ${r.map(([n, v]) => `${n} ${v.toFixed(2)}`).join('  ')}  (mín ${minimo})`);
  }
}
process.exit(fallos ? 1 : 0);
