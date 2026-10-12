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

  return {
    isValid: Object.keys(errors).length === 0,
    errors
  };
};