// Enlace para que el cliente VEA su cotización y la ACEPTE desde el celular (página aceptar.html).
//
// - El enlace lleva un código secreto de 128 bits (imposible de adivinar), vence a los 30 días y se puede
//   desactivar cuando quieran. La página pública solo habla con dos funciones de la base (propuesta_ver y
//   propuesta_aceptar); no puede leer ninguna tabla.
// - Lo que ve el cliente es una COPIA de lo que lleva el PDF: cliente, proyecto, conceptos, importes, total
//   y condiciones. Nunca costos, margen, teléfono ni correo. Si la cotización cambia después, la app avisa
//   que el enlace quedó con la versión anterior y deja actualizarlo (la aceptación anterior se borra).
// - Que el cliente acepte NO crea la obra solo: aparece en «Qué hacer hoy» para que ustedes confirmen.
// Usa app.js (sb*, showToast, fmtMoney…), ciclo.js (cicloModal, cicloQ, cicloMarcarEnviada…).

let PROPUESTAS = [];
const DIAS_ENLACE = 30;

async function cargarPropuestas() {
  const filas = await sbSelectRaw('propuestas', 'id.desc');
  if (filas) PROPUESTAS = filas;
}
function propuestaVigente(cotId) {
  const ahora = Date.now();
  return PROPUESTAS.find(p => p.cotizacion_id === cotId && !p.revocada && new Date(p.expira_at).getTime() > ahora) || null;
}
function propuestaAceptada(q) {
  const p = PROPUESTAS.find(x => x.cotizacion_id === q.id && x.aceptada_at && !x.revocada);
  return p || null;
}
function tokenAleatorio() {
  const b = new Uint8Array(16);
  (window.crypto || window.msCrypto).getRandomValues(b);
  return [...b].map(x => x.toString(16).padStart(2, '0')).join('');
}
function cantidadVisible(it) {
  if (it.cajas != null) return `${it.cajas} caja${Number(it.cajas) === 1 ? '' : 's'}${it.m2 ? ' · ' + it.m2 + ' m²' : ''}`;
  if (it.m2 != null && it.qty == null) return `${it.m2} m²`;
  return `${it.qty != null ? it.qty : 1} ${it.unit || 'pza'}`;
}
// Lo que verá el cliente (nada interno).
function snapshotDe(q) {
  const cond = Array.isArray(q.condiciones) ? q.condiciones.filter(x => typeof x === 'string' && x.trim()) : [ALCANCE_TEXTO];
  return {
    folio: q.folio, cliente: q.client, proyecto: q.address || '', fecha: q.fecha, nota: q.note || '', total: Number(q.total) || 0,
    items: (q.items || []).map(it => ({ seccion: it.section || '', nombre: it.name || '', cantidad: cantidadVisible(it), importe: Number(it.importe) || 0 })),
    condiciones: cond,
  };
}
function propuestaDesfasada(q, p) {
  const s = snapshotDe(q), v = p.snapshot || {};
  return s.total !== v.total || JSON.stringify(s.items) !== JSON.stringify(v.items) || JSON.stringify(s.condiciones) !== JSON.stringify(v.condiciones) || (s.nota || '') !== (v.nota || '');
}
function propuestaUrl(p) { return new URL('aceptar.html?t=' + p.token, location.href).href; }
function mensajeEnlace(q, p) {
  return `Hola ${q.client}, aquí puedes ver tu cotización ${q.folio} de Spazio Luce y aceptarla con un clic desde tu celular: ${propuestaUrl(p)}`;
}

async function propuestaAbrir(id) {
  const q = cicloQ(id);
  if (!q) return;
  if (!(Number(q.total) > 0)) { showToast('Esta cotización tiene total $0: corrígela antes de mandar un enlace'); return; }
  let p = propuestaVigente(id);
  if (!p) {
    const res = await sbInsert('propuestas', { token: tokenAleatorio(), cotizacion_id: id, snapshot: snapshotDe(q), creada_por: currentUser.email });
    if (!res || !res[0]) { showToast('No se pudo crear el enlace, revisa tu conexión'); return; }
    await cargarPropuestas();
    p = propuestaVigente(id);
  }
  propuestaMostrar(id);
}
function propuestaMostrar(id) {
  const q = cicloQ(id), p = propuestaVigente(id);
  if (!q || !p) return;
  const desfasada = propuestaDesfasada(q, p);
  const url = propuestaUrl(p);
  cicloModal({
    titulo: '🔗 Enlace para que el cliente la acepte', sub: `${escapeHtml(q.client)} · ${escapeHtml(q.folio)} · ${fmtMoney(q.total)}`,
    html: `${desfasada ? `<div class="ciclo-aviso">⚠️ La cotización cambió después de crear este enlace: el cliente vería la <b>versión anterior</b>. Pulsa «Actualizar enlace» antes de mandarlo.</div>` : ''}
      ${p.aceptada_at ? `<div class="ciclo-aviso">🎉 <b>${escapeHtml(p.aceptada_nombre || 'El cliente')}</b> aceptó esta cotización el ${fmtFechaCorta(p.aceptada_at)}. Confirma con «Se ganó» en Mis cotizaciones.</div>` : ''}
      <p class="ciclo-p">El cliente abre este enlace en su celular, ve su cotización y pulsa <b>Acepto</b>. No ve costos ni márgenes. Vence el ${fmtFechaCorta(p.expira_at)}.</p>
      <div class="input-wrap"><input id="propUrl" readonly value="${escapeHtml(url)}" onclick="this.select()" /></div>
      <p class="quote-meta" style="margin-top:8px;">Visto ${p.vistas || 0} ${p.vistas === 1 ? 'vez' : 'veces'}${p.ultima_vista ? ' · última: ' + fmtFechaCorta(p.ultima_vista) : ''}</p>`,
    botones: [
      desfasada
        ? { texto: 'Actualizar enlace', fn: async () => { if (await sbUpdate('propuestas', p.id, { snapshot: snapshotDe(q), aceptada_at: null, aceptada_nombre: null })) { await cargarPropuestas(); propuestaMostrar(id); showToast('Enlace actualizado'); } else showToast('No se pudo actualizar, revisa tu conexión'); } }
        : { texto: '📲 Mandar por WhatsApp', fn: () => {
            const tel = waPhone(q.phone);
            window.open(`https://wa.me/${tel.length >= 10 ? tel : ''}?text=${encodeURIComponent(mensajeEnlace(q, p))}`, '_blank');
            cicloMarcarEnviada(q, 'WhatsApp (enlace)');
          } },
      { texto: '📋 Copiar enlace', clase: 'btn-ghost-sm', fn: async () => { try { await navigator.clipboard.writeText(url); showToast('Enlace copiado'); } catch (e) { document.getElementById('propUrl').select(); showToast('Selecciónalo y pulsa Ctrl + C'); } } },
      { texto: '🚫 Desactivar enlace', clase: 'btn-ghost-sm', fn: async () => {
        if (!confirm('¿Desactivar este enlace? El cliente ya no podrá verla ni aceptarla con él.')) return;
        if (await sbUpdate('propuestas', p.id, { revocada: true })) { await cargarPropuestas(); cicloCerrarModal(); showToast('Enlace desactivado'); cicloRefrescarVistas(); } else showToast('No se pudo desactivar, revisa tu conexión');
      } },
      { texto: 'Cerrar', clase: 'link-btn', fn: cicloCerrarModal },
    ],
  });
}
// Texto corto del estado del enlace para las listas.
function propuestaEstadoHtml(q) {
  const a = propuestaAceptada(q);
  if (a) return `<div class="ciclo-estado">🎉 <b>${escapeHtml(a.aceptada_nombre || 'El cliente')}</b> aceptó el ${fmtFechaCorta(a.aceptada_at)}${propuestaDesfasada(q, a) ? ' · <span class="pill-seguir">la cotización cambió después</span>' : ''}</div>`;
  const p = propuestaVigente(q.id);
  return p ? `<div class="ciclo-estado">🔗 Enlace activo · visto ${p.vistas || 0} ${p.vistas === 1 ? 'vez' : 'veces'}${propuestaDesfasada(q, p) ? ' · <span class="pill-seguir">enlace desactualizado</span>' : ''}</div>` : '';
}
