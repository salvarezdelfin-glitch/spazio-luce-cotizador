// Encontrar cosas rápido: cotizaciones (por cliente o por lo que llevan), precios ya cotizados y precios del
// catálogo. No guarda ni cambia datos: solo lee lo que ya está cargado.
//
// - "Mis cotizaciones": el buscador revisa TODAS (cotizacionCoincide, lo usa ciclo.js).
// - "Presupuesto a mano": al escribir un concepto sugiere precios con su historial (como las listas de precios
//   de las empresas grandes: cuánto se cobró, a quién, cuándo y si se vendió). El precio siempre se puede cambiar.
// - "Inicio": un solo cuadro que lleva a la cotización, al cliente o al precio en la pantalla que ya existe.

// ---------- Comparar texto ----------
function buscarNorm(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/²/g, '2');
}
const BUSCAR_VACIAS = ['de', 'del', 'la', 'el', 'los', 'las', 'para', 'con', 'en', 'y', 'un', 'una', 'unos', 'unas', 'por', 'al', 'a'];
// Las palabras útiles de lo que se escribió, sin plural: "paneles" también encuentra "panel".
function buscarPalabras(texto) {
  const todas = buscarNorm(texto).split(/[^a-z0-9.%/]+/).map(w => w.replace(/^\.+|\.+$/g, '')).filter(Boolean);
  const utiles = todas.filter(w => !BUSCAR_VACIAS.includes(w));
  return (utiles.length ? utiles : todas).map(w => {
    if (w.length >= 5 && w.endsWith('es')) return w.slice(0, -2);
    if (w.length >= 4 && w.endsWith('s')) return w.slice(0, -1);
    return w;
  });
}
// Se compara desde el principio de cada palabra: "ana" encuentra a Ana, no a todas las "persianas".
function buscarInicios(texto) { return ' ' + buscarNorm(texto).replace(/[^a-z0-9.%/]+/g, ' '); }
function buscarTiene(texto, palabras) {
  const t = buscarInicios(texto);
  return palabras.every(p => t.includes(' ' + p));
}
function textoRenglon(it) { return [it.name, it.section, it.dept].filter(Boolean).join(' '); }

// ¿Esta cotización es la que buscan? null si no. Si se encontró por lo que lleva, dice en qué renglón.
function cotizacionCoincide(q, texto) {
  const palabras = buscarPalabras(texto);
  if (!palabras.length) return { renglon: null };
  const datos = [q.client, q.folio, q.phone, q.address, q.email, q.note].filter(Boolean).join(' ');
  if (buscarTiene(datos, palabras)) return { renglon: null };
  // Teléfono escrito con espacios o guiones distintos a como se guardó.
  const digitos = String(texto).replace(/\D/g, '');
  if (digitos.length >= 6 && !/[a-z]/i.test(texto) && String(q.phone || '').replace(/\D/g, '').includes(digitos)) return { renglon: null };
  const items = q.items || [];
  const renglon = items.find(it => buscarTiene(textoRenglon(it), palabras));
  if (renglon) return { renglon };
  // Las palabras repartidas: "ana persiana" = la cotización de Ana que lleva persianas.
  if (palabras.length > 1 && buscarTiene(datos + ' ' + items.map(textoRenglon).join(' '), palabras)) {
    return { renglon: items.find(it => palabras.some(p => buscarTiene(textoRenglon(it), [p]))) || null };
  }
  return null;
}

// ---------- Precios ----------
// Precio por unidad de un renglón guardado, como lo pagó el cliente (con IVA si se le sumó).
function precioDeRenglon(q, it) {
  let precio, unidad;
  if (it.pricePerM2 != null) { precio = Number(it.pricePerM2); unidad = 'm²'; }
  else if (it.priceBox != null) { precio = Number(it.priceBox); unidad = 'caja'; }
  else { precio = Number(it.price); unidad = it.unit || ('dept' in it ? 'pza' : ''); }   // los de catálogo traen dept
  if (!(precio > 0)) return null;
  // Cuando en un presupuesto a mano se sumó el IVA al total, al precio del renglón le falta.
  const conIvaSumado = Number(q.subtotal) > 0 && Number(q.total) / Number(q.subtotal) > 1.1;
  return { precio: round2(conIvaSumado ? precio * 1.16 : precio), unidad };
}
function resultadoDe(q) {
  if (q.estatus === 'Aprobada' || q.pagado) return 'se vendió';
  if (q.estatus === 'Rechazada') return 'no se vendió';
  return '';
}
function fechaCorta(f) {
  const d = new Date(f);
  return isNaN(d) ? '' : d.toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' });
}

// Conceptos ya cotizados que coinciden: uno por concepto y unidad, con el precio más reciente y su historial.
function preciosCotizados(texto, excluirId) {
  const palabras = buscarPalabras(texto);
  if (!palabras.length) return [];
  const grupos = new Map();
  const lista = [...(window.__cotizaciones || [])].sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)));
  lista.forEach(q => {
    if (excluirId != null && q.id === excluirId) return;
    (q.items || []).forEach(it => {
      if (!it || !it.name || !buscarTiene(textoRenglon(it), palabras)) return;
      const p = precioDeRenglon(q, it);
      if (!p) return;
      const clave = buscarNorm(it.name).trim() + '|' + buscarNorm(p.unidad);
      let g = grupos.get(clave);
      if (!g) {
        g = { origen: 'cotizado', nombre: it.name, unidad: p.unidad, precio: p.precio, cliente: q.client, fecha: q.fecha, qid: q.id,
          seccion: it.section || '', resultado: resultadoDe(q), enNombre: buscarTiene(it.name, palabras), precios: [], vendidoEn: null };
        grupos.set(clave, g);
      }
      g.precios.push(p.precio);
      if (g.vendidoEn == null && resultadoDe(q) === 'se vendió') g.vendidoEn = p.precio;
    });
  });
  // Primero los que lo dicen en el nombre; entre iguales quedan los más recientes arriba.
  return [...grupos.values()].sort((a, b) => Number(b.enNombre) - Number(a.enNombre));
}

// Productos del catálogo que coinciden, con su precio de cliente (el mismo que usa "Cotizar con catálogo").
function preciosCatalogo(texto) {
  if (!buscarPalabras(texto).length) return [];
  const { enNombre, enCategoria } = searchCatalogList(texto);
  return enNombre.concat(enCategoria).map(({ item: p, dept }) => {
    if (p.consultar) return null;
    const base = { origen: 'catalogo', nombre: p.name, dept };
    if (p.coverage) return p.priceBox ? Object.assign(base, { unidad: 'caja', precio: p.priceBox, detalle: 'cada caja cubre ' + p.coverage + ' m²' }) : null;
    if (p.areaBased) return p.pricePerM2 ? Object.assign(base, { unidad: 'm²', precio: p.pricePerM2, detalle: p.installFee ? 'más ' + fmtMoney(p.installFee) + ' de instalación' : '' }) : null;
    return p.price ? Object.assign(base, { unidad: 'pza', precio: p.price, detalle: '' }) : null;
  }).filter(Boolean);
}

// Las líneas de historial de un precio ya cotizado. "ajuste" convierte el precio si hace falta (sin IVA).
function historialDe(g, ajuste) {
  const partes = ['A ' + g.cliente + ', ' + fechaCorta(g.fecha) + (g.resultado ? ' (' + g.resultado + ')' : '')];
  if (g.precios.length > 1) {
    const min = Math.min(...g.precios), max = Math.max(...g.precios);
    partes.push(min === max ? 'cotizado ' + g.precios.length + ' veces igual' : 'ha ido de ' + fmtMoney(ajuste(min)) + ' a ' + fmtMoney(ajuste(max)));
  }
  if (g.vendidoEn != null && g.vendidoEn !== g.precio) partes.push('se vendió en ' + fmtMoney(ajuste(g.vendidoEn)));
  return partes.join(' · ');
}
const porUnidad = u => u ? 'por ' + u : '';

// ---------- Presupuesto a mano: sugerencias al escribir el concepto ----------
let sugOpciones = [];
let sugActiva = -1;

function sugCerrar() {
  document.querySelectorAll('.presu-sug').forEach(s => s.remove());
  sugOpciones = [];
  sugActiva = -1;
}

function sugMostrar(campo) {
  const row = campo.closest('.presu-row');
  sugCerrar();
  const texto = campo.value.trim();
  if (texto.length < 3) { delete row.dataset.elegido; return; }
  // Si ya eligió uno, o el renglón ya trae precio (importado o corregido), no se le estorba.
  if (row.dataset.elegido || parseFloat(row.querySelector('.ps-price').value) > 0) return;
  const editando = typeof editingQuoteId !== 'undefined' ? editingQuoteId : null;
  sugOpciones = preciosCotizados(texto, editando).slice(0, 4).concat(preciosCatalogo(texto).slice(0, 4));
  if (!sugOpciones.length) return;

  const conIva = document.getElementById('presuIvaToggle').checked;
  const ajuste = v => conIva ? round2(v / 1.16) : v;   // si al total se le suma IVA, el renglón va sin IVA
  const caja = document.createElement('div');
  caja.className = 'presu-sug';
  let grupo = '';
  let html = '';
  sugOpciones.forEach((op, i) => {
    if (op.origen !== grupo) {
      grupo = op.origen;
      html += `<div class="presu-sug-titulo">${grupo === 'cotizado' ? 'Ya lo cotizaste' : 'Del catálogo'} · toca uno para poner el precio</div>`;
    }
    const detalle = op.origen === 'cotizado' ? historialDe(op, ajuste) : [op.dept, op.detalle].filter(Boolean).join(' · ');
    html += `<button type="button" class="presu-sug-op" data-i="${i}">
      <span class="presu-sug-que"><b>${escapeHtml(op.nombre)}</b><small>${escapeHtml(detalle)}</small></span>
      <span class="presu-sug-precio">${fmtMoney(ajuste(op.precio))}${conIva ? ' + IVA' : ''}<small>${escapeHtml(porUnidad(op.unidad))}</small></span>
    </button>`;
  });
  caja.innerHTML = html + '<button type="button" class="presu-sug-cerrar">No usar ninguno, yo pongo el precio</button>';
  // Que tocar una opción no le quite el cursor al concepto antes de registrar el toque.
  caja.addEventListener('mousedown', e => e.preventDefault());
  caja.addEventListener('click', e => {
    if (e.target.closest('.presu-sug-cerrar')) { row.dataset.elegido = '1'; sugCerrar(); return; }
    const b = e.target.closest('.presu-sug-op');
    if (b) sugElegir(row, sugOpciones[Number(b.dataset.i)]);
  });
  row.appendChild(caja);
}

function sugElegir(row, op) {
  const conIva = document.getElementById('presuIvaToggle').checked;
  const concepto = row.querySelector('.ps-name');
  concepto.value = op.nombre;
  if (op.unidad) row.querySelector('.ps-unit').value = op.unidad;
  row.querySelector('.ps-price').value = round2(conIva ? op.precio / 1.16 : op.precio);
  const seccion = row.querySelector('.ps-section');
  if (!seccion.value && op.seccion) seccion.value = op.seccion;
  row.dataset.elegido = '1';
  sugCerrar();
  presuAjustarAlto(concepto);
  recalcPresuTotals();
  showToast('Precio puesto. Ahora escribe la cantidad (el precio lo puedes cambiar).');
  const cantidad = row.querySelector('.ps-qty');
  cantidad.focus();
  cantidad.select();
}

if (typeof document !== 'undefined') {
  document.addEventListener('input', e => {
    if (e.target.classList && e.target.classList.contains('ps-name')) sugMostrar(e.target);
  });
  // Solo se quitan al pasar a OTRO campo: si en el iPad se esconde el teclado para ver las opciones, siguen ahí.
  document.addEventListener('focusin', e => {
    const caja = document.querySelector('.presu-sug');
    if (!caja || caja.contains(e.target)) return;
    if (e.target === caja.closest('.presu-row').querySelector('.ps-name')) return;
    sugCerrar();
  });
  // Con teclado: flechas para escoger, Enter para usar, Esc para cerrar.
  document.addEventListener('keydown', e => {
    if (!e.target.classList || !e.target.classList.contains('ps-name') || !sugOpciones.length) return;
    const row = e.target.closest('.presu-row');
    if (e.key === 'Escape') { sugCerrar(); return; }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      sugActiva = (sugActiva + (e.key === 'ArrowDown' ? 1 : -1) + sugOpciones.length) % sugOpciones.length;
      row.querySelectorAll('.presu-sug-op').forEach((b, i) => b.classList.toggle('activa', i === sugActiva));
    } else if (e.key === 'Enter' && sugActiva >= 0) {
      e.preventDefault();
      sugElegir(row, sugOpciones[sugActiva]);
    }
  });
}

// ---------- Inicio: un solo buscador ----------
// Pensado para vender: al encontrar un precio, un toque lo deja ya puesto en una cotización nueva.
let inicioTexto = '';
let inicioCot = [];   // precios ya cotizados que se están mostrando
let inicioCat = [];   // productos del catálogo que se están mostrando

function inicioFila(onclick, titulo, detalle, derecha, accion, extra) {
  return `<button type="button" class="buscar-fila" onclick="${onclick}" ${extra || ''}>
    <span class="buscar-que"><b>${escapeHtml(titulo)}</b><small>${escapeHtml(detalle)}</small></span>
    <span class="buscar-precio">${derecha}</span>
    <span class="buscar-accion">${accion}</span>
  </button>`;
}
function inicioGrupo(titulo, filas, pie) {
  return filas.length ? `<div class="buscar-grupo"><div class="buscar-grupo-titulo">${titulo}</div>${filas.join('')}${pie || ''}</div>` : '';
}
function inicioFilaCotizacion(q, renglon) {
  const detalle = [q.folio, fechaCorta(q.fecha), resultadoDe(q), renglon ? 'Incluye: ' + renglon.name : ''].filter(Boolean).join(' · ');
  return inicioFila(`reprintQuote(${Number(q.id)})`, q.client, detalle, fmtMoney(q.total), 'Abrir');
}

function inicioBuscarCambio(texto) {
  const cont = document.getElementById('inicioResultados');
  if (!cont) return;
  inicioTexto = String(texto || '').trim();
  const todas = window.__cotizaciones || [];

  if (inicioTexto.length < 2) {
    // Como en los sistemas grandes: antes de escribir, lo más reciente a la mano.
    const enElCuadro = document.activeElement && document.activeElement.id === 'inicioBuscar';
    cont.innerHTML = enElCuadro && !inicioTexto
      ? inicioGrupo('Las últimas cotizaciones', todas.slice(0, 5).map(q => inicioFilaCotizacion(q, null)))
      : '';
    return;
  }

  const palabras = buscarPalabras(inicioTexto);
  const cots = todas.map(q => ({ q, hit: cotizacionCoincide(q, inicioTexto) })).filter(x => x.hit);
  const clientes = (window.__clientesCache || []).filter(c => buscarTiene([c.name, c.telefono, c.direccion, c.email].filter(Boolean).join(' '), palabras));
  const cotizados = preciosCotizados(inicioTexto, null);
  const catalogo = preciosCatalogo(inicioTexto);
  inicioCot = cotizados.slice(0, 5);
  inicioCat = catalogo.slice(0, 5);
  const mas = (total, visibles) => total > visibles ? `<div class="buscar-mas">Hay ${total - visibles} más. Escribe otra palabra para afinar.</div>` : '';

  const html =
    inicioGrupo(`Cotizaciones (${cots.length})`, cots.slice(0, 4).map(x => inicioFilaCotizacion(x.q, x.hit.renglon)),
      cots.length > 4 ? `<button type="button" class="link-btn" onclick="inicioVerCotizaciones()">Ver las ${cots.length} en Mis cotizaciones</button>` : '') +
    inicioGrupo(`Clientes (${clientes.length})`, clientes.slice(0, 4).map(c =>
      inicioFila(`openClienteModal(${Number(c.id)})`, c.name, [c.telefono, c.direccion].filter(Boolean).join(' · ') || 'sin teléfono', '', 'Ver ficha')),
      mas(clientes.length, 4)) +
    inicioGrupo('Precios que ya cotizaste', inicioCot.map((g, i) =>
      inicioFila(`inicioCotizarConcepto(${i})`, g.nombre, historialDe(g, v => v), fmtMoney(g.precio) + `<small>${escapeHtml(porUnidad(g.unidad))}</small>`, 'Cotizar')),
      mas(cotizados.length, 5)) +
    inicioGrupo('Precios del catálogo', inicioCat.map((p, i) =>
      inicioFila(`inicioCotizarProducto(${i})`, p.nombre, [p.dept, p.detalle].filter(Boolean).join(' · '), fmtMoney(p.precio) + `<small>${escapeHtml(porUnidad(p.unidad))}</small>`, 'Cotizar')),
      mas(catalogo.length, 5));

  cont.innerHTML = html || `<div class="empty-state">No encontré nada con «${escapeHtml(inicioTexto)}». Prueba con una sola palabra: el nombre del cliente o el producto.</div>`;
}

function inicioVerCotizaciones() {
  const texto = inicioTexto;
  showView('ciclo');
  cicloBuscar(texto);
  renderCiclo();
}

// Un precio ya cotizado → presupuesto nuevo con ese renglón listo (falta el cliente y la cantidad).
function inicioCotizarConcepto(i) {
  const g = inicioCot[i];
  if (!g) return;
  showView('presupuestos');
  addPresuRow({ section: g.seccion, name: g.nombre, unit: g.unidad, qty: 1, price: g.precio });
  showToast('Ya está el renglón con su precio. Escribe el cliente y la cantidad.');
  document.getElementById('presuClient').focus();
}

// Un producto del catálogo → cotización nueva con el producto ya agregado.
async function inicioCotizarProducto(i) {
  const p = inicioCat[i];
  if (!p) return;
  const item = (CATALOG[p.dept] || []).find(x => x.name === p.nombre);
  if (!item) return;
  showView('cotizador');
  await prepareNewQuote();   // showView la deja limpia sin avisar cuándo termina; se espera antes de agregar
  addFromCatalog(item, p.dept);
  showToast('Ya está agregado. Escribe el cliente y genera la cotización.');
  document.getElementById('quoteClient').focus();
}
