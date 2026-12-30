// Pruebas de las cuentas que más importan: dinero que entra y sale, ganancia de una obra, folios, etapas
// de cada cotización y avisos de renglones raros.   Correr con:   node --test tests/
// No necesitan internet ni la base de datos: cargan los scripts de la app en un entorno de prueba.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const leer = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

// Funciones sueltas de app.js (el archivo completo necesita el navegador y Supabase).
function extraer(src, nombre) {
  const i = src.indexOf('function ' + nombre + '(');
  assert.ok(i >= 0, 'No se encontró ' + nombre + ' en app.js');
  let depth = 0, j = src.indexOf('{', i);
  for (let k = j; k < src.length; k++) {
    if (src[k] === '{') depth++;
    if (src[k] === '}' && --depth === 0) return src.slice(i, k + 1);
  }
  throw new Error('Llaves sin cerrar en ' + nombre);
}
const app = leer('js/app.js');

function entorno(hoy) {
  const ctx = { console, window: null, Date: hoy ? class extends Date { constructor(...a) { super(...(a.length ? a : [hoy])); } static now() { return new Date(hoy).getTime(); } } : Date };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(['round2', 'fmtMoney', 'waPhone', 'diasDesde', 'enMes', 'nextFolioNumber', 'escapeHtml'].map(n => extraer(app, n)).join('\n') +
    '\nfunction todayForDateInput(){return new Date().toISOString().slice(0,10)}' +
    '\nfunction dirNorm(s){return String(s||"").toLowerCase()}\nlet currentUser={email:"t@t"};\nconst ALCANCE_TEXTO="Todos los trabajos no incluidos serán motivo de cotización por separado.";', ctx);
  vm.runInContext(leer('js/catalog.js'), ctx);
  ['js/importers.js', 'js/ciclo.js', 'js/obras.js', 'js/calidad.js', 'js/precios.js', 'js/propuestas.js'].forEach(f => vm.runInContext(leer(f), ctx, { filename: f }));
  return ctx;
}
const run = (ctx, code) => vm.runInContext(code, ctx);

test('folios: continúa la secuencia real y no se salta por los folios al azar de 6 dígitos', () => {
  const ctx = entorno();
  assert.equal(run(ctx, `nextFolioNumber([{folio:'SL-0007'},{folio:'SL-647231'},{folio:'SL-871013'},{folio:'SL-0007-B'}])`), 'SL-0008');
  assert.equal(run(ctx, `nextFolioNumber([])`), 'SL-0001');
});

test('ingresos: un cobro nunca se cuenta dos veces (cotización con obra vs sin obra)', () => {
  const ctx = entorno();
  run(ctx, `
    window.__cotizaciones = [
      {id:1, client:'Gio', folio:'SL-0004', pagado:true, monto_pagado:1000, total:1000, fecha_pago:'2026-12-01', iva_incluido:true},
      {id:2, client:'Lilia', folio:'SL-0002', pagado:true, monto_pagado:500, total:500, fecha_pago:'2026-12-02', iva_incluido:true},
    ];
    window.__obras = [{id:10, cotizacion_id:2, cliente:'Lilia', folio:'SL-0002', total:500, iva_incluido:true}];
    window.__obraPagos = [{obra_id:10, monto:200, fecha:'2026-12-01', concepto:'Anticipo'}, {obra_id:10, monto:300, fecha:'2026-12-02', concepto:'Finiquito'}];`);
  const ing = JSON.parse(run(ctx, `JSON.stringify(ingresosCobrados().map(x => x.cliente + ':' + x.monto))`));
  assert.deepEqual(ing.sort(), ['Gio:1000', 'Lilia:200', 'Lilia:300']);
});

test('obra: cobrado, saldo y ganancia real (venta sin IVA − gastos sin IVA)', () => {
  const ctx = entorno();
  const r = JSON.parse(run(ctx, `
    window.__obraPagos = [{obra_id:1, monto:2190.82}];
    window.__gastos = [{obra_id:1, monto:1160, iva_incluido:true}, {obra_id:1, monto:1500, iva_incluido:false}, {obra_id:2, monto:999, iva_incluido:true}];
    JSON.stringify(obraResumen({id:1, total:4381.63, iva_incluido:true, anticipo_pct:50}))`));
  assert.equal(r.cobrado, 2190.82);
  assert.equal(r.saldo, 2190.81);
  assert.equal(r.gastado, 2660);
  assert.equal(r.gastadoSinIva, 2500);
  assert.equal(r.ganancia, 1277.27);
  assert.ok(Math.abs(r.margen - 0.338) < 0.001);
  assert.equal(r.anticipoFalta, 0);
});

test('etapas: por mandar, esperando, ganada y perdida; seguimiento a los 3, 7 y 14 días', () => {
  const ctx = entorno('2026-12-20T12:00:00Z');
  const dia = n => `new Date(Date.now() - ${n} * 86400000).toISOString()`;
  const e = q => run(ctx, `cicloEtapa(${q})`);
  assert.equal(e(`{estatus:'Enviada', fecha:${dia(0)}}`), 'pormandar');
  assert.equal(e(`{estatus:'Enviada', fecha:${dia(0)}, enviada_at:${dia(0)}}`), 'espera');
  assert.equal(e(`{estatus:'Enviada', fecha:'2026-10-01T00:00:00Z'}`), 'espera');        // anterior al sistema: se da por mandada
  assert.equal(e(`{estatus:'Aprobada', fecha:${dia(5)}}`), 'ganada');
  assert.equal(e(`{estatus:'Enviada', pagado:true, fecha:${dia(5)}}`), 'ganada');
  assert.equal(e(`{estatus:'Rechazada', fecha:${dia(5)}}`), 'perdida');
  const toca = q => run(ctx, `cicloToca(${q})`);
  assert.equal(toca(`{estatus:'Enviada', enviada_at:${dia(2)}, fecha:${dia(2)}}`), false);
  assert.equal(toca(`{estatus:'Enviada', enviada_at:${dia(3)}, fecha:${dia(3)}}`), true);
  assert.equal(toca(`{estatus:'Enviada', enviada_at:${dia(10)}, fecha:${dia(10)}, seguimientos:[{f:${dia(2)}}]}`), false);
  assert.equal(toca(`{estatus:'Enviada', enviada_at:${dia(10)}, fecha:${dia(10)}, seguimientos:[{f:${dia(5)}}]}`), true);   // 2.º seguimiento a los 4 días
  assert.equal(toca(`{estatus:'Enviada', enviada_at:${dia(1)}, fecha:${dia(1)}, proximo_contacto:'2026-12-19'}`), true);    // fecha elegida ya llegó
  assert.equal(toca(`{estatus:'Rechazada', fecha:${dia(40)}}`), false);
});

test('renglones raros: unidades como nombre, $0 y secciones que parecen nombres', () => {
  const ctx = entorno();
  const prob = JSON.parse(run(ctx, `JSON.stringify(problemasRenglones([
    {name:'lte', qty:1, price:0}, {name:'Tablero', qty:1, price:3200, section:'Eléctrico'}, {name:'Cable', qty:5, price:100, section:'Eléctrico'},
    {name:'Contacto', qty:2, price:450, section:'JUAN JOSE OLIMPO ALVAREZ'}, {name:'Apagador', qty:2, price:80, section:'Eléctrico'}]))`));
  assert.ok(prob.some(p => p.n === 1 && /unidad/.test(p.aviso)));
  assert.ok(prob.some(p => p.n === 1 && /precio/.test(p.aviso)));
  assert.ok(prob.some(p => p.n === 4 && /sección/.test(p.aviso)));
  assert.equal(prob.filter(p => p.n === 2 || p.n === 3 || p.n === 5).length, 0);
});

test('margen interno: los productos Tekno-Step salen cerca del 30 % (costo ÷ 0.70 × 1.16)', () => {
  const ctx = entorno();
  const m = JSON.parse(run(ctx, `(() => {
    const p = Object.values(CATALOG).flat().find(x => x.coverage && x.labBox != null);
    return JSON.stringify(margenCotizacion({iva_incluido:true, items:[{name:p.name, cajas:3, priceBox:p.priceBox, importe:3*p.priceBox}]}));
  })()`));
  assert.ok(m.margen > 0.29 && m.margen < 0.31, 'margen ' + m.margen);
  assert.equal(JSON.parse(run(ctx, `JSON.stringify(margenCotizacion({items:[{name:'Mano de obra', importe:500}]}).margen)`)), null);
});

test('opciones: el seguimiento lo lleva una sola opción del grupo', () => {
  const ctx = entorno('2026-12-20T12:00:00Z');
  run(ctx, `window.__cotizaciones = [
    {id:1, grupo_id:'g1', opcion:'A', estatus:'Enviada', fecha:'2026-10-01T00:00:00Z'},
    {id:2, grupo_id:'g1', opcion:'B', estatus:'Enviada', fecha:'2026-10-01T00:00:00Z'}]`);
  assert.equal(run(ctx, `cicloToca(__cotizaciones[0])`), true);
  assert.equal(run(ctx, `cicloToca(__cotizaciones[1])`), false);
});

test('precios: el precio nuevo conserva la fórmula de cada familia y no mezcla 12W con 18W', () => {
  const ctx = entorno();
  const r = JSON.parse(run(ctx, `(() => {
    const todos = Object.values(CATALOG).flat();
    const tek = todos.find(p => p.coverage && p.labBox != null), led = todos.find(p => p.lab != null && /Panel Slim/.test(p.name)), ehg = todos.find(p => p.labPerM2 != null);
    const idx = indiceCatalogo();
    return JSON.stringify({
      tek: { c: calcularCambio(tek, tek.labBox * 1.1), lab: tek.labBox },
      led: { c: calcularCambio(led, 100) }, ehg: { c: calcularCambio(ehg, 200) },
      porM2: calcularCambio(tek, tek.labM2).unidad, porCaja: calcularCambio(tek, tek.labBox).unidad,
      mayus: emparejarProducto(tek.name.toUpperCase(), idx).tipo,
      distinto: emparejarProducto('Panel Slim de 99W Redondo', idx),
      sinCambio: calcularCambio(led, led.lab).precioNuevo === led.price,
    });
  })()`));
  const r2 = n => Math.round(n * 100) / 100;       // el costo se redondea a centavos y de ahí sale el precio, igual que en el catálogo
  assert.equal(r.tek.c.campos.priceBox, r2(r2(r.tek.lab * 1.1) * (1.16 / 0.7)));
  assert.equal(r.led.c.campos.price, 162.4);      // 100 × 1.40 × 1.16
  assert.equal(r.ehg.c.campos.pricePerM2, 280);   // 200 × 1.40
  assert.equal(r.porM2, 'por m²');
  assert.equal(r.porCaja, 'por caja');
  assert.equal(r.mayus, 'exacto');
  assert.equal(r.distinto, null);
  assert.equal(r.sinCambio, true);                // subir 0 % deja el mismo precio
});

test('lectura de PDF (casos de archivos reales): clave/cantidad/unidad, sin renglones de IVA ni resumen, y total del documento', () => {
  const ctx = entorno();
  const r = JSON.parse(run(ctx, `(() => {
    // Cotización de proveedor con CLAVE / CANT / UNIDAD y el nombre del cliente repetido arriba
    const p = parsePdfPages([[ 'JUAN JOSE OLIMPO ALVAREZ JIMENEZ', 'PG152628A500 1.00 PIEZA GLAMET DE 1.5 CAL.26/28 ARENA A 5.00 MTS 3,113.25 $3,113.25', 'FLETE 1.00 SERVICIO MANIOBRA 2,800.00 $2,800.00',
      'Importe con letra: SEIS MIL OCHOCIENTOS CINCUENTA Y NUEVE PESOS 37/100 M.N. Subtotal: $5,913.25', 'I.V.A. $946.12', 'Total: $6,859.37', 'JUAN JOSE OLIMPO ALVAREZ JIMENEZ' ]]);
    return JSON.stringify({ filas: p.rows.map(x => [x.name, x.unit, x.qty, x.price, x.section]), totales: window.__importTotales });
  })()`));
  assert.equal(r.filas.length, 2);
  assert.deepEqual(r.filas[0].slice(0, 4), ['GLAMET DE 1.5 CAL.26/28 ARENA A 5.00 MTS', 'pza', 1, 3113.25]);
  assert.deepEqual(r.filas[1].slice(0, 4), ['FLETE MANIOBRA', 'serv', 1, 2800]);
  assert.equal(r.filas[0][4], '');                // el nombre del cliente NO es una sección
  assert.deepEqual(r.totales, [6859.37]);
});

test('lectura de PDF: las líneas de resumen (CORTINA 1, ARTÍCULOS EXTRAS) no duplican el importe, pero un renglón normal igual a otro sí se queda', () => {
  const ctx = entorno();
  const r = JSON.parse(run(ctx, `JSON.stringify(quitarResumenes([
    { name: 'Tela', qty: 2, price: 100 }, { name: 'Confección', qty: 1, price: 50 }, { name: 'CORTINA 1', qty: 1, price: 250 },
    { name: 'Cable', qty: 1, price: 80 }, { name: 'Cable', qty: 1, price: 80 }, { name: 'Artículos extras', qty: 1, price: 80 }].map(x => x)).map(x => x.name))`));
  assert.deepEqual(r, ['Tela', 'Confección', 'Cable', 'Cable']);
});

test('enlace del cliente: lo que se comparte nunca lleva costos, teléfono ni correo', () => {
  const ctx = entorno();
  const snap = run(ctx, `JSON.stringify(snapshotDe({folio:'SL-1', client:'Ana', phone:'5511112222', email:'a@a.com', address:'Calle 1', total:100, fecha:'2026-12-01',
    condiciones:null, items:[{name:'Piso', cajas:2, m2:8, priceBox:50, lab:30, labBox:30, importe:100}]}))`);
  assert.ok(!/5511112222|a@a\.com|"lab|priceBox/.test(snap), snap);
  assert.ok(/2 cajas/.test(snap));
});

// ---------- Buscar cotizaciones y precios ----------
function entornoBuscar() {
  const ctx = entorno();
  run(ctx, extraer(app, 'normalizeText') + '\nconst QUICKADD_STOPWORDS=["de","la","el"];\n' + extraer(app, 'searchCatalogList'));
  vm.runInContext(leer('js/buscar.js'), ctx, { filename: 'js/buscar.js' });
  run(ctx, `window.__cotizaciones = [
    {id:1, client:'Ana López', folio:'SL-0009', phone:'55 1234 5678', fecha:'2026-12-20', estatus:'Rechazada', subtotal:1000, total:1160,
      items:[{name:'Impermeabilización de azotea', section:'Impermeabilización', unit:'m²', qty:10, price:100, importe:1000}]},
    {id:2, client:'Beto', folio:'SL-0008', fecha:'2026-11-01', estatus:'Aprobada', subtotal:900, total:900,
      items:[{name:'Impermeabilización de azotea', section:'Impermeabilización', unit:'m²', qty:10, price:90, importe:900}]},
    {id:3, client:'Carla', folio:'SL-0007', fecha:'2026-10-01', estatus:'Enviada', subtotal:1000, total:1000,
      items:[{name:'Screen 5%', dept:'Persianas · Screen', section:'', pricePerM2:500, ancho:1, alto:2, m2:2, importe:1000}]},
  ];`);
  return ctx;
}

test('buscar cotizaciones: por cliente, por lo que llevan (sin acentos ni plural) y por teléfono', () => {
  const ctx = entornoBuscar();
  const ids = t => run(ctx, `window.__cotizaciones.filter(q => cotizacionCoincide(q, ${JSON.stringify(t)})).map(q => q.id).join(',')`);
  assert.equal(ids('ana'), '1');
  assert.equal(ids('impermeabilizacion'), '1,2');
  assert.equal(ids('persianas'), '3');
  assert.equal(ids('carla persiana'), '3');
  assert.equal(ids('5512345678'), '1');
  assert.equal(ids('herrería'), '');
});

test('buscar mientras hay un filtro puesto revisa todas las cotizaciones', () => {
  const ctx = entornoBuscar();
  assert.equal(run(ctx, `cicloFiltro='accion'; cicloBusqueda='ana'; cicloFiltrar(window.__cotizaciones).map(q=>q.id).join(',')`), '1');
});

test('precios ya cotizados: suma el IVA que se le sumó al total y recuerda a cuánto se vendió', () => {
  const ctx = entornoBuscar();
  const g = JSON.parse(run(ctx, `JSON.stringify(preciosCotizados('impermeabilización azotea', null))`));
  assert.equal(g.length, 1);
  assert.equal(g[0].precio, 116);          // presupuesto con IVA sumado: 100 -> 116
  assert.equal(g[0].vendidoEn, 90);
  assert.equal(g[0].cliente, 'Ana López');
  assert.equal(g[0].resultado, 'no se vendió');
  // En una cotización de catálogo el precio ya trae IVA: no se vuelve a sumar.
  assert.equal(run(ctx, `preciosCotizados('screen', null)[0].precio`), 500);
});
