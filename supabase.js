import { IS_DEMO, SUPABASE_ANON_KEY, SUPABASE_URL } from './config.js';
import { createDemoClient } from './demo-backend.js';
// Ejemplos de partida. Nunca se cargan solos: una obra nueva empieza sin fases.
export const EJEMPLOS_FASES = [
  ['Reforma de baño', ['Replanteo y medición', 'Demolición', 'Fontanería', 'Electricidad', 'Alicatado', 'Sanitarios y mampara', 'Remates y limpieza']],
  ['Reforma de cocina', ['Medición y diseño', 'Desmontaje', 'Instalaciones', 'Montaje de muebles', 'Encimera y electrodomésticos', 'Remates']],
  ['Instalación eléctrica', ['Revisión inicial', 'Canalizaciones', 'Cableado', 'Cuadro y protecciones', 'Mecanismos', 'Pruebas y certificado']],
  ['Local comercial', ['Proyecto y licencia', 'Demolición', 'Instalaciones', 'Tabiquería y techos', 'Pintura', 'Mobiliario', 'Entrega']],
  ['Pintura', ['Protección', 'Preparación de paredes', 'Imprimación', 'Pintura', 'Limpieza y entrega']],
];

export const hoy = () => new Date().toISOString().slice(0, 10);
export const clientUrl = (token) => `${location.origin}${location.pathname}?o=${encodeURIComponent(token)}`;
export const returnUrl = () => location.origin + location.pathname;

export function connect(auth) {
  if (IS_DEMO) return createDemoClient();
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) throw new Error('Falta configurar el proyecto de Supabase en config.js.');
  if (!window.supabase?.createClient) throw new Error('No se pudo cargar Supabase.');
  return window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth });
}

export async function checked(request, ms) {
  let timer;
  try {
    const { data, error } = await (ms ? Promise.race([request, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Conexión lenta o sin cobertura. Inténtalo de nuevo.')), ms);
    })]) : request);
    if (error) throw error;
    return data;
  } finally {
    clearTimeout(timer);
  }
}

const read = request => checked(request, 6500);
export const getClient = (sb, token) => read(sb.rpc('get_client_obra', { p_token: token }));
// Propuestas del cliente (desde su enlace) y respuesta de la empresa.
export const getClientProposals = (sb, token) => read(sb.rpc('get_client_propuestas', { p_token: token }));
export const proposeChange = (sb, token, texto) => checked(sb.rpc('proponer_cambio', { p_token: token, p_texto: texto }));
export const withdrawProposal = (sb, token, id) => checked(sb.rpc('retirar_propuesta', { p_token: token, p_id: id }));
export const answerProposal = (sb, id, { acepta, concepto = null, importe = null, respuesta = null }) =>
  checked(sb.rpc('responder_propuesta', {
    p_id: id, p_acepta: acepta, p_concepto: concepto, p_importe: importe, p_respuesta: respuesta,
  }));
// La revisión es la versión del extra que el cliente ha visto; si la empresa
// cambia el importe entretanto, la base de datos rechaza la decisión.
export const decideExtra = (sb, token, extra, decision) => checked(sb.rpc('decide_client_extra', {
  p_token: token, p_extra_id: extra.id, p_decision: decision, p_revision_esperada: extra.revision ?? 1,
}));

async function getActivity(sb, ids) {
  const [extras, pagos, decisiones, propuestas, diario] = await Promise.all([
    read(sb.from('extras').select('*').in('obra_id', ids).order('created_at', { ascending: false })),
    read(sb.from('pagos').select('*').in('obra_id', ids).order('fecha_prevista', { ascending: true })),
    read(sb.from('decisiones').select('*').in('obra_id', ids)),
    read(sb.from('propuestas').select('*').in('obra_id', ids).order('created_at', { ascending: false })),
    read(sb.from('diario').select('*').in('obra_id', ids).order('created_at', { ascending: false })),
  ]);
  return id => ({
    extras: extras.filter(e => e.obra_id === id).map(e => ({
      ...e, decidido_en: decisiones.find(d => d.extra_id === e.id)?.decidido_en ?? null,
    })),
    pagos: pagos.filter(p => p.obra_id === id),
    propuestas: propuestas.filter(p => p.obra_id === id),
    diario: diario.filter(d => d.obra_id === id),
  });
}

export async function getJobActivity(sb, id) {
  return (await getActivity(sb, [id]))(id);
}

export async function getBusiness(sb) {
  const negocio = await checked(sb.rpc('init_owner_negocio'));
  if (!negocio) throw new Error('No se encontró tu empresa.');
  const obras = await read(sb.from('obras').select('*').eq('negocio_id', negocio.id).order('created_at', { ascending: false })) || [];
  const plantillas = await read(sb.from('plantillas').select('*').eq('negocio_id', negocio.id).order('created_at', { ascending: true })) || [];
  if (!obras.length) return { negocio, obras, plantillas };
  const ids = obras.map(o => o.id);
  const [fases, fotos, activityFor, presupuestos] = await Promise.all([
    read(sb.from('fases').select('*').in('obra_id', ids).order('orden', { ascending: true })),
    read(sb.from('fotos').select('*').in('obra_id', ids).order('created_at', { ascending: false })),
    getActivity(sb, ids),
    read(sb.from('presupuestos').select('*').in('obra_id', ids).order('created_at', { ascending: false })),
  ]);
  try { await signCompanyPhotos(sb, fotos); } catch { /* el panel funciona aunque las fotos no carguen */ }
  const preIds = presupuestos.map(p => p.id);
  const partidas = preIds.length ? await read(sb.from('presupuesto_partidas').select('*')
    .in('presupuesto_id', preIds).order('orden', { ascending: true })) : [];
  return {
    negocio,
    plantillas,
    obras: obras.map(o => ({
      ...o,
      fases: fases.filter(f => f.obra_id === o.id).map(f => ({
        ...f, fotos: fotos.filter(ft => ft.fase_id === f.id),
      })),
      ...activityFor(o.id),
      presupuestos: presupuestos.filter(p => p.obra_id === o.id).map(p => ({
        ...p, partidas: partidas.filter(r => r.presupuesto_id === p.id),
      })),
    })),
  };
}

// Una obra nueva empieza sin fases: cada obra es distinta.
export async function createJob(sb, negocioId, fields, draft = {}) {
  draft.obra ??= await checked(sb.from('obras').insert({
    negocio_id: negocioId, nombre: fields.nombre, cliente_nombre: fields.cliente_nombre,
    cliente_telefono: fields.cliente_telefono, direccion: fields.direccion,
    fecha_fin_prevista: fields.fecha_fin_prevista || null,
  }).select().single());
  return draft.obra;
}

// Eliminar una obra creada por error. La base de datos lo impide si el cliente ya decidió algo.
// Primero se borran sus fotos del almacén (con la obra aún existente, para tener permiso).
export async function deleteJob(sb, obraId) {
  const check = await checked(sb.rpc('obra_eliminable', { p_id: obraId }));
  if (!check?.ok) throw new Error(check?.motivo || 'Esta obra no se puede eliminar.');
  const rutas = check.rutas || [];
  if (rutas.length && !IS_DEMO) await checked(sb.storage.from('obra-fotos').remove(rutas));
  return checked(sb.rpc('eliminar_obra', { p_id: obraId }));
}

// Añade fases al final de la obra. Si la obra no tenía ninguna, la primera queda en curso.
export async function addPhases(sb, obra, nombres) {
  const clean = nombres.map(n => String(n || '').trim()).filter(Boolean);
  if (!clean.length) throw new Error('No hay fases que añadir.');
  if (clean.some(n => n.length > 60)) throw new Error('Cada fase puede tener como mucho 60 caracteres.');
  const start = obra.fases.reduce((n, f) => Math.max(n, Number(f.orden) || 0), 0);
  const first = !obra.fases.length;
  await checked(sb.from('fases').insert(clean.map((nombre, i) => ({
    obra_id: obra.id, orden: start + i + 1, nombre,
    estado: first && i === 0 ? 'en_curso' : 'pendiente', fecha: first && i === 0 ? hoy() : null,
  }))));
}

// Reduce la foto a JPEG de 1600 px como máximo: sube antes con cobertura justa y ocupa menos espacio.
async function toJpeg(file) {
  if (!file?.type?.startsWith('image/')) throw new Error('Selecciona una imagen.');
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close?.();
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.8));
    if (blob) return blob;
  } catch { /* formato que el navegador no sabe leer: se sube tal cual si es compatible */ }
  if (['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) return file;
  throw new Error('No se pudo leer la foto. Prueba con otra o hazla de nuevo con la cámara.');
}

export async function uploadPhoto(sb, uid, obraId, fid, file, cap) {
  const bucket = sb.storage.from('obra-fotos');
  if (IS_DEMO) {
    const path = `${obraId}/${newId()}.jpg`;
    await checked(bucket.upload(path, file, { upsert: false }));
    return checked(sb.from('fotos').insert({
      obra_id: obraId, fase_id: fid, image_url: bucket.getPublicUrl(path).data.publicUrl, pie: (cap || '').trim(),
    }).select().single());
  }
  // App real: almacén privado. Ruta «<obra>/<id>.jpg»; el enlace para verla se firma al cargar.
  const blob = await toJpeg(file);
  const ruta = `${obraId}/${newId()}.${blob.type === 'image/png' ? 'png' : blob.type === 'image/webp' ? 'webp' : 'jpg'}`;
  await checked(bucket.upload(ruta, blob, { upsert: false, contentType: blob.type || 'image/jpeg' }));
  return checked(sb.from('fotos').insert({ obra_id: obraId, fase_id: fid, ruta, pie: (cap || '').trim() }).select().single());
}

// Borra una foto concreta (primero fila en BD para respetar RLS y luego archivo en Storage).
export async function deletePhoto(sb, photo) {
  if (IS_DEMO) {
    await checked(sb.from('fotos').delete().eq('id', photo.id));
    return;
  }
  const removed = await checked(sb.from('fotos').delete().eq('id', photo.id).select('id'));
  if (!removed?.length) throw new Error('No se pudo borrar esta foto.');
  if (photo.ruta) await sb.storage.from('obra-fotos').remove([photo.ruta]).catch(() => {});
}

// Enlaces temporales (1 hora) para las fotos privadas que ve la empresa.
async function signCompanyPhotos(sb, fotos) {
  const rutas = fotos.map(f => f.ruta).filter(Boolean);
  if (IS_DEMO || !rutas.length) return;
  const signed = await read(sb.storage.from('obra-fotos').createSignedUrls(rutas, 3600));
  const byPath = new Map((signed || []).filter(x => !x.error && x.signedUrl).map(x => [x.path, x.signedUrl]));
  for (const f of fotos) if (f.ruta) f.image_url = byPath.get(f.ruta) || null;
}

// Enlaces temporales para el cliente: los firma la función «fotos-cliente» tras comprobar su enlace.
export async function signClientPhotos(sb, token, client) {
  const fotos = (client?.fases || []).flatMap(f => f.fotos || []);
  if (IS_DEMO || !fotos.some(f => f.ruta)) return;
  try {
    const { data, error } = await sb.functions.invoke('fotos-cliente', { body: { token } });
    if (error) throw error;
    for (const f of fotos) if (f.ruta) f.image_url = data?.fotos?.[f.ruta] || null;
  } catch {
    for (const f of fotos) if (f.ruta) f.image_url = null; // sin fotos antes que un error en toda la vista
  }
}

const IMAGE_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
function newId() {
  return crypto.randomUUID ? crypto.randomUUID()
    : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, c => (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16));
}

// Logo de la empresa: bucket público «logos», un archivo nuevo cada vez (sin sobrescribir).
export async function uploadLogo(sb, negocioId, file) {
  const ext = IMAGE_TYPES[file?.type];
  if (!ext) throw new Error('El logo debe ser una imagen JPG, PNG o WebP.');
  if (file.size > 1024 * 1024) throw new Error('El logo no puede pasar de 1 MB.');
  const path = `${negocioId}/${newId()}.${ext}`;
  const bucket = sb.storage.from('logos');
  await checked(bucket.upload(path, file, { upsert: false, contentType: file.type }));
  return bucket.getPublicUrl(path).data.publicUrl;
}

export const saveBusiness = (sb, id, fields) => checked(sb.from('negocios').update(fields).eq('id', id).select().single());

export const BUDGET_IVA_RATES = [21, 10];

export async function saveBudget(sb, obraId, p) {
  const iva = Number(p.iva);
  if (!BUDGET_IVA_RATES.includes(iva)) throw new Error('Selecciona un IVA del 21 % o del 10 %.');
  const header = {
    obra_id: obraId, numero: p.numero, iva_pct: iva,
    irpf_pct: Number(p.irpf) || 0, validez_hasta: p.validez || null,
    notas: (p.notas || '').trim() || null,
  };
  if (p.id) await checked(sb.from('presupuestos').update(header).eq('id', p.id));
  else {
    const data = await checked(sb.from('presupuestos').insert({ ...header, estado: 'borrador' }).select().single());
    p.id = data.id;
  }
  const existing = await read(sb.from('presupuesto_partidas').select('id,orden').eq('presupuesto_id', p.id));
  const lastOrder = existing.reduce((max, row) => Math.max(max, row.orden), 0);
  const rows = p.partidas.map((r, i) => ({
    presupuesto_id: p.id, orden: lastOrder + i + 1, concepto: r.concepto.trim(),
    cantidad: Number(r.cantidad) || 0, unidad: r.unidad || 'ud', precio_unitario: Number(r.precio) || 0,
  })).filter(r => r.concepto || r.precio_unitario || r.cantidad);
  if (rows.length) await checked(sb.from('presupuesto_partidas').insert(rows));
  if (existing.length) {
    const removed = await checked(sb.from('presupuesto_partidas').delete().eq('presupuesto_id', p.id)
      .in('id', existing.map(row => row.id)).select('id'));
    if (removed.length !== existing.length) throw new Error('No se pudieron quitar las partidas anteriores.');
  }
}
