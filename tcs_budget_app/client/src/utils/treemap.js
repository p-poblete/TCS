// Distribución «squarified» de un mapa de árbol (Bruls et al.): el área de cada recuadro es proporcional a su valor.
// `items` = [{ value, ... }] ya ordenados de mayor a menor; devuelve cada ítem con { x, y, w, h }.
export function squarify(items, width, height) {
  const total = items.reduce((s, i) => s + i.value, 0);
  if (!total || width <= 0 || height <= 0) return [];
  const scale = (width * height) / total;
  const nodes = items.map((i) => ({ ...i, area: i.value * scale }));
  const out = [];
  let x = 0;
  let y = 0;
  let w = width;
  let h = height;
  let row = [];

  const worst = (list, side) => {
    const s = list.reduce((a, b) => a + b.area, 0);
    const max = Math.max(...list.map((n) => n.area));
    const min = Math.min(...list.map((n) => n.area));
    return Math.max((side * side * max) / (s * s), (s * s) / (side * side * min));
  };
  const layRow = () => {
    const s = row.reduce((a, b) => a + b.area, 0);
    if (w >= h) {
      const cw = s / h;
      let yy = y;
      row.forEach((n) => { const rh = n.area / cw; out.push({ ...n, x, y: yy, w: cw, h: rh }); yy += rh; });
      x += cw; w -= cw;
    } else {
      const rh = s / w;
      let xx = x;
      row.forEach((n) => { const cw = n.area / rh; out.push({ ...n, x: xx, y, w: cw, h: rh }); xx += cw; });
      y += rh; h -= rh;
    }
    row = [];
  };

  let i = 0;
  while (i < nodes.length) {
    const side = Math.min(w, h);
    const node = nodes[i];
    if (!row.length || worst([...row, node], side) <= worst(row, side)) { row.push(node); i += 1; } else layRow();
  }
  if (row.length) layRow();
  return out;
}
