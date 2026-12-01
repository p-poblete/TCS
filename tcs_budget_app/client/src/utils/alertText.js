import { formatMoney, localeOf } from './formatters.js';

const fill = (text, params) =>
  Object.entries(params).reduce((acc, [k, v]) => acc.replace(`{{${k}}}`, () => String(v)), text);

/**
 * Compone título y mensaje de una alerta del servidor en el idioma activo.
 * `dictionaries` = { es, en } (los JSON de locales). Si la alerta no trae datos estructurados (servidor antiguo), usa su texto.
 */
export function composeAlert(alert, lang, dictionaries) {
  const d = alert?.data;
  const dict = (dictionaries[lang] || dictionaries.es)?.alerts;
  if (!d || !dict) return { title: alert?.title, message: alert?.message };

  if (d.kind === 'transaction') {
    const amount = formatMoney(d.amount, d.currency, localeOf(lang));
    return {
      title: d.type === 'expense' ? dict.expense : dict.income,
      message: fill(dict.registered, { description: d.description, amount })
    };
  }
  if (d.kind === 'limit') {
    return {
      title: d.category === 'needs' ? dict.limitNeeds : dict.limitWants,
      message: fill(dict.limitBody, { percent: d.percent })
    };
  }
  return { title: alert.title, message: alert.message };
}
