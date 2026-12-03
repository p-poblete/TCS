import { useOnline } from '../hooks/useOnline';

// Aviso sin conexión (PWA): el armazón carga desde la caché, pero no se puede escribir ni ver cifras nuevas.
export default function OfflineBanner({ t }) {
  const online = useOnline();
  if (online) return null;
  return (
    <div className="offline" role="status">
      <span aria-hidden="true">~ </span>{t('app.offline')}
    </div>
  );
}
