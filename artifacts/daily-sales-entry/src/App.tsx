import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowUp, CalendarPlus, Check, CircleHelp, Clipboard, ClipboardList, History, KeyRound, Lock, LogOut, MessageCircle, Pencil, Plus, RotateCcw, Send, Settings, Trash2, X } from 'lucide-react';
import modelCatalogText from '@assets/Pasted-FFC-AW-T26D2000QM-MG-FFC-AW-T26D1800MM-MG-FFC-AW-T26D14_1785926348305.txt?raw';
import toshibaLogo from '@assets/image_1785926761492.png';

type ProductCode = 'FFC' | 'COMBO' | 'REF' | 'KWH' | 'MOA' | 'SDA' | 'RAC';
type ProductEntry = { model: string; quantity: string; price: string };
type ProductEntries = Record<ProductCode, ProductEntry[]>;
type ErrorMap = Record<string, string>;
type ReportForm = {
  storeName: string;
  date: string;
  target: string;
  mtdSales: string;
  todaySales: string;
  feedback: string;
  products: ProductEntries;
};

const PRODUCT_CODES: ProductCode[] = ['FFC', 'COMBO', 'REF', 'KWH', 'MOA', 'SDA', 'RAC'];
const codeLabel = (code: ProductCode) => (code === 'COMBO' ? 'FFC Combo' : code);
const SURVEY_URL = 'https://docs.google.com/forms/d/e/1FAIpQLSecdSQKgvaTo0eVXbMKjrlHJrq5XL78MasoRn-8gIpdz9t-IQ/viewform';

type ModelRecord = { id: number; category: ProductCode; name: string; price?: number | null };
type ModelCatalog = Record<ProductCode, ModelRecord[]>;

function groupModels(models: Array<Omit<ModelRecord, 'id'> & { id?: number }>): ModelCatalog {
  const catalog = PRODUCT_CODES.reduce((result, code) => {
    result[code] = [];
    return result;
  }, {} as ModelCatalog);
  models.forEach((model, index) => {
    if (PRODUCT_CODES.includes(model.category)) catalog[model.category].push({ ...model, id: model.id ?? -(index + 1) });
  });
  return catalog;
}

// Bundled list used only when the database API is unreachable (e.g. local dev without the Worker).
const FALLBACK_CATALOG = groupModels(
  modelCatalogText.split(/\r?\n/).flatMap((line) => {
    const [category, name] = line.split('\t', 2);
    return category && name?.trim() ? [{ category: category as ProductCode, name: name.trim() }] : [];
  }),
);

const STORE_HISTORY_KEY = 'storeNameHistory';
const TARGET_HISTORY_KEY = 'targetHistory';
const SAVED_FORM_KEY = 'savedReportForm';
const PREVIOUS_SALES_KEY = 'previousSales';

function loadPreviousSales(): { target: string; mtdSales: string } | null {
  try {
    const saved = JSON.parse(localStorage.getItem(PREVIOUS_SALES_KEY) || 'null');
    if (saved && typeof saved.target === 'string' && typeof saved.mtdSales === 'string') return saved;
  } catch { /* ignore corrupt data */ }
  return null;
}

function loadSavedForm(): ReportForm {
  const base = initialForm();
  try {
    const saved = JSON.parse(localStorage.getItem(SAVED_FORM_KEY) || 'null');
    if (saved && typeof saved === 'object') {
      return { ...base, ...saved, target: '', mtdSales: '', todaySales: '', date: base.date, products: base.products };
    }
  } catch { /* ignore corrupt data */ }
  return base;
}

function loadHistory(key: string): string[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(parsed) ? parsed.filter((s): s is string => typeof s === 'string') : [];
  } catch {
    return [];
  }
}

async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const response = await fetch(path, {
    method,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error((data as { error?: string }).error || 'Request failed.');
  return data as T;
}

function localToday() {
  const now = new Date();
  const offsetDate = new Date(now.getTime() - now.getTimezoneOffset() * 60000);
  return offsetDate.toISOString().slice(0, 10);
}

function emptyProducts(): ProductEntries {
  return PRODUCT_CODES.reduce((result, code) => {
    result[code] = [{ model: '', quantity: '', price: '' }];
    return result;
  }, {} as ProductEntries);
}

function initialForm(): ReportForm {
  return { storeName: '', date: localToday(), target: '', mtdSales: '', todaySales: '', feedback: '', products: emptyProducts() };
}

function formatDate(value: string) {
  if (!value) return '--/--/----';
  const [year, month, day] = value.split('-');
  return `${day}/${month}/${year}`;
}

function formatRM(value: string, emptyValue = 'RM 0.00') {
  const normalized = value.trim().replace(/,/g, '');
  if (!normalized) return emptyValue;
  const numeric = Number(normalized);
  return Number.isFinite(numeric) ? `RM ${numeric.toLocaleString('en-MY', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}` : emptyValue;
}

function isMoney(value: string) {
  return /^\d+(?:\.\d{1,2})?$/.test(value) || /^\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?$/.test(value);
}

function isQuantity(value: string) {
  return /^\d+$/.test(value) && Number(value) > 0;
}

function productErrorKey(code: ProductCode, index: number, field: keyof ProductEntry) {
  return `product-${code}-${index}-${field}`;
}

function productsTotal(products: ProductEntries) {
  let cents = 0;
  let any = false;
  PRODUCT_CODES.forEach((code) => products[code].forEach((entry) => {
    const price = entry.price.trim().replace(/,/g, '');
    if (price && isMoney(entry.price.trim())) {
      cents += Math.round(Number(price) * 100);
      any = true;
    }
  }));
  return any ? (cents / 100).toFixed(2) : '';
}

function toNumber(value: string) {
  const n = Number(value.trim().replace(/,/g, ''));
  return Number.isFinite(n) ? n : 0;
}

function validateForm(form: ReportForm, hasModelPrice: (code: ProductCode, model: string) => boolean = () => false): ErrorMap {
  const errors: ErrorMap = {};
  const requiredFields: Array<[keyof Omit<ReportForm, 'products'>, string]> = [
    ['storeName', 'Enter a store name.'],
    ['date', 'Select a report date.'],
    ['target', 'Enter a target amount.'],
    ['todaySales', "Add product prices to calculate today's sales."],
  ];

  requiredFields.forEach(([field, message]) => {
    const value = form[field];
    if (!value.trim()) errors[field] = message;
  });

  (['target', 'mtdSales', 'todaySales'] as const).forEach((field) => {
    const value = form[field].trim();
    if (value && !isMoney(value)) errors[field] = 'Enter numbers only, with an optional decimal value.';
  });

  PRODUCT_CODES.forEach((code) => {
    form.products[code].forEach((entry, index) => {
      const hasValue = Boolean(entry.model.trim() || entry.quantity.trim() || entry.price.trim());
      if (!hasValue) return;

      if (!entry.model.trim()) errors[productErrorKey(code, index, 'model')] = 'Select a model.';
      if (!entry.quantity.trim()) errors[productErrorKey(code, index, 'quantity')] = 'Enter a quantity.';
      else if (!isQuantity(entry.quantity.trim())) errors[productErrorKey(code, index, 'quantity')] = 'Use a whole number greater than 0.';
      if (hasModelPrice(code, entry.model)) return;
      if (!entry.price.trim()) errors[productErrorKey(code, index, 'price')] = 'Enter a price.';
      else if (!isMoney(entry.price.trim())) errors[productErrorKey(code, index, 'price')] = 'Enter a valid numeric price.';
    });
  });

  return errors;
}

function buildReport(form: ReportForm) {
  const lines = [
    `*${form.storeName.trim() || '(Store name)'}*`,
    `Date: ${form.date ? formatDate(form.date) : '-'}`,
    `Target: ${formatRM(form.target, 'RM -')}`,
    `MTD Sales: ${formatRM(form.mtdSales, 'RM -')}`,
    `Today Sales: ${formatRM(form.todaySales, 'RM -')}`,
    '',
  ];
  const enteredCategories = PRODUCT_CODES.filter((code) =>
    form.products[code].some((product) => product.model.trim() && product.quantity.trim()),
  );
  if (!enteredCategories.length) lines.push('(No products entered)');
  enteredCategories.forEach((code, categoryIndex) => {
    if (categoryIndex > 0) lines.push('');
    lines.push(`*${codeLabel(code)}:*`, '');
    form.products[code]
      .filter((product) => product.model.trim() && product.quantity.trim())
      .forEach((product) => {
        lines.push(`${product.model} x${product.quantity} - ${formatRM(product.price, 'RM 0')}`);
      });
  });
  if (form.feedback.trim()) {
    lines.push('', `*Feedback:* ${form.feedback.trim()}`);
  }
  return lines.join('\n');
}

function ModelCombobox({ id, testId, value, models, invalid, onSelect }: { id: string; testId: string; value: string; models: string[]; invalid: boolean; onSelect: (model: string) => void }) {
  const [query, setQuery] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const text = query ?? value;
  const needle = (query ?? '').trim().toLowerCase();
  const matches = needle ? models.filter((model) => model.toLowerCase().includes(needle)) : models;
  const choose = (model: string) => { onSelect(model); setQuery(null); setOpen(false); };

  return (
    <div className="combo">
      <input
        id={id}
        className={`select${invalid ? ' input-error' : ''}`}
        type="text"
        role="combobox"
        aria-expanded={open}
        aria-autocomplete="list"
        autoComplete="off"
        placeholder="-- Select model --"
        value={text}
        onFocus={(event) => { setOpen(true); event.currentTarget.select(); }}
        onChange={(event) => { setQuery(event.target.value); setOpen(true); }}
        onBlur={() => { setOpen(false); setQuery(null); }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') { event.preventDefault(); if (matches.length) choose(matches[0]); }
          if (event.key === 'Escape') { setOpen(false); setQuery(null); }
        }}
        data-testid={testId}
        aria-invalid={invalid}
      />
      {open && (
        <ul className="combo-list" role="listbox">
          {matches.length === 0 && <li className="combo-empty">No matching model</li>}
          {matches.map((model) => (
            <li key={model} role="option" aria-selected={model === value} className={model === value ? 'selected' : undefined} onMouseDown={(event) => { event.preventDefault(); choose(model); }}>{model}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ProductRow({
  code,
  index,
  entry,
  errors,
  models,
  autoPrice,
  canRemove,
  onChange,
  onRemove,
}: {
  code: ProductCode;
  index: number;
  entry: ProductEntry;
  errors: ErrorMap;
  models: string[];
  autoPrice: boolean;
  canRemove: boolean;
  onChange: (field: keyof ProductEntry, value: string) => void;
  onRemove: () => void;
}) {
  const errorFor = (field: keyof ProductEntry) => errors[productErrorKey(code, index, field)];

  return (
    <div className="product-row" data-testid={`row-product-${code.toLowerCase()}-${index}`}>
      <div className="product-code" aria-hidden="true">{index + 1}</div>
      <div className="product-fields">
        <div className="field">
          <label htmlFor={`model-${code}-${index}`}>Model</label>
          <ModelCombobox id={`model-${code}-${index}`} testId={`select-model-${code.toLowerCase()}-${index}`} value={entry.model} models={models} invalid={Boolean(errorFor('model'))} onSelect={(model) => onChange('model', model)} />
          {errorFor('model') && <span className="field-error" role="alert">{errorFor('model')}</span>}
        </div>
        <div className="field">
          <label htmlFor={`quantity-${code}-${index}`}>Qty</label>
          <input id={`quantity-${code}-${index}`} className={`input${errorFor('quantity') ? ' input-error' : ''}`} type="text" inputMode="numeric" placeholder="0" value={entry.quantity} onChange={(event) => onChange('quantity', event.target.value)} data-testid={`input-quantity-${code.toLowerCase()}-${index}`} aria-invalid={Boolean(errorFor('quantity'))} />
          {errorFor('quantity') && <span className="field-error" role="alert">{errorFor('quantity')}</span>}
        </div>
        <div className="field">
          <label htmlFor={`price-${code}-${index}`}>Price</label>
          <div className="input-wrap">
            <span className="currency" aria-hidden="true">RM</span>
            <input id={`price-${code}-${index}`} className={`input${errorFor('price') ? ' input-error' : ''}`} type="text" inputMode="decimal" placeholder="0.00" readOnly={autoPrice} tabIndex={autoPrice ? -1 : 0} title={autoPrice ? 'Set by admin: model price x Qty' : undefined} value={entry.price} onChange={(event) => onChange('price', event.target.value)} data-testid={`input-price-${code.toLowerCase()}-${index}`} aria-invalid={Boolean(errorFor('price'))} />
          </div>
          {errorFor('price') && <span className="field-error" role="alert">{errorFor('price')}</span>}
        </div>
        {canRemove && <button className="remove-product" type="button" aria-label={`Remove ${code} model ${index + 1}`} onClick={onRemove} data-testid={`button-remove-${code.toLowerCase()}-${index}`}><Trash2 size={14} /></button>}
      </div>
    </div>
  );
}

function LoginDialog({ onClose, onSuccess }: { onClose: () => void; onSuccess: () => void }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api('/api/admin/login', 'POST', { password });
      onSuccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="clear-dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <form className="clear-dialog" role="dialog" aria-modal="true" aria-labelledby="login-dialog-title" onSubmit={submit}>
        <h2 id="login-dialog-title">Admin login</h2>
        <p>Sign in to add, edit or remove models.</p>
        <div className="field" style={{ marginTop: 16 }}>
          <label htmlFor="admin-password">Password</label>
          <input id="admin-password" className={`input${error ? ' input-error' : ''}`} type="password" autoFocus autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} data-testid="input-admin-password" />
          {error && <span className="field-error" role="alert">{error}</span>}
        </div>
        <div className="dialog-actions">
          <button className="button button-secondary" type="button" onClick={onClose}>Cancel</button>
          <button className="button button-primary" type="submit" disabled={busy || !password} data-testid="button-admin-login">Log in</button>
        </div>
      </form>
    </div>
  );
}

function ModelManager({ catalog, onClose, onChanged, onUnauthorized }: { catalog: ModelCatalog; onClose: () => void; onChanged: () => Promise<void>; onUnauthorized: () => void }) {
  const [category, setCategory] = useState<ProductCode>('FFC');
  const [newName, setNewName] = useState('');
  const [newPrice, setNewPrice] = useState('');
  const [newPin, setNewPin] = useState('');
  const [pinMessage, setPinMessage] = useState('');
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editName, setEditName] = useState('');
  const [editPrice, setEditPrice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    try {
      await action();
      await onChanged();
      return true;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Request failed.';
      if (message === 'Admin login required.') onUnauthorized();
      setError(message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const changePin = async (event: React.FormEvent) => {
    event.preventDefault();
    setPinMessage('');
    if (await run(() => api('/api/admin/pin', 'PUT', { pin: newPin }))) {
      setNewPin('');
      setPinMessage('Login PIN changed.');
    }
  };
  const add = async (event: React.FormEvent) => {
    event.preventDefault();
    if (await run(() => api('/api/models', 'POST', { category, name: newName, price: newPrice }))) {
      setNewName('');
      setNewPrice('');
    }
  };
  const saveEdit = async (model: ModelRecord) => {
    if (await run(() => api(`/api/models/${model.id}`, 'PUT', { category: model.category, name: editName, price: editPrice }))) setEditingId(null);
  };
  const remove = (model: ModelRecord) => {
    if (window.confirm(`Delete ${model.name}?`)) void run(() => api(`/api/models/${model.id}`, 'DELETE'));
  };

  return (
    <div className="clear-dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="clear-dialog model-manager" role="dialog" aria-modal="true" aria-labelledby="model-manager-title">
        <button className="button button-quiet" type="button" aria-label="Close model manager" onClick={onClose} style={{ position: 'absolute', top: 10, right: 10 }}><X size={17} /></button>
        <h2 id="model-manager-title">Manage models</h2>
        <form className="manager-pin" onSubmit={changePin}>
          <label htmlFor="new-pin">Login PIN</label>
          <div className="manager-pin-row">
            <input id="new-pin" className="input" type="text" inputMode="numeric" autoComplete="off" maxLength={4} placeholder="New 4-digit PIN" value={newPin} onChange={(event) => setNewPin(event.target.value.replace(/\D/g, '').slice(0, 4))} data-testid="input-new-pin" />
            <button className="button button-secondary" type="submit" disabled={busy || newPin.length !== 4} data-testid="button-change-pin"><KeyRound size={14} /> Change PIN</button>
          </div>
          {pinMessage && <span className="manager-pin-message" role="status">{pinMessage}</span>}
        </form>
        <div className="manager-tabs" role="tablist">
          {PRODUCT_CODES.map((code) => (
            <button key={code} type="button" role="tab" aria-selected={code === category} className={`manager-tab${code === category ? ' active' : ''}`} onClick={() => { setCategory(code); setEditingId(null); setError(''); }}>{codeLabel(code)} <small>{catalog[code].length}</small></button>
          ))}
        </div>
        <form className="manager-add" onSubmit={add}>
          <input className="input" type="text" placeholder={`New ${category} model`} maxLength={80} value={newName} onChange={(event) => setNewName(event.target.value)} data-testid="input-new-model" />
          <input className="input" type="text" inputMode="decimal" placeholder="Price (RM)" value={newPrice} onChange={(event) => setNewPrice(event.target.value)} data-testid="input-new-model-price" />
          <button className="button button-primary" type="submit" disabled={busy || !newName.trim()} data-testid="button-add-model"><Plus size={14} /> Add</button>
        </form>
        {error && <span className="field-error" role="alert">{error}</span>}
        <ul className="manager-list">
          {catalog[category].map((model) => (
            <li key={model.id}>
              {editingId === model.id ? (
                <>
                  <input className="input" type="text" maxLength={80} autoFocus value={editName} onChange={(event) => setEditName(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') void saveEdit(model); if (event.key === 'Escape') setEditingId(null); }} />
                  <input className="input" type="text" inputMode="decimal" placeholder="Price (RM)" style={{ maxWidth: 100 }} value={editPrice} onChange={(event) => setEditPrice(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') void saveEdit(model); if (event.key === 'Escape') setEditingId(null); }} />
                  <button className="button button-quiet" type="button" aria-label="Save" disabled={busy || !editName.trim()} onClick={() => void saveEdit(model)}><Check size={15} /></button>
                  <button className="button button-quiet" type="button" aria-label="Cancel" onClick={() => setEditingId(null)}><X size={15} /></button>
                </>
              ) : (
                <>
                  <span>{model.name}</span>
                  <span className="manager-price">{typeof model.price === 'number' ? formatRM(String(model.price)) : 'No price'}</span>
                  <button className="button button-quiet" type="button" aria-label={`Edit ${model.name}`} disabled={busy} onClick={() => { setEditingId(model.id); setEditName(model.name); setEditPrice(typeof model.price === 'number' ? String(model.price) : ''); }}><Pencil size={14} /></button>
                  <button className="button button-quiet" type="button" aria-label={`Delete ${model.name}`} disabled={busy} onClick={() => remove(model)}><Trash2 size={14} /></button>
                </>
              )}
            </li>
          ))}
          {!catalog[category].length && <li className="manager-empty">No models in {category} yet.</li>}
        </ul>
      </div>
    </div>
  );
}

function App() {
  const [form, setForm] = useState<ReportForm>(loadSavedForm);
  const [showClearDialog, setShowClearDialog] = useState(false);
  const [showNewMonthDialog, setShowNewMonthDialog] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [feedbackMessage, setFeedbackMessage] = useState('');
  const [errors, setErrors] = useState<ErrorMap>({});
  const [catalog, setCatalog] = useState<ModelCatalog>(FALLBACK_CATALOG);
  const [isAdmin, setIsAdmin] = useState(false);
  const [showLogin, setShowLogin] = useState(false);
  const [showManager, setShowManager] = useState(false);
  const [showScrollTop, setShowScrollTop] = useState(false);
  const [storeHistory, setStoreHistory] = useState<string[]>(() => loadHistory(STORE_HISTORY_KEY));
  const [targetHistory, setTargetHistory] = useState<string[]>(() => loadHistory(TARGET_HISTORY_KEY));
  const [previousMtd, setPreviousMtd] = useState('');
  const modelPrice = useCallback((code: ProductCode, model: string) => {
    const price = catalog[code].find((record) => record.name === model)?.price;
    return typeof price === 'number' ? price : null;
  }, [catalog]);
  // Rows whose model has an admin-set price get Price = unit price x Qty automatically.
  useEffect(() => {
    setForm((current) => {
      let changed = false;
      const products = { ...current.products };
      PRODUCT_CODES.forEach((code) => {
        products[code] = current.products[code].map((entry) => {
          const unit = modelPrice(code, entry.model);
          if (unit === null) return entry;
          const qty = entry.quantity.trim();
          const price = isQuantity(qty) ? (Math.round(unit * Number(qty) * 100) / 100).toFixed(2) : '';
          if (price === entry.price) return entry;
          changed = true;
          return { ...entry, price };
        });
      });
      return changed ? { ...current, products } : current;
    });
  }, [form.products, modelPrice]);
  useEffect(() => {
    const total = productsTotal(form.products);
    setForm((current) => (current.todaySales === total ? current : { ...current, todaySales: total }));
  }, [form.products]);
  useEffect(() => {
    const hasValue = previousMtd.trim() || form.todaySales.trim();
    const mtd = hasValue ? (toNumber(previousMtd) + toNumber(form.todaySales)).toFixed(2) : '';
    setForm((current) => (current.mtdSales === mtd ? current : { ...current, mtdSales: mtd }));
  }, [previousMtd, form.todaySales]);

  useEffect(() => {
    const onScroll = () => setShowScrollTop(window.scrollY > 300);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const loadModels = useCallback(async () => {
    const data = await api<{ models: ModelRecord[] }>('/api/models');
    setCatalog(groupModels(data.models));
  }, []);

  useEffect(() => {
    loadModels().catch(() => undefined);
    api<{ admin: boolean }>('/api/admin/me').then((data) => setIsAdmin(data.admin)).catch(() => undefined);
  }, [loadModels]);

  const logout = async () => {
    await api('/api/admin/logout', 'POST').catch(() => undefined);
    setIsAdmin(false);
    setShowManager(false);
    flash('Logged out.');
  };

  const report = useMemo(() => buildReport(form), [form]);
  const enteredCount = useMemo(
    () => PRODUCT_CODES.reduce((count, code) => count + form.products[code].filter((product) => product.model.trim() && product.quantity.trim()).length, 0),
    [form.products],
  );

  const updateField = (field: keyof Omit<ReportForm, 'products'>, value: string) => {
    setForm((current) => ({ ...current, [field]: value }));
    setErrors((current) => {
      const next = { ...current };
      delete next[field];
      return next;
    });
  };
  const updateProduct = (code: ProductCode, index: number, field: keyof ProductEntry, value: string) => {
    setForm((current) => ({
      ...current,
      products: {
        ...current.products,
        [code]: current.products[code].map((entry, entryIndex) => entryIndex === index ? { ...entry, [field]: value } : entry),
      },
    }));
    setErrors((current) => {
      const next = { ...current };
      delete next[productErrorKey(code, index, field)];
      return next;
    });
  };
  const recallPreviousSales = () => {
    const previous = loadPreviousSales();
    if (!previous) {
      flash('No previous sales saved yet.');
      return;
    }
    setForm((current) => ({ ...current, target: previous.target }));
    setPreviousMtd(previous.mtdSales);
    setErrors((current) => {
      const { target, mtdSales, ...rest } = current;
      return rest;
    });
    flash('Previous target and MTD sales recalled.');
  };
  const editMtd = () => {
    const input = window.prompt('Enter the correct MTD sales amount:', form.mtdSales);
    if (input === null) return;
    const value = input.trim();
    if (!isMoney(value)) {
      flash('Enter numbers only, with an optional decimal value.');
      return;
    }
    setPreviousMtd((toNumber(value) - toNumber(form.todaySales)).toFixed(2));
    flash('MTD sales updated.');
  };
  const clearModels = () => {
    setForm((current) => ({ ...current, products: emptyProducts() }));
    setErrors((current) => Object.fromEntries(Object.entries(current).filter(([key]) => !key.startsWith('product-'))));
  };
  const addProduct = (code: ProductCode) => {
    setForm((current) => ({
      ...current,
      products: { ...current.products, [code]: [...current.products[code], { model: '', quantity: '', price: '' }] },
    }));
  };
  const removeProduct = (code: ProductCode, index: number) => {
    setForm((current) => ({
      ...current,
      products: { ...current.products, [code]: current.products[code].filter((_, entryIndex) => entryIndex !== index) },
    }));
    setErrors((current) => {
      const next = { ...current };
      Object.keys(next).filter((key) => key.startsWith(`product-${code}-`)).forEach((key) => delete next[key]);
      return next;
    });
  };
  const rememberValue = (value: string, history: string[], setHistory: (next: string[]) => void, key: string) => {
    const trimmed = value.trim();
    if (!trimmed) return;
    const next = [trimmed, ...history.filter((s) => s.toLowerCase() !== trimmed.toLowerCase())].slice(0, 50);
    setHistory(next);
    try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* storage unavailable */ }
  };
  const rememberStore = (name: string) => rememberValue(name, storeHistory, setStoreHistory, STORE_HISTORY_KEY);
  const flash = (message: string) => {
    setFeedbackMessage(message);
    window.setTimeout(() => setFeedbackMessage(''), 2800);
  };
  const validateBeforeSubmit = () => {
    const nextErrors = validateForm(form, (code, model) => modelPrice(code, model) !== null);
    setErrors(nextErrors);
    const firstError = Object.keys(nextErrors)[0];
    if (firstError) {
      const targetId = firstError.startsWith('product-')
        ? firstError.replace(/^product-([A-Z]+)-(\d+)-(\w+)$/, '$3-$1-$2')
        : firstError === 'storeName' ? 'store-name' : firstError === 'mtdSales' ? 'mtd-sales' : firstError === 'todaySales' ? 'today-sales' : firstError;
      document.getElementById(targetId)?.focus();
      return;
    }
    rememberStore(form.storeName);
    rememberValue(form.target, targetHistory, setTargetHistory, TARGET_HISTORY_KEY);
    return true;
  };
  const submitToWhatsApp = () => {
    if (!validateBeforeSubmit()) return;
    const finalForm = form;
    try {
      localStorage.setItem(SAVED_FORM_KEY, JSON.stringify(finalForm));
      localStorage.setItem(PREVIOUS_SALES_KEY, JSON.stringify({ target: finalForm.target, mtdSales: finalForm.mtdSales }));
    } catch { /* storage unavailable */ }
    const url = `https://wa.me/?text=${encodeURIComponent(buildReport(finalForm))}`;
    window.open(url, '_blank', 'noopener,noreferrer');
    flash('Report ready — opening WhatsApp.');
  };
  const copyReport = async () => {
    if (!validateBeforeSubmit()) return;
    const text = report;
    try {
      if (navigator.clipboard) await navigator.clipboard.writeText(text);
      else throw new Error('Clipboard unavailable');
      flash('Report copied to clipboard.');
    } catch {
      flash('Copy is unavailable here — use Generate WhatsApp report instead.');
    }
  };
  const startNewMonth = () => {
    setForm((current) => ({ ...initialForm(), storeName: current.storeName, date: current.date }));
    setPreviousMtd('');
    setErrors({});
    try {
      localStorage.removeItem(SAVED_FORM_KEY);
      localStorage.removeItem(PREVIOUS_SALES_KEY);
    } catch { /* storage unavailable */ }
    setShowNewMonthDialog(false);
    flash('Sales record reset for the new month.');
  };
  const clearAll = () => {
    setForm(initialForm());
    setPreviousMtd('');
    try { localStorage.removeItem(SAVED_FORM_KEY); } catch { /* storage unavailable */ }
    setShowClearDialog(false);
    setErrors({});
    flash('Entry cleared. Date reset to today.');
  };

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand" data-testid="brand-daily-sales">
          <img className="toshiba-logo" src={toshibaLogo} alt="Toshiba" />
        </div>
        <div className="topbar-actions">
          <button className="button button-secondary admin-button survey-button" type="button" aria-label="How to use" title="How to use" onClick={() => setShowHelp(true)} data-testid="button-help"><CircleHelp size={18} /></button>
          <a className="button button-secondary admin-button survey-button" href={SURVEY_URL} target="_blank" rel="noopener noreferrer" aria-label="Open survey" title="Survey" data-testid="link-survey"><ClipboardList size={18} /></a>
          {isAdmin ? (
            <>
              <button className="button button-secondary admin-button" type="button" aria-label="Manage models" title="Manage models" onClick={() => setShowManager(true)} data-testid="button-manage-models"><Settings size={14} /><span className="admin-label">Manage models</span></button>
              <button className="button button-secondary admin-button" type="button" aria-label="Log out" title="Log out" onClick={logout} data-testid="button-admin-logout"><LogOut size={14} /><span className="admin-label">Log out</span></button>
            </>
          ) : (
            <button className="button button-secondary admin-button" type="button" aria-label="Admin login" title="Admin login" onClick={() => setShowLogin(true)} data-testid="button-admin-open"><Lock size={14} /><span className="admin-label">Admin</span></button>
          )}
        </div>
      </header>

      <main className="main-grid">
        <div className="form-column">
          <div style={{ textAlign: 'center', margin: '-14px 0 12px' }}>
            <button className="button button-secondary" type="button" onClick={() => window.location.reload()} data-testid="button-refresh"><RotateCcw size={15} /> Refresh</button>
            <p style={{ margin: '8px 0 0', fontSize: 13, opacity: 0.75 }}>Please refresh to fill in new report</p>
          </div>
          <section className="section-card form-card" aria-labelledby="details-title">
            <div className="section-heading"><h2 className="section-title" id="details-title">Report details</h2><span className="section-index">01 / 03</span></div>
            <div className="field-grid">
              <div className="field">
                <label htmlFor="store-name">Store name</label>
                <input id="store-name" className={`input${errors.storeName ? ' input-error' : ''}`} type="text" list="store-name-history" autoComplete="on" placeholder="e.g. Wah Lee Tanjung Tokong" value={form.storeName} onChange={(event) => updateField('storeName', event.target.value)} data-testid="input-store-name" aria-invalid={Boolean(errors.storeName)} />
                <datalist id="store-name-history">{storeHistory.map((s) => <option key={s} value={s} />)}</datalist>
                {errors.storeName && <span className="field-error" role="alert" data-testid="error-store-name">{errors.storeName}</span>}
              </div>
              <div className="field">
                <label htmlFor="report-date">Report date</label>
                <div style={{ display: 'flex', gap: 10, alignItems: 'stretch' }}>
                  <input id="report-date" className={`input${errors.date ? ' input-error' : ''}`} style={{ flex: 1, minWidth: 140 }} type="date" value={form.date} onChange={(event) => updateField('date', event.target.value)} data-testid="input-report-date" aria-invalid={Boolean(errors.date)} />
                  <button className="button button-secondary" style={{ flex: '0 0 auto', height: 47 }} type="button" onClick={() => setShowNewMonthDialog(true)} data-testid="button-new-month"><CalendarPlus size={15} /> New Month</button>
                </div>
                {errors.date && <span className="field-error" role="alert">{errors.date}</span>}
              </div>
              <div className="field">
                <label htmlFor="target">Target</label>
                <div className="input-wrap"><span className="currency" aria-hidden="true">RM</span><input id="target" className={`input${errors.target ? ' input-error' : ''}`} type="text" list="target-history" autoComplete="on" inputMode="decimal" placeholder="0.00" value={form.target} onChange={(event) => updateField('target', event.target.value)} data-testid="input-target" aria-invalid={Boolean(errors.target)} /></div>
                <datalist id="target-history">{targetHistory.map((s) => <option key={s} value={s} />)}</datalist>
                {errors.target && <span className="field-error" role="alert">{errors.target}</span>}
              </div>
              <div className="field">
                <label htmlFor="mtd-sales">MTD sales</label>
                <div className="input-wrap"><span className="currency" aria-hidden="true">RM</span><input id="mtd-sales" className={`input${errors.mtdSales ? ' input-error' : ''}`} type="text" readOnly tabIndex={-1} title="Previous MTD plus today's sales" placeholder="0.00" value={form.mtdSales} data-testid="input-mtd-sales" aria-invalid={Boolean(errors.mtdSales)} /></div>
                {errors.mtdSales && <span className="field-error" role="alert">{errors.mtdSales}</span>}
              </div>
              <div className="field">
                <label htmlFor="today-sales">Today's sales</label>
                <div className="input-wrap"><span className="currency" aria-hidden="true">RM</span><input id="today-sales" className={`input${errors.todaySales ? ' input-error' : ''}`} type="text" readOnly tabIndex={-1} title="Calculated automatically from the product prices below" placeholder="0.00" value={form.todaySales} data-testid="input-today-sales" aria-invalid={Boolean(errors.todaySales)} /></div>
                {errors.todaySales && <span className="field-error" role="alert">{errors.todaySales}</span>}
              </div>
            </div>
            <div style={{ marginTop: 14, display: 'flex', gap: 10 }}>
              <button className="button button-secondary" style={{ flex: '1.4 1 0', justifyContent: 'center', whiteSpace: 'nowrap', padding: '0 10px' }} type="button" onClick={recallPreviousSales} data-testid="button-previous-sales"><History size={15} /> Previous Sales</button>
              <button className="button button-secondary" style={{ flex: '1 1 0', justifyContent: 'center', whiteSpace: 'nowrap', padding: '0 10px' }} type="button" onClick={editMtd} data-testid="button-edit-mtd"><Pencil size={14} /> Edit MTD</button>
            </div>
          </section>

          <section className="section-card products-card" aria-labelledby="products-title">
            <div className="section-heading"><h2 className="section-title" id="products-title">Product movement</h2><span className="section-index">02 / 03</span></div>
            <p className="products-intro">Only completed rows appear in your summary. Leave a category blank if there was no movement.</p>
            <div style={{ display: 'flex', justifyContent: 'center', margin: '14px 0 18px', paddingBottom: 18, borderBottom: '1px solid currentColor', borderColor: 'rgba(120, 60, 70, 0.25)' }}>
              <button className="button button-quiet" type="button" onClick={clearModels} data-testid="button-clear-models"><RotateCcw size={15} /> Clear all model</button>
            </div>
            <div className="product-list">
              {PRODUCT_CODES.map((code) => (
                <section className="category-group" key={code} aria-label={`${codeLabel(code)} products`}>
                  <div className="category-heading">
                    <div>
                      <span className="category-code">{codeLabel(code)}</span>
                    </div>
                    <button className="add-product" type="button" onClick={() => addProduct(code)} data-testid={`button-add-${code.toLowerCase()}`}><Plus size={14} /> Add model</button>
                  </div>
                  {form.products[code].map((entry, index) => (
                    <ProductRow
                      key={`${code}-${index}`}
                      code={code}
                      index={index}
                      entry={entry}
                      errors={errors}
                      models={catalog[code].map((model) => model.name)}
                      autoPrice={modelPrice(code, entry.model) !== null}
                      canRemove={form.products[code].length > 1}
                      onChange={(field, value) => updateProduct(code, index, field, value)}
                      onRemove={() => removeProduct(code, index)}
                    />
                  ))}
                </section>
              ))}
            </div>
          </section>

          <section className="section-card form-card remarks" aria-labelledby="remarks-title">
            <div className="section-heading"><h2 className="section-title" id="remarks-title">Feedback & remarks</h2><span className="section-index">03 / 03</span></div>
            <div className="field"><label htmlFor="feedback">Anything the group should know <span className="optional">optional</span></label><textarea id="feedback" className="textarea" placeholder="Stock notes, customer requests, wins from the floor..." value={form.feedback} onChange={(event) => updateField('feedback', event.target.value)} data-testid="textarea-feedback" /></div>
            <div className="form-actions">
              <button className="button button-quiet" type="button" onClick={() => setShowClearDialog(true)} data-testid="button-clear-all"><RotateCcw size={15} /> Clear all</button>
              <button className="button button-primary button-whatsapp" type="button" onClick={submitToWhatsApp} data-testid="button-send-whatsapp"><MessageCircle size={17} /> Generate WhatsApp report <Send size={14} /></button>
            </div>
          </section>
        </div>

        <aside className="preview-column" aria-labelledby="preview-title">
          <div className="preview-sticky">
            <section className="section-card preview-card">
              <div className="section-heading"><h2 className="section-title" id="preview-title">Live summary</h2><span className="preview-status" data-testid="status-live-preview">Live preview</span></div>
              <div className="report-paper" data-testid="content-report-preview">
                <div className="report-kicker">WhatsApp handoff / {formatDate(form.date)}</div>
                <h3 className="report-heading">Daily Sales Report</h3>
                <dl className="report-details">
                  <div className="report-line"><dt>Store Name</dt><dd>{form.storeName.trim() || 'Your store'}</dd></div>
                  <div className="report-line"><dt>Date</dt><dd>{formatDate(form.date)}</dd></div>
                  <div className="report-line"><dt>Target</dt><dd>{form.target.trim() ? formatRM(form.target) : 'RM 0.00'}</dd></div>
                  <div className="report-line"><dt>MTD Sales</dt><dd>{form.mtdSales.trim() ? formatRM(form.mtdSales) : 'RM 0.00'}</dd></div>
                  <div className="report-line"><dt>Today's Sales</dt><dd>{form.todaySales.trim() ? formatRM(form.todaySales) : 'RM 0.00'}</dd></div>
                </dl>
                <div className="product-preview">
                  <h4 className="product-preview-title">Products / {enteredCount} entered</h4>
                  {enteredCount === 0 && <div className="empty-products" data-testid="text-no-products">(No products entered)</div>}
                  {PRODUCT_CODES.map((code) => {
                    const enteredProducts = form.products[code].filter((product) => product.model.trim() && product.quantity.trim());
                    if (!enteredProducts.length) return null;
                    return (
                      <div className="preview-category" key={code} data-testid={`text-product-preview-${code.toLowerCase()}`}>
                        <div className="preview-category-title"><strong>{codeLabel(code)}</strong></div>
                        {enteredProducts.map((product, index) => (
                          <div className="product-preview-line" key={`${code}-${index}`}>
                            <span>{product.model} × {product.quantity}</span>
                            <span>{formatRM(product.price, 'RM 0')}</span>
                          </div>
                        ))}
                      </div>
                    );
                  })}
                </div>
                <div className="feedback-preview" data-testid="text-feedback-preview"><strong>Feedback:</strong> {form.feedback.trim() || 'None'}</div>
              </div>
              <div className="preview-footer">
                <button className="button copy-button" type="button" onClick={copyReport} data-testid="button-copy-report"><Clipboard size={14} /> Copy</button>
              </div>
            </section>
          </div>
        </aside>
      </main>
      <div className="footer-note" aria-hidden="true" />

      <button className="scroll-top go-generate" type="button" aria-label="Go to Generate WhatsApp report" title="Go to Generate WhatsApp report" onClick={() => document.querySelector('[data-testid="button-send-whatsapp"]')?.scrollIntoView({ behavior: 'smooth', block: 'center' })} data-testid="button-go-generate"><MessageCircle size={20} /></button>
      {showScrollTop && <button className="scroll-top" type="button" aria-label="Back to top" onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })} data-testid="button-scroll-top"><ArrowUp size={20} /></button>}
      {feedbackMessage && <div className="toast-message" role="status" data-testid="status-feedback">{feedbackMessage}</div>}
      {showLogin && <LoginDialog onClose={() => setShowLogin(false)} onSuccess={() => { setIsAdmin(true); setShowLogin(false); flash('Logged in as admin.'); }} />}
      {showManager && <ModelManager catalog={catalog} onClose={() => setShowManager(false)} onChanged={loadModels} onUnauthorized={() => { setIsAdmin(false); setShowManager(false); }} />}
      {showHelp && <div className="clear-dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowHelp(false); }}>
        <div className="clear-dialog help-dialog" role="dialog" aria-modal="true" aria-labelledby="help-dialog-title">
          <h2 id="help-dialog-title">How to use</h2>
          <ol className="help-steps">
            <li>Fill store name.</li>
            <li>Report date: if today, the calendar is already set to today.</li>
            <li>Set outlet target.</li>
            <li>MTD and Today's sales need no input; they are filled automatically based on the chosen models.</li>
            <li>Fill in the sold models and qty, then scroll down or tap the button at the bottom right to generate the WhatsApp report and choose the group to send.</li>
            <li>Write any feedback/remarks to draw attention to your outlet.</li>
            <li>For the next report, scroll up or press the back to top button, then press Refresh to clear everything.</li>
            <li>After refreshing, tap Previous Sales to fill back the previous MTD sales, then fill in the sales as usual.</li>
          </ol>
          <div className="dialog-actions"><button className="button button-primary" type="button" onClick={() => setShowHelp(false)} data-testid="button-close-help">Got it</button></div>
        </div>
      </div>}
      {showNewMonthDialog && <div className="clear-dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowNewMonthDialog(false); }}>
        <div className="clear-dialog" role="dialog" aria-modal="true" aria-labelledby="new-month-dialog-title">
          <h2 id="new-month-dialog-title">New Month</h2>
          <p>Reset daily sales report record for new month.</p>
          <div className="dialog-actions"><button className="button button-secondary" type="button" onClick={() => setShowNewMonthDialog(false)} data-testid="button-cancel-new-month">Cancel</button><button className="button button-primary" type="button" onClick={startNewMonth} data-testid="button-confirm-new-month">Yes</button></div>
        </div>
      </div>}
      {showClearDialog && <div className="clear-dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowClearDialog(false); }}>
        <div className="clear-dialog" role="dialog" aria-modal="true" aria-labelledby="clear-dialog-title">
          <button className="button button-quiet" type="button" aria-label="Close clear confirmation" onClick={() => setShowClearDialog(false)} data-testid="button-close-clear-dialog" style={{ position: 'absolute', margin: '-12px -12px 0 0', right: '22px' }}><X size={17} /></button>
          <h2 id="clear-dialog-title">Start a fresh report?</h2>
          <p>This clears the store details, sales figures, product rows, and remarks. The report date will return to today.</p>
          <div className="dialog-actions"><button className="button button-secondary" type="button" onClick={() => setShowClearDialog(false)} data-testid="button-cancel-clear">Keep editing</button><button className="button button-primary" type="button" onClick={clearAll} data-testid="button-confirm-clear">Clear report</button></div>
        </div>
      </div>}
    </div>
  );
}

export default App;
