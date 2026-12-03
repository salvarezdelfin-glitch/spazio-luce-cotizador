// Cobros y gastos de cada trabajo ganado: lo que entra, lo que sale y cuánto queda de verdad.
//
// Ya NO hay una sección "Obras" en la app. Por dentro, cada cotización ganada tiene una "cuenta" (tabla `obras`,
// con sus cobros en `obra_pagos` y sus gastos en `gastos.obra_id`) que se abre sola. Se ve y se maneja desde
// «Mis cotizaciones» (botón 💰 Cobros y gastos) y desde los botones «Cobré» y «Gasté» del Inicio.
// - Ganancia real de un trabajo = venta sin IVA − gastos sin IVA, comparada con la meta del 30 %.
// - `ingresosCobrados()` es la ÚNICA fuente de ingresos para Inicio, Contabilidad y Reportes: los cobros de cada
//   cuenta, más las cotizaciones pagadas que no tienen cuenta (así no se cuenta dos veces lo mismo).
// Usa app.js (sb*, escapeHtml, fmtMoney…) y ciclo.js (cicloModal, METODOS_COBRO…).

const GASTO_CATEGORIAS = ['Materiales', 'Mano de obra', 'Transporte', 'Herramienta', 'Renta y oficina', 'Publicidad', 'Otro'];
const CONCEPTOS_COBRO = ['Anticipo', 'Avance', 'Finiquito', 'Otro'];
const num = v => Number(v) || 0;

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
const cuentaActiva = o => o.estatus !== 'Cancelada';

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

// ---------- Abrir la cuenta de una cotización ganada ----------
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
  if (!res || !res[0]) { showToast('No se pudo abrir la cuenta del trabajo, revisa tu conexión'); return null; }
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
  if (!confirm('¿Esta cotización fue solo venta de material y no necesita llevar cobros y gastos? Ya no se te volverá a recordar.')) return;
  await cicloPatch(id, { obra_omitida: true });
}
// Mantiene la cotización al día: "pagado" solo cuando se cobró completa.
async function obraSincronizarCotizacion(o) {
  if (!o || !o.cotizacion_id) return;
  const r = obraResumen(o);
  const completa = r.total > 0 && r.saldo <= 0.01;
  const ult = r.pagos.length ? r.pagos[r.pagos.length - 1] : null;
  await sbUpdate('cotizaciones', o.cotizacion_id, completa
    ? { pagado: true, fecha_pago: ult ? ult.fecha : hoyISO(), monto_pagado: r.cobrado, metodo_pago: ult && ult.metodo ? ult.metodo : null }
    : { pagado: false, fecha_pago: null, monto_pagado: null, metodo_pago: null });
}

// ---------- Lo que se ve en «Mis cotizaciones» ----------
function obraBotonCotizacionHtml(q) {
  const o = obraDeCotizacion(q.id);
  if (o) { const r = obraResumen(o); return `<button class="btn-ghost-sm" onclick="cuentaTrabajoAbrir(${o.id})">💰 Cobros y gastos · cobrado ${r.pct}%</button>`; }
  if (cicloEtapa(q) === 'ganada' && !q.obra_omitida) return `<button class="btn-accent-sm" style="width:auto;" onclick="ofrecerCrearObra(${q.id})">💰 Llevar cobros y gastos</button>`;
  return '';
}
// Línea de dinero de una cotización ganada (cobrado, falta, gastado, ganancia real).
function cuentaResumenHtml(q) {
  const o = obraDeCotizacion(q.id);
  if (!o) return '';
  const r = obraResumen(o);
  const gan = r.gastos.length ? ` · Ganancia real <b>${Math.round(r.margen * 100)} %</b> (meta 30 %)` : '';
  return `<div class="ciclo-estado">💰 Cobrado <b>${fmtMoney(r.cobrado)}</b> de ${fmtMoney(r.total)} · ${r.saldo > 0.5 ? 'Falta <b>' + fmtMoney(r.saldo) + '</b>' : '✅ Cobrada completa'} · Gastado ${fmtMoney(r.gastado)}${gan}</div>`;
}
// En la lista del Inicio: si la cotización ya tiene cuenta, el cobro se lleva ahí.
function pagoObraHtml(q) {
  const o = obraDeCotizacion(q.id);
  return o ? obraBotonCotizacionHtml(q) : pagoBadgeHtml(q);
}

// ---------- Cobros y gastos de un trabajo (ventana) ----------
function cuentaTrabajoAbrir(id) {
  const o = obraPorId(id);
  if (!o) { showToast('No se encontró la cuenta de este trabajo'); return; }
  const r = obraResumen(o);
  const clase = r.gastos.length ? (r.margen >= 0.3 ? 'ok' : r.margen >= 0.2 ? 'medio' : 'mal') : '';
  const fila = (a, b) => `<div class="quote-row"><div>${a}</div><div class="quote-row-actions">${b}</div></div>`;
  const cobros = r.pagos.length ? r.pagos.slice().reverse().map(p => fila(
    `<div class="quote-client">${escapeHtml(p.concepto)}</div><div class="quote-meta">${fmtFechaCorta(p.fecha)}${p.metodo ? ' · ' + escapeHtml(p.metodo) : ''}</div>`,
    `<strong>${fmtMoney(p.monto)}</strong><button class="remove-row-btn" title="Quitar este cobro (solo si te equivocaste)" onclick="cuentaBorrarCobro(${p.id}, ${o.id})">✕</button>`)).join('')
    : '<div class="empty-state" style="padding:10px 0;">Todavía no hay cobros.</div>';
  const gastos = r.gastos.length ? r.gastos.map(g => fila(
    `<div class="quote-client">${escapeHtml(g.concepto)}</div><div class="quote-meta">${fmtFechaCorta(g.fecha)} · ${escapeHtml(g.categoria || '—')}${g.proveedor ? ' · ' + escapeHtml(g.proveedor) : ''}</div>`,
    `<strong>${fmtMoney(g.monto)}</strong><button class="remove-row-btn" title="Quitar este gasto (solo si te equivocaste)" onclick="cuentaBorrarGasto(${g.id}, ${o.id})">✕</button>`)).join('')
    : '<div class="empty-state" style="padding:10px 0;">Todavía no hay gastos. Anota el material y lo que pagas a la gente para saber cuánto ganas.</div>';
  cicloModal({
    titulo: '💰 Cobros y gastos', sub: `${escapeHtml(o.cliente)}${o.folio ? ' · ' + escapeHtml(o.folio) : ''}`,
    html: `<div class="cuenta-resumen">
        <div><span>Precio</span><b>${fmtMoney(r.total)}</b></div>
        <div><span>Cobrado</span><b class="dinero-verde">${fmtMoney(r.cobrado)}</b></div>
        <div><span>Falta cobrar</span><b class="dinero-oro">${fmtMoney(r.saldo)}</b></div>
        <div><span>Gastado</span><b class="dinero-rojo">${fmtMoney(r.gastado)}</b></div>
        <div class="${clase ? 'obra-gan-' + clase : ''}"><span>Ganancia real</span><b>${r.gastos.length ? fmtMoney(r.ganancia) + ' · ' + Math.round(r.margen * 100) + ' %' : '—'}</b></div>
      </div>
      ${r.gastos.length ? '' : `<p class="quote-meta">Sin gastos todavía: se estima ${fmtMoney(gananciaEstimada(r.ventaSinIva))} (30 %).</p>`}
      <h3 class="cuenta-tit">Cobros</h3>
      <div class="obra-botones"><button class="btn-accent-sm" style="width:auto;" onclick="abrirCobro(${o.id}, null, null, true)">+ Registrar cobro</button>
        ${r.anticipoFalta > 0.5 ? `<button class="btn-ghost-sm" onclick="abrirCobro(${o.id}, 'Anticipo', ${r.anticipoFalta}, true)">Cobrar anticipo (${fmtMoney(r.anticipoFalta)})</button>` : ''}
        ${r.saldo > 0.5 ? `<button class="btn-ghost-sm" onclick="abrirCobro(${o.id}, 'Finiquito', ${r.saldo}, true)">Cobrar el resto (${fmtMoney(r.saldo)})</button>` : ''}</div>
      ${cobros}
      <h3 class="cuenta-tit">Gastos</h3>
      <div class="obra-botones"><button class="btn-accent-sm" style="width:auto;" onclick="abrirGasto(${o.id}, true)">+ Registrar gasto</button></div>
      ${gastos}`,
    botones: [
      waPhone(o.telefono).length >= 10 && r.saldo > 0.5 ? { texto: '📲 Recordarle el saldo', clase: 'btn-ghost-sm', fn: () => obraRecordarSaldo(o.id) } : null,
      { texto: 'Cerrar', clase: 'btn-ghost-sm', fn: cicloCerrarModal },
    ].filter(Boolean),
  });
}
function obraRecordarSaldo(id) {
  const o = obraPorId(id), r = obraResumen(o);
  const anticipo = r.cobrado < 0.5 && r.anticipoFalta > 0.5;
  const msg = anticipo ? `Hola ${o.cliente}, te recuerdo el anticipo pendiente de ${fmtMoney(r.anticipoFalta)} para ${o.folio ? 'la cotización ' + o.folio : 'tu trabajo'}. Quedo atento. ¡Gracias!`
    : `Hola ${o.cliente}, te recuerdo el saldo pendiente de ${fmtMoney(r.saldo)} de ${o.folio ? 'la cotización ' + o.folio : 'tu trabajo'}. Quedo atento. ¡Gracias!`;
  window.open(`https://wa.me/${waPhone(o.telefono)}?text=${encodeURIComponent(msg)}`, '_blank');
}
async function cuentaBorrarCobro(id, obraId) {
  if (!confirm('¿Quitar este cobro? Usa esto solo si te equivocaste al anotarlo.')) return;
  if (!(await sbDelete('obra_pagos', id))) { showToast('No se pudo quitar, revisa tu conexión'); return; }
  await cargarObras(); await obraSincronizarCotizacion(obraPorId(obraId)); await refreshAll(); cicloRefrescarVistas(); cuentaTrabajoAbrir(obraId);
}
async function cuentaBorrarGasto(id, obraId) {
  if (!confirm('¿Quitar este gasto? Usa esto solo si te equivocaste al anotarlo.')) return;
  if (!(await sbDelete('gastos', id))) { showToast('No se pudo quitar, revisa tu conexión'); return; }
  await refreshAll(); cicloRefrescarVistas(); cuentaTrabajoAbrir(obraId);
}

// ---------- Cobré (desde la cuenta de un trabajo o desde el Inicio) ----------
function abrirCobro(obraId, concepto, monto, volverACuenta) {
  const obras = (window.__obras || []).filter(o => cuentaActiva(o) && obraResumen(o).saldo > 0.5);
  const cots = (window.__cotizaciones || []).filter(q => !obraDeCotizacion(q.id) && cicloEtapa(q) !== 'perdida' && !q.pagado);
  let destino = '';
  if (!obraId) {
    destino = `<div class="field"><label>¿Quién te pagó?</label><div class="input-wrap"><select id="cbDestino">
      <option value="">— Elige —</option>
      ${obras.length ? '<optgroup label="Trabajos con saldo por cobrar">' + obras.map(o => `<option value="o:${o.id}">${escapeHtml(o.cliente)} — falta ${fmtMoney(obraResumen(o).saldo)}</option>`).join('') + '</optgroup>' : ''}
      ${cots.length ? '<optgroup label="Otras cotizaciones (se abre su cuenta)">' + cots.map(q => `<option value="q:${q.id}">${escapeHtml(q.client)} — ${escapeHtml(q.folio)} · ${fmtMoney(q.total)}</option>`).join('') + '</optgroup>' : ''}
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
        if (m > r.saldo + 0.01 && !confirm(`Anotaste ${fmtMoney(m)} pero a este trabajo solo le faltan ${fmtMoney(r.saldo)}. ¿Es correcto?`)) return;
        const res = await sbInsert('obra_pagos', { obra_id: id, fecha: cicloVal('cbFecha') || hoyISO(), monto: m, concepto: cicloVal('cbConcepto'), metodo: cicloVal('cbMetodo') || null, generado_por: currentUser.email });
        if (!res) { showToast('No se pudo guardar el cobro, revisa tu conexión'); return; }
        cicloCerrarModal();
        await cargarObras(); await obraSincronizarCotizacion(obraPorId(id)); await refreshAll(); cicloRefrescarVistas();
        showToast('Cobro anotado: ' + fmtMoney(m));
        if (volverACuenta) cuentaTrabajoAbrir(id);
      } },
      { texto: 'Cancelar', clase: 'link-btn', fn: () => { cicloCerrarModal(); if (volverACuenta && obraId) cuentaTrabajoAbrir(obraId); } },
    ],
  });
}

// ---------- Gasté ----------
function abrirGasto(obraId, volverACuenta) {
  const activas = (window.__obras || []).filter(cuentaActiva);
  const sel = obraId ? `<input type="hidden" id="gsObra" value="${obraId}" />` : `<div class="field"><label>¿De qué trabajo es? (si es de la empresa, déjalo así)</label><div class="input-wrap"><select id="gsObra">
    <option value="">Ninguno — gasto de la empresa</option>${activas.map(o => `<option value="${o.id}">${escapeHtml(o.cliente)}${o.folio ? ' · ' + escapeHtml(o.folio) : ''}</option>`).join('')}</select></div></div>`;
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
        const idObra = Number(cicloVal('gsObra')) || null;
        const res = await sbInsert('gastos', { fecha: cicloVal('gsFecha') || hoyISO(), concepto, categoria: cicloVal('gsCat'), proveedor: cicloVal('gsProv') || null, monto,
          iva_incluido: document.getElementById('gsIva').checked, obra_id: idObra, generado_por: currentUser.email });
        if (!res) { showToast('No se pudo guardar el gasto, revisa tu conexión'); return; }
        cicloCerrarModal(); await refreshAll(); cicloRefrescarVistas(); showToast('Gasto anotado: ' + fmtMoney(monto));
        if (volverACuenta && idObra) cuentaTrabajoAbrir(idObra);
      } },
      { texto: 'Cancelar', clase: 'link-btn', fn: () => { cicloCerrarModal(); if (volverACuenta && obraId) cuentaTrabajoAbrir(obraId); } },
    ],
  });
}

// ---------- Inicio: dinero del mes y por cobrar ----------
function obrasPorCobrar() {
  const filas = [];
  (window.__obras || []).filter(cuentaActiva).forEach(o => {
    const r = obraResumen(o);
    if (r.saldo <= 0.5) return;
    const motivo = r.cobrado < 0.5 ? `aún sin cobrar nada (falta ${fmtMoney(r.saldo)})` : `falta cobrar ${fmtMoney(r.saldo)}`;
    const tel = waPhone(o.telefono).length >= 10;
    filas.push(`<div class="quote-row"><div><div class="quote-client">${escapeHtml(o.cliente)}</div><div class="quote-meta">${escapeHtml(o.folio || 'Trabajo')} · ${motivo}</div></div>
      <div class="quote-row-actions"><button class="btn-accent-sm" style="width:auto;" onclick="abrirCobro(${o.id})">💵 Cobrar</button>${tel ? `<button class="btn-ghost-sm" onclick="obraRecordarSaldo(${o.id})">📲 Recordar</button>` : ''}<button class="btn-ghost-sm" onclick="cuentaTrabajoAbrir(${o.id})">Ver cuenta</button></div></div>`);
  });
  return filas;
}
function renderDinero() {
  const el = document.getElementById('dashDinero');
  if (!el) return;
  const hoy = new Date(), y = hoy.getFullYear(), m = hoy.getMonth() + 1;
  const entro = round2(ingresosCobrados().filter(x => enMes(x.fecha, y, m)).reduce((s, x) => s + x.monto, 0));
  const salio = round2((window.__gastos || []).filter(g => enMes(g.fecha, y, m)).reduce((s, g) => s + num(g.monto), 0));
  const porCobrar = round2((window.__obras || []).filter(cuentaActiva).reduce((s, o) => s + obraResumen(o).saldo, 0));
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
