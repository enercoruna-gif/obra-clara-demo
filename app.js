import {
  BUDGET_IVA_RATES, EJEMPLOS_FASES, addPhases, answerProposal, checked, clientUrl, connect, createJob, decideExtra, deleteJob, deletePhoto, getBusiness, getClient,
  getClientProposals, getJobActivity, proposeChange, signClientPhotos, withdrawProposal,
  hoy, returnUrl, saveBudget, saveBusiness, uploadLogo, uploadPhoto,
} from './supabase.js';
import { buildPresupuestoPdfDoc, loadJsPdf } from './presupuesto-pdf.js';
import { CONTACT_URL, CORREO_ACTIVO, DEMO_URL, IS_DEMO } from './config.js';
import { buildXlsx, hojasExportacion } from './exportar.js';
import { DEMO_TOKENS, resetDemo } from './demo-backend.js';

const query = new URLSearchParams(location.search);
const isClient = query.has('o');
const token = query.get('o');
const hideDemoKey = 'oc_hide_demo';
const lastTipoKey = 'oc_last_tipo';
function getShowDemo() {
  try { return localStorage.getItem(hideDemoKey) !== '1'; }
  catch { return true; }
}
function getLastTipo() {
  try { return localStorage.getItem(lastTipoKey); }
  catch { return null; }
}
function setLastTipo(value) {
  try { localStorage.setItem(lastTipoKey, value); }
  catch {}
}

const state = {
  sb: null, user: null, negocio: null, obras: [], client: null,
  route: 'hoy', obraId: null, detailId: null, budgetId: null, tab: 'obra',
  auth: 'login', email: '', loading: true, busy: false, error: '', message: '',
  fatal: false, modal: null, obraFilter: 'active', obraQuery: '', payFilter: 'all', budgetFilter: 'all', showDemo: getShowDemo(),
};

function parseRoute() {
  const [, route, id, budgetId] = location.hash.split('/');
  state.route = route || 'hoy';
  state.detailId = route === 'obra' ? id : null;
  state.budgetId = route === 'presupuesto' ? budgetId : null;
  if ((route === 'obra' || route === 'presupuesto') && visibleJobs().some(o => o.id === id)) state.obraId = id;
  state.tab = ['obra', 'extras', 'fotos', 'pagos', 'consulta', 'fase'].includes(id) ? id : 'obra';
  state.faseId = id === 'fase' ? budgetId : null;
}

function clearNotice() {
  state.undo = null;
  state.share = null;
  state.modal = null;
  state.error = '';
  state.message = '';
  if (state.flash) { Object.assign(state, state.flash); state.flash = null; }
}
function go(path) {
  if (location.hash === path) { clearNotice(); render(); }
  else location.hash = path;
}

window.addEventListener('hashchange', () => {
  window.scrollTo(0, 0);
  clearNotice();
  parseRoute();
  render();
  refreshOpenJob();
});
window.addEventListener('focus', refreshOpenJob);
document.addEventListener('visibilitychange', refreshOpenJob);

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[c]);
const amount = v => Number(v) || 0;
const eurFmt = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR', useGrouping: 'always' });
const eur = v => eurFmt.format(amount(v));
const shortDate = (s) => {
  if (!s) return 'Sin fecha';
  const date = new Date(s.length === 10 ? s + 'T12:00:00' : s);
  return Number.isNaN(date.getTime()) ? 'Sin fecha' : date.toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric' });
};
const dateTime = s => new Date(s).toLocaleString('es-ES', { dateStyle: 'short', timeStyle: 'short' });
const initials = name => String(name || '').trim().split(/\s+/).slice(0, 2).map(s => s[0] || '').join('').toUpperCase() || 'OC';
const safePhoto = (url) => {
  if (IS_DEMO && /^data:image\/(jpeg|png|webp);base64,/.test(url || '')) return url;
  try { return new URL(url).protocol === 'https:' ? url : ''; }
  catch { return ''; }
};
const waTel = (value) => {
  if (IS_DEMO) return '';
  const phone = String(value || '').replace(/\D/g, '');
  return phone.length === 9 ? '34' + phone : phone;
};
const waHref = (phone, text) => `https://wa.me/${waTel(phone)}?text=${encodeURIComponent(text)}`;
const waLink = (label, phone, text, cls = 'btn-ghost btn-sm') =>
  `<a class="btn ${cls} wa-link" href="${esc(waHref(phone, text))}" target="_blank" rel="noopener noreferrer">${I.chat} ${esc(label)}</a>`;
const firstName = o => String(o.cliente_nombre || '').trim().split(/\s+/)[0] || 'cliente';
const extraAsk = (o, e) => `Hola ${firstName(o)}, en tu obra ha surgido un extra: ${e.concepto}${e.motivo ? ` (${e.motivo})` : ''}. ` +
  `Importe: ${eur(e.importe)}. Antes de hacerlo necesito tu OK. Puedes aprobarlo o rechazarlo aquí:\n${clientUrl(o.token)}#/cliente/extras`;
const payAsk = (o, p) => `Hola ${firstName(o)}, te recuerdo el pago de «${p.concepto}»: ${eur(p.importe)}` +
  `${p.fecha_prevista ? `, previsto para el ${shortDate(p.fecha_prevista)}` : ''}. Tienes el detalle aquí:\n${clientUrl(o.token)}#/cliente/pagos\n¡Gracias!`;
const daysAgo = s => s ? Math.max(0, Math.floor((Date.now() - new Date(s.length === 10 ? s + 'T12:00:00' : s)) / 86400000)) : 0;
const agoText = n => n === 0 ? 'hoy' : n === 1 ? 'ayer' : `hace ${n} días`;
const cents = v => Math.round(amount(v) * 100) / 100;

function money(o) {
  const aceptados = (o.presupuestos || []).filter(p => p.estado === 'aceptado');
  const presupuesto = cents(aceptados.reduce((t, p) => t + budgetTotals(p).total, 0));
  const extras = approvedExtrasTotal(o.extras);
  const cobrado = cents(paymentTotal(o.pagos, true));
  const debe = aceptados.length ? Math.max(0, cents(presupuesto + extras - cobrado)) : cents(paymentTotal(o.pagos, false));
  return { aceptado: aceptados.length > 0, presupuesto, extras, cobrado, debe };
}
const totalOwed = () => cents(visibleJobs().reduce((t, o) => t + money(o).debe, 0));
const overdue = p => p.estado === 'pendiente' && p.fecha_prevista && p.fecha_prevista <= hoy();
const visibleJobs = () => state.obras.filter(o => state.showDemo || !o.es_demo);
const selected = () => visibleJobs().find(o => o.id === state.obraId);
const allExtras = () => visibleJobs().flatMap(o => o.extras);
const openProposals = o => (o?.propuestas || []).filter(p => p.estado === 'enviada');
const allPayments = () => visibleJobs().flatMap(o => o.pagos);
const budgetsFor = o => o?.presupuestos.map(p => ({ ...p, obra: o })) ?? [];
const current = o => o.fases.find(f => f.estado === 'en_curso');
const pct = o => o.fases.length ? Math.round(o.fases.filter(f => f.estado === 'hecha').length / o.fases.length * 100) : 0;
const photos = o => o.fases.flatMap(f => (f.fotos || []).map(p => ({ ...p, fase: f.nombre })));
const pendingExtra = e => e.estado === 'pendiente_aprobacion';
const sortExtrasPendingFirst = list => [...(list || [])].sort((a, b) => Number(pendingExtra(b)) - Number(pendingExtra(a)));
const approvedExtrasTotal = extras => extras.filter(e => e.estado === 'aprobado')
  .reduce((total, e) => total + Math.round(amount(e.importe) * 100), 0) / 100;
const paymentTotal = (payments, paid) => payments.filter(p => (p.estado === 'pagado') === paid)
  .reduce((sum, p) => sum + amount(p.importe), 0);

const I = {
  home: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 10.5L12 3l9 7.5V20a1 1 0 01-1 1H4a1 1 0 01-1-1V10.5z"/><path d="M9 21V12h6v9"/></svg>`,
  phases: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 6h16M4 12h10M4 18h14" stroke-linecap="round"/></svg>`,
  docs: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8l-6-6z"/><path d="M14 2v6h6M8 13h8M8 17h5" stroke-linecap="round"/></svg>`,
  extras: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 5v14M5 12h14" stroke-linecap="round"/></svg>`,
  pay: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20"/></svg>`,
  photo: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="12" cy="12" r="3"/></svg>`,
  chat: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M21 12a8 8 0 01-11.3 7.3L4 21l1.7-4.2A8 8 0 1121 12z"/></svg>`,
  back: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M15 18l-6-6 6-6" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  plus: `<svg width="16" height="16" viewBox="0 0 16 16" fill="none"><path d="M8 3v10M3 8h10" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`,
  today: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4M8 15l2.5 2.5L16 13" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  note: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 20h4L19 9l-4-4L4 16v4z" stroke-linejoin="round"/><path d="M13 7l4 4"/></svg>`,
  check: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M5 12l5 5L20 7" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  search: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5" stroke-linecap="round"/></svg>`,
  reset: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M3 12a9 9 0 103-6.7L3 8" stroke-linecap="round" stroke-linejoin="round"/><path d="M3 3v5h5" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  logout: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4M16 17l5-5-5-5M21 12H9" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  copy: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1"/></svg>`,
  eye: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>`,
};

const feedback = () => `<p class="login-error" id="operation-error" role="alert" ${state.error ? '' : 'hidden'}>${esc(state.error)}</p>`;
const empty = (title, text = '') => `<div class="empty"><strong>${title}</strong>${text}</div>`;
const input = (label, name, type = 'text', value = '', attrs = '') => `<div class="field"><label for="f-${name}">${label}</label>
  <input id="f-${name}" name="${name}" type="${type}" value="${esc(value)}" ${attrs}></div>`;
const textarea = (label, name, value = '') => `<div class="field"><label for="f-${name}">${label}</label><textarea id="f-${name}" name="${name}" rows="2">${esc(value)}</textarea></div>`;
const select = (label, name, options, value, attrs = '') => `<div class="field"><label for="f-${name}">${label}</label>
  <select id="f-${name}" name="${name}" ${attrs}>${options.map(([key, text]) => `<option value="${esc(key)}" ${key === value ? 'selected' : ''}>${esc(text)}</option>`).join('')}</select></div>`;
const button = (label, attrs, style = 'btn-ghost btn-sm') => `<button type="button" class="btn ${style}" ${attrs}>${label}</button>`;
const modalButton = (type, title, style) => button(`${I.plus} ${title}`, `data-modal="${type}"`, style);
const filterBar = (group, entries, active) => `<div class="filters">${entries.map(([key, label]) =>
  `<button type="button" class="filter ${key === active ? 'active' : ''}" aria-pressed="${key === active}" data-${group}-filter="${key}">${label}</button>`).join('')}</div>`;
const logo = (name, url) => {
  const src = safePhoto(url);
  return src ? `<div class="avatar avatar-img"><img src="${esc(src)}" alt=""></div>` : `<div class="avatar">${esc(initials(name))}</div>`;
};
const header = (title, sub = '', before = '', after = '') => `<header class="topbar">${before}<div class="topbar-title">
  <h1>${esc(title)}</h1>${sub ? `<p>${esc(sub)}</p>` : ''}</div>${after}</header>`;
const noJobs = () => empty('No hay obras', 'Pulsa «+ Obra» arriba para empezar.');
const stats = (entries, highlight = 1) => `<div class="stats">${entries.map(([label, value], i) => `<div class="stat ${i === highlight ? 'highlight' : ''}">
  <div class="stat-value">${esc(value)}</div><div class="stat-label">${label}</div></div>`).join('')}</div>`;
const progress = value => `<div class="progress-track"><div class="progress-fill" style="width:${value}%"></div></div>`;
const row = (title, sub, value, status, cls = '') => `<div class="row"><div><div class="row-title">${esc(title)}</div>
  <div class="row-sub">${esc(sub)}</div></div><div class="row-end"><div class="row-amount">${esc(value)}</div>
  <div class="status ${cls}">${esc(status)}</div></div></div>`;

function approvedExtrasCard(extras) {
  const total = approvedExtrasTotal(extras);
  if (total <= 0) return '';
  const formatted = total.toLocaleString('es-ES', {
    style: 'currency', currency: 'EUR', useGrouping: 'always', minimumFractionDigits: Number.isInteger(total) ? 0 : 2,
  });
  return `<div class="card approved-extras"><span class="approved-extras-label">${I.check} Extras aprobados</span><strong>${esc(formatted)}</strong></div>`;
}

function viewLogin() {
  const recovery = state.auth === 'recovery';
  const forgot = state.auth === 'forgot';
  const title = recovery ? 'Guardar nueva contraseña' : forgot ? 'Enviar enlace de recuperación' : 'Entrar al panel';
  return `<div class="login-wrap"><div class="login-brand"><div class="login-logo">O<span>/</span>C</div><h1>Obra <span class="brand-slash">/</span> Clara</h1><p>Seguimiento visual de reformas</p></div>
    <div class="login-card">${feedback()}${state.message ? `<p class="login-message" role="status">${esc(state.message)}</p>` : ''}
      <form id="auth-form">
        ${recovery ? '' : input('Correo electrónico', 'email', 'email', state.email, 'autocomplete="username" required')}
        ${forgot ? '' : input(recovery ? 'Nueva contraseña' : 'Contraseña', 'password', 'password', '', `autocomplete="${recovery ? 'new-password' : 'current-password'}" minlength="6" required`)}
        <button class="btn btn-dark btn-block" type="submit">${title}</button>
      </form>
      ${recovery ? '' : `<div class="demo-hint">${state.auth === 'login' ?
        (CORREO_ACTIVO ? '<button type="button" data-auth="forgot">¿Olvidaste tu contraseña?</button>'
          : '<p class="row-sub">¿Olvidaste tu contraseña? Pídenos una nueva y te la enviamos.</p>') :
        '<button type="button" data-auth="login">Volver a entrar</button>'}</div>
        <p class="row-sub login-note">Las cuentas las crea Obra Clara. ¿Aún no tienes una?</p>
        <a class="btn btn-lima btn-block btn-sm share-link" href="${esc(CONTACT_URL)}" target="_blank" rel="noopener noreferrer">Solicitar prueba</a>
        <a class="btn btn-ghost btn-block btn-sm share-link" href="${esc(DEMO_URL)}" target="_blank" rel="noopener noreferrer">Ver la demo</a>`}
    </div></div>`;
}

function nav(active, links) {
  return `<nav class="bottom-nav" aria-label="Principal">${links.map(([key, label, icon, href, badge]) =>
    `<a class="nav-item ${active === key ? 'active' : ''}" ${active === key ? 'aria-current="page"' : ''} href="${esc(href)}">
      ${I[icon]}<span>${label}</span>${badge ? `<span class="nav-badge">${badge}</span>` : ''}</a>`).join('')}</nav>`;
}

function companyNav(active) {
  return nav(active, [
    ['hoy', 'Hoy', 'today', '#/hoy', todayTasks().length], ['obras', 'Obras', 'home', '#/obras'],
    ['cobros', 'Cobros', 'pay', '#/cobros', allPayments().filter(overdue).length],
    ['presupuestos', 'Presupuestos', 'docs', '#/presupuestos'],
  ]);
}
function companyPage(active, top, content) {
  const notice = !state.modal && state.message ? `<p class="login-message notice-row" role="status"><span>${esc(state.message)}</span>
    ${state.undo ? button('Deshacer', 'id="undo-phase"', 'btn-ghost btn-sm') : ''}</p>
    ${state.share ? waLink(state.share.label, state.share.phone, state.share.text, 'btn-lima btn-block notice-share') : ''}` : '';
  const queue = state.queued ? `<div class="queue-bar" role="status"><span>${state.queued === 1 ? '1 foto espera' : state.queued + ' fotos esperan'} cobertura para subirse.</span>
    ${button('Reintentar', 'data-flush-photos', 'btn-ghost btn-sm')}</div>` : '';
  return `<div class="app-shell">${top}${trialBanner()}${queue}<main class="page">${state.modal ? '' : feedback()}${notice}${content}</main>${companyNav(active)}${renderModal()}</div>`;
}

const canWrite = () => IS_DEMO || state.acceso?.puede_escribir !== false;
const longDate = s => new Date(s).toLocaleDateString('es-ES', { day: 'numeric', month: 'long' });
const trialKey = (a, dias) => `${a.prueba_fin}|${dias <= 3 ? 'final' : 'info'}`;
function trialHidden() { try { return localStorage.getItem('oc_trial_hidden'); } catch { return null; } }
function trialBanner() {
  const a = state.acceso;
  if (IS_DEMO || !a || a.estado === 'activo') return '';
  const contratar = `<a href="${esc(CONTACT_URL)}" target="_blank" rel="noopener noreferrer">Contratar</a>`;
  if (a.estado === 'pendiente') return `<div class="trial-bar trial-wait">Tu cuenta está pendiente de activación. Te avisaremos en cuanto esté lista.</div>`;
  if (a.estado === 'prueba' && a.puede_escribir) {
    const dias = Math.max(1, Math.ceil((new Date(a.prueba_fin) - Date.now()) / 86400000));
    if (trialHidden() === trialKey(a, dias)) return '';
    return `<div class="trial-bar ${dias <= 3 ? 'trial-soon' : ''}"><span>Prueba gratuita: ${dias === 1 ? 'queda 1 día' : `quedan ${dias} días`}
      (hasta el ${esc(longDate(a.prueba_fin))}). ${contratar}</span>
      <button type="button" class="trial-close" data-hide-trial aria-label="Cerrar aviso">×</button></div>`;
  }
  if (a.puede_leer) return `<div class="trial-bar trial-over">Tu prueba terminó el ${esc(longDate(a.prueba_fin))}. Hasta el ${esc(longDate(a.gracia_fin))}
    puedes consultar y <a href="#/exportar">exportar tus datos</a>, y tus clientes siguen viendo sus obras. Para seguir trabajando: ${contratar}</div>`;
  return `<div class="trial-bar trial-over">Tu acceso ha terminado. Escríbenos para contratar o para pedir una copia de tus datos. ${contratar}</div>`;
}

function jobPicker() {
  const jobs = visibleJobs();
  return jobs.length ? select('Obra seleccionada', 'obra', jobs.map(o => [o.id, o.nombre]), state.obraId) : '';
}

const companyLogo = () => `<a href="#/empresa" aria-label="Mis datos">${logo(state.negocio.nombre, state.negocio.logo_url)}</a>`;
const topAction = () => IS_DEMO ? `<button type="button" class="icon-btn icon-btn-subtle" id="btn-reset-demo" aria-label="Reiniciar demo" title="Reiniciar demo">${I.reset}</button>`
  : `<button type="button" class="icon-btn icon-btn-subtle" id="btn-logout" aria-label="Salir" title="Cerrar sesión">${I.logout}</button>`;
const topActionsWithNew = () => `<div class="top-actions">${button(`${I.plus} Obra`, 'data-modal="obra"', 'btn-lima top-new')}${topAction()}</div>`;

function viewObras() {
  const jobs = visibleJobs();
  const active = jobs.filter(o => pct(o) < 100);
  const pendingJobs = jobs.filter(o => o.extras.some(pendingExtra));
  const doneJobs = jobs.filter(o => pct(o) === 100);
  const pendingCount = allExtras().filter(pendingExtra).length;
  const q = state.obraQuery.trim().toLowerCase();
  const byFilter = state.obraFilter === 'pending' ? pendingJobs : state.obraFilter === 'done' ? doneJobs : active;
  const list = q ? jobs.filter(o => [o.nombre, o.cliente_nombre, o.direccion].filter(Boolean).join(' ').toLowerCase().includes(q)) : byFilter;
  const cards = list.map(obraCard).join('');
  return companyPage('obras', header('Obras', state.negocio.nombre, companyLogo(), topActionsWithNew()),
    stats([['En marcha', active.length], ['Falta su OK', pendingCount], ['Pendiente', eur(totalOwed())]], pendingCount > 0 ? 1 : 2) +
    (jobs.length > 1 ? `<div class="search-bar">${I.search}<input type="search" id="obra-search" value="${esc(state.obraQuery)}" placeholder="Buscar obra, cliente o dirección…" aria-label="Buscar obra">${state.obraQuery ? '<button type="button" class="search-clear" id="clear-obra-search" aria-label="Limpiar búsqueda">×</button>' : ''}</div>` : '') +
    (state.obras.some(o => o.es_demo) ? button(state.showDemo ? 'Ocultar obra demo' : 'Mostrar obra demo', 'data-toggle-demo') : '') +
    (q ? `<div class="section-label">Resultados (${list.length})</div>` : filterBar('obra', [
      ['active', `En marcha · ${active.length}`],
      ['pending', `Falta su OK · ${pendingJobs.length}`],
      ['done', `Terminadas · ${doneJobs.length}`],
    ], state.obraFilter)) +
    (cards || empty(q ? 'Sin coincidencias' : 'No hay obras en este estado', q ? 'Prueba con otro nombre de cliente o dirección.' : '')) +
    `<details class="more-fields job-more"><summary>Ajustes, logo y Excel</summary>
      <a class="btn btn-ghost btn-block btn-sm" href="#/empresa">Mis datos: logo y contacto</a>
      <a class="btn btn-ghost btn-block btn-sm keep" href="#/exportar">Descargar Excel (para la gestoría)</a>
      ${IS_DEMO ? '' : button('Cambiar contraseña', 'data-modal="password"', 'btn-ghost btn-block btn-sm')}
    </details>`);
}

function obraHealth(o) {
  if (o.pagos.some(overdue)) return { label: 'Cobro vencido', cls: 'health-bad' };
  if (o.extras.some(pendingExtra)) return { label: 'Espera OK', cls: 'health-warn' };
  if (openProposals(o).length) return { label: 'Petición nueva', cls: 'health-warn' };
  if (o.fases.length && pct(o) === 100) return { label: money(o).debe > 0 ? 'Pendiente cierre' : 'Entregada', cls: money(o).debe > 0 ? 'health-warn' : 'health-ok' };
  if (o.fases.length && daysAgo(lastActivity(o)) >= 7) return { label: 'Sin novedades', cls: 'health-warn' };
  return { label: 'Al día', cls: 'health-ok' };
}

function obraCard(o) {
  const count = o.extras.filter(pendingExtra).length;
  const next = o.pagos.find(p => p.estado === 'pendiente');
  const health = obraHealth(o);
  return `<a class="obra-card card-press" href="#/obra/${esc(o.id)}"><div class="obra-head"><div><div class="obra-name">${esc(o.nombre)}</div>
    <div class="obra-meta">${esc(o.cliente_nombre)} <span class="health-pill ${health.cls}"><span class="health-dot" aria-hidden="true"></span>${esc(health.label)}</span></div></div><span class="pct-pill">${pct(o)}%</span></div>${progress(pct(o))}
    <div class="obra-foot"><span>Ahora: ${esc(current(o)?.nombre || (pct(o) === 100 ? 'Terminada' : '—'))}</span><span>Próx. cobro: ${next ? eur(next.importe) : '—'}</span></div>
    ${count || openProposals(o).length ? `<div class="chips">${count ? `<span class="chip chip-lima">${count} ${count === 1 ? 'extra espera su OK' : 'extras esperan su OK'}</span>` : ''}
      ${openProposals(o).length ? `<span class="chip chip-proposal">${openProposals(o).length} ${openProposals(o).length === 1 ? 'petición del cliente' : 'peticiones del cliente'}</span>` : ''}</div>` : ''}</a>`;
}

// Pantalla «Hoy»: lo que hay que hacer hoy para cobrar y tener al cliente informado.
const lastActivity = o => [o.created_at, ...(o.diario || []).map(d => d.created_at),
  ...o.fases.flatMap(f => [f.fecha, ...(f.fotos || []).map(x => x.created_at)])].filter(Boolean).sort().at(-1);
const budgetAsk = (o, p) => `Hola ${firstName(o)}, ¿pudiste ver el presupuesto ${p.numero} de ${o.nombre}? ` +
  `Si tienes alguna duda o quieres cambiar algo, te lo ajusto. ¡Gracias!`;
function todayTasks() {
  const tasks = [];
  for (const o of visibleJobs()) {
    for (const p of o.pagos.filter(overdue)) {
      const n = daysAgo(p.fecha_prevista);
      tasks.push({ order: 0, age: n, html: `<div class="card task task-money"><div class="task-kind">Cobro vencido</div>
        <div class="row-title">${esc(firstName(o))} te debe ${esc(eur(p.importe))}</div>
        <div class="row-sub">«${esc(p.concepto)}» · ${esc(o.nombre)} · ${n ? `vencido ${agoText(n)}` : 'vence hoy'}</div>
        <div class="btn-row">${waLink('Reclamar', o.cliente_telefono, payAsk(o, p), 'btn-lima btn-sm')}
          ${button(`${I.check} Cobrado`, `data-pay="${esc(p.id)}" data-obra="${esc(o.id)}"`, 'btn-ghost btn-sm')}</div></div>` });
    }
    for (const e of o.extras.filter(pendingExtra)) {
      const n = daysAgo(e.created_at);
      tasks.push({ order: 1, age: n, html: `<div class="card task"><div class="task-kind">Extra sin respuesta</div>
        <div class="row-title">${esc(firstName(o))} no ha dado el OK a «${esc(e.concepto)}»</div>
        <div class="row-sub">${esc(eur(e.importe))} · ${esc(o.nombre)} · apuntado ${agoText(n)}</div>
        <div class="btn-row">${waLink('Recordárselo', o.cliente_telefono, extraAsk(o, e), 'btn-lima btn-sm')}
          <a class="btn btn-ghost btn-sm" href="#/obra/${esc(o.id)}">Ver obra</a></div></div>` });
    }
    for (const p of openProposals(o)) {
      tasks.push({ order: 2, age: daysAgo(p.created_at), html: `<div class="card task"><div class="task-kind">Petición del cliente</div>
        <div class="row-title">${esc(firstName(o))}: «${esc(p.texto)}»</div><div class="row-sub">${esc(o.nombre)} · ${agoText(daysAgo(p.created_at))}</div>
        <div class="btn-row"><a class="btn btn-lima btn-sm" href="#/obra/${esc(o.id)}">Contestar</a></div></div>` });
    }
    for (const p of (o.presupuestos || []).filter(p => p.estado !== 'aceptado' && daysAgo(p.created_at) >= 5)) {
      const n = daysAgo(p.created_at);
      tasks.push({ order: 3, age: n, html: `<div class="card task"><div class="task-kind">Presupuesto sin aceptar</div>
        <div class="row-title">${esc(p.numero)} a ${esc(firstName(o))}: ${esc(eur(budgetTotals(p).total))}</div>
        <div class="row-sub">${esc(o.nombre)} · hecho ${agoText(n)}</div>
        <div class="btn-row">${waLink('Preguntarle', o.cliente_telefono, budgetAsk(o, p), 'btn-lima btn-sm')}
          <a class="btn btn-ghost btn-sm" href="${esc(budgetPath(o.id, p.id))}">Ver</a></div></div>` });
    }
    const quiet = daysAgo(lastActivity(o));
    if (o.fases.length && pct(o) < 100 && quiet >= 7) {
      tasks.push({ order: 4, age: quiet, html: `<div class="card task"><div class="task-kind">Sin novedades</div>
        <div class="row-title">${esc(firstName(o))} no sabe nada de su obra desde ${agoText(quiet)}</div>
        <div class="row-sub">${esc(o.nombre)}</div>
        <div class="btn-row"><a class="btn btn-lima btn-sm" href="#/obra/${esc(o.id)}">Contar cómo va</a></div></div>` });
    }
  }
  return tasks.sort((a, b) => a.order - b.order || b.age - a.age);
}
function todayLabel() {
  const s = new Date().toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'short' });
  return s.charAt(0).toUpperCase() + s.slice(1);
}
function viewHoy() {
  const jobs = visibleJobs();
  const tasks = todayTasks();
  const active = jobs.filter(o => pct(o) < 100);
  const allPay = allPayments();
  const latePayments = allPay.filter(overdue);
  const lateSum = cents(paymentTotal(latePayments, false));
  const collected = paymentTotal(allPay, true);
  const pendingExtras = allExtras().filter(pendingExtra);
  const pendingExtrasSum = cents(pendingExtras.reduce((t, e) => t + amount(e.importe), 0));
  const pulseParts = [
    lateSum > 0 ? `${eur(lateSum)} vencido` : '',
    pendingExtrasSum > 0 ? `${eur(pendingExtrasSum)} esperando OK` : '',
  ].filter(Boolean);
  return companyPage('hoy', header(state.negocio.nombre, todayLabel(), companyLogo(), jobs.length ? topAction() : topActionsWithNew()), `
    <section class="card hero-card" aria-label="Resumen económico">
      <div class="hero-top">
        <div class="hero-label-wrap">
          <span class="hero-eyebrow">Pendiente de cobro</span>
          <span class="hero-pill ${latePayments.length ? 'hero-pill-bad' : 'hero-pill-ok'}">${latePayments.length ? `${latePayments.length} ${latePayments.length === 1 ? 'vencido' : 'vencidos'}` : 'Al día'}</span>
        </div>
        <a class="hero-link" href="#/cobros">Cobros ›</a>
      </div>
      <div class="hero-amount">${esc(eur(totalOwed()))}</div>
      ${pulseParts.length ? `<div class="hero-pulse">${esc(pulseParts.join(' · '))}</div>` : ''}
      <div class="hero-kpis">
        <div class="hero-kpi">
          <span class="hero-kpi-label">Cobrado</span>
          <span class="hero-kpi-value">${esc(eur(collected))}</span>
        </div>
        <div class="hero-kpi">
          <span class="hero-kpi-label">Extras sin OK</span>
          <span class="hero-kpi-value">${pendingExtras.length ? `${pendingExtras.length} · ${esc(eur(pendingExtrasSum))}` : 'Ninguno'}</span>
        </div>
      </div>
    </section>
    ${jobs.length ? `<div class="quick-strip" role="group" aria-label="Acciones rápidas">
      ${button(`${I.extras}<span>Extra</span>`, 'data-modal="extra-global"', 'quick-pill quick-pill-accent')}
      ${button(`${I.pay}<span>Cobro</span>`, 'data-modal="pago-global"', 'quick-pill')}
      ${button(`${I.plus}<span>Obra</span>`, 'data-modal="obra"', 'quick-pill')}
    </div>` : ''}
    <div class="section-head"><div class="section-label">${tasks.length ? 'Prioridad hoy' : 'Hoy'}</div>${tasks.length ? `<span class="section-count">${tasks.length}</span>` : ''}</div>
    ${tasks.map(t => t.html).join('') || empty('Todo al día. Buen trabajo.', 'Cuando haya un cobro vencido, un extra sin OK o un cliente sin noticias, saldrá aquí.')}
    <div class="section-head"><div class="section-label">Obras en marcha</div>${active.length ? `<span class="section-count">${active.length}</span>` : ''}</div>
    ${active.map(obraCard).join('') || empty('No tienes obras en marcha', 'Pulsa «+ Obra» arriba para abrir una.')}`);
}

const BUSINESS_LIMITS = { nombre: 80, telefono: 20, horario: 80, direccion: 120, texto_bienvenida: 300, maps_url: 300 };
function viewExportar() {
  const back = `<a class="icon-btn" href="#/obras" aria-label="Volver">${I.back}</a>`;
  const preset = location.hash.split('/')[2] || 'todo';
  const options = [['todo', 'Todas las obras'], ...state.obras.map(o => [o.id, o.nombre])];
  return companyPage('obras', header('Descargar Excel', 'Para tu gestoría o tus hojas de cálculo', back), `
    <form id="exportar-form" class="card export-form">
      ${select('Qué exportar', 'alcance', options, options.some(([k]) => k === preset) ? preset : 'todo')}
      <button class="btn btn-lima btn-block keep" type="submit">Descargar Excel</button>
    </form>
    <div class="card"><div class="row-title">Qué incluye</div>
      <ul class="export-list">
        <li><b>Obras</b>: cliente, teléfono, dirección, fechas, progreso, presupuesto aceptado, extras, cobrado y pendiente.</li>
        <li><b>Pasos de obra</b>: estado, fecha y descripción.</li>
        <li><b>Presupuestos</b> y <b>partidas y materiales</b>: cantidades, precios, IVA, IRPF y totales.</li>
        <li><b>Extras</b>, con la fecha y hora en que el cliente los aprobó o rechazó.</li>
        <li><b>Cobros</b>, <b>novedades de obra</b>, <b>peticiones del cliente</b> y la lista de <b>fotos</b>.</li>
      </ul>
      <p class="row-sub">Se abre con Excel, Numbers o Google Sheets. Las fotos no van dentro del archivo.</p></div>`);
}

async function exportExcel(form, trigger) {
  const alcance = String(new FormData(form).get('alcance') || 'todo');
  const obras = alcance === 'todo' ? state.obras : state.obras.filter(o => o.id === alcance);
  const ok = await action(trigger, async () => {
    if (!obras.length) throw new Error('No hay obras que exportar.');
    const blob = buildXlsx(hojasExportacion(state.negocio, obras, { clientUrl }));
    const slug = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase().slice(0, 40);
    const name = `obra-clara-${slug(alcance === 'todo' ? state.negocio.nombre : obras[0].nombre) || 'datos'}-${hoy()}.xlsx`;
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.download = name;
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  });
  if (ok) { state.message = 'Excel generado. Si no se abre solo, búscalo en Descargas.'; render(); }
}

function viewEmpresa() {
  const n = state.negocio;
  const back = `<a class="icon-btn" href="#/obras" aria-label="Volver">${I.back}</a>`;
  const field = (label, name, type = 'text', attrs = '') => input(label, name, type, n[name] || '', `maxlength="${BUSINESS_LIMITS[name]}" ${attrs}`);
  const preview = `<div class="card business-preview"><div class="row-sub">Así lo ve tu cliente</div>
    <div class="business-preview-head">${logo(n.nombre, n.logo_url)}<div><div class="row-title">${esc(n.nombre)}</div><div class="row-sub">Seguimiento de obra</div></div></div>
    ${n.texto_bienvenida ? `<p class="business-welcome">${esc(n.texto_bienvenida)}</p>` : ''}</div>`;
  return companyPage('obras', header('Mis datos', 'Lo que ven tus clientes en su página', back), preview + `
    <form id="empresa-form" class="card">
      ${field('Nombre de la empresa', 'nombre', 'text', 'required')}
      <div class="field"><label for="f-logo">Logo (JPG, PNG o WebP, máx. 1 MB)</label><input id="f-logo" name="logo" type="file" accept="image/jpeg,image/png,image/webp"></div>
      ${n.logo_url ? `<label class="check-row"><input type="checkbox" name="quitar_logo"> Quitar el logo actual</label>` : ''}
      ${field('Teléfono de WhatsApp', 'telefono', 'tel', 'placeholder="600 000 000"')}
      ${field('Horario de atención', 'horario')}
      ${field('Dirección', 'direccion')}
      ${field('Enlace para reseñas de Google', 'maps_url', 'url', 'placeholder="https://g.page/r/…" inputmode="url"')}
      <p class="row-sub">Opcional. Se lo mando a tu cliente al entregar la obra para pedirle una reseña.</p>
      <div class="field"><label for="f-texto_bienvenida">Mensaje de bienvenida para tus clientes</label>
        <textarea id="f-texto_bienvenida" name="texto_bienvenida" rows="3" maxlength="${BUSINESS_LIMITS.texto_bienvenida}">${esc(n.texto_bienvenida || '')}</textarea></div>
      <button class="btn btn-lima btn-block" type="submit">Guardar</button>
    </form>
    <div class="section-label">Pasos tipo de obra</div>
    <p class="row-sub templates-hint">Tus maneras de trabajar. Al crear una obra eliges los que tocan y los ajustas.</p>
    ${(state.plantillas || []).map(p => `<div class="card template-card"><div class="row"><div><div class="row-title">${esc(p.nombre)}</div>
      <div class="row-sub">${p.fases.length} pasos · ${esc(p.fases.join(' · '))}</div></div></div>
      ${button('Borrar', `data-del-plantilla="${esc(p.id)}"`, 'btn-ghost btn-sm')}</div>`).join('') ||
      empty('Aún no tienes pasos tipo propios', 'Crea unos desde cero o guarda los de una obra.')}
    ${modalButton('nueva-plantilla', 'Nuevos pasos tipo', 'btn-ghost btn-block')}`);
}

async function saveEmpresa(form, trigger) {
  const f = new FormData(form);
  const fields = Object.fromEntries(Object.keys(BUSINESS_LIMITS).map(k => [k, String(f.get(k) || '').trim()]));
  const file = f.get('logo');
  const ok = await action(trigger, async () => {
    if (!fields.nombre) throw new Error('Escribe el nombre de la empresa.');
    for (const [k, max] of Object.entries(BUSINESS_LIMITS)) if (fields[k].length > max) throw new Error('Hay un campo demasiado largo.');
    if (fields.telefono && !/^\+?[\d\s]{9,20}$/.test(fields.telefono)) throw new Error('Escribe el teléfono solo con números, por ejemplo 600 000 000.');
    if (fields.maps_url && !/^https:\/\/\S+$/.test(fields.maps_url)) throw new Error('El enlace de reseñas debe empezar por https://');
    if (file && file.size) fields.logo_url = await uploadLogo(state.sb, state.negocio.id, file);
    else if (f.get('quitar_logo')) fields.logo_url = null;
    state.negocio = await saveBusiness(state.sb, state.negocio.id, fields);
  });
  if (ok) { state.message = 'Datos guardados. Tus clientes ya los ven en su enlace.'; render(); window.scrollTo(0, 0); }
}

function extraRow(e, details, company = false) {
  const status = { pendiente_aprobacion: company ? 'Falta su OK' : 'Pendiente de tu OK', aprobado: 'Aprobado', rechazado: 'Rechazado' }[e.estado];
  return row(e.concepto, [details, e.decidido_en && dateTime(e.decidido_en)].filter(Boolean).join(' · '), '+ ' + eur(e.importe),
    status, pendingExtra(e) ? 'status-wait' : e.estado === 'rechazado' ? 'status-bad' : 'status-ok');
}
function payRow(p, company = false) {
  const paid = p.estado === 'pagado';
  const late = company && overdue(p);
  return row(p.concepto, (paid ? 'Fecha: ' : 'Previsto: ') + shortDate(p.fecha_prevista), eur(p.importe),
    paid ? (company ? 'Cobrado' : 'Pagado') : late ? 'Vencido' : 'Pendiente', paid ? 'status-ok' : late ? 'status-bad' : 'status-wait');
}
function payCard(o, p, showJob = false) {
  const paid = p.estado === 'pagado';
  return `<div class="pay-item">${showJob ? `<p class="row-sub">${esc(o.nombre)}</p>` : ''}${payRow(p, true)}
    <div class="btn-row">${button(paid ? 'No cobrado' : `${I.check} Cobrado`, `data-pay="${esc(p.id)}" data-obra="${esc(o.id)}"`, paid ? 'btn-ghost btn-sm' : 'btn-dark btn-sm')}
      ${!paid && overdue(p) ? waLink('Reclamar', o.cliente_telefono, payAsk(o, p)) : ''}</div></div>`;
}
function extraCard(o, e) {
  return `<div class="extra-item">${extraRow(e, e.motivo, true)}
    ${pendingExtra(e) ? `<div class="btn-row">${waLink('Pedir el OK por WhatsApp', o.cliente_telefono, extraAsk(o, e), 'btn-lima btn-sm')}</div>` : ''}</div>`;
}

function jobPhotosSection(o) {
  const list = photos(o).sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
  if (!list.length) return '';
  return `<div class="section-label">Fotos de la obra (${list.length})</div>
    <div class="card"><div class="job-photos-grid">${list.map(p => {
      const url = safePhoto(p.image_url);
      return `<button type="button" class="job-photo-thumb" data-view-photo="${esc(p.id)}" aria-label="Ver foto de ${esc(p.fase)}">
        ${url ? `<img src="${esc(url)}" alt="${esc(p.pie || p.fase)}" loading="lazy">` : ''}
        <span class="job-photo-label">${esc(p.fase)}</span></button>`;
    }).join('')}</div></div>`;
}

function deliveryBadge(dateStr, finished = false) {
  if (!dateStr || finished) return null;
  const target = new Date(dateStr.length === 10 ? dateStr + 'T12:00:00' : dateStr);
  if (Number.isNaN(target.getTime())) return null;
  const now = new Date();
  const todayMid = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12);
  const diff = Math.round((target - todayMid) / 86400000);
  if (diff < 0) return { text: `Retraso ${Math.abs(diff)} ${Math.abs(diff) === 1 ? 'día' : 'días'}`, cls: 'bad' };
  if (diff === 0) return { text: 'Entrega hoy', cls: 'warn' };
  if (diff <= 5) return { text: `Faltan ${diff} ${diff === 1 ? 'día' : 'días'}`, cls: 'warn' };
  return { text: `Faltan ${diff} días`, cls: 'neutral' };
}

function viewObra() {
  const o = visibleJobs().find(item => item.id === state.detailId);
  const back = `<a class="icon-btn" href="#/obras" aria-label="Volver">${I.back}</a>`;
  if (!o) return companyPage('obras', header('Obra', '', back), empty('Obra no encontrada'));
  const count = o.extras.filter(pendingExtra).length;
  const link = o.token ? clientUrl(o.token) : '';
  const phase = current(o);
  const next = phase && o.fases.find(f => f.estado === 'pendiente' && f.orden > phase.orden);
  const done = o.fases.filter(f => f.estado === 'hecha').length;
  const sortedExtras = sortExtrasPendingFirst(o.extras);
  const m = money(o);
  const progressPct = pct(o);
  const isFinished = o.fases.length > 0 && progressPct === 100;
  const eta = deliveryBadge(o.fecha_fin_prevista, isFinished);
  const eyebrow = o.fases.length
    ? (isFinished ? 'Obra terminada' : phase ? `Paso ${done + 1} de ${o.fases.length} · En curso` : `${done} de ${o.fases.length} pasos`)
    : 'Sin pasos definidos';
  const orderedFases = [...o.fases].sort((a, b) => a.orden - b.orden);
  return companyPage('obras', header(o.nombre, [o.cliente_nombre, o.direccion].filter(Boolean).join(' · '), back), `
    <section class="card job-hero" aria-label="Resumen de obra">
      <div class="job-hero-top">
        <div class="job-hero-meta">
          <div class="hero-label-wrap">
            <span class="hero-eyebrow">${esc(eyebrow)}</span>
            ${eta ? `<span class="hero-pill hero-pill-${eta.cls}">${esc(eta.text)}</span>` : ''}
          </div>
          <div class="job-hero-phase">${esc(phase?.nombre || (isFinished ? 'Lista para entregar' : 'Sin paso activo'))}</div>
        </div>
        ${o.fases.length ? `<div class="job-hero-pct">${progressPct}%</div>` : ''}
      </div>
      ${orderedFases.length ? `<div class="job-hero-segments" aria-hidden="true">${orderedFases.map(f =>
        `<span class="job-seg ${f.estado === 'hecha' ? 'is-done' : f === phase ? 'is-current' : ''}"></span>`).join('')}</div>` : ''}
      <div class="hero-kpis">
        <div class="hero-kpi">
          <span class="hero-kpi-label">Pendiente</span>
          <span class="hero-kpi-value">${esc(eur(m.debe))}</span>
        </div>
        <div class="hero-kpi">
          <span class="hero-kpi-label">Cobrado</span>
          <span class="hero-kpi-value">${esc(eur(m.cobrado))}</span>
        </div>
      </div>
      ${link ? `<div class="client-bar job-hero-actions">
        ${button(`${I.chat} Parte WhatsApp`, 'data-modal="parte"', 'btn-lima btn-sm keep wa-link')}
        <a class="btn btn-dark-ghost btn-sm" href="${esc(link)}" ${IS_DEMO ? '' : 'target="_blank" rel="noopener noreferrer"'}>${I.eye} Ver</a>
        ${button(I.copy, 'id="copy-client" aria-label="Copiar enlace" title="Copiar enlace"', 'btn-dark-ghost btn-sm btn-icon-only')}
      </div>` : ''}
    </section>
    ${isFinished && link ? `<div class="card handover"><div class="row-title">Obra terminada</div>
      <p class="row-sub">Mándale a ${esc(firstName(o))} el resumen, ${m.debe ? 'el último cobro ' : ''}y pídele una reseña.</p>
      ${waLink('Entregar obra por WhatsApp', o.cliente_telefono, handoverText(o), 'btn-lima btn-block')}</div>` : ''}
    <div class="action-grid" role="group" aria-label="Acciones de obra">
      <label class="action-tile quick-photo"><span class="tile-ico">${I.photo}</span><span>Foto</span><input type="file" id="quick-photo" accept="image/*" multiple hidden></label>
      ${button(`<span class="tile-ico">${I.extras}</span><span>Extra</span>`, 'data-modal="extra"', 'action-tile')}
      ${button(`<span class="tile-ico">${I.pay}</span><span>Cobro</span>`, 'data-modal="pago"', 'action-tile')}
      ${button(`<span class="tile-ico">${I.note}</span><span>Diario</span>`, 'data-focus-diary', 'action-tile diary-tile')}
    </div>
    ${o.fases.length > 1 ? `<div class="quick-phase"><label for="quick-phase">Las fotos van a</label>
      <select id="quick-phase">${o.fases.map(f => `<option value="${esc(f.id)}" ${f.id === photoPhase(o)?.id ? 'selected' : ''}>${esc(f.nombre)}${f.estado === 'en_curso' ? ' (en curso)' : f.estado === 'hecha' ? ' (terminada)' : ''}</option>`).join('')}</select></div>` : ''}
    ${count ? `<div class="attention"><div class="attention-title">Falta el OK del cliente</div><p>${count} ${count === 1 ? 'extra espera' : 'extras esperan'} su respuesta. Mándaselo por WhatsApp abajo.</p></div>` : ''}
    ${o.fases.length ? `<div class="card phase-action-card"><div class="obra-head"><div><div class="row-sub">Entrega prevista: ${esc(shortDate(o.fecha_fin_prevista))}</div>
      <div class="row-title">${phase ? `En curso: ${esc(phase.nombre)}` : (progressPct === 100 ? 'Todos los pasos terminados' : 'Sin paso en curso')}</div></div>
      <a class="hero-inline-link" href="#/fases">Pasos ›</a></div>
      ${phase ? button(`${I.check} Terminado${next ? ` → ${esc(next.nombre)}` : ''}`, `data-phase-state="hecha" data-id="${esc(phase.id)}"`, 'btn-dark btn-block phase-done') : ''}</div>` : ''}
    ${moneyCard(o)}
    ${proposalsSection(o)}
    <div class="section-head"><div class="section-label">Extras</div>${sortedExtras.length ? `<span class="section-count">${sortedExtras.length}</span>` : ''}</div>
    <div class="card">${sortedExtras.map(e => extraCard(o, e)).join('') || empty('Sin extras', 'Si sale algo fuera de presupuesto, apúntalo con «Extra» antes de hacerlo.')}</div>
    ${jobPhotosSection(o)}
    <div class="section-head"><div class="section-label">Cobros</div>${o.pagos.length ? `<span class="section-count">${o.pagos.length}</span>` : ''}</div>
    <div class="card">${o.pagos.map(p => payCard(o, p)).join('') || empty('Sin cobros', 'Apunta las señales y entregas con «Cobro».')}</div>
    ${diaryBox(o)}
    ${o.fases.length ? '' : noPhases()}
    <details class="more-fields job-more"><summary>Más opciones (presupuestos, Excel, borrar)</summary>
      <a class="btn btn-ghost btn-block btn-sm" href="#/presupuestos">Presupuestos de esta obra</a>
      <a class="btn btn-ghost btn-block btn-sm keep" href="#/exportar/${esc(o.id)}">Descargar esta obra en Excel</a>
      ${button('Eliminar obra', 'id="delete-job"', 'btn-ghost btn-block btn-sm danger delete-job')}
    </details>`);
}

function accountSummaryText(o) {
  const m = money(o);
  const lines = [
    `Hola ${firstName(o)}, te paso el resumen económico actualizado de ${o.nombre}:`,
    m.aceptado ? `• Presupuesto acordado: ${eur(m.presupuesto)}` : '',
    m.extras > 0 ? `• Extras aprobados: + ${eur(m.extras)}` : '',
    `• Pagado hasta hoy: ${eur(m.cobrado)}`,
    `• Pendiente: ${eur(m.debe)}`,
    o.token ? `\nTienes el detalle completo en tu página:\n${clientUrl(o.token)}#/cliente/pagos` : '',
  ].filter(Boolean);
  return lines.join('\n');
}

function buildJobReport(o) {
  const m = money(o);
  const phase = current(o);
  const done = o.fases.filter(f => f.estado === 'hecha').length;
  const totalFases = o.fases.length;
  const pendingEx = o.extras.filter(pendingExtra);
  const pendingExSum = cents(pendingEx.reduce((t, e) => t + amount(e.importe), 0));
  const lastNote = (o.diario || [])[0]?.texto;
  const lines = [
    `Hola ${firstName(o)}, parte actualizado de tu obra (${o.nombre}):`,
    totalFases ? `• Avance: ${pct(o)}% (${done} de ${totalFases} pasos terminados)` : '',
    phase ? `• En curso: ${phase.nombre}` : (totalFases && pct(o) === 100 ? '• Estado: Obra terminada' : ''),
    lastNote ? `• Última novedad: «${lastNote}»` : '',
    pendingEx.length ? `• Extras esperando tu OK: ${pendingEx.length} (${eur(pendingExSum)})` : '',
    m.debe > 0 ? `• Saldo pendiente: ${eur(m.debe)}` : (m.cobrado > 0 ? '• Pagos: Todo al día' : ''),
    o.token ? `\nFotos y detalle en tiempo real:\n${clientUrl(o.token)}` : '',
  ].filter(Boolean);
  return lines.join('\n');
}

function moneyCard(o) {
  const m = money(o);
  const totalRef = m.aceptado ? cents(m.presupuesto + m.extras) : cents(m.cobrado + m.debe);
  const paidPct = totalRef > 0 ? Math.min(100, Math.round((m.cobrado / totalRef) * 100)) : 0;
  const line = (label, value, cls = '') => `<div class="money-line ${cls}"><span>${label}</span><span>${esc(value)}</span></div>`;
  return `<div class="section-head"><div class="section-label">Dinero</div>${totalRef > 0 ? `<span class="section-count">${paidPct}% cobrado</span>` : ''}</div><div class="card money">
    ${totalRef > 0 ? `<div class="money-progress"><div style="width:${paidPct}%"></div></div>` : ''}
    ${m.aceptado ? line('Presupuesto', eur(m.presupuesto)) : ''}
    ${m.extras ? line('Extras aprobados', '+ ' + eur(m.extras)) : ''}
    ${line('Cobrado', (m.aceptado ? '− ' : '') + eur(m.cobrado))}
    ${line('Te debe', eur(m.debe), 'money-total')}
    ${m.aceptado ? (o.token && totalRef > 0 ? `<div class="btn-row">${waLink('Enviar resumen de pagos', o.cliente_telefono, accountSummaryText(o), 'btn-ghost btn-sm')}</div>` : '')
      : `<div class="btn-row">${modalButton('importe-obra', 'Importe acordado', 'btn-lima btn-sm')}
      <a class="btn btn-ghost btn-sm" href="#/presupuestos">Detallado</a></div>`}</div>`;
}

function handoverText(o) {
  const debe = money(o).debe;
  const review = state.negocio?.maps_url;
  return `Hola ${firstName(o)}, ¡tu obra está terminada! Gracias por confiar en ${state.negocio?.nombre || 'nosotros'}.\n\n` +
    `Aquí tienes todo lo que hemos hecho, con fotos y extras:\n${clientUrl(o.token)}\n` +
    (debe ? `\nQueda pendiente el último pago: ${eur(debe)}.\n` : '') +
    (review ? `\nSi estás contento con el trabajo, ¿nos dejarías una reseña? Nos ayuda muchísimo:\n${review}`
      : '\nSi estás contento con el trabajo, nos ayudaría mucho que nos recomendaras.');
}
const pageShare = o => `Hola ${firstName(o)}, aquí puedes seguir tu obra: avance, fotos y extras.\n${clientUrl(o.token)}`;
const photoPhase = o => current(o) || [...o.fases].reverse().find(f => f.estado === 'hecha') || o.fases[0];
const phaseLabel = f => (f.estado === 'hecha' ? 'Terminada' : f.estado === 'en_curso' ? 'En curso' : 'Pendiente');

function diaryEntries(entries, canDelete) {
  return entries.map(d => `<div class="diary-entry"><div class="row-sub">${esc(dateTime(d.created_at))}</div>
    <p>${esc(d.texto)}</p>${canDelete ? button('Borrar', `data-diary-del="${esc(d.id)}"`, 'btn-ghost btn-sm diary-del') : ''}</div>`).join('');
}
function diaryBox(o) {
  const entries = o.diario || [];
  const quickNotes = [
    'Avance según lo previsto.',
    'Material recibido en obra.',
    'Remates y limpieza terminados.',
    'Mañana seguimos con el siguiente paso.',
  ];
  return `<div class="section-label">Lo de hoy</div>
    <form id="diario-form" class="card diary-form" data-obra="${esc(o.id)}">
      <textarea id="f-diario" name="texto" rows="2" maxlength="1000" required aria-label="Qué se ha hecho hoy"
        placeholder="¿Qué se ha hecho hoy? Ej.: Terminado el alicatado. Mañana remates."></textarea>
      <div class="quick-chips diary-chips" role="group" aria-label="Frases rápidas">${quickNotes
        .map(t => `<button type="button" class="quick-chip" data-fill-diary="${esc(t)}">${esc(t)}</button>`).join('')}</div>
      <p class="row-sub">Un toque para rellenar o dicta con el micrófono del teclado. Tu cliente lo verá al instante.</p>
      <button class="btn btn-dark btn-block" type="submit">Publicar novedad</button>
    </form>
    ${entries.length ? `${waLink('Mandar la última novedad por WhatsApp', o.cliente_telefono,
      `Hola ${firstName(o)}, novedades de tu obra: ${entries[0].texto}\n\nFotos y detalles: ${clientUrl(o.token)}`, 'btn-ghost btn-block btn-sm share-link')}
      <div class="card diary-list">${diaryEntries(entries.slice(0, 10), true)}</div>` : ''}`;
}

function noPhases() {
  return `<div class="card empty-phases"><div class="row-title">Pasos de obra (opcional)</div>
    <p class="row-sub">Si quieres enseñar el % de avance al cliente, añade pasos o elige unos pasos tipo.</p>
    <div class="btn-row">${modalButton('fase', 'Añadir paso')}${modalButton('plantilla', 'Usar pasos tipo', 'btn-lima btn-sm')}</div></div>`;
}
const templateChoices = () => [
  ...(state.plantillas || []).map(p => ({ value: 'p:' + p.id, nombre: p.nombre, fases: p.fases, grupo: 'Tus pasos tipo' })),
  ...EJEMPLOS_FASES.map(([nombre, fases], i) => ({ value: 'e:' + i, nombre, fases, grupo: 'Ejemplos' })),
];

function viewFases() {
  const o = selected();
  if (!o) return companyPage('obras', header('Pasos de obra'), noJobs());
  const back = `<a class="icon-btn" href="#/obra/${esc(o.id)}" aria-label="Volver a la obra">${I.back}</a>`;
  if (!o.fases.length) return companyPage('obras', header('Pasos de obra', o.nombre, back), jobPicker() + noPhases());
  const phase = current(o);
  const completed = o.fases.filter(f => f.estado === 'hecha').length;
  const list = o.fases.map((f, i) => `<button class="card card-press phase-row" type="button" data-phase="${esc(f.id)}">
    <span class="phase-index ${esc(f.estado)}">${f.estado === 'hecha' ? I.check : i + 1}</span><span><span class="row-title">${esc(f.nombre)}</span>
      <span class="row-sub">${f.estado === 'en_curso' ? 'En curso' : f.estado === 'hecha' ? 'Terminada · ' + esc(shortDate(f.fecha)) : 'Pendiente'}</span></span></button>`).join('');
  return companyPage('obras', header('Pasos de obra', o.nombre, back), jobPicker() + `<div class="card"><div class="obra-head"><div><div class="obra-name">Avance global</div>
    <div class="obra-meta">${completed} ${completed === 1 ? 'paso terminado' : 'pasos terminados'} de ${o.fases.length}</div></div>
    <span class="pct-pill">${pct(o)}%</span></div>${progress(pct(o))}</div>${list || empty('Sin pasos')}
    ${phase ? button(I.check + ' Terminado «' + esc(phase.nombre) + '»', `data-phase-state="hecha" data-id="${esc(phase.id)}"`, 'btn-dark btn-block') : ''}
    ${modalButton('fase', 'Añadir paso', 'btn-lima btn-block share-link')}
    <div class="btn-row">${modalButton('plantilla', 'Añadir pasos tipo')}${modalButton('guardar-plantilla', 'Guardar como pasos tipo')}</div>`);
}

const budgetLabel = { borrador: 'Sin mandar', enviado: 'Mandado', aceptado: 'Aceptado' };
const budgetClass = { enviado: 'status-wait', aceptado: 'status-ok' };
const lineTotal = r => amount(r.cantidad) * amount(r.precio_unitario);
const budgetPath = (obraId, id) => '#/presupuesto/' + obraId + '/' + id;
const currentBudget = () => state.route === 'presupuesto' && location.hash === budgetPath(state.obraId, state.budgetId)
  ? budgetsFor(selected()).find(p => p.id === state.budgetId) : null;
function budgetTotals(p) {
  const base = p.partidas.reduce((total, r) => total + lineTotal(r), 0);
  const iva = amount(p.iva_pct), irpf = amount(p.irpf_pct);
  const ivaImp = base * iva / 100, irpfImp = base * irpf / 100;
  return { base, iva, irpf, ivaImp, irpfImp, total: base + ivaImp - irpfImp };
}
function viewPresupuestos() {
  const o = selected();
  const budgets = budgetsFor(o);
  const draftCount = budgets.filter(p => p.estado === 'borrador').length;
  const sentCount = budgets.filter(p => p.estado === 'enviado').length;
  const accepted = budgets.filter(p => p.estado === 'aceptado');
  const pendingBudgets = budgets.filter(p => p.estado !== 'aceptado');
  const acceptedSum = cents(accepted.reduce((t, p) => t + budgetTotals(p).total, 0));
  const pendingSum = cents(pendingBudgets.reduce((t, p) => t + budgetTotals(p).total, 0));
  const reusableParts = myParts().length;
  const list = budgets.filter(p => state.budgetFilter === 'all' || p.estado === state.budgetFilter);
  const addBtn = o ? button(`${I.plus} Nuevo`, 'data-modal="presupuesto"', 'btn-lima top-new') : '';
  const hero = o ? `<section class="card hero-card budget-hero" aria-label="Resumen de presupuestos">
      <div class="hero-top">
        <div class="hero-label-wrap">
          <span class="hero-eyebrow">${accepted.length ? 'Aceptado en esta obra' : 'Por aceptar'}</span>
          <span class="hero-pill ${accepted.length ? 'hero-pill-ok' : 'hero-pill-neutral'}">${accepted.length ? `${accepted.length} ${accepted.length === 1 ? 'aceptado' : 'aceptados'}` : `${budgets.length} ${budgets.length === 1 ? 'presupuesto' : 'presupuestos'}`}</span>
        </div>
      </div>
      <div class="hero-amount">${esc(eur(accepted.length ? acceptedSum : pendingSum))}</div>
      <div class="hero-kpis">
        <div class="hero-kpi">
          <span class="hero-kpi-label">Pendientes</span>
          <span class="hero-kpi-value">${pendingBudgets.length ? `${pendingBudgets.length} · ${esc(eur(pendingSum))}` : 'Ninguno'}</span>
        </div>
        <div class="hero-kpi">
          <span class="hero-kpi-label">Tus partidas</span>
          <span class="hero-kpi-value">${reusableParts ? `${reusableParts} guardadas` : 'Listo para crear'}</span>
        </div>
      </div>
    </section>` : '';
  return companyPage('presupuestos', header('Presupuestos', o ? o.nombre : 'Todas tus obras', '', addBtn),
    jobPicker() + hero +
    filterBar('budget', [
      ['all', `Todos · ${budgets.length}`],
      ['borrador', `Sin mandar · ${draftCount}`],
      ['enviado', `Mandados · ${sentCount}`],
      ['aceptado', `Aceptados · ${accepted.length}`],
    ], state.budgetFilter) +
    (list.map(p => `<a class="card card-press list-button" href="${esc(budgetPath(o.id, p.id))}">
      ${row(p.numero, `${p.partidas.length} ${p.partidas.length === 1 ? 'partida' : 'partidas'} · ${shortDate(p.created_at)}`, eur(budgetTotals(p).total), budgetLabel[p.estado], budgetClass[p.estado])}</a>`).join('') ||
      (o ? empty('No hay presupuestos en este estado', 'Pulsa «+ Nuevo» arriba para generar uno en PDF con tus partidas.') : noJobs())));
}

function viewPresupuesto() {
  const p = currentBudget();
  const back = `<a class="icon-btn" href="#/presupuestos" aria-label="Volver a presupuestos">${I.back}</a>`;
  if (!p) return companyPage('presupuestos', header('Presupuesto', '', back), empty('Presupuesto no encontrado'));
  const { base, iva, ivaImp, irpf, irpfImp, total } = budgetTotals(p);
  loadJsPdf().catch(() => {});
  return companyPage('presupuestos', header(p.numero, 'Presupuesto', back), `
    <div class="card">
      <div class="row"><div><div class="row-title">${esc(p.obra.nombre)}</div>
        <p class="row-sub">Cliente: ${esc(p.obra.cliente_nombre)}</p></div>
        <span class="status ${budgetClass[p.estado] || ''}">${esc(budgetLabel[p.estado])}</span></div>
      <p class="row-sub">${p.created_at ? 'Fecha: ' + esc(shortDate(p.created_at)) : ''}
        ${p.validez_hasta ? ' · Válido hasta: ' + esc(shortDate(p.validez_hasta)) : ''}</p>
    </div>
    <h2 class="section-label">Partidas</h2>
    <div class="card budget-summary">
      <table class="budget-table">
        <thead><tr><th scope="col">Concepto</th><th scope="col">Cant.</th><th scope="col">Precio ud.</th><th scope="col">Importe</th></tr></thead>
        <tbody>${p.partidas.map(r => `<tr><th scope="row">${esc(r.concepto)}</th><td>${esc(r.cantidad)} ${esc(r.unidad)}</td>
          <td>${esc(eur(r.precio_unitario))}</td><td>${esc(eur(lineTotal(r)))}</td></tr>`).join('') ||
          '<tr><td colspan="4">Sin partidas</td></tr>'}</tbody>
      </table>
      <dl class="budget-totals">
        <div><dt>Subtotal</dt><dd>${esc(eur(base))}</dd></div>
        <div><dt>IVA ${iva}%</dt><dd>${esc(eur(ivaImp))}</dd></div>
        ${irpf ? `<div><dt>Retención IRPF ${irpf}%</dt><dd>− ${esc(eur(irpfImp))}</dd></div>` : ''}
        <div><dt>Total</dt><dd>${esc(eur(total))}</dd></div>
      </dl>
    </div>
    ${p.notas ? `<div class="card budget-detail-notes"><h2 class="row-title">Notas</h2><p>${esc(p.notas)}</p></div>` : ''}
    ${button('Descargar PDF', 'id="download-budget"', 'btn-lima btn-block')}
    ${navigator.share && navigator.canShare ? button('Compartir PDF', 'id="share-budget"', 'btn-ghost btn-block share-link') : ''}
    ${p.estado !== 'aceptado' ? `${waLink('Consultar por WhatsApp', p.obra.cliente_telefono, budgetAsk(p.obra, p), 'btn-ghost btn-block btn-sm share-link')}
      <div class="btn-row">
      ${button('Editar', 'id="edit-budget"')}
      ${button('Marcar como aceptado', 'id="mark-budget-accepted"')}</div>` : ''}`);
}

async function exportBudget(p, share) {
  const JsPDF = await loadJsPdf();
  const draft = { ...p, validez: p.validez_hasta, partidas: p.partidas.map(r => ({ ...r, precio: r.precio_unitario })) };
  const name = (p.numero || 'presupuesto') + '.pdf';
  const doc = buildPresupuestoPdfDoc(JsPDF, p.obra, state.negocio, draft, budgetTotals(p), {
    ini: initials, euro: eur, preLongDate: shortDate, fDT: dateTime, issued: p.created_at || hoy(),
  });
  const blob = doc.output('blob');
  if (share) {
    const file = new File([blob], name, { type: blob.type });
    if (navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: 'Presupuesto ' + p.numero }); return; }
      catch (err) { if (err.name === 'AbortError') return; }
    }
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

const acceptBudget = (sb, id) => checked(sb.from('presupuestos')
  .update({ estado: 'aceptado', aceptado_en: new Date().toISOString() }).eq('id', id));

const PROPOSAL_STATUS = { enviada: ['Esperando respuesta', 'status-wait'], aceptada: ['Aceptada con precio', 'status-ok'],
  rechazada: ['No es posible', 'status-bad'], retirada: ['Retirada por el cliente', ''] };
function proposalCard(p, actions = '') {
  const [label, cls] = PROPOSAL_STATUS[p.estado] || ['', ''];
  return `<div class="card proposal"><div class="row"><div><div class="row-title">«${esc(p.texto)}»</div>
    <div class="row-sub">${esc(dateTime(p.created_at))}</div></div><div class="row-end"><div class="status ${cls}">${esc(label)}</div></div></div>
    ${p.respuesta ? `<p class="proposal-answer">${p.estado === 'rechazada' ? 'Motivo' : 'Nota'}: ${esc(p.respuesta)}</p>` : ''}${actions}</div>`;
}
function proposalsSection(o) {
  const open = openProposals(o);
  if (!open.length) return '';
  return `<div class="section-label">Peticiones del cliente</div>` + open.map(p => proposalCard(p, `<div class="btn-row">
    ${button('No se puede', `data-proposal="no" data-id="${esc(p.id)}"`)}
    ${button('Dar precio', `data-proposal="si" data-id="${esc(p.id)}"`, 'btn-lima btn-sm')}</div>`)).join('');
}
function viewExtras() {
  const o = selected();
  const answered = (o?.propuestas || []).filter(p => p.estado !== 'enviada').slice(0, 5);
  return companyPage('obras', header('Extras', 'Cambios de obra'), jobPicker() + proposalsSection(o) +
    (sortExtrasPendingFirst(o?.extras).map(e => `<div class="card">${extraCard(o, e)}</div>`).join('') || empty('Sin extras')) +
    (o ? modalButton('extra', 'Extra', 'btn-lima btn-block') : '') +
    (answered.length ? `<div class="section-label">Peticiones respondidas</div>${answered.map(p => proposalCard(p)).join('')}` : ''));
}
function viewCobros() {
  const jobs = visibleJobs();
  const all = jobs.flatMap(o => o.pagos.map(p => ({ o, p })));
  const byDate = (a, b) => String(a.p.fecha_prevista || '').localeCompare(String(b.p.fecha_prevista || ''));
  const late = all.filter(x => overdue(x.p)).sort(byDate);
  const pending = all.filter(x => x.p.estado === 'pendiente' && !overdue(x.p)).sort(byDate);
  const paid = all.filter(x => x.p.estado === 'pagado').sort((a, b) => byDate(b, a)).slice(0, 15);
  const collectedSum = cents(paymentTotal(all.map(x => x.p), true));
  const owedSum = totalOwed();
  const lateSum = cents(paymentTotal(late.map(x => x.p), false));
  const totalVolume = cents(collectedSum + owedSum);
  const collectedPct = totalVolume > 0 ? Math.min(100, Math.round((collectedSum / totalVolume) * 100)) : 0;
  const list = (items, text) => items.map(x => `<div class="card">${payCard(x.o, x.p, true)}</div>`).join('') || empty(text);
  const f = state.payFilter;
  const sections = f === 'late' ? list(late, 'Sin cobros vencidos')
    : f === 'pending' ? list(pending, 'Nada pendiente')
      : f === 'paid' ? list(paid, 'Aún no hay cobros')
        : (late.length ? `<div class="section-head"><div class="section-label">Vencidos</div><span class="section-count">${late.length}</span></div>${list(late)}` : '') +
          `<div class="section-head"><div class="section-label">Pendientes</div><span class="section-count">${pending.length}</span></div>${list(pending, 'Nada pendiente')}` +
          `<div class="section-head"><div class="section-label">Cobrados</div><span class="section-count">${paid.length}</span></div>${list(paid, 'Aún no hay cobros')}`;
  const addBtn = jobs.length ? button(`${I.plus} Cobro`, 'data-modal="pago-global"', 'btn-lima top-new') : '';
  return companyPage('cobros', header('Cobros', 'Resumen de todas tus obras', '', addBtn), `
    <section class="card hero-card cobros-hero" aria-label="Resumen de cobros">
      <div class="hero-top">
        <div class="hero-label-wrap">
          <span class="hero-eyebrow">Pendiente total</span>
          <span class="hero-pill ${late.length ? 'hero-pill-bad' : 'hero-pill-ok'}">${late.length ? `${late.length} ${late.length === 1 ? 'vencido' : 'vencidos'}` : `${collectedPct}% cobrado`}</span>
        </div>
        ${totalVolume > 0 ? `<span class="hero-pct-tag">${collectedPct}% cobrado</span>` : ''}
      </div>
      <div class="hero-amount">${esc(eur(owedSum))}</div>
      ${totalVolume > 0 ? `<div class="job-hero-bar client-pay-bar"><div style="width:${collectedPct}%"></div></div>` : ''}
      <div class="hero-kpis">
        <div class="hero-kpi">
          <span class="hero-kpi-label">Cobrado</span>
          <span class="hero-kpi-value">${esc(eur(collectedSum))}</span>
        </div>
        <div class="hero-kpi">
          <span class="hero-kpi-label">Vencido</span>
          <span class="hero-kpi-value ${lateSum > 0 ? 'hero-kpi-danger' : ''}">${esc(eur(lateSum))}</span>
        </div>
      </div>
    </section>` +
    filterBar('pay', [
      ['all', `Todos · ${all.length}`],
      ...(late.length ? [['late', `Vencidos · ${late.length}`]] : []),
      ['pending', `Pendientes · ${pending.length}`],
      ['paid', `Cobrados · ${paid.length}`],
    ], f) + sections);
}

function clientFact(label, value) {
  return `<span class="chip chip-muted">${label}: ${esc(value)}</span>`;
}
function clientPhoto(photo, cls = '') {
  const url = safePhoto(photo?.image_url);
  return url ? `<img class="${cls}" src="${esc(url)}" alt="${esc(photo.pie || photo.fase || 'Foto de obra')}" loading="lazy">` : '';
}
function clientExtra(e, pendingBalance = 0) {
  const afterApproval = cents(pendingBalance + amount(e.importe));
  const impact = pendingExtra(e) ? `<div class="extra-impact" aria-label="Impacto en tu saldo">
      <div class="extra-impact-col"><span>Saldo actual</span><strong>${esc(eur(pendingBalance))}</strong></div>
      <span class="extra-impact-arrow" aria-hidden="true">→</span>
      <div class="extra-impact-col is-after"><span>Si apruebas</span><strong>${esc(eur(afterApproval))}</strong></div>
    </div>
    <p class="extra-hint">Confírmalo antes de que empecemos con este trabajo.</p>
    <div class="btn-row">
      ${button('Rechazar', `data-decision="rechazado" data-id="${esc(e.id)}"`)}
      ${button(`${I.check} Aprobar · ${esc(eur(e.importe))}`, `data-decision="aprobado" data-id="${esc(e.id)}"`, 'btn-lima btn-sm')}
    </div>` : '';
  return `<div class="card">${extraRow(e, e.motivo)}${impact}</div>`;
}
function viewCliente() {
  if (!state.client) return statusView('Enlace no encontrado', 'Este enlace no corresponde a ninguna obra activa. Pide un enlace válido a tu empresa.');
  const { negocio, obra, fases, extras, pagos } = state.client;
  const ordered = [...fases].sort((a, b) => a.orden - b.orden);
  const completed = ordered.filter(f => f.estado === 'hecha').length;
  const job = { ...obra, fases: ordered };
  const phase = current(job);
  const gallery = photos(job);
  const activePhoto = phase?.fotos?.[0];
  const hero = activePhoto ? { ...activePhoto, fase: phase.nombre } : gallery[0];
  const pending = extras.filter(pendingExtra);
  const sortedExtras = sortExtrasPendingFirst(extras);
  const pendingBalance = cents(paymentTotal(pagos, false));
  const next = ordered.find(f => f.estado === 'pendiente');
  const phone = waTel(negocio.telefono);
  const links = [
    ['obra', 'Obra', 'home', '#/cliente/obra'],
    ['extras', 'Extras', 'extras', '#/cliente/extras', pending.length],
    ['fotos', 'Fotos', 'photo', '#/cliente/fotos'],
    ['pagos', 'Pagos', 'pay', '#/cliente/pagos'],
    ['consulta', 'Consulta', 'chat', '#/cliente/consulta'],
  ];
  const progressPct = pct(job);
  const phaseName = phase?.nombre || (progressPct === 100 ? 'Obra terminada' : 'En marcha');
  const isFinished = ordered.length > 0 && progressPct === 100;
  let body;
  const propuestas = state.client.propuestas || [];
  const proposalForm = `<details class="more-fields job-more"><summary>¿Necesitas pedir un cambio o añadido?</summary>
    <form id="propuesta-form" class="proposal-form">
      <p class="row-sub">Cuéntanos qué quieres añadir. La empresa te dirá si es posible y su precio antes de hacerlo.</p>
      <textarea id="f-propuesta" name="texto" rows="3" maxlength="500" minlength="3" required aria-label="Tu petición" placeholder="Ej.: Poner un espejo con luz LED"></textarea>
      <button class="btn btn-dark btn-block" type="submit">Enviar petición</button>
    </form></details>`;
  const proposalList = propuestas.length ? `<div class="section-label">Tus peticiones</div>` + propuestas.map(p => proposalCard(p,
    p.estado === 'enviada' ? `<div class="btn-row">${button('Retirar', `data-withdraw="${esc(p.id)}"`)}</div>`
      : p.estado === 'aceptada' && extras.some(e => e.id === p.extra_id && pendingExtra(e)) ? '<p class="row-sub">Revisa el precio arriba y apruébalo o recházalo.</p>' : '')).join('') : '';
  const fase = state.tab === 'fase' ? ordered.find(f => f.id === state.faseId) : null;
  if (state.tab === 'fase') body = fase ? `<a class="btn btn-ghost btn-sm share-link back-link" href="#/cliente/obra">${I.back} Volver a la obra</a>
    <div class="card phase-detail"><div class="row"><div><div class="row-sub">Paso ${fase.orden} de ${ordered.length}</div>
      <h3 class="phase-now">${esc(fase.nombre)}</h3></div><div class="row-end"><div class="status ${fase.estado === 'hecha' ? 'status-ok' : fase.estado === 'en_curso' ? 'status-wait' : ''}">${phaseLabel(fase)}</div></div></div>
      ${fase.fecha ? `<p class="row-sub">${fase.estado === 'hecha' ? 'Terminada el ' : 'Desde el '}${esc(shortDate(fase.fecha))}</p>` : ''}
      ${fase.descripcion ? `<p class="phase-desc">${esc(fase.descripcion)}</p>` : ''}</div>
    ${(fase.fotos || []).length ? `<div class="photo-grid">${fase.fotos.map(photo => `<figure class="card photo-card">${clientPhoto({ ...photo, fase: fase.nombre })}
      ${photo.pie ? `<figcaption><div class="row-title">${esc(photo.pie)}</div><div class="row-sub">${esc(shortDate(photo.created_at))}</div></figcaption>`
        : `<figcaption><div class="row-sub">${esc(shortDate(photo.created_at))}</div></figcaption>`}</figure>`).join('')}</div>`
      : empty('Aún no hay fotos de este paso', fase.estado === 'pendiente' ? 'Aparecerán cuando empiece.' : 'La empresa las irá añadiendo.')}`
    : empty('Paso no encontrado');
  else if (state.tab === 'extras') body = (sortedExtras.map(e => clientExtra(e, pendingBalance)).join('') || empty('Sin extras')) + proposalList + proposalForm;
  else if (state.tab === 'fotos') body = gallery.length ? `<div class="photo-grid">${gallery.map(photo => `<figure class="card photo-card">
    ${clientPhoto(photo)}<figcaption><div class="row-title">${esc(photo.pie || photo.fase)}</div><div class="row-sub">${esc(photo.fase)} · ${esc(shortDate(photo.created_at))}</div></figcaption></figure>`).join('')}</div>` :
    empty('Sin fotos aún', 'Las fotos de la obra aparecerán aquí.');
  else if (state.tab === 'pagos') {
    const paidSum = cents(paymentTotal(pagos, true));
    const pendSum = pendingBalance;
    const totalSum = cents(paidSum + pendSum);
    const paidPct = totalSum > 0 ? Math.round((paidSum / totalSum) * 100) : 0;
    body = `<section class="card hero-card client-pay-hero" aria-label="Resumen de pagos">
        <div class="hero-top">
          <span class="hero-eyebrow">Pendiente de pago</span>
          <span class="hero-pill ${pendSum === 0 && totalSum > 0 ? 'hero-pill-ok' : 'hero-pill-neutral'}">${totalSum > 0 ? `${paidPct}% pagado` : 'Sin pagos'}</span>
        </div>
        <div class="hero-amount">${esc(eur(pendSum))}</div>
        ${totalSum > 0 ? `<div class="job-hero-bar client-pay-bar"><div style="width:${paidPct}%"></div></div>` : ''}
        <div class="hero-kpis">
          <div class="hero-kpi"><span class="hero-kpi-label">Pagado</span><span class="hero-kpi-value">${esc(eur(paidSum))}</span></div>
          <div class="hero-kpi"><span class="hero-kpi-label">Total pagos</span><span class="hero-kpi-value">${esc(eur(totalSum))}</span></div>
        </div>
      </section>` +
      (pagos.length ? `<div class="section-head"><div class="section-label">Detalle de pagos</div><span class="section-count">${pagos.length}</span></div>` : '') +
      (pagos.map(p => `<div class="card">${payRow(p)}</div>`).join('') || empty('Sin pagos'));
  } else if (state.tab === 'consulta') body = `<div class="card contact-card"><div class="row-title">${esc(negocio.nombre)}</div>
      ${[negocio.horario, negocio.direccion, negocio.telefono].filter(Boolean).map(v => `<p class="row-sub">${esc(v)}</p>`).join('')}</div>` +
    (phone ? `<a class="btn btn-lima btn-block share-link" href="https://wa.me/${phone}?text=${encodeURIComponent('Hola, sobre la obra de ' + obra.direccion + '…')}"
    target="_blank" rel="noopener noreferrer">${I.chat} Consultar por WhatsApp</a>` :
    empty(IS_DEMO ? 'Consulta por WhatsApp' : 'Sin número de contacto', IS_DEMO
      ? 'Con tu cuenta, aquí aparece un botón que abre WhatsApp con el teléfono de tu empresa.'
      : 'La empresa aún no ha publicado un número de WhatsApp.'));
  else {
    const paidSum = cents(paymentTotal(pagos, true));
    const totalSum = cents(paidSum + pendingBalance);
    const paidPct = totalSum > 0 ? Math.round((paidSum / totalSum) * 100) : 0;
    const bento = `<div class="client-bento" role="group" aria-label="Resumen rápido">
      <a class="bento-tile card-press" href="#/cliente/fotos">
        <span class="bento-label">Fotos</span>
        <strong class="bento-value">${gallery.length}</strong>
      </a>
      <a class="bento-tile card-press ${pending.length ? 'is-alert' : ''}" href="#/cliente/extras">
        <span class="bento-label">Extras</span>
        <strong class="bento-value">${pending.length ? `${pending.length} sin OK` : (extras.length || 'Al día')}</strong>
      </a>
      <a class="bento-tile card-press" href="#/cliente/pagos">
        <span class="bento-label">Pagos</span>
        <strong class="bento-value">${totalSum > 0 ? `${paidPct}%` : '—'}</strong>
      </a>
    </div>`;
    body = (pending.length ? `<div class="pending-box"><div class="pending-title">Tienes ${pending.length} ${pending.length === 1 ? 'extra' : 'extras'} por confirmar</div>${pending.map(e => clientExtra(e, pendingBalance)).join('')}</div>` : '') +
      (negocio.texto_bienvenida ? `<p class="card business-welcome">${esc(negocio.texto_bienvenida)}</p>` : '') +
      `<div class="client-hero">${clientPhoto(hero, 'hero-img')}
        <div class="client-hero-label"><span>${esc(hero?.fase || phaseName)}</span><span class="photo-count">${gallery.length} ${gallery.length === 1 ? 'foto' : 'fotos'}</span></div></div>
      ${ordered.length ? `<div class="phase-block"><div class="phase-head"><div><div class="row-sub">Estado de la obra</div><div class="phase-now">${esc(phaseName)}</div></div>
        <div class="phase-pct">${progressPct}%</div></div>
        <div class="phase-dots" aria-hidden="true">${ordered.map(f => `<div class="phase-dot ${f.estado === 'hecha' ? 'done' : f === phase ? 'current' : ''}"></div>`).join('')}</div>
        <div class="phase-sub"><span>${completed} ${completed === 1 ? 'paso terminado' : 'pasos terminados'} de ${ordered.length}</span>
          <span>Siguiente: ${esc(next?.nombre || '—')}</span></div></div>` : ''}
      ${bento}
      ${(state.client.diario || []).length ? `<div class="section-label">Novedades de tu obra</div>
        <div class="card diary-list">${diaryEntries(state.client.diario.slice(0, 5), false)}</div>` : ''}
      ${ordered.length ? `<div class="section-label">Pasos de tu reforma</div><div class="card">${ordered.map(f =>
        `<a class="phase-link" href="#/cliente/fase/${esc(f.id)}" aria-label="Ver ${esc(f.nombre)}">${row(f.nombre,
          [shortDate(f.fecha), (f.fotos || []).length ? (f.fotos.length === 1 ? '1 foto' : f.fotos.length + ' fotos') : ''].filter(Boolean).join(' · '),
          '', phaseLabel(f), f.estado === 'hecha' ? 'status-ok' : f.estado === 'en_curso' ? 'status-wait' : '')}<span class="phase-chevron" aria-hidden="true">›</span></a>`).join('')}</div>` : ''}`;
  }

  const eta = deliveryBadge(obra.fecha_fin_prevista, isFinished);
  return `<div class="app-shell">${header(negocio.nombre, 'Seguimiento de obra', logo(negocio.nombre, negocio.logo_url))}
    <main class="page">
      <div class="client-status-row">
        <div class="client-status-pill ${isFinished ? 'is-done' : ''}">${isFinished ? `${I.check} Obra terminada` : '<span class="live-dot" aria-hidden="true"></span> Obra en curso'}</div>
        ${eta ? `<span class="chip chip-${eta.cls === 'bad' ? 'danger' : eta.cls === 'warn' ? 'warn' : 'muted'} client-eta">${esc(eta.text)}</span>` : ''}
      </div>
      <h2 class="client-title">${esc(obra.nombre)}</h2>
      <div class="chips">${obra.fecha_fin_prevista ? clientFact('Entrega prevista', shortDate(obra.fecha_fin_prevista)) : ''}${clientFact('Cliente', obra.cliente_nombre)}</div>
      ${approvedExtrasCard(extras)}${feedback()}${state.message ? `<p class="login-message" role="status">${esc(state.message)}</p>` : ''}${body}
      <footer class="client-footer"><span class="client-footer-brand">Obra<span>/</span>Clara</span> · Seguimiento compartido por ${esc(negocio.nombre)}</footer>
    </main>${nav(state.tab, links)}</div>`;
}

function statusView(title, message, actionHtml = '') {
  return `<main class="login-wrap"><div class="login-card">${empty(title, esc(message))}${actionHtml}</div></main>`;
}

function budgetNumber() {
  const prefix = 'PRE-' + new Date().getFullYear() + '-';
  const max = state.obras.flatMap(o => o.presupuestos).reduce((value, p) => p.numero?.startsWith(prefix) ? Math.max(value, amount(p.numero.slice(prefix.length))) : value, 0);
  return prefix + String(max + 1).padStart(3, '0');
}

const UNITS = [['ud', 'ud'], ['m²', 'm²'], ['ml', 'ml'], ['m³', 'm³'], ['h', 'h'], ['pa', 'pa (partida alzada)']];
function myParts() {
  const map = new Map();
  const all = state.obras.flatMap(o => o.presupuestos || []).sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')));
  for (const p of all) for (const r of p.partidas || []) {
    const key = String(r.concepto || '').trim();
    if (key) map.set(key.toLowerCase(), { concepto: key, unidad: r.unidad || 'ud', precio: amount(r.precio_unitario) });
  }
  return [...map.values()].sort((a, b) => a.concepto.localeCompare(b.concepto, 'es'));
}
const partsList = () => `<datalist id="mis-partidas">${myParts().map(r =>
  `<option value="${esc(r.concepto)}" label="${esc(eur(r.precio) + ' / ' + r.unidad)}"></option>`).join('')}</datalist>`;
function budgetPart(r = {}) {
  const unit = r.unidad || 'ud';
  const units = UNITS.some(([k]) => k === unit) ? UNITS : [[unit, unit], ...UNITS];
  return `<div class="budget-part">
    ${input('Concepto', 'concepto-' + r.index, 'text', r.concepto, 'required list="mis-partidas" autocomplete="off"')}
    ${button('×', 'data-remove-part aria-label="Quitar partida"', 'btn-ghost budget-remove')}
    ${input('Cant.', 'cantidad-' + r.index, 'number', r.cantidad ?? 1, 'aria-label="Cantidad" min="0" step="any" inputmode="decimal" required')}
    ${select('Unidad', 'unidad-' + r.index, units, unit)}
    ${input('Precio (€)', 'precio-' + r.index, 'number', r.precio_unitario ?? 0, 'aria-label="Precio unitario en euros" min="0" step="0.01" inputmode="decimal" required')}
    <div class="field budget-line-total"><label for="importe-${r.index}">Importe</label>
      <output id="importe-${r.index}" for="f-cantidad-${r.index} f-precio-${r.index}">${eur(amount(r.cantidad ?? 1) * amount(r.precio_unitario))}</output></div>
  </div>`;
}

function updateQuickBudgetPreview() {
  const box = document.getElementById('quick-budget-preview');
  if (!box) return;
  const total = amount(document.getElementById('f-total_acordado')?.value);
  const iva = Number(document.querySelector('input[name="iva_acordado"]:checked')?.value || 21);
  if (total <= 0) { box.textContent = 'Escribe el importe total para ver el desglose.'; return; }
  const base = cents(total / (1 + iva / 100));
  const ivaImp = cents(base * iva / 100);
  box.textContent = `Base: ${eur(base)} + IVA ${iva}% (${eur(ivaImp)}) = ${eur(cents(base + ivaImp))}`;
}

const EXTRA_IVA_RATES = [[0, 'IVA incluido'], [10, '+ 10% IVA'], [21, '+ 21% IVA']];
function extraTotals(base, iva) {
  const cleanBase = cents(base);
  const ivaImp = iva > 0 ? cents(cleanBase * iva / 100) : 0;
  return { base: cleanBase, iva, ivaImp, total: cents(cleanBase + ivaImp) };
}
function updateExtraPreview() {
  const box = document.getElementById('extra-iva-preview');
  if (!box) return;
  const raw = document.getElementById('f-importe')?.value;
  const iva = Number(document.querySelector('input[name="iva_extra"]:checked')?.value || 0);
  if (raw === '' || raw == null) {
    box.textContent = 'Escribe el importe para ver lo que aprobará el cliente.';
    return;
  }
  const { base, ivaImp, total } = extraTotals(amount(raw), iva);
  box.textContent = iva > 0
    ? `Base: ${eur(base)} + IVA ${iva}% (${eur(ivaImp)}) = ${eur(total)}`
    : `Total para el cliente: ${eur(total)} (IVA incluido)`;
}

function renderModal() {
  if (!state.modal) return '';
  const { type, obra, phase, budget, extra, photo, pickJob } = state.modal;

  if (type === 'ver-foto' && photo && obra) {
    const src = safePhoto(photo.image_url);
    return `<div class="modal-overlay"><section class="modal" role="dialog" aria-modal="true" aria-labelledby="sheet-title" tabindex="-1">
      <div class="modal-handle"></div>
      <h2 id="sheet-title" class="modal-title">${esc(photo.fase || 'Foto de obra')}</h2>
      <p class="row-sub">${esc(shortDate(photo.created_at))}${photo.pie ? ' · ' + esc(photo.pie) : ''}</p>
      ${feedback()}
      ${src ? `<img class="photo-modal-img" src="${esc(src)}" alt="${esc(photo.pie || photo.fase || 'Foto')}">` : empty('No se pudo cargar la imagen')}
      <div class="btn-row">
        ${button('Cerrar', 'id="close-modal"')}
        ${button('Borrar foto', `data-photo-del="${esc(photo.id)}"`, 'btn-ghost btn-sm danger')}
      </div>
    </section></div>`;
  }

  if (type === 'extra-ok' && extra && obra) {
    return `<div class="modal-overlay"><section class="modal" role="dialog" aria-modal="true" aria-labelledby="sheet-title" tabindex="-1">
      <div class="modal-handle"></div>
      <h2 id="sheet-title" class="modal-title">Extra guardado</h2>
      <p class="row-sub">${esc(obra.nombre)}</p>
      <div class="extra-ok-card">
        <div class="row-title">${esc(extra.concepto)}</div>
        <div class="extra-ok-amount">${esc(eur(extra.importe))}</div>
        ${extra.motivo ? `<div class="row-sub">${esc(extra.motivo)}</div>` : ''}
      </div>
      ${waLink(`Pedir el OK por WhatsApp a ${firstName(obra)}`, obra.cliente_telefono, extraAsk(obra, extra), 'btn-lima btn-block')}
      ${button('Listo', 'id="close-modal"', 'btn-ghost btn-block share-link')}
    </section></div>`;
  }

  if (type === 'parte' && obra) {
    const report = buildJobReport(obra);
    return `<div class="modal-overlay"><section class="modal" role="dialog" aria-modal="true" aria-labelledby="sheet-title" tabindex="-1">
      <div class="modal-handle"></div>
      <h2 id="sheet-title" class="modal-title">Parte listo para enviar</h2>
      <p class="row-sub">Resumen automático para ${esc(firstName(obra))} con avance, extras y enlace.</p>
      <pre class="report-preview" id="report-preview-text">${esc(report)}</pre>
      ${waLink(`Enviar a ${firstName(obra)} por WhatsApp`, obra.cliente_telefono, report, 'btn-lima btn-block keep')}
      <div class="btn-row">
        ${button('Cerrar', 'id="close-modal"')}
        ${button(`${I.copy} Copiar parte`, 'id="copy-report"', 'btn-ghost btn-sm')}
      </div>
    </section></div>`;
  }

  const phaseOptions = obra?.fases.map(f => [f.id, f.nombre]);
  const submitLabel = type === 'extra' ? 'Guardar extra' : 'Guardar';
  const submit = `<button class="btn btn-lima btn-block" type="submit">${submitLabel}</button>`;
  let title, fields;
  switch (type) {
    case 'obra': {
      title = 'Obra nueva';
      const choices = templateChoices();
      const savedTipo = getLastTipo();
      const validSaved = savedTipo !== null && (savedTipo === '' || choices.some(c => c.value === savedTipo));
      const defaultTipo = validSaved ? savedTipo : (choices[0]?.value ?? '');
      fields = input('Cliente', 'cliente_nombre', 'text', '', 'required maxlength="80" autocomplete="off" placeholder="Marta López"') +
        input('Teléfono del cliente (para WhatsApp)', 'cliente_telefono', 'tel', '', 'inputmode="tel" placeholder="600 000 000"') +
        input('Dirección', 'direccion', 'text', '', 'maxlength="120" placeholder="Calle Real 12, 2º"') +
        `<fieldset class="field tipo-obra"><legend>Tipo de trabajo</legend><div class="chips-pick">
          ${choices.map(c => `<label class="pick"><input type="radio" name="tipo" value="${esc(c.value)}" ${c.value === defaultTipo ? 'checked' : ''}><span>${esc(c.nombre)}</span></label>`).join('')}
          <label class="pick"><input type="radio" name="tipo" value="" ${defaultTipo === '' ? 'checked' : ''}><span>Otro (sin pasos)</span></label></div></fieldset>` +
        `<details class="more-fields"><summary>Más datos (opcional)</summary>
          ${input('Nombre de la obra', 'nombre', 'text', '', 'maxlength="120" placeholder="Se pone solo: Reforma de baño — Calle Real 12"')}
          ${input('Entrega prevista', 'fecha_fin_prevista', 'date')}</details>`;
      break;
    }
    case 'importe-obra':
      title = 'Importe acordado';
      fields = `<p class="row-sub">Si ya hiciste el presupuesto fuera (Excel, Word o papel), pon aquí el total con IVA para saber cuánto te deben.</p>` +
        input('Total acordado con IVA (€)', 'total_acordado', 'number', '', 'min="0.01" step="0.01" inputmode="decimal" placeholder="8500" required') +
        `<fieldset class="field tipo-obra"><legend>IVA aplicado</legend><div class="chips-pick">
          ${BUDGET_IVA_RATES.map((rate, i) =>
            `<label class="pick"><input type="radio" name="iva_acordado" value="${rate}" ${i === 0 ? 'checked' : ''}><span>${rate}% IVA</span></label>`).join('')}
        </div></fieldset>` +
        `<div class="quick-budget-preview" id="quick-budget-preview">Escribe el importe total para ver el desglose.</div>` +
        input('Concepto (opcional)', 'concepto_obra', 'text', 'Presupuesto acordado', 'maxlength="120"');
      break;
    case 'password':
      title = 'Cambiar contraseña';
      fields = `<p class="row-sub">Mínimo 8 caracteres. Se usará la próxima vez que entres.</p>` +
        input('Nueva contraseña', 'password', 'password', '', 'autocomplete="new-password" minlength="8" required') +
        input('Repite la contraseña', 'password2', 'password', '', 'autocomplete="new-password" minlength="8" required');
      break;
    case 'fase':
      title = 'Añadir paso';
      fields = input('Nombre del paso', 'nombre', 'text', '', 'required maxlength="60"');
      break;
    case 'plantilla': {
      title = 'Usar pasos tipo';
      const choices = templateChoices();
      fields = `<p class="row-sub">Los pasos se añaden al final${obra.fases.length ? ' de los que ya tiene la obra' : ''}. Después puedes cambiarles el nombre o el orden.</p>` +
        ['Tus pasos tipo', 'Ejemplos'].map(grupo => {
          const list = choices.filter(c => c.grupo === grupo);
          return list.length ? `<div class="section-label">${grupo}</div>` + list.map((c, i) => `<label class="card template-choice">
            <input type="radio" name="plantilla" value="${esc(c.value)}" ${grupo === choices[0].grupo && i === 0 ? 'checked' : ''}>
            <span><span class="row-title">${esc(c.nombre)}</span><span class="row-sub">${esc(c.fases.join(' · '))}</span></span></label>`).join('') : '';
        }).join('');
      break;
    }
    case 'guardar-plantilla':
      title = 'Guardar como pasos tipo';
      fields = `<p class="row-sub">${esc(obra.fases.map(f => f.nombre).join(' · '))}</p>` +
        input('Nombre', 'plantilla_nombre', 'text', '', 'required maxlength="60" placeholder="Baño completo, Cuadro eléctrico…"');
      break;
    case 'nueva-plantilla':
      title = 'Nuevos pasos tipo';
      fields = input('Nombre', 'plantilla_nombre', 'text', '', 'required maxlength="60" placeholder="Baño completo, Cuadro eléctrico…"') +
        select('Partir de un ejemplo (opcional)', 'base', [['', 'Empezar en blanco'], ...EJEMPLOS_FASES.map(([n], i) => [String(i), n])], '') +
        `<div class="field"><label for="f-fases">Pasos, uno por línea</label>
        <textarea id="f-fases" name="fases" rows="8" required placeholder="Medición\nDemolición\nInstalaciones\n…"></textarea></div>`;
      break;
    case 'estado':
      title = phase.nombre;
      fields = input('Nombre', 'nombre', 'text', phase.nombre, 'required maxlength="60"') + select('Estado', 'estado', [
        ['pendiente', 'Pendiente'], ['en_curso', 'En curso'], ['hecha', 'Terminada'],
      ], phase.estado) +
        (current(obra) && current(obra).id !== phase.id
          ? `<p class="row-sub">Si lo pones «En curso», «${esc(current(obra).nombre)}» volverá a «Pendiente».</p>` : '') +
        `<label class="btn btn-ghost btn-block btn-sm quick-photo">${I.photo} Añadir fotos a este paso
          <input type="file" class="quick-photo-input" data-phase="${esc(phase.id)}" data-obra="${esc(obra.id)}" accept="image/*" multiple hidden></label>` +
        `<div class="btn-row phase-tools">${button('↑ Subir', 'data-phase-move="-1"')}${button('↓ Bajar', 'data-phase-move="1"')}
          ${button('Eliminar paso', 'data-phase-del', 'btn-ghost btn-sm danger')}</div>` +
        `<div class="field"><label for="f-descripcion">Descripción para el cliente (opcional)</label>
        <textarea id="f-descripcion" name="descripcion" rows="3" maxlength="600" placeholder="Qué se hace en este paso, materiales elegidos…">${esc(phase.descripcion || '')}</textarea></div>`;
      break;
    case 'foto':
      title = 'Añadir foto';
      fields = select('Paso', 'fase_id', phaseOptions, current(obra)?.id) +
        input('Imagen', 'imagen', 'file', '', 'accept="image/*" required') + input('Pie de foto', 'pie');
      break;
    case 'propuesta-si':
      title = 'Dar precio al cliente';
      fields = `<p class="row-sub">El cliente pidió: «${esc(state.modal.propuesta.texto)}». Se le enviará como extra para que lo apruebe.</p>` +
        input('Concepto del extra', 'concepto', 'text', state.modal.propuesta.texto.slice(0, 120), 'maxlength="120" required') +
        input('Importe (€)', 'importe', 'number', '', 'min="0" step="0.01" inputmode="decimal" required') +
        textarea('Nota para el cliente (opcional)', 'respuesta');
      break;
    case 'propuesta-no':
      title = 'No se puede';
      fields = `<p class="row-sub">El cliente pidió: «${esc(state.modal.propuesta.texto)}».</p>` +
        textarea('Explícale el motivo (stock, plazos…)', 'respuesta');
      break;
    case 'extra': {
      title = 'Nuevo extra';
      const jobs = visibleJobs();
      const extraPresets = ['Punto de luz / enchufe', 'Mampara / espejo', 'Cambio de grifería', 'Retirada de escombro', 'Pintura adicional'];
      fields = (pickJob ? select('Obra', 'obra_id', jobs.map(j => [j.id, j.nombre]), state.obraId || jobs[0]?.id, 'required') : '') +
        input('Qué es', 'concepto', 'text', '', 'required maxlength="120" placeholder="Cambiar bajante PVC podrida"') +
        `<div class="quick-chips" role="group" aria-label="Extras frecuentes">${extraPresets
          .map(c => `<button type="button" class="quick-chip" data-fill-concept="${esc(c)}">${esc(c)}</button>`).join('')}</div>` +
        input('Importe (€)', 'importe', 'number', '', 'min="0" step="0.01" inputmode="decimal" required') +
        `<fieldset class="field tipo-obra"><legend>IVA</legend><div class="chips-pick">
          ${EXTRA_IVA_RATES.map(([rate, txt], i) =>
            `<label class="pick"><input type="radio" name="iva_extra" value="${rate}" ${i === 0 ? 'checked' : ''}><span>${esc(txt)}</span></label>`).join('')}
        </div></fieldset>` +
        `<div class="quick-budget-preview" id="extra-iva-preview">Escribe el importe para ver lo que aprobará el cliente.</div>` +
        textarea('Por qué (opcional)', 'motivo');
      break;
    }
    case 'pago': {
      title = 'Apuntar cobro';
      const jobs = visibleJobs();
      fields = (pickJob ? select('Obra', 'obra_id', jobs.map(j => [j.id, j.nombre]), state.obraId || jobs[0]?.id, 'required') : '') +
        input('Concepto', 'concepto', 'text', '', 'required maxlength="120" placeholder="Señal, a cuenta, fin de obra…"') +
        `<div class="quick-chips" role="group" aria-label="Conceptos rápidos">${['Señal', 'A cuenta', 'Extra', 'Fin de obra']
          .map(c => `<button type="button" class="quick-chip" data-fill-concept="${esc(c)}">${esc(c)}</button>`).join('')}</div>` +
        input('Importe (€)', 'importe', 'number', '', 'min="0" step="0.01" inputmode="decimal" required') +
        `<label class="check-row"><input type="checkbox" name="cobrado" id="f-cobrado" checked> Ya lo he cobrado</label>
        <div id="fecha-wrap" hidden>${input('¿Cuándo toca cobrarlo?', 'fecha_prevista', 'date')}</div>`;
      break;
    }
    case 'presupuesto': {
      title = budget?.numero || 'Nuevo presupuesto';
      const parts = budget?.partidas.length ? budget.partidas : [{}];
      const iva = budget ? Number(budget.iva_pct) : 21;
      const ivaOptions = BUDGET_IVA_RATES.map(rate => [rate, rate + ' %']);
      if (!BUDGET_IVA_RATES.includes(iva)) ivaOptions.unshift(['', 'Selecciona 21 % o 10 %']);
      fields = `<div class="budget-fields">
        ${select('IVA (%)', 'iva', ivaOptions, iva, 'required')}
        ${input('Válido hasta', 'validez', 'date', budget ? budget.validez_hasta : '')}
        </div>
        <details class="more-fields"><summary>Más opciones (número, retención IRPF)</summary><div class="budget-fields">
        ${input('Número', 'numero', 'text', budget?.numero || budgetNumber(), 'required')}
        ${input('IRPF (%)', 'irpf', 'number', budget?.irpf_pct ?? 0, 'min="0" max="100" step="any"')}
        </div><p class="row-sub">La retención de IRPF solo se aplica si el cliente es empresa o profesional.</p></details>
        <div class="section-label">Partidas</div>${partsList()}
        <p class="row-sub">Al escribir el concepto te sugiero tus partidas de otros presupuestos, con su precio.</p>
        <div id="budget-parts">${parts.map((part, i) => budgetPart({ ...part, index: i })).join('')}</div>
        ${button(I.plus + ' Añadir partida', 'id="add-part"', 'btn-ghost btn-block')}
        <div class="budget-notes">${textarea('Notas', 'notas', budget?.notas)}</div>`;
      break;
    }
  }
  return `<div class="modal-overlay"><section class="modal" role="dialog" aria-modal="true" aria-labelledby="sheet-title" tabindex="-1">
    <div class="modal-handle"></div><h2 id="sheet-title" class="modal-title">${esc(title)}</h2>
    ${obra ? `<p class="row-sub">${esc(obra.nombre)}</p>` : ''}${feedback()}
    <form id="operation-form">${fields}
      <div class="btn-row">${button('Cerrar', 'id="close-modal"')}${submit}</div>
      ${budget ? '<button type="submit" class="btn btn-ghost btn-sm share-link" id="accept-budget">Guardar y marcar como aceptado</button>' : ''}
    </form></section></div>`;
}

async function publishDiary(form, trigger) {
  const texto = String(new FormData(form).get('texto') || '').trim();
  const obraId = form.dataset.obra;
  const ok = await action(trigger, async () => {
    if (texto.length < 2) throw new Error('Escribe qué se ha hecho.');
    if (texto.length > 1000) throw new Error('El texto es demasiado largo (máximo 1000 caracteres).');
    await checked(state.sb.from('diario').insert({ obra_id: obraId, texto }));
    await loadCompany();
  });
  if (ok) { state.message = 'Publicado. Tu cliente ya lo ve en su enlace.'; render(); window.scrollTo(0, 0); }
}

// Fotos sin cobertura: se guardan en el móvil (IndexedDB) y se suben solas al volver la señal.
const PHOTO_DB = 'obra-clara-cola';
function photoDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(PHOTO_DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore('fotos', { keyPath: 'id', autoIncrement: true });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function photoStore(mode, work) {
  const db = await photoDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('fotos', mode);
      const result = work(tx.objectStore('fotos'));
      tx.oncomplete = () => resolve(result?.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}
const queuePhoto = item => photoStore('readwrite', st => st.add({ ...item, owner: state.user?.id, at: Date.now() }));
const queuedPhotos = async () => ((await photoStore('readonly', st => st.getAll())) || []).filter(x => x.owner === state.user?.id);
const unqueuePhoto = id => photoStore('readwrite', st => st.delete(id));
const looksOffline = err => !navigator.onLine || /fetch|network|conexi|timeout|tiempo|load failed/i.test(err?.message || '');
async function refreshQueueCount() {
  try { state.queued = (await queuedPhotos()).length; } catch { state.queued = 0; }
}
let flushing = false;
async function flushPhotoQueue() {
  if (flushing || isClient || !state.user || !navigator.onLine || state.busy) return;
  flushing = true;
  const before = state.queued || 0;
  let sent = 0, dropped = 0;
  try {
    for (const item of await queuedPhotos()) {
      const obra = state.obras.find(o => o.id === item.obraId);
      const fase = obra?.fases.find(f => f.id === item.faseId) || (obra && photoPhase(obra));
      if (!fase) { await unqueuePhoto(item.id); dropped++; continue; }
      try { await uploadPhoto(state.sb, state.user.id, obra.id, fase.id, item.file, ''); await unqueuePhoto(item.id); sent++; }
      catch (err) { if (looksOffline(err)) break; await unqueuePhoto(item.id); dropped++; }
    }
  } catch { /* sin almacenamiento en este navegador */ }
  finally { flushing = false; }
  await refreshQueueCount();
  if (sent || dropped) {
    await loadCompany();
    state.message = [sent && (sent === 1 ? 'Se subió 1 foto que esperaba cobertura.' : `Se subieron ${sent} fotos que esperaban cobertura.`),
      dropped && `${dropped === 1 ? '1 foto no se pudo subir' : dropped + ' fotos no se pudieron subir'} (su obra o paso ya no existe).`].filter(Boolean).join(' ');
  }
  if ((sent || dropped || before !== state.queued) && !state.modal) render();
}
window.addEventListener('online', flushPhotoQueue);
window.addEventListener('focus', flushPhotoQueue);

// Fotos rápidas: varias a la vez, incluso si la obra aún no tiene fases.
async function quickPhotos(inputEl) {
  const o = visibleJobs().find(job => job.id === (inputEl.dataset.obra || state.detailId));
  const files = [...(inputEl.files || [])];
  inputEl.value = '';
  const phaseId = inputEl.dataset.phase || document.getElementById('quick-phase')?.value;
  let phase = o && (o.fases.find(f => f.id === phaseId) || photoPhase(o));
  state.modal = null;
  if (!o || !files.length || state.busy) return;
  let done = 0, queued = 0;
  const ok = await action(null, async () => {
    if (!phase) {
      if (!navigator.onLine) throw new Error('Sin cobertura: añade primero un paso o espera señal para subir la primera foto.');
      await addPhases(state.sb, o, ['General']);
      await loadCompany();
      const refreshed = visibleJobs().find(job => job.id === o.id);
      phase = refreshed && photoPhase(refreshed);
      if (!phase) throw new Error('No se pudo preparar la obra para guardar las fotos.');
    }
    for (const file of files) {
      state.message = `Subiendo ${done + queued + 1} de ${files.length}…`;
      showNotice();
      try {
        if (!navigator.onLine) throw new Error('Sin conexión');
        await uploadPhoto(state.sb, state.user.id, o.id, phase.id, file, '');
        done++;
      } catch (err) {
        if (!looksOffline(err)) throw err;
        await queuePhoto({ obraId: o.id, faseId: phase.id, file });
        queued++;
      }
    }
    if (done) await loadCompany();
  });
  await refreshQueueCount();
  state.message = !ok ? (done ? `Se subieron ${done} de ${files.length} fotos.` : '')
    : queued ? `${done ? `${done} subida${done === 1 ? '' : 's'}. ` : ''}${queued === 1 ? '1 foto guardada en el móvil: se subirá sola' : queued + ' fotos guardadas en el móvil: se subirán solas'} cuando vuelva la cobertura.`
    : `${files.length === 1 ? '1 foto añadida' : files.length + ' fotos añadidas'} a «${phase.nombre}».`;
  render();
  window.scrollTo(0, 0);
}
function showNotice() {
  let el = document.getElementById('quick-notice');
  if (!el) {
    el = document.createElement('p');
    el.id = 'quick-notice'; el.className = 'login-message'; el.setAttribute('role', 'status');
    document.querySelector('main.page')?.prepend(el);
  }
  el.textContent = state.message;
}

async function sendProposal(form, trigger) {
  const texto = String(new FormData(form).get('texto') || '').trim();
  const ok = await action(trigger, async () => {
    if (texto.length < 3) throw new Error('Escribe tu petición.');
    await proposeChange(state.sb, token, texto);
    await reloadClient();
  });
  if (ok) { state.message = 'Petición enviada. La empresa te responderá aquí.'; render(); window.scrollTo(0, 0); }
}

async function loadCompany() {
  try {
    const data = await getBusiness(state.sb);
    state.negocio = data.negocio;
    state.obras = data.obras;
    state.plantillas = data.plantillas || [];
    if (!IS_DEMO) state.acceso = await checked(state.sb.rpc('get_owner_access')).catch(() => null);
    parseRoute();
    if (!selected()) state.obraId = visibleJobs().at(0)?.id ?? null;
    state.fatal = false;
  } catch (err) {
    state.error = err.message || 'No se pudo cargar el panel.';
    state.fatal = true;
  }
}

const refreshingJobs = new Set();

function hasActiveForm() {
  if (document.activeElement?.closest?.('form')) return true;
  if (['empresa', 'exportar'].includes(state.route)) return true;
  return Boolean(document.getElementById('f-diario')?.value.trim());
}

function openJobForRefresh() {
  if (isClient || document.visibilityState !== 'visible' || !state.user || !state.negocio ||
    state.loading || state.busy || state.fatal || state.modal || state.auth === 'recovery' ||
    hasActiveForm()) return;
  return state.route === 'obra' ? visibleJobs().find(o => o.id === state.detailId) : selected();
}

async function reloadClient() {
  const data = token ? await getClient(state.sb, token) : null;
  const client = data;
  if (client) {
    const [propuestas] = await Promise.all([getClientProposals(state.sb, token), signClientPhotos(state.sb, token, client)]);
    client.propuestas = propuestas || [];
  }
  state.client = client;
}

let refreshingClient = false;
async function refreshClient() {
  if (!isClient || !state.client || document.visibilityState !== 'visible' || state.busy || state.loading || refreshingClient) return;
  if (document.activeElement?.closest?.('form')) return;
  refreshingClient = true;
  try { await reloadClient(); render(); } catch { /* sin conexión */ }
  finally { refreshingClient = false; }
}
window.addEventListener('focus', refreshClient);
document.addEventListener('visibilitychange', refreshClient);

async function refreshOpenJob() {
  const job = openJobForRefresh();
  if (!job || refreshingJobs.has(job)) return;
  refreshingJobs.add(job);
  try {
    const activity = await getJobActivity(state.sb, job.id);
    if (openJobForRefresh() === job) {
      Object.assign(job, activity);
      render();
    }
  } catch {
    // Keep the open panel usable if the background refresh cannot connect.
  } finally {
    refreshingJobs.delete(job);
  }
}

async function init() {
  state.loading = true;
  state.error = '';
  state.fatal = false;
  render();
  try {
    state.sb ||= connect({
      detectSessionInUrl: !isClient,
      flowType: !isClient && query.has('code') ? 'pkce' : 'implicit',
    });
    if (isClient) {
      await reloadClient();
    } else {
      const fromRecovery = new URLSearchParams(location.hash.slice(1)).get('type') === 'recovery';
      state.sb.auth.onAuthStateChange((event) => {
        if (event === 'PASSWORD_RECOVERY') {
          state.auth = 'recovery';
          if (!state.loading) render();
        } else if (event === 'SIGNED_OUT' && !state.busy) {
          state.user = null;
          state.negocio = null;
          state.obras = [];
          state.obraId = null;
          state.auth = 'login';
          render();
        }
      });
      if (fromRecovery) state.auth = 'recovery';
      const { session } = await checked(state.sb.auth.getSession(), 4000);
      state.user = session?.user ?? null;
      if (state.auth !== 'recovery' && state.user) { await loadCompany(); await refreshQueueCount(); setTimeout(flushPhotoQueue, 500); }
      if (state.auth === 'recovery' && !session) {
        state.auth = 'forgot';
        state.error = 'El enlace de recuperación no es válido o ha caducado. Solicita otro.';
      }
    }
  } catch (err) {
    state.error = err.message || 'No se pudo conectar.';
    state.fatal = true;
  } finally {
    state.loading = false;
    render();
  }
}

function demoBar() {
  if (!IS_DEMO) return '';
  const job = isClient ? null : (state.route === 'obra' ? visibleJobs().find(o => o.id === state.detailId) : selected());
  const clientToken = job?.token || DEMO_TOKENS.bano;
  const companyHref = returnUrl() + (state.client?.obra?.id ? '#/obra/' + state.client.obra.id : '#/obras');
  return `<div class="demo-bar" role="region" aria-label="Demostración"><div class="demo-bar-meta"><span class="demo-brand">Obra<span>/</span>Clara</span><span class="demo-bar-note">Demo · datos de ejemplo</span></div>
    <div class="demo-switch" role="group" aria-label="Ver como">
      <a href="${esc(companyHref)}" ${isClient ? '' : 'aria-current="page"'}>Empresa</a>
      <a href="${esc(clientUrl(clientToken))}" ${isClient ? 'aria-current="page"' : ''}>Cliente</a></div></div>`;
}

function render() {
  const rootEl = document.getElementById('app');
  if (state.loading) rootEl.innerHTML = statusView('Cargando…', isClient ? 'Consultando el estado de tu reforma.' : 'Conectando con Obra Clara.');
  else if (state.fatal) rootEl.innerHTML = statusView(isClient ? 'No se pudo cargar la obra' : 'No se pudo cargar Obra Clara', state.error,
    button('Reintentar', 'id="retry"', 'btn-dark btn-block'));
  else if (isClient) rootEl.innerHTML = viewCliente();
  else if (!state.user || state.auth === 'recovery') rootEl.innerHTML = viewLogin();
  else {
    const views = { hoy: viewHoy, obras: viewObras, obra: viewObra, empresa: viewEmpresa, exportar: viewExportar, fases: viewFases, presupuestos: viewPresupuestos,
      presupuesto: viewPresupuesto, extras: viewExtras, cobros: viewCobros };
    rootEl.innerHTML = (Object.hasOwn(views, state.route) ? views[state.route] : viewHoy)();
  }
  if (IS_DEMO && !state.loading) rootEl.insertAdjacentHTML('afterbegin', demoBar());
  document.body.classList.toggle('read-only', !isClient && !canWrite());
}

function showError(message) {
  state.error = message || '';
  const target = document.getElementById('operation-error');
  if (target) {
    target.hidden = !state.error;
    target.textContent = state.error;
  }
}

async function action(trigger, work) {
  if (state.busy) return false;
  state.busy = true;
  if (trigger) trigger.disabled = true;
  showError('');
  try {
    await work();
    return true;
  } catch (err) {
    const raw = err?.message || '';
    showError(!canWrite() ? 'Tu prueba ha terminado: la app está en modo consulta. Puedes exportar tus datos.'
      : /row-level security|permission denied/i.test(raw) ? 'No tienes permiso para hacer esto.'
      : raw || 'No se pudo completar la operación.');
    return false;
  } finally {
    state.busy = false;
    if (trigger) trigger.disabled = false;
  }
}

async function authenticate(form, trigger) {
  const f = new FormData(form);
  const password = f.get('password');
  state.email = f.get('email')?.trim() ?? state.email;
  const auth = state.sb.auth;
  const ok = await action(trigger, async () => {
    state.message = '';
    if (state.auth === 'forgot') {
      await checked(auth.resetPasswordForEmail(state.email, { redirectTo: returnUrl() }));
      state.message = 'Si existe una cuenta con ese correo, recibirás un enlace para restablecer la contraseña.';
      return;
    }
    if (state.auth === 'recovery') {
      const { user } = await checked(auth.updateUser({ password }));
      state.user = user;
    } else {
      const { user } = await checked(auth.signInWithPassword({ email: state.email, password }));
      state.user = user;
    }
    state.auth = 'login';
    await loadCompany();
  });
  if (ok) { await refreshQueueCount(); render(); flushPhotoQueue(); }
}

const datePlus15 = () => {
  const date = new Date();
  date.setDate(date.getDate() + 15);
  return date.toISOString().slice(0, 10);
};

async function submitOperation(form, trigger) {
  const modal = state.modal;
  if (!modal) return;
  const { type, obra, phase, budget } = modal;
  const sb = state.sb;
  const accept = trigger?.id === 'accept-budget';
  if (accept && !confirm('¿Guardar los cambios y marcar este presupuesto como aceptado? Dejará de poder editarse.')) return;
  const f = new FormData(form);
  const str = name => String(f.get(name) || '').trim();
  let newId, savedBudgetId, nextExtraModal = null;
  if (type === 'password') {
    const password = String(f.get('password') || '');
    const done = await action(trigger, async () => {
      if (password.length < 8) throw new Error('La contraseña debe tener al menos 8 caracteres.');
      if (password !== String(f.get('password2') || '')) throw new Error('Las dos contraseñas no coinciden.');
      await checked(sb.auth.updateUser({ password }));
    });
    if (done) {
      state.modal = null;
      state.message = 'Contraseña cambiada. Úsala la próxima vez que entres.';
      render();
      window.scrollTo(0, 0);
    }
    return;
  }
  const ok = await action(trigger, async () => {
    if (type === 'obra') {
      const draft = modal.jobCreation ??= {};
      const cliente_nombre = str('cliente_nombre'), direccion = str('direccion');
      const tipoVal = str('tipo');
      const choice = draft.choice ??= templateChoices().find(c => c.value === tipoVal);
      const nombre = (str('nombre') || [choice?.nombre || 'Obra', direccion || cliente_nombre].join(' — ')).slice(0, 120);
      if (!draft.obra && !cliente_nombre) throw new Error('Escribe el nombre del cliente.');
      try {
        const result = await createJob(sb, state.negocio.id, {
          nombre, cliente_nombre, cliente_telefono: str('cliente_telefono'),
          direccion, fecha_fin_prevista: str('fecha_fin_prevista'),
        }, draft);
        if (choice && !draft.phasesDone) { await addPhases(sb, { ...result, fases: [] }, choice.fases); draft.phasesDone = true; }
        setLastTipo(tipoVal);
        newId = result.id;
        state.flash = { message: `Obra creada${choice ? ` con pasos de «${choice.nombre}»` : ''}.`,
          share: result.token ? { label: `Mandar a ${firstName(result)} su página`, phone: result.cliente_telefono, text: pageShare(result) } : null };
      } catch (err) {
        if (!draft.obra) throw err;
        form.querySelectorAll('input').forEach(inp => { inp.disabled = true; });
        throw new Error('La obra ya está creada, pero faltan los pasos iniciales. Pulsa Guardar para completar esta misma obra.' +
          (err.message ? ' ' + err.message : ''));
      }
    } else if (type === 'importe-obra') {
      const total = amount(str('total_acordado'));
      const iva = Number(str('iva_acordado') || 21);
      if (total <= 0) throw new Error('Escribe un importe mayor que 0.');
      const base = cents(total / (1 + iva / 100));
      const record = {
        id: modal.budgetId, numero: budgetNumber(), iva, irpf: 0, validez: '', notas: 'Importe acordado con el cliente',
        partidas: [{ concepto: str('concepto_obra') || 'Presupuesto acordado', cantidad: 1, unidad: 'pa', precio: base }],
      };
      try { await saveBudget(sb, obra.id, record); }
      finally { modal.budgetId = record.id; }
      await acceptBudget(sb, record.id);
      state.message = `Importe acordado de ${eur(total)} guardado.`;
    } else if (type === 'fase') {
      const nombre = str('nombre');
      if (!nombre) throw new Error('Introduce el nombre del paso.');
      await addPhases(sb, obra, [nombre]);
    } else if (type === 'plantilla') {
      const choice = templateChoices().find(c => c.value === str('plantilla'));
      if (!choice) throw new Error('Elige unos pasos tipo.');
      await addPhases(sb, obra, choice.fases);
    } else if (type === 'guardar-plantilla' || type === 'nueva-plantilla') {
      const nombre = str('plantilla_nombre');
      const fases = type === 'guardar-plantilla' ? obra.fases.map(f => f.nombre)
        : str('fases').split('\n').map(x => x.trim()).filter(Boolean);
      if (!nombre || nombre.length > 60) throw new Error('Pon un nombre (máximo 60 caracteres).');
      if (!fases.length || fases.length > 30) throw new Error('Debe tener entre 1 y 30 pasos.');
      if (fases.some(x => x.length > 60)) throw new Error('Cada paso puede tener como mucho 60 caracteres.');
      await checked(sb.from('plantillas').insert({ negocio_id: state.negocio.id, nombre, fases }));
      state.message = `Pasos tipo «${nombre}» guardados.`;
    } else if (type === 'estado') {
      const estado = str('estado');
      const nombre = str('nombre');
      if (!nombre || nombre.length > 60) throw new Error('El nombre debe tener entre 1 y 60 caracteres.');
      const descripcion = str('descripcion') || null;
      if (descripcion && descripcion.length > 600) throw new Error('La descripción es demasiado larga (máximo 600 caracteres).');
      const changes = {};
      if (!['pendiente', 'en_curso', 'hecha'].includes(estado)) throw new Error('Elige un estado.');
      if (phase.estado !== estado) Object.assign(changes, { estado, fecha: estado === 'pendiente' ? null : hoy() });
      const other = current(obra);
      if (estado === 'en_curso' && other && other.id !== phase.id) {
        await checked(sb.from('fases').update({ estado: 'pendiente', fecha: null }).eq('id', other.id));
      }
      if ((phase.descripcion || null) !== descripcion) changes.descripcion = descripcion;
      if (phase.nombre !== nombre) changes.nombre = nombre;
      if (Object.keys(changes).length) await checked(sb.from('fases').update(changes).eq('id', phase.id));
    } else if (type === 'foto') {
      const fid = str('fase_id');
      if (!obra.fases.some(f => f.id === fid)) throw new Error('Selecciona un paso de esta obra.');
      await uploadPhoto(sb, state.user.id, obra.id, fid, f.get('imagen'), str('pie'));
    } else if (type === 'propuesta-si' || type === 'propuesta-no') {
      const respuesta = str('respuesta');
      if (respuesta.length > 300) throw new Error('La nota es demasiado larga (máximo 300 caracteres).');
      if (type === 'propuesta-no' && !respuesta) throw new Error('Explica al cliente por qué no es posible.');
      if (type === 'propuesta-si' && (!str('concepto') || str('importe') === '')) throw new Error('Escribe el concepto y el importe.');
      await answerProposal(sb, modal.propuesta.id, type === 'propuesta-si'
        ? { acepta: true, concepto: str('concepto'), importe: amount(str('importe')), respuesta: respuesta || null }
        : { acepta: false, respuesta });
    } else if (type === 'extra' || type === 'pago') {
      const concepto = str('concepto'), importe = amount(str('importe'));
      if (!concepto) throw new Error('Introduce un concepto.');
      if (type === 'extra') {
        const targetObra = obra || visibleJobs().find(j => j.id === str('obra_id'));
        if (!targetObra) throw new Error('Elige una obra.');
        const iva = Number(str('iva_extra') || 0);
        if (!EXTRA_IVA_RATES.some(([rate]) => rate === iva)) throw new Error('Selecciona un IVA válido.');
        if (importe < 0) throw new Error('El importe no puede ser negativo.');
        const { base, total } = extraTotals(importe, iva);
        const ivaNota = iva > 0 ? `Base ${eur(base)} + ${iva}% IVA` : 'IVA incluido';
        const motivo = [str('motivo'), ivaNota].filter(Boolean).join(' · ').slice(0, 300);
        const extra = await checked(sb.from('extras').insert({
          obra_id: targetObra.id, concepto, importe: total, motivo, estado: 'pendiente_aprobacion',
        }).select().single());
        state.obraId = targetObra.id;
        nextExtraModal = { obraId: targetObra.id, extra };
      } else {
        const targetObra = obra || visibleJobs().find(j => j.id === str('obra_id'));
        if (!targetObra) throw new Error('Elige una obra.');
        const cobrado = f.get('cobrado') === 'on';
        if (!cobrado && !str('fecha_prevista')) throw new Error('Pon la fecha en la que toca cobrarlo.');
        await checked(sb.from('pagos').insert({
          obra_id: targetObra.id, concepto, importe, fecha_prevista: cobrado ? hoy() : str('fecha_prevista'), estado: cobrado ? 'pagado' : 'pendiente',
        }).select().single());
        state.obraId = targetObra.id;
        state.message = cobrado ? `Cobro de ${eur(importe)} apuntado.` : `Cobro previsto de ${eur(importe)} apuntado.`;
      }
    } else if (type === 'presupuesto' && budget?.estado !== 'aceptado') {
      const partidas = [...f.keys()].filter(k => k.startsWith('concepto-')).map(k => {
        const i = k.slice('concepto-'.length);
        return { concepto: str(k), cantidad: f.get('cantidad-' + i), unidad: str('unidad-' + i), precio: f.get('precio-' + i) };
      });
      if (!partidas.length || partidas.some(p => !p.concepto)) throw new Error('Añade al menos una partida con concepto.');
      const record = {
        id: modal.budgetId ?? budget?.id, numero: str('numero') || budgetNumber(), iva: f.get('iva'),
        irpf: f.get('irpf'), validez: str('validez'), notas: str('notas'), partidas,
      };
      try { await saveBudget(sb, obra.id, record); }
      finally { modal.budgetId = record.id; }
      if (accept) await acceptBudget(sb, record.id);
      savedBudgetId = record.id;
    }
    state.modal = null;
    await loadCompany();
    if (nextExtraModal) {
      const freshObra = visibleJobs().find(j => j.id === nextExtraModal.obraId) || obra;
      state.modal = { type: 'extra-ok', obra: freshObra, extra: nextExtraModal.extra };
    }
  });
  if (ok) {
    if (newId && !state.fatal) go('#/obra/' + newId);
    else if (savedBudgetId && !state.fatal) go(budgetPath(obra.id, savedBudgetId));
    else {
      render();
      if (state.modal?.type === 'extra-ok') document.querySelector('.modal')?.focus();
      else if (state.message || state.share) window.scrollTo(0, 0);
    }
  }
}

const root = document.getElementById('app');

function openModal(modal) {
  state.modal = modal;
  state.error = '';
  render();
  document.querySelector('.modal')?.focus();
}

root.addEventListener('submit', (e) => {
  e.preventDefault();
  if (e.target.id === 'auth-form') authenticate(e.target, e.submitter);
  else if (e.target.id === 'operation-form') submitOperation(e.target, e.submitter);
  else if (e.target.id === 'empresa-form') saveEmpresa(e.target, e.submitter);
  else if (e.target.id === 'propuesta-form') sendProposal(e.target, e.submitter);
  else if (e.target.id === 'diario-form') publishDiary(e.target, e.submitter);
  else if (e.target.id === 'exportar-form') exportExcel(e.target, e.submitter);
});

root.addEventListener('change', (e) => {
  if (e.target.name === 'iva_acordado') { updateQuickBudgetPreview(); return; }
  if (e.target.name === 'iva_extra') { updateExtraPreview(); return; }
  if (e.target.id === 'f-base' && e.target.value !== '') {
    const ejemplo = EJEMPLOS_FASES[Number(e.target.value)];
    if (ejemplo) document.getElementById('f-fases').value = ejemplo[1].join('\n');
    return;
  }
  if (e.target.id === 'quick-photo' || e.target.classList.contains('quick-photo-input')) { quickPhotos(e.target); return; }
  if (e.target.id === 'f-cobrado') {
    const wrap = document.getElementById('fecha-wrap');
    wrap.hidden = e.target.checked;
    wrap.querySelector('input').required = !e.target.checked;
    return;
  }
  if (e.target.id === 'f-obra' && visibleJobs().some(o => o.id === e.target.value)) {
    state.obraId = e.target.value;
    render();
  }
});

root.addEventListener('input', (e) => {
  if (e.target.id === 'obra-search') {
    state.obraQuery = e.target.value;
    const pos = e.target.selectionStart ?? state.obraQuery.length;
    render();
    const el = document.getElementById('obra-search');
    if (el) { el.focus(); el.setSelectionRange(pos, pos); }
    return;
  }
  if (e.target.id === 'f-total_acordado') { updateQuickBudgetPreview(); return; }
  if (e.target.id === 'f-importe' && state.modal?.type === 'extra') { updateExtraPreview(); return; }
  const part = e.target.closest('.budget-part');
  if (!part) return;
  if (e.target.name?.startsWith('concepto-')) {
    const hit = myParts().find(r => r.concepto.toLowerCase() === e.target.value.trim().toLowerCase());
    const price = part.querySelector('[name^="precio-"]');
    if (hit && !amount(price.value)) {
      price.value = hit.precio;
      const unit = part.querySelector('[name^="unidad-"]');
      if (![...unit.options].some(o => o.value === hit.unidad)) unit.add(new Option(hit.unidad, hit.unidad), 0);
      unit.value = hit.unidad;
    }
  }
  const qty = part.querySelector('[name^="cantidad-"]').value;
  const price = part.querySelector('[name^="precio-"]').value;
  part.querySelector('output').value = eur(amount(qty) * amount(price));
});

root.addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  if (!b || state.busy) return;
  const d = b.dataset;
  const o = state.route === 'obra' ? (visibleJobs().find(item => item.id === state.detailId) || selected()) : selected();
  if (b.id === 'retry') { location.reload(); return; }
  if (b.id === 'clear-obra-search') { state.obraQuery = ''; render(); document.getElementById('obra-search')?.focus(); return; }
  if (d.fillConcept) {
    const inp = document.getElementById('f-concepto');
    if (inp) { inp.value = d.fillConcept; document.getElementById('f-importe')?.focus(); }
    return;
  }
  if (d.fillDiary) {
    const box = document.getElementById('f-diario');
    if (box) {
      const cur = box.value.trim();
      box.value = cur ? `${cur} ${d.fillDiary}` : d.fillDiary;
      box.focus();
      box.setSelectionRange(box.value.length, box.value.length);
    }
    return;
  }
  if (d.viewPhoto && o) {
    const photo = photos(o).find(p => p.id === d.viewPhoto);
    if (photo) openModal({ type: 'ver-foto', obra: o, photo });
    return;
  }
  if (d.photoDel && state.modal?.type === 'ver-foto') {
    const { photo } = state.modal;
    if (!confirm('¿Borrar esta foto? Tu cliente dejará de verla.')) return;
    if (await action(b, async () => {
      await deletePhoto(state.sb, photo);
      state.modal = null;
      await loadCompany();
    })) { state.message = 'Foto borrada.'; render(); window.scrollTo(0, 0); }
    return;
  }
  if (d.auth) {
    state.email = document.getElementById('f-email')?.value.trim() || state.email;
    state.auth = d.auth; state.message = ''; state.error = '';
    render();
  } else if (b.id === 'btn-logout') {
    if (await action(b, async () => {
      await checked(state.sb.auth.signOut());
      state.user = null; state.negocio = null; state.obras = []; state.obraId = null; state.auth = 'login';
      history.replaceState(null, '', returnUrl());
      parseRoute();
    })) render();
  } else if (IS_DEMO && b.id === 'btn-reset-demo') {
    if (!confirm('¿Volver a empezar la demo? Se borrarán los cambios que has hecho.')) return;
    resetDemo();
    state.obraId = null;
    await loadCompany();
    go('#/hoy');
  } else if ('toggleDemo' in d) {
    state.showDemo = !state.showDemo;
    try { localStorage.setItem(hideDemoKey, state.showDemo ? '0' : '1'); } catch {}
    if (!selected()) state.obraId = visibleJobs().at(0)?.id ?? null;
    render();
  } else if (d.obraFilter || d.budgetFilter || d.payFilter) {
    if (d.obraFilter) state.obraFilter = d.obraFilter;
    if (d.budgetFilter) state.budgetFilter = d.budgetFilter;
    if (d.payFilter) state.payFilter = d.payFilter;
    render();
  } else if (d.modal === 'extra-global' && visibleJobs().length) {
    openModal({ type: 'extra', obra: null, pickJob: true });
  } else if (d.modal === 'pago-global' && visibleJobs().length) {
    openModal({ type: 'pago', obra: null, pickJob: true });
  } else if (d.modal && (o || ['obra', 'password', 'nueva-plantilla'].includes(d.modal))) {
    openModal({ type: d.modal, obra: ['obra', 'password', 'nueva-plantilla'].includes(d.modal) ? null : o });
    if (d.modal === 'presupuesto') document.getElementById('f-validez').value = datePlus15();
  } else if ('flushPhotos' in d) {
    if (!navigator.onLine) { state.message = 'Sigue sin cobertura. Se subirán solas en cuanto vuelva.'; render(); return; }
    await flushPhotoQueue();
  } else if ('focusDiary' in d) {
    const box = document.getElementById('f-diario');
    box?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    box?.focus({ preventScroll: true });
  } else if (b.id === 'close-modal') {
    state.modal = null;
    state.error = '';
    render();
  } else if (d.phase && o) {
    const phase = o.fases.find(f => f.id === d.phase);
    if (phase) openModal({ type: 'estado', obra: o, phase });
  } else if (d.phaseState && o) {
    const phase = o.fases.find(f => f.id === d.id);
    if (!phase || phase.estado !== 'en_curso') return;
    const next = o.fases.find(f => f.estado === 'pendiente' && f.orden > phase.orden);
    const before = [phase, next].filter(Boolean).map(f => ({ id: f.id, estado: f.estado, fecha: f.fecha }));
    if (await action(b, async () => {
      await checked(state.sb.from('fases').update({ estado: 'hecha', fecha: hoy() }).eq('id', phase.id));
      if (next) await checked(state.sb.from('fases').update({ estado: 'en_curso', fecha: hoy() }).eq('id', next.id));
      await loadCompany();
    })) {
      state.message = `«${phase.nombre}» terminada${next ? ` y «${next.nombre}» en curso` : ''}.`;
      state.undo = before;
      render();
      window.scrollTo(0, 0);
    }
  } else if (b.id === 'undo-phase' && state.undo) {
    const restore = state.undo;
    if (await action(b, async () => {
      for (const f of [...restore].reverse()) {
        await checked(state.sb.from('fases').update({ estado: f.estado, fecha: f.fecha }).eq('id', f.id));
      }
      await loadCompany();
    })) { state.undo = null; state.message = 'Deshecho: los pasos vuelven a como estaban.'; render(); }
  } else if (b.id === 'edit-budget') {
    const budget = currentBudget();
    if (budget && budget.estado !== 'aceptado') openModal({ type: 'presupuesto', obra: budget.obra, budget });
  } else if (b.id === 'download-budget' || b.id === 'share-budget') {
    const budget = currentBudget();
    if (budget) await action(b, () => exportBudget(budget, b.id === 'share-budget'));
  } else if (b.id === 'mark-budget-accepted') {
    const budget = currentBudget();
    if (budget && budget.estado !== 'aceptado' && confirm('¿Marcar este presupuesto como aceptado por el cliente? Dejará de poder editarse.')) {
      if (await action(b, async () => {
        await acceptBudget(state.sb, budget.id);
        await loadCompany();
      })) render();
    }
  } else if (b.id === 'add-part') {
    const index = state.modal.nextPart ?? document.querySelectorAll('.budget-part').length;
    state.modal.nextPart = index + 1;
    document.getElementById('budget-parts').insertAdjacentHTML('beforeend', budgetPart({ index }));
    document.getElementById('f-concepto-' + index).focus();
  } else if ('removePart' in d) {
    state.modal.nextPart ??= document.querySelectorAll('.budget-part').length;
    b.closest('.budget-part').remove();
  } else if (d.pay) {
    const job = visibleJobs().find(x => x.id === d.obra) || o;
    const payment = job?.pagos.find(p => p.id === d.pay);
    if (!payment) return;
    if (await action(b, async () => {
      const estado = payment.estado === 'pagado' ? 'pendiente' : 'pagado';
      await checked(state.sb.from('pagos').update({ estado }).eq('id', payment.id));
      payment.estado = estado;
    })) { state.message = payment.estado === 'pagado' ? `«${payment.concepto}» cobrado.` : `«${payment.concepto}» vuelve a pendiente.`; render(); }
  } else if (b.id === 'copy-client' && o?.token) {
    const link = clientUrl(o.token);
    try {
      await navigator.clipboard.writeText(link);
      b.innerHTML = I.check;
      setTimeout(() => { if (b.isConnected) b.innerHTML = I.copy; }, 1800);
    } catch { prompt('Copia este enlace:', link); }
  } else if (b.id === 'copy-report' && state.modal?.type === 'parte' && state.modal.obra) {
    const text = buildJobReport(state.modal.obra);
    try {
      await navigator.clipboard.writeText(text);
      b.innerHTML = `${I.check} Copiado`;
      setTimeout(() => { if (b.isConnected) b.innerHTML = `${I.copy} Copiar parte`; }, 1800);
    } catch { prompt('Copia el parte:', text); }
  } else if ('hideTrial' in d && state.acceso) {
    const dias = Math.max(1, Math.ceil((new Date(state.acceso.prueba_fin) - Date.now()) / 86400000));
    try { localStorage.setItem('oc_trial_hidden', trialKey(state.acceso, dias)); } catch {}
    b.closest('.trial-bar')?.remove();
  } else if (b.id === 'delete-job' && !isClient) {
    const job = visibleJobs().find(x => x.id === state.detailId);
    if (!job || !confirm(`¿Eliminar la obra «${job.nombre}»? Se borrarán sus pasos, fotos, novedades, cobros y presupuestos. No se puede deshacer.`)) return;
    if (await action(b, async () => {
      await deleteJob(state.sb, job.id);
      await loadCompany();
    })) {
      history.replaceState(null, '', '#/obras');
      parseRoute();
      state.obraId = visibleJobs().at(0)?.id ?? null;
      state.message = `Obra «${job.nombre}» eliminada.`;
      render();
      window.scrollTo(0, 0);
    }
  } else if (d.phaseMove && state.modal?.type === 'estado') {
    const { obra, phase } = state.modal;
    const sorted = [...obra.fases].sort((a, b) => a.orden - b.orden);
    const other = sorted[sorted.findIndex(f => f.id === phase.id) + Number(d.phaseMove)];
    if (!other) return;
    if (await action(b, async () => {
      await checked(state.sb.from('fases').update({ orden: other.orden }).eq('id', phase.id));
      await checked(state.sb.from('fases').update({ orden: phase.orden }).eq('id', other.id));
      state.modal = null;
      await loadCompany();
    })) render();
  } else if ('phaseDel' in d && state.modal?.type === 'estado') {
    const { obra, phase } = state.modal;
    const fotos = phase.fotos || [];
    if (!confirm(`¿Eliminar «${phase.nombre}»${fotos.length ? ` y sus ${fotos.length} fotos` : ''}? No se puede deshacer.`)) return;
    if (await action(b, async () => {
      const rutas = fotos.map(f => f.ruta).filter(Boolean);
      if (rutas.length && !IS_DEMO) await checked(state.sb.storage.from('obra-fotos').remove(rutas));
      await checked(state.sb.from('fases').delete().eq('id', phase.id));
      state.modal = null;
      await loadCompany();
    })) { state.message = `«${phase.nombre}» eliminada.`; render(); }
  } else if (d.delPlantilla && !isClient) {
    const p = (state.plantillas || []).find(x => x.id === d.delPlantilla);
    if (!p || !confirm(`¿Borrar «${p.nombre}»? Las obras que ya lo usan no cambian.`)) return;
    if (await action(b, async () => {
      await checked(state.sb.from('plantillas').delete().eq('id', p.id));
      await loadCompany();
    })) render();
  } else if (d.diaryDel && !isClient) {
    if (!confirm('¿Borrar esta novedad? Tu cliente dejará de verla.')) return;
    if (await action(b, async () => {
      await checked(state.sb.from('diario').delete().eq('id', d.diaryDel));
      await loadCompany();
    })) render();
  } else if (d.proposal && !isClient) {
    const propuesta = visibleJobs().flatMap(job => (job.propuestas || []).map(p => ({ p, job })))
      .find(x => x.p.id === d.id && x.p.estado === 'enviada');
    if (propuesta) openModal({ type: d.proposal === 'si' ? 'propuesta-si' : 'propuesta-no', obra: propuesta.job, propuesta: propuesta.p });
  } else if (isClient && d.withdraw && state.client) {
    const propuesta = state.client.propuestas?.find(p => p.id === d.withdraw && p.estado === 'enviada');
    if (!propuesta || !confirm('¿Retirar tu petición?')) return;
    if (await action(b, async () => {
      await withdrawProposal(state.sb, token, propuesta.id);
      await reloadClient();
    })) render();
  } else if (isClient && d.decision && state.client) {
    const extra = state.client.extras.find(ex => ex.id === d.id && pendingExtra(ex));
    if (!extra || !confirm((d.decision === 'aprobado' ? '¿Aprobar ' : '¿Rechazar ') + '«' + extra.concepto + '» por ' + eur(extra.importe) + '?')) return;
    if (await action(b, async () => {
      const result = await decideExtra(state.sb, token, extra, d.decision);
      extra.estado = d.decision;
      extra.decidido_en = result?.decidido_en;
      if (result?.pagos) state.client.pagos = result.pagos;
    })) render();
  }
});

parseRoute();
init();
