let pendingJsPdf;

export function loadJsPdf() {
  if (window.jspdf && window.jspdf.jsPDF) return Promise.resolve(window.jspdf.jsPDF);
  if (window.jsPDF) return Promise.resolve(window.jsPDF);
  pendingJsPdf ??= new Promise(function (resolve, reject) {
    const s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/jspdf@2.5.2/dist/jspdf.umd.min.js';
    s.crossOrigin = 'anonymous';
    s.onload = function () {
      const Ctor = (window.jspdf && window.jspdf.jsPDF) || window.jsPDF;
      if (!Ctor) reject(new Error('No se pudo cargar el generador de PDF'));
      else resolve(Ctor);
    };
    s.onerror = function () { reject(new Error('No se pudo cargar el generador de PDF')); };
    document.head.appendChild(s);
  }).catch(err => { pendingJsPdf = null; throw err; });
  return pendingJsPdf;
}

export function buildPresupuestoPdfDoc(JsPDF, sel, n, p, tot, { ini, euro, preLongDate, fDT, issued }) {
  const doc = new JsPDF({ unit: 'mm', format: 'a4' });
  const m = 16, right = doc.internal.pageSize.getWidth() - m;
  let y = m;
  const bottom = doc.internal.pageSize.getHeight() - m;
  function ensureSpace(height) {
    if (y + height > bottom) { doc.addPage(); y = m; }
  }
  const muted = [107, 110, 102], ink = [17, 17, 17], lime = [217, 242, 107];
  doc.setFillColor(ink[0], ink[1], ink[2]);
  doc.roundedRect(m, y, 12, 12, 2, 2, 'F');
  doc.setTextColor(lime[0], lime[1], lime[2]);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.text(ini(n.nombre) || 'OC', m + 6, y + 7.4, { align: 'center' });
  doc.setTextColor(ink[0], ink[1], ink[2]);
  doc.setFontSize(12);
  doc.text(String(n.nombre || ''), m + 15, y + 5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(muted[0], muted[1], muted[2]);
  const meta = [n.direccion, n.telefono, n.horario].filter(Boolean).join('\n');
  if (meta) doc.text(meta, m + 15, y + 9);
  doc.setFillColor(lime[0], lime[1], lime[2]);
  const kicker = 'PRESUPUESTO';
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  const kw = doc.getTextWidth(kicker) + 6;
  doc.roundedRect(right - kw, y, kw, 6, 3, 3, 'F');
  doc.setTextColor(ink[0], ink[1], ink[2]);
  doc.text(kicker, right - kw / 2, y + 4.2, { align: 'center' });
  doc.setFontSize(12);
  doc.text(String(p.numero || ''), right, y + 13, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(muted[0], muted[1], muted[2]);
  let headRight = 'Fecha: ' + preLongDate(issued);
  if (p.estado === 'aceptado' && p.aceptado_en) headRight += '\nAceptado: ' + fDT(p.aceptado_en);
  doc.text(headRight, right, y + 17.5, { align: 'right' });
  y += 28;
  doc.setDrawColor(ink[0], ink[1], ink[2]);
  doc.setLineWidth(0.9);
  doc.line(m, y, right, y);
  y += 8;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  doc.setTextColor(muted[0], muted[1], muted[2]);
  doc.text('CLIENTE', m, y);
  doc.text('OBRA', m + 90, y);
  y += 5;
  doc.setFontSize(10);
  doc.setTextColor(ink[0], ink[1], ink[2]);
  doc.text(String(sel.cliente_nombre || ''), m, y);
  const obraLines = doc.splitTextToSize(String(sel.nombre || ''), 88);
  doc.text(obraLines, m + 90, y);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(muted[0], muted[1], muted[2]);
  let yL = y + 5, yR = y + (obraLines.length * 4.2);
  if (sel.cliente_telefono) { doc.text(String(sel.cliente_telefono), m, yL); yL += 4; }
  if (sel.direccion) {
    const dL = doc.splitTextToSize(String(sel.direccion), 88);
    doc.text(dL, m + 90, yR);
    yR += dL.length * 4;
  }
  y = Math.max(yL, yR) + 8;

  const cols = { n: m, c: m + 8, cant: right - 70, pu: right - 42, imp: right - 2 };
  const qtyWidth = 28;
  const conceptWidth = cols.cant - qtyWidth - 2 - cols.c;
  doc.setFillColor(ink[0], ink[1], ink[2]);
  doc.rect(m, y, right - m, 7, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(lime[0], lime[1], lime[2]);
  const hy = y + 4.8;
  doc.text('#', cols.n + 1, hy);
  doc.text('Concepto', cols.c, hy);
  doc.text('Cant.', cols.cant, hy, { align: 'right' });
  doc.text('Precio ud.', cols.pu, hy, { align: 'right' });
  doc.text('Importe', cols.imp, hy, { align: 'right' });
  y += 7;
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(ink[0], ink[1], ink[2]);
  (p.partidas || []).forEach(function (r, i) {
    doc.setFontSize(8);
    const concept = doc.splitTextToSize(String(r.concepto || ''), conceptWidth);
    const cant = String(r.cantidad).replace('.', ',') + ' ' + (r.unidad || '');
    const quantity = doc.splitTextToSize(cant, qtyWidth);
    const rowH = Math.max(concept.length, quantity.length) * 4.2 + 3;
    ensureSpace(rowH);
    doc.text(String(i + 1), cols.n + 1, y + 4.5);
    doc.text(concept, cols.c, y + 4.5);
    doc.text(quantity, cols.cant, y + 4.5, { align: 'right' });
    doc.text(euro(r.precio), cols.pu, y + 4.5, { align: 'right' });
    doc.text(euro(Number(r.cantidad || 0) * Number(r.precio || 0)), cols.imp, y + 4.5, { align: 'right' });
    y += rowH;
    doc.setDrawColor(236, 237, 232);
    doc.setLineWidth(0.2);
    doc.line(m, y, right, y);
  });

  ensureSpace(8 + 5.5 * (tot.irpf ? 3 : 2) + 2 + 7);
  y += 8;
  const tx = right - 62;
  const row = function (label, val, bold) {
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(bold ? 11 : 9);
    doc.setTextColor(ink[0], ink[1], ink[2]);
    doc.text(label, tx, y);
    doc.text(val, cols.imp, y, { align: 'right' });
    y += bold ? 7 : 5.5;
  };
  row('Base', euro(tot.base));
  row('IVA ' + tot.iva + '%', euro(tot.ivaImp));
  if (tot.irpf) row('Retención IRPF ' + tot.irpf + '%', '- ' + euro(tot.irpfImp));
  doc.setDrawColor(ink[0], ink[1], ink[2]);
  doc.setLineWidth(0.6);
  doc.line(tx, y - 2, right, y - 2);
  y += 2;
  row('Total', euro(tot.total), true);

  y += 6;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(63, 74, 31);
  function condition(text, gap) {
    for (const line of doc.splitTextToSize(text, right - m)) {
      ensureSpace(4);
      doc.text(line, m, y);
      y += 4;
    }
    y += gap;
  }
  if (p.validez) {
    condition('Validez: este presupuesto es válido hasta el ' + preLongDate(p.validez) + '.', 3);
  }
  if (p.notas) {
    condition(String(p.notas), 6);
  }
  ensureSpace(28);
  doc.setFillColor(241, 242, 236);
  doc.roundedRect(m, y, right - m, 28, 3, 3, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  doc.setTextColor(muted[0], muted[1], muted[2]);
  doc.text('ACEPTADO POR EL CLIENTE', m + 4, y + 6);
  const slots = ['Nombre', 'Fecha', 'Firma'];
  const slotW = (right - m - 16) / 3;
  slots.forEach(function (label, i) {
    const x = m + 4 + i * (slotW + 4);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7);
    doc.text(label, x, y + 12);
    doc.setDrawColor(ink[0], ink[1], ink[2]);
    doc.setLineWidth(0.3);
    doc.line(x, y + 22, x + slotW - 4, y + 22);
  });
  return doc;
}
