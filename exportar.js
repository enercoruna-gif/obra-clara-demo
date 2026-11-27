// Exportar datos a Excel (.xlsx) sin librerías externas.
// Un .xlsx es un ZIP con varios XML; aquí se generan a mano (sin compresión),
// lo que basta para que Excel, Numbers, Google Sheets y LibreOffice lo abran.

const enc = new TextEncoder();

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(bytes) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

function zip(files) {
  const parts = [];
  const central = [];
  let offset = 0;
  for (const { name, data } of files) {
    const nameBytes = enc.encode(name);
    const crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true); local.setUint16(6, 0x0800, true);
    local.setUint16(8, 0, true); local.setUint32(14, crc, true);
    local.setUint32(18, data.length, true); local.setUint32(22, data.length, true);
    local.setUint16(26, nameBytes.length, true);
    parts.push(new Uint8Array(local.buffer), nameBytes, data);
    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true); cen.setUint16(4, 20, true); cen.setUint16(6, 20, true); cen.setUint16(8, 0x0800, true);
    cen.setUint32(16, crc, true); cen.setUint32(20, data.length, true); cen.setUint32(24, data.length, true);
    cen.setUint16(28, nameBytes.length, true); cen.setUint32(42, offset, true);
    central.push(new Uint8Array(cen.buffer), nameBytes);
    offset += 30 + nameBytes.length + data.length;
  }
  const centralSize = central.reduce((n, p) => n + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, centralSize, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, new Uint8Array(end.buffer)],
    { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

const xml = v => String(v ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
const colName = i => { let s = ''; for (i++; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + (i - 1) % 26) + s; return s; };

function sheetXml(rows, widths) {
  const body = rows.map((row, r) => `<row r="${r + 1}">${row.map((v, c) => {
    const ref = colName(c) + (r + 1);
    const style = r === 0 ? ' s="1"' : typeof v === 'number' && !Number.isInteger(v) ? ' s="2"' : '';
    if (typeof v === 'number' && Number.isFinite(v)) return `<c r="${ref}"${style}><v>${v}</v></c>`;
    if (v === null || v === undefined || v === '') return '';
    return `<c r="${ref}" t="inlineStr"${style}><is><t xml:space="preserve">${xml(v)}</t></is></c>`;
  }).join('')}</row>`).join('');
  const cols = widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
<cols>${cols}</cols><sheetData>${body}</sheetData></worksheet>`;
}

// sheets: [{ nombre, filas: [[cabeceras…], [valores…], …] }]
export function buildXlsx(sheets) {
  const safe = sheets.map((s, i) => ({ ...s, nombre: s.nombre.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Hoja' + (i + 1) }));
  const files = [
    ['[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
${safe.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}
</Types>`],
    ['_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`],
    ['xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheets>${safe.map((s, i) => `<sheet name="${xml(s.nombre)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
${safe.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}
<Relationship Id="rId${safe.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`],
    ['xl/styles.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.00"/></numFmts>
<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>
<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`],
    ...safe.map((s, i) => {
      const widths = s.filas[0].map((_, c) => Math.min(60, Math.max(10, ...s.filas.map(r => String(r[c] ?? '').length + 2))));
      return [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s.filas, widths)];
    }),
  ];
  return zip(files.map(([name, text]) => ({ name, data: enc.encode(text) })));
}

const fecha = s => {
  if (!s) return '';
  const d = new Date(String(s).length === 10 ? s + 'T12:00:00' : s);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' });
};
const fechaHora = s => (s ? `${fecha(s)} ${new Date(s).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}` : '');
const num = v => Math.round((Number(v) || 0) * 100) / 100;
const ESTADO_FASE = { pendiente: 'Pendiente', en_curso: 'En curso', hecha: 'Terminada' };
const ESTADO_EXTRA = { pendiente_aprobacion: 'Pendiente de aprobación', aprobado: 'Aprobado', rechazado: 'Rechazado' };
const ESTADO_PRESUPUESTO = { borrador: 'Borrador', enviado: 'Enviado', aceptado: 'Aceptado' };
const ESTADO_PROPUESTA = { enviada: 'Esperando respuesta', aceptada: 'Aceptada con precio', rechazada: 'No es posible', retirada: 'Retirada por el cliente' };

// Hojas del Excel a partir de los datos que ya tiene cargados el panel de la empresa.
export function hojasExportacion(negocio, obras, { clientUrl }) {
  const pct = o => (o.fases.length ? Math.round(o.fases.filter(f => f.estado === 'hecha').length / o.fases.length * 100) : 0);
  const totales = p => {
    const base = p.partidas.reduce((t, r) => t + (Number(r.cantidad) || 0) * (Number(r.precio_unitario) || 0), 0);
    const iva = base * (Number(p.iva_pct) || 0) / 100, irpf = base * (Number(p.irpf_pct) || 0) / 100;
    return { base: num(base), iva: num(iva), irpf: num(irpf), total: num(base + iva - irpf) };
  };
  const cobrado = o => num(o.pagos.filter(p => p.estado === 'pagado').reduce((t, p) => t + (Number(p.importe) || 0), 0));
  const pendiente = o => num(o.pagos.filter(p => p.estado !== 'pagado').reduce((t, p) => t + (Number(p.importe) || 0), 0));
  const aprobados = o => num(o.extras.filter(e => e.estado === 'aprobado').reduce((t, e) => t + (Number(e.importe) || 0), 0));
  const fases = o => [...o.fases].sort((a, b) => a.orden - b.orden);
  return [
    { nombre: 'Obras', filas: [
      ['Obra', 'Cliente', 'Teléfono del cliente', 'Dirección', 'Inicio', 'Entrega prevista', 'Progreso %', 'Fase actual',
        'Presupuesto aceptado (€)', 'Extras aprobados (€)', 'Cobrado (€)', 'Pendiente de cobro (€)', 'Enlace del cliente'],
      ...obras.map(o => {
        const aceptado = o.presupuestos.filter(p => p.estado === 'aceptado').reduce((t, p) => t + totales(p).total, 0);
        return [o.nombre, o.cliente_nombre, o.cliente_telefono, o.direccion, fecha(o.fecha_inicio), fecha(o.fecha_fin_prevista), pct(o),
          o.fases.find(f => f.estado === 'en_curso')?.nombre || '', num(aceptado), aprobados(o), cobrado(o), pendiente(o),
          o.token ? clientUrl(o.token) : ''];
      })] },
    { nombre: 'Fases', filas: [['Obra', 'Nº', 'Fase', 'Estado', 'Fecha', 'Descripción', 'Fotos'],
      ...obras.flatMap(o => fases(o).map((f, i) => [o.nombre, i + 1, f.nombre, ESTADO_FASE[f.estado] || f.estado, fecha(f.fecha),
        f.descripcion || '', (f.fotos || []).length]))] },
    { nombre: 'Presupuestos', filas: [['Obra', 'Número', 'Estado', 'Fecha', 'Válido hasta', 'Base (€)', 'IVA %', 'IVA (€)',
      'IRPF %', 'IRPF (€)', 'Total (€)', 'Notas'],
      ...obras.flatMap(o => o.presupuestos.map(p => {
        const t = totales(p);
        return [o.nombre, p.numero, ESTADO_PRESUPUESTO[p.estado] || p.estado, fecha(p.created_at), fecha(p.validez_hasta),
          t.base, num(p.iva_pct), t.iva, num(p.irpf_pct), t.irpf, t.total, p.notas || ''];
      }))] },
    { nombre: 'Partidas y materiales', filas: [['Obra', 'Presupuesto', 'Concepto', 'Cantidad', 'Unidad', 'Precio unitario (€)', 'Importe (€)'],
      ...obras.flatMap(o => o.presupuestos.flatMap(p => p.partidas.map(r => [o.nombre, p.numero, r.concepto, num(r.cantidad), r.unidad,
        num(r.precio_unitario), num((Number(r.cantidad) || 0) * (Number(r.precio_unitario) || 0))])))] },
    { nombre: 'Extras', filas: [['Obra', 'Concepto', 'Motivo', 'Importe (€)', 'Estado', 'Creado', 'Decidido por el cliente'],
      ...obras.flatMap(o => o.extras.map(e => [o.nombre, e.concepto, e.motivo || '', num(e.importe), ESTADO_EXTRA[e.estado] || e.estado,
        fecha(e.created_at), fechaHora(e.decidido_en)]))] },
    { nombre: 'Pagos', filas: [['Obra', 'Concepto', 'Importe (€)', 'Fecha prevista', 'Estado', 'Origen'],
      ...obras.flatMap(o => o.pagos.map(p => [o.nombre, p.concepto, num(p.importe), fecha(p.fecha_prevista),
        p.estado === 'pagado' ? 'Pagado' : 'Pendiente', p.extra_id ? 'Extra aprobado por el cliente' : 'Manual']))] },
    { nombre: 'Diario', filas: [['Obra', 'Fecha', 'Texto'],
      ...obras.flatMap(o => (o.diario || []).map(d => [o.nombre, fechaHora(d.created_at), d.texto]))] },
    { nombre: 'Propuestas del cliente', filas: [['Obra', 'Fecha', 'Propuesta', 'Estado', 'Respuesta de la empresa'],
      ...obras.flatMap(o => (o.propuestas || []).map(p => [o.nombre, fechaHora(p.created_at), p.texto,
        ESTADO_PROPUESTA[p.estado] || p.estado, p.respuesta || '']))] },
    { nombre: 'Fotos', filas: [['Obra', 'Fase', 'Pie de foto', 'Fecha'],
      ...obras.flatMap(o => fases(o).flatMap(f => (f.fotos || []).map(ft => [o.nombre, f.nombre, ft.pie || '', fecha(ft.created_at)])))] },
    { nombre: 'Datos de la exportación', filas: [['Campo', 'Valor'],
      ['Empresa', negocio.nombre], ['Exportado el', fechaHora(new Date().toISOString())],
      ['Obras incluidas', obras.length === 1 ? obras[0].nombre : `${obras.length} obras`],
      ['Nota', 'Las fotos no van dentro del Excel: se ven y se descargan desde cada obra.']] },
  ];
}
