const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const preferences = (() => {
  try {
    return { language: "lt", theme: "light", ...JSON.parse(localStorage.getItem("saskaitago.preferences") || "{}") };
  } catch {
    return { language: "lt", theme: "light" };
  }
})();
const state = {
  settings: {},
  clients: [],
  invoices: [],
  view: "invoices",
  firstRunGuide: false,
  filter: "all",
  typeFilter: "all",
  invoicePage: 1,
  clientPage: 1,
  pageSize: 10,
  clientSearch: "",
  search: "",
  reports: { isafMonth: "", ivYear: "", expenseMode: "flat", actualExpenses: "" },
  preferences,
};
function applyPreferences() {
  document.documentElement.lang = preferences.language;
  document.documentElement.dataset.theme = preferences.theme;
  window.saskaitaI18n?.apply(document, preferences.language);
}
function savePreferences() {
  localStorage.setItem("saskaitago.preferences", JSON.stringify(preferences));
  applyPreferences();
}
applyPreferences();
new MutationObserver((records) => {
  const added = new Set();
  // Text set with textContent arrives as a bare text node, so translate its element.
  for (const record of records)
    for (const node of record.addedNodes)
      if (node.nodeType === Node.ELEMENT_NODE) added.add(node);
      else if (node.nodeType === Node.TEXT_NODE && node.parentElement) added.add(node.parentElement);
  for (const node of added) {
    window.saskaitaI18n?.apply(node, preferences.language);
    // Date fields and steppers are set up wherever they appear (pages, modals, invoice lines).
    if (node.isConnected && node.querySelector) {
      enhanceDateInputs(node);
      enhanceSteppers(node);
    }
  }
}).observe(document.body, { childList: true, subtree: true });
const esc = (value = "") =>
  String(value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const currency = (value) =>
  `${Number(value || 0).toLocaleString(preferences.language === "en" ? "en-IE" : "lt-LT", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
// Two-digit day and month in English too: en-IE alone gives 28/9/2026 next to 14/12/2026 in the same column.
const date = (value) =>
  value
    ? new Date(`${value}T00:00:00`).toLocaleDateString(
        preferences.language === "en" ? "en-IE" : "lt-LT",
        preferences.language === "en" ? { day: "2-digit", month: "2-digit", year: "numeric" } : undefined,
      )
    : "—";
// Lithuanian nouns change with the number: 1 sąskaita, 2 sąskaitos, 10 sąskaitų (also 11–19 and 20, 30…).
const ltPluralIndex = (n) => {
  const units = Math.abs(n) % 10,
    tens = Math.abs(n) % 100;
  return units === 0 || (tens >= 11 && tens <= 19) ? 2 : units === 1 ? 0 : 1;
};
const plural = (n, lt, en) => (preferences.language === "en" ? en[n === 1 ? 0 : 1] : lt[ltPluralIndex(n)]);
const counted = (n, lt, en) => `${n} ${plural(n, lt, en)}`;
// What the buyer actually pays: a VAT invoice issued after a pro forma has the advance already received.
// The status a document shows. Only invoices the buyer pays can be overdue; a credit note is money to give back, and
// "invoiced" is a pro forma replaced by its VAT invoice (see INVOICE_STATUSES in server.mjs).
function statusView(invoice) {
  const credit = invoice.type === "credit";
  const key = !credit && invoice.status === "issued" && invoice.dueDate && invoice.dueDate < today() ? "overdue" : invoice.status;
  const labels = credit
    ? { issued: "Reikia grąžinti", paid: "Grąžinta", cancelled: "Atšaukta" }
    : { issued: "Laukia apmokėjimo", paid: "Apmokėta", overdue: "Vėluoja", cancelled: "Atšaukta", invoiced: "Įforminta" };
  return { key, label: labels[key] || key };
}
// A document can be cancelled while unpaid and while nothing issued later refers to it.
const canCancel = (invoice) =>
  invoice.status === "issued" && !state.invoices.some((item) => item.relatedInvoiceId === invoice.id && item.status !== "cancelled");
async function refreshInvoices() {
  state.invoices = (await api("/api/workspace")).invoices;
}
const amountDue = (invoice) => invoice.total - (invoice.type === "vat" ? invoice.advanceApplied || 0 : 0);
// The same short document name on the dashboard and in the list; a VAT payer's invoice says so.
const documentKind = (invoice) =>
  invoice.type === "proforma"
    ? "Išankstinė"
    : invoice.type === "credit"
      ? "Kreditinė"
      : invoice.documentTitle === "PVM sąskaita faktūra"
        ? "PVM sąskaita faktūra"
        : "Sąskaita faktūra";
const listFooter = (from, to, total, lt, en) =>
  preferences.language === "en"
    ? `Showing ${from}–${to} of ${total} ${en[total === 1 ? 0 : 1]}`
    : `Rodoma ${from}–${to} iš ${total} ${ltPluralIndex(total) === 0 ? lt[0] : lt[1]}`;
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const addDays = (dateValue, days) => {
  const d = new Date(`${dateValue}T12:00:00`);
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
function downloadExport(content, mimeType, filename) {
  const url = URL.createObjectURL(new Blob([content], { type: mimeType }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function spreadsheetXml(workspace) {
  const xml = (value) =>
    String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&apos;");
  const sheet = (name, rows) =>
    `<Worksheet ss:Name="${xml(name)}"><Table>${rows.map((row) => `<Row>${row.map((cell) => `<Cell><Data ss:Type="String">${xml(cell)}</Data></Cell>`).join("")}</Row>`).join("")}</Table></Worksheet>`;
  const settings = Object.entries(workspace.settings || {}).map(([key, value]) => [
    key,
    typeof value === "object" ? JSON.stringify(value) : value,
  ]);
  const clients = [
    ["Pavadinimas", "Įmonės kodas", "PVM kodas", "Adresas", "El. paštas", "Telefonas"],
    ...(workspace.clients || []).map((client) => [
      client.name,
      client.companyCode,
      client.vatCode,
      client.address,
      client.email,
      client.phone,
    ]),
  ];
  const invoices = [
    ["Numeris", "Tipas", "Būsena", "Išrašymo data", "Apmokėti iki", "Klientas", "Suma EUR"],
    ...(workspace.invoices || []).map((invoice) => [
      invoice.number,
      invoice.type,
      invoice.status,
      invoice.issueDate,
      invoice.dueDate,
      invoice.client?.name,
      invoice.total,
    ]),
  ];
  return `<?xml version="1.0" encoding="UTF-8"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">${sheet("Nustatymai", [["Laukas", "Reikšmė"], ...settings])}${sheet("Klientai", clients)}${sheet("Sąskaitos", invoices)}</Workbook>`;
}

function friendlyError(error) {
  // Errors thrown in the Electron main process arrive as "Error invoking remote method 'x': Error: message".
  const message = String(error?.message || "").replace(/^Error invoking remote method '[^']*': (?:\w*Error: )?/, "");
  if (error?.name === "TypeError" || /failed to fetch|networkerror|fetch failed/i.test(message))
    return preferences.language === "en" ? "Could not connect to the local workspace." : "Nepavyko prisijungti prie vietinės darbo vietos.";
  return message || (preferences.language === "en" ? "The action could not be completed." : "Nepavyko atlikti veiksmo");
}

async function api(url, options = {}) {
  const response = await fetch(url, { ...options, headers: { "content-type": "application/json", ...(options.headers || {}) } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || "Nepavyko atlikti veiksmo");
  return body;
}

let customSelectMenu;
let activeCustomSelect;
let customSelectId = 0;

function closeCustomSelect() {
  if (!customSelectMenu) return;
  activeCustomSelect?.trigger.setAttribute("aria-expanded", "false");
  customSelectMenu.remove();
  customSelectMenu = undefined;
  activeCustomSelect = undefined;
}

function positionCustomSelectMenu() {
  if (!customSelectMenu || !activeCustomSelect) return;
  const rect = activeCustomSelect.trigger.getBoundingClientRect();
  const spaceBelow = window.innerHeight - rect.bottom - 12;
  const spaceAbove = rect.top - 12;
  const maxHeight = Math.max(120, Math.min(280, Math.max(spaceBelow, spaceAbove)));
  const openAbove = spaceBelow < 190 && spaceAbove > spaceBelow;
  customSelectMenu.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - rect.width - 8))}px`;
  customSelectMenu.style.width = `${rect.width}px`;
  customSelectMenu.style.maxHeight = `${maxHeight}px`;
  customSelectMenu.style.top = openAbove
    ? `${Math.max(8, rect.top - Math.min(maxHeight, customSelectMenu.scrollHeight) - 6)}px`
    : `${rect.bottom + 6}px`;
}

function openCustomSelect(control, focusSelected = false) {
  closeCustomSelect();
  const select = control.select;
  const options = [...select.options];
  const id = `select-list-${++customSelectId}`;
  const menu = document.createElement("div");
  menu.className = "custom-select-menu";
  menu.id = id;
  menu.setAttribute("role", "listbox");
  menu.setAttribute("aria-label", control.label);
  menu.innerHTML = options
    .map(
      (option, index) =>
        `<button type="button" role="option" class="custom-select-option ${option.selected ? "selected" : ""}" data-index="${index}" aria-selected="${option.selected}" ${option.disabled ? "disabled" : ""}><span>${esc(option.textContent.trim())}</span><i aria-hidden="true">${option.selected ? "✓" : ""}</i></button>`,
    )
    .join("");
  document.body.append(menu);
  customSelectMenu = menu;
  activeCustomSelect = control;
  control.trigger.setAttribute("aria-expanded", "true");
  control.trigger.setAttribute("aria-controls", id);
  positionCustomSelectMenu();
  menu.addEventListener("click", (event) => {
    const optionButton = event.target.closest("[role=option]");
    if (!optionButton || optionButton.disabled) return;
    select.selectedIndex = Number(optionButton.dataset.index);
    control.refresh();
    select.dispatchEvent(new Event("input", { bubbles: true }));
    select.dispatchEvent(new Event("change", { bubbles: true }));
    control.trigger.focus();
    closeCustomSelect();
  });
  menu.querySelectorAll("[role=option]").forEach((option) =>
    option.addEventListener("pointerenter", () => {
      menu.querySelectorAll("[role=option]").forEach((item) => item.classList.remove("active"));
      option.classList.add("active");
    }),
  );
  if (focusSelected)
    (menu.querySelector("[aria-selected=true]:not(:disabled)") || menu.querySelector("[role=option]:not(:disabled)"))?.focus();
}

function enhanceSelects(root = document) {
  root.querySelectorAll("select:not([data-customized])").forEach((select) => {
    select.dataset.customized = "true";
    const wrapper = document.createElement("span");
    wrapper.className = "custom-select";
    select.parentNode.insertBefore(wrapper, select);
    wrapper.append(select);
    const fieldLabel = select.closest(".field")?.querySelector("label")?.textContent.trim();
    const label = select.getAttribute("aria-label") || fieldLabel || select.name || "Pasirinkimas";
    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.className = "custom-select-trigger";
    trigger.setAttribute("aria-label", label);
    trigger.setAttribute("aria-haspopup", "listbox");
    trigger.setAttribute("aria-expanded", "false");
    trigger.disabled = select.disabled;
    trigger.innerHTML = `<span class="custom-select-value"></span><i class="custom-select-arrow" aria-hidden="true"></i>`;
    wrapper.append(trigger);
    select.classList.add("custom-select-native");
    select.setAttribute("aria-hidden", "true");
    select.tabIndex = -1;
    const control = {
      select,
      trigger,
      label,
      refresh() {
        const selected = select.options[select.selectedIndex];
        trigger.querySelector(".custom-select-value").textContent = selected?.textContent.trim() || "";
        trigger.classList.toggle("is-placeholder", Boolean(selected?.disabled));
      },
    };
    control.refresh();
    trigger.addEventListener("click", () => {
      if (customSelectMenu && activeCustomSelect === control) closeCustomSelect();
      else openCustomSelect(control);
    });
    trigger.addEventListener("keydown", (event) => {
      if (["ArrowDown", "ArrowUp", "Enter", " "].includes(event.key)) {
        event.preventDefault();
        openCustomSelect(control, true);
      }
    });
    select.addEventListener("change", control.refresh);
  });
}

// Date and month fields. The browser's own pickers follow the operating system locale (12/17/2026 on an English
// system), so the fields become text inputs holding the ISO value — 2026-12-17 is also the Lithuanian format — with a
// calendar that opens over the page like the custom select menu. min/max are checked with setCustomValidity, so
// validateControls reports them like any other invalid field.
const pickerText = {
  lt: {
    months: [
      "Sausis",
      "Vasaris",
      "Kovas",
      "Balandis",
      "Gegužė",
      "Birželis",
      "Liepa",
      "Rugpjūtis",
      "Rugsėjis",
      "Spalis",
      "Lapkritis",
      "Gruodis",
    ],
    short: ["Sau", "Vas", "Kov", "Bal", "Geg", "Bir", "Lie", "Rgp", "Rgs", "Spa", "Lap", "Gru"],
    weekdays: ["Pr", "An", "Tr", "Kt", "Pn", "Št", "Sk"],
    today: "Šiandien",
    thisMonth: "Šis mėnuo",
    choose: "Pasirinkti datą",
    chooseMonth: "Pasirinkti mėnesį",
    previous: "Ankstesnis",
    next: "Kitas",
  },
  en: {
    months: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
    short: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
    weekdays: ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"],
    today: "Today",
    thisMonth: "This month",
    choose: "Choose a date",
    chooseMonth: "Choose a month",
    previous: "Previous",
    next: "Next",
  },
};
const pickerWords = () => pickerText[preferences.language === "en" ? "en" : "lt"];
const isoDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
function parsePickerValue(raw, mode) {
  const value = String(raw ?? "").trim();
  if (mode === "month") {
    const match = value.match(/^(\d{4})[-./\s]?(\d{1,2})$/);
    if (!match || Number(match[2]) < 1 || Number(match[2]) > 12) return null;
    return `${match[1]}-${match[2].padStart(2, "0")}`;
  }
  const match = value.match(/^(\d{4})[-./\s]?(\d{1,2})[-./\s]?(\d{1,2})$/);
  if (!match) return null;
  const [year, month, day] = match.slice(1).map(Number);
  const d = new Date(year, month - 1, day);
  return d.getFullYear() === year && d.getMonth() === month - 1 && d.getDate() === day ? isoDay(d) : null;
}
let datePicker = null;
function closeDatePicker(restoreFocus = false) {
  if (!datePicker) return;
  const { panel, control } = datePicker;
  panel.remove();
  control.toggle.setAttribute("aria-expanded", "false");
  datePicker = null;
  if (restoreFocus) control.toggle.focus();
}
function positionDatePicker() {
  if (!datePicker) return;
  const { panel, control } = datePicker;
  const rect = control.wrapper.getBoundingClientRect();
  const height = panel.offsetHeight;
  const width = panel.offsetWidth;
  const below = window.innerHeight - rect.bottom - 12;
  const top = below < height && rect.top - 12 > below ? Math.max(8, rect.top - height - 6) : rect.bottom + 6;
  panel.style.top = `${Math.min(top, Math.max(8, window.innerHeight - height - 8))}px`;
  panel.style.left = `${Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8, rect.left))}px`;
}
function drawDatePicker(focus) {
  const { panel, control } = datePicker;
  const words = pickerWords();
  const { input, mode } = control;
  const selected = parsePickerValue(input.value, mode);
  const now = new Date();
  const inRange = (value) =>
    (!input.min || value >= input.min.slice(0, value.length)) && (!input.max || value <= input.max.slice(0, value.length));
  const view = datePicker.view;
  let body;
  if (mode === "month") {
    const year = view.getFullYear();
    body = `<div class="date-picker-months">${words.short
      .map((name, index) => {
        const value = `${year}-${String(index + 1).padStart(2, "0")}`;
        const classes = [value === selected && "selected", value === isoDay(now).slice(0, 7) && "today"].filter(Boolean).join(" ");
        return `<button type="button" class="${classes}" data-value="${value}" tabindex="${value === datePicker.focus ? 0 : -1}" aria-label="${words.months[index]} ${year}" ${inRange(value) ? "" : "disabled"}>${name}</button>`;
      })
      .join("")}</div>`;
  } else {
    const first = new Date(view.getFullYear(), view.getMonth(), 1);
    const start = new Date(first);
    start.setDate(1 - ((first.getDay() + 6) % 7));
    const days = [];
    for (let i = 0; i < 42; i++) {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      const value = isoDay(d);
      const classes = [d.getMonth() !== view.getMonth() && "outside", value === isoDay(now) && "today", value === selected && "selected"]
        .filter(Boolean)
        .join(" ");
      days.push(
        `<button type="button" class="${classes}" data-value="${value}" tabindex="${value === datePicker.focus ? 0 : -1}" aria-label="${value}" ${inRange(value) ? "" : "disabled"}>${d.getDate()}</button>`,
      );
    }
    body = `<div class="date-picker-weekdays" aria-hidden="true">${words.weekdays.map((day) => `<span>${day}</span>`).join("")}</div><div class="date-picker-days">${days.join("")}</div>`;
  }
  const title = mode === "month" ? String(view.getFullYear()) : `${words.months[view.getMonth()]} ${view.getFullYear()}`;
  const todayValue = mode === "month" ? isoDay(now).slice(0, 7) : isoDay(now);
  panel.innerHTML = `<div class="date-picker-head"><button type="button" class="date-picker-nav" data-step="-1" aria-label="${words.previous}">‹</button><strong aria-live="polite">${title}</strong><button type="button" class="date-picker-nav" data-step="1" aria-label="${words.next}">›</button></div>${body}<div class="date-picker-foot"><button type="button" class="date-picker-today" ${inRange(todayValue) ? "" : "disabled"}>${mode === "month" ? words.thisMonth : words.today}</button></div>`;
  // After ‹ › the focused day can fall outside the allowed range; keep one choosable cell reachable with Tab.
  if (!panel.querySelector('[data-value][tabindex="0"]:not(:disabled)')) {
    const first = panel.querySelector("[data-value]:not(:disabled):not(.outside)") || panel.querySelector("[data-value]:not(:disabled)");
    if (first) {
      first.tabIndex = 0;
      datePicker.focus = first.dataset.value;
    }
  }
  if (focus) panel.querySelector(`[data-value="${datePicker.focus}"]:not(:disabled)`)?.focus({ preventScroll: true });
}
function setPickerValue(control, value) {
  const { input } = control;
  if (input.value !== value) {
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }
  control.check();
}
function openDatePicker(control) {
  closeCustomSelect();
  closeDatePicker();
  const panel = document.createElement("div");
  panel.className = `date-picker${control.mode === "month" ? " month-mode" : ""}`;
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", control.mode === "month" ? pickerWords().chooseMonth : pickerWords().choose);
  document.body.append(panel);
  let selected =
    parsePickerValue(control.input.value, control.mode) || (control.mode === "month" ? isoDay(new Date()).slice(0, 7) : isoDay(new Date()));
  // Open on a day that can be chosen, so the keyboard has somewhere to start.
  const { min, max } = control.input;
  if (max && selected > max.slice(0, selected.length)) selected = max.slice(0, selected.length);
  if (min && selected < min.slice(0, selected.length)) selected = min.slice(0, selected.length);
  const [year, month] = selected.split("-").map(Number);
  datePicker = { panel, control, view: new Date(year, month - 1, 1), focus: selected };
  control.toggle.setAttribute("aria-expanded", "true");
  drawDatePicker(true);
  positionDatePicker();
  panel.addEventListener("click", (event) => {
    const day = event.target.closest("[data-value]");
    const nav = event.target.closest("[data-step]");
    if (day && !day.disabled) {
      setPickerValue(control, day.dataset.value);
      closeDatePicker(true);
    } else if (nav) {
      const step = Number(nav.dataset.step);
      const v = datePicker.view;
      datePicker.view =
        control.mode === "month" ? new Date(v.getFullYear() + step, 0, 1) : new Date(v.getFullYear(), v.getMonth() + step, 1);
      datePicker.focus =
        control.mode === "month" ? `${datePicker.view.getFullYear()}-${datePicker.focus.slice(5, 7)}` : isoDay(datePicker.view);
      drawDatePicker(false);
      panel.querySelector(`[data-step="${step}"]`)?.focus();
    } else if (event.target.closest(".date-picker-today")) {
      setPickerValue(control, control.mode === "month" ? isoDay(new Date()).slice(0, 7) : isoDay(new Date()));
      closeDatePicker(true);
    }
  });
  panel.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      return closeDatePicker(true);
    }
    if (event.key === "Tab") {
      const focusable = [...panel.querySelectorAll("button:not(:disabled):not([tabindex='-1'])")];
      const index = focusable.indexOf(document.activeElement);
      event.preventDefault();
      return focusable[(index + (event.shiftKey ? -1 : 1) + focusable.length) % focusable.length]?.focus();
    }
    const cell = event.target.closest("[data-value]");
    if (!cell) return;
    const moves =
      control.mode === "month"
        ? { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -3, ArrowDown: 3 }
        : { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    if (!(event.key in moves) && event.key !== "PageUp" && event.key !== "PageDown") return;
    event.preventDefault();
    const [y, m, d = 1] = cell.dataset.value.split("-").map(Number);
    let next;
    if (control.mode === "month") {
      const target = new Date(y, m - 1 + (moves[event.key] ?? (event.key === "PageDown" ? 12 : -12)), 1);
      next = isoDay(target).slice(0, 7);
      datePicker.view = new Date(target.getFullYear(), 0, 1);
    } else {
      let target;
      if (event.key in moves) target = new Date(y, m - 1, d + moves[event.key]);
      else {
        // Same day next or previous month, or that month's last day (31 January → 28 or 29 February).
        const monthIndex = m - 1 + (event.key === "PageDown" ? 1 : -1);
        target = new Date(y, monthIndex, Math.min(d, new Date(y, monthIndex + 1, 0).getDate()));
      }
      next = isoDay(target);
      datePicker.view = new Date(target.getFullYear(), target.getMonth(), 1);
    }
    // Stop at the allowed range: a disabled day cannot take focus, and the keyboard would be left on <body>.
    const { min, max } = control.input;
    if (max && next > max.slice(0, next.length)) next = max.slice(0, next.length);
    if (min && next < min.slice(0, next.length)) next = min.slice(0, next.length);
    const [nextYear, nextMonth] = next.split("-").map(Number);
    datePicker.view = control.mode === "month" ? new Date(nextYear, 0, 1) : new Date(nextYear, nextMonth - 1, 1);
    datePicker.focus = next;
    drawDatePicker(true);
  });
}
const pickerControls = new WeakMap();
// Re-runs a date field's checks after its limits changed (the due date follows the issue date).
function revalidateDate(input) {
  pickerControls.get(input)?.check();
  if (input.validity.valid) clearFieldError(input);
}
function enhanceDateInputs(root = document) {
  root.querySelectorAll('input[type="date"]:not([data-picker]), input[type="month"]:not([data-picker])').forEach((input) => {
    const mode = input.type === "month" ? "month" : "date";
    input.dataset.picker = mode;
    input.type = "text";
    input.inputMode = "numeric";
    input.autocomplete = "off";
    input.spellcheck = false;
    input.maxLength = mode === "month" ? 7 : 10;
    const yearMark = preferences.language === "en" ? "YYYY" : "MMMM";
    input.placeholder = mode === "month" ? `${yearMark}-MM` : `${yearMark}-MM-DD`;
    const wrapper = document.createElement("span");
    wrapper.className = "date-field";
    // Moving a focused element drops its focus (the paid dialog focuses its date right away), so give it back.
    const hadFocus = document.activeElement === input;
    input.parentNode.insertBefore(wrapper, input);
    wrapper.append(input);
    if (hadFocus) input.focus({ preventScroll: true });
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "date-field-toggle";
    toggle.setAttribute("aria-haspopup", "dialog");
    toggle.setAttribute("aria-expanded", "false");
    const label = mode === "month" ? "Pasirinkti mėnesį" : "Pasirinkti datą";
    toggle.setAttribute("aria-label", label);
    toggle.title = label;
    toggle.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg>`;
    wrapper.append(toggle);
    const control = {
      input,
      mode,
      wrapper,
      toggle,
      // Typed values are tidied up (2026.12.17 → 2026-12-17); wrong or out-of-range ones are marked invalid.
      check() {
        const raw = input.value.trim();
        const value = raw ? parsePickerValue(raw, mode) : "";
        // The message names the limit, so "too small" on a date becomes something the user can act on.
        const min = value ? input.min.slice(0, value.length) : "",
          max = value ? input.max.slice(0, value.length) : "";
        let message = "";
        if (raw && !value) message = mode === "month" ? "Įveskite mėnesį formatu MMMM-MM." : "Įveskite datą formatu MMMM-MM-DD.";
        else if (value && min && value < min)
          message = mode === "month" ? `Mėnuo negali būti ankstesnis už ${min}.` : `Data negali būti ankstesnė už ${min}.`;
        else if (value && max && value > max)
          message = mode === "month" ? `Mėnuo negali būti vėlesnis už ${max}.` : `Data negali būti vėlesnė už ${max}.`;
        input.setCustomValidity(message);
        return value;
      },
    };
    pickerControls.set(input, control);
    toggle.addEventListener("click", () => (datePicker?.control === control ? closeDatePicker(true) : openDatePicker(control)));
    input.addEventListener("blur", () => {
      const value = control.check();
      if (value && value !== input.value) setPickerValue(control, value);
    });
    input.addEventListener("input", () => {
      if (parsePickerValue(input.value, mode)) control.check();
    });
    input.addEventListener("keydown", (event) => {
      if (event.key === "ArrowDown" && event.altKey) {
        event.preventDefault();
        openDatePicker(control);
      }
    });
    control.check();
  });
}

// Number fields with a small whole range (months, payment term) get − and + buttons instead of the browser's spinner.
function enhanceSteppers(root = document) {
  root.querySelectorAll("input[data-stepper]:not([data-stepper-ready])").forEach((input) => {
    input.dataset.stepperReady = "true";
    const wrapper = document.createElement("span");
    wrapper.className = "stepper";
    input.parentNode.insertBefore(wrapper, input);
    const make = (delta, label, symbol) => {
      const button = document.createElement("button");
      button.type = "button";
      button.tabIndex = -1;
      button.dataset.delta = String(delta);
      button.setAttribute("aria-label", label);
      button.textContent = symbol;
      return button;
    };
    const minus = make(-1, "Mažinti", "−");
    const plus = make(1, "Didinti", "+");
    const hadFocus = document.activeElement === input;
    wrapper.append(minus, input, plus);
    if (hadFocus) input.focus({ preventScroll: true });
    const min = input.min === "" ? -Infinity : Number(input.min);
    const max = input.max === "" ? Infinity : Number(input.max);
    const sync = () => {
      const value = Number(input.value);
      minus.disabled = input.value !== "" && value <= min;
      plus.disabled = input.value !== "" && value >= max;
    };
    wrapper.addEventListener("click", (event) => {
      const button = event.target.closest("[data-delta]");
      if (!button) return;
      const current = input.value === "" ? Number(input.defaultValue) || Math.max(min, 0) : Number(input.value);
      input.value = String(Math.min(max, Math.max(min, Math.round(current) + Number(button.dataset.delta))));
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
      sync();
    });
    input.addEventListener("input", sync);
    sync();
  });
}

document.addEventListener("click", (event) => {
  if (customSelectMenu && !customSelectMenu.contains(event.target) && !activeCustomSelect?.trigger.contains(event.target))
    closeCustomSelect();
  // The event path, not contains(): ‹ › redraw the calendar, so the clicked button is already detached here and
  // the click would otherwise count as one outside the calendar and close it.
  const path = event.composedPath();
  if (datePicker && !path.includes(datePicker.panel) && !path.includes(datePicker.control.toggle)) closeDatePicker();
});
window.addEventListener("resize", () => closeDatePicker());
window.addEventListener("scroll", (event) => !datePicker?.panel.contains(event.target) && positionDatePicker(), true);
document.addEventListener(
  "keydown",
  (event) => {
    if (!customSelectMenu) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopImmediatePropagation();
      const trigger = activeCustomSelect?.trigger;
      closeCustomSelect();
      trigger?.focus();
      return;
    }
    const options = [...customSelectMenu.querySelectorAll("[role=option]:not(:disabled)")];
    const current = options.indexOf(document.activeElement);
    let next = current;
    if (event.key === "ArrowDown") next = Math.min(options.length - 1, current + 1);
    else if (event.key === "ArrowUp") next = Math.max(0, current < 0 ? 0 : current - 1);
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = options.length - 1;
    else if (event.key === "Tab") {
      closeCustomSelect();
      return;
    } else return;
    event.preventDefault();
    options[next]?.focus();
  },
  true,
);
window.addEventListener("resize", positionCustomSelectMenu);
window.addEventListener("scroll", positionCustomSelectMenu, true);

// The message is translated by the DOM observer when it is shown. Translating it here as well ran English text
// through the translator twice ("Data exported" became "Date exported").
function toast(message, type = "success") {
  const el = $("#toast");
  el.className = `toast toast-${type} visible`;
  el.setAttribute("role", type === "error" ? "alert" : "status");
  el.innerHTML = `<span class="toast-icon" aria-hidden="true">${type === "error" ? "!" : "✓"}</span><span class="toast-message">${esc(message)}</span>`;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => el.classList.remove("visible"), type === "error" ? 5000 : 3000);
}
function fieldErrorMessage(control) {
  const validity = control.validity;
  if (validity.valueMissing) return "Šį lauką būtina užpildyti.";
  // Date fields set their own message (format or the allowed range) with setCustomValidity.
  if (validity.customError) return control.validationMessage;
  if (validity.typeMismatch || validity.patternMismatch)
    return control.type === "email" ? "Įveskite galiojantį el. pašto adresą." : "Patikrinkite įvestą reikšmę.";
  if (validity.rangeUnderflow || validity.tooShort) return "Reikšmė per maža.";
  if (validity.rangeOverflow || validity.tooLong) return "Reikšmė per didelė.";
  if (validity.stepMismatch || validity.badInput) return "Įveskite galiojantį skaičių.";
  return "Patikrinkite įvestą reikšmę.";
}
function clearFieldError(control) {
  control.removeAttribute("aria-invalid");
  const field = control.closest(".field");
  if (!field) return;
  field.classList.remove("field-invalid");
  field.querySelector(".field-error")?.remove();
}
function validateControls(container) {
  const controls = [...container.querySelectorAll("input,select,textarea")].filter(
    (control) => !control.disabled && !control.closest("[hidden]"),
  );
  const invalid = controls.filter((control) => !control.checkValidity());
  controls.filter((control) => control.validity.valid).forEach(clearFieldError);
  for (const control of invalid) {
    const field = control.closest(".field");
    control.setAttribute("aria-invalid", "true");
    if (field) {
      field.classList.add("field-invalid");
      let message = field.querySelector(".field-error");
      if (!message) {
        message = document.createElement("span");
        message.className = "field-error";
        // Right under the control, above any hint, so the error is read next to the value it is about.
        const anchor = [...field.children].find((child) => child.contains(control));
        if (anchor) anchor.after(message);
        else field.append(message);
      }
      message.textContent = fieldErrorMessage(control);
    }
  }
  if (!invalid.length) return true;
  toast("Patikrinkite pažymėtus laukus", "error");
  const first = invalid[0],
    target = first.closest(".custom-select")?.querySelector(".custom-select-trigger") || first;
  target.scrollIntoView({ behavior: "smooth", block: "center" });
  target.focus({ preventScroll: true });
  return false;
}
function validateForm(form) {
  return validateControls(form);
}
document.addEventListener("input", (event) => {
  if (event.target.matches("input,select,textarea") && event.target.validity.valid) clearFieldError(event.target);
});
document.addEventListener("change", (event) => {
  if (event.target.matches("input,select,textarea") && event.target.validity.valid) clearFieldError(event.target);
});
document.addEventListener("submit", (event) => {
  event.preventDefault();
  validateForm(event.target);
});
window.addEventListener("unhandledrejection", (event) => {
  toast(friendlyError(event.reason), "error");
});
window.addEventListener("error", (event) => {
  if (event.message) toast("Nepavyko atlikti veiksmo", "error");
});

function hydrateHeader() {
  const name = state.settings.company || (preferences.language === "en" ? "Your company" : "Jūsų įmonė");
  $("#profileName").textContent = name;
  $("#avatar").textContent =
    name
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0])
      .join("")
      .toUpperCase() || "SG";
  $("#navCount").textContent = state.invoices.length;
  const crumbs = {
    dashboard: "Dashboard",
    invoices: "Sąskaitos",
    clients: "Klientai",
    reports: "Ataskaitos",
    "settings-company": "Įmonės duomenys",
    "settings-program": "Programos nustatymai",
    help: "Naudojimo vadovas",
  };
  $("#pageCrumb").textContent = crumbs[state.view] || "Sąskaitos";
}

function render() {
  hydrateHeader();
  $$(".nav-item").forEach((button) =>
    button.classList.toggle(
      "active",
      button.dataset.view === state.view ||
        (button.dataset.view === "settings-company" && ["settings-program", "help"].includes(state.view)),
    ),
  );
  if (state.view === "clients") renderClients();
  else if (state.view === "dashboard") renderDashboard();
  else if (state.view === "reports") renderReports();
  else if (state.view === "settings-company" || state.view === "settings-program")
    renderSettingsPage(state.view === "settings-program" ? "program" : "company");
  else if (state.view === "help") renderHelpPage();
  else renderInvoices();
}

function getVisibleInvoices() {
  const todayValue = today();
  return state.invoices.filter((invoice) => {
    const effective = statusView(invoice).key;
    const matchesFilter = state.filter === "all" || effective === state.filter;
    const matchesType = state.typeFilter === "all" || invoice.type === state.typeFilter;
    const needle = state.search.trim().toLowerCase();
    const matchesSearch =
      !needle || `${invoice.number} ${invoice.client.name} ${invoice.client.companyCode}`.toLowerCase().includes(needle);
    return matchesFilter && matchesType && matchesSearch;
  });
}

function renderDashboard() {
  const invoices = state.invoices;
  const now = today(),
    month = now.slice(0, 7);
  const unpaid = invoices.filter((item) => item.status === "issued");
  const overdue = unpaid.filter((item) => statusView(item).key === "overdue");
  const paid = invoices.filter((item) => item.status === "paid");
  const monthInvoices = invoices.filter((item) => item.issueDate?.startsWith(month));
  const recent = [...invoices]
    .sort((a, b) => (b.issueDate || "").localeCompare(a.issueDate || "") || (b.createdAt || "").localeCompare(a.createdAt || ""))
    .slice(0, 5);
  const isEmpty = invoices.length === 0;
  const startView = `<section class="dashboard-welcome"><div class="dashboard-welcome-copy"><span class="help-kicker">SASKAITAGO · DARBO VIETA</span><h2>Pradėkite dirbti</h2><p>Užpildykite įmonės duomenis, pridėkite klientą ir paruoškite pirmą dokumentą. Jūsų apžvalga atsiras čia.</p><div class="dashboard-quick-actions"><button class="primary-button" data-action="new-invoice">＋ Kurti sąskaitą</button><button class="secondary-button" data-action="new-client">Pridėti klientą</button></div></div><div class="dashboard-welcome-art">${uiIcon("document")}</div></section><div class="dashboard-setup-grid"><section class="dashboard-setup-card"><span>01</span><div><b>Įmonės informacija</b><p>Nurodykite rekvizitus, kurie bus spausdinami sąskaitose.</p><button class="dashboard-text-link" data-view="settings-company">Atidaryti nustatymus →</button></div></section><section class="dashboard-setup-card"><span>02</span><div><b>Klientų sąrašas</b><p>Išsaugokite pirkėjų duomenis, kad galėtumėte juos greitai pasirinkti.</p><button class="dashboard-text-link" data-action="new-client">Pridėti klientą →</button></div></section><section class="dashboard-setup-card"><span>03</span><div><b>Pirmas dokumentas</b><p>Sąskaitos, išankstinės ir kreditinės valdomos vienoje vietoje.</p><button class="dashboard-text-link" data-action="new-invoice">Sukurti sąskaitą →</button></div></section></div>`;
  const overview = `<div class="dashboard-stats"><article class="dashboard-stat"><span class="dashboard-stat-label">Neapmokėta</span><span class="dashboard-stat-icon amber">${uiIcon("wallet")}</span><b>${currency(unpaid.reduce((sum, item) => sum + amountDue(item), 0))}</b><small>${counted(unpaid.length, ["sąskaita", "sąskaitos", "sąskaitų"], ["invoice", "invoices"])} · ${overdue.length} ${preferences.language === "en" ? "overdue" : "vėluoja"}</small></article><article class="dashboard-stat"><span class="dashboard-stat-label">Apmokėta</span><span class="dashboard-stat-icon green">${uiIcon("check")}</span><b>${currency(paid.reduce((sum, item) => sum + amountDue(item), 0))}</b><small>${counted(paid.length, ["apmokėtas dokumentas", "apmokėti dokumentai", "apmokėtų dokumentų"], ["paid document", "paid documents"])}</small></article><article class="dashboard-stat"><span class="dashboard-stat-label">Šį mėnesį</span><span class="dashboard-stat-icon blue">${uiIcon("document")}</span><b>${monthInvoices.length}</b><small>${currency(monthInvoices.filter((item) => item.status !== "cancelled").reduce((sum, item) => sum + amountDue(item), 0))} dokumentų suma</small></article><article class="dashboard-stat"><span class="dashboard-stat-label">Klientai</span><span class="dashboard-stat-icon violet">${uiIcon("building")}</span><b>${state.clients.length}</b><small>Išsaugota klientų</small></article></div><div class="dashboard-section-head"><div><h2>Naujausi dokumentai</h2><p>Paskutiniai sukurti dokumentai ir jų būsenos.</p></div><button class="secondary-button" data-view="invoices">Visos sąskaitos</button></div>${
    recent.length
      ? `<div class="table-card dashboard-recent"><table class="invoice-table"><thead><tr><th>Dokumentas</th><th>Klientas</th><th>Išrašyta</th><th>Būsena</th><th>Suma</th><th class="view-column"></th></tr></thead><tbody>${recent
          .map((invoice) => {
            const status = statusView(invoice).key;
            return `<tr><td><button class="number-link" data-action="print" data-id="${esc(invoice.id)}">${esc(invoice.number)}</button><div class="sub-line">${documentKind(invoice)}</div></td><td><div class="client-name">${esc(invoice.client?.name || "—")}</div></td><td class="date-cell">${date(invoice.issueDate)}</td><td><span class="status status-${status}">${statusView(invoice).label}</span></td><td class="amount-cell">${currency(invoice.total)}</td><td class="view-column"><button class="tiny-button" data-action="print" data-id="${esc(invoice.id)}">Peržiūrėti</button></td></tr>`;
          })
          .join("")}</tbody></table></div>`
      : ""
  }`;
  $("#content").innerHTML =
    `<div class="page-head dashboard-page-head"><div><div class="eyebrow">SASKAITAGO · APŽVALGA</div><h1>Dashboard</h1><p>Jūsų veiklos santrauka vienoje vietoje.</p></div><div class="dashboard-quick-actions"><button class="secondary-button" data-action="new-client">＋ Klientas</button><button class="primary-button" data-action="new-invoice">＋ Nauja sąskaita</button></div></div>${isEmpty ? startView : overview}`;
}

function previousMonth() {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}
const monthEnd = (month) => {
  const [year, m] = month.split("-").map(Number);
  return `${month}-${String(new Date(year, m, 0).getDate()).padStart(2, "0")}`;
};
const numberLocale = () => (preferences.language === "en" ? "en-IE" : "lt-LT");
const percent = (value) => `${(value * 100).toLocaleString(numberLocale(), { maximumFractionDigits: 2 })} %`;

function renderReports() {
  $("#content").classList.add("content-wide");
  const r = state.reports;
  r.isafMonth ||= previousMonth();
  r.ivYear ||= String(new Date().getFullYear());
  const s = state.settings;
  const vatPayer = s.vatStatus === "standard" || (s.vatStatus !== "svs" && Boolean(s.vatCode?.trim()));
  const individual = s.businessType === "individual";
  const years = [
    ...new Set([new Date().getFullYear(), ...state.invoices.map((invoice) => Number((invoice.paidAt || "").slice(0, 4))).filter(Boolean)]),
  ].sort((a, b) => b - a);

  const isafCard = `<section class="settings-card report-card"><div class="settings-card-head"><span class="settings-symbol">${uiIcon("document")}</span><div><h2>i.SAF – išrašytų sąskaitų registras</h2><p>XML rinkmena VMI i.SAF sistemai. Teikiama iki kito mėnesio 20 d.; išankstinės sąskaitos neįtraukiamos.</p></div></div>${
    vatPayer
      ? `<div class="report-controls"><div class="field"><label>Laikotarpis</label><input type="month" id="isafMonth" value="${esc(r.isafMonth)}" max="${today().slice(0, 7)}"></div><button class="primary-button" type="button" data-action="download-isaf">Atsisiųsti i.SAF XML</button></div><div id="isafSummary" class="report-summary"><span class="hint">Skaičiuojama…</span></div>`
      : `<div class="report-note">${s.vatStatus === "svs" ? "SVS taikantys asmenys i.SAF rinkmenos neteikia." : "i.SAF teikia tik PVM mokėtojai. Jei esate PVM mokėtojas, įrašykite PVM kodą įmonės nustatymuose."}</div>`
  }</section>`;

  const ivCard = individual
    ? `<section class="settings-card report-card"><div class="settings-card-head"><span class="settings-symbol">${uiIcon("book")}</span><div><h2>Pajamų žurnalas ir mokesčių skaičiuoklė</h2><p>Individualios veiklos pajamos pagal apmokėjimo datą (pinigų principu), be PVM. Mokesčiai apskaičiuojami pagal 2026 m. tarifus.</p></div></div>
      <div class="report-controls"><div class="field"><label>Metai</label><select id="ivYear">${years.map((year) => `<option value="${year}" ${String(year) === r.ivYear ? "selected" : ""}>${year}</option>`).join("")}</select></div><div class="field"><label>Išlaidos</label><select id="ivExpenseMode"><option value="flat" ${r.expenseMode === "flat" ? "selected" : ""}>30 % nuo pajamų</option><option value="actual" ${r.expenseMode === "actual" ? "selected" : ""}>Faktinės išlaidos</option></select></div><div class="field" id="ivActualField" ${r.expenseMode === "actual" ? "" : "hidden"}><label>Faktinės išlaidos per metus (€)</label><input id="ivActualExpenses" type="number" min="0" step="0.01" value="${esc(r.actualExpenses)}" placeholder="0,00"></div><div class="field"><label>Veiklos mėnesių</label><input id="ivMonths" type="number" min="0" max="12" step="1" data-stepper value="${esc(r.activeMonths ?? 12)}"></div></div>
      <div class="report-checks"><label class="check-row"><input type="checkbox" id="ivPension" ${r.pension ? "checked" : ""}><span>Kaupiu papildomus 3 % pensijai (II pakopa)</span></label><label class="check-row"><input type="checkbox" id="ivInsured" ${r.insured ? "checked" : ""}><span>Esu draustas PSD kitur (pvz., dirbu pagal darbo sutartį) – minimali PSD įmoka netaikoma</span></label></div>
      <div id="ivResult"><span class="hint">Skaičiuojama…</span></div></section>`
    : `<section class="settings-card report-card"><div class="settings-card-head"><span class="settings-symbol">${uiIcon("book")}</span><div><h2>Pajamų žurnalas</h2><p>Pajamų ir išlaidų žurnalas bei GPM, VSD ir PSD skaičiuoklė skirti individualiai veiklai pagal pažymą. MB ir UAB apskaitą tvarko buhalteris.</p></div></div></section>`;

  $("#content").innerHTML =
    `<div class="page-head"><div><div class="eyebrow">SASKAITAGO · ATASKAITOS</div><h1>Ataskaitos</h1><p>Mokesčių ataskaitos, paruoštos iš jūsų sąskaitų.</p></div></div><div class="reports-grid">${isafCard}${ivCard}</div>`;
  enhanceSelects($("#content"));
  if (vatPayer) {
    $("#isafMonth").addEventListener("change", (event) => {
      // A half-typed month (the field is plain text now) waits until it is complete and within range.
      if (!parsePickerValue(event.target.value, "month") || !event.target.checkValidity()) return;
      r.isafMonth = event.target.value;
      loadIsafSummary();
    });
    loadIsafSummary();
  }
  if (individual) {
    const reload = () => {
      r.ivYear = $("#ivYear").value;
      r.expenseMode = $("#ivExpenseMode").value;
      r.actualExpenses = $("#ivActualExpenses").value;
      r.activeMonths = $("#ivMonths").value;
      r.pension = $("#ivPension").checked;
      r.insured = $("#ivInsured").checked;
      $("#ivActualField").hidden = r.expenseMode !== "actual";
      loadIvReport();
    };
    for (const id of ["ivYear", "ivExpenseMode", "ivPension", "ivInsured"]) $(`#${id}`).addEventListener("change", reload);
    for (const id of ["ivActualExpenses", "ivMonths"]) $(`#${id}`).addEventListener("input", reload);
    loadIvReport();
  }
}

async function fetchIsaf() {
  const month = state.reports.isafMonth;
  return api(`/api/reports/isaf?from=${month}-01&to=${monthEnd(month)}`);
}

async function loadIsafSummary() {
  const box = $("#isafSummary");
  try {
    const report = await fetchIsaf();
    if (!$("#isafSummary")) return;
    const warnings = report.warnings.length
      ? `<ul class="report-warnings">${report.warnings.map((warning) => `<li>${esc(warning)}</li>`).join("")}</ul>`
      : "";
    box.innerHTML = `<div class="report-stats"><div class="report-stat"><span>Sąskaitų</span><b>${report.summary.count}</b></div><div class="report-stat"><span>Apmokestinamoji vertė</span><b>${currency(report.summary.taxable)}</b></div><div class="report-stat"><span>PVM suma</span><b>${currency(report.summary.vat)}</b></div></div>${
      report.summary.count ? "" : `<p class="hint">Šiuo laikotarpiu sąskaitų nėra. VMI reikalauja pateikti ir tuščią registrą.</p>`
    }${warnings}`;
  } catch (error) {
    box.innerHTML = `<p class="report-error">${esc(friendlyError(error))}</p>`;
  }
}

async function loadIvReport() {
  const r = state.reports;
  const params = new URLSearchParams({
    year: r.ivYear,
    expenseMode: r.expenseMode,
    actualExpenses: r.actualExpenses || 0,
    months: r.activeMonths ?? 12,
    pension: r.pension ? "1" : "0",
    insured: r.insured ? "1" : "0",
  });
  const request = (loadIvReport.request = api(`/api/reports/iv?${params}`));
  const box = $("#ivResult");
  try {
    const { journal, estimate } = await request;
    // A newer request replaced this one while it was running.
    if (request !== loadIvReport.request || !$("#ivResult")) return;
    state.reports.lastJournal = journal;
    const tile = (label, value, note = "", strong = false) =>
      `<div class="report-stat ${strong ? "strong" : ""}"><span>${label}</span><b>${value}</b>${note ? `<small>${note}</small>` : ""}</div>`;
    const stats = `<div class="report-stats wide">${[
      tile(
        "Pajamos be PVM",
        currency(estimate.income),
        counted(journal.rows.length, ["įrašas žurnale", "įrašai žurnale", "įrašų žurnale"], ["journal entry", "journal entries"]),
      ),
      tile("Atskaitomos išlaidos", currency(estimate.expenses), r.expenseMode === "flat" ? "30 % nuo pajamų" : "faktinės"),
      tile(
        "Apmokestinamosios pajamos",
        currency(estimate.taxable),
        estimate.contributionsDeducted ? `atskaityta VSD ir PSD ${currency(estimate.contributionsDeducted)}` : "",
      ),
      tile("GPM", currency(estimate.gpm), `efektyvus tarifas ${estimate.effectiveGpmRate.toLocaleString(numberLocale())} %`),
      tile("VSD", currency(estimate.vsd), `${percent(estimate.vsdRate)} × ${currency(estimate.contributionBase)}`),
      tile("PSD", currency(estimate.psd), estimate.psdMinimumApplied ? "taikoma minimali įmoka" : percent(0.0698)),
      tile("Iš viso mokesčių", currency(estimate.total), "", true),
      tile("Lieka jums", currency(estimate.netIncome), "", true),
    ].join("")}</div>`;
    const notes = [
      estimate.beyondCreditRange
        ? "Apmokestinamosios pajamos viršija 42 500 €, todėl GPM lengvata netaikoma; tikslus GPM priklauso ir nuo kitų metinių pajamų."
        : "",
      Number(r.ivYear) !== estimate.rulesYear ? `Skaičiuojama pagal ${estimate.rulesYear} m. tarifus.` : "",
    ].filter(Boolean);
    const maxMonth = Math.max(1, ...journal.months.map((month) => Math.abs(month.income)));
    const monthNames = pickerWords().short;
    const chart = `<div class="month-bars" role="img" aria-label="Pajamos pagal mėnesius">${journal.months
      .map(
        (month) =>
          `<div class="month-bar" title="${monthNames[month.month - 1]}: ${currency(month.income)}"><i style="height:${Math.round((Math.max(0, month.income) / maxMonth) * 100)}%"></i><span>${monthNames[month.month - 1]}</span></div>`,
      )
      .join("")}</div>`;
    const rows = journal.rows
      .map(
        (row) =>
          `<tr><td>${row.no}</td><td class="date-cell">${date(row.date)}</td><td>${esc(row.document)}</td><td>${esc(row.operation)}</td><td class="amount-cell">${currency(row.income)}</td></tr>`,
      )
      .join("");
    const table = rows
      ? `<div class="table-card journal-table"><table class="invoice-table"><thead><tr><th>Eil. Nr.</th><th>Apmokėjimo data</th><th>Dokumentas</th><th>Operacijos turinys</th><th>Pajamų suma</th></tr></thead><tbody>${rows}</tbody><tfoot><tr><td colspan="4">Iš viso</td><td class="amount-cell">${currency(journal.totals.income)}</td></tr></tfoot></table></div>`
      : `<p class="hint">${r.ivYear} m. apmokėtų sąskaitų nėra. Pajamos įrašomos į žurnalą, kai sąskaita pažymima kaip apmokėta.</p>`;
    box.innerHTML = `${stats}${notes.map((note) => `<p class="report-note">${esc(note)}</p>`).join("")}${chart}<div class="report-section-head"><h3>Pajamų ir išlaidų apskaitos žurnalas · ${esc(r.ivYear)}</h3><button class="secondary-button" type="button" data-action="download-journal" ${rows ? "" : "disabled"}>Atsisiųsti žurnalą (.xls)</button></div>${table}<p class="hint report-disclaimer">Skaičiavimas preliminarus ir skirtas planavimui. Galutinė suma nustatoma deklaracijoje GPM311 ir Sodros skaičiavimuose; pirmaisiais veiklos metais VSD gali būti netaikomos. Išlaidų stulpelius žurnale pildykite patys.</p>`;
  } catch (error) {
    if (request === loadIvReport.request && $("#ivResult")) box.innerHTML = `<p class="report-error">${esc(friendlyError(error))}</p>`;
  }
}

// Columns follow the VMI journal for individual activity; expense columns are left for the user.
function journalXls(journal) {
  const x = (value) =>
    String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  const cell = (value) =>
    typeof value === "number"
      ? `<Cell><Data ss:Type="Number">${value}</Data></Cell>`
      : `<Cell><Data ss:Type="String">${x(value)}</Data></Cell>`;
  const row = (cells) => `<Row>${cells.map(cell).join("")}</Row>`;
  const s = state.settings;
  const rows = [
    ["Gyventojo individualios veiklos pajamų ir išlaidų apskaitos žurnalas"],
    [`Metai: ${journal.year}`],
    [`Vardas, pavardė: ${s.company || ""}`, `Asmens kodas: ${s.personalCode || ""}`],
    [`Gyvenamoji vieta: ${s.address || ""}`, `Veiklos pažymos Nr.: ${s.activityNumber || ""}`],
    [],
    [
      "Eil. Nr.",
      "Data",
      "Dokumento data, pavadinimas ir numeris",
      "Operacijos turinys",
      "Pajamų suma, Eur",
      "Prekių, medžiagų, žaliavų, detalių įsigijimo išlaidos, Eur",
      "Eksploatacinės išlaidos, ilgalaikio turto nusidėvėjimas, Eur",
      "Mokesčiai, rinkliavos, Eur",
    ],
    ...journal.rows.map((item) => [item.no, item.date, item.document, item.operation, item.income, "", "", ""]),
    ["", "", "", "Iš viso", journal.totals.income, "", "", ""],
  ];
  return `<?xml version="1.0" encoding="UTF-8"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="Žurnalas ${journal.year}"><Table>${rows.map(row).join("")}</Table></Worksheet></Workbook>`;
}

function paginationMarkup(page, pageCount, action) {
  if (pageCount <= 1) return "";
  const pages = [...new Set([1, page - 1, page, page + 1, pageCount].filter((n) => n >= 1 && n <= pageCount))];
  let previous = 0;
  const buttons = pages
    .map((number) => {
      const gap = number - previous > 1 ? `<span class="pagination-gap">…</span>` : "";
      previous = number;
      return `${gap}<button class="page-button ${number === page ? "current" : ""}" data-action="${action}" data-page="${number}" ${number === page ? 'aria-current="page"' : ""}>${number}</button>`;
    })
    .join("");
  return `<nav class="pagination" aria-label="Puslapių navigacija"><button class="page-button" data-action="${action}" data-page="${page - 1}" ${page <= 1 ? "disabled" : ""}>←</button>${buttons}<button class="page-button" data-action="${action}" data-page="${page + 1}" ${page >= pageCount ? "disabled" : ""}>→</button></nav>`;
}

function renderInvoices() {
  $("#content").classList.add("content-wide");
  const invoices = state.invoices;
  const visible = getVisibleInvoices();
  const openTotal = invoices.filter((item) => item.status === "issued").reduce((sum, item) => sum + amountDue(item), 0);
  const paidTotal = invoices.filter((item) => item.status === "paid").reduce((sum, item) => sum + amountDue(item), 0);
  const monthStart = today().slice(0, 7);
  const monthCount = invoices.filter((item) => item.issueDate.startsWith(monthStart)).length;
  const pageCount = Math.max(1, Math.ceil(visible.length / state.pageSize));
  state.invoicePage = Math.min(state.invoicePage, pageCount);
  const pageItems = visible.slice((state.invoicePage - 1) * state.pageSize, state.invoicePage * state.pageSize);
  const rows = pageItems
    .map((invoice) => {
      const { key: status, label } = statusView(invoice);
      return `<tr><td><button class="number-link" data-action="print" data-id="${invoice.id}">${esc(invoice.number)}</button><div class="sub-line">${documentKind(invoice)}</div></td><td><div class="client-name">${esc(invoice.client.name)}</div><div class="sub-line">${esc(invoice.client.companyCode || invoice.client.email)}</div></td><td class="date-cell">${date(invoice.issueDate)}${invoice.dueDate ? `<div class="sub-line due-inline">${preferences.language === "en" ? "due" : "iki"} ${date(invoice.dueDate)}</div>` : ""}</td><td class="date-cell due-column">${date(invoice.dueDate)}</td><td><span class="status status-${status}">${label}</span></td><td class="amount-cell">${currency(invoice.total)}</td><td><div class="row-actions"><button class="tiny-button" data-action="print" data-id="${invoice.id}">PDF</button>${invoice.status === "issued" ? `<button class="tiny-button" data-action="paid" data-id="${invoice.id}">${invoice.type === "credit" ? "Grąžinta" : "Apmokėta"}</button>` : ""}${canCancel(invoice) ? `<button class="tiny-button danger-button" data-action="cancel-invoice" data-id="${invoice.id}">Atšaukti</button>` : ""}</div></td></tr>`;
    })
    .join("");
  $("#content").innerHTML =
    `<div class="page-head"><div><div class="eyebrow">SaskaitaGO · DARBO VIETA</div><h1>Sąskaitos</h1><p>Visi jūsų įmonės pardavimo dokumentai vienoje vietoje.</p></div><button class="primary-button" data-action="new-invoice"><span class="button-icon">＋</span> Nauja sąskaita</button></div>
    <div class="stats"><div class="stat-card blue"><div class="stat-top">Laukia apmokėjimo<span class="stat-icon">◷</span></div><div class="stat-value">${currency(openTotal)}</div><div class="stat-foot">${counted(invoices.filter((i) => i.status === "issued").length, ["neapmokėta sąskaita", "neapmokėtos sąskaitos", "neapmokėtų sąskaitų"], ["unpaid invoice", "unpaid invoices"])}</div></div><div class="stat-card"><div class="stat-top">Apmokėta iš viso<span class="stat-icon">✓</span></div><div class="stat-value">${currency(paidTotal)}</div><div class="stat-foot">${counted(invoices.filter((i) => i.status === "paid").length, ["apmokėta sąskaita", "apmokėtos sąskaitos", "apmokėtų sąskaitų"], ["paid invoice", "paid invoices"])}</div></div><div class="stat-card orange"><div class="stat-top">Šį mėnesį išrašyta<span class="stat-icon">▤</span></div><div class="stat-value">${monthCount}</div><div class="stat-foot">${plural(monthCount, ["dokumentas", "dokumentai", "dokumentų"], ["document", "documents"])} · ${new Date().toLocaleDateString(preferences.language === "en" ? "en-IE" : "lt-LT", { month: "long", year: "numeric" })}</div></div></div>
    <div class="toolbar invoice-toolbar"><div class="tabs">${[
      ["all", "Visos"],
      ["issued", "Laukia apmokėjimo"],
      ["paid", "Apmokėtos"],
      ["overdue", "Vėluoja"],
    ]
      .map(([key, label]) => `<button class="tab ${state.filter === key ? "selected" : ""}" data-filter="${key}">${label}</button>`)
      .join(
        "",
      )}</div><div class="list-tools"><label class="filter-label">Dokumento tipas<select id="invoiceTypeFilter"><option value="all" ${state.typeFilter === "all" ? "selected" : ""}>Visi tipai</option><option value="proforma" ${state.typeFilter === "proforma" ? "selected" : ""}>Išankstinės</option><option value="vat" ${state.typeFilter === "vat" ? "selected" : ""}>PVM sąskaitos</option><option value="credit" ${state.typeFilter === "credit" ? "selected" : ""}>Kreditinės</option></select></label><input class="search" id="searchInput" placeholder="Numeris arba klientas…" value="${esc(state.search)}"></div></div>
    <div class="table-card">${rows ? `<table class="invoice-table"><thead><tr><th>Sąskaita</th><th>Klientas</th><th>Išrašyta</th><th class="due-column">Apmokėti iki</th><th>Statusas</th><th>Suma</th><th></th></tr></thead><tbody>${rows}</tbody></table><div class="table-footer"><span>${listFooter(visible.length ? (state.invoicePage - 1) * state.pageSize + 1 : 0, Math.min(state.invoicePage * state.pageSize, visible.length), visible.length, ["dokumento", "dokumentų"], ["document", "documents"])}</span><span>Valiuta · EUR</span>${paginationMarkup(state.invoicePage, pageCount, "invoice-page")}</div>` : `<div class="empty-state"><div class="empty-icon">▤</div><h3>${invoices.length ? "Sąskaitų nerasta" : "Jūsų pirmoji sąskaita laukia"}</h3><p>${invoices.length ? "Pakeiskite paieškos frazę arba pasirinkite kitą filtrą." : "Sukurkite sąskaitą klientui. Numeracija, sumos ir PVM bus apskaičiuoti automatiškai."}</p>${invoices.length ? "" : `<button class="primary-button" data-action="new-invoice">＋ Kurti pirmą sąskaitą</button>`}</div>`}</div>`;
  enhanceSelects($("#content"));
  $("#searchInput")?.addEventListener("input", (event) => {
    state.search = event.target.value;
    state.invoicePage = 1;
    const pos = event.target.selectionStart;
    renderInvoices();
    const next = $("#searchInput");
    next.focus();
    next.setSelectionRange(pos, pos);
  });
  $("#invoiceTypeFilter")?.addEventListener("change", (event) => {
    state.typeFilter = event.target.value;
    state.invoicePage = 1;
    renderInvoices();
  });
}

function contactIcon(type) {
  const paths = {
    email: `<rect x="3" y="5" width="18" height="14" rx="2"></rect><path d="m4 7 8 6 8-6"></path>`,
    phone: `<path d="M7 3h3l2 5-2 2a15 15 0 0 0 4 4l2-2 5 2v3a2 2 0 0 1-2 2A16 16 0 0 1 5 5a2 2 0 0 1 2-2Z"></path>`,
    address: `<path d="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0Z"></path><circle cx="12" cy="10" r="2.5"></circle>`,
  };
  return `<svg class="client-contact-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${paths[type]}</svg>`;
}

function renderClients() {
  $("#content").classList.add("content-wide");
  const needle = state.clientSearch.trim().toLocaleLowerCase("lt-LT");
  const filtered = state.clients.filter(
    (client) =>
      !needle ||
      `${client.name} ${client.companyCode} ${client.vatCode} ${client.email} ${client.phone}`.toLocaleLowerCase("lt-LT").includes(needle),
  );
  const pageCount = Math.max(1, Math.ceil(filtered.length / state.pageSize));
  state.clientPage = Math.min(state.clientPage, pageCount);
  const pageItems = filtered.slice((state.clientPage - 1) * state.pageSize, state.clientPage * state.pageSize);
  const rows = pageItems
    .map(
      (client) =>
        `<tr><td><div class="client-name">${esc(client.name)}</div><div class="sub-line">${client.companyCode ? `Įm. kodas ${esc(client.companyCode)}` : "Klientas"}</div></td><td>${esc(client.vatCode || "—")}</td><td>${esc(client.email || "—")}</td><td>${esc(client.phone || "—")}</td><td>${esc(client.address || "—")}</td><td><div class="row-actions"><button class="tiny-button" data-action="edit-client" data-id="${esc(client.id)}">Redaguoti</button><button class="tiny-button danger-button" data-action="delete-client" data-id="${esc(client.id)}">Ištrinti</button></div></td></tr>`,
    )
    .join("");
  $("#content").innerHTML =
    `<div class="page-head"><div><div class="eyebrow">SaskaitaGO · DARBO VIETA</div><h1>Klientai</h1><p>Klientų duomenys išsaugomi tik šiame kompiuteryje.</p></div><button class="primary-button" data-action="new-client">＋ Pridėti klientą</button></div>${state.clients.length ? `<div class="toolbar client-toolbar"><span class="client-count">Klientai · ${filtered.length}</span><div class="list-tools"><input class="search" id="clientSearchInput" placeholder="Pavadinimas, kodas, el. paštas…" value="${esc(state.clientSearch)}"></div></div><div class="table-card"><table class="invoice-table client-table"><thead><tr><th>Klientas</th><th>PVM kodas</th><th>El. paštas</th><th>Telefonas</th><th>Adresas</th><th></th></tr></thead><tbody>${rows || `<tr><td colspan="6" class="empty-inline">Pagal paiešką klientų nerasta.</td></tr>`}</tbody></table><div class="table-footer"><span>${listFooter(filtered.length ? (state.clientPage - 1) * state.pageSize + 1 : 0, Math.min(state.clientPage * state.pageSize, filtered.length), filtered.length, ["kliento", "klientų"], ["client", "clients"])}</span>${paginationMarkup(state.clientPage, pageCount, "client-page")}</div></div>` : `<div class="table-card empty-state"><div class="empty-icon">♧</div><h3>Klientų sąrašas tuščias</h3><p>Klientas bus įtrauktas automatiškai, kai išrašysite pirmą sąskaitą.</p><button class="secondary-button" data-action="new-client">Pridėti klientą</button></div>`}`;
  $("#clientSearchInput")?.addEventListener("input", (event) => {
    state.clientSearch = event.target.value;
    state.clientPage = 1;
    const pos = event.target.selectionStart;
    renderClients();
    const next = $("#clientSearchInput");
    next.focus();
    next.setSelectionRange(pos, pos);
  });
}

function modal(title, subtitle, body, footer = "", wide = false, headerExtra = "") {
  $("#modalRoot").innerHTML =
    `<div class="modal-backdrop" data-action="backdrop"><section class="modal ${wide ? "wide" : ""} ${headerExtra ? "invoice-modal" : ""}" role="dialog" aria-modal="true"><header class="modal-head"><div><h2>${title}</h2>${subtitle ? `<p>${subtitle}</p>` : ""}</div><button class="close-button" data-action="close">×</button></header>${headerExtra}<div class="modal-body">${body}</div>${footer ? `<footer class="modal-foot">${footer}</footer>` : ""}</section></div>`;
}
function closeModal() {
  // The calendar and select menus live on <body>, so they would outlive the dialog they belong to.
  closeDatePicker();
  closeCustomSelect();
  $("#modalRoot").innerHTML = "";
}

function renderOnboarding(step = 1) {
  const s = state.settings;
  const business = s.businessType || "individual";
  const isIndividual = business === "individual";
  const vatStatus = s.vatStatus || "none";
  const steps = ["Veiklos forma", "Duomenys", "PVM statusas", "Logotipas"];
  const active = Math.max(1, Math.min(4, step));
  const stepContent =
    active === 1
      ? `
    <div class="onboarding-intro"><span class="eyebrow">SaskaitaGO · PRADĖKIME</span><h1>Susikurkite savo darbo vietą</h1><p>Pasirinkite šalį ir veiklos formą. Šiuo metu palaikoma Lietuva.</p></div>
    <div class="field"><label>Šalis</label><select name="country" disabled><option value="LT" selected>Lietuva</option></select><span class="hint">Kitų šalių palaikymą pridėsime vėliau.</span></div>
    <div class="section-title">Jūsų veiklos forma</div><div class="choice-grid">
      ${[
        ["individual", "Individuali veikla pagal pažymą", "Veikiu kaip fizinis asmuo"],
        ["mb", "Mažoji bendrija (MB)", "Mažosios bendrijos apskaita"],
        ["uab", "Uždaroji akcinė bendrovė (UAB)", "UAB apskaita"],
      ]
        .map(
          ([value, title, sub]) =>
            `<label class="choice-card ${business === value ? "selected" : ""}"><input type="radio" name="businessType" value="${value}" ${business === value ? "checked" : ""}><span><b>${title}</b><small>${sub}</small></span><i></i></label>`,
        )
        .join("")}
    </div>`
      : active === 2
        ? `
    <div class="onboarding-intro"><span class="eyebrow">2 ŽINGSNIS IŠ 4</span><h1>${isIndividual ? "Jūsų duomenys" : "Įmonės duomenys"}</h1><p>Ši informacija bus pateikta jūsų išrašomuose dokumentuose.</p></div>
    <div class="form-grid">
      ${isIndividual ? `<div class="field"><label>Vardas *</label><input name="firstName" required value="${esc(s.firstName || "")}" autocomplete="given-name"></div><div class="field"><label>Pavardė *</label><input name="lastName" required value="${esc(s.lastName || "")}" autocomplete="family-name"></div><div class="field"><label>Individualios veiklos pažymos numeris</label><input name="activityNumber" required value="${esc(s.activityNumber || "")}" placeholder="Pažymos numeris"></div><div class="field"><label>Asmens kodas <span class="optional">(neprivaloma)</span></label><input name="personalCode" value="${esc(s.personalCode || "")}" autocomplete="off"><span class="hint">Asmens kodą įveskite tik jei norite, kad jis būtų nurodytas dokumentuose.</span></div>` : `<div class="field full"><label>Įmonės pavadinimas *</label><input name="company" required value="${esc((s.company || "").toLocaleUpperCase("lt-LT"))}" placeholder="Įmonės pavadinimas" autocomplete="organization"></div><div class="field"><label>Įmonės kodas *</label><input name="companyCode" required value="${esc(s.companyCode || "")}" inputmode="numeric"></div><div class="field"><label>Atstovo vardas *</label><input name="representativeName" required value="${esc(s.representativeName || "")}" placeholder="Vardas ir pavardė" autocomplete="name"></div>`}
      <div class="field full"><label>Adresas *</label><input name="address" required value="${esc(s.address || "")}" autocomplete="street-address"></div>
      <div class="field"><label>El. paštas</label><input name="email" type="email" value="${esc(s.email || "")}" autocomplete="email"></div><div class="field"><label>Telefonas</label><input name="phone" type="tel" value="${esc(s.phone || "")}" autocomplete="tel"></div>
    </div>`
        : active === 3
          ? `
    <div class="onboarding-intro"><span class="eyebrow">3 ŽINGSNIS IŠ 4</span><h1>Ar esate PVM mokėtojas?</h1><p>Pasirinkimas nustato dokumento pavadinimą ir numatytą PVM tarifą. Jį galėsite keisti nustatymuose.</p></div>
    <div class="choice-grid vat-choices">
      ${[
        ["none", "Ne PVM mokėtojas", "Dokumentas: Sąskaita faktūra. PVM suma neskaičiuojama."],
        ["standard", "PVM mokėtojas", "Dokumentas: PVM sąskaita faktūra. Įveskite PVM kodą."],
        ["svs", "PVM mokėtojas, taikantis SVS Lietuvoje", "PVM kodas nurodomas, tačiau PVM tarifas priklauso nuo sandorio."],
      ]
        .map(
          ([value, title, sub]) =>
            `<label class="choice-card ${vatStatus === value ? "selected" : ""}"><input type="radio" name="vatStatus" value="${value}" ${vatStatus === value ? "checked" : ""}><span><b>${title}</b><small>${sub}</small></span><i></i></label>`,
        )
        .join("")}
    </div><div class="field vat-code-field" ${vatStatus === "none" ? "hidden" : ""}><label>PVM mokėtojo kodas *</label><input name="vatCode" value="${esc(s.vatCode || "")}" placeholder="LT100000000000" ${vatStatus === "none" ? "" : "required"}><span class="hint">Jei nesate tikri dėl SVS taikymo ar tarifo, pasitikslinkite su VMI arba buhalteriu.</span></div>`
          : `
    <div class="onboarding-intro"><span class="eyebrow">4 ŽINGSNIS IŠ 4</span><h1>Pridėkite savo logotipą</h1><p>Logotipas bus rodomas sąskaitos viršuje. Taip pat galite pridėti mokėjimo rekvizitus.</p></div>
    <div class="field"><label>Logotipas</label><input type="file" id="onboardingLogoFile" accept="image/png,image/jpeg,image/webp,image/svg+xml"><input type="hidden" name="logo" value="${esc(s.logo || "")}"><div class="settings-logo-row" id="onboardingLogoPreview">${s.logo ? `<img class="logo-preview" src="${esc(s.logo)}" alt="Logotipas">` : `<span class="hint">Pasirinkite PNG, JPG, WEBP arba SVG failą (iki 140 KB).</span>`}</div></div>
    <div class="section-title">Mokėjimo rekvizitai <span class="optional">(neprivaloma)</span></div><div class="form-grid"><div class="field"><label>IBAN</label><input name="iban" value="${esc(s.iban || "")}" placeholder="LT00 0000 0000 0000 0000"></div><div class="field"><label>Bankas</label><input name="bank" value="${esc(s.bank || "")}"></div><div class="field"><label>El. paštas</label><input name="email" type="email" value="${esc(s.email || "")}"></div><div class="field"><label>Telefonas</label><input name="phone" type="tel" value="${esc(s.phone || "")}"></div></div>
    <div class="onboarding-note"><b>Prieš išrašant pirmą sąskaitą</b><span>Patikrinkite, ar įvesti duomenys teisingi. SaskaitaGO išsaugo duomenis tik šiame kompiuteryje.</span></div>`;
  const content = `<div class="onboarding-shell"><aside class="onboarding-side"><a class="brand" href="/" aria-label="SaskaitaGO"><span class="brand-mark"><img class="brand-app-icon" src="/saskaitago-icon.svg" alt=""></span><span>Saskaita<span class="brand-light">GO</span></span></a><div class="onboarding-side-copy"><div class="eyebrow">SĄSKAITOS PAPRASTAI</div><h2>Jūsų sąskaitų darbo vieta.</h2><p>Viskas veikia šiame kompiuteryje. Jūsų duomenys lieka pas jus.</p></div><div class="powered-by"><span>POWERED BY</span><a href="https://cloudcore.lt" target="_blank" rel="noopener noreferrer">CLOUDCORE <i>↗</i></a></div></aside><main class="onboarding-main"><div class="onboarding-progress"><span>PRADINIS NUSTATYMAS</span><span>${active} / 4</span></div><div class="progress-track"><i style="width:${active * 25}%"></i></div><div class="onboarding-steps">${steps.map((label, index) => `<span class="${index + 1 === active ? "current" : index + 1 < active ? "done" : ""}"><i>${index + 1 < active ? "✓" : index + 1}</i>${label}</span>`).join("")}</div><form id="onboardingForm" data-step="${active}">${stepContent}<div class="onboarding-actions">${active > 1 ? `<button class="secondary-button" type="button" data-action="onboarding-back">Atgal</button>` : `<span></span>`}${active < 4 ? `<button class="primary-button" type="button" data-action="onboarding-next">Tęsti <span>→</span></button>` : `<button class="primary-button" type="button" data-action="onboarding-save">Išsaugoti ir pradėti <span>→</span></button>`}</div></form></main></div>`;
  $(".app-shell").hidden = true;
  $("#modalRoot").innerHTML = "";
  $("#onboardingRoot").innerHTML = content;
  const form = $("#onboardingForm");
  enhanceSelects(form);
  form.addEventListener("change", (event) => {
    if (event.target.name === "businessType") {
      s.businessType = event.target.value;
      renderOnboarding(1);
    }
    if (event.target.name === "vatStatus") {
      s.vatCode = form.elements.vatCode?.value || s.vatCode || "";
      s.vatStatus = event.target.value;
      renderOnboarding(3);
    }
    $$(".choice-card", form).forEach((card) => card.classList.toggle("selected", card.querySelector("input")?.checked));
  });
  $("#onboardingLogoFile")?.addEventListener("change", async (event) => {
    const file = event.target.files[0];
    if (!file) return;
    if (!/^image\/(png|jpeg|webp|svg\+xml)$/.test(file.type)) {
      toast("Pasirinkite PNG, JPG, WEBP arba SVG vaizdą", "error");
      event.target.value = "";
      return;
    }
    if (file.size > 140_000) {
      toast("Logotipas turi būti mažesnis nei 140 KB", "error");
      event.target.value = "";
      return;
    }
    const encoded = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
    s.logo = encoded;
    $("input[name=logo]", form).value = encoded;
    $("#onboardingLogoPreview").innerHTML = `<img class="logo-preview" src="${encoded}" alt="Logotipas">`;
  });
}

function collectOnboardingStep(form) {
  const values = Object.fromEntries(new FormData(form));
  if (values.company) values.company = values.company.toLocaleUpperCase("lt-LT");
  Object.assign(state.settings, values);
  if (values.firstName || values.lastName)
    state.settings.company = [values.firstName || state.settings.firstName, values.lastName || state.settings.lastName]
      .filter(Boolean)
      .join(" ");
}

function openSettings() {
  state.view = "settings-company";
  render();
}

function uiIcon(name) {
  const paths = {
    building: '<path d="M4 20V6.5L12 3l8 3.5V20H4Z"/><path d="M8 8h1m6 0h1M8 11h1m6 0h1M10 20v-5h4v5"/>',
    wallet:
      '<rect x="3.5" y="6" width="17" height="14" rx="2.5"/><path d="M16 14h4.5M6 6V4.5A1.5 1.5 0 0 1 7.5 3h11"/><circle cx="16" cy="14" r=".7"/>',
    document: '<path d="M7 3.5h7l4 4v13H7a2 2 0 0 1-2-2v-12a3 3 0 0 1 2-3Z"/><path d="M14 3.5v4h4M9 12h6m-6 3.5h6"/>',
    sliders: '<path d="M4 7h9m4 0h3M4 17h3m4 0h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
    lock: '<rect x="4.5" y="10" width="15" height="10" rx="2"/><path d="M8 10V7a4 4 0 1 1 8 0v3m-4 4v2"/>',
    check: '<path d="m5 12.5 4.2 4.2L19 7"/>',
    folder:
      '<path d="M3.5 7.5A2.5 2.5 0 0 1 6 5h4l2 2h6a2.5 2.5 0 0 1 2.5 2.5v8A2.5 2.5 0 0 1 18 20H6a2.5 2.5 0 0 1-2.5-2.5v-10Z"/><path d="M3.5 10h17"/>',
    book: '<path d="M4.5 5.5A2.5 2.5 0 0 1 7 3h12.5v16H7a2.5 2.5 0 0 0-2.5 2v-15.5Z"/><path d="M4.5 18.5A2.5 2.5 0 0 1 7 16h12.5M9 7h6m-6 3h6"/>',
    settings:
      '<path d="M4 6h6m4 0h6M4 12h2m4 0h10M4 18h8m4 0h4"/><circle cx="12" cy="6" r="2"/><circle cx="8" cy="12" r="2"/><circle cx="14" cy="18" r="2"/>',
  };
  return `<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true">${paths[name] || paths.document}</svg>`;
}

function renderSettingsPage(section = "company") {
  const s = state.settings;
  const sellerLookupFields = { code: "companyCode", name: "company", vat: "vatCode", address: "address" };
  const company = section === "company";
  const representativeFields = ["mb", "uab"].includes(s.businessType)
    ? `<div class="field full"><label>Atstovo vardas</label><input name="representativeName" value="${esc(s.representativeName)}" placeholder="Vardas ir pavardė" autocomplete="name"></div>`
    : "";
  const outputDirectoryCard = `<section class="settings-card output-directory-card"><div class="settings-card-head"><span class="settings-symbol">${uiIcon("folder")}</span><div><h2>PDF išvesties aplankas</h2><p>Pasirinkite vietą, kurioje programa išsaugos sąskaitų PDF failus.</p></div></div><div class="output-directory-row"><input form="settingsForm" id="outputDirectory" name="outputDirectory" value="${esc(s.outputDirectory || "")}" placeholder="Pasirinkite aplanką savo kompiuteryje"><button type="button" class="secondary-button" data-action="choose-output-directory">${uiIcon("folder")} Pasirinkti aplanką</button></div><span class="hint">Išsaugant PDF failą, jis bus įrašytas į šį aplanką. Jei aplankas nepasirinktas, galėsite nurodyti vietą kiekvieną kartą.</span></section>`;
  const companyForm = `<form id="settingsForm" class="settings-form"><section class="settings-card"><div class="settings-card-head"><span class="settings-symbol">${uiIcon("building")}</span><div><h2>Įmonės profilis</h2><p>Ši informacija rodoma jūsų išrašomuose dokumentuose.</p></div></div><div class="form-grid"><div class="field full"><label>Įmonės pavadinimas *</label><input name="company" required value="${esc((s.company || "").toLocaleUpperCase("lt-LT"))}" placeholder="UAB Pavyzdys"></div><div class="field"><label>Įmonės kodas</label>${lookupInput(`<input name="companyCode" value="${esc(s.companyCode)}">`, "lookup-company", sellerLookupFields)}</div><div class="field"><label>PVM mokėtojo kodas</label>${lookupInput(`<input name="vatCode" value="${esc(s.vatCode)}" placeholder="LT100000000000">`, "check-vat", sellerLookupFields)}</div><div class="field full"><label>Adresas</label><input name="address" value="${esc(s.address)}"></div>${representativeFields}<div class="field"><label>El. paštas</label><input type="email" name="email" value="${esc(s.email)}"></div><div class="field"><label>Telefonas</label><input name="phone" value="${esc(s.phone)}"></div></div></section><section class="settings-card"><div class="settings-card-head"><span class="settings-symbol">${uiIcon("wallet")}</span><div><h2>Mokėjimo rekvizitai</h2><p>Visa ši informacija bus įtraukta į sąskaitas.</p></div></div><div class="form-grid"><div class="field"><label>Gavėjas</label><input name="paymentRecipient" value="${esc(s.paymentRecipient || "")}"></div><div class="field"><label>Bankas</label><input name="bank" value="${esc(s.bank || "")}"></div><div class="field"><label>IBAN</label><input name="iban" value="${esc(s.iban || "")}" placeholder="LT00 0000 0000 0000 0000"></div><div class="field"><label>SWIFT / BIC</label><input name="swift" value="${esc(s.swift || "")}" maxlength="20"></div><div class="field full"><span class="hint">Mokėjimo paskirtis sąskaitoje sudaroma automatiškai pagal jos numerį.</span></div></div></section><section class="settings-card"><div class="settings-card-head"><span class="settings-symbol">${uiIcon("document")}</span><div><h2>Dokumentai</h2><p>Numatytosios sąskaitų reikšmės ir prekės ženklas.</p></div></div><div class="form-grid"><div class="field"><label>Sąskaitų serijos prefiksas</label><input name="series" maxlength="12" value="${esc(s.series || "SG")}"><span class="hint">Pavyzdys: SG-${new Date().getFullYear()}-0001. Išankstinėms ir kreditinėms naudojamos IS ir KR serijos.</span></div><div class="field"><label>Apmokėjimo terminas (dienomis)</label><input name="paymentTermDays" type="number" min="1" max="365" step="1" required data-stepper value="${esc(s.paymentTermDays ?? 14)}"><span class="hint">Automatiškai siūlomas terminas naujoms sąskaitoms.</span></div><div class="field full"><label>Įmonės logotipas</label><input type="file" id="logoFile" class="logo-file-input" accept="image/png,image/jpeg,image/webp,image/svg+xml"><input type="hidden" name="logo" value="${esc(s.logo)}"><div class="logo-uploader"><div class="logo-dropzone ${s.logo ? "has-logo" : ""}" id="logoDropzone" role="button" tabindex="0" aria-label="Įkelti įmonės logotipą"><div class="logo-preview-wrap" id="logoPreview">${s.logo ? `<img src="${esc(s.logo)}" alt="Įmonės logotipo peržiūra">` : `<span class="logo-upload-icon">${uiIcon("document")}</span>`}</div><div class="logo-drop-copy"><b id="logoUploadTitle">${s.logo ? "Logotipas įkeltas" : "Nutempkite logotipą čia"}</b><span id="logoUploadHint">${s.logo ? "Peržiūrėkite, pakeiskite arba pašalinkite vaizdą." : "arba pasirinkite failą iš savo įrenginio"}</span></div><span class="logo-upload-action">${s.logo ? "Pakeisti" : "Pasirinkti failą"}</span></div><div class="logo-upload-footer"><span>PNG, JPG, WEBP arba SVG · iki 140 KB</span>${s.logo ? `<button class="logo-remove" type="button" data-action="logo-remove">Pašalinti logotipą</button>` : ""}</div></div></div></div></section></form>`;
  const programForm = `<form id="settingsForm" class="settings-form"><section class="settings-card"><div class="settings-card-head"><span class="settings-symbol">${uiIcon("sliders")}</span><div><h2>Programos išvaizda</h2><p>Pasirinkite patogią kalbą ir spalvų temą.</p></div></div><div class="form-grid"><div class="field"><label>Sąsajos kalba</label><select name="uiLanguage"><option value="lt" ${(s.uiLanguage || preferences.language) === "lt" ? "selected" : ""}>Lietuvių</option><option value="en" ${(s.uiLanguage || preferences.language) === "en" ? "selected" : ""}>English</option></select></div><div class="field"><label>Spalvų tema</label><select name="uiTheme"><option value="light" ${(s.uiTheme || preferences.theme) === "light" ? "selected" : ""}>Šviesi</option><option value="dark" ${(s.uiTheme || preferences.theme) === "dark" ? "selected" : ""}>Tamsi</option></select></div></div></section>${outputDirectoryCard}<section class="settings-card export-card"><div class="settings-card-head"><span class="settings-symbol">${uiIcon("lock")}</span><div><h2>Duomenų eksportas</h2><p>Atsisiųskite įmonės nustatymus, klientus ir sąskaitas į JSON, Excel arba PDF failą. JSON kopiją galima atkurti per „Importuoti JSON“.</p></div></div><div class="export-actions"><div class="field"><label>Failo formatas</label><select id="exportFormat"><option value="json">JSON</option><option value="xls">Excel (.xls)</option><option value="pdf">PDF ataskaita</option></select></div><button class="secondary-button" type="button" data-action="export-data">Eksportuoti duomenis</button><button class="ghost-button" type="button" data-action="import-data">Importuoti JSON</button><input id="importFile" type="file" accept="application/json,.json" hidden></div></section><section class="settings-card settings-info"><div class="settings-card-head"><span class="settings-symbol">${uiIcon("lock")}</span><div><h2>Duomenų saugojimas</h2><p>Darbo vieta veikia šiame kompiuteryje. Įmonės, klientų ir sąskaitų duomenys saugomi vietinėje programos darbo vietoje.</p></div></div></section></form>`;
  $("#content").innerHTML =
    `<div class="page-head settings-page-head"><div><div class="eyebrow">SASKAITAGO · KONFIGŪRACIJA</div><h1>Nustatymai</h1><p>${company ? "Tvarkykite įmonės rekvizitus, kurie naudojami sąskaitose." : "Pritaikykite programą savo darbo aplinkai."}</p></div><button class="primary-button" data-action="save-settings">Išsaugoti pakeitimus</button></div><div class="settings-layout"><nav class="settings-tabs" aria-label="Nustatymų skyriai"><button class="settings-tab ${company ? "active" : ""}" data-view="settings-company"><span>${uiIcon("building")}</span><b>Įmonė</b><small>Rekvizitai ir dokumentai</small></button><button class="settings-tab ${!company ? "active" : ""}" data-view="settings-program"><span>${uiIcon("settings")}</span><b>Programa</b><small>Kalba, tema ir duomenys</small></button><button class="settings-tab" data-view="help"><span>${uiIcon("book")}</span><b>Naudojimo vadovas</b><small>Darbo su programa instrukcija</small></button></nav><div class="settings-main">${company ? companyForm : programForm}<div class="settings-savebar"><span>Pakeitimai įsigalios išsaugojus.</span><button class="primary-button" data-action="save-settings">Išsaugoti pakeitimus</button></div></div></div>`;
  enhanceSelects($("#settingsForm"));
  if (!company) return;
  const fileInput = $("#logoFile"),
    dropzone = $("#logoDropzone");
  const loadLogo = async (file) => {
    if (!file) return;
    if (!/^image\/(png|jpeg|webp|svg\+xml)$/.test(file.type)) {
      toast("Pasirinkite PNG, JPG, WEBP arba SVG vaizdą", "error");
      return;
    }
    if (file.size > 140_000) {
      toast("Logotipas turi būti mažesnis nei 140 KB", "error");
      fileInput.value = "";
      return;
    }
    const encoded = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
    $("input[name=logo]").value = encoded;
    $("#logoPreview").innerHTML = `<img src="${encoded}" alt="Įmonės logotipo peržiūra">`;
    $("#logoUploadTitle").textContent = "Logotipas įkeltas";
    $("#logoUploadHint").textContent = "Peržiūrėkite, pakeiskite arba pašalinkite vaizdą.";
    dropzone.classList.add("has-logo");
    dropzone.querySelector(".logo-upload-action").textContent = "Pakeisti";
    $(".logo-upload-footer").innerHTML =
      `<span>PNG, JPG, WEBP arba SVG · iki 140 KB</span><button class="logo-remove" type="button" data-action="logo-remove">Pašalinti logotipą</button>`;
  };
  dropzone.addEventListener("click", (event) => {
    if (!event.target.closest("button")) fileInput.click();
  });
  dropzone.addEventListener("keydown", (event) => {
    if (["Enter", " "].includes(event.key)) {
      event.preventDefault();
      fileInput.click();
    }
  });
  fileInput.addEventListener("change", () => loadLogo(fileInput.files[0]));
  ["dragenter", "dragover"].forEach((type) =>
    dropzone.addEventListener(type, (event) => {
      event.preventDefault();
      dropzone.classList.add("dragging");
    }),
  );
  ["dragleave", "drop"].forEach((type) =>
    dropzone.addEventListener(type, (event) => {
      event.preventDefault();
      dropzone.classList.remove("dragging");
    }),
  );
  dropzone.addEventListener("drop", (event) => loadLogo(event.dataTransfer.files[0]));
}

function renderHelpPage() {
  if (state.firstRunGuide) {
    localStorage.setItem("saskaitago.guideSeen", "1");
    state.firstRunGuide = false;
  }
  $("#content").innerHTML =
    `<div class="page-head settings-page-head"><div><div class="eyebrow">SASKAITAGO · PAGALBA</div><h1>Nustatymai</h1><p>Programos nustatymai ir darbo su dokumentais instrukcija.</p></div><button class="primary-button" data-action="begin-work">Pradėti dirbti</button></div><div class="settings-layout"><nav class="settings-tabs" aria-label="Nustatymų skyriai"><button class="settings-tab" data-view="settings-company"><span>${uiIcon("building")}</span><b>Įmonė</b><small>Rekvizitai ir dokumentai</small></button><button class="settings-tab" data-view="settings-program"><span>${uiIcon("settings")}</span><b>Programa</b><small>Kalba, tema ir duomenys</small></button><button class="settings-tab active" data-view="help"><span>${uiIcon("book")}</span><b>Naudojimo vadovas</b><small>Darbo su programa instrukcija</small></button></nav><div class="settings-main"><div class="help-grid"><section class="settings-card help-intro"><span class="help-kicker">PRADŽIA</span><h2>Kasdienis darbas su SaskaitaGO</h2><p>Programa padeda tvarkyti klientus, rengti pardavimo dokumentus ir sekti jų apmokėjimą. Duomenys saugomi šio kompiuterio darbo vietoje.</p></section><section class="settings-card help-card"><span class="help-number">01</span><h2>Įveskite įmonės duomenis</h2><p>Nustatymų skiltyje „Įmonė“ įrašykite pavadinimą, registracijos duomenis ir banko rekvizitus. Jie bus naudojami dokumentuose.</p></section><section class="settings-card help-card"><span class="help-number">02</span><h2>Sukurkite klientą</h2><p>Atidarykite „Klientai“ ir pasirinkite „Pridėti klientą“. Išsaugoti klientai bus pasiekiami kuriant sąskaitą.</p></section><section class="settings-card help-card"><span class="help-number">03</span><h2>Išrašykite dokumentą</h2><p>Sąskaitose pasirinkite „Nauja sąskaita“, nurodykite klientą, datas ir eilutes. Sistema apskaičiuos sumas pagal pasirinktus PVM tarifus.</p></section><section class="settings-card help-card"><span class="help-number">04</span><h2>Sekite apmokėjimą</h2><p>Sąskaitų sąraše filtruokite dokumentus pagal būseną. Gavę apmokėjimą pažymėkite sąskaitą kaip apmokėtą.</p></section><section class="settings-card help-card"><span class="help-number">05</span><h2>Dokumentų tipai</h2><p>Išankstinė sąskaita skirta avansui, PVM sąskaita faktūra – pardavimui, o kreditinė sąskaita susiejama su anksčiau išrašytu dokumentu.</p></section><section class="settings-card help-note"><b>Prieš pradedant</b><p>Patikrinkite pirkėjo duomenis, datas, PVM taikymą ir mokėjimo informaciją. Teisingą mokestinį režimą įvertinkite pagal savo sandorį.</p><button class="secondary-button" data-view="settings-company">Atidaryti įmonės nustatymus</button></section></div></div></div>`;
}

// Inputs with a registry lookup button; data-* name the fields the result is written to.
function lookupInput(inputHtml, action, fields) {
  const label = action === "lookup-company" ? "Ieškoti registre" : "Tikrinti VIES";
  const title =
    action === "lookup-company" ? "Užpildyti pavadinimą ir PVM kodą iš Registrų centro" : "Patikrinti PVM kodą ES VIES sistemoje";
  const data = Object.entries(fields)
    .map(([key, name]) => `data-${key}="${esc(name)}"`)
    .join(" ");
  return `<div class="input-action">${inputHtml}<button type="button" class="ghost-button input-action-button" data-action="${action}" ${data} title="${title}">${label}</button></div><span class="lookup-status" aria-live="polite"></span>`;
}

function clientFields(client = {}, prefix = "client") {
  const fields = { code: `${prefix}CompanyCode`, name: `${prefix}Name`, vat: `${prefix}VatCode`, address: `${prefix}Address` };
  return `<div class="form-grid"><div class="field full"><label>Klientas / įmonė *</label><input name="${prefix}Name" required value="${esc((client.name || "").toLocaleUpperCase("lt-LT"))}" placeholder="Pirkėjo pavadinimas"></div><div class="field"><label>Įmonės kodas</label>${lookupInput(`<input name="${prefix}CompanyCode" value="${esc(client.companyCode)}" inputmode="numeric">`, "lookup-company", fields)}</div><div class="field"><label>PVM kodas</label>${lookupInput(`<input name="${prefix}VatCode" value="${esc(client.vatCode)}" placeholder="LT100000000000">`, "check-vat", fields)}</div><div class="field full"><label>Adresas</label><input name="${prefix}Address" value="${esc(client.address)}"></div><div class="field"><label>El. paštas</label><input type="email" name="${prefix}Email" value="${esc(client.email)}"></div><div class="field"><label>Telefonas</label><input name="${prefix}Phone" value="${esc(client.phone)}"></div></div>`;
}

function openNewClient() {
  modal(
    "Naujas klientas",
    "Kliento duomenys bus išsaugoti šiame kompiuteryje.",
    `<form id="clientForm">${clientFields()}</form>`,
    `<button class="secondary-button" data-action="close">Atšaukti</button><button class="primary-button" data-action="save-client">Išsaugoti klientą</button>`,
  );
}

function openEditClient(client) {
  modal(
    "Redaguoti klientą",
    "Pakeitimai bus taikomi būsimiems dokumentams.",
    `<form id="clientForm">${clientFields(client)}</form>`,
    `<button class="secondary-button" data-action="close">Atšaukti</button><button class="primary-button" data-action="update-client" data-id="${esc(client.id)}">Išsaugoti pakeitimus</button>`,
  );
}

function isVatRegistered() {
  return ["standard", "svs"].includes(state.settings.vatStatus) || Boolean(state.settings.vatCode?.trim());
}

const ZERO_RATE_REASONS = [
  ["PVM5", "Neapmokestinama PVM (PVMĮ 20–33 str.)"],
  ["PVM15", "Paslaugos ES verslui, PVM moka pirkėjas (atvirkštinis apmokestinimas)"],
  ["PVM13", "Prekių tiekimas kitos ES šalies PVM mokėtojui (PVMĮ 49 str.)"],
  ["PVM12", "Prekių eksportas už ES ribų (PVMĮ 41 str.)"],
  ["PVM14", "Kiti 0 % tarifo sandoriai (PVMĮ 42–48, 51–53 str.)"],
];
const EU_VAT_PREFIXES = "AT BE BG CY CZ DE DK EE EL ES FI FR HR HU IE IT LU LV MT NL PL PT RO SE SI SK XI".split(" ");
function defaultZeroRateCode(client) {
  const prefix = String(client?.vatCode || "")
    .toUpperCase()
    .trim()
    .slice(0, 2);
  return EU_VAT_PREFIXES.includes(prefix) ? "PVM15" : "PVM5";
}

function itemRow(item = {}) {
  const qty = item.quantity ?? 1,
    price = item.unitPrice ?? "",
    vat = item.vatRate ?? (isVatRegistered() ? 21 : 0);
  // From 2026 the 9 % rate is gone (moved to 12 %, 5 % or 21 %).
  const rates = isVatRegistered() ? [21, 12, 5, 0] : [0];
  return `<div class="item-row"><input name="description" placeholder="Paslaugos arba prekės pavadinimas" value="${esc(item.description)}" required><input name="quantity" type="number" min="0.01" step="0.01" value="${qty}" aria-label="Kiekis"><input name="unitPrice" type="number" min="0" step="0.01" value="${price}" placeholder="${preferences.language === "en" ? "0.00" : "0,00"}" aria-label="Vieneto kaina"><select name="vatRate" aria-label="PVM tarifas">${rates.map((rate) => `<option value="${rate}" ${Number(vat) === rate ? "selected" : ""}>${rate}%</option>`).join("")}</select><span class="line-total">—</span><button class="remove-item" type="button" data-action="remove-item" title="Pašalinti">×</button></div>`;
}

function openNewInvoice() {
  const clientOptions = state.clients.map((client) => `<option value="${client.id}">${esc(client.name)}</option>`).join("");
  // Cancelled documents cannot be credited or settled against; the server would refuse them.
  const vatOptions = state.invoices
    .filter((invoice) => invoice.type === "vat" && invoice.status !== "cancelled")
    .map(
      (invoice) =>
        `<option value="${invoice.id}">${esc(invoice.number)} · ${esc(invoice.client.name)} · ${currency(invoice.total)}</option>`,
    )
    .join("");
  const proformaOptions = state.invoices
    .filter((invoice) => invoice.type === "proforma" && (invoice.status === "issued" || invoice.status === "paid"))
    .map(
      (invoice) =>
        `<option value="${invoice.id}">${esc(invoice.number)} · ${esc(invoice.client.name)} · ${currency(invoice.total)}</option>`,
    )
    .join("");
  const typeSwitch = `<div class="invoice-type-switch" role="tablist" aria-label="Sąskaitos tipas"><button class="type-choice" type="button" role="tab" aria-selected="false" data-type="proforma">Išankstinė</button><button class="type-choice active" type="button" role="tab" aria-selected="true" data-type="vat">Sąskaita faktūra</button><button class="type-choice" type="button" role="tab" aria-selected="false" data-type="credit">Kreditinė</button></div>`;
  const body = `<form id="invoiceForm">
    <input type="hidden" name="type" value="vat"><div class="alert" id="creditAlert" hidden>Kreditinės sąskaitos eilutės ir suma bus įrašytos su minuso ženklu.</div>
    <div class="section-title">Pirkėjas</div><div class="invoice-client-select" id="invoiceClientPicker"><div class="field"><label>Klientas / įmonė *</label><select id="savedClient" required><option value="">Pasirinkite klientą iš sąrašo</option>${clientOptions}</select></div><button class="secondary-button" type="button" data-action="invoice-new-client">＋ Sukurti naują klientą</button></div><div class="client-fields" id="invoiceClientFields" hidden></div>
    <div class="form-grid" style="margin-top:13px"><div class="field"><label>Išrašymo data</label><input name="issueDate" type="date" value="${today()}" required></div><div class="field"><label>Apmokėti iki</label><input name="dueDate" type="date" value="${addDays(today(), Number(state.settings.paymentTermDays ?? 14))}"></div>
    <div class="field full" id="proformaField" hidden><label>Išankstinė sąskaita</label><select name="proformaInvoiceId"><option value="">Be išankstinės sąskaitos</option>${proformaOptions}</select></div>
    <div class="field full" id="relatedField" hidden><label>Kredituojama sąskaita *</label><select name="relatedInvoiceId"><option value="">Pasirinkti sąskaitą</option>${vatOptions}</select></div>
    <div class="field full" id="advanceField" hidden><label>Įskaitytas avansas (€)</label><input name="advanceApplied" type="number" min="0" step="0.01" value="0"><span class="hint">Sąskaitoje bus rodomos visa suma, įskaitytas avansas ir likutis.</span></div>
    <div class="field full" id="zeroRateField" hidden><label>0 % PVM taikymo pagrindas</label><select name="zeroRateCode">${ZERO_RATE_REASONS.map(([code, label]) => `<option value="${code}">${label}</option>`).join("")}</select><span class="hint">Pagrindas spausdinamas sąskaitoje ir naudojamas i.SAF rinkmenoje. Jei abejojate, pasitarkite su buhalteriu.</span></div></div>
    <div class="section-title">Prekės ir paslaugos</div><div class="items-editor"><div class="item-head"><span>Aprašymas</span><span>Kiekis</span><span>Kaina €</span><span>PVM</span><span>Suma</span><span></span></div><div id="itemsList">${itemRow()}</div></div>
    <div class="items-bottom"><button type="button" class="ghost-button" data-action="add-item">＋ Pridėti eilutę</button><div class="totals-preview"><span>Be PVM <b id="subtotalPreview">0,00 €</b></span><span>PVM <b id="vatPreview">0,00 €</b></span><span>Iš viso <b id="totalPreview">0,00 €</b></span></div></div>
    <div class="field" style="margin-top:15px"><label>Pastabos</label><textarea name="notes" placeholder="Papildoma informacija pirkėjui"></textarea></div></form>`;
  modal(
    "Nauja sąskaita",
    "Numeris ir sumos bus apskaičiuoti automatiškai.",
    body,
    `<button class="secondary-button" data-action="close">Atšaukti</button><button class="primary-button" data-action="save-invoice">Išrašyti sąskaitą</button>`,
    true,
    typeSwitch,
  );
  const form = $("#invoiceForm");
  enhanceSelects(form);
  form.addEventListener("input", updateInvoicePreview);
  form.addEventListener("change", updateInvoicePreview);
  form.elements.issueDate.addEventListener("change", () => {
    const dueDate = form.elements.dueDate;
    const issueDate = parsePickerValue(form.elements.issueDate.value, "date");
    // Only a complete date moves the due date; a half-typed one would give "NaN-NaN-NaN".
    if (!issueDate) return;
    if (dueDate.dataset.userEdited !== "true") dueDate.value = addDays(issueDate, Number(state.settings.paymentTermDays ?? 14));
    // A due date before the issue date is a typing mistake; the date field reports it like its other limits.
    dueDate.min = issueDate;
    revalidateDate(dueDate);
  });
  form.elements.dueDate.min = form.elements.issueDate.value;
  form.elements.dueDate.addEventListener("input", () => {
    form.elements.dueDate.dataset.userEdited = "true";
  });
  $("#savedClient").addEventListener("change", updateInvoicePreview);
  form.elements.zeroRateCode.addEventListener("input", () => {
    $("#zeroRateField").dataset.userChosen = "true";
  });
  // Choosing the invoice to credit or the pro forma to settle fills in its buyer (and the paid advance), so the
  // pair cannot end up with different clients by accident.
  const fillFromRelated = (related) => {
    if (!related) return;
    const clientSelect = $("#savedClient");
    if (!clientSelect.value && !$("#invoiceClientPicker").hidden && state.clients.some((client) => client.id === related.client?.id)) {
      clientSelect.value = related.client.id;
      clientSelect.dispatchEvent(new Event("change", { bubbles: true }));
    }
  };
  form.elements.relatedInvoiceId.addEventListener("change", (event) =>
    fillFromRelated(state.invoices.find((invoice) => invoice.id === event.target.value)),
  );
  form.elements.proformaInvoiceId.addEventListener("change", (event) => {
    const proforma = state.invoices.find((invoice) => invoice.id === event.target.value);
    fillFromRelated(proforma);
    const advance = form.elements.advanceApplied;
    // An advance filled in here for another pro forma (and not changed since) goes with it; a typed one stays.
    if (advance.dataset.filled && advance.value === advance.dataset.filled) advance.value = "0";
    delete advance.dataset.filled;
    if (proforma && Number(advance.value) <= 0 && proforma.status === "paid") {
      const applied = state.invoices
        .filter((invoice) => invoice.type === "vat" && invoice.status !== "cancelled" && invoice.relatedInvoiceId === proforma.id)
        .reduce((sum, invoice) => sum + (invoice.advanceApplied || 0), 0);
      const remaining = Math.round((proforma.total - applied) * 100) / 100;
      if (remaining > 0) advance.value = advance.dataset.filled = remaining.toFixed(2);
    }
  });
  updateInvoicePreview();
}

function updateInvoicePreview() {
  const form = $("#invoiceForm");
  if (!form) return;
  const type = form.elements.type.value;
  const sign = type === "credit" ? -1 : 1;
  $$(".type-choice", $("#modalRoot")).forEach((button) => {
    const selected = button.dataset.type === type;
    button.classList.toggle("active", selected);
    button.setAttribute("aria-selected", String(selected));
  });
  $("#creditAlert").hidden = type !== "credit";
  $("#relatedField").hidden = type !== "credit";
  form.elements.relatedInvoiceId.required = type === "credit";
  $("#proformaField").hidden = type !== "vat";
  $("#advanceField").hidden = type !== "vat";
  $("[data-action=save-invoice]").textContent =
    type === "proforma" ? "Išrašyti išankstinę" : type === "credit" ? "Išrašyti kreditinę" : "Išrašyti sąskaitą";
  const zeroField = $("#zeroRateField");
  const hasZeroRate =
    isVatRegistered() && type !== "proforma" && $$(".item-row [name=vatRate]", form).some((select) => Number(select.value) === 0);
  // Suggest a basis when the field appears, unless the user already picked one. The field is shown before the
  // change event so the nested preview update does not suggest again.
  const suggest = hasZeroRate && zeroField.hidden && !zeroField.dataset.userChosen;
  zeroField.hidden = !hasZeroRate;
  if (suggest) {
    const client = state.clients.find((item) => item.id === $("#savedClient")?.value);
    const select = form.elements.zeroRateCode;
    select.value = defaultZeroRateCode(client || { vatCode: form.elements.clientVatCode?.value });
    select.dispatchEvent(new Event("change"));
  }
  let subtotal = 0,
    vatTotal = 0;
  $$(".item-row", form).forEach((row) => {
    const quantity = Math.max(0, Number($("[name=quantity]", row).value) || 0);
    const price = Math.max(0, Number($("[name=unitPrice]", row).value) || 0);
    const vat = Math.max(0, Number($("[name=vatRate]", row).value) || 0);
    const line = Math.round(quantity * price * 100) / 100;
    const lineVat = Math.round(line * vat) / 100;
    subtotal += line;
    vatTotal += lineVat;
    $(".line-total", row).textContent = currency(sign * (line + lineVat));
  });
  subtotal = Math.round(subtotal * 100) / 100;
  vatTotal = Math.round(vatTotal * 100) / 100;
  $("#subtotalPreview").textContent = currency(sign * subtotal);
  $("#vatPreview").textContent = currency(sign * vatTotal);
  $("#totalPreview").textContent = currency(sign * (subtotal + vatTotal));
}

function setFieldValue(control, value) {
  if (!control || !value) return;
  control.value = value;
  control.dispatchEvent(new Event("input", { bubbles: true }));
}

async function runLookup(button, action) {
  const scope = button.closest("form, .client-fields") || document;
  const field = (name) => (name ? scope.querySelector(`[name="${name}"]`) : null);
  const { code, name, vat, address } = button.dataset;
  const input = field(action === "lookup-company" ? code : vat);
  const status = input.closest(".field").querySelector(".lookup-status");
  const report = (message, kind) => {
    status.className = `lookup-status ${kind ? `lookup-${kind}` : ""}`;
    status.textContent = message;
  };
  const value = input.value.trim();
  if (!value) {
    report(action === "lookup-company" ? "Įveskite įmonės kodą" : "Įveskite PVM kodą", "error");
    input.focus();
    return;
  }
  button.disabled = true;
  report(action === "lookup-company" ? "Ieškoma registre…" : "Tikrinama VIES…");
  try {
    if (action === "lookup-company") {
      const result = await api(`/api/lookup/company?code=${encodeURIComponent(value)}`);
      setFieldValue(field(name), result.name.toLocaleUpperCase("lt-LT"));
      setFieldValue(field(vat), result.vatCode);
      const vatNote = result.vatCode ? `PVM kodas ${result.vatCode}` : "PVM mokėtojo kodas nerastas";
      report(`${result.deregistered ? "⚠ Įmonė išregistruota" : "✓ Rasta"} · ${vatNote}`, result.deregistered ? "error" : "ok");
    } else {
      const result = await api(`/api/lookup/vat?code=${encodeURIComponent(value)}`);
      input.value = result.vatCode;
      if (!result.valid) return report("✗ VIES: PVM kodas negalioja", "error");
      if (!field(name)?.value.trim()) setFieldValue(field(name), result.name.toLocaleUpperCase("lt-LT"));
      if (!field(address)?.value.trim()) setFieldValue(field(address), result.address);
      report(`✓ VIES: PVM kodas galioja${result.name ? ` · ${result.name}` : ""}`, "ok");
    }
  } catch (error) {
    report(friendlyError(error), "error");
  } finally {
    button.disabled = false;
  }
}

function readClient(form, prefix = "client") {
  return {
    id: prefix === "client" ? $("#savedClient")?.value || "" : "",
    name: form.elements[`${prefix}Name`].value.trim().toLocaleUpperCase("lt-LT"),
    companyCode: form.elements[`${prefix}CompanyCode`].value.trim(),
    vatCode: form.elements[`${prefix}VatCode`].value.trim(),
    address: form.elements[`${prefix}Address`].value.trim(),
    email: form.elements[`${prefix}Email`].value.trim(),
    phone: form.elements[`${prefix}Phone`].value.trim(),
  };
}

document.addEventListener("click", async (event) => {
  const target = event.target.closest("[data-action], [data-filter], [data-type], [data-view]");
  if (!target) return;
  if (target.dataset.view) {
    state.view = target.dataset.view;
    render();
    return;
  }
  if (target.dataset.filter) {
    state.filter = target.dataset.filter;
    state.invoicePage = 1;
    renderInvoices();
    return;
  }
  if (target.dataset.type) {
    $("#invoiceForm").elements.type.value = target.dataset.type;
    updateInvoicePreview();
    return;
  }
  const action = target.dataset.action;
  try {
    if (action === "begin-work") {
      localStorage.setItem("saskaitago.guideSeen", "1");
      state.view = "invoices";
      render();
      return;
    }
    if (action === "choose-output-directory") {
      if (!window.saskaitago?.chooseInvoiceFolder) {
        toast("Aplanko pasirinkimas pasiekiamas darbalaukio programoje", "error");
        return;
      }
      const directory = await window.saskaitago.chooseInvoiceFolder();
      if (directory) {
        const form = $("#settingsForm");
        const payload = { ...state.settings, ...Object.fromEntries(new FormData(form)), outputDirectory: directory };
        const result = await api("/api/settings", { method: "PUT", body: JSON.stringify(payload) });
        state.settings = result.settings;
        Object.assign(preferences, { language: payload.uiLanguage || preferences.language, theme: payload.uiTheme || preferences.theme });
        savePreferences();
        $("#outputDirectory").value = directory;
        toast("PDF aplankas pasirinktas ir išsaugotas. Nauji PDF bus kuriami šiame aplanke.");
      }
      return;
    }
    if (action === "logo-remove") {
      $("input[name=logo]", $("#settingsForm")).value = "";
      $("#logoFile").value = "";
      const zone = $("#logoDropzone");
      zone.classList.remove("has-logo");
      $("#logoPreview").innerHTML = `<span class="logo-upload-icon">${uiIcon("document")}</span>`;
      $("#logoUploadTitle").textContent = "Nutempkite logotipą čia";
      $("#logoUploadHint").textContent = "arba pasirinkite failą iš savo įrenginio";
      zone.querySelector(".logo-upload-action").textContent = "Pasirinkti failą";
      $(".logo-upload-footer").innerHTML = "<span>PNG, JPG, WEBP arba SVG · iki 140 KB</span>";
      return;
    }
    if (action === "onboarding-back") {
      const form = $("#onboardingForm");
      collectOnboardingStep(form);
      return renderOnboarding(Number(form.dataset.step) - 1);
    }
    if (action === "onboarding-next" || action === "onboarding-save") {
      const form = $("#onboardingForm");
      if (!validateForm(form)) return;
      collectOnboardingStep(form);
      const step = Number(form.dataset.step);
      if (action === "onboarding-next") return renderOnboarding(step + 1);
      const payload = {
        ...state.settings,
        company: state.settings.company || [state.settings.firstName, state.settings.lastName].filter(Boolean).join(" "),
        onboardingCompleted: true,
      };
      const result = await api("/api/settings", { method: "PUT", body: JSON.stringify(payload) });
      state.settings = result.settings;
      $("#onboardingRoot").innerHTML = "";
      $(".app-shell").hidden = false;
      state.firstRunGuide = true;
      state.view = "help";
      render();
      toast("Darbo vieta paruošta");
      return;
    }
    if (action === "lookup-company" || action === "check-vat") return await runLookup(target, action);
    if (action === "download-isaf") {
      // A wrong or half-typed month is not saved, so the file would silently be for the last valid one.
      if (!validateControls(target.closest(".report-controls"))) return;
      const report = await fetchIsaf();
      downloadExport(report.xml, "application/xml;charset=utf-8", report.filename);
      toast(report.warnings.length ? "i.SAF failas atsisiųstas – peržiūrėkite įspėjimus" : "i.SAF failas atsisiųstas");
      return;
    }
    if (action === "download-journal") {
      const journal = state.reports.lastJournal;
      if (!journal) return;
      downloadExport(`﻿${journalXls(journal)}`, "application/vnd.ms-excel;charset=utf-8", `pajamu-zurnalas-${journal.year}.xls`);
      toast("Žurnalas atsisiųstas");
      return;
    }
    if (action === "new-invoice") return openNewInvoice();
    if (action === "new-client") return openNewClient();
    if (action === "invoice-page") {
      state.invoicePage = Number(target.dataset.page) || 1;
      renderInvoices();
      return;
    }
    if (action === "client-page") {
      state.clientPage = Number(target.dataset.page) || 1;
      renderClients();
      return;
    }
    if (action === "edit-client") {
      const client = state.clients.find((item) => item.id === target.dataset.id);
      if (client) openEditClient(client);
      return;
    }
    if (action === "delete-client") {
      const client = state.clients.find((item) => item.id === target.dataset.id);
      if (!client) return;
      const question =
        preferences.language === "en"
          ? `Delete the client “${client.name}”? Invoices already issued will not change.`
          : `Ištrinti klientą „${client.name}“? Jau išrašytos sąskaitos nebus pakeistos.`;
      if (!window.confirm(question)) return;
      await api(`/api/clients/${encodeURIComponent(client.id)}`, { method: "DELETE" });
      state.clients = state.clients.filter((item) => item.id !== client.id);
      render();
      toast("Klientas ištrintas");
      return;
    }
    if (action === "invoice-new-client") {
      const picker = $("#invoiceClientPicker"),
        fields = $("#invoiceClientFields"),
        select = $("#savedClient");
      picker.hidden = true;
      fields.hidden = false;
      select.required = false;
      fields.innerHTML = `${clientFields()}<div class="invoice-client-actions"><button class="ghost-button invoice-client-back" type="button" data-action="invoice-use-existing">← Pasirinkti iš bazės</button><button class="primary-button" type="button" data-action="invoice-save-new-client">Išsaugoti klientą</button></div>`;
      fields.querySelector("input[name=clientName]")?.focus();
      return;
    }
    if (action === "invoice-save-new-client") {
      const fields = $("#invoiceClientFields");
      if (!validateControls(fields)) return;
      const form = $("#invoiceForm"),
        client = readClient(form);
      delete client.id;
      const result = await api("/api/clients", { method: "POST", body: JSON.stringify(client) });
      state.clients.unshift(result.client);
      const select = $("#savedClient"),
        option = new Option(result.client.name, result.client.id, true, true);
      select.add(option);
      select.required = true;
      const triggerValue = select.parentElement.querySelector(".custom-select-value");
      if (triggerValue) triggerValue.textContent = result.client.name;
      select.parentElement.querySelector(".custom-select-trigger")?.classList.remove("is-placeholder");
      fields.hidden = true;
      fields.innerHTML = "";
      $("#invoiceClientPicker").hidden = false;
      updateInvoicePreview();
      toast("Klientas išsaugotas ir pasirinktas");
      return;
    }
    if (action === "invoice-use-existing") {
      const picker = $("#invoiceClientPicker"),
        fields = $("#invoiceClientFields"),
        select = $("#savedClient");
      fields.hidden = true;
      fields.innerHTML = "";
      picker.hidden = false;
      select.required = true;
      select.focus();
      return;
    }
    if (action === "close" || (action === "backdrop" && event.target === target)) return closeModal();
    if (action === "print") {
      const id = target.dataset.id;
      if (window.saskaitago?.openInvoiceWindow) return window.saskaitago.openInvoiceWindow(id);
      window.location.assign(`/invoice/${encodeURIComponent(id)}`);
      return;
    }
    if (action === "remove-item") {
      target.closest(".item-row").remove();
      updateInvoicePreview();
      return;
    }
    if (action === "add-item") {
      $("#itemsList").insertAdjacentHTML("beforeend", itemRow());
      enhanceSelects($("#itemsList"));
      updateInvoicePreview();
      return;
    }
    if (action === "save-settings") {
      const form = $("#settingsForm");
      if (!validateForm(form)) return;
      const payload = { ...state.settings, ...Object.fromEntries(new FormData(form)) };
      const nextPreferences = { language: payload.uiLanguage || preferences.language, theme: payload.uiTheme || preferences.theme };
      if (payload.company) payload.company = payload.company.toLocaleUpperCase("lt-LT");
      const result = await api("/api/settings", { method: "PUT", body: JSON.stringify(payload) });
      state.settings = result.settings;
      Object.assign(preferences, nextPreferences);
      savePreferences();
      render();
      toast("Nustatymai išsaugoti");
      return;
    }
    if (action === "export-data") {
      const workspace = await api("/api/workspace");
      const format = $("#exportFormat").value;
      if (format === "pdf") {
        if (!window.saskaitago?.saveWorkspacePdf)
          throw new Error(
            preferences.language === "en"
              ? "PDF export is available in the desktop app."
              : "PDF eksportas pasiekiamas darbalaukio programoje.",
          );
        const result = await window.saskaitago.saveWorkspacePdf();
        if (result?.saved) toast(preferences.language === "en" ? "PDF report saved" : "PDF ataskaita išsaugota");
        return;
      }
      if (format === "xls") {
        downloadExport(
          `\uFEFF${spreadsheetXml(workspace)}`,
          "application/vnd.ms-excel;charset=utf-8",
          `saskaitago-duomenys-${today()}.xls`,
        );
      } else {
        const exportData = { app: "SaskaitaGO", formatVersion: 1, exportedAt: new Date().toISOString(), ...workspace };
        downloadExport(JSON.stringify(exportData, null, 2), "application/json;charset=utf-8", `saskaitago-duomenys-${today()}.json`);
      }
      toast(preferences.language === "en" ? "Data exported" : "Duomenys eksportuoti");
      return;
    }
    if (action === "import-data") {
      const input = $("#importFile");
      input.value = "";
      input.onchange = async () => {
        const file = input.files[0];
        if (!file) return;
        try {
          const backup = JSON.parse(await file.text());
          const invoiceCount = Array.isArray(backup.invoices) ? backup.invoices.length : 0,
            clientCount = Array.isArray(backup.clients) ? backup.clients.length : 0;
          const summary = `${counted(invoiceCount, ["sąskaita", "sąskaitos", "sąskaitų"], ["invoice", "invoices"])}, ${counted(clientCount, ["klientas", "klientai", "klientų"], ["client", "clients"])}`;
          const question =
            preferences.language === "en"
              ? `Restore data from “${file.name}” (${summary})? The current data will be replaced; a copy stays in the data folder.`
              : `Atkurti duomenis iš „${file.name}“ (${summary})? Dabartiniai duomenys bus pakeisti; jų kopija liks duomenų aplanke.`;
          if (!window.confirm(question)) return;
          const workspace = await api("/api/import", { method: "POST", body: JSON.stringify(backup) });
          Object.assign(state, workspace);
          // The restored settings carry their own language and theme, as on a fresh start.
          Object.assign(preferences, {
            language: workspace.settings.uiLanguage || preferences.language,
            theme: workspace.settings.uiTheme || preferences.theme,
          });
          savePreferences();
          render();
          toast("Duomenys atkurti");
        } catch (error) {
          toast(error instanceof SyntaxError ? "Failas nėra tinkamas JSON" : friendlyError(error), "error");
        }
      };
      input.click();
      return;
    }
    if (action === "save-client") {
      const form = $("#clientForm");
      if (!validateForm(form)) return;
      const client = readClient(form);
      const result = await api("/api/clients", { method: "POST", body: JSON.stringify(client) });
      state.clients.unshift(result.client);
      closeModal();
      render();
      toast("Klientas išsaugotas");
      return;
    }
    if (action === "update-client") {
      const form = $("#clientForm");
      if (!validateForm(form)) return;
      const client = readClient(form);
      client.id = target.dataset.id;
      const result = await api(`/api/clients/${encodeURIComponent(client.id)}`, { method: "PUT", body: JSON.stringify(client) });
      state.clients = state.clients.map((item) => (item.id === result.client.id ? result.client : item));
      closeModal();
      render();
      toast("Kliento duomenys atnaujinti");
      return;
    }
    if (action === "save-invoice") {
      if (!state.settings.company) {
        toast("Pirmiausia įrašykite savo įmonės duomenis", "error");
        return openSettings();
      }
      const form = $("#invoiceForm");
      if (!validateForm(form)) return;
      const selected = state.clients.find((item) => item.id === $("#savedClient").value);
      const client = selected || readClient(form);
      const items = $$(".item-row", form).map((row) => ({
        description: $("[name=description]", row).value,
        quantity: $("[name=quantity]", row).value,
        unitPrice: $("[name=unitPrice]", row).value,
        vatRate: $("[name=vatRate]", row).value,
      }));
      const relatedInvoiceId =
        form.elements.type.value === "proforma"
          ? ""
          : form.elements.type.value === "credit"
            ? form.elements.relatedInvoiceId.value
            : form.elements.proformaInvoiceId.value;
      const payload = {
        type: form.elements.type.value,
        client,
        issueDate: form.elements.issueDate.value,
        dueDate: form.elements.dueDate.value,
        relatedInvoiceId,
        advanceApplied: form.elements.advanceApplied?.value || 0,
        zeroRateCode: $("#zeroRateField").hidden ? "" : form.elements.zeroRateCode.value,
        notes: form.elements.notes.value,
        items,
      };
      const result = await api("/api/invoices", { method: "POST", body: JSON.stringify(payload) });
      // The server may have closed the pro forma this invoice replaces, so take all statuses from it.
      await refreshInvoices();
      state.clients = [...new Map([result.invoice.client, ...state.clients].map((item) => [item.id, item])).values()];
      closeModal();
      render();
      if (state.settings.outputDirectory && window.saskaitago?.saveInvoicePdf) {
        try {
          await window.saskaitago.saveInvoicePdf(result.invoice.id, state.settings.outputDirectory, true);
          toast(`Išrašyta sąskaita ${result.invoice.number} · PDF išsaugotas`);
        } catch (error) {
          toast(`Sąskaita ${result.invoice.number} išrašyta, bet PDF neišsaugotas: ${friendlyError(error)}`, "error");
        }
      } else toast(`Išrašyta sąskaita ${result.invoice.number}`);
      return;
    }
    if (action === "paid") {
      const invoice = state.invoices.find((item) => item.id === target.dataset.id);
      if (!invoice) return;
      const refund = invoice.type === "credit";
      modal(
        refund ? "Pažymėti kaip grąžintą" : "Pažymėti kaip apmokėtą",
        `${esc(invoice.number)} · ${esc(invoice.client.name)} · ${currency(amountDue(invoice))}`,
        `<form id="paidForm"><div class="field"><label>${refund ? "Grąžinimo data" : "Apmokėjimo data"}</label><input name="paidAt" type="date" required value="${today()}" max="${today()}"><span class="hint">${refund ? "Data, kai pinigai grąžinti pirkėjui. Ji naudojama pajamų žurnale." : "Data, kai pinigai gauti. Ji naudojama pajamų žurnale."}</span></div></form>`,
        `<button class="secondary-button" data-action="close">Atšaukti</button><button class="primary-button" data-action="confirm-paid" data-id="${esc(invoice.id)}">${refund ? "Pažymėti grąžinta" : "Pažymėti apmokėta"}</button>`,
      );
      $("#paidForm input[name=paidAt]").focus();
      return;
    }
    if (action === "confirm-paid") {
      const form = $("#paidForm");
      if (!validateForm(form)) return;
      const result = await api(`/api/invoices/${encodeURIComponent(target.dataset.id)}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status: "paid", paidAt: form.elements.paidAt.value }),
      });
      closeModal();
      state.invoices = state.invoices.map((item) => (item.id === result.invoice.id ? result.invoice : item));
      render();
      toast(result.invoice.type === "credit" ? "Kreditinė sąskaita pažymėta kaip grąžinta" : "Sąskaita pažymėta kaip apmokėta");
      return;
    }
    if (action === "cancel-invoice") {
      const invoice = state.invoices.find((item) => item.id === target.dataset.id);
      if (!invoice) return;
      const question =
        preferences.language === "en"
          ? `Cancel ${invoice.number}? The number stays in the list marked “Cancelled”; the document can no longer be paid or changed.`
          : `Atšaukti ${invoice.number}? Numeris liks sąraše su būsena „Atšaukta“, dokumento nebebus galima apmokėti ar keisti.`;
      if (!window.confirm(question)) return;
      await api(`/api/invoices/${encodeURIComponent(invoice.id)}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status: "cancelled" }),
      });
      // Cancelling a VAT invoice can reopen its pro forma, so take the statuses from the server.
      await refreshInvoices();
      render();
      toast(`Sąskaita ${invoice.number} atšaukta`);
    }
  } catch (error) {
    toast(friendlyError(error), "error");
  }
});

document.addEventListener("input", (event) => {
  if (event.target.matches("input[name=company], input[name=clientName]")) {
    const input = event.target,
      start = input.selectionStart,
      end = input.selectionEnd;
    input.value = input.value.toLocaleUpperCase("lt-LT");
    input.setSelectionRange(start, end);
  }
});
$("#settingsButton").addEventListener("click", openSettings);
$("#topSettings").addEventListener("click", openSettings);
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") closeModal();
});

api("/api/workspace")
  .then((workspace) => {
    Object.assign(state, workspace);
    Object.assign(preferences, {
      language: workspace.settings.uiLanguage || preferences.language,
      theme: workspace.settings.uiTheme || preferences.theme,
    });
    savePreferences();
    if (!state.settings.onboardingCompleted) renderOnboarding(1);
    else {
      $(".app-shell").hidden = false;
      state.firstRunGuide = !localStorage.getItem("saskaitago.guideSeen");
      if (state.firstRunGuide) state.view = "help";
      render();
    }
  })
  .catch((error) => {
    toast(friendlyError(error), "error");
    $(".app-shell").hidden = false;
    $("#content").innerHTML =
      `<div class="table-card empty-state"><h3>Nepavyko atidaryti darbo vietos</h3><p>${esc(error.message)}</p></div>`;
  });
