// Plantillas de trabajo: un presupuesto ya hecho (por ejemplo "instalación eléctrica de un depa")
// se guarda con un nombre y se vuelve a usar en el siguiente cliente, solo cambiando cantidades y precios.
// No trae precios inventados: salen de presupuestos reales que ya hicieron.
// Usa app.js (addPresuRow, cargarCondicionesDeCotizacion, sb*) y ciclo.js (cicloModal…).

function plantillaItemsDe(q) {
  return (q.items || []).filter(it => it && it.section !== undefined).map(it => ({
    section: it.section || '', name: it.name || '', unit: it.unit || '', qty: Number(it.qty) || 1, price: Number(it.price) || 0,
  }));
}

function guardarComoPlantilla(id) {
  const q = cicloQ(id);
  if (!q) return;
  const items = plantillaItemsDe(q);
  if (!items.length) { showToast('Las plantillas son para presupuestos hechos a mano (por secciones)'); return; }
  cicloModal({
    titulo: '📑 Guardar como plantilla', sub: `${items.length} renglones de ${escapeHtml(q.folio)}`,
    html: `<p class="ciclo-p">Después podrás empezar un presupuesto nuevo con estos mismos conceptos y precios, y solo ajustar lo que cambie.</p>
      <div class="field"><label>Nombre de la plantilla</label><div class="input-wrap"><input id="plNombre" maxlength="120" placeholder="Ej. Instalación eléctrica depa" value="${escapeHtml(q.address || '')}" /></div></div>`,
    botones: [
      { texto: 'Guardar plantilla', fn: async () => {
        const nombre = cicloVal('plNombre');
        if (!nombre) { showToast('Ponle un nombre a la plantilla'); return; }
        const res = await sbInsert('plantillas', { nombre, tipo: 'presupuesto', items, condiciones: q.condiciones || null, generado_por: currentUser.email });
        if (!res) { showToast('No se pudo guardar, revisa tu conexión'); return; }
        cicloCerrarModal(); showToast('Plantilla guardada');
      } },
      { texto: 'Cancelar', clase: 'link-btn', fn: cicloCerrarModal },
    ],
  });
}

async function abrirPlantillas() {
  const lista = (await sbSelectRaw('plantillas', 'id.desc')) || [];
  window.__plantillas = lista;
  cicloModal({
    titulo: '📑 Plantillas de trabajo', sub: 'Empieza un presupuesto con conceptos y precios que ya usaste.',
    html: lista.length ? lista.map(p => `<div class="quote-row"><div><div class="quote-client">${escapeHtml(p.nombre)}</div><div class="quote-meta">${(p.items || []).length} renglones</div></div>
        <div class="quote-row-actions"><button class="btn-accent-sm" style="width:auto;" onclick="usarPlantilla(${p.id})">Usar</button><button class="remove-row-btn" title="Borrar plantilla" onclick="borrarPlantilla(${p.id})">✕</button></div></div>`).join('')
      : '<div class="empty-state">Todavía no hay plantillas. Haz un presupuesto, y en la pantalla «Cotización lista» pulsa «📑 Guardar como plantilla».</div>',
    botones: [{ texto: 'Cerrar', clase: 'btn-ghost-sm', fn: cicloCerrarModal }],
  });
}
function usarPlantilla(id) {
  const p = (window.__plantillas || []).find(x => x.id === id);
  if (!p) return;
  const hay = document.querySelectorAll('#presupuestoRows .presu-row').length;
  if (hay && !confirm('Ya tienes renglones escritos en este presupuesto. ¿Reemplazarlos con la plantilla?')) return;
  cicloCerrarModal();
  document.getElementById('presupuestoRows').innerHTML = '';
  presuRowCount = 0;
  (p.items || []).forEach(it => addPresuRow(it));
  if (p.condiciones) cargarCondicionesDeCotizacion('presuCondiciones', p.condiciones);
  recalcPresuTotals();
  showToast('Plantilla «' + p.nombre + '» cargada: ajusta cantidades y precios');
}
async function borrarPlantilla(id) {
  if (!confirm('¿Borrar esta plantilla?')) return;
  if (!(await sbDelete('plantillas', id))) { showToast('No se pudo borrar, revisa tu conexión'); return; }
  abrirPlantillas();
}
