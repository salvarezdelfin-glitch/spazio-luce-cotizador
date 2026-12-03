# Base de datos (Supabase, proyecto SPAZIO · `smjktuithhvfmexysvkf`)

Solo las tablas del cotizador. Todas tienen **RLS activado**; la política es: puede leer y escribir quien tenga sesión y su correo esté en
`app_users` (excepto donde se indica). `anon` no tiene acceso salvo los dos formularios públicos del sitio (`crm_leads` y `reviews`, con límite de envíos).

| Tabla | Para qué | Columnas |
|---|---|---|
| `cotizaciones` | cotizaciones y presupuestos | id, folio, client, phone, email, address, items (jsonb), subtotal, iva, total, estatus, generado_por, fecha, note, pagado, fecha_pago, metodo_pago, monto_pagado, iva_incluido, condiciones (jsonb: null = condiciones de siempre, lista = las suyas) |
| `clientes` | clientes (se llena solo al cotizar) | id, name, created_at, telefono, email, direccion, notas, colonia, ciudad, referencias, maps_link, origen |
| `directorio` | trabajadores, proveedores, aliados, servicios | id, created_at, name, tipo, empresa, telefono, telefono2, email, direccion, colonia, ciudad, referencias, maps_link, tarifa, calificacion (1–5), notas, tarifa_monto, tarifa_unidad, contratacion, emergencia, origen |
| `prospectos` | gente nueva a contratar | id, created_at, name, oficio, telefono, zona, fuente, estatus (Por contactar / Contactado / Entrevista / Prueba / Contratado / Descartado), seguimiento, tarifa_monto, tarifa_unidad, notas |
| `ajustes` | ajustes compartidos (clave `condiciones_base` = condiciones de siempre) | id, clave (única), valor (jsonb), updated_at |
| `gastos` | egresos (Contabilidad) | id, fecha, concepto, categoria, proveedor, monto, iva_incluido, metodo_pago, notas, generado_por, created_at |
| `crm_leads` | CRM de leads (formulario público + manual) | id, nombre, empresa, telefono, email, tipo, lineas, fuente, etapa, valor, proxima_accion, proxima_fecha, motivo_perdido, notas, creado, actualizado, cotizaciones, historial, responsable |
| `producto_fotos` | foto por producto del catálogo | id, producto_nombre, foto_url, updated_at, updated_por |
| `reviews` | opiniones del sitio público | id, created_at, nombre, ubicacion, proyecto, tipo, rating, comentario, aprobado, destacada, telefono |
| `obras` | trabajos ganados (se crean al ganar una cotización) | id, created_at, cotizacion_id, folio, cliente, telefono, direccion, descripcion, estatus (Por iniciar / En proceso / Pausada / Terminada / Entregada / Cancelada), total, iva_incluido, anticipo_pct, fecha_inicio, fecha_fin, fecha_entrega, equipo (jsonb, sin usar todavía), bitacora (jsonb, sin usar todavía), notas, generado_por |
| `obra_pagos` | cobros de cada obra (anticipo, avances, finiquito) | id, created_at, obra_id, fecha, monto, concepto, metodo, generado_por |
| `plantillas` | presupuestos guardados para reutilizar | id, created_at, nombre, tipo, items (jsonb), condiciones, nota, generado_por |
| `app_users` | correos autorizados (solo lectura de la propia fila desde la app) | email, created_at |

## Ciclo de cierre, obras y dinero (3 dic 2026)
- `cotizaciones` ganó columnas: `enviada_at`, `canal_envio` (cuándo y cómo se mandó), `seguimientos` (jsonb: lista de {f, t, n} = fecha, canal, nota),
  `proximo_contacto` (fecha), `motivo_perdido`, `fecha_cierre`, `obra_omitida` (fue solo venta de material: no pedir obra). Índice único sobre `folio`.
- Etapa de una cotización (se calcula en `js/ciclo.js`, no se guarda): ganada = estatus Aprobada o pagada; perdida = Rechazada; "por mandar" = sin `enviada_at` y hecha desde el
  3 dic 2026 (las anteriores se dan por mandadas); el resto = esperando respuesta. Toca seguimiento a los 3, 7 y 14 días del último contacto, o en `proximo_contacto`.
- **Ingresos**: una sola fuente, `ingresosCobrados()` en `js/obras.js` = cobros de `obra_pagos` + cotizaciones pagadas que NO tienen obra. Inicio, Contabilidad, Reportes y el
  correo semanal (Edge Function `weekly-report` v5) usan esa misma regla; así un cobro nunca se cuenta dos veces. Cuando una obra se cobra completa, su cotización queda `pagado`.
- **Precios del catálogo**: `catalogo_precios` (producto único, `campos` jsonb con lab/price/labBox/priceBox/labM2/priceM2/labPerM2/pricePerM2) se aplica encima de `js/catalog.js`; `catalogo_cambios` guarda cada lote (antes/después) para deshacer. Vacías = el catálogo es exactamente el de `catalog.js`.
- **Enlaces para el cliente**: `propuestas` (token de 32 hex, `cotizacion_id`, `snapshot` jsonb = lo que ve el cliente, `expira_at` 30 días, `revocada`, `vistas`, `aceptada_at`, `aceptada_nombre`). `anon` NO tiene acceso a la tabla; solo puede ejecutar `propuesta_ver(token)` y `propuesta_aceptar(token, nombre)` (SECURITY DEFINER, `search_path` fijo): devuelven null/error si el token es inválido, vencido o desactivado, y aceptar solo cuenta la primera vez.
- **PDF en el enlace**: bucket público `cotizaciones-pdf` (solo PDF, ≤10 MB), archivo `<token>.pdf`. Se abre solo con la ruta exacta (nadie puede listarlo: `anon` no tiene política de lectura); el personal (app_users) puede subir, leer, cambiar y borrar. Se borra al desactivar el enlace y la Edge Function `limpiar-pdfs-enlaces` (cron diario 14:30 UTC) borra los de enlaces vencidos o desactivados.
- Opciones A/B/C: `cotizaciones.grupo_id` + `opcion` (letra). Menú por persona: `app_users.perfil` ('completo' o 'simple'; spazioluce09 = simple). Margen mínimo: fila `margen_minimo` en `ajustes`.
- `gastos.obra_id` enlaza un gasto con su obra. Ganancia real de la obra = venta sin IVA − gastos sin IVA (se compara con la meta del 30 %).
- Folios: `nextFolioNumber` solo cuenta folios consecutivos (hasta 5 dígitos); los de 6 dígitos (SL-647231…) eran al azar y se dejan como están. Antes de guardar, `folioLibre` evita choques.

## Seguridad
- Candado `solo_correos_autorizados` sobre `auth.users`: nadie fuera de `app_users` puede crear cuenta.
- Límite de envíos (`limit_public_insert`) en `crm_leads` y `reviews`; límites de tamaño/longitud en columnas de texto.
- Secretos (llave de Resend, secreto de webhooks) viven en el Vault de Supabase, nunca en el repositorio. La llave publicable `sb_publishable_…`
  que aparece en el código es pública por diseño.
- Edge Functions del cotizador: `notify-lead`, `notify-review`, `weekly-report` (correo semanal + respaldo), `verify-backup`.
  Se protegen con el encabezado `x-webhook-secret` (`verify_jwt` apagado a propósito).
- Almacenes (Storage): `producto-fotos` (público, solo imágenes ≤ 5 MB) y `respaldos` (privado, JSON).
