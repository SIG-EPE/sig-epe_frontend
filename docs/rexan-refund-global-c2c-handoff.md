# C2c — conciliación legacy explícita

Estado: **C2c FRONTEND CONECTADO Y VERIFICADO OFFLINE / ESQUEMA NO APLICADO**.
La interfaz está lista offline; no equivale a activación de runtime ni a habilitación de producción. Backend inspeccionado solo en lectura en esta verificación.

## Comportamiento

- La presencia de `line_return` exige lectura global y bloquea generación incluso si el preview es EXACT/EXCESS o falla el GET.
- Registros anteriores visibles en solo lectura; ningún montaje, consulta o apertura crea operaciones ni convierte importes.
- Modal de preparación: agregar movimientos reales vacíos, declarar importe/referencia/justificación, asignar cada ID legacy exactamente una vez, conservar sus constancias y declarar distribución contra fuentes originales y topes TOTAL actuales. La atribución usa los IDs originales de fuente/ejecución del GET autorizado, nunca etiquetas ni cobertura de líneas destino.
- Una selección de registros no rellena importes bancarios. Varias evidencias de una transferencia no multiplican el dinero.
- Se validan máximo 50 movimientos, 1..5 constancias por movimiento, prueba no reutilizada entre operaciones, pertenencia/propósito/estado de evidencia, sumas y topes. No se suben ni eliminan documentos desde el modal.
- Cambios de lectura, fuente, documento o preimagen legacy conservan el borrador, desmarcan la confirmación y bloquean la activación. El GET de fondo no recaptura el snapshot: se deben revisar las diferencias, reiniciar explícitamente con el estado vigente y confirmar otra vez.
- Preparación solo con REXAN RETURN, raíz DRAFT/OBSERVED y permisos existentes. OBSERVED puede reabrir informe EXPORTED/SUBMITTED; raíz histórica PAID/APPROVED/SUBMITTED no obtiene edición por ser admin/GIOF.
- La revisión explícita muestra el resumen local. **Activar requiere checkbox y un segundo modal de confirmación**; entonces envía PATCH con `legacy_conversion.expected_snapshot_fingerprint`, grupos completos y movimientos canónicos. Una carga útil idéntica conserva su UUID de idempotencia tras conflicto definitivo y nueva revisión explícita.
- Después de PATCH confirmado se hace GET causal (`refetchAfterWrite`), sin publicar un GET anterior al recibo. Si falla esa lectura o el resultado del PATCH es incierto, se conserva el comando y solo se consulta el estado: no hay reenvío ciego ni nueva clave. G2 activo cierra la preparación sin registrar otra transferencia. Cambios de sesión, solicitud o permiso descartan respuestas tardías.
- La referencia bancaria es una cadena opcional; `000031` conserva sus ceros iniciales. El GET admite referencia almacenada nula. No se interpreta como autenticación bancaria.

## Contrato real comprobado

`src/modules/requests/rendition-report/dto/patch-global-refund.dto.ts` del backend:

```ts
{
  expected_report_revision: string,
  expected_refund_revision: string,
  idempotency_key: string,
  movements: [{ id, actual_amount, justification, operation_reference?, document_ids, splits? }],
  remove_movement_ids: string[],
  reconcile_plan_fingerprint?: string,
  legacy_conversion?: {
    expected_snapshot_fingerprint: string,
    justification: string,
    groups: [{ movement_id: string, legacy_record_ids: string[] }]
  }
}
```

`expected_snapshot_fingerprint` es hex64 obligatorio dentro de la conversión. El GET publica `legacy_snapshot_fingerprint` y detalles semánticos autorizados: ID, importe, moneda, justificación, estado, constancia, asignación destino, fuente original y ejecución original. Sin hash o detalle completo puede leerse el recurso, pero no activarse la conversión. No se usan `adopt_legacy`, `legacy_adoption`, `legacy_line_return_ids` ni `expected_legacy_fingerprint`.

## Seguridad de contrato y límites pendientes

1. El contrato backend C2c ya incorpora el hash de preimagen y su comparación bajo lock, con409 ante cambios. Su evidencia previa es181PASS/6suites y tipos0, separada de esta ejecución frontend; no se reejecutó el backend ni se probó el driver real.
2. Una constancia compartida entre registros40+20 del mismo movimiento se vincula una vez y conserva60; no puede compartirse entre dos operaciones. Dos registros100+100 no pueden convertirse en100 ni cambiar sus fuentes para cuadrar. Los registros históricos no se eliminan.
3. La falta de esquema produce503 y mantiene la interfaz bloqueada, sin fallback de escritura por línea. Fuente incoherente o UNKNOWN nunca se presenta como finalización válida. La integración backend/frontend real, la dependencia de coherencia aceptada phase04 y el smoke del owner siguen pendientes.

## Verificación frontend offline (Node22.22.0, threads, máximo1 worker)

- Seis archivos focales completos:91PASS,0FAIL,exit0. Incluyen13 casos de conversión real del componente con el hook compartido, API simulada y fixtures exclusivamente sintéticos; no solicitudes a servicios reales.
- Reporte completo y parent/editor/hooks:172PASS,0FAIL,exit0 (reporte85, integración parent18, editor11, useRequests58). Conservan los negativos de regeneración, lecturas pendientes, conflicto de fuente, respuesta perdida y permisos.
- Documentos:181PASS,0FAIL,exit0 en ejecución completa independiente. Total único:444PASS/11archivos, sin sumar reejecuciones. TypeScript completo, incluidos tests: `tsc --noEmit --incremental false`, exit0 antes y después de los ajustes.
- Los dos tests antiguos del reporte se actualizaron sin cambiar producción: vista histórica PAID con saldo esperado175/devuelto0 y sin acreditar transferencia; devolución histórica observada explícita visible sin filas, con falta de constancia y generación bloqueada. Se mantienen las aserciones de ausencia de escrituras por línea.
- Resultados JSON locales en el directorio temporal de la sesión de verificación (no versionados): `c2c-focal-final.json`, `c2c-report-parent-final.json`, `c2c-docs-final.json`. El resultado inicial83PASS/2FAIL del reporte se conserva en `c2c-report-before.json`; no se suma a los resultados finales.

Las cuatro tablas SQL siguen owner NOTAPPLIED según el estado recibido; esta sesión no consulta ni aplica SQL. El siguiente paso es revisión integrada independiente backend/frontend; solo después corresponde el handoff SQL y smoke autorizados del owner. Sin commits, despliegue, servicios, datos reales, Drive ni cambios de exportación.
