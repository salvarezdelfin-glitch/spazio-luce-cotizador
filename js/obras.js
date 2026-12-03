// Obras y dinero: lo que se gana (cobros), lo que se gasta y cuánto queda de verdad.
//
// - Una cotización ganada se vuelve una OBRA (tabla `obras`). Cada obra lleva sus cobros
//   (`obra_pagos`: anticipo, avances, finiquito) y sus gastos (`gastos.obra_id`).
// - Con eso la app calcula la ganancia REAL de la obra (venta sin IVA − gastos sin IVA) y la
//   compara con el 30 % que se espera. Sin gastos registrados solo se puede estimar.
// - "Cobré" y "Gasté" (Inicio): dos botones grandes para anotar el dinero en 10 segundos.
// - `ingresosCobrados()` es la ÚNICA fuente de ingresos para Inicio, Contabilidad y Reportes:
//   los cobros de cada obra, más las cotizaciones pagadas que no tienen obra (así no se
//   cuenta dos veces lo mismo).
// Usa app.js (sb*, escapeHtml, fmtMoney…) y ciclo.js (cicloModal, METODOS_COBRO…).

const OBRA_ESTATUS = ['Por iniciar', 'En proceso', 'Pausada', 'Terminada', 'Entregada', 'Cancelada'];
const OBRA_PILL = { 'Por iniciar': 'pill-enviada', 'En proceso': 'pill-revision', 'Pausada': 'pill-pausada', 'Terminada': 'pill-aprobada', 'Entregada': 'pill-aprobada', 'Cancelada': 'pill-rechazada' };
const OBRA_ACTIVAS = ['Por iniciar', 'En proceso', 'Pausada'];
const GASTO_CATEGORIAS = ['Materiales', 'Mano de obra', 'Transporte', 'Herramienta', 'Renta y oficina', 'Publicidad', 'Otro'];
const CONCEPTOS_COBRO = ['Anticipo', 'Avance', 'Finiquito', 'Otro'];
const num = v => Number(v) || 0;

let obraActualId = null;
let obrasFiltro = 'activas';

async function cargarObras() {
  const [obras, pagos, gastos] = await Promise.all([sbSelectRaw('obras', 'id.desc'), sbSelectRaw('obra_pagos', 'fecha.asc'), sbSelectRaw('gastos', 'fecha.desc')]);
  if (obras) window.__obras = obras;
  if (pagos) window.__obraPagos = pagos;
  if (gastos) window.__gastos = gastos;
  return !!(obras && pagos && gastos);
}
function obraPorId(id) { return (window.__obras || []).find(o => o.id === id); }
function obraDeCotizacion(cotId) { return (window.__obras || []).find(o => o.cotizacion_id === cotId); }
function sinIva(monto, ivaIncluido) { return ivaIncluido === false ? num(monto) : num(monto) / 1.16; }

function obraResumen(o) {
  const pagos = (window.__obraPagos || []).filter(p => p.obra_id === o.id);
  const gastos = (window.__gastos || []).filter(g => g.obra_id === o.id);
  const total = num(o.total);
  const cobrado = round2(pagos.reduce((s, p) => s + num(p.monto), 0));
  const saldo = Math.max(0, round2(total - cobrado));
  const anticipo = round2(total * num(o.anticipo_pct) / 100);
  const gastado = round2(gastos.reduce((s, g) => s + num(g.monto), 0));
  const gastadoSinIva = round2(gastos.reduce((s, g) => s + sinIva(g.monto, g.iva_incluido), 0));
  const ventaSinIva = round2(sinIva(total, o.iva_incluido));
  const ganancia = round2(ventaSinIva - gastadoSinIva);
  const margen = ventaSinIva > 0 ? ganancia / ventaSinIva : 0;
  return { pagos, gastos, total, cobrado, saldo, anticipo, anticipoFalta: Math.max(0, round2(anticipo - cobrado)), gastado, gastadoSinIva, ventaSinIva, ganancia, margen,
    pct: total > 0 ? Math.min(100, Math.round(cobrado / total * 100)) : 0 };
}

// Todo el dinero que ha entrado, de cualquier fecha (una línea por cobro).
function ingresosCobrados() {
  const obras = window.__obras || [];
  const conObra = new Set(obras.map(o => o.cotizacion_id).filter(x => x != null));
  const out = [];
  (window.__cotizaciones || []).forEach(c => {
    if (!c.pagado || conObra.has(c.id)) return;
    out.push({ fecha: c.fecha_pago, monto: num(c.monto_pagado != null ? c.monto_pagado : c.total), iva_incluido: c.iva_incluido !== false, cliente: c.client, folio: c.folio, metodo: c.metodo_pago, concepto: 'Pago' });
  });
  const porObra = new Map(obras.map(o => [o.id, o]));
  (window.__obraPagos || []).forEach(p => {
    const o = porObra.get(p.obra_id);
    if (!o) return;
    out.push({ fecha: p.fecha, monto: num(p.monto), iva_incluido: o.iva_incluido !== false, cliente: o.cliente, folio: o.folio, metodo: p.metodo, concepto: p.concepto, obra_id: o.id });
  });
  return out;
}

// ---------- Crear la obra de una cotización ganada ----------
async function crearObraDeCotizacion(q, op) {
  op = op || {};
  if (!q) return null;
  const ya = obraDeCotizacion(q.id);
  if (ya) return ya;
  const items = Array.isArray(q.items) ? q.items : [];
  const descripcion = items.map(i => i && i.name).filter(Boolean).slice(0, 3).join(', ').slice(0, 300) || null;
  const res = await sbInsert('obras', {
    cotizacion_id: q.id, folio: q.folio, cliente: q.client, telefono: q.phone || null, direccion: q.address || null, descripcion,
    estatus: 'Por iniciar', total: num(q.total), iva_incluido: q.iva_incluido !== false, anticipo_pct: 50, generado_por: currentUser.email,
  });
  if (!res || !res[0]) { showToast('No se pudo crear la obra, revisa tu conexión'); return null; }
  const obra = res[0];
  if (q.pagado) {
    const monto = num(q.monto_pagado != null ? q.monto_pagado : q.total);
    if (monto > 0) await sbInsert('obra_pagos', { obra_id: obra.id, fecha: q.fecha_pago || hoyISO(), monto, concepto: 'Pago anterior', metodo: q.metodo_pago || null, generado_por: currentUser.email });
  }
  if (num(op.anticipo) > 0) await sbInsert('obra_pagos', { obra_id: obra.id, fecha: hoyISO(), monto: num(op.anticipo), concepto: 'Anticipo', metodo: op.metodo || null, generado_por: currentUser.email });
  await refreshAll();
  return obra;
}
function ofrecerCrearObra(id) { cicloGanada(id); }
async function obraOmitir(id) {
  if (!confirm('¿Esta cotización fue solo venta de material y no necesita obra? Ya no se te volverá a recordar.')) return;
  await cicloPatch(id, { obra_omitida: true });
}
// Mantiene la cotización al día: "pagado" solo cuando la obra ya se cobró completa.
async function obraSincronizarCotizacion(o) {
  if (!o.cotizacion_id) return;
  const r = obraResumen(o);
  const completa = r.total > 0 && r.saldo <= 0.01;
  const ult = r.pagos.length ? r.pagos[r.pagos.length - 1] : null;
  await sbUpdate('cotizaciones', o.cotizacion_id, completa
    ? { pagado: true, fecha_pago: ult ? ult.fecha : hoyISO(), monto_pagado: r.cobrado, metodo_pago: ult && ult.metodo ? ult.metodo : null }
    : { pagado: false, fecha_pago: null, monto_pagado: null, metodo_pago: null });
}
function obraBotonCotizacionHtml(q) {
  const o = obraDeCotizacion(q.id);
  if (o) { const r = obraResumen(o); return `<button class="btn-ghost-sm" onclick="abrirObra(${o.id})">🏗️ Ver obra · cobrado ${r.pct}%</button>`; }
  if (cicloEtapa(q) === 'ganada' && !q.obra_omitida) return `<button class="btn-accent-sm" style="width:auto;" onclick="ofrecerCrearObra(${q.id})">🏗️ Crear obra</button>`;
  return '';
}
// En la lista del Inicio: si la cotización ya tiene obra, el cobro se lleva ahí.
function pagoObraHtml(q) {
  const o = obraDeCotizacion(q.id);
  return o ? obraBotonCotizacionHtml(q) : pagoBadgeHtml(q);
}

// ---------- Lista de obras ----------
function prepareObras() { renderObras(); }
function obrasSetFiltro(f) { obrasFiltro = f; renderObras(); }
function obraAlerta(o, r) {
  if (o.estatus === 'Cancelada') return '';
  if (['Terminada', 'Entregada'].includes(o.estatus) && r.saldo > 0.5) return `<span class="pill-seguir">💰 Falta cobrar ${fmtMoney(r.saldo)}</span>`;
  if (o.estatus === 'En proceso' && r.anticipoFalta > 0.5 && r.cobrado < 0.5) return '<span class="pill-seguir">⚠️ Empezó sin anticipo</span>';
  if (OBRA_ACTIVAS.includes(o.estatus) && o.fecha_fin && o.fecha_fin < hoyISO()) return '<span class="pill-seguir">⏱ Pasó la fecha de entrega</span>';
  return '';
}
function renderObras() {
  const cont = document.getElementById('view-obras');
  const obras = window.__obras || [];
  const act = obras.filter(o => OBRA_ACTIVAS.includes(o.estatus));
  const filtros = { activas: act, terminadas: obras.filter(o => ['Terminada', 'Entregada'].includes(o.estatus)), todas: obras };
  const lista = filtros[obrasFiltro] || obras;
  const rs = obras.filter(o => o.estatus !== 'Cancelada').map(obraResumen);
  const porCobrar = round2(rs.reduce((s, r) => s + r.saldo, 0));
  const hoy = new Date();
  const cobradoMes = round2(ingresosCobrados().filter(x => enMes(x.fecha, hoy.getFullYear(), hoy.getMonth() + 1)).reduce((s, x) => s + x.monto, 0));
  const stats = [['Obras activas', act.length], ['Por cobrar', fmtMoney(porCobrar)], ['Cobrado este mes', fmtMoney(cobradoMes)], ['Contratado en activas', fmtMoney(act.reduce((s, o) => s + num(o.total), 0))]];
  const chips = [['activas', 'Activas', act.length], ['terminadas', 'Terminadas', filtros.terminadas.length], ['todas', 'Todas', obras.length]];
  cont.innerHTML = `
    <div class="topbar"><div><h2>Obras</h2><div class="sub">Cada trabajo ganado: lo que cobras, lo que gastas y cuánto queda</div></div>
      <button class="btn-accent-sm" onclick="obraNuevaManual()">+ Obra sin cotización</button></div>
    <div class="cards-grid">${stats.map(s => `<div class="stat-card"><div class="label">${s[0]}</div><div class="value">${s[1]}</div></div>`).join('')}</div>
    <div class="ciclo-chips">${chips.map(c => `<button class="ciclo-chip${obrasFiltro === c[0] ? ' activo' : ''}" onclick="obrasSetFiltro('${c[0]}')">${c[1]} <b>${c[2]}</b></button>`).join('')}</div>
    ${lista.length ? lista.map(o => {
      const r = obraResumen(o);
      return `<div class="ciclo-fila obra-fila" onclick="abrirObra(${o.id})">
        <div class="ciclo-fila-top"><div><div class="quote-client">${escapeHtml(o.cliente)}</div>
          <div class="quote-meta">${escapeHtml(o.folio || 'Sin cotización')} · ${fmtMoney(o.total)}${o.descripcion ? ' · ' + escapeHtml(o.descripcion) : ''}</div></div>
          <span class="pill ${OBRA_PILL[o.estatus]}">${o.estatus}</span></div>
        <div class="obra-barra"><div style="width:${r.pct}%"></div></div>
        <div class="ciclo-estado">Cobrado ${fmtMoney(r.cobrado)} de ${fmtMoney(r.total)} (${r.pct}%) · Gastado ${fmtMoney(r.gastado)} ${obraAlerta(o, r)}</div></div>`;
    }).join('') : `<div class="empty-state">${obras.length ? 'No hay obras en esta lista.' : 'Todavía no hay obras. Cuando una cotización se gane (botón «✅ Se ganó» en Mis cotizaciones), aquí aparece su obra.'}</div>`}`;
}
function obraNuevaManual() {
  cicloModal({
    titulo: 'Obra sin cotización', sub: 'Para un trabajo que no se cotizó con la app.',
    html: `<div class="field"><label>Cliente</label><div class="input-wrap"><input id="onCliente" /></div></div>
      <div class="field"><label>¿Qué se va a hacer?</label><div class="input-wrap"><input id="onDesc" placeholder="Ej. Instalación eléctrica en cocina" /></div></div>
      <div class="form-row"><div class="field"><label>Teléfono</label><div class="input-wrap"><input id="onTel" inputmode="tel" /></div></div>
      <div class="field"><label>Precio acordado (con IVA)</label><div class="input-wrap"><input id="onTotal" type="number" min="0" step="0.01" /></div></div></div>`,
    botones: [
      { texto: 'Crear obra', fn: async () => {
        const cliente = cicloVal('onCliente'); const total = parseFloat(cicloVal('onTotal')) || 0;
        if (!cliente) { showToast('Escribe el nombre del cliente'); return; }
        if (total <= 0) { showToast('Escribe el precio acordado'); return; }
        const res = await sbInsert('obras', { cliente, descripcion: cicloVal('onDesc') || null, telefono: cicloVal('onTel') || null, total, generado_por: currentUser.email });
        if (!res || !res[0]) { showToast('No se pudo crear la obra, revisa tu conexión'); return; }
        cicloCerrarModal(); await refreshAll(); abrirObra(res[0].id);
      } },
      { texto: 'Cancelar', clase: 'link-btn', fn: cicloCerrarModal },
    ],
  });
}

// ---------- Detalle de una obra ----------
function abrirObra(id) {
  obraActualId = id;
  showView('obra');
  renderObraDetalle();
}
async function obraRefrescar() { await refreshAll(); cicloRefrescarVistas(); }
function renderObraDetalle() {
  const cont = document.getElementById('view-obra');
  const o = obraPorId(obraActualId);
  if (!o) { cont.innerHTML = '<div class="empty-state">No se encontró la obra. <button class="link-btn" onclick="showView(\'obras\')">Volver a Obras</button></div>'; return; }
  const r = obraResumen(o);
  const q = o.cotizacion_id ? cicloQ(o.cotizacion_id) : null;
  const desfase = q && Math.abs(num(q.total) - num(o.total)) > 0.01;
  const clase = r.gastos.length ? (r.margen >= 0.3 ? 'ok' : r.margen >= 0.2 ? 'medio' : 'mal') : '';
  const cards = [
    ['Precio de la obra', fmtMoney(r.total), 'con IVA'],
    ['Cobrado', fmtMoney(r.cobrado), `<div class="obra-barra"><div style="width:${r.pct}%"></div></div>${r.pct}%`],
    ['Falta por cobrar', fmtMoney(r.saldo), r.anticipoFalta > 0.5 ? `Anticipo (${num(o.anticipo_pct)}%): falta ${fmtMoney(r.anticipoFalta)}` : 'El anticipo ya está cubierto'],
    ['Gastado', fmtMoney(r.gastado), `${r.gastos.length} gasto${r.gastos.length === 1 ? '' : 's'} registrado${r.gastos.length === 1 ? '' : 's'}`],
    ['Ganancia real', r.gastos.length ? fmtMoney(r.ganancia) : '—',
      r.gastos.length ? `${Math.round(r.margen * 100)} % de la venta sin IVA · meta 30 %` : `Aún sin gastos. Estimada al 30 %: ${fmtMoney(gananciaEstimada(r.ventaSinIva))}`],
  ];
  const fila = (a, b) => `<div class="quote-row"><div>${a}</div><div class="quote-row-actions">${b}</div></div>`;
  const cobrosHtml = r.pagos.length ? r.pagos.slice().reverse().map(p => fila(
    `<div class="quote-client">${escapeHtml(p.concepto)}</div><div class="quote-meta">${fmtFechaCorta(p.fecha)}${p.metodo ? ' · ' + escapeHtml(p.metodo) : ''}</div>`,
    `<strong>${fmtMoney(p.monto)}</strong><button class="remove-row-btn" title="Quitar este cobro" onclick="obraBorrarCobro(${p.id})">✕</button>`)).join('')
    : '<div class="empty-state">Todavía no hay cobros.</div>';
  const gastosHtml = r.gastos.length ? r.gastos.map(g => fila(
    `<div class="quote-client">${escapeHtml(g.concepto)}</div><div class="quote-meta">${fmtFechaCorta(g.fecha)} · ${escapeHtml(g.categoria || '—')}${g.proveedor ? ' · ' + escapeHtml(g.proveedor) : ''}</div>`,
    `<strong>${fmtMoney(g.monto)}</strong><button class="remove-row-btn" title="Quitar este gasto" onclick="obraBorrarGasto(${g.id})">✕</button>`)).join('')
    : '<div class="empty-state">Todavía no hay gastos. Anota el material y lo que pagas a la gente para saber cuánto ganas.</div>';
  const optEst = OBRA_ESTATUS.map(e => `<option value="${e}"${e === o.estatus ? ' selected' : ''}>${e}</option>`).join('');
  cont.innerHTML = `
    <div class="topbar"><div><h2>${escapeHtml(o.cliente)}</h2><div class="sub">${escapeHtml(o.folio || 'Sin cotización')}${o.descripcion ? ' · ' + escapeHtml(o.descripcion) : ''}${o.direccion ? ' · 📍 ' + escapeHtml(o.direccion) : ''}</div></div>
      <button class="btn-ghost-sm" onclick="showView('obras')">← Todas las obras</button></div>
    ${desfase ? `<div class="ciclo-aviso">⚠️ La cotización cambió: ahora vale <b>${fmtMoney(q.total)}</b> y la obra tiene <b>${fmtMoney(o.total)}</b>. <button class="btn-ghost-sm" onclick="obraActualizarTotal()">Actualizar el precio de la obra</button></div>` : ''}
    <div class="obra-acciones">
      <select class="estatus-select ${OBRA_PILL[o.estatus]}" onchange="obraCambiarEstatus(this.value)">${optEst}</select>
      ${q ? `<button class="btn-ghost-sm" onclick="reprintQuote(${q.id})">📄 Ver cotización</button>` : ''}
      ${waPhone(o.telefono).length >= 10 ? `<button class="btn-ghost-sm" onclick="obraEscribir()">📲 Escribirle al cliente</button>` : ''}
      ${r.saldo > 0.5 && waPhone(o.telefono).length >= 10 ? `<button class="btn-ghost-sm" onclick="obraRecordarSaldo(${o.id})">💰 Recordarle el saldo</button>` : ''}
      <button class="btn-ghost-sm" style="margin-left:auto;" onclick="obraEliminar()">🗑 Eliminar obra</button>
    </div>
    <div class="cards-grid obra-cards">${cards.map((c, i) => `<div class="stat-card${i === 4 && clase ? ' obra-gan-' + clase : ''}"><div class="label">${c[0]}</div><div class="value">${c[1]}</div><div class="stat-sub">${c[2]}</div></div>`).join('')}</div>
    <div class="panels-grid obra-grid">
      <div class="panel"><h3>💰 Cobros</h3>
        <div class="obra-botones"><button class="btn-accent-sm" style="width:auto;" onclick="abrirCobro(${o.id})">+ Registrar cobro</button>
          ${r.anticipoFalta > 0.5 ? `<button class="btn-ghost-sm" onclick="abrirCobro(${o.id}, 'Anticipo', ${r.anticipoFalta})">Cobrar anticipo (${fmtMoney(r.anticipoFalta)})</button>` : ''}
          ${r.saldo > 0.5 ? `<button class="btn-ghost-sm" onclick="abrirCobro(${o.id}, 'Finiquito', ${r.saldo})">Cobrar el resto (${fmtMoney(r.saldo)})</button>` : ''}</div>
        ${cobrosHtml}</div>
      <div class="panel"><h3>💸 Gastos de esta obra</h3>
        <div class="obra-botones"><button class="btn-accent-sm" style="width:auto;" onclick="abrirGasto(${o.id})">+ Registrar gasto</button></div>
        ${gastosHtml}</div>
    </div>
    <div class="panel" style="margin-top:18px;"><h3>📅 Fechas y notas</h3>
      <div class="form-row">
        <div class="field"><label>Empieza</label><div class="input-wrap"><input type="date" value="${o.fecha_inicio || ''}" onchange="obraGuardarCampo('fecha_inicio', this.value || null)" /></div></div>
        <div class="field"><label>Debe terminar</label><div class="input-wrap"><input type="date" value="${o.fecha_fin || ''}" onchange="obraGuardarCampo('fecha_fin', this.value || null)" /></div></div>
        <div class="field"><label>Se entregó</label><div class="input-wrap"><input type="date" value="${o.fecha_entrega || ''}" onchange="obraGuardarCampo('fecha_entrega', this.value || null)" /></div></div>
      </div>
      <div class="field"><label>Notas de la obra (quién trabaja, pendientes, acuerdos…)</label>
        <div class="input-wrap"><textarea rows="3" maxlength="4000" onchange="obraGuardarCampo('notas', this.value.trim() || null)">${escapeHtml(o.notas || '')}</textarea></div></div>
    </div>
    <details class="mas-datos"><summary>✏️ Datos de la obra <small>(precio, anticipo, dirección…)</small></summary>
      <div class="form-row"><div class="field"><label>Qué se hace</label><div class="input-wrap"><input id="odDesc" value="${escapeHtml(o.descripcion || '')}" maxlength="300" /></div></div>
        <div class="field"><label>Dirección de la obra</label><div class="input-wrap"><input id="odDir" value="${escapeHtml(o.direccion || '')}" maxlength="300" /></div></div></div>
      <div class="form-row"><div class="field"><label>Teléfono</label><div class="input-wrap"><input id="odTel" value="${escapeHtml(o.telefono || '')}" inputmode="tel" /></div></div>
        <div class="field"><label>Precio (con IVA)</label><div class="input-wrap"><input id="odTotal" type="number" min="0" step="0.01" value="${num(o.total)}" /></div></div>
        <div class="field"><label>Anticipo (%)</label><div class="input-wrap"><input id="odAnt" type="number" min="0" max="100" step="1" value="${num(o.anticipo_pct)}" /></div></div></div>
      <label class="iva-toggle"><input type="checkbox" id="odIva" ${o.iva_incluido !== false ? 'checked' : ''} /> El precio de la obra ya incluye IVA</label>
      <button class="btn-accent-sm" style="width:auto;margin-top:10px;" onclick="obraGuardarDatos()">Guardar datos</button>
    </details>`;
}
async function obraGuardarCampo(campo, valor) {
  if (await sbUpdate('obras', obraActualId, { [campo]: valor })) { await obraRefrescar(); } else showToast('No se pudo guardar, revisa tu conexión');
}
async function obraGuardarDatos() {
  const total = parseFloat(cicloVal('odTotal')), ant = parseFloat(cicloVal('odAnt'));
  if (!(total >= 0) || !(ant >= 0 && ant <= 100)) { showToast('Revisa el precio y el porcentaje de anticipo (0 a 100)'); return; }
  const ok = await sbUpdate('obras', obraActualId, { descripcion: cicloVal('odDesc') || null, direccion: cicloVal('odDir') || null, telefono: cicloVal('odTel') || null, total, anticipo_pct: ant, iva_incluido: document.getElementById('odIva').checked });
  if (ok) { await obraRefrescar(); showToast('Guardado'); } else showToast('No se pudo guardar, revisa tu conexión');
}
async function obraActualizarTotal() {
  const o = obraPorId(obraActualId), q = o && cicloQ(o.cotizacion_id);
  if (!q) return;
  if (await sbUpdate('obras', o.id, { total: num(q.total) })) { await obraRefrescar(); showToast('Precio actualizado'); }
}
async function obraCambiarEstatus(v) {
  const o = obraPorId(obraActualId);
  const patch = { estatus: v };
  if (v === 'En proceso' && !o.fecha_inicio) patch.fecha_inicio = hoyISO();
  if (v === 'Entregada' && !o.fecha_entrega) patch.fecha_entrega = hoyISO();
  if (!(await sbUpdate('obras', o.id, patch))) { showToast('No se pudo guardar, revisa tu conexión'); return; }
  await obraRefrescar();
  const r = obraResumen(obraPorId(o.id));
  if (['Terminada', 'Entregada'].includes(v) && r.saldo > 0.5) showToast('Falta cobrar ' + fmtMoney(r.saldo));
}
function obraEscribir() {
  const o = obraPorId(obraActualId);
  window.open(`https://wa.me/${waPhone(o.telefono)}?text=${encodeURIComponent('Hola ' + o.cliente + ', te escribo de Spazio Luce sobre tu obra. ')}`, '_blank');
}
function obraRecordarSaldo(id) {
  const o = obraPorId(id), r = obraResumen(o);
  const anticipo = r.cobrado < 0.5 && r.anticipoFalta > 0.5;
  const msg = anticipo ? `Hola ${o.cliente}, te recuerdo el anticipo pendiente de ${fmtMoney(r.anticipoFalta)} para ${o.folio ? 'la obra ' + o.folio : 'tu obra'}. Quedo atento. ¡Gracias!`
    : `Hola ${o.cliente}, te recuerdo el saldo pendiente de ${fmtMoney(r.saldo)} de ${o.folio ? 'la obra ' + o.folio : 'tu obra'}. Quedo atento. ¡Gracias!`;
  window.open(`https://wa.me/${waPhone(o.telefono)}?text=${encodeURIComponent(msg)}`, '_blank');
}
async function obraEliminar() {
  const o = obraPorId(obraActualId);
  if (!confirm(`¿Eliminar la obra de ${o.cliente}?\n\nSe borrarán sus cobros registrados. Los gastos NO se borran: quedan como gastos generales de la empresa. La cotización no se toca.`)) return;
  if (!(await sbDelete('obras', o.id))) { showToast('No se pudo eliminar, revisa tu conexión'); return; }
  await refreshAll(); showView('obras'); showToast('Obra eliminada');
}
async function obraBorrarCobro(id) {
  if (!confirm('¿Quitar este cobro? Usa esto solo si te equivocaste al anotarlo.')) return;
  const o = obraPorId(obraActualId);
  if (!(await sbDelete('obra_pagos', id))) { showToast('No se pudo quitar, revisa tu conexión'); return; }
  await cargarObras(); await obraSincronizarCotizacion(obraPorId(o.id)); await obraRefrescar();
}
async function obraBorrarGasto(id) {
  if (!confirm('¿Quitar este gasto? Usa esto solo si te equivocaste al anotarlo.')) return;
  if (!(await sbDelete('gastos', id))) { showToast('No se pudo quitar, revisa tu conexión'); return; }
  await obraRefrescar();
}

// ---------- Cobré (desde la obra o desde el Inicio) ----------
function abrirCobro(obraId, concepto, monto) {
  const obras = (window.__obras || []).filter(o => o.estatus !== 'Cancelada' && obraResumen(o).saldo > 0.5);
  const cots = (window.__cotizaciones || []).filter(q => !obraDeCotizacion(q.id) && cicloEtapa(q) !== 'perdida' && !q.pagado);
  let destino = '';
  if (!obraId) {
    destino = `<div class="field"><label>¿Quién te pagó?</label><div class="input-wrap"><select id="cbDestino">
      <option value="">— Elige —</option>
      ${obras.length ? '<optgroup label="Obras">' + obras.map(o => `<option value="o:${o.id}">${escapeHtml(o.cliente)} — falta ${fmtMoney(obraResumen(o).saldo)}</option>`).join('') + '</optgroup>' : ''}
      ${cots.length ? '<optgroup label="Cotizaciones (se crea su obra)">' + cots.map(q => `<option value="q:${q.id}">${escapeHtml(q.client)} — ${escapeHtml(q.folio)} · ${fmtMoney(q.total)}</option>`).join('') + '</optgroup>' : ''}
    </select></div></div>`;
  }
  const o0 = obraId ? obraPorId(obraId) : null;
  cicloModal({
    titulo: '💵 Registrar un cobro', sub: o0 ? escapeHtml(o0.cliente) : 'Anota el dinero que te entró',
    html: `${destino}
      <div class="form-row"><div class="field"><label>Concepto</label><div class="input-wrap"><select id="cbConcepto">${cicloOpciones(CONCEPTOS_COBRO, concepto || (o0 && obraResumen(o0).cobrado < 0.5 ? 'Anticipo' : 'Avance'))}</select></div></div>
      <div class="field"><label>Monto recibido</label><div class="input-wrap"><input id="cbMonto" type="number" min="0" step="0.01" value="${monto ? round2(monto) : ''}" placeholder="0.00" /></div></div></div>
      <div class="form-row"><div class="field"><label>¿Cómo te pagó?</label><div class="input-wrap"><select id="cbMetodo">${cicloOpciones(METODOS_COBRO)}</select></div></div>
      <div class="field"><label>Fecha</label><div class="input-wrap"><input id="cbFecha" type="date" value="${hoyISO()}" /></div></div></div>`,
    botones: [
      { texto: 'Guardar cobro', fn: async () => {
        const m = parseFloat(cicloVal('cbMonto')) || 0;
        let id = obraId;
        if (!id) {
          const d = cicloVal('cbDestino');
          if (!d) { showToast('Elige quién te pagó'); return; }
          if (d.startsWith('o:')) id = Number(d.slice(2));
          else {
            const q = cicloQ(Number(d.slice(2)));
            if (m <= 0) { showToast('Escribe el monto recibido'); return; }
            if (q.estatus !== 'Aprobada' && !(await sbUpdate('cotizaciones', q.id, { estatus: 'Aprobada', fecha_cierre: hoyISO(), proximo_contacto: null }))) { showToast('No se pudo guardar, revisa tu conexión'); return; }
            await refreshAll();
            const nueva = await crearObraDeCotizacion(cicloQ(q.id), {});
            if (!nueva) return;
            id = nueva.id;
          }
        }
        if (m <= 0) { showToast('Escribe el monto recibido'); return; }
        const o = obraPorId(id), r = obraResumen(o);
        if (m > r.saldo + 0.01 && !confirm(`Anotaste ${fmtMoney(m)} pero a esta obra solo le faltan ${fmtMoney(r.saldo)}. ¿Es correcto?`)) return;
        const res = await sbInsert('obra_pagos', { obra_id: id, fecha: cicloVal('cbFecha') || hoyISO(), monto: m, concepto: cicloVal('cbConcepto'), metodo: cicloVal('cbMetodo') || null, generado_por: currentUser.email });
        if (!res) { showToast('No se pudo guardar el cobro, revisa tu conexión'); return; }
        cicloCerrarModal();
        await cargarObras(); await obraSincronizarCotizacion(obraPorId(id)); await refreshAll(); cicloRefrescarVistas();
        showToast('Cobro anotado: ' + fmtMoney(m));
      } },
      { texto: 'Cancelar', clase: 'link-btn', fn: cicloCerrarModal },
    ],
  });
}

// ---------- Gasté ----------
function abrirGasto(obraId) {
  const activas = (window.__obras || []).filter(o => o.estatus !== 'Cancelada');
  const sel = obraId ? `<input type="hidden" id="gsObra" value="${obraId}" />` : `<div class="field"><label>¿De qué obra es? (si es de la empresa, déjalo así)</label><div class="input-wrap"><select id="gsObra">
    <option value="">Ninguna — gasto de la empresa</option>${activas.map(o => `<option value="${o.id}">${escapeHtml(o.cliente)}${o.folio ? ' · ' + escapeHtml(o.folio) : ''}</option>`).join('')}</select></div></div>`;
  const o0 = obraId ? obraPorId(obraId) : null;
  cicloModal({
    titulo: '💸 Registrar un gasto', sub: o0 ? escapeHtml(o0.cliente) : 'Anota lo que pagaste',
    html: `${sel}
      <div class="field"><label>¿En qué lo gastaste?</label><div class="input-wrap"><input id="gsConcepto" placeholder="Ej. Cable y apagadores / Pago al electricista" maxlength="200" /></div></div>
      <div class="form-row"><div class="field"><label>Tipo</label><div class="input-wrap"><select id="gsCat" onchange="document.getElementById('gsIva').checked = ['Materiales','Herramienta'].includes(this.value)">${cicloOpciones(GASTO_CATEGORIAS)}</select></div></div>
      <div class="field"><label>Monto pagado</label><div class="input-wrap"><input id="gsMonto" type="number" min="0" step="0.01" placeholder="0.00" /></div></div></div>
      <div class="form-row"><div class="field"><label>¿A quién se lo pagaste? (opcional)</label><div class="input-wrap"><input id="gsProv" placeholder="Nombre o tienda" maxlength="120" /></div></div>
      <div class="field"><label>Fecha</label><div class="input-wrap"><input id="gsFecha" type="date" value="${hoyISO()}" /></div></div></div>
      <label class="iva-toggle"><input type="checkbox" id="gsIva" checked /> El monto ya incluye IVA (si tiene factura)</label>`,
    botones: [
      { texto: 'Guardar gasto', fn: async () => {
        const monto = parseFloat(cicloVal('gsMonto')) || 0, concepto = cicloVal('gsConcepto');
        if (!concepto) { showToast('Escribe en qué lo gastaste'); return; }
        if (monto <= 0) { showToast('Escribe el monto'); return; }
        const res = await sbInsert('gastos', { fecha: cicloVal('gsFecha') || hoyISO(), concepto, categoria: cicloVal('gsCat'), proveedor: cicloVal('gsProv') || null, monto,
          iva_incluido: document.getElementById('gsIva').checked, obra_id: Number(cicloVal('gsObra')) || null, generado_por: currentUser.email });
        if (!res) { showToast('No se pudo guardar el gasto, revisa tu conexión'); return; }
        cicloCerrarModal(); await refreshAll(); cicloRefrescarVistas(); showToast('Gasto anotado: ' + fmtMoney(monto));
      } },
      { texto: 'Cancelar', clase: 'link-btn', fn: cicloCerrarModal },
    ],
  });
}

// ---------- Inicio: dinero del mes y por cobrar ----------
function obrasPorCobrar() {
  const filas = [];
  (window.__obras || []).filter(o => o.estatus !== 'Cancelada').forEach(o => {
    const r = obraResumen(o);
    let motivo = '';
    if (['Terminada', 'Entregada'].includes(o.estatus) && r.saldo > 0.5) motivo = `falta cobrar ${fmtMoney(r.saldo)}`;
    else if (o.estatus === 'En proceso' && r.anticipoFalta > 0.5) motivo = `falta el anticipo (${fmtMoney(r.anticipoFalta)})`;
    if (!motivo) return;
    const tel = waPhone(o.telefono).length >= 10;
    filas.push(`<div class="quote-row"><div><div class="quote-client">${escapeHtml(o.cliente)}</div><div class="quote-meta">${escapeHtml(o.folio || 'Obra')} · ${motivo}</div></div>
      <div class="quote-row-actions"><button class="btn-accent-sm" style="width:auto;" onclick="abrirCobro(${o.id})">💵 Cobrar</button>${tel ? `<button class="btn-ghost-sm" onclick="obraRecordarSaldo(${o.id})">📲 Recordar</button>` : ''}<button class="btn-ghost-sm" onclick="abrirObra(${o.id})">Ver obra</button></div></div>`);
  });
  return filas;
}
function renderDinero() {
  const el = document.getElementById('dashDinero');
  if (!el) return;
  const hoy = new Date(), y = hoy.getFullYear(), m = hoy.getMonth() + 1;
  const entro = round2(ingresosCobrados().filter(x => enMes(x.fecha, y, m)).reduce((s, x) => s + x.monto, 0));
  const salio = round2((window.__gastos || []).filter(g => enMes(g.fecha, y, m)).reduce((s, g) => s + num(g.monto), 0));
  const porCobrar = round2((window.__obras || []).filter(o => o.estatus !== 'Cancelada').reduce((s, o) => s + obraResumen(o).saldo, 0));
  const mes = hoy.toLocaleDateString('es-MX', { month: 'long' });
  el.innerHTML = `<div class="dinero-fila">
      <div class="dinero-dato"><span>Entró en ${mes}</span><b class="dinero-verde">${fmtMoney(entro)}</b></div>
      <div class="dinero-dato"><span>Salió en ${mes}</span><b class="dinero-rojo">${fmtMoney(salio)}</b></div>
      <div class="dinero-dato"><span>Queda (entró − salió)</span><b>${fmtMoney(entro - salio)}</b></div>
      <div class="dinero-dato"><span>Falta por cobrar</span><b class="dinero-oro">${fmtMoney(porCobrar)}</b></div>
    </div>
    <div class="dinero-botones"><button class="btn-accent-sm dinero-btn" onclick="abrirCobro()">💵 Cobré</button><button class="btn-accent-sm dinero-btn dinero-btn-gasto" onclick="abrirGasto()">💸 Gasté</button>
      <button class="link-btn" onclick="showView('contabilidad')">Ver el detalle del mes →</button></div>`;
}
