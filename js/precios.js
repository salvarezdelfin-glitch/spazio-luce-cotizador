// Actualizar los precios del catálogo SIN editar código ni depender de nadie.
//
// Se sube la lista nueva (Excel, CSV o PDF del proveedor, o el Excel que baja la propia app), la app
// busca cada producto en el catálogo, calcula el precio al cliente con la MISMA relación que ya tenía
// cada producto (Tekno-Step ÷ 0.70 × 1.16, EHG × 1.40, LED × 1.40 × 1.16…) y muestra una vista previa:
// antes → ahora, % de cambio, y lo que no encontró. Solo se aplica lo que se marque. Todo queda en
// `catalogo_precios` (se aplica encima de js/catalog.js) y cada lote en `catalogo_cambios`, para deshacerlo.
// Las cotizaciones que ya estaban guardadas no cambian: llevan el precio con el que se hicieron.
// Usa app.js (sb*, showToast, fmtMoney, round2…), ciclo.js (cicloModal) y importers.js (readPdfPages, parsePdfPages).

const CAMPOS_PRECIO = ['lab', 'price', 'labBox', 'priceBox', 'labM2', 'priceM2', 'labPerM2', 'pricePerM2'];
let PRECIOS_OVERRIDES = [];
let PRECIOS = { archivo: null, tabla: null, colNombre: 0, colCosto: 1, desde: 0, propuestas: [], origen: '', pdf: false };

function normNombre(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim(); }
function indiceCatalogo() {
  const m = new Map();
  Object.keys(CATALOG).forEach(dept => (CATALOG[dept] || []).forEach(item => {
    const k = normNombre(item.name);
    if (!m.has(k)) m.set(k, []);
    m.get(k).push({ item, dept });
  }));
  return m;
}
function tomarCampos(item) { const o = {}; CAMPOS_PRECIO.forEach(c => { if (item[c] != null) o[c] = item[c]; }); return o; }

// ---------- Overrides sobre el catálogo ----------
function restaurarBaseCatalogo() {
  Object.keys(CATALOG).forEach(d => (CATALOG[d] || []).forEach(it => { if (it.__base) Object.assign(it, it.__base); }));
}
function aplicarOverridesCatalogo(filas) {
  restaurarBaseCatalogo();
  const idx = indiceCatalogo();
  (filas || []).forEach(f => {
    (idx.get(normNombre(f.producto)) || []).forEach(({ item }) => {
      if (!item.__base) Object.defineProperty(item, '__base', { value: tomarCampos(item), enumerable: false, writable: true });
      Object.assign(item, f.campos);
    });
  });
  if (typeof __catalogoPorNombre !== 'undefined') __catalogoPorNombre = null;
}
async function cargarPreciosCatalogo() {
  const filas = await sbSelectRaw('catalogo_precios');
  if (!filas) return;
  PRECIOS_OVERRIDES = filas;
  aplicarOverridesCatalogo(filas);
  const v = document.getElementById('view-cotizador');
  if (v && !v.classList.contains('hidden') && typeof renderCatalogItems === 'function') renderCatalogItems();
}

// ---------- Cálculo del precio nuevo de un producto ----------
// La relación precio/costo de cada producto se conserva (con las relaciones "de la casa" ajustadas al valor exacto).
function relacionPrecio(precio, costo) {
  const r = costo > 0 ? precio / costo : 1;
  for (const exacta of [1.16 / 0.7, 1.4, 1.4 * 1.16]) if (Math.abs(r - exacta) < 0.012) return exacta;
  return r;
}
function calcularCambio(item, costo) {
  costo = Number(costo);
  if (!(costo > 0)) return null;
  if (item.coverage && item.labBox != null && item.labM2 != null) {
    const porCaja = Math.abs(Math.log(costo / item.labBox)) <= Math.abs(Math.log(costo / item.labM2));
    const labBox = porCaja ? round2(costo) : round2(costo * item.coverage);
    const labM2 = porCaja ? round2(costo / item.coverage) : round2(costo);
    const rBox = relacionPrecio(item.priceBox, item.labBox), rM2 = relacionPrecio(item.priceM2, item.labM2);
    const viejo = porCaja ? item.labBox : item.labM2;
    // Si el costo es el mismo, el precio NO se toca (evita cambios de centavos por redondeo).
    const mismo = Math.abs((porCaja ? labBox : labM2) - viejo) < 0.005;
    const priceBox = mismo ? item.priceBox : round2(labBox * rBox), priceM2 = mismo ? item.priceM2 : round2(labM2 * rM2);
    return { campos: mismo ? { labBox: item.labBox, labM2: item.labM2, priceBox, priceM2 } : { labBox, labM2, priceBox, priceM2 },
      unidad: porCaja ? 'por caja' : 'por m²', costoViejo: viejo, costoNuevo: porCaja ? labBox : labM2, precioViejo: item.priceBox, precioNuevo: priceBox, directo: false };
  }
  if (item.labPerM2 != null && item.pricePerM2 != null) {
    const mismo = Math.abs(round2(costo) - item.labPerM2) < 0.005;
    const nuevo = mismo ? item.pricePerM2 : round2(costo * relacionPrecio(item.pricePerM2, item.labPerM2));
    return { campos: mismo ? { labPerM2: item.labPerM2, pricePerM2: nuevo } : { labPerM2: round2(costo), pricePerM2: nuevo }, unidad: 'por m²', costoViejo: item.labPerM2, costoNuevo: round2(costo),
      precioViejo: item.pricePerM2, precioNuevo: nuevo, directo: false };
  }
  if (item.lab != null && item.price != null) {
    const mismo = Math.abs(round2(costo) - item.lab) < 0.005;
    const nuevo = mismo ? item.price : round2(costo * relacionPrecio(item.price, item.lab));
    return { campos: mismo ? { lab: item.lab, price: nuevo } : { lab: round2(costo), price: nuevo }, unidad: 'por pieza', costoViejo: item.lab, costoNuevo: round2(costo),
      precioViejo: item.price, precioNuevo: nuevo, directo: false };
  }
  // Sin costo guardado (candiles, cortinas…): el número de la lista se toma como el precio final al cliente.
  if (item.price != null) return { campos: { price: round2(costo) }, unidad: 'precio final', costoViejo: null, costoNuevo: null, precioViejo: item.price, precioNuevo: round2(costo), directo: true };
  return null;
}

// ---------- Emparejar la lista con el catálogo ----------
function tokensNombre(s) { return normNombre(s).split(' ').filter(Boolean); }
function emparejarProducto(nombre, idx) {
  const exacto = idx.get(normNombre(nombre));
  if (exacto) return { ...exacto[0], tipo: 'exacto' };
  const t = new Set(tokensNombre(nombre));
  if (t.size < 2) return null;
  const nums = [...t].filter(x => /\d/.test(x)).sort().join('|');
  let mejor = null, mejorPuntos = 0;
  idx.forEach(lista => {
    const t2 = new Set(tokensNombre(lista[0].item.name));
    const n2 = [...t2].filter(x => /\d/.test(x)).sort().join('|');
    if (n2 !== nums) return;                              // 12W no se confunde con 18W
    const inter = [...t].filter(x => t2.has(x)).length;
    const puntos = inter / (t.size + t2.size - inter);
    if (puntos > mejorPuntos) { mejorPuntos = puntos; mejor = lista[0]; }
  });
  return mejor && mejorPuntos >= 0.7 ? { ...mejor, tipo: 'parecido' } : null;
}
function armarPropuestas(pares, origen) {
  const idx = indiceCatalogo();
  const vistos = new Set();
  const lista = [];
  pares.forEach(({ nombre, costo }) => {
    const m = emparejarProducto(nombre, idx);
    const c = m ? calcularCambio(m.item, costo) : null;
    if (m && !c) { lista.push({ nombre, costo, sinCoincidencia: true }); return; }
    if (!m) { lista.push({ nombre, costo, sinCoincidencia: true }); return; }
    const dup = vistos.has(m.item.name); vistos.add(m.item.name);
    const cambio = c.costoViejo ? c.costoNuevo / c.costoViejo - 1 : null;
    const igual = c.precioViejo === c.precioNuevo;
    const grande = cambio != null && Math.abs(cambio) > 0.4;
    lista.push({ nombre, costo, item: m.item, dept: m.dept, tipo: m.tipo, c, cambio, igual, dup, grande,
      marcado: !igual && !dup && m.tipo === 'exacto' && !c.directo && !grande });
  });
  return lista;
}

// ---------- Leer el archivo ----------
function aNumero(v) {
  if (typeof v === 'number') return v;
  const s = String(v == null ? '' : v).replace(/[$\s,]/g, '');
  return /^-?\d+(\.\d+)?$/.test(s) ? parseFloat(s) : NaN;
}
function adivinarColumnas(filas) {
  const ancho = Math.max(...filas.slice(0, 40).map(f => f.length), 2);
  let colCosto = -1, desde = 0;
  for (let i = 0; i < Math.min(filas.length, 15); i++) {
    const j = filas[i].findIndex(c => /costo\s*lab|^lab$|\blab\b|costo|precio\s*lista|precio|p\.?\s*u\.?/i.test(String(c)) && isNaN(aNumero(c)));
    if (j >= 0) { colCosto = j; desde = i + 1; break; }
  }
  const textos = Array(ancho).fill(0), numeros = Array(ancho).fill(0);
  filas.slice(desde, desde + 60).forEach(f => f.forEach((c, j) => { if (!isNaN(aNumero(c)) && String(c) !== '') numeros[j]++; else if (String(c).trim().length > 3) textos[j]++; }));
  const colNombre = textos.indexOf(Math.max(...textos));
  if (colCosto < 0) { colCosto = numeros.lastIndexOf(Math.max(...numeros)); if (colCosto === colNombre) colCosto = colNombre + 1; }
  return { colNombre: Math.max(0, colNombre), colCosto: Math.max(0, colCosto), desde };
}
async function preciosArchivoElegido(ev) {
  const file = ev.target.files[0];
  if (!file) return;
  PRECIOS.archivo = file.name; PRECIOS.origen = file.name; PRECIOS.pdf = false;
  try {
    if (/\.pdf$/i.test(file.name)) {
      const { rows } = parsePdfPages(await readPdfPages(file));
      PRECIOS.pdf = true;
      PRECIOS.tabla = rows.map(r => [r.name, r.price]);
      Object.assign(PRECIOS, { colNombre: 0, colCosto: 1, desde: 0 });
    } else {
      const wb = XLSX.read(new Uint8Array(await file.arrayBuffer()), { type: 'array' });
      // Si es el Excel que baja la propia app, se usa su hoja «Catálogo» tal cual.
      const hoja = wb.Sheets['Catálogo'] || wb.Sheets[wb.SheetNames[0]];
      PRECIOS.tabla = XLSX.utils.sheet_to_json(hoja, { header: 1, defval: '', blankrows: false });
      const g = adivinarColumnas(PRECIOS.tabla);
      Object.assign(PRECIOS, g);
    }
    preciosRecalcular();
  } catch (e) { console.error(e); showToast('No se pudo leer el archivo'); }
  ev.target.value = '';
}
function preciosRecalcular() {
  const t = PRECIOS.tabla || [];
  const pares = [];
  t.slice(PRECIOS.desde).forEach(f => {
    const nombre = String(f[PRECIOS.colNombre] == null ? '' : f[PRECIOS.colNombre]).trim();
    const costo = aNumero(f[PRECIOS.colCosto]);
    if (nombre.length > 2 && costo > 0) pares.push({ nombre, costo });
  });
  PRECIOS.propuestas = armarPropuestas(pares);
  renderActualizarPrecios();
}

// Ajuste por porcentaje a una familia completa del catálogo (por ejemplo "Tekno-Step subió 5 %").
function preciosPorPorcentaje() {
  const dept = cicloVal('prDept'), pct = parseFloat(cicloVal('prPct'));
  if (!dept || !isFinite(pct) || pct === 0 || Math.abs(pct) > 60) { showToast('Elige la familia y un porcentaje entre -60 y 60'); return; }
  const pares = [];
  (CATALOG[dept] || []).forEach(it => {
    const base = it.coverage && it.labBox != null ? it.labBox : it.labPerM2 != null ? it.labPerM2 : it.lab != null ? it.lab : null;
    if (base != null) pares.push({ nombre: it.name, costo: round2(base * (1 + pct / 100)) });
  });
  if (!pares.length) { showToast('Esa familia no tiene costos guardados para ajustar'); return; }
  PRECIOS.tabla = null; PRECIOS.origen = `Ajuste de ${pct > 0 ? '+' : ''}${pct} % a «${dept}»`; PRECIOS.pdf = false;
  PRECIOS.propuestas = armarPropuestas(pares);
  renderActualizarPrecios();
}

// ---------- Aplicar y deshacer ----------
async function preciosAplicar() {
  const sel = PRECIOS.propuestas.filter(p => p.marcado && p.item);
  if (!sel.length) { showToast('No hay cambios marcados'); return; }
  if (!confirm(`Se actualizarán ${sel.length} productos del catálogo.\n\nLas cotizaciones ya guardadas NO cambian. Si te equivocas, puedes deshacer este lote.\n\n¿Aplicar?`)) return;
  const lote = 'l' + Date.now().toString(36), fuente = PRECIOS.origen || 'manual', por = currentUser.email, ahora = new Date().toISOString();
  const nuevos = [], log = [];
  for (const p of sel) {
    const previo = PRECIOS_OVERRIDES.find(o => o.producto === p.item.name);
    log.push({ lote, producto: p.item.name, antes: tomarCampos(p.item), despues: p.c.campos, tenia_override: !!previo, fuente, por });
    if (previo) {
      if (!(await sbUpdate('catalogo_precios', previo.id, { campos: Object.assign({}, previo.campos, p.c.campos), fuente, updated_at: ahora, updated_por: por }))) { showToast('Se cortó la conexión a la mitad: revisa el historial'); return; }
    } else nuevos.push({ producto: p.item.name, campos: p.c.campos, fuente, updated_por: por });
  }
  if (nuevos.length && !(await sbInsert('catalogo_precios', nuevos))) { showToast('No se pudieron guardar los precios, revisa tu conexión'); return; }
  await sbInsert('catalogo_cambios', log);
  await cargarPreciosCatalogo();
  PRECIOS.propuestas = []; PRECIOS.tabla = null;
  showToast(`Listo: ${sel.length} precios actualizados`);
  renderActualizarPrecios();
}
async function preciosDeshacer(lote) {
  const filas = ((await sbSelectRaw('catalogo_cambios')) || []).filter(f => f.lote === lote);
  if (!filas.length) return;
  if (!confirm(`¿Deshacer este lote? Se regresan ${filas.length} productos a su precio anterior.`)) return;
  await cargarPreciosCatalogo();
  for (const f of filas) {
    const o = PRECIOS_OVERRIDES.find(x => x.producto === f.producto);
    if (!o) continue;
    if (!f.tenia_override) await sbDelete('catalogo_precios', o.id);
    else await sbUpdate('catalogo_precios', o.id, { campos: Object.assign({}, o.campos, f.antes), updated_at: new Date().toISOString() });
  }
  for (const f of filas) await sbDelete('catalogo_cambios', f.id);
  await cargarPreciosCatalogo();
  showToast('Lote deshecho'); renderActualizarPrecios();
}

// ---------- Excel con el catálogo actual (para editar costos y volver a subirlo) ----------
function preciosBajarExcel() {
  const filas = [['Familia', 'Producto', 'Costo LAB', 'Unidad del costo', 'Precio cliente actual (con IVA)']];
  Object.keys(CATALOG).forEach(dept => (CATALOG[dept] || []).forEach(it => {
    if (it.coverage && it.labBox != null) filas.push([dept, it.name, it.labBox, 'por caja', it.priceBox]);
    else if (it.labPerM2 != null) filas.push([dept, it.name, it.labPerM2, 'por m²', it.pricePerM2]);
    else if (it.lab != null) filas.push([dept, it.name, it.lab, 'por pieza', it.price]);
  }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(filas), 'Catálogo');
  XLSX.writeFile(wb, 'Catalogo-Spazio-Luce-costos.xlsx');
}

// ---------- Pantalla ----------
function preparePrecios() { cargarPreciosCatalogo().then(renderActualizarPrecios); }
async function renderActualizarPrecios() {
  const cont = document.getElementById('view-precios');
  const cambios = (await sbSelectRaw('catalogo_cambios')) || [];
  const lotes = {};
  cambios.forEach(c => { (lotes[c.lote] = lotes[c.lote] || { lote: c.lote, n: 0, fecha: c.created_at, fuente: c.fuente }).n++; });
  const hist = Object.values(lotes).sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)));
  const t = PRECIOS.tabla;
  const letras = i => String.fromCharCode(65 + i);
  const ancho = t ? Math.max(...t.slice(0, 40).map(f => f.length), 2) : 0;
  const opcionesCol = sel => Array.from({ length: ancho }, (_, i) => `<option value="${i}"${i === sel ? ' selected' : ''}>Columna ${letras(i)} · ${escapeHtml(String((t[PRECIOS.desde] || t[0] || [])[i] == null ? '' : (t[PRECIOS.desde] || t[0] || [])[i]).slice(0, 26))}</option>`).join('');
  const props = PRECIOS.propuestas;
  const conMatch = props.filter(p => p.item), sin = props.filter(p => p.sinCoincidencia);
  const marcados = conMatch.filter(p => p.marcado).length;
  const fila = (p, i) => `<tr class="${p.igual ? 'pr-igual' : ''}">
    <td><input type="checkbox" ${p.marcado ? 'checked' : ''} onchange="PRECIOS.propuestas[${i}].marcado=this.checked;preciosContador()" /></td>
    <td>${escapeHtml(p.nombre)}${p.tipo === 'parecido' ? ' <span class="pill-seguir">nombre parecido</span>' : ''}</td>
    <td>${escapeHtml(p.item.name)}<div class="quote-meta">${escapeHtml(p.dept)} · ${p.c.unidad}</div></td>
    <td>${p.c.costoViejo != null ? fmtMoney(p.c.costoViejo) + ' → <b>' + fmtMoney(p.c.costoNuevo) + '</b>' : '—'}</td>
    <td class="${p.cambio > 0 ? 'pr-sube' : p.cambio < 0 ? 'pr-baja' : ''}">${p.cambio == null ? '—' : (p.cambio > 0 ? '+' : '') + (p.cambio * 100).toFixed(1) + ' %'}${p.grande ? ' ' : ''}</td>
    <td>${fmtMoney(p.c.precioViejo)} → <b>${fmtMoney(p.c.precioNuevo)}</b></td>
    <td class="quote-meta">${p.c.directo ? 'sin costo guardado: se toma como precio final' : p.dup ? 'repetido en la lista' : p.igual ? 'sin cambio' : p.grande ? 'cambio grande: revísalo' : ''}</td></tr>`;
  cont.innerHTML = `
    <div class="topbar"><div><h2>Actualizar precios</h2><div class="sub">Sube la lista nueva del proveedor y la app actualiza el catálogo. Tú revisas antes de aplicar.</div></div></div>
    <div class="ciclo-aviso"><b>Cómo funciona:</b> el precio al cliente se calcula con la misma fórmula que ya tiene cada producto (Tekno-Step ÷ 0.70 × 1.16, persianas EHG × 1.40…). Las cotizaciones ya hechas <b>no cambian</b>. Si te equivocas, abajo puedes <b>deshacer</b> el lote.</div>
    <div class="panels-grid obra-grid">
      <div class="panel"><h3>1 · Subir una lista</h3>
        <p class="ciclo-p">Excel, CSV o PDF con el nombre del producto y su <b>costo</b> (lo que te cobra el proveedor).</p>
        <div class="obra-botones"><label class="btn-accent-sm" style="width:auto;cursor:pointer;">Elegir archivo<input type="file" accept=".xlsx,.xls,.csv,.pdf" class="hidden" onchange="preciosArchivoElegido(event)" /></label>
          <button class="btn-ghost-sm" onclick="preciosBajarExcel()" title="Baja el catálogo con sus costos para editarlos en Excel y volver a subirlo">⬇️ Bajar mi catálogo en Excel</button></div>
        ${t && !PRECIOS.pdf ? `<div class="form-row" style="margin-top:12px;"><div class="field"><label>Columna con el nombre del producto</label><div class="input-wrap"><select onchange="PRECIOS.colNombre=+this.value;preciosRecalcular()">${opcionesCol(PRECIOS.colNombre)}</select></div></div>
          <div class="field"><label>Columna con el costo</label><div class="input-wrap"><select onchange="PRECIOS.colCosto=+this.value;preciosRecalcular()">${opcionesCol(PRECIOS.colCosto)}</select></div></div></div>` : ''}</div>
      <div class="panel"><h3>O subir todo un porcentaje</h3>
        <p class="ciclo-p">Para cuando el proveedor avisa «subió 5 %» y no manda lista.</p>
        <div class="form-row"><div class="field"><label>Familia</label><div class="input-wrap"><select id="prDept"><option value="">— Elige —</option>${Object.keys(CATALOG).map(d => `<option value="${escapeHtml(d)}">${escapeHtml(d)}</option>`).join('')}</select></div></div>
        <div class="field"><label>Porcentaje (+ sube, − baja)</label><div class="input-wrap"><input id="prPct" type="number" step="0.1" placeholder="5" /></div></div></div>
        <button class="btn-ghost-sm" onclick="preciosPorPorcentaje()">Ver cómo quedaría</button></div>
    </div>
    ${props.length ? `<div class="panel" style="margin-top:18px;"><h3>2 · Revisa los cambios <small class="quote-meta">${escapeHtml(PRECIOS.origen)}</small></h3>
      <div class="revision-resumen"><b>${conMatch.length}</b> productos encontrados · <b id="prMarcados">${marcados}</b> marcados para actualizar · <b>${sin.length}</b> sin coincidencia</div>
      <div class="obra-botones"><button class="btn-accent-sm" style="width:auto;" onclick="preciosAplicar()">Aplicar los marcados</button>
        <button class="btn-ghost-sm" onclick="PRECIOS.propuestas.forEach(p=>{if(p.item&&!p.igual&&!p.dup)p.marcado=true});renderActualizarPrecios()">Marcar todos los que cambian</button>
        <button class="btn-ghost-sm" onclick="PRECIOS.propuestas.forEach(p=>p.marcado=false);renderActualizarPrecios()">Quitar todas las marcas</button></div>
      <div style="overflow-x:auto;"><table class="pr-tabla"><tr><th></th><th>En tu lista</th><th>Producto del catálogo</th><th>Costo</th><th>Cambio</th><th>Precio al cliente</th><th></th></tr>${props.map((p, i) => p.item ? fila(p, i) : '').join('')}</table></div>
      ${sin.length ? `<details class="mas-datos"><summary>Sin coincidencia en el catálogo (${sin.length}) <small>no se tocan</small></summary>${sin.map(p => `<div class="quote-meta">• ${escapeHtml(p.nombre)} · ${fmtMoney(p.costo)}</div>`).join('')}
        <p class="ciclo-p">Si son productos nuevos, avísame y los agrego al catálogo; los que ya existen quizá se llaman distinto en la lista.</p></details>` : ''}</div>` : ''}
    <div class="panel" style="margin-top:18px;"><h3>Historial de actualizaciones</h3>
      ${hist.length ? hist.map(h => `<div class="quote-row"><div><div class="quote-client">${h.n} productos</div><div class="quote-meta">${fmtFechaCorta(h.fecha)} · ${escapeHtml(h.fuente || '')}</div></div>
        <div class="quote-row-actions"><button class="btn-ghost-sm" onclick="preciosDeshacer('${escapeHtml(h.lote)}')">Deshacer este lote</button></div></div>`).join('') : '<div class="empty-state">Todavía no se ha actualizado ningún precio desde aquí.</div>'}</div>`;
}
function preciosContador() {
  const el = document.getElementById('prMarcados');
  if (el) el.textContent = PRECIOS.propuestas.filter(p => p.marcado && p.item).length;
}
