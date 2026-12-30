// Ciclo de cada cotización: Hecha → Mandada → Esperando respuesta → Ganada o Perdida.
//
// Responde a: "¿dónde están mis cotizaciones, a quién ya se la mandé, a quién le debo
// una llamada?". No cambia cómo se hace ni se calcula una cotización: solo agrega,
// alrededor de ella, el seguimiento y el registro del resultado.
//
// - "Mis cotizaciones" (vista): todas, con buscador y filtros; cada fila dice en qué paso va
//   y trae el botón de lo que sigue. El PDF no hay que buscarlo: se vuelve a generar al abrirla.
// - "Qué hacer hoy" (panel del Inicio): por mandar, dar seguimiento, ganadas sin cuenta de cobros, por cobrar.
// - Seguimiento: cada contacto se anota (columna cotizaciones.seguimientos) y la app avisa
//   cuándo toca el siguiente (a los 3, 7, 14 días…) o en la fecha que se elija.
// - Resultado: "Se ganó" (abre la cuenta de cobros y gastos, con el anticipo) o "Se perdió" (con el motivo).
// - "Revisar datos": lista lo que falta o está raro, sin cambiar nada solo.
// Usa app.js (sbUpdate, refreshAll, escapeHtml, showToast, fmtMoney, waPhone, diasDesde…) y obras.js.

// Las cotizaciones hechas antes de este sistema no tienen fecha de envío: se dan por mandadas.
const CICLO_DESDE = '2026-12-03';
// Días de espera antes del 1.º, 2.º, 3.º y siguientes seguimientos.
const SEG_ESPERA = [3, 4, 7, 7];
const MOTIVOS_PERDIDA = ['Le pareció caro', 'Compró con otra empresa', 'Ya no va a hacer el trabajo', 'No contestó', 'Lo pospuso', 'Otro'];
const METODOS_COBRO = ['Efectivo', 'Transferencia', 'Tarjeta / CLIP', 'Cheque', 'Otro'];

let cicloFiltro = 'accion';
let cicloBusqueda = '';

function hoyISO() { return todayForDateInput(); }
function cicloSumaDias(dias) {
  const d = new Date(); d.setDate(d.getDate() + dias);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
function cicloQ(id) { return (window.__cotizaciones || []).find(c => c.id === id); }
function cicloSeg(q) { return Array.isArray(q.seguimientos) ? q.seguimientos : []; }
function cicloUltimoToque(q) {
  const s = cicloSeg(q);
  const ult = s.length ? s[s.length - 1] : null;
  return (ult && (ult.f || ult)) || q.enviada_at || q.fecha;
}
function cicloDias(fecha) { return Math.max(0, diasDesde(fecha)); }

// Paso en el que va una cotización.
function cicloEtapa(q) {
  if (q.estatus === 'Aprobada' || q.pagado) return 'ganada';
  if (q.estatus === 'Rechazada') return 'perdida';
  if (!q.enviada_at && String(q.fecha || '').slice(0, 10) >= CICLO_DESDE) return 'pormandar';
  return 'espera';
}
// ¿Ya toca darle seguimiento?
function cicloToca(q) {
  if (cicloEtapa(q) !== 'espera') return false;
  if (!cicloEsLider(q)) return false;   // varias opciones de lo mismo: se le da seguimiento una sola vez
  if (typeof propuestaAceptada === 'function' && propuestaAceptada(q)) return false;   // ya aceptó: falta confirmar, no insistirle
  if (q.proximo_contacto) return q.proximo_contacto <= hoyISO();
  const n = cicloSeg(q).length;
  return cicloDias(cicloUltimoToque(q)) >= SEG_ESPERA[Math.min(n, SEG_ESPERA.length - 1)];
}
const ETAPA_TXT = { pormandar: 'Por mandar', espera: 'Esperando respuesta', ganada: 'Ganada', perdida: 'Perdida' };
const ETAPA_PILL = { pormandar: 'pill-revision', espera: 'pill-enviada', ganada: 'pill-aprobada', perdida: 'pill-rechazada' };

// ---------- Ventana emergente sencilla (la usan también las Obras y el dinero) ----------
function cicloModal(opts) {
  cicloCerrarModal();
  const el = document.createElement('div');
  el.id = 'cicloVentanaModal';
  el.className = 'ciclo-overlay';
  el.innerHTML = `<div class="card ciclo-card">
    <h1 style="font-size:18px;">${opts.titulo}</h1>
    ${opts.sub ? `<div class="sub">${opts.sub}</div>` : ''}
    <div class="ciclo-cuerpo">${opts.html || ''}</div>
    <div class="ciclo-botones"></div>
  </div>`;
  const zona = el.querySelector('.ciclo-botones');
  (opts.botones || []).forEach(b => {
    const btn = document.createElement('button');
    btn.className = b.clase || 'btn-accent-sm';
    btn.style.width = 'auto';
    btn.textContent = b.texto;
    btn.onclick = async () => {
      if (btn.disabled) return;
      btn.disabled = true;
      try { await b.fn(); } finally { btn.disabled = false; }
    };
    zona.appendChild(btn);
  });
  el.addEventListener('mousedown', e => { if (e.target === el) cicloCerrarModal(); });
  (document.querySelector('main') || document.body).appendChild(el);
  const primero = el.querySelector('input:not([type=checkbox]),select,textarea');
  if (primero) setTimeout(() => primero.focus(), 30);
  return el;
}
function cicloCerrarModal() {
  const el = document.getElementById('cicloVentanaModal');
  if (el) el.remove();
}
function cicloVal(id) { const el = document.getElementById(id); return el ? el.value.trim() : ''; }
function cicloOpciones(lista, sel) {
  return lista.map(x => `<option value="${escapeHtml(x)}"${x === sel ? ' selected' : ''}>${escapeHtml(x)}</option>`).join('');
}

async function cicloPatch(id, patch) {
  const ok = await sbUpdate('cotizaciones', id, patch);
  if (!ok) { showToast('No se pudo guardar, revisa tu conexión'); return false; }
  await refreshAll();
  cicloRefrescarVistas();
  return true;
}
function cicloRefrescarVistas() {
  const visible = id => { const el = document.getElementById(id); return el && !el.classList.contains('hidden'); };
  if (visible('view-ciclo')) renderCiclo();
  if (visible('view-revision')) renderRevision();
}

// ---------- Mandada ----------
async function cicloMarcarEnviada(quote, canal) {
  const lista = window.__cotizaciones || [];
  const q = lista.find(c => quote.id != null && c.id === quote.id)
    || lista.find(c => c.folio === quote.folio && c.client === quote.client);
  if (!q || q.enviada_at) return;
  const ok = await sbUpdate('cotizaciones', q.id, { enviada_at: new Date().toISOString(), canal_envio: canal || 'WhatsApp' });
  if (ok) { await refreshAll(); cicloRefrescarVistas(); alMostrarReciboCiclo(q); }
}

// ---------- Seguimiento ----------
function mensajeSeguimiento(q) {
  const c = q.client;
  const n = cicloSeg(q).length;
  if (n === 0) return `Hola ${c}, ¿pudiste revisar la cotización ${q.folio} de Spazio Luce? Quedo atento a cualquier duda. ¡Gracias!`;
  if (n === 1) return `Hola ${c}, te escribo de nuevo por la cotización ${q.folio}. ¿Tienes alguna duda o quieres que la ajustemos? Con gusto lo vemos.`;
  return `Hola ${c}, ¿sigues interesado en la cotización ${q.folio}? Si ya no es el momento no hay problema, solo avísame para dejarla cerrada. ¡Gracias!`;
}
async function cicloAnotarContacto(q, canal, nota) {
  const seg = cicloSeg(q).concat([{ f: new Date().toISOString(), t: canal, n: nota || '' }]);
  await cicloPatch(q.id, { seguimientos: seg, proximo_contacto: null });
}
function cicloSeguir(id) {
  const q = cicloQ(id);
  if (!q) return;
  const tel = waPhone(q.phone);
  if (tel.length < 10) { cicloPedirTelefono(id); return; }
  // Se abre WhatsApp en el mismo clic (si no, el navegador bloquea la ventana).
  window.open(`https://wa.me/${tel}?text=${encodeURIComponent(mensajeSeguimiento(q))}`, '_blank');
  cicloAnotarContacto(q, 'WhatsApp');
  showToast('Anotado: le escribiste hoy. Te aviso cuándo toca el siguiente.');
}
function cicloPedirTelefono(id) {
  const q = cicloQ(id);
  if (!q) return;
  cicloModal({
    titulo: 'Falta el teléfono', sub: `${escapeHtml(q.client)} · ${escapeHtml(q.folio)}`,
    html: `<p class="ciclo-p">Esta cotización no tiene teléfono, por eso no se le puede escribir por WhatsApp. Escríbelo aquí (10 dígitos) y queda guardado.</p>
      <div class="field"><div class="input-wrap"><input id="cicloTel" inputmode="tel" placeholder="10 dígitos" /></div></div>`,
    botones: [
      { texto: 'Guardar y escribirle', fn: async () => {
        const tel = cicloVal('cicloTel');
        if (waPhone(tel).length < 10) { showToast('Escribe los 10 dígitos del teléfono'); return; }
        cicloCerrarModal();
        const ok = await sbUpdate('cotizaciones', id, { phone: tel });
        if (!ok) { showToast('No se pudo guardar, revisa tu conexión'); return; }
        await refreshAll();
        const q2 = cicloQ(id);
        window.open(`https://wa.me/${waPhone(tel)}?text=${encodeURIComponent(mensajeSeguimiento(q2))}`, '_blank');
        cicloAnotarContacto(q2, 'WhatsApp');
      } },
      { texto: 'Cancelar', clase: 'link-btn', fn: cicloCerrarModal },
    ],
  });
}
function cicloYaHable(id) {
  const q = cicloQ(id);
  if (!q) return;
  cicloModal({
    titulo: 'Ya le hablé', sub: `${escapeHtml(q.client)} · ${escapeHtml(q.folio)}`,
    html: `<div class="field"><label>¿Cómo?</label><div class="input-wrap"><select id="cicloCanal">${cicloOpciones(['Llamada', 'WhatsApp', 'En persona', 'Correo'])}</select></div></div>
      <div class="field"><label>¿Qué te dijo? (opcional)</label><div class="input-wrap"><input id="cicloNota" placeholder="Ej. Lo está pensando, me habla el viernes" /></div></div>`,
    botones: [
      { texto: 'Guardar', fn: async () => { const c = cicloVal('cicloCanal'), n = cicloVal('cicloNota'); cicloCerrarModal(); await cicloAnotarContacto(q, c, n); showToast('Anotado'); } },
      { texto: 'Cancelar', clase: 'link-btn', fn: cicloCerrarModal },
    ],
  });
}
function cicloMasTarde(id) {
  const q = cicloQ(id);
  if (!q) return;
  const fijar = async (iso) => { cicloCerrarModal(); if (await cicloPatch(id, { proximo_contacto: iso })) showToast('Te aviso el ' + fmtFechaCorta(iso)); };
  cicloModal({
    titulo: 'Avísame después', sub: `${escapeHtml(q.client)} · ${escapeHtml(q.folio)}`,
    html: `<p class="ciclo-p">¿Cuándo quieres que te recuerde darle seguimiento?</p>
      <div class="ciclo-rapidos">
        <button class="btn-ghost-sm" id="cicloR3">En 3 días</button>
        <button class="btn-ghost-sm" id="cicloR7">En 1 semana</button>
        <button class="btn-ghost-sm" id="cicloR15">En 15 días</button>
      </div>
      <div class="field"><label>O elige una fecha</label><div class="input-wrap"><input type="date" id="cicloFechaSig" min="${hoyISO()}" /></div></div>`,
    botones: [
      { texto: 'Guardar fecha', fn: async () => { const f = cicloVal('cicloFechaSig'); if (!f) { showToast('Elige una fecha'); return; } await fijar(f); } },
      { texto: 'Cancelar', clase: 'link-btn', fn: cicloCerrarModal },
    ],
  });
  document.getElementById('cicloR3').onclick = () => fijar(cicloSumaDias(3));
  document.getElementById('cicloR7').onclick = () => fijar(cicloSumaDias(7));
  document.getElementById('cicloR15').onclick = () => fijar(cicloSumaDias(15));
}

// ---------- Resultado ----------
function cicloGanada(id) {
  const q = cicloQ(id);
  if (!q) return;
  const sugerido = Math.round((Number(q.total) || 0) * 0.5 * 100) / 100;
  const yaObra = typeof obraDeCotizacion === 'function' && obraDeCotizacion(id);
  cicloModal({
    titulo: '¡Se ganó!', sub: `${escapeHtml(q.client)} · ${escapeHtml(q.folio)} · ${fmtMoney(q.total)}`,
    html: yaObra ? '<p class="ciclo-p">Esta cotización ya lleva sus cobros y gastos. Solo se marcará como ganada.</p>' : `
      <p class="ciclo-p">Se marca como ganada y se abre su cuenta para llevar lo que cobras y lo que gastas.</p>
      <div class="field"><label>¿Ya te dio anticipo? Monto recibido (si no, déjalo vacío)</label>
        <div class="input-wrap"><input id="cicloAnticipo" type="number" min="0" step="0.01" placeholder="Ej. ${sugerido.toFixed(2)} (la mitad)" /></div></div>
      <div class="field"><label>¿Cómo te pagó?</label><div class="input-wrap"><select id="cicloMetodo">${cicloOpciones(METODOS_COBRO)}</select></div></div>`,
    botones: [
      { texto: 'Guardar', fn: async () => {
        const monto = parseFloat(cicloVal('cicloAnticipo')) || 0;
        const metodo = cicloVal('cicloMetodo');
        cicloCerrarModal();
        const ok = await sbUpdate('cotizaciones', id, { estatus: 'Aprobada', fecha_cierre: hoyISO(), proximo_contacto: null });
        if (!ok) { showToast('No se pudo guardar, revisa tu conexión'); return; }
        await refreshAll();
        await cicloCerrarHermanas(id);
        if (yaObra) { cicloRefrescarVistas(); showToast('Marcada como ganada'); return; }
        const obra = await crearObraDeCotizacion(cicloQ(id), { anticipo: monto, metodo });
        if (obra) { showToast('¡Ganada! Anota lo que te paguen con Cobré'); cicloRefrescarVistas(); }
      } },
      { texto: 'Cancelar', clase: 'link-btn', fn: cicloCerrarModal },
    ],
  });
}
function cicloPerdida(id) {
  const q = cicloQ(id);
  if (!q) return;
  cicloModal({
    titulo: 'Se perdió', sub: `${escapeHtml(q.client)} · ${escapeHtml(q.folio)} · ${fmtMoney(q.total)}`,
    html: `<p class="ciclo-p">Anotar por qué se perdió sirve para mejorar los precios y la forma de cotizar.</p>
      <div class="field"><label>Motivo</label><div class="input-wrap"><select id="cicloMotivo">${cicloOpciones(MOTIVOS_PERDIDA)}</select></div></div>
      <div class="field"><label>Algo más (opcional)</label><div class="input-wrap"><input id="cicloMotivoNota" placeholder="Ej. Otro le dio $8,000 menos" maxlength="300" /></div></div>`,
    botones: [
      { texto: 'Guardar', fn: async () => {
        const base = cicloVal('cicloMotivo'), extra = cicloVal('cicloMotivoNota');
        cicloCerrarModal();
        if (await cicloPatch(id, { estatus: 'Rechazada', motivo_perdido: extra ? base + ' — ' + extra : base, fecha_cierre: hoyISO(), proximo_contacto: null })) showToast('Anotado');
      } },
      { texto: 'Cancelar', clase: 'link-btn', fn: cicloCerrarModal },
    ],
  });
}
async function cicloReabrir(id) {
  if (!confirm('¿Volver a poner esta cotización como "esperando respuesta"?')) return;
  await cicloPatch(id, { estatus: 'Enviada', motivo_perdido: null, fecha_cierre: null });
}

// ---------- Mis cotizaciones ----------
// Al escribir en el buscador se revisan TODAS, sin importar el filtro de arriba (antes una ganada o
// perdida no salía si estaba puesto "Necesitan acción").
function cicloFiltrar(lista) {
  if (cicloBusqueda.trim()) return lista.filter(q => cotizacionCoincide(q, cicloBusqueda));
  return lista.filter(q => {
    const e = cicloEtapa(q);
    switch (cicloFiltro) {
      case 'accion': return e === 'pormandar' || cicloToca(q) || (e === 'espera' && typeof propuestaAceptada === 'function' && !!propuestaAceptada(q));
      case 'pormandar': return e === 'pormandar';
      case 'espera': return e === 'espera';
      case 'ganada': return e === 'ganada';
      case 'perdida': return e === 'perdida';
      default: return true;
    }
  });
}
function cicloConteos(lista) {
  const c = { accion: 0, pormandar: 0, espera: 0, ganada: 0, perdida: 0, todas: lista.length };
  lista.forEach(q => { const e = cicloEtapa(q); c[e]++; if (e === 'pormandar' || cicloToca(q) || (e === 'espera' && typeof propuestaAceptada === 'function' && propuestaAceptada(q))) c.accion++; });
  return c;
}
function cicloEstadoTexto(q) {
  const e = cicloEtapa(q);
  if (e === 'pormandar') return 'Todavía no la has mandado al cliente';
  if (e === 'ganada') return 'Cierre: ' + (q.fecha_cierre ? fmtFechaCorta(q.fecha_cierre) : (q.fecha_pago ? fmtFechaCorta(q.fecha_pago) : 'ganada'));
  if (e === 'perdida') return 'Motivo: ' + escapeHtml(q.motivo_perdido || 'sin anotar');
  const partes = [];
  partes.push(q.enviada_at ? `Mandada el ${fmtFechaCorta(q.enviada_at)}${q.canal_envio ? ' por ' + escapeHtml(q.canal_envio) : ''}` : `Hecha el ${fmtFechaCorta(q.fecha)}`);
  const s = cicloSeg(q);
  partes.push(s.length ? `${s.length} seguimiento${s.length > 1 ? 's' : ''} (último hace ${cicloDias(cicloUltimoToque(q))} d)` : `hace ${cicloDias(q.fecha)} días, sin seguimiento`);
  if (q.proximo_contacto) partes.push('te aviso el ' + fmtFechaCorta(q.proximo_contacto));
  return partes.join(' · ');
}
function cicloBotonesFila(q) {
  const e = cicloEtapa(q);
  const abrir = `<button class="btn-ghost-sm" title="Abre la cotización y el PDF; desde ahí la mandas o la guardas" onclick="reprintQuote(${q.id})">Abrir / mandar PDF</button>`;
  if (e === 'pormandar') {
    return `<button class="btn-accent-sm" style="width:auto;" onclick="reprintQuote(${q.id})">Mandar al cliente</button>
      <button class="btn-ghost-sm" onclick="cicloMarcarEnviada(cicloQ(${q.id}), 'Otro')" title="Si ya se la diste en persona o por otro medio">Ya se la mandé</button>
      <button class="btn-ghost-sm" onclick="propuestaAbrir(${q.id})" title="Un enlace para que el cliente vea su cotización y la acepte desde el celular">Enlace para que la acepte</button>
      <button class="btn-ghost-sm" onclick="cicloNuevaOpcion(${q.id})" title="Copiar esta cotización como otra opción para el mismo cliente">Otra opción</button>`;
  }
  if (e === 'espera') {
    const toca = cicloToca(q);
    return `<button class="${toca ? 'btn-accent-sm' : 'btn-ghost-sm'}" style="${toca ? 'width:auto;' : ''}" onclick="cicloSeguir(${q.id})">Dar seguimiento</button>
      <button class="btn-ghost-sm" onclick="cicloGanada(${q.id})">Se ganó</button>
      <button class="btn-ghost-sm" onclick="cicloPerdida(${q.id})">Se perdió</button>
      <button class="btn-ghost-sm" onclick="cicloYaHable(${q.id})" title="Anotar que ya hablaste con el cliente">Ya le hablé</button>
      <button class="btn-ghost-sm" onclick="cicloMasTarde(${q.id})">Después</button>
      <button class="btn-ghost-sm" onclick="propuestaAbrir(${q.id})" title="Un enlace para que el cliente vea su cotización y la acepte desde el celular">Enlace para que la acepte</button>
      <button class="btn-ghost-sm" onclick="cicloNuevaOpcion(${q.id})" title="Copiar esta cotización como otra opción para el mismo cliente">Otra opción</button>${abrir}`;
  }
  if (e === 'ganada') return obraBotonCotizacionHtml(q) + abrir;
  return `<button class="btn-ghost-sm" onclick="cicloReabrir(${q.id})">Reabrir</button>${abrir}`;
}
function cicloFilaHtml(q) {
  const e = cicloEtapa(q);
  const toca = cicloToca(q);
  return `<div class="ciclo-fila ciclo-${e}${toca ? ' ciclo-toca' : ''}">
    <div class="ciclo-fila-top">
      <div>
        <div class="quote-client">${escapeHtml(q.client)}${q.grupo_id ? ` <span class="pill pill-opcion">Opción ${escapeHtml(q.opcion || 'A')} de ${cicloGrupo(q).length}</span>` : ''}</div>
        <div class="quote-meta">${escapeHtml(q.folio)} · ${fmtMoney(q.total)}${q.address ? ' · ' + escapeHtml(q.address) : ''}${q.phone ? '' : ' · <span class="pill-seguir">sin teléfono</span>'}</div>
      </div>
      <span class="pill ${ETAPA_PILL[e]}">${ETAPA_TXT[e]}${toca ? ' · toca seguimiento' : ''}</span>
    </div>
    <div class="ciclo-estado">${cicloEstadoTexto(q)}</div>
    ${cicloIncluyeHtml(q)}
    ${typeof propuestaEstadoHtml === 'function' ? propuestaEstadoHtml(q) : ''}
    ${typeof cuentaResumenHtml === 'function' ? cuentaResumenHtml(q) : ''}
    <div class="ciclo-fila-botones">${cicloBotonesFila(q)}</div>
  </div>`;
}
// Cuando se encontró por lo que lleva adentro, se dice cuál renglón fue.
function cicloIncluyeHtml(q) {
  if (!cicloBusqueda.trim()) return '';
  const hit = cotizacionCoincide(q, cicloBusqueda);
  if (!hit || !hit.renglon) return '';
  return `<div class="ciclo-incluye">Incluye: <b>${escapeHtml(hit.renglon.name)}</b> · ${fmtMoney(hit.renglon.importe)}</div>`;
}
function cicloHallazgoHtml(cuantas) {
  if (!cicloBusqueda.trim()) return '';
  return `<span>${cuantas} ${cuantas === 1 ? 'encontrada' : 'encontradas'} entre todas tus cotizaciones</span>
    <button type="button" class="link-btn" onclick="cicloSetFiltro(cicloFiltro)">Borrar búsqueda</button>`;
}
function prepareCiclo() { cicloBusqueda = ''; renderCiclo(); }
function cicloSetFiltro(f) { cicloFiltro = f; cicloBusqueda = ''; renderCiclo(); }
function cicloBuscar(v) { cicloBusqueda = v; renderCiclo(true); }
function renderCiclo(sinReconstruir) {
  const cont = document.getElementById('view-ciclo');
  const todas = window.__cotizaciones || [];
  const cnt = cicloConteos(todas);
  const chips = [['accion', 'Necesitan acción'], ['pormandar', 'Por mandar'], ['espera', 'Esperando respuesta'], ['ganada', 'Ganadas'], ['perdida', 'Perdidas'], ['todas', 'Todas']];
  const buscando = !!cicloBusqueda.trim();
  const chipsHtml = chips.map(([k, t]) => `<button class="ciclo-chip${!buscando && cicloFiltro === k ? ' activo' : ''}" onclick="cicloSetFiltro('${k}')">${t} <b>${cnt[k]}</b></button>`).join('');
  const lista = cicloFiltrar(todas);
  const vacio = buscando ? `No encontré ninguna con «${escapeHtml(cicloBusqueda.trim())}». Prueba con una sola palabra: el nombre del cliente o lo que llevaba.`
    : cicloFiltro === 'accion' && todas.length ? 'No hay nada pendiente por hacer. ¡Todo al día!' : 'No hay cotizaciones en esta lista.';
  const filas = lista.length ? lista.map(cicloFilaHtml).join('') : `<div class="empty-state">${vacio}</div>`;
  if (sinReconstruir && document.getElementById('cicloLista')) {
    document.getElementById('cicloLista').innerHTML = filas;
    document.getElementById('cicloChips').innerHTML = chipsHtml;
    document.getElementById('cicloHallazgo').innerHTML = cicloHallazgoHtml(lista.length);
    return;
  }
  cont.innerHTML = `
    <div class="topbar">
      <div><h2>Mis cotizaciones</h2><div class="sub">Todas están aquí. Cada una dice en qué paso va y qué sigue.</div></div>
      <button class="btn-accent-sm" onclick="showView('cotizador')">+ Nueva cotización</button>
    </div>
    <div class="ciclo-aviso"><b>¿No encuentras el archivo PDF en la computadora? No hace falta buscarlo.</b> Busca aquí al cliente y pulsa <b>Abrir / mandar PDF</b>: el PDF se vuelve a hacer al momento, igualito, y desde ahí lo mandas por WhatsApp o lo guardas.</div>
    <div class="input-wrap ciclo-buscar"><input id="cicloBuscar" type="search" autocomplete="off" placeholder="Escribe el cliente o lo que llevaba: persiana, herrería…" value="${escapeHtml(cicloBusqueda)}" oninput="cicloBuscar(this.value)" /></div>
    <div class="ciclo-hallazgo" id="cicloHallazgo">${cicloHallazgoHtml(lista.length)}</div>
    <div class="ciclo-chips" id="cicloChips">${chipsHtml}</div>
    <div id="cicloLista">${filas}</div>`;
}

// ---------- Qué hacer hoy (Inicio) ----------
function hoyGrupo(titulo, items, vacio) {
  if (!items.length) return '';
  return `<div class="hoy-grupo"><div class="hoy-grupo-titulo">${titulo} <span>(${items.length})</span></div>${items.slice(0, 5).join('')}${items.length > 5 ? `<button class="link-btn" onclick="showView('ciclo')">…y ${items.length - 5} más · ver todas</button>` : ''}</div>`;
}
function hoyFila(q, detalle, botones) {
  return `<div class="quote-row"><div><div class="quote-client">${escapeHtml(q.client)}</div><div class="quote-meta">${escapeHtml(q.folio)} · ${fmtMoney(q.total)} · ${detalle}</div></div><div class="quote-row-actions">${botones}</div></div>`;
}
function renderHoy(cotizaciones) {
  const panel = document.getElementById('dashSeguimiento');
  if (!panel) return;
  panel.classList.remove('hidden');
  const porMandar = cotizaciones.filter(q => cicloEtapa(q) === 'pormandar').map(q =>
    hoyFila(q, 'hecha ' + fmtFechaCorta(q.fecha), `<button class="btn-accent-sm" style="width:auto;" onclick="reprintQuote(${q.id})">Mandar</button>`));
  const seguir = cotizaciones.filter(cicloToca).sort((a, b) => (Number(b.total) || 0) - (Number(a.total) || 0)).map(q =>
    hoyFila(q, `<span class="pill-seguir">${cicloSeg(q).length ? 'último contacto hace ' + cicloDias(cicloUltimoToque(q)) + ' d' : 'hace ' + cicloDias(q.fecha) + ' días sin respuesta'}</span>`,
      `<button class="btn-accent-sm" style="width:auto;" onclick="cicloSeguir(${q.id})">Escribirle</button><button class="btn-ghost-sm" onclick="cicloGanada(${q.id})">Ganó</button><button class="btn-ghost-sm" onclick="cicloPerdida(${q.id})">Perdió</button>`));
  const ganadasSinObra = cotizaciones.filter(q => cicloEtapa(q) === 'ganada' && !q.obra_omitida && !obraDeCotizacion(q.id)).map(q =>
    hoyFila(q, 'ganada, falta llevar sus cobros', `<button class="btn-accent-sm" style="width:auto;" onclick="ofrecerCrearObra(${q.id})">Llevar cobros</button><button class="btn-ghost-sm" title="Fue solo venta de material, no necesita llevar cobros y gastos" onclick="obraOmitir(${q.id})">Solo venta</button>`));
  const porCobrar = typeof obrasPorCobrar === 'function' ? obrasPorCobrar() : [];
  const aceptadas = typeof propuestaAceptada === 'function' ? cotizaciones.filter(q => cicloEtapa(q) === 'espera' && propuestaAceptada(q)).map(q =>
    hoyFila(q, 'el cliente la aceptó con el enlace', `<button class="btn-accent-sm" style="width:auto;" onclick="cicloGanada(${q.id})">Confirmar: se ganó</button>`)) : [];
  const grupos = [
    hoyGrupo('El cliente aceptó', aceptadas),
    hoyGrupo('Por mandar al cliente', porMandar),
    hoyGrupo('Dar seguimiento', seguir),
    hoyGrupo('Ganadas: falta llevar sus cobros', ganadasSinObra),
    hoyGrupo('Por cobrar', porCobrar),
  ].join('');
  panel.innerHTML = `<h3>Qué hacer hoy</h3>
    ${grupos || '<div class="empty-state">Todo al día. No hay nada pendiente por hacer hoy.</div>'}
    <div style="margin-top:12px;"><button class="btn-ghost-sm" onclick="showView('ciclo')">Ver todas mis cotizaciones</button></div>`;
}

// ---------- En la pantalla "Cotización lista": estado y siguiente paso ----------
function alMostrarReciboCiclo(quote) {
  const box = document.querySelector('#view-recibo .recibo-actions');
  if (!box) return;
  let el = document.getElementById('reciboCiclo');
  if (!el) {
    el = document.createElement('div');
    el.id = 'reciboCiclo';
    el.className = 'recibo-ciclo';
    const principal = box.querySelector('.recibo-principal');
    if (principal) principal.insertAdjacentElement('afterend', el); else box.prepend(el);
  }
  const lista = window.__cotizaciones || [];
  const q = lista.find(c => quote.id != null && c.id === quote.id) || lista.find(c => c.folio === quote.folio && c.client === quote.client);
  if (!q) { el.innerHTML = ''; return; }
  const mandada = !!q.enviada_at;
  const avisos = (window.__avisosAlGuardar || []).splice(0);   // se muestran una sola vez, al terminar de guardar
  if (avisos.length) window.__avisosMostrados = { folio: q.folio, avisos };
  const vigentes = window.__avisosMostrados && window.__avisosMostrados.folio === q.folio ? window.__avisosMostrados.avisos : [];
  const avisosHtml = vigentes.map(a => `<div class="ciclo-aviso">${escapeHtml(a)}</div>`).join('');
  el.innerHTML = `${avisosHtml}<div class="recibo-ciclo-estado">${mandada
      ? `<b>Mandada</b> el ${fmtFechaCorta(q.enviada_at)}${q.canal_envio ? ' por ' + escapeHtml(q.canal_envio) : ''}. Te aviso cuándo darle seguimiento.`
      : '<b>Todavía no se ha mandado.</b> Cuando se la mandes, la app lo anota sola; si se la diste en persona, pulsa «Ya se la mandé».'}
    </div>
    ${typeof margenInternoHtml === 'function' ? margenInternoHtml(q) : ''}
    <div class="recibo-ciclo-botones">
      <button class="btn-accent-sm" style="width:auto;" onclick="propuestaMandarDirecto(${q.id})" title="Abre WhatsApp con el mensaje y un enlace donde el cliente ve la cotización, descarga el PDF y la acepta. Sin adjuntar nada.">Mandar directo por WhatsApp (enlace + PDF)</button>
      ${mandada ? '' : `<button class="btn-ghost-sm" onclick="cicloMarcarEnviada(cicloQ(${q.id}), 'Otro')">✔ Ya se la mandé</button>`}
      <button class="btn-ghost-sm" onclick="cicloNuevaOpcion(${q.id})" title="Copiar esta cotización como otra opción para el mismo cliente">Otra opción</button>
      <button class="btn-ghost-sm" onclick="propuestaAbrir(${q.id})" title="Un enlace para que el cliente vea su cotización y la acepte desde el celular">Enlace para que la acepte</button>
      <button class="btn-ghost-sm" onclick="bajarExcelCotizacion(${q.id})" title="Una copia en Excel de lo que lleva el PDF">Bajar en Excel</button>
      <button class="btn-ghost-sm" onclick="showView('ciclo')">Ir a Mis cotizaciones</button>
      ${typeof guardarComoPlantilla === 'function' && (q.items || []).some(it => it && it.section) ? `<button class="btn-ghost-sm" onclick="guardarComoPlantilla(${q.id})">Guardar como plantilla</button>` : ''}
    </div>`;
}
(function enlazarRecibo() {
  const ant = window.alMostrarRecibo;
  window.alMostrarRecibo = function (quote) {
    if (typeof ant === 'function') ant(quote);
    try { alMostrarReciboCiclo(quote); } catch (e) { console.warn('ciclo/recibo', e); }
  };
  // Cuando se manda por WhatsApp (se abre el chat o la hoja de compartir) se anota como mandada.
  const antWa = window.enviarCotizacionPorWhatsApp;
  if (typeof antWa === 'function') {
    window.enviarCotizacionPorWhatsApp = async function (quote, boton) {
      const r = await antWa(quote, boton);
      cicloMarcarEnviada(quote, 'WhatsApp');
      return r;
    };
  }
})();

// ---------- Revisar datos ----------
function revisionProblemas() {
  const cots = window.__cotizaciones || [];
  const clientes = window.__clientesCache || [];
  const obras = window.__obras || [];
  const gastos = window.__gastos || [];
  const items = [];
  const vivas = cots.filter(q => q.estatus !== 'Rechazada');
  vivas.filter(q => !waPhone(q.phone) || waPhone(q.phone).length < 10).forEach(q => items.push({
    grave: 1, texto: `<b>${escapeHtml(q.client)}</b> (${escapeHtml(q.folio)}, ${fmtMoney(q.total)}) no tiene teléfono: no se le puede dar seguimiento.`,
    boton: `<button class="btn-ghost-sm" onclick="cicloPedirTelefono(${q.id})">Agregar teléfono</button>` }));
  cots.filter(q => !(Number(q.total) > 0)).forEach(q => items.push({
    grave: 1, texto: `<b>${escapeHtml(q.client)}</b> (${escapeHtml(q.folio)}) tiene total $0: revisa si los precios se leyeron bien.`,
    boton: `<button class="btn-ghost-sm" onclick="editQuote(${q.id})">Revisar</button>` }));
  cots.filter(q => cicloEtapa(q) === 'ganada' && !q.obra_omitida && !obraDeCotizacion(q.id)).forEach(q => items.push({
    grave: 1, texto: `<b>${escapeHtml(q.client)}</b> (${escapeHtml(q.folio)}) está ganada pero no lleva sus cobros: no se sabe cuánto falta por cobrar.`,
    boton: `<button class="btn-ghost-sm" onclick="ofrecerCrearObra(${q.id})">Llevar cobros</button>` }));
  obras.filter(o => obraResumen(o).total > 0 && obraResumen(o).saldo <= 0.5 && !gastos.some(g => g.obra_id === o.id)).forEach(o => items.push({
    grave: 1, texto: `El trabajo de <b>${escapeHtml(o.cliente)}</b> ya se cobró completo y no tiene gastos anotados: sin costos no se sabe si ganaron dinero.`,
    boton: `<button class="btn-ghost-sm" onclick="cuentaTrabajoAbrir(${o.id})">Cobros y gastos</button>` }));
  cots.filter(q => cicloEtapa(q) === 'espera' && cicloDias(q.fecha) > 30 && !q.proximo_contacto).forEach(q => items.push({
    grave: 0, texto: `<b>${escapeHtml(q.client)}</b> (${escapeHtml(q.folio)}, ${fmtMoney(q.total)}) lleva ${cicloDias(q.fecha)} días sin resolverse: ¿se ganó o se perdió?`,
    boton: `<button class="btn-ghost-sm" onclick="cicloGanada(${q.id})">Se ganó</button><button class="btn-ghost-sm" onclick="cicloPerdida(${q.id})">Se perdió</button>` }));
  const grupos = {};
  clientes.forEach(c => { const k = dirNorm(c.name).replace(/\b(sr|sra|srita|ing|arq|lic|don|dona)\b\.?,?/g, '').replace(/[^a-z0-9]/g, ''); (grupos[k] = grupos[k] || []).push(c); });
  Object.values(grupos).filter(g => g.length > 1).forEach(g => items.push({
    grave: 0, texto: `Posible cliente repetido: ${g.map(c => '<b>' + escapeHtml(c.name) + '</b>').join(' y ')}.`,
    boton: `<button class="btn-ghost-sm" onclick="showView('clientes')">Ver clientes</button>` }));
  const sinTel = clientes.filter(c => !c.telefono).length;
  if (sinTel) items.push({ grave: 0, texto: `<b>${sinTel}</b> de ${clientes.length} clientes no tienen teléfono guardado.`, boton: `<button class="btn-ghost-sm" onclick="showView('clientes')">Ver clientes</button>` });
  const sinCorreo = clientes.filter(c => !c.email).length;
  if (sinCorreo) items.push({ grave: 0, texto: `<b>${sinCorreo}</b> de ${clientes.length} clientes no tienen correo (sirve para mandarles la cotización y el aviso de garantía).`, boton: '' });
  return items.sort((a, b) => b.grave - a.grave);
}
function prepareRevision() { renderRevision(); }
function renderRevision() {
  const cont = document.getElementById('view-revision');
  const p = revisionProblemas();
  const graves = p.filter(x => x.grave).length;
  cont.innerHTML = `
    <div class="topbar"><div><h2>Revisar datos</h2><div class="sub">Lo que falta o se ve raro. La app <b>no cambia nada sola</b>: tú decides qué arreglar.</div></div></div>
    <div class="panel">
      ${p.length ? `<div class="revision-resumen">${graves ? `<b>${graves}</b> cosa${graves > 1 ? 's' : ''} importante${graves > 1 ? 's' : ''} por arreglar` : 'Nada importante pendiente'} · ${p.length - graves} sugerencia${p.length - graves === 1 ? '' : 's'}</div>` : ''}
      ${p.length ? p.map(x => `<div class="quote-row"><div class="revision-txt"><span class="sev ${x.grave ? 'sev-rojo' : 'sev-amarillo'}"></span> ${x.texto}</div><div class="quote-row-actions">${x.boton}</div></div>`).join('')
        : '<div class="empty-state">Todo en orden. Los datos están completos.</div>'}
    </div>
    <div class="panel" style="margin-top:16px;"><h3>Margen mínimo</h3><p class="ciclo-p">La app avisa (solo a ustedes) cuando una cotización deja menos de este margen. Súbanlo o bájenlo conforme vayan corrigiendo precios.</p>
      <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;"><div class="input-wrap" style="max-width:120px;"><input id="margenMinInput" type="number" min="1" max="99" value="${MARGEN_MINIMO}" /></div><span>%</span><button class="btn-accent-sm" style="width:auto;" onclick="guardarMargenMinimo()">Guardar</button></div></div>`;
}

// ---------- Datos confiables al guardar (solo avisos y folios; no cambian precios ni datos ya guardados) ----------
// Folio libre: si el que se va a usar ya existe (otra persona cotizó al mismo tiempo) o viene vacío, toma el siguiente.
async function folioLibre(folio, editId) {
  const lista = await sbSelectRaw('cotizaciones');
  if (!lista) return folio || ('SL-' + Date.now().toString().slice(-6));   // sin conexión no se bloquea
  if (!folio || lista.some(c => c.folio === folio && c.id !== editId)) return nextFolioNumber(lista);
  return folio;
}
// Revisa lo que haría imposible darle seguimiento o cobrar.
// NUNCA usa ventanas del navegador (confirm): si se cancelan o el navegador las suprime, la cotización "no se hacía" sin decir nada.
// Solo detiene el guardado si el total es $0 (casi seguro es un error) y lo dice con un aviso visible; lo demás se guarda
// y los avisos salen después, en la pantalla de la cotización lista (alMostrarReciboCiclo).
function confirmarDatosCotizacion(quote) {
  window.__avisosAlGuardar = [];
  if (!(Number(quote.total) > 0)) {
    showToast('El total es $0: revisa que todos los renglones tengan precio y cantidad, y vuelve a generar');
    return false;
  }
  const tel = String(quote.phone || '').replace(/\D/g, '');
  if (tel.length < 10 && !quote.email) window.__avisosAlGuardar.push('No tiene teléfono ni correo del cliente: sin eso no se le puede mandar por WhatsApp ni darle seguimiento. Pulsa «Corregir cotización» para agregarlo.');
  const prob = problemasRenglones(quote.items || []);
  if (prob.length) window.__avisosAlGuardar.push('Hay ' + prob.length + ' renglón(es) por revisar: ' + prob.slice(0, 4).map(p => p.nombre + ' (' + p.aviso + ')').join('; ') + (prob.length > 4 ? '…' : '') + '. Pulsa «Corregir cotización» para arreglarlos antes de mandarla.');
  return true;
}

// ---------- Menú simple para quien lo necesite (columna app_users.perfil = 'simple') ----------
// Deja solo lo del día a día; un botón permite ver todo el menú. No quita ningún permiso.
const MENU_SIMPLE = new Set(['dashboard', 'ciclo', 'cotizador', 'presupuestos']);
function menuCompletoElegido() { try { return localStorage.getItem('sl_menu_completo') === '1'; } catch (e) { return false; } }
function aplicarMenuSegunPerfil() {
  const simple = window.__perfil === 'simple' && !menuCompletoElegido();
  document.querySelectorAll('aside nav .nav-item').forEach(el => el.classList.toggle('oculto-simple', simple && !MENU_SIMPLE.has(el.dataset.view)));
  let btn = document.getElementById('menuToggleBtn');
  if (window.__perfil !== 'simple') { if (btn) btn.remove(); return; }
  if (!btn) {
    btn = document.createElement('button');
    btn.id = 'menuToggleBtn'; btn.className = 'link-btn menu-toggle';
    btn.onclick = () => { try { localStorage.setItem('sl_menu_completo', menuCompletoElegido() ? '0' : '1'); } catch (e) { /* sin almacenamiento */ } aplicarMenuSegunPerfil(); };
    document.querySelector('aside nav').insertAdjacentElement('afterend', btn);
  }
  btn.textContent = simple ? '＋ Ver todo el menú' : '− Ver menos';
}
async function cargarPerfilMenu() {
  const filas = await sbSelectRaw('app_users');
  const yo = (filas || []).find(f => f.email === currentUser.email) || (filas || [])[0];
  window.__perfil = (yo && yo.perfil) || 'completo';
  aplicarMenuSegunPerfil();
  if (typeof cargarMargenMinimo === 'function') cargarMargenMinimo().catch(e => console.warn('margen', e));
  if (typeof cargarPreciosCatalogo === 'function') cargarPreciosCatalogo().catch(e => console.warn('precios', e));
}
(function enlazarPerfil() {
  const ant = window.showApp;
  if (typeof ant !== 'function') return;
  window.showApp = function () { ant.apply(this, arguments); cargarPerfilMenu().catch(e => console.warn('perfil', e)); };
})();
