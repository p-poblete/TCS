import { useCallback, useEffect, useMemo, useState } from 'react';
import { parsePeriod, periodSearch } from '../utils/period';

// Router mínimo sobre la History API (sin dependencias). Rutas: «/», «/movimientos», «/cuentas», «/herramientas».
// El período global vive en la query (?p=2026-11 o ?from&to) y se conserva al navegar y con «atrás».
const ROUTES = ['/', '/movimientos', '/cuentas', '/presupuesto', '/calendario', '/metas', '/divisas', '/informes', '/herramientas'];

const normalize = (pathname) => {
  const clean = pathname.replace(/\/+$/, '') || '/';
  return ROUTES.includes(clean) ? clean : '/';
};

const read = () => ({ path: normalize(window.location.pathname), search: window.location.search });

export const useRoute = () => {
  const [loc, setLoc] = useState(read);

  useEffect(() => {
    const onPop = () => setLoc(read());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const push = useCallback((path, search) => {
    const url = path + search;
    if (url !== window.location.pathname + window.location.search) window.history.pushState({}, '', url);
    setLoc({ path, search });
  }, []);

  // Cambiar de sección conserva el período (la query actual); un enlace (S4) puede traer su propia query.
  const navigate = useCallback((to, search) => {
    push(normalize(to), search ?? window.location.search);
    window.scrollTo(0, 0);
  }, [push]);

  const setPeriod = useCallback((period) => push(normalize(window.location.pathname), periodSearch(period)), [push]);

  const period = useMemo(() => parsePeriod(loc.search), [loc.search]);

  return { path: loc.path, search: loc.search, period, navigate, setPeriod };
};
