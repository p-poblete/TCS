const transactionRepository = require('../repositories/transactionRepository');
const userRepository = require('../repositories/userRepository');
const accountRepository = require('../repositories/accountRepository');
const rates = require('./ratesService');
const dates = require('../utils/dates');

const httpError = (message, status) => {
  const err = new Error(message);
  err.status = status;
  return err;
};

class BudgetService {
  /**
   * Valida los datos de una transacción y devuelve el objeto limpio
   * (lo comparten crear y editar).
   */
  _clean(data, userId, { defaultDate = true } = {}) {
    if (!data.description || typeof data.description !== 'string' || data.description.trim() === '') {
      throw httpError('La descripción es obligatoria.', 400);
    }

    if (!data.amount || isNaN(data.amount) || Number(data.amount) <= 0) {
      throw httpError('El monto debe ser un número mayor a 0.', 400);
    }

    if (!['income', 'expense'].includes(data.type)) {
      throw httpError('El tipo debe ser "income" (ingreso) o "expense" (gasto).', 400);
    }

    if (data.type === 'expense' && !['needs', 'wants', 'savings'].includes(data.category)) {
      throw httpError('La categoría del gasto debe ser: necesidades (needs), deseos (wants) o ahorro (savings).', 400);
    }

    const currency = (data.currency || 'USD').toUpperCase();
    if (!rates.SYMBOLS.includes(currency)) {
      throw httpError(`Moneda no soportada: ${currency}. Usa una de: ${rates.SYMBOLS.join(', ')}.`, 400);
    }

    const parsedAmount = parseFloat(data.amount);

    const date = this._resolveDate(userId, data.date, defaultDate);

    // R3: cuenta opcional (sin ella: la Principal de la divisa, al escribir)
    const rawAccount = data.account_id ?? data.accountId;
    let accountId;
    if (rawAccount !== undefined && rawAccount !== null && rawAccount !== '') {
      accountId = Number(rawAccount);
      if (!Number.isInteger(accountId) || accountId <= 0) throw httpError('La cuenta indicada no es válida.', 400);
    }

    return {
      ...(date ? { date } : {}),
      ...(accountId !== undefined ? { accountId } : {}),
      description: data.description.trim(),
      amount: parsedAmount,
      originalAmount: parsedAmount,
      currency,
      type: data.type,
      category: data.type === 'expense' ? data.category : 'savings'
    };
  }

  /**
   * R6: «YYYY-MM-DD» (día local elegido) se guarda a las 12:00 locales; un ISO 8601
   * completo se conserva. Sin fecha: hoy a las 12:00 locales (en alta). Una fecha
   * posterior a hoy (en la zona del usuario) se rechaza con 400 (R3).
   */
  _resolveDate(userId, raw, defaultDate) {
    const tz = userRepository.getTimezone(userId);
    const today = dates.localDay(new Date(), tz);
    if (raw === undefined || raw === null || raw === '') {
      return defaultDate ? dates.noonIso(today, tz) : undefined;
    }
    if (typeof raw !== 'string') throw httpError('La fecha debe estar en formato ISO 8601.', 400);
    let day;
    let iso;
    if (dates.isValidDay(raw)) {
      day = raw;
      iso = dates.noonIso(raw, tz);
    } else if (/^\d{4}-\d{2}-\d{2}T/.test(raw) && Number.isFinite(Date.parse(raw))) {
      day = dates.localDay(new Date(raw), tz);
      iso = new Date(raw).toISOString();
    } else {
      throw httpError('La fecha debe estar en formato ISO 8601.', 400);
    }
    if (day > today) throw httpError('La fecha no puede ser posterior a hoy.', 400);
    return iso;
  }

  /**
   * R0: antes de escribir, pide al proveedor las tasas de las fechas del movimiento (o de
   * todas las filas de una importación) que falten en fx_rates. Nunca lanza ni valida: si
   * la API cae, la escritura síncrona usa la tasa anterior más cercana (rate_estimated=1).
   * `existingId` (edición sin fecha) toma la fecha del movimiento guardado.
   */
  async prepareRates(userId, input, existingId) {
    try {
      const tz = userRepository.getTimezone(userId);
      const list = Array.isArray(input) ? input : [input];
      const days = [];
      for (const item of list) {
        if (!item || typeof item !== 'object') continue;
        const currency = String(item.originalCurrency || item.currency || '').toUpperCase();
        // un movimiento en PEN sobre una cuenta en PEN no necesita tasa (R0)
        if (currency === 'PEN' && this._accountCurrency(userId, item, existingId) === 'PEN') continue;
        let iso;
        try { iso = this._resolveDate(userId, item.date, true); } catch { continue; }
        if (!item.date && existingId) iso = transactionRepository.dateOf(userId, existingId) || iso;
        days.push(dates.localDay(new Date(iso), tz));
      }
      await rates.ensureDaysBounded(days); // R0: espera acotada; si no llega, se estima con la anterior
    } catch { /* la escritura valida y estima */ }
  }

  // Divisa de la cuenta de un movimiento: la indicada, la actual (al editar) o la Principal (PEN si no existe aún).
  _accountCurrency(userId, item, existingId) {
    const id = Number(item.account_id ?? item.accountId ?? (existingId ? transactionRepository.accountOf(userId, existingId) : 0));
    return (Number.isInteger(id) && id > 0 ? accountRepository.get(userId, id)?.currency : null) || 'PEN';
  }

  importTransactions(userId, rows) {
    if (!Array.isArray(rows) || rows.length === 0 || rows.length > 10000) {
      throw httpError('Selecciona entre 1 y 10 000 movimientos por importación.', 400);
    }
    const cleaned = rows.map((row, index) => {
      try {
        if (!row || typeof row !== 'object' || Array.isArray(row)) throw Error('Movimiento inválido.');
        const original = row.originalAmount !== undefined && row.originalAmount !== '';
        const amount = original ? row.originalAmount : row.amount;
        const currency = original ? (row.originalCurrency || row.currency) : row.currency;
        if (typeof currency !== 'string' || !currency.trim()) throw Error('La moneda es obligatoria.');
        if (!['string', 'number'].includes(typeof amount) || !Number.isFinite(Number(amount)) || Number(amount) <= 0) throw Error('El monto debe ser finito y mayor a cero.');
        return this._clean({ ...row, amount: Number(amount), currency: currency.trim() }, userId);
      } catch (error) { throw httpError(`Movimiento ${index + 1}: ${error.message}`, 400); }
    });
    return transactionRepository.importMany(userId, cleaned);
  }

  _parseId(id) {
    const numericId = Number(id);
    if (!Number.isInteger(numericId) || numericId <= 0) {
      throw httpError('El id de la transacción no es válido.', 400);
    }
    return numericId;
  }

  /**
   * Valida y procesa una nueva transacción registrando su divisa nativa.
   * (El repositorio calcula el monto en PEN con la tasa vigente.)
   */
  addTransaction(userId, data) {
    return transactionRepository.create(userId, this._clean(data, userId));
  }

  /**
   * Actualiza una transacción existente.
   */
  updateTransaction(userId, id, data) {
    const numericId = this._parseId(id);
    const updated = transactionRepository.update(userId, numericId, this._clean(data, userId, { defaultDate: false }));
    if (!updated) throw httpError('Transacción no encontrada.', 404);
    return updated;
  }

  /**
   * Elimina una transacción existente.
   */
  deleteTransaction(userId, id) {
    const numericId = this._parseId(id);
    const deleted = transactionRepository.delete(userId, numericId);
    if (!deleted) throw httpError('Transacción no encontrada.', 404);
    return { id: numericId, ...(Array.isArray(deleted) ? { reconciliationLost: deleted } : {}) };
  }

  /**
   * Procesa todas las transacciones convirtiendo los montos dinámicamente
   * a la divisa solicitada por el Ticker / Tablero global (targetCurrency),
   * usando las tasas reales de ratesService (sin tablas fijas).
   */
  getBudgetSummary(userId, targetCurrency, { from, to } = {}) {
    // R1 (desde 3b): las filas kind≠normal (transferencias y ajustes) no entran en totales ni en el 50/30/20.
    let rawTransactions = (transactionRepository.getAll(userId) || []).filter((t) => t.kind === 'normal');
    // Período opcional (días locales inclusivos, parte de fecha del ISO). Sin él: histórico.
    if (from && to) rawTransactions = rawTransactions.filter((t) => t.date.slice(0, 10) >= from && t.date.slice(0, 10) <= to);
    // R1: `currency` manda sobre la divisa principal del usuario; sin ella, la principal.
    let activeCurrency = (targetCurrency || userRepository.getBaseCurrency(userId)).toUpperCase();

    if (!rates.SYMBOLS.includes(activeCurrency)) {
      throw new Error(`Moneda no soportada: ${activeCurrency}.`);
    }

    // R0/R1: cada movimiento aporta su monto en PEN convertido con la tasa PEN→divisa de su
    // fecha (la anterior o la posterior más cercana si falta). Sin ninguna tasa: solo PEN, con aviso.
    const requestedCurrency = activeCurrency;
    let estimated = false;
    let factors = null;
    if (activeCurrency !== 'PEN') {
      factors = rawTransactions.map((t) => rates.rateOn(t.date.slice(0, 10), 'PEN', activeCurrency, 'read'));
      if (factors.some((f) => !f)) { activeCurrency = 'PEN'; factors = null; estimated = true; }
      else estimated = factors.some((f) => f.estimated);
    }

    // 1. Mapeo seguro con protección contra campos nulos
    const transactions = rawTransactions.map((t, i) => {
      const originalCurrency = (t.currency || 'USD').toUpperCase();
      const originalAmount = parseFloat(t.originalAmount ?? t.amount ?? 0);
      const convertedAmount = factors ? t.amount * factors[i].rate : t.amount;

      return {
        id: t.id,
        description: t.description || '',
        type: t.type,
        category: t.category,
        date: t.date,
        originalAmount,
        originalCurrency,
        amount: parseFloat(convertedAmount.toFixed(2))
      };
    });

    // 2. Sumatoria de ingresos y gastos
    const totalIncome = transactions
      .filter((t) => t.type === 'income')
      .reduce((sum, t) => sum + t.amount, 0);

    const totalExpenses = transactions
      .filter((t) => t.type === 'expense')
      .reduce((sum, t) => sum + t.amount, 0);

    // 3. Objetivos ideales de la regla 50/30/20 calculados en la divisa activa
    const targets = {
      needs: totalIncome * 0.50,
      wants: totalIncome * 0.30,
      savings: totalIncome * 0.20
    };

    // 4. Suma real gastada por categoría en la divisa activa
    const spent = {
      needs: transactions
        .filter((t) => t.type === 'expense' && t.category === 'needs')
        .reduce((sum, t) => sum + t.amount, 0),
      wants: transactions
        .filter((t) => t.type === 'expense' && t.category === 'wants')
        .reduce((sum, t) => sum + t.amount, 0),
      savings: transactions
        .filter((t) => t.type === 'expense' && t.category === 'savings')
        .reduce((sum, t) => sum + t.amount, 0)
    };

    // 5. Alertas de presupuesto
    const alerts = {
      needsExceeded: spent.needs > targets.needs,
      wantsExceeded: spent.wants > targets.wants,
      savingsExceeded: spent.savings > targets.savings
    };

    // 6. Porcentajes de consumo
    const usagePercentages = {
      needs: targets.needs > 0 ? Math.round((spent.needs / targets.needs) * 100) : 0,
      wants: targets.wants > 0 ? Math.round((spent.wants / targets.wants) * 100) : 0,
      savings: targets.savings > 0 ? Math.round((spent.savings / targets.savings) * 100) : 0
    };

    // Campos nuevos (opcionales) solo fuera de PEN: en PEN el contrato no cambia.
    const fxInfo = requestedCurrency === 'PEN' ? {} : {
      estimated,
      ...(activeCurrency !== requestedCurrency ? { fxUnavailable: true, requestedCurrency } : {})
    };

    return {
      currency: activeCurrency,
      ...fxInfo,
      totalIncome: parseFloat(totalIncome.toFixed(2)),
      totalExpenses: parseFloat(totalExpenses.toFixed(2)),
      balance: parseFloat((totalIncome - totalExpenses).toFixed(2)),
      targets: {
        needs: parseFloat(targets.needs.toFixed(2)),
        wants: parseFloat(targets.wants.toFixed(2)),
        savings: parseFloat(targets.savings.toFixed(2))
      },
      spent: {
        needs: parseFloat(spent.needs.toFixed(2)),
        wants: parseFloat(spent.wants.toFixed(2)),
        savings: parseFloat(spent.savings.toFixed(2))
      },
      usagePercentages,
      alerts,
      transactions
    };
  }
}

module.exports = new BudgetService();