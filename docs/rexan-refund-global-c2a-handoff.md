# REXAN devolución global — C2a acotado

## Estado

Integración de lectura, editor acotado y guardado explícito conectados al contrato
público actual. **C2 editor implementado en fuente; verificación offline descrita al
final.** No es una habilitación de producción.
Las cuatro tablas siguen pendientes de aplicación por el propietario. No se ejecutó
schema, API real, DB compartida, Drive ni cambios de backend.

## Contrato histórico C2a (antes de la ampliación GET de backend)

- `GET /requests/:id/rendition-report/refunds`: devuelve revisión de informe y
  agregado, moneda y requerido. La rama `legacy_blocked: true` NO devuelve
  `registered`, `pending`, estado ni coherencia: la UI muestra lectura pendiente.
- Rama normal: `registered`, `pending`, `status`, `blockers`, coherencia,
  `can_finalize`, `can_generate_report`, `can_send`, `export_blocker`, movimientos
  con documentos y splits originales (`source_allocation_id`, `origin_execution_id`,
  `amount`, `amount_pen`). Los IDs son referencias funcionales, no etiquetas UI.
- `PATCH` hace upsert de movimientos completos y remociones explícitas. Campos
  reales: `expected_report_revision`, `expected_refund_revision`, `idempotency_key`,
  `movements`, `remove_movement_ids`; opcionales `reconcile_plan_fingerprint`,
  `legacy_conversion`. No usar alias `expected_revision` / `idempotency_uuid`.
- La respuesta de PATCH es recibo, también cuando reproduce un comando anterior.
  Actualmente no publica `replayed` ni estado actual: un futuro guardado necesita
  GET posterior y nunca sembrar el recibo como grafo actual ni solicitud FULL.

## Bloqueos históricos C2a (resueltos por el contrato GET actual)

1. GET omite `operation_reference` aunque existe en almacenamiento y PATCH.
   La omisión de PATCH se normaliza a `null` al reemplazar el movimiento:
   **editar y reenviar el movimiento con referencia desconocida puede borrarla**.
   Se necesita el campo GET autoritativo (nullable explícito para ausencia conocida)
   o una semántica parcial de PATCH aprobada. No fabricar cadena vacía.
2. GET no publica catálogo elegible de fuentes originales con topes canónicos y
   códigos/etiquetas POA. Los splits ya registrados no describen fuentes disponibles
   para nuevas operaciones. No deducirlo de IDs de líneas destino ni de saldos locales.
   Se necesita proyección allowlist con referencias funcionales, moneda, topes,
   etiquetas y, si se desea mostrarlo, principal efectivamente pagado registrado.
3. GET no publica el fingerprint vigente de plan para una futura conciliación
   explícita. No sustituirlo por `report_revision` ni calcular un hash local supuesto.
4. Para reutilizar constancias ALLOCATION anteriores se necesita elegibilidad/mapeo
   explícito al origen. C2b puede usar documentos REQUEST RETURN_PROOF ordinarios
   del recurso padre, filtrando ámbito, propósito, estado y solicitud. No habilitar
   todas las fotos ni reclasificar OTHER.

No se amplió backend silenciosamente: faltan decisiones de contrato/etiquetado de
fuentes, además del campo de referencia. El editor no se presenta como utilizable.

## Comportamiento de lectura implementado en C2a

- REXAN DRAFT/OBSERVED consulta el endpoint con `cache: no-store`; un DTO local,
  una promesa deduplicada y un AbortController. Limpieza por solicitud, fuente,
  sesión/rol y desmontaje; rotación de token en la misma sesión no cancela lectura.
- Resumen requerido/registrado/pendiente usa solo valores backend, moneda nativa.
  No reconstruye principal pagado desde `relatedRequest.requested_amount`.
- RETURN muestra una devolución general, no una devolución nueva por POA. El
  resultado (`current_outcome`/`required`) viene del servidor. En EXACT/EXCESS sin
  operaciones el panel muestra «No requiere devolución» sin editor; con operaciones
  guardadas las conserva, muestra el conflicto del servidor y el dueño puede
  editarlas para retirarlas. Mientras la lectura G2 no llega, el panel queda
  `aria-busy="true"` y no afirma un resultado.
- Registros anteriores visibles en solo lectura, sin adopción/conversión implícita.
  `legacy_blocked` muestra `GLOBAL_REFUND_LEGACY_REVIEW_REQUIRED`; no nuevo Save.
- 503 `GLOBAL_REFUND_NOT_READY`: configuración pendiente, sin ceros ni fallback
  a escrituras LINE. El resto del informe sigue accesible. 404: error de lectura
  acotado, sin navegación ni consulta automática del anticipo.
- DIFF/UNKNOWN bloquea cierre; no sincroniza filas ni reevalúa dinero. La autorización
  owner/admin, guards y leases permanecen en backend; no nuevas capacidades GIOF.
- La etapa inicial C2a no incluía PATCH/POST; el editor actual añade solo PATCH
  explícito. Sin autosave, subida ni generación automática en este editor.

## Alcance previsto originalmente tras C2a

- Completar contrato GET revisado; luego editor acotado y guardado explícito C2a.
- C2b: subida REQUEST global y preparación/lectura fresca de generación.
- C2c: conciliación explícita de registros anteriores con grupos revisados.
- Futuro guardado: <=50 movimientos, <=5 pruebas por movimiento; UUID estable por
  payload idéntico tras timeout; CAS; 409 conserva borrador y exige Revisar cambios;
  GET posterior al recibo; si falla, avisar Guardado / actualización pendiente sin
  reenviar automáticamente. Abort de UI no deshace un PATCH enviado.

## Verificación offline de este alcance

Suites focales: `src/hooks/__tests__/use-global-refund.test.tsx` y
`src/components/requests/__tests__/global-refund-integration.test.tsx`.
No se afirma smoke con schema aplicado, editor completo ni aceptación de producción.
Las expectativas históricas Phase03 que exigen escritura LINE en REXAN editable
quedan reemplazadas por la política aprobada de solo lectura; no son el contrato G2.

## C2 editor conectado al contrato actual

- Se leyó `../sig-epe-backend/docs/rexan-refund-global-c2-api-read-contract.md`
  y el DTO `patch-global-refund.dto.ts`; no hubo cambios de backend.
- `GlobalRefundEditor` está montado por `GlobalRefundSummary` en la tarjeta real.
  Usa la capacidad owner/admin existente, con guard/lease GIOF; únicamente RETURN
  en REXAN DRAFT/OBSERVED. EXACT/EXCESS con agregado conserva lectura y conflicto.
- Agregar/editar operaciones reales, importe positivo decimal nativo, referencia
  bancaria opcional preservando ceros, justificación y 1–5 constancias existentes.
  Seleccionar archivos no crea operaciones. REQUEST ordinario activo de la misma
  solicitud; ALLOCATION únicamente si el servidor ya lo vinculó a esa operación.
  OTHER, PAYMENT_PROOF, EXTRA, eliminados y pruebas duplicadas quedan bloqueados.
- Atribución manual o propuesta explícita determinista a las fuentes ORIGINALES
  de GET. Se muestran código/nombre y valoración original PEN. Sumas exactas en
  centavos con BigInt; topes TOTAL sobre todo el borrador, nunca saldos restantes.
  Caso 60(C40/D20) + 40(C10/D30), topes C50/D50, admite 2+1 pruebas sin duplicar dinero.
- Requerido/registrado/pendiente confirmados se muestran desde GET, separados del
  borrador. Parcial60/pendiente40 se guarda sin afirmar que puede finalizar.
- PATCH exacto: `expected_report_revision`, `expected_refund_revision`, UUID estable
  `idempotency_key`, movimientos completos y `remove_movement_ids` explícitos.
  El DTO no admite `expected_source_fingerprint`: la revisión de informe incorpora
  esa concurrencia en backend. No se inventa un campo ni se concilia automáticamente.
- Un guard síncrono evita doble envío. Timeout conserva comando y exige lectura
  antes del reintento manual idéntico; 409 conserva borrador y bloquea el reenvío.
  Después del recibo se hace un GET fresco; una generación de publicación impide
  que el GET previo publique datos o historial. Fallo de read-back conserva aviso
  de guardado/lectura pendiente y no repite PATCH.
- Cambios de fuente (incluido solo source fingerprint) conservan el borrador y
  bloquean guardado obsoleto. Reconciliación pendiente, plan capturado distinto,
  fuente desconocida, legado y 503 bloquean escritura. Cambio de contexto
  solicitud/sesión/rol descarta callbacks; rotación de token no interrumpe la lectura.
- Cancelar revierte solo borrador. El árbol recuperado ya incluía quitar operación
  con confirmación y remoción explícita al guardar; se preservó y verificó, sin
  borrar archivos ni revertir transferencias. No se autoimporta `lineReturns`.

Pendientes: **C2b** subida global REQUEST/Step2 y preparación fresca de generación;
**C2c** adopción y conciliación explícita del legado. Las cuatro tablas siguen
NOT APPLIED por el propietario: el 503 esperado no equivale a función utilizable.
Las 33 expectativas históricas LINE de la suite general requieren migración;
no se reactivaron controles LINE para hacerlas pasar.

Verificación final: tres suites G2 **49/49 PASS** (49 casos distintos, no sumados
con las ejecuciones anteriores), TypeScript completo
`--noEmit --incremental false` exit0 y `git diff --check` exit0. Incluye fuente
desconocida, prueba reclasificada EXTRA y duplicada. Pruebas offline con Node22,
Vitest threads/maxWorkers1; sin API real, DB, servicios ni build.
