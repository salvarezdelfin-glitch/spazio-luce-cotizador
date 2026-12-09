// Calidad de lo que se guarda y opciones de una misma cotización.
//
// 1) Revisar lo importado: después de leer un PDF, Excel, Word o foto, y otra vez al guardar, la app
//    avisa de renglones que se ven raros (concepto que es una unidad, sin precio, sección que parece
//    una descripción o un nombre). Solo avisa: no cambia nada.
// 2) Opciones A / B / C: cada opción es su propia cotización (con su PDF y su folio SL-0008, SL-0008-B…)
//    pero comparten grupo. En Mis cotizaciones se ven juntas y el seguimiento se hace una sola vez;
//    al ganar una, se ofrece cerrar las demás.
// Usa app.js (sbInsert, sbUpdate, refreshAll, editQuote…) y ciclo.js (cicloModal, cicloQ…).

const UNIDADES_SUELTAS = new Set(['lte', 'lote', 'ml', 'm', 'm2', 'm²', 'm3', 'pza', 'pzas', 'pieza', 'piezas', 'kg', 'jgo', 'juego', 'serv', 'servicio', 'un', 'und', 'unidad', 'ud', 'cto', 'pto', 'punto', 'salida']);

function problemasRenglones(rows) {
  const out = [];
  const secciones = {};
  rows.forEach(r => { if (r.section) secciones[r.section] = (secciones[r.section] || 0) + 1; });
  rows.forEach((r, i) => {
    const nombre = String(r.name || '').trim();
    const norm = nombre.toLowerCase().replace(/[.\s]/g, '');
    const n = i + 1;
    if (!nombre) return;
    if (nombre.length <= 2 || UNIDADES_SUELTAS.has(norm)) out.push({ n, nombre, aviso: 'el concepto parece una unidad, no un trabajo o producto' });
    if (/^Renglón \d+ \(revisar la descripción\)$/.test(nombre)) out.push({ n, nombre, aviso: 'el PDF trae la descripción partida: el importe se leyó bien, falta escribir qué es' });
    const importe = Number(r.importe != null ? r.importe : (Number(r.qty) || 0) * (Number(r.price) || 0));
    if (!(importe > 0)) out.push({ n, nombre, aviso: 'no tiene precio (importe $0)' });
    else if (importe >= 5000000) out.push({ n, nombre, aviso: 'el importe es enorme (' + fmtMoney(importe) + '): ¿se movió un punto o una coma?' });
    if (r.section) {
      const s = String(r.section).trim();
      if (s.length > 70) out.push({ n, nombre, aviso: 'la sección es muy larga (parece una descripción, no un título)' });
      else if (secciones[r.section] === 1 && rows.length > 3 && /^[A-ZÁÉÍÓÚÑ.\s]{12,}$/.test(s) && s.split(/\s+/).length >= 3)
        out.push({ n, nombre, aviso: 'la sección «' + s + '» tiene un solo renglón: ¿es un nombre en vez de un título?' });
    }
  });
  return out;
}

// ---------- Revisión justo después de importar ----------
function filasPresuEnPantalla() {
  return [...document.querySelectorAll('#presupuestoRows .presu-row')].map(r => ({
    section: r.querySelector('.ps-section').value.trim(), name: r.querySelector('.ps-name').value.trim(),
    qty: parseFloat(r.querySelector('.ps-qty').value) || 0, price: parseFloat(r.querySelector('.ps-price').value) || 0,
  }));
}
function filasCotEnPantalla() {
  return [...document.querySelectorAll('#productRows > .product-row')].map(r => ({
    name: (r.querySelector('.p-name') || {}).value || '', qty: parseFloat((r.querySelector('.p-qty') || {}).value) || 0, price: parseFloat((r.querySelector('.p-price') || {}).value) || 0,
  }));
}
function revisarImportado(tipo) {
  const rows = tipo === 'presu' ? filasPresuEnPantalla() : filasCotEnPantalla();
  if (!rows.length) return;
  const total = rows.reduce((s, r) => s + r.qty * r.price, 0);
  const prob = problemasRenglones(rows.map(r => Object.assign({}, r, { importe: r.qty * r.price })));
  // ¿Lo leído suma lo mismo que dice el documento? (también cuenta si el documento trae IVA aparte)
  const dichos = window.__importTotales || []; window.__importTotales = null;
  let cruce = null;
  if (dichos.length && total > 0) {
    // Un mismo archivo puede traer varias cotizaciones: también cuenta si lo leído suma todos sus totales juntos.
    const todos = dichos.concat(dichos.length > 1 ? [dichos.reduce((s, x) => s + x, 0)] : []);
    const coincide = todos.some(d => [total, total * 1.16, total / 1.16].some(x => Math.abs(d - x) <= 1));
    cruce = coincide ? { ok: true, texto: 'La suma coincide con el total del documento.' }
      : { ok: false, texto: `El documento dice ${fmtMoney(dichos[dichos.length - 1])} y lo leído suma ${fmtMoney(total)} (diferencia de ${fmtMoney(Math.abs(dichos[dichos.length - 1] - total))}). Puede faltar un renglón o haber uno repetido.` };
  }
  // «Subir archivo y generar la cotización»: se pide solo para quién es y se genera; los avisos van en la misma ventana.
  if (window.__subirDirecto && tipo === 'presu') { window.__subirDirecto = false; modalListoParaGenerar(rows.length, total, prob, cruce); return; }
  if (!prob.length && (!cruce || cruce.ok)) { showToast(`Se leyeron ${rows.length} renglones por ${fmtMoney(total)}. ${cruce ? cruce.texto : 'Revísalos antes de generar.'}`); return; }
  cicloModal({
    titulo: 'Revisa lo que se leyó', sub: `${rows.length} renglones · suma ${fmtMoney(total)}`,
    html: `<p class="ciclo-p">${prob.length ? 'Todo se leyó, pero estos renglones se ven raros. Corrígelos en la lista antes de generar la cotización:' : 'Revisa la lista antes de generar la cotización.'}</p>
      ${cruce && !cruce.ok ? `<div class="ciclo-aviso"><b>Compara con el documento.</b> ${escapeHtml(cruce.texto)}</div>` : ''}
      ${prob.slice(0, 10).map(p => `<div class="quote-row"><div class="revision-txt"><b>Renglón ${p.n}</b> · ${escapeHtml(p.nombre)}<br><span class="quote-meta">${escapeHtml(p.aviso)}</span></div></div>`).join('')}
      ${prob.length > 10 ? `<p class="ciclo-p">…y ${prob.length - 10} más.</p>` : ''}`,
    botones: [{ texto: 'Entendido, los reviso', fn: cicloCerrarModal }],
  });
}
// ---------- Lectura de PDF: limpiezas y total del documento ----------
// Líneas de resumen (p. ej. «CORTINA 1 … $13,435.35», «ARTÍCULOS EXTRAS») que repiten lo ya leído y duplicarían el importe.
function quitarResumenes(rows) {
  const out = [];
  rows.forEach(r => {
    const imp = (Number(r.qty) || 0) * (Number(r.price) || 0);
    const parecidoResumen = /^\s*(total|subtotal|resumen|cortinas?\s*\d*|persianas?\s*\d*|art[ií]culos?\s+extras?)\s*$/i.test(String(r.name || ''));
    let acum = 0, repite = false;
    for (let k = out.length - 1; k >= 0 && !repite; k--) {
      acum += (Number(out[k].qty) || 0) * (Number(out[k].price) || 0);
      const largo = out.length - k;
      // Solo si además el nombre parece un resumen («CORTINA 1», «ARTÍCULOS EXTRAS»…): un renglón normal puede coincidir por casualidad.
      if (parecidoResumen && imp > 0 && Math.abs(acum - imp) <= 0.06 && largo >= 1) repite = true;
    }
    if (!repite) out.push(r);
  });
  return out;
}
const PALABRAS_DE_SECCION = /INSTALACI|EL[EÉ]CTR|PLOMER|ALBA[ÑN]|IMPERMEAB|CARPINT|HERRER|ACABAD|PINTURA|MATERIAL|MANO DE OBRA|CORTINA|PERSIANA|PISO|MURO|ILUMINACI|CANCEL|MUEBLE|ANUNCIO|SUMINISTRO|OBRA CIVIL|DESMANT/i;
function limpiarSecciones(rows, texto) {
  const veces = s => (String(texto).split(s).length - 1);
  rows.forEach(r => {
    const s = String(r.section || '').trim();
    if (!s) return;
    const esTitulo = /^(SPAZIO LUCE|OBRA PRESUPUESTO|PRESUPUESTO|COTIZACI[OÓ]N|CONDICIONES?)\b/i.test(s);
    const esNombre = veces(s) >= 2 && /^[A-ZÁÉÍÓÚÑ ]{8,}$/.test(s) && s.split(/\s+/).length >= 3 && !PALABRAS_DE_SECCION.test(s);   // nombre de persona repetido en el encabezado
    if (esTitulo || esNombre) r.section = '';
  });
  return rows;
}
// Totales que el propio documento dice (renglones con «TOTAL», sin los «SUBTOTAL»).
function totalesDelDocumento(texto) {
  const t = [];
  String(texto || '').split('\n').forEach(l => {
    if (!/\btotal\b/i.test(l) || /sub\s*-?\s*total/i.test(l)) return;
    const m = [...l.matchAll(/\$?\s*(\d{1,3}(?:,\d{3})+\.\d{2}|\d+\.\d{2})/g)];
    if (m.length) t.push(parseFloat(m[m.length - 1][1].replace(/,/g, '')));
  });
  return t;
}
(function enlazarLecturaPdf() {
  const orig = window.parsePdfPages;
  if (typeof orig !== 'function') return;
  window.parsePdfPages = function () {
    const r = orig.apply(this, arguments);
    try {
      r.rows = limpiarSecciones(quitarResumenes(r.rows || []), r.fullText);
      window.__importTotales = totalesDelDocumento(r.fullText);
    } catch (e) { console.warn('limpieza PDF', e); }
    return r;
  };
})();

(function enlazarImportadores() {
  const envolver = (nombre, tipo) => {
    const orig = window[nombre];
    if (typeof orig !== 'function') return;
    window[nombre] = async function () {
      const r = await orig.apply(this, arguments);
      try { revisarImportado(tipo); } catch (e) { console.warn('revisión', e); }
      return r;
    };
  };
  ['presuImportPdf', 'presuImportExcel', 'presuImportDocx', 'presuImportImagen'].forEach(n => envolver(n, 'presu'));
  ['handlePdfImport', 'handleExcelImport', 'handleImagenImport'].forEach(n => envolver(n, 'cot'));
})();

// ---------- Opciones A / B / C ----------
function cicloBaseFolio(f) { return String(f || '').replace(/-[A-Z]$/, ''); }
function cicloGrupo(q) { return q.grupo_id ? (window.__cotizaciones || []).filter(x => x.grupo_id === q.grupo_id) : [q]; }
function cicloEsLider(q) {
  if (!q.grupo_id) return true;
  const vivas = cicloGrupo(q).filter(x => cicloEtapa(x) === 'espera').sort((a, b) => String(a.opcion || 'A').localeCompare(String(b.opcion || 'A')));
  return !!vivas.length && vivas[0].id === q.id;
}
function cicloNuevaOpcion(id) {
  const q = cicloQ(id);
  if (!q) return;
  const usadas = new Set(cicloGrupo(q).map(x => x.opcion || 'A'));
  const letra = 'ABCDEFGHIJ'.split('').find(l => !usadas.has(l));
  if (!letra) { showToast('Ya hay demasiadas opciones de esta cotización'); return; }
  cicloModal({
    titulo: `Crear la opción ${letra}`, sub: `${escapeHtml(q.client)} · ${escapeHtml(cicloBaseFolio(q.folio))}`,
    html: `<p class="ciclo-p">Se copia esta cotización completa como <b>opción ${letra}</b> (folio ${escapeHtml(cicloBaseFolio(q.folio))}-${letra}) y se abre para que cambies lo que quieras: otro producto, otro precio, otra marca…
      Cada opción tiene su propio PDF. En Mis cotizaciones se ven juntas y el seguimiento se hace una sola vez.</p>`,
    botones: [
      { texto: `Crear opción ${letra}`, fn: async () => {
        cicloCerrarModal();
        const grupo = q.grupo_id || ('g' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6));
        if (!q.grupo_id && !(await sbUpdate('cotizaciones', q.id, { grupo_id: grupo, opcion: 'A' }))) { showToast('No se pudo crear la opción, revisa tu conexión'); return; }
        const copia = { folio: cicloBaseFolio(q.folio) + '-' + letra, client: q.client, phone: q.phone, email: q.email, address: q.address, note: q.note, items: q.items,
          subtotal: q.subtotal, iva: q.iva, total: q.total, iva_incluido: q.iva_incluido, condiciones: q.condiciones, estatus: 'Enviada', generado_por: currentUser.email, grupo_id: grupo, opcion: letra };
        const res = await sbInsert('cotizaciones', copia);
        if (!res || !res[0]) { showToast('No se pudo crear la opción (¿ya existe ese folio?)'); return; }
        await refreshAll();
        showToast(`Opción ${letra} creada: cámbiale lo que haga falta y guarda`);
        editQuote(res[0].id);
      } },
      { texto: 'Cancelar', clase: 'link-btn', fn: cicloCerrarModal },
    ],
  });
}
// Al ganar una opción, ofrece cerrar las otras.
async function cicloCerrarHermanas(id) {
  const q = cicloQ(id);
  if (!q || !q.grupo_id) return;
  const otras = cicloGrupo(q).filter(x => x.id !== id && ['espera', 'pormandar'].includes(cicloEtapa(x)));
  if (!otras.length) return;
  if (!confirm(`Esta cotización tenía ${otras.length} opción(es) más.\n\n¿Marcarlas como perdidas porque eligió la opción ${q.opcion || 'A'}?`)) return;
  for (const o of otras) await sbUpdate('cotizaciones', o.id, { estatus: 'Rechazada', motivo_perdido: 'Eligió la opción ' + (q.opcion || 'A'), fecha_cierre: hoyISO(), proximo_contacto: null });
  await refreshAll();
}

// ---------- Margen interno de una cotización (solo para ustedes: nunca se imprime ni se manda) ----------
// Compara lo vendido (sin IVA) contra el costo LAB del catálogo, renglón por renglón. Solo cuenta los renglones
// cuyo producto está en el catálogo y tiene costo; la instalación de persianas no se cuenta. Los presupuestos
// a mano no traen costo, así que ahí no se puede calcular.
let MARGEN_MINIMO = 30;   // % — se puede cambiar en «Revisar datos» y se guarda en la tabla ajustes
let __catalogoPorNombre = null;
function catalogoPorNombre() {
  if (__catalogoPorNombre) return __catalogoPorNombre;
  const m = new Map();
  Object.keys(CATALOG).forEach(dept => (CATALOG[dept] || []).forEach(p => { if (!m.has(p.name)) m.set(p.name, p); }));
  return (__catalogoPorNombre = m);
}
function margenCotizacion(q) {
  const idx = catalogoPorNombre();
  const k = q.iva_incluido === false ? 1 : 1.16;
  let venta = 0, costo = 0, ventaTotal = 0;
  (q.items || []).forEach(it => {
    const imp = Number(it.importe) || 0;
    ventaTotal += imp / k;
    const c = idx.get(it.name);
    if (!c) return;
    let cost = null, imp2 = imp;
    if (it.cajas != null && c.labBox != null) cost = c.labBox * Number(it.cajas);
    else if (it.m2 != null && it.qty == null && c.labPerM2 != null) { cost = c.labPerM2 * Number(it.m2); imp2 = imp - (Number(it.installFee) || 0); }
    else if (it.qty != null && c.lab != null) cost = c.lab * Number(it.qty);
    if (cost == null) return;
    venta += imp2 / k; costo += cost;
  });
  return { venta, costo, margen: venta > 0 ? (venta - costo) / venta : null, cobertura: ventaTotal > 0 ? venta / ventaTotal : 0 };
}
function margenInternoHtml(q) {
  const m = margenCotizacion(q);
  if (m.margen == null || m.cobertura < 0.3) return '';
  const pct = Math.round(m.margen * 100);
  const cls = pct >= MARGEN_MINIMO ? 'ok' : pct >= MARGEN_MINIMO - 8 ? 'medio' : 'mal';
  return `<div class="margen-interno margen-${cls}"><b>Margen interno estimado: ${pct} %</b> (meta ${MARGEN_MINIMO} %) · ganarías unos ${fmtMoney(m.venta - m.costo)} sin IVA.
    <small>Solo lo ven ustedes: no sale en el PDF. Calculado con el ${Math.round(m.cobertura * 100)} % de la cotización (productos con costo conocido).${pct < MARGEN_MINIMO ? ' Está por debajo de la meta: revisa el precio antes de mandarla.' : ''}</small></div>`;
}
async function cargarMargenMinimo() {
  const aj = (await sbSelectRaw('ajustes')) || [];
  const f = aj.find(a => a.clave === 'margen_minimo');
  if (f && Number(f.valor) > 0 && Number(f.valor) < 100) MARGEN_MINIMO = Number(f.valor);
  return aj;
}
async function guardarMargenMinimo() {
  const v = parseFloat(cicloVal('margenMinInput'));
  if (!(v > 0 && v < 100)) { showToast('Escribe un porcentaje entre 1 y 99'); return; }
  const aj = (await sbSelectRaw('ajustes')) || [];
  const f = aj.find(a => a.clave === 'margen_minimo');
  const ok = f ? await sbUpdate('ajustes', f.id, { valor: v }) : !!(await sbInsert('ajustes', { clave: 'margen_minimo', valor: v }));
  if (!ok) { showToast('No se pudo guardar, revisa tu conexión'); return; }
  MARGEN_MINIMO = v; showToast('Margen mínimo guardado: ' + v + ' %'); renderRevision();
}

// ---------- Copia en Excel de una cotización (solo lo que lleva el PDF: sin costos ni márgenes) ----------
function bajarExcelCotizacion(id) {
  const q = cicloQ(id);
  if (!q) return;
  const items = q.items || [];
  const hayPU = items.some(it => it.price != null && it.qty != null);
  const hayUn = items.some(it => it.unit);
  const hayCant = items.some(it => it.qty != null || it.cajas != null || it.m2 != null);
  const cab = ['No.', 'Sección', 'Concepto'].concat(hayUn ? ['Unidad'] : []).concat(hayCant ? ['Cantidad'] : []).concat(hayPU ? ['P. Unitario'] : []).concat(['Importe']);
  const filas = [
    ['SPAZIO LUCE'], ['Cotización ' + q.folio], ['Cliente', q.client], ['Proyecto', q.address || ''], ['Fecha', new Date(q.fecha).toLocaleDateString('es-MX')], [],
    cab,
  ];
  items.forEach((it, i) => {
    const f = [i + 1, it.section || '', it.name || ''];
    if (hayUn) f.push(it.unit || '');
    if (hayCant) f.push(it.cajas != null || (it.m2 != null && it.qty == null) ? cantidadVisible(it) : (it.qty != null ? Number(it.qty) : ''));
    if (hayPU) f.push(it.price != null && it.qty != null ? Number(it.price) : '');
    f.push(Number(it.importe) || 0);
    filas.push(f);
  });
  filas.push([], new Array(cab.length - 2).fill('').concat(['TOTAL', Number(q.total) || 0]));
  const ws = XLSX.utils.aoa_to_sheet(filas);
  ws['!cols'] = cab.map(c => ({ wch: c === 'Concepto' ? 60 : c === 'Sección' ? 22 : c === 'No.' ? 6 : 14 }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Cotización');
  const limpio = s => String(s || '').replace(/[\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim();
  XLSX.writeFile(wb, `Cotizacion ${limpio(q.folio)} - ${limpio(q.client)}.xlsx`);
  showToast('Excel descargado en tu carpeta Descargas');
}

// ---------- PDF sin renglones: escaneos/fotos (OCR) y explicación clara ----------
// Marca si el último PDF leído no traía texto (es una foto o un escaneo).
(function enlazarLecturaPdfSinTexto() {
  const orig = window.readPdfPages;
  if (typeof orig !== 'function') return;
  window.readPdfPages = async function () {
    const p = await orig.apply(this, arguments);
    window.__pdfLeidoOk = true;   // el archivo sí se pudo abrir (si falla, la propia importación ya explicó el error)
    // Poco texto por página = el cuerpo es una imagen (escaneo, foto o un PDF hecho por la propia app, que solo trae encabezado y pie).
    window.__pdfSinTexto = p.reduce((s, l) => s + l.join('').length, 0) / Math.max(1, p.length) < 250;
    return p;
  };
})();
function explicarPdfSinRenglones(trasOcr) {
  cicloModal({
    titulo: 'No encontré renglones con precio en este archivo',
    html: `<p class="ciclo-p">${trasOcr ? 'Lo leí como imagen, pero no logré distinguir una tabla con cantidades y precios.' : 'El PDF se abrió bien, pero no trae una tabla con conceptos y precios que yo pueda leer.'} Prueba con una de estas opciones:</p>
      <ol class="ciclo-pasos">
        <li><b>Si tienes el Excel</b> de ese mismo documento, súbelo: es lo más seguro.</li>
        <li><b>Si es una foto o captura</b> de la cotización, súbela como imagen (PNG o JPG), derecha y con buena luz.</li>
        <li><b>Si es un presupuesto en PDF</b> hecho en computadora y aun así no sale, <b>mándame ese archivo</b> y ajusto el lector para ese formato.</li>
        <li><b>Si no tienes nada de eso</b>, escribe los renglones a mano (los conceptos largos caben) o descarga el formato de Excel y llénalo.</li>
      </ol>`,
    botones: [
      { texto: 'Descargar el formato de Excel', fn: () => { const a = document.createElement('a'); a.href = 'assets/Formato-Spazio-Luce.xlsx'; a.download = 'Formato-Spazio-Luce.xlsx'; document.body.appendChild(a); a.click(); a.remove(); } },
      { texto: 'Entendido', clase: 'btn-ghost-sm', fn: cicloCerrarModal },
    ],
  });
}
async function importarPdfEscaneado(file, destino) {
  showToast('Este PDF es una imagen (escaneo o foto). Lo leo con el lector de texto: tarda un poco…');
  const pdf = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
  const lineas = [];
  const paginas = Math.min(pdf.numPages, 6);
  for (let p = 1; p <= paginas; p++) {
    const page = await pdf.getPage(p), vp = page.getViewport({ scale: 2.2 });
    const c = document.createElement('canvas'); c.width = vp.width; c.height = vp.height;
    await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
    const blob = await new Promise(r => c.toBlob(r, 'image/png'));
    lineas.push(...await leerImagenLineas(new File([blob], 'pagina-' + p + '.png', { type: 'image/png' }), pc => showToast(`Leyendo la página ${p} de ${paginas}… ${pc} %`)));
  }
  const { rows, fullText } = parseLineasImagen(lineas);
  if (!rows.length) { explicarPdfSinRenglones(true); return; }
  if (destino === 'presu') {
    rows.forEach(addPresuRow);
    const meta = extractDocMeta(fullText);
    if (meta.cliente) presuSetMetaIfEmpty('presuClient', meta.cliente.replace(/\s{2,}.*/, '').replace(/^[^\p{L}]+/u, '').replace(/[^\p{L}\p{N}]+$/u, ''));
    if (meta.proyecto) presuSetMetaIfEmpty('presuProject', meta.proyecto);
  } else rows.forEach(addProductRow);
  window.__importTotales = totalesDelDocumento(fullText);
  revisarImportado(destino);
}
(function enlazarPdfSinRenglones() {
  [['presuImportPdf', 'presu'], ['handlePdfImport', 'cot']].forEach(([nombre, destino]) => {
    const prev = window[nombre];
    if (typeof prev !== 'function') return;
    const cuenta = () => destino === 'presu' ? document.querySelectorAll('#presupuestoRows .presu-row').length : document.querySelectorAll('#productRows > .product-row').length;
    window[nombre] = async function (file) {
      window.__pdfSinTexto = false; window.__pdfLeidoOk = false;
      const antes = cuenta();
      const r = await prev.apply(this, arguments);
      if (cuenta() > antes) return r;
      if (!window.__pdfLeidoOk) return r;   // el PDF no se pudo abrir: la importación ya avisó por qué (no se repite con otra ventana)
      try { if (window.__pdfSinTexto) await importarPdfEscaneado(file, destino); else explicarPdfSinRenglones(false); }
      catch (e) { console.error(e); explicarPdfSinRenglones(true); }
      return r;
    };
  });
})();

// ---------- Excel sin renglones: decir por qué y qué revisar ----------
function explicarExcelSinRenglones() {
  cicloModal({
    titulo: 'No encontré renglones llenos en este Excel',
    html: `<p class="ciclo-p">El archivo se abrió, pero no hay renglones con concepto y precio. Revisa esto:</p>
      <ol class="ciclo-pasos">
        <li>Que los renglones estén en la hoja principal (en el formato de Spazio Luce es <b>Presupuesto</b>) y <b>no en «Ejemplo»</b>.</li>
        <li>Que la fila de títulos diga <b>CONCEPTO</b>, <b>CANT.</b> y <b>P. UNITARIO</b> (o «Precio»/«Importe») y que debajo haya al menos un concepto con precio.</li>
        <li>Si es el formato en blanco que descargaste, primero llénalo: la app no inventa renglones.</li>
        <li>Si tu Excel tiene otro orden y no sale, <b>mándame ese archivo</b> y ajusto el lector.</li>
      </ol>`,
    botones: [
      { texto: 'Descargar el formato de Excel', fn: () => { const a = document.createElement('a'); a.href = 'assets/Formato-Spazio-Luce.xlsx'; a.download = 'Formato-Spazio-Luce.xlsx'; document.body.appendChild(a); a.click(); a.remove(); } },
      { texto: 'Entendido', clase: 'btn-ghost-sm', fn: cicloCerrarModal },
    ],
  });
}
(function enlazarExcelSinRenglones() {
  [['presuImportExcel', 'presu'], ['handleExcelImport', 'cot']].forEach(([nombre, destino]) => {
    const prev = window[nombre];
    if (typeof prev !== 'function') return;
    const cuenta = () => destino === 'presu' ? document.querySelectorAll('#presupuestoRows .presu-row').length : document.querySelectorAll('#productRows > .product-row').length;
    window[nombre] = async function () {
      window.__excelLeidoOk = false;
      const antes = cuenta();
      const r = await prev.apply(this, arguments);
      if (cuenta() <= antes && window.__excelLeidoOk) explicarExcelSinRenglones();   // si el Excel no se pudo abrir, la importación ya explicó el error
      return r;
    };
  });
})();

// Marca que un Excel sí se pudo abrir (para no mezclar "no se pudo leer" con "no tiene renglones").
(function enlazarLecturaExcel() {
  ['leerExcelCompleto', 'readSheetRows'].forEach(nombre => {
    const orig = window[nombre];
    if (typeof orig !== 'function') return;
    window[nombre] = async function () { const r = await orig.apply(this, arguments); window.__excelLeidoOk = true; return r; };
  });
})();

// ---------- Subir archivo y generar la cotización en un paso ----------
function modalListoParaGenerar(n, total, prob, cruce) {
  const cliente = (document.getElementById('presuClient') || {}).value || '';
  const contacto = (document.getElementById('presuContact') || {}).value || '';
  const avisos = [];
  if (cruce && !cruce.ok) avisos.push('Compara con el documento: ' + cruce.texto);
  if (prob.length) avisos.push(prob.length + ' renglón(es) se ven raros (' + prob.slice(0, 3).map(p => p.nombre.slice(0, 28)).join(', ') + (prob.length > 3 ? '…' : '') + '). Puedes generar y corregirlos después con «Corregir cotización», o revisarlos antes.');
  cicloModal({
    titulo: 'Casi listo', sub: `${n} renglones leídos · total ${fmtMoney(total)}${cruce && cruce.ok ? ' · coincide con el documento' : ''}`,
    html: `${avisos.map(a => `<div class="ciclo-aviso">${escapeHtml(a)}</div>`).join('')}
      <div class="field"><label>¿Para quién es la cotización?</label><div class="input-wrap"><input id="mgCliente" value="${escapeHtml(cliente)}" placeholder="Nombre del cliente" maxlength="120" /></div></div>
      <div class="field"><label>Teléfono o correo (para mandársela; puedes dejarlo vacío)</label><div class="input-wrap"><input id="mgContacto" value="${escapeHtml(contacto)}" placeholder="10 dígitos o correo" maxlength="120" /></div></div>`,
    botones: [
      { texto: 'Generar la cotización', fn: async () => {
        const c = cicloVal('mgCliente');
        if (!c) { showToast('Escribe el nombre del cliente'); return; }
        document.getElementById('presuClient').value = c;
        document.getElementById('presuContact').value = cicloVal('mgContacto');
        cicloCerrarModal();
        await generatePresupuesto();
      } },
      { texto: 'Revisar los renglones primero', clase: 'btn-ghost-sm', fn: cicloCerrarModal },
    ],
  });
}
