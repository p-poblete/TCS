const transactionRepository = require('../repositories/transactionRepository');
const userRepository = require('../repositories/userRepository');
const accountRepository = require('../repositories/accountRepository');
const categoryRepository = require('../repositories/categoryRepository');
const rates = require('./ratesService');
const dates = require('../utils/dates');

const httpError = (message, status) => {
  const err = new Error(message);
  err.status = status;
  return err;
};

// Monto máximo por movimiento (mil millones): evita desbordes y cifras absurdas en saldos y gráficos.
const MAX_AMOUNT = 1e9;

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
    if (Number(data.amount) > MAX_AMOUNT) {
      throw httpError(`El monto no puede superar ${MAX_AMOUNT.toLocaleString('en-US')}.`, 400);
    }

    if (!['income', 'expense'].includes(data.type)) {
      throw httpError('El tipo debe ser "income" (ingreso) o "expense" (gasto).', 400);
    }

    // R7: category_id opcional; su grupo debe coincidir con `category`. Sin `category`, se toma el del category_id.
    const rawCategory = data.category_id ?? data.categoryId;
    let categoryId;
    let group = data.category;
    if (rawCategory !== undefined && rawCategory !== null && rawCategory !== '') {
      categoryId = Number(rawCategory);
      if (!Number.isInteger(categoryId) || categoryId <= 0) throw httpError('La categoría indicada no es válida.', 400);
      const found = categoryRepository.get(userId, categoryId);
      if (!found) throw httpError('Categoría no encontrada.', 404);
      if (data.type === 'expense') {
        if (found.archived) throw httpError('La categoría está archivada.', 400);
        if (group === undefined || group === null || group === '') group = found.group;
        if (group !== found.group) throw httpError(`La categoría «${found.name}» pertenece al grupo ${found.group}, no a ${group}.`, 400);
      } else {
        categoryId = undefined; // un ingreso no lleva categoría
      }
    }

    if (data.type === 'expense' && !['needs', 'wants', 'savings'].includes(group)) {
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
      ...(categoryId !== undefined ? { categoryId } : {}),
      description: data.description.trim(),
      amount: parsedAmount,
      originalAmount: parsedAmount,
      currency,
      type: data.type,
      category: data.type === 'expense' ? group : 'savings'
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
      const byName = new Map(accountRepository.list(userId).map((a) => [a.name, a.currency]));
      for (const item of list) {
        if (!item || typeof item !== 'object') continue;
        const currency = String(item.originalCurrency || item.currency || '').toUpperCase();
        // un movimiento en PEN sobre una cuenta en PEN no necesita tasa (R0)
        if (currency === 'PEN' && this._accountCurrency(userId, item, existingId, byName) === 'PEN') continue;
        let iso;
        try { iso = this._resolveDate(userId, item.date, true); } catch { continue; }
        if (!item.date && existingId) iso = transactionRepository.dateOf(userId, existingId) || iso;
        days.push(dates.localDay(new Date(iso), tz));
      }
      await rates.ensureDaysBounded(days); // R0: espera acotada; si no llega, se estima con la anterior
    } catch { /* la escritura valida y estima */ }
  }

  // Divisa de la cuenta de un movimiento: la indicada, la actual (al editar) o la Principal (PEN si no existe aún).
  _accountCurrency(userId, item, existingId, byName) {
    if (byName && typeof item.account === 'string' && byName.has(item.account.trim())) return byName.get(item.account.trim());
    const id = Number(item.account_id ?? item.accountId ?? (existingId ? transactionRepository.accountOf(userId, existingId) : 0));
    return (Number.isInteger(id) && id > 0 ? accountRepository.get(userId, id)?.currency : null) || 'PEN';
  }

  /**
   * R11: valida todo el lote sin escribir. Resuelve la cuenta de cada fila (columna `account` por
   * nombre exacto, `account_id`, o la cuenta destino `defaultAccountId`) y su categoría
   * (`category_name`: existente, o nueva en el grupo de la fila; en otro grupo se rechaza).
   * Cada error lleva la fila (`row`: la del archivo si la fila trae `row`, si no su posición).
   */
  _prepareImport(userId, rows, defaultAccountId) {
    if (!Array.isArray(rows) || rows.length === 0 || rows.length > 10000) {
      throw httpError('Selecciona entre 1 y 10 000 movimientos por importación.', 400);
    }
    let fallback;
    if (defaultAccountId !== undefined && defaultAccountId !== null && defaultAccountId !== '') {
      fallback = Number(defaultAccountId);
      if (!Number.isInteger(fallback) || fallback <= 0 || !accountRepository.get(userId, fallback)) {
        throw Object.assign(httpError('La cuenta destino no existe.', 404), { field: 'default_account_id' });
      }
    }
    const accountsByName = new Map(accountRepository.list(userId).map((a) => [a.name, a.id]));
    const categories = categoryRepository.list(userId);
    const planned = new Map(); // nombre (minúsculas) → grupo, categorías nuevas del propio lote
    return rows.map((row, index) => {
      const rowNo = Number.isInteger(row?.row) && row.row > 0 ? row.row : index + 1;
      const fail = (message, field) => { throw Object.assign(httpError(`Movimiento ${rowNo}: ${message}`, 400), { row: rowNo, ...(field ? { field } : {}) }); };
      try {
        if (!row || typeof row !== 'object' || Array.isArray(row)) throw Error('Movimiento inválido.');
        const original = row.originalAmount !== undefined && row.originalAmount !== '';
        const amount = original ? row.originalAmount : row.amount;
        const currency = original ? (row.originalCurrency || row.currency) : row.currency;
        if (typeof currency !== 'string' || !currency.trim()) throw Error('La moneda es obligatoria.');
        if (!['string', 'number'].includes(typeof amount) || !Number.isFinite(Number(amount)) || Number(amount) <= 0) throw Error('El monto debe ser finito y mayor a cero.');
        const data = { ...row, amount: Number(amount), currency: currency.trim() };
        // cuenta: nombre exacto > account_id > cuenta destino
        const accountName = typeof row.account === 'string' ? row.account.trim() : '';
        if (accountName) {
          if (!accountsByName.has(accountName)) fail(`la cuenta «${accountName}» no existe.`, 'account');
          data.account_id = accountsByName.get(accountName);
        } else if ((data.account_id ?? data.accountId) === undefined || (data.account_id ?? data.accountId) === '') {
          if (fallback) data.account_id = fallback;
        }
        // categoría por nombre (solo gastos)
        const catName = typeof row.category_name === 'string' ? row.category_name.trim() : '';
        let newCategory;
        if (catName && row.type === 'expense' && (data.category_id ?? data.categoryId) === undefined) {
          const lower = catName.toLowerCase();
          const group = ['needs', 'wants', 'savings'].includes(row.category) ? row.category : undefined;
          const same = categories.filter((c) => c.name.toLowerCase() === lower);
          const hit = group ? same.find((c) => c.group === group) : same[0];
          if (hit) data.category_id = hit.id;
          else if (same.length) fail(`la categoría «${catName}» ya existe en el grupo ${same[0].group}, no en ${group}.`, 'category_name');
          else if (planned.has(lower)) {
            if (group && planned.get(lower) !== group) fail(`la categoría «${catName}» ya se crea en el grupo ${planned.get(lower)}, no en ${group}.`, 'category_name');
            data.category = group ?? planned.get(lower);
            newCategory = { name: catName, group: data.category };
          } else {
            if (!group) throw Error('La categoría del gasto debe ser: necesidades (needs), deseos (wants) o ahorro (savings).');
            planned.set(lower, group);
            newCategory = { name: catName, group };
          }
        }
        const cleaned = this._clean(data, userId);
        return { ...cleaned, rowNo, ...(newCategory ? { newCategory } : {}) };
      } catch (error) {
        if (error.row) throw error;
        throw Object.assign(httpError(`Movimiento ${rowNo}: ${error.message}`, error.status && error.status < 500 ? 400 : error.status || 400), { row: rowNo });
      }
    });
  }

  importTransactions(userId, rows, { defaultAccountId } = {}) {
    return transactionRepository.importMany(userId, this._prepareImport(userId, rows, defaultAccountId));
  }

  /**
   * R11: vista previa. Valida el lote igual que importar y marca como posible duplicado cada fila
   * idéntica (día, importe y divisa, descripción y cuenta) a un movimiento existente.
   */
  previewImport(userId, rows, { defaultAccountId } = {}) {
    const cleaned = this._prepareImport(userId, rows, defaultAccountId);
    const principals = new Map(accountRepository.list(userId).filter((a) => a.is_default).map((a) => [a.currency, a.id]));
    const keyOf = (day, amount, currency, description, accountId) => `${day}|${Number(amount).toFixed(2)}|${currency}|${description.trim()}|${accountId ?? ''}`;
    const existing = new Set(transactionRepository.getAll(userId)
      .filter((t) => t.kind === 'normal')
      .map((t) => keyOf(t.date.slice(0, 10), t.originalAmount, t.currency, t.description, t.accountId)));
    // Duplicados dentro del propio archivo: la primera aparición es nueva; las repeticiones se marcan con `in_file`.
    const seen = new Set();
    const result = cleaned.map((c, i) => {
      const key = keyOf(c.date.slice(0, 10), c.originalAmount, c.currency, c.description, c.accountId ?? principals.get(c.currency));
      const inFile = seen.has(key);
      seen.add(key);
      // Un ingreso no lleva categoría: `category_name` se ignora y se avisa
      const src = rows[i];
      const warnings = src?.type === 'income' && typeof src.category_name === 'string' && src.category_name.trim() ? ['income_category_ignored'] : [];
      return { row: c.rowNo, duplicate: existing.has(key) || inFile, ...(inFile ? { in_file: true } : {}), ...(warnings.length ? { warnings } : {}) };
    });
    return {
      rows: result,
      duplicates: result.filter((r) => r.duplicate).length,
      warnings: result.reduce((n, r) => n + (r.warnings ? 1 : 0), 0),
      new_categories: [...new Map(cleaned.filter((c) => c.newCategory).map((c) => [c.newCategory.name.toLowerCase(), c.newCategory])).values()]
    };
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
  getBudgetSummary(userId, targetCurrency, { from, to, categoryId } = {}) {
    // R1 (desde 3b): las filas kind≠normal (transferencias y ajustes) no entran en totales ni en el 50/30/20.
    const everyRow = transactionRepository.getAll(userId) || [];
    let rawTransactions = everyRow.filter((t) => t.kind === 'normal');
    let transferRows = everyRow.filter((t) => t.kind === 'transfer');
    // Período opcional (días locales inclusivos, parte de fecha del ISO). Sin él: histórico.
    if (from && to) {
      const inPeriod = (t) => t.date.slice(0, 10) >= from && t.date.slice(0, 10) <= to;
      rawTransactions = rawTransactions.filter(inPeriod);
      transferRows = transferRows.filter(inPeriod);
    }
    if (categoryId) rawTransactions = rawTransactions.filter((t) => t.categoryId === categoryId);
    // R1: `currency` manda sobre la divisa principal del usuario; sin ella, la principal.
    let activeCurrency = (targetCurrency || userRepository.getBaseCurrency(userId)).toUpperCase();

    if (!rates.SYMBOLS.includes(activeCurrency)) {
      throw httpError(`Moneda no soportada: ${activeCurrency}.`, 400);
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
        // R7: solo con período (el contrato histórico sin from/to no cambia)
        ...(from || to ? { categoryId: t.categoryId ?? null } : {}),
        date: t.date,
        originalAmount,
        originalCurrency,
        amount: parseFloat(convertedAmount.toFixed(2))
      };
    });

    // R4: las transferencias se listan (un elemento por par) pero no suman en ingresos, gastos ni presupuesto.
    const transfers = this._transferList(userId, transferRows, activeCurrency, factors === null);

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
      transactions,
      ...(transfers.length ? { transfers } : {}) // R4: solo si hay transferencias (contrato de R1 intacto)
    };
  }

  // R4: una entrada por par (origen + destino) con importes de cada lado y el valor (amount) en la divisa activa.
  _transferList(userId, rows, activeCurrency, inPen) {
    const names = new Map();
    const account = (id) => {
      if (!names.has(id)) { const a = accountRepository.get(userId, id); names.set(id, a ? { id: a.id, name: a.name, currency: a.currency, kind: a.kind } : { id, name: '', currency: '', kind: '' }); }
      return names.get(id);
    };
    const pairs = new Map();
    for (const row of rows) {
      if (!row.transferId) continue;
      const pair = pairs.get(row.transferId) || {};
      pair[row.type === 'expense' ? 'out' : 'in'] = row;
      pairs.set(row.transferId, pair);
    }
    const list = [];
    for (const [transferId, { out, in: inn }] of pairs) {
      if (!out || !inn) continue;
      let amount = out.amount;
      if (!inPen && activeCurrency !== 'PEN') {
        const f = rates.rateOn(out.date.slice(0, 10), 'PEN', activeCurrency, 'read');
        if (f) amount = out.amount * f.rate;
      }
      list.push({
        id: out.id, transferId, kind: 'transfer', type: 'transfer', category: 'savings',
        description: out.description, date: out.date,
        from: { ...account(out.accountId), amount: out.originalAmount }, to: { ...account(inn.accountId), amount: inn.originalAmount },
        originalAmount: out.originalAmount, originalCurrency: out.currency,
        amount: parseFloat(amount.toFixed(2)), rateEstimated: out.rateEstimated
      });
    }
    return list.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.id - a.id));
  }
}

module.exports = new BudgetService();