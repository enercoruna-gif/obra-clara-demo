// Backend de demostración: imita las partes de Supabase que usa Obra Clara,
// pero todo vive en la pestaña del navegador (sessionStorage).
// - Cambiar entre vista Empresa y Cliente conserva los cambios.
// - Recargar la página, abrir otra pestaña o pulsar «Reiniciar demo» vuelve al inicio.
// No hay red, cuentas ni base de datos: nadie ve lo que hace otra persona.

const KEY = 'oc_demo_v1';
const USER_ID = 'demo-usuario';
export const DEMO_TOKENS = { bano: 'demo-marta-calle-real-12', cocina: 'demo-andres-cocina', pintura: 'demo-lucia-pintura' };

const pad = n => String(n).padStart(2, '0');
const day = (offset) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const at = (offset, hour = 10, minute = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  d.setHours(hour, minute, 0, 0);
  return d.toISOString();
};
let lastStamp = 0;
const stamp = () => { lastStamp = Math.max(Date.now(), lastStamp + 1); return new Date(lastStamp).toISOString(); };
const uid = () => (crypto.randomUUID ? crypto.randomUUID()
  : 'id-' + Math.random().toString(16).slice(2) + Date.now().toString(16));
const clone = v => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
const photo = id => `https://images.unsplash.com/${id}?auto=format&fit=crop&w=1080&q=80`;
const PHASES = ['Presupuesto', 'Demolición', 'Instalaciones', 'Alicatado', 'Remates', 'Entrega'];

function seed() {
  const db = { negocios: [], obras: [], fases: [], fotos: [], extras: [], pagos: [], decisiones: [], presupuestos: [], presupuesto_partidas: [], propuestas: [], diario: [], plantillas: [] };
  const negocio = {
    id: 'demo-negocio', owner_id: USER_ID, nombre: 'Tu Empresa de Reformas', logo_url: null,
    color_principal: '#0f766e', color_secundario: '#0f172a', telefono: '', direccion: 'A Coruña',
    horario: 'Lunes a viernes · 08:30 a 19:00', maps_url: '', created_at: at(-60),
    texto_bienvenida: 'Aquí puedes consultar la información que tu empresa comparta sobre el avance de tu obra.',
  };
  db.negocios.push(negocio);
  db.plantillas.push(
    { id: uid(), negocio_id: negocio.id, nombre: 'Baño completo', created_at: at(-50),
      fases: ['Replanteo', 'Demolición', 'Fontanería y electricidad', 'Alicatado', 'Sanitarios y mampara', 'Remates y limpieza'] },
    { id: uid(), negocio_id: negocio.id, nombre: 'Cambio de cuadro eléctrico', created_at: at(-40),
      fases: ['Revisión', 'Sustitución del cuadro', 'Pruebas', 'Certificado'] },
  );

  const addJob = (key, o, phases) => {
    const obra = {
      id: 'demo-obra-' + key, negocio_id: negocio.id, token: DEMO_TOKENS[key], cliente_telefono: '',
      es_demo: false, created_at: at(o.inicio, 9), fecha_inicio: day(o.inicio), ...o.campos,
    };
    db.obras.push(obra);
    phases.forEach(([estado, offset], i) => db.fases.push({
      id: `demo-fase-${key}-${i + 1}`, obra_id: obra.id, orden: i + 1, nombre: PHASES[i], estado,
      fecha: estado === 'pendiente' ? null : day(offset), created_at: obra.created_at,
    }));
    return obra;
  };
  const fase = (key, n) => `demo-fase-${key}-${n}`;
  const addPhoto = (obra, key, n, img, pie, offset) => db.fotos.push({
    id: uid(), obra_id: obra.id, fase_id: fase(key, n), image_url: photo(img), pie, created_at: at(offset, 12),
  });
  const addExtra = (obra, e) => {
    const extra = { id: uid(), obra_id: obra.id, motivo: '', revision: 1, ...e };
    db.extras.push(extra);
    return extra;
  };
  const addPay = (obra, p) => db.pagos.push({ id: uid(), obra_id: obra.id, extra_id: null, created_at: at(-20), ...p });
  const addBudget = (obra, b, partidas) => {
    const p = { id: uid(), obra_id: obra.id, pdf_url: null, aceptado_en: null, updated_at: b.created_at, ...b };
    db.presupuestos.push(p);
    partidas.forEach(([concepto, cantidad, unidad, precio_unitario], i) => db.presupuesto_partidas.push({
      id: uid(), presupuesto_id: p.id, orden: i + 1, concepto, cantidad, unidad, precio_unitario, created_at: b.created_at,
    }));
  };
  const year = new Date().getFullYear();

  // 1. Baño en curso, con un extra esperando al cliente.
  const bano = addJob('bano', { inicio: -15, campos: {
    nombre: 'Reforma de baño — Calle Real 12', cliente_nombre: 'Marta', direccion: 'Calle Real 12, A Coruña',
    fecha_fin_prevista: day(6),
  } }, [['hecha', -17], ['hecha', -13], ['hecha', -7], ['en_curso', -2], ['pendiente'], ['pendiente']]);
  const describe = (key, n, texto) => { db.fases.find(f => f.id === fase(key, n)).descripcion = texto; };
  describe('bano', 2, 'Retirada de azulejos, sanitarios y plato antiguo. Saneado de paredes y suelo.');
  describe('bano', 3, 'Fontanería nueva en multicapa, desagües y puntos de luz estancos.');
  describe('bano', 4, 'Porcelánico 60×120 en paredes y suelo, tono gris claro elegido en tienda.');
  addPhoto(bano, 'bano', 1, 'photo-1503387762-592deb58ef4e', 'Plano de distribución y replanteo', -17);
  addPhoto(bano, 'bano', 2, 'photo-1528696334500-245a1b1b67f4', 'Picado y retirada de escombro', -13);
  addPhoto(bano, 'bano', 3, 'photo-1607472586893-edb57bdc0e39', 'Fontanería nueva y prueba de presión', -8);
  addPhoto(bano, 'bano', 3, 'photo-1758101755915-462eddc23f57', 'Cuadro eléctrico y puntos de luz', -7);
  addPhoto(bano, 'bano', 4, 'photo-1628602813485-4e8b09442e98', 'Colocación del revestimiento cerámico', -2);
  addPhoto(bano, 'bano', 4, 'photo-1611066415956-91ab6f1f57cc', 'Porcelánico en zona de ducha', -1);
  const mampara = addExtra(bano, {
    concepto: 'Mampara de cristal templado con perfil negro', importe: 340, estado: 'aprobado', created_at: at(-4, 17),
    motivo: 'Cambio respecto al modelo estándar para combinar con la grifería.',
  });
  db.decisiones.push({ id: uid(), extra_id: mampara.id, obra_id: bano.id, decision: 'aprobado', decidido_en: at(-3, 21, 14) });
  addExtra(bano, {
    concepto: 'Espejo LED antivaho (80 × 70 cm)', importe: 195, estado: 'pendiente_aprobacion', created_at: at(-1, 18),
    motivo: 'Sustituye al espejo básico. Incluye interruptor táctil.',
  });
  addPay(bano, { concepto: 'Señal de inicio y materiales', importe: 1650, fecha_prevista: day(-15), estado: 'pagado' });
  addPay(bano, { concepto: 'Fin de instalaciones', importe: 1400, fecha_prevista: day(-7), estado: 'pagado' });
  addPay(bano, { concepto: 'Entrega y remates', importe: 1739.4, fecha_prevista: day(6), estado: 'pendiente' });
  addPay(bano, { concepto: 'Extra aprobado: ' + mampara.concepto, importe: 340, fecha_prevista: day(6),
    estado: 'pendiente', extra_id: mampara.id, created_at: at(-3, 21, 14) });
  addBudget(bano, { numero: `PRE-${year}-001`, iva_pct: 10, irpf_pct: 0, validez_hasta: day(-5), estado: 'aceptado',
    aceptado_en: at(-18), created_at: at(-20), notas: 'Incluye retirada de escombros y limpieza final.' }, [
    ['Demolición y retirada de escombro', 1, 'ud', 620],
    ['Fontanería y desagües', 1, 'ud', 1150],
    ['Electricidad y puntos de luz', 1, 'ud', 480],
    ['Alicatado y solado', 22, 'm²', 42],
    ['Plato de ducha, inodoro y lavabo', 1, 'ud', 1180],
  ]);

  db.diario.push(
    { id: uid(), obra_id: bano.id, texto: 'Terminada la fontanería y la prueba de presión. Todo correcto.', created_at: at(-7, 18) },
    { id: uid(), obra_id: bano.id, texto: 'Empezamos el alicatado. El porcelánico ha llegado en el tono elegido.', created_at: at(-2, 17, 30) },
    { id: uid(), obra_id: bano.id, texto: 'Alicatado de la zona de ducha casi terminado. Mañana seguimos con el suelo.', created_at: at(-1, 18, 10) },
  );
  db.propuestas.push({ id: uid(), obra_id: bano.id, texto: 'Cambiar el plato de ducha por uno de resina antideslizante',
    estado: 'rechazada', respuesta: 'Ahora no es posible: el proveedor tarda cuatro semanas y retrasaría la entrega.',
    extra_id: null, created_at: at(-6, 20), respondida_en: at(-5, 9) });

  // 2. Cocina recién empezada, con presupuesto en borrador.
  const cocina = addJob('cocina', { inicio: -3, campos: {
    nombre: 'Cocina — Rúa Galera 8', cliente_nombre: 'Andrés', direccion: 'Rúa Galera 8, A Coruña',
    fecha_fin_prevista: day(25),
  } }, [['hecha', -4], ['en_curso', -1], ['pendiente'], ['pendiente'], ['pendiente'], ['pendiente']]);
  addPhoto(cocina, 'cocina', 1, 'photo-1503387762-592deb58ef4e', 'Medición y plano de la cocina', -4);
  addExtra(cocina, {
    concepto: 'Dos enchufes adicionales en la isla', importe: 120, estado: 'pendiente_aprobacion', created_at: at(0, 9),
  });
  addPay(cocina, { concepto: 'Señal de inicio', importe: 900, fecha_prevista: day(-3), estado: 'pagado' });
  db.propuestas.push({ id: uid(), obra_id: cocina.id, texto: '¿Se puede añadir una toma USB en la encimera, junto a la cafetera?',
    estado: 'enviada', respuesta: null, extra_id: null, created_at: at(0, 8, 40), respondida_en: null });
  addPay(cocina, { concepto: 'Fin de instalaciones', importe: 1500, fecha_prevista: day(12), estado: 'pendiente' });
  addBudget(cocina, { numero: `PRE-${year}-002`, iva_pct: 10, irpf_pct: 0, validez_hasta: day(12), estado: 'borrador',
    created_at: at(-1), notas: null }, [
    ['Desmontaje de cocina existente', 1, 'ud', 380],
    ['Instalación eléctrica de cocina', 1, 'ud', 690],
    ['Montaje de muebles', 1, 'ud', 540],
  ]);

  // 3. Obra terminada.
  const pintura = addJob('pintura', { inicio: -40, campos: {
    nombre: 'Pintura de vivienda — Av. Finisterre', cliente_nombre: 'Lucía', direccion: 'Av. de Finisterre, A Coruña',
    fecha_fin_prevista: day(-26),
  } }, [['hecha', -42], ['hecha', -38], ['hecha', -34], ['hecha', -30], ['hecha', -28], ['hecha', -26]]);
  addPhoto(pintura, 'pintura', 6, 'photo-1584622650111-993a426fbf0a', 'Acabado final tras la limpieza', -26);
  addPay(pintura, { concepto: 'Pago al empezar', importe: 1200, fecha_prevista: day(-40), estado: 'pagado' });
  addPay(pintura, { concepto: 'Pago final tras la entrega', importe: 1150, fecha_prevista: day(-6), estado: 'pendiente' });
  return db;
}

function load() {
  let reloaded = false;
  try { reloaded = performance.getEntriesByType('navigation')[0]?.type === 'reload'; } catch {}
  try {
    if (reloaded) sessionStorage.removeItem(KEY);
    const saved = sessionStorage.getItem(KEY);
    if (saved) return JSON.parse(saved);
  } catch {}
  return seed();
}

let db = load();
const uploads = new Map();

function persist() {
  sessionStorage.setItem(KEY, JSON.stringify(db));
}
export function resetDemo() {
  try { sessionStorage.removeItem(KEY); } catch {}
  db = seed();
}

const DEFAULTS = {
  obras: () => ({ token: 'demo-' + uid().replace(/-/g, '').slice(0, 20), es_demo: false, fecha_inicio: day(0), cliente_telefono: '', direccion: '' }),
  fases: () => ({ estado: 'pendiente', fecha: null }),
  extras: () => ({ estado: 'pendiente_aprobacion', motivo: '', revision: 1 }),
  pagos: () => ({ estado: 'pendiente', extra_id: null }),
  presupuestos: () => ({ estado: 'borrador', aceptado_en: null, pdf_url: null, notas: null }),
  presupuesto_partidas: () => ({ orden: 1, unidad: 'ud', cantidad: 1, precio_unitario: 0 }),
  fotos: () => ({ pie: '' }),
};
const fail = message => ({ data: null, error: { message } });

// Un único punto por el que pasa cada cambio: si no cabe en la pestaña, se deshace.
function mutate(change) {
  const before = JSON.stringify(db);
  try {
    const result = change();
    try { persist(); }
    catch {
      db = JSON.parse(before);
      return fail('La demo no tiene más espacio en esta pestaña (fotos demasiado grandes). Usa «Reiniciar demo».');
    }
    return result;
  } catch (err) {
    db = JSON.parse(before);
    return fail(err.message || 'No se pudo completar la operación.');
  }
}

class Query {
  constructor(table) {
    this.table = table; this.op = 'select'; this.cols = '*'; this.filters = []; this.sorts = [];
    this.returning = null; this.one = false;
  }
  select(cols = '*') {
    if (this.op === 'select') this.cols = cols; else this.returning = cols;
    return this;
  }
  insert(rows) { this.op = 'insert'; this.payload = rows; return this; }
  update(values) { this.op = 'update'; this.payload = values; return this; }
  delete() { this.op = 'delete'; return this; }
  eq(col, value) { this.filters.push(row => row[col] === value); return this; }
  in(col, values) { const set = new Set(values); this.filters.push(row => set.has(row[col])); return this; }
  order(col, { ascending = true } = {}) { this.sorts.push([col, ascending]); return this; }
  single() { this.one = true; return this; }
  then(resolve, reject) { return Promise.resolve().then(() => this.run()).then(resolve, reject); }

  rows() { return (db[this.table] ||= []).filter(row => this.filters.every(f => f(row))); }
  shape(rows, cols) {
    const sorted = [...rows].sort((a, b) => {
      for (const [col, asc] of this.sorts) {
        if (a[col] === b[col]) continue;
        if (a[col] == null) return 1;
        if (b[col] == null) return -1;
        return (a[col] < b[col] ? -1 : 1) * (asc ? 1 : -1);
      }
      return 0;
    });
    const fields = cols === '*' ? null : cols.split(',').map(s => s.trim());
    const out = sorted.map(r => fields ? Object.fromEntries(fields.map(f => [f, r[f]])) : r);
    if (!this.one) return { data: clone(out), error: null };
    return out.length === 1 ? { data: clone(out[0]), error: null } : fail('No se encontró el registro.');
  }
  run() {
    if (this.op === 'select') return this.shape(this.rows(), this.cols);
    return mutate(() => {
      let affected = [];
      if (this.op === 'insert') {
        const list = Array.isArray(this.payload) ? this.payload : [this.payload];
        affected = list.map(values => ({ id: uid(), created_at: stamp(), ...(DEFAULTS[this.table]?.() || {}), ...values }));
        if (this.table === 'presupuestos') affected.forEach(r => { r.updated_at = r.created_at; });
        db[this.table].push(...affected);
      } else if (this.op === 'update') {
        affected = this.rows();
        for (const row of affected) {
          if (this.table === 'extras' && ['concepto', 'importe', 'motivo'].some(k => k in this.payload && this.payload[k] !== row[k])) {
            if (row.estado !== 'pendiente_aprobacion') throw new Error('El extra ya tiene una decisión del cliente.');
            row.revision = (row.revision || 1) + 1;
          }
          Object.assign(row, this.payload);
          if (this.table === 'presupuestos') row.updated_at = stamp();
        }
      } else {
        affected = this.rows();
        const gone = new Set(affected);
        db[this.table] = db[this.table].filter(r => !gone.has(r));
      }
      return this.returning ? this.shape(affected, this.returning) : { data: null, error: null };
    });
  }
}

function clientView(token) {
  const obra = db.obras.find(o => o.token === String(token || '').trim());
  if (!obra) return null;
  const negocio = db.negocios.find(n => n.id === obra.negocio_id);
  const byDate = (a, b) => (a.created_at < b.created_at ? 1 : -1);
  return clone({
    negocio: (({ nombre, logo_url, color_principal, color_secundario, telefono, direccion, horario, maps_url, texto_bienvenida }) =>
      ({ nombre, logo_url, color_principal, color_secundario, telefono, direccion, horario, maps_url, texto_bienvenida }))(negocio),
    obra: (({ id, token, nombre, cliente_nombre, direccion, fecha_inicio, fecha_fin_prevista }) =>
      ({ id, token, nombre, cliente_nombre, direccion, fecha_inicio, fecha_fin_prevista }))(obra),
    fases: db.fases.filter(f => f.obra_id === obra.id).sort((a, b) => a.orden - b.orden).map(f => ({
      id: f.id, orden: f.orden, nombre: f.nombre, estado: f.estado, fecha: f.fecha, descripcion: f.descripcion ?? null,
      fotos: db.fotos.filter(ft => ft.fase_id === f.id).sort(byDate)
        .map(({ id, ruta, image_url, pie, created_at }) => ({ id, ruta, image_url, pie, created_at })),
    })),
    extras: db.extras.filter(e => e.obra_id === obra.id).sort(byDate).map(e => ({
      id: e.id, concepto: e.concepto, importe: e.importe, motivo: e.motivo, estado: e.estado, revision: e.revision,
      decidido_en: db.decisiones.find(d => d.extra_id === e.id)?.decidido_en ?? null,
    })),
    pagos: clientPayments(obra.id),
    diario: (db.diario || []).filter(d => d.obra_id === obra.id).sort(byDate).slice(0, 60)
      .map(({ id, texto, created_at }) => ({ id, texto, created_at })),
  });
}
const clientPayments = obraId => db.pagos.filter(p => p.obra_id === obraId)
  .sort((a, b) => (a.fecha_prevista < b.fecha_prevista ? -1 : 1))
  .map(({ id, concepto, importe, fecha_prevista, estado }) => ({ id, concepto, importe, fecha_prevista, estado }));

function decide({ p_token, p_extra_id, p_decision, p_revision_esperada }) {
  return mutate(() => {
    if (!['aprobado', 'rechazado'].includes(p_decision)) throw new Error('Decisión no válida.');
    const obra = db.obras.find(o => o.token === String(p_token || '').trim());
    if (!obra) throw new Error('Enlace no disponible.');
    const extra = db.extras.find(e => e.id === p_extra_id && e.obra_id === obra.id);
    if (!extra) throw new Error('Extra no disponible.');
    if (extra.estado !== 'pendiente_aprobacion') throw new Error('Este extra ya tiene una respuesta.');
    if (p_revision_esperada != null && extra.revision !== p_revision_esperada) {
      throw new Error('El extra ha cambiado. Actualiza la página y revisa el importe de nuevo.');
    }
    const decidido_en = stamp();
    extra.estado = p_decision;
    db.decisiones.push({ id: uid(), extra_id: extra.id, obra_id: obra.id, decision: p_decision, decidido_en });
    if (p_decision === 'aprobado') db.pagos.push({
      id: uid(), obra_id: obra.id, extra_id: extra.id, concepto: 'Extra aprobado: ' + extra.concepto,
      importe: extra.importe, fecha_prevista: obra.fecha_fin_prevista || day(0), estado: 'pendiente', created_at: decidido_en,
    });
    return { data: { extra_id: extra.id, estado: p_decision, decidido_en, pagos: clientPayments(obra.id) }, error: null };
  });
}

const proposalView = p => (({ id, texto, estado, respuesta, extra_id, created_at, respondida_en }) =>
  ({ id, texto, estado, respuesta, extra_id, created_at, respondida_en }))(p);
const obraForToken = token => db.obras.find(o => o.token === String(token || '').trim());

function propose({ p_token, p_texto }) {
  return mutate(() => {
    const texto = String(p_texto || '').trim();
    if (texto.length < 3 || texto.length > 500) throw new Error('Escribe tu propuesta (entre 3 y 500 caracteres).');
    const obra = obraForToken(p_token);
    if (!obra) throw new Error('Enlace no disponible.');
    const mine = (db.propuestas ||= []).filter(p => p.obra_id === obra.id);
    if (mine.filter(p => p.estado === 'enviada').length >= 5) throw new Error('Tienes 5 propuestas esperando respuesta. Espera a que la empresa conteste.');
    const p = { id: uid(), obra_id: obra.id, texto, estado: 'enviada', respuesta: null, extra_id: null, created_at: stamp(), respondida_en: null };
    db.propuestas.push(p);
    return { data: proposalView(p), error: null };
  });
}
function withdraw({ p_token, p_id }) {
  return mutate(() => {
    const obra = obraForToken(p_token);
    const p = obra && (db.propuestas || []).find(x => x.id === p_id && x.obra_id === obra.id);
    if (!p) throw new Error('Propuesta no disponible.');
    if (p.estado !== 'enviada') throw new Error('La empresa ya ha respondido a esta propuesta.');
    Object.assign(p, { estado: 'retirada', respondida_en: stamp() });
    return { data: { id: p.id, estado: 'retirada' }, error: null };
  });
}
function answer({ p_id, p_acepta, p_concepto, p_importe, p_respuesta }) {
  return mutate(() => {
    const p = (db.propuestas || []).find(x => x.id === p_id);
    if (!p) throw new Error('Propuesta no disponible.');
    if (p.estado !== 'enviada') throw new Error('Esta propuesta ya no espera respuesta.');
    const respuesta = String(p_respuesta || '').trim() || null;
    if (p_acepta) {
      const concepto = String(p_concepto || '').trim();
      if (concepto.length < 3) throw new Error('Escribe el concepto del extra.');
      if (!(p_importe >= 0)) throw new Error('Indica un importe válido.');
      const extra = { id: uid(), obra_id: p.obra_id, concepto, importe: Math.round(p_importe * 100) / 100,
        motivo: respuesta || 'A propuesta del cliente: ' + p.texto.slice(0, 200), estado: 'pendiente_aprobacion', revision: 1, created_at: stamp() };
      db.extras.push(extra);
      Object.assign(p, { estado: 'aceptada', extra_id: extra.id, respuesta, respondida_en: stamp() });
      return { data: { id: p.id, estado: 'aceptada', extra_id: extra.id }, error: null };
    }
    if (!respuesta) throw new Error('Explica al cliente por qué no es posible.');
    Object.assign(p, { estado: 'rechazada', respuesta, respondida_en: stamp() });
    return { data: { id: p.id, estado: 'rechazada' }, error: null };
  });
}

// Reduce la foto para que quepa en la pestaña (unos 100–200 KB).
async function shrink(file) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1280 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  return canvas.toDataURL('image/jpeg', 0.72);
}

export function createDemoClient() {
  const session = { user: { id: USER_ID, email: 'demo@obraclara.invalid' } };
  return {
    auth: {
      getSession: async () => ({ data: { session }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      signOut: async () => ({ error: null }),
    },
    from: table => new Query(table),
    rpc: async (name, args = {}) => {
      if (name === 'init_owner_negocio') return { data: clone(db.negocios[0]), error: null };
      if (name === 'get_client_obra') return { data: clientView(args.p_token), error: null };
      if (name === 'decide_client_extra') return decide(args);
      if (name === 'get_client_propuestas') {
        const obra = obraForToken(args.p_token);
        return { data: obra ? clone((db.propuestas || []).filter(p => p.obra_id === obra.id)
          .sort((a, b) => (a.created_at < b.created_at ? 1 : -1)).map(proposalView)) : null, error: null };
      }
      if (name === 'proponer_cambio') return propose(args);
      if (name === 'get_owner_access') return { data: { estado: 'activo', puede_leer: true, puede_escribir: true }, error: null };
      if (name === 'obra_eliminable') {
        return db.decisiones.some(d => d.obra_id === args.p_id)
          ? { data: { ok: false, motivo: 'El cliente ya ha aprobado o rechazado extras en esta obra. Se conserva para mantener ese registro.' }, error: null }
          : { data: { ok: true, rutas: [] }, error: null };
      }
      if (name === 'eliminar_obra') return mutate(() => {
        if (db.decisiones.some(d => d.obra_id === args.p_id)) throw new Error('El cliente ya ha aprobado o rechazado extras en esta obra.');
        const obra = db.obras.find(o => o.id === args.p_id);
        if (!obra) throw new Error('Obra no disponible.');
        for (const t of ['fases', 'fotos', 'extras', 'pagos', 'propuestas', 'diario']) db[t] = (db[t] || []).filter(r => r.obra_id !== obra.id);
        const pres = new Set(db.presupuestos.filter(p => p.obra_id === obra.id).map(p => p.id));
        db.presupuesto_partidas = db.presupuesto_partidas.filter(r => !pres.has(r.presupuesto_id));
        db.presupuestos = db.presupuestos.filter(p => p.obra_id !== obra.id);
        db.obras = db.obras.filter(o => o.id !== obra.id);
        return { data: { eliminada: obra.nombre }, error: null };
      });
      if (name === 'retirar_propuesta') return withdraw(args);
      if (name === 'responder_propuesta') return answer(args);
      return fail('Función no disponible en la demo.');
    },
    storage: {
      from: () => ({
        upload: async (path, file) => {
          if (!file?.type?.startsWith('image/')) return fail('Selecciona una imagen.');
          try { uploads.set(path, await shrink(file)); }
          catch { return fail('No se pudo leer la imagen.'); }
          return { data: { path }, error: null };
        },
        getPublicUrl: path => ({ data: { publicUrl: uploads.get(path) || '' } }),
      }),
    },
  };
}
