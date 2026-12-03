import { useEffect, useRef, useState } from 'react';
import { Icon } from './icons';

const SECTIONS = [
  { path: '/', key: 'summary', icon: 'summary' },
  { path: '/movimientos', key: 'movements', icon: 'movements' },
  { path: '/cuentas', key: 'accounts', icon: 'accounts' },
  { path: '/presupuesto', key: 'budget', icon: 'budget' },
  { path: '/calendario', key: 'calendar', icon: 'calendar' },
  { path: '/metas', key: 'goals', icon: 'goal' },
  { path: '/divisas', key: 'fx', icon: 'fx' },
  { path: '/informes', key: 'reports', icon: 'reports' },
  { path: '/herramientas', key: 'tools', icon: 'tools' }
];
// Destinos de la barra inferior; el resto (y los ajustes) van en «Más»
const PRIMARY = ['/', '/movimientos', '/cuentas', '/presupuesto'];

const readCollapsed = () => {
  try { return localStorage.getItem('app-nav-collapsed') === '1'; } catch { return false; }
};

function NavLink({ to, search = '', current, navigate, children, ...rest }) {
  const onClick = (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    navigate(to);
  };
  return (
    <a href={to + search} onClick={onClick} aria-current={current ? 'page' : undefined} {...rest}>
      {children}
    </a>
  );
}

// Armazón: barra lateral plegable (≥1024 px) y barra inferior con «Más» (móvil)
export default function Shell({ path, search = '', navigate, t, user, onLogout, theme, toggleTheme, lang, setLang, children }) {
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const sheet = useRef(null);
  const moreBtn = useRef(null);
  const label = (key) => t(`nav.${key}`);

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      try { localStorage.setItem('app-nav-collapsed', prev ? '0' : '1'); } catch { /* ignorado */ }
      return !prev;
    });
  };

  const openMore = () => sheet.current?.showModal();
  const closeMore = () => sheet.current?.close();

  // Al cerrar la hoja (Esc, fondo o «Cerrar») el foco vuelve a «Más»
  useEffect(() => {
    const dlg = sheet.current;
    if (!dlg) return undefined;
    const onClose = () => moreBtn.current?.focus();
    dlg.addEventListener('close', onClose);
    return () => dlg.removeEventListener('close', onClose);
  }, []);

  const goFromSheet = (to) => { closeMore(); navigate(to); };
  const themeLabel = theme === 'dark' ? t('nav.themeDark') : t('nav.themeLight');
  const secondary = SECTIONS.filter((s) => !PRIMARY.includes(s.path));
  const moreActive = secondary.some((s) => s.path === path);
  const initials = (user?.username || '?').slice(0, 2).toUpperCase();

  return (
    <div className="app" data-collapsed={collapsed ? '' : undefined}>
      <a className="skip" href="#contenido">{t('nav.skip')}</a>

      <aside className="side">
        <div className="brand">tcs<span className="cursor">▍</span></div>
        <nav aria-label={t('nav.main')}>
          <ul>
            {SECTIONS.filter((s) => s.path !== '/herramientas').map((s) => (
              <li key={s.path}>
                <NavLink to={s.path} search={search} current={path === s.path} navigate={navigate} className="si" title={label(s.key)}>
                  <Icon name={s.icon} />
                  <span className="lb">{label(s.key)}</span>
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
        <div className="grow" />
        <ul>
          <li>
            <NavLink to="/herramientas" search={search} current={path === '/herramientas'} navigate={navigate} className="si" title={label('tools')}>
              <Icon name="tools" />
              <span className="lb">{label('tools')}</span>
            </NavLink>
          </li>
          <li>
            <button type="button" className="si" onClick={toggleTheme} title={themeLabel}>
              <Icon name="theme" />
              <span className="lb">{themeLabel}</span>
            </button>
          </li>
          <li>
            <button type="button" className="si" onClick={() => setLang(lang === 'es' ? 'en' : 'es')} title={t('nav.language')}>
              <span className="ico num" style={{ fontSize: 11, lineHeight: '16px', fontWeight: 500, textAlign: 'center' }} aria-hidden="true">{lang.toUpperCase()}</span>
              <span className="lb">{t('nav.language')}: {lang === 'es' ? 'Español' : 'English'}</span>
            </button>
          </li>
          <li>
            <button type="button" className="si" onClick={toggleCollapsed} aria-expanded={!collapsed}
              title={collapsed ? t('nav.expand') : t('nav.collapse')}>
              <Icon name="collapse" className="ico flip" />
              <span className="lb">{collapsed ? t('nav.expand') : t('nav.collapse')}</span>
            </button>
          </li>
        </ul>
        <div className="acct">
          <span className="av" aria-hidden="true">{initials}</span>
          <span className="lb">{user?.username}</span>
        </div>
      </aside>

      <main id="contenido" tabIndex={-1}>{children}</main>

      <nav className="bottom" aria-label={t('nav.main')}>
        {SECTIONS.filter((s) => PRIMARY.includes(s.path)).map((s) => (
          <NavLink key={s.path} to={s.path} search={search} current={path === s.path} navigate={navigate}>
            <Icon name={s.icon} />
            <span>{label(s.key)}</span>
          </NavLink>
        ))}
        <button ref={moreBtn} type="button" onClick={openMore} aria-haspopup="dialog"
          aria-current={moreActive ? 'page' : undefined}>
          <Icon name="more" />
          <span>{label('more')}</span>
        </button>
      </nav>

      <dialog ref={sheet} className="sheet" aria-label={label('more')}
        onClick={(e) => { if (e.target === sheet.current) closeMore(); }}>
        <div className="grip" aria-hidden="true" />
        {secondary.map((s) => (
          <NavLink key={s.path} to={s.path} search={search} current={path === s.path} navigate={navigate} className="row"
            onClick={(e) => { e.preventDefault(); goFromSheet(s.path); }}>
            <span>{label(s.key)}</span>
          </NavLink>
        ))}
        <div className="sep" />
        <button type="button" className="row" onClick={toggleTheme} style={{ width: '100%' }}>
          <span>{themeLabel}</span>
        </button>
        <button type="button" className="row" onClick={() => setLang(lang === 'es' ? 'en' : 'es')} style={{ width: '100%' }}>
          <span>{t('nav.language')}: {lang === 'es' ? 'Español' : 'English'}</span>
        </button>
        <div className="sep" />
        <button type="button" className="row" onClick={onLogout} style={{ width: '100%', color: 'var(--gasto)' }}>
          <span>{t('nav.signOut')}</span>
        </button>
        <button type="button" className="row" onClick={closeMore} style={{ width: '100%' }} autoFocus>
          <span>{t('nav.close')}</span>
        </button>
      </dialog>
    </div>
  );
}
