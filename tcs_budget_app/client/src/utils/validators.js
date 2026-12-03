import { isValidDay, localDay } from './period.js';

/**
 * Expresiones Regulares para validación de entrada
 */
const REGEX_PATTERNS = {
  // Permite letras (incluyendo acentos y ñ), números y espacios. Entre 3 y 50 caracteres.
  description: /^[a-zA-Z0-9áéíóúÁÉÍÓÚñÑ\s]{3,50}$/,
  
  // Números positivos mayores a 0, hasta 2 decimales (ej: 10, 15.5, 100.99)
  amount: /^(?!0(\.0{1,2})?$)\d+(\.\d{1,2})?$/
};

/**
 * Función Stateless: Valida los campos del formulario usando Regex.
 * @param {object} formData - Objeto con description y amount.
 * @returns {object} { isValid: boolean, errors: { description?: string, amount?: string } }
 */
export const validateTransactionForm = (formData) => {
  const errors = {};

  if (!REGEX_PATTERNS.description.test(formData.description.trim())) {
    errors.description = 'form.invalidDesc';
  }

  if (!REGEX_PATTERNS.amount.test(String(formData.amount).trim())) {
    errors.amount = 'form.invalidAmount';
  }

  // Fecha del movimiento (YYYY-MM-DD, día local): válida y no posterior a hoy
  if (formData.date !== undefined) {
    if (!isValidDay(formData.date)) errors.date = 'form.invalidDate';
    else if (formData.date > localDay()) errors.date = 'form.futureDate';
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors
  };
};

/**
 * Valida el formulario de cuentas (nombre, saldo inicial y fecha de apertura).
 * @returns {object} { isValid, errors: { name?, opening_balance?, opening_date? } } con claves i18n
 */
export const validateAccountForm = (form) => {
  const errors = {};
  const name = String(form.name || '').trim();
  if (!name || name.length > 60) errors.name = 'accounts.errName';
  if (!/^-?\d+(\.\d{1,2})?$/.test(String(form.opening_balance).trim())) errors.opening_balance = 'accounts.errBalance';
  if (!isValidDay(form.opening_date) || form.opening_date > localDay()) errors.opening_date = 'accounts.errDate';
  return { isValid: Object.keys(errors).length === 0, errors };
};

// R5: formulario de conciliación. `account` aporta los límites (apertura y conciliación vigente); el servidor decide.
export const validateReconcileForm = (form, account) => {
  const errors = {};
  if (!/^-?\d+(\.\d{1,2})?$/.test(String(form.balance ?? '').trim())) errors.balance = 'reconcile.errBalance';
  if (!isValidDay(form.date) || form.date > localDay() || form.date < account.opening_date || (account.reconciled_at && form.date < account.reconciled_at)) {
    errors.date = 'reconcile.errDate';
  }
  return { isValid: Object.keys(errors).length === 0, errors };
};

// R4: formulario de transferencia. `from`/`to` son las cuentas elegidas; el servidor decide el resto.
export const validateTransferForm = (form, from, to) => {
  const errors = {};
  if (!from) errors.from = 'transfer.errFrom';
  if (!to) errors.to = 'transfer.errTo';
  else if (from && from.id === to.id) errors.to = 'transfer.errSame';
  if (!/^(?!0(\.0{1,2})?$)\d+(\.\d{1,2})?$/.test(String(form.from_amount ?? '').trim())) errors.from_amount = 'transfer.errAmount';
  if (from && to && from.currency !== to.currency && !/^(?!0(\.0{1,2})?$)\d+(\.\d{1,2})?$/.test(String(form.to_amount ?? '').trim())) errors.to_amount = 'transfer.errReceived';
  if (!isValidDay(form.date) || form.date > localDay()) errors.date = 'form.futureDate';
  return { isValid: Object.keys(errors).length === 0, errors };
};

// C12.2: umbral «USD ≥ X» (PEN por USD): número > 0 y como máximo 1000, hasta 4 decimales. Vacío = sin alerta.
export const validateUsdThreshold = (value) => {
  const v = String(value ?? '').trim();
  if (v === '') return null;
  if (!/^\d+(\.\d{1,4})?$/.test(v) || Number(v) <= 0 || Number(v) > 1000) return 'fx.errThreshold';
  return null;
};

// R7: importes del presupuesto (límite mensual > 0; ingreso planificado ≥ 0), con hasta 2 decimales.
const POSITIVE = /^(?!0(\.0{1,2})?$)\d+(\.\d{1,2})?$/;
const NON_NEGATIVE = /^\d+(\.\d{1,2})?$/;
export const validateLimit = (value) => (POSITIVE.test(String(value ?? '').trim()) ? null : 'budget.errLimit');
export const validatePlannedIncome = (value) => (NON_NEGATIVE.test(String(value ?? '').trim()) ? null : 'budget.errIncome');
export const validateCategoryForm = (form) => {
  const errors = {};
  const name = String(form.name || '').trim();
  if (!name || name.length > 40) errors.name = 'budget.errName';
  if (String(form.monthly_limit ?? '').trim() !== '' && validateLimit(form.monthly_limit)) errors.monthly_limit = 'budget.errLimit';
  return { isValid: Object.keys(errors).length === 0, errors };
};
