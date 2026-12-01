import { Box } from '../components/kit';

// Herramientas: enlaces a las páginas estáticas (visor/importador CSV y países)
export default function ToolsView({ t }) {
  return (
    <>
      <div className="head">
        <div>
          <h1>{t('nav.tools')}</h1>
          <p className="sub">{t('tools.subtitle')}</p>
        </div>
      </div>
      <div className="g">
        <Box title={t('tools.title')}>
          <ul>
            <li>
              <a className="tool" href="/visor-csv/index.html">
                <b>{t('tools.csvTitle')}</b>
                <span className="muted">{t('tools.csvDesc')}</span>
              </a>
            </li>
            <li>
              <a className="tool" href="/paises/index.html">
                <b>{t('tools.countriesTitle')}</b>
                <span className="muted">{t('tools.countriesDesc')}</span>
              </a>
            </li>
          </ul>
        </Box>
      </div>
    </>
  );
}
