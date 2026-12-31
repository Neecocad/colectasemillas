# Contexto para Claude

## Cómo comunicarse en este proyecto

Quien mantiene este repositorio **no es programador de oficio** y quiere entender
lo que se construye. Explicar el **porqué** de cada decisión, traducir los
términos técnicos la primera vez (PWA, IndexedDB, service worker, rama, commit),
señalar las trampas y decir **qué mirar para comprobar que funciona**. Responder
en español.

## Qué es este proyecto

PWA offline para la **ficha de colecta de semillas** de Vivero Guayacanes. Una
colecta por registro, con punto GPS (UTM 19S) y foto etiquetada. Se usa en
terreno, sin señal, en celulares. Sigue la estructura de
`Neecocad/verano-energy-registros`.

## Reglas que no se deben romper

- **Todos los campos son obligatorios salvo Comentarios**: no se guarda nada incompleto.
- La cantidad va en **gramos**. Bajo 10 g la app pide confirmar (en dic. 2026 se anotaron
  kilos, 0,125, y el dashboard mostró 0,00 kg).
- «Hábito de crecimiento» se sacó del formulario (v12), pero su columna SIGUE en la
  hoja Colectas (no se borran columnas: correría las demás). Al corregir una colecta
  antigua se conserva su valor.
- Los "Otro" de recolector y faena se guardan en **mayúsculas**.
- La nómina de Biocys **nunca** se sube al repo (datos personales): solo los
  nombres, vía `tools/generar_recolectores.py`.
- Fecha, recolector y faena se reponen tras guardar **solo el mismo día**
  (localStorage con la fecha). Cuenca y territorio NO: los pone el punto GPS.
- **Cuenca, región, provincia y comuna salen del punto GPS** (mismo botón «Tomar
  punto», `js/cuencas.js` + `js/cuencas-poligonos.json` generado desde el KMZ con
  `tools/generar_cuencas.py`), en solo lectura. Si el punto cae a más de 200 m
  de todo polígono → se eligen a mano. En edición quedan bloqueados.
- **Orden de columnas** = el de `COLUMNAS` en `js/catalog.js` (Nombre científico
  antes que Nombre común).
- **Científico → común** siempre se autocompleta; **común → científico** solo si
  el nombre común es único (hay nombres comunes compartidos por varias especies).
- Listas encadenadas Región → Provincia → Comuna desde `datos/Regiones_provincias_comunas.xlsx`
  + comunas del mapa de cuencas (solo se usan en el modo manual).
- La etiqueta de la foto va **dibujada sobre los píxeles** (Canvas), no en EXIF:
  «Colecta de semillas», especie (nombre científico), fecha, coordenadas,
  cuenca, provincia y comuna. Se guarda la imagen original sin etiqueta
  (`foto_original`) para re-etiquetar al guardar y al corregir.
- UTM con huso **19S fijo** (ver README).
- **Correcciones solo desde la app** (✏️): reemplaza la misma colecta (mismo
  `record_id`) y la deja pendiente. **La foto y el punto GPS quedan bloqueados**
  en edición (se corrige lejos del lugar: no se puede re-fotografiar ni re-tomar
  el punto). Solo se re-dibuja su etiqueta si cambia lo que dice (p. ej. la
  especie); entonces el script sube la nueva y manda la anterior a la papelera
  (misma imagen, otro texto). Si la etiqueta no cambia, la foto viaja idéntica
  y el script solo la renombra y/o mueve.
- `js/catalogos-datos.js` es generado: se cambia la planilla en `datos/` y se
  corre `tools/generar_catalogos.py`, nunca se edita a mano.

## Para crear otra app a partir de esta

- Seguir `docs/PATRONES.md`: qué se copia tal cual, qué se adapta y las reglas aprendidas.

## Al trabajar aquí

- Verificar en Chromium con Playwright (geolocalización simulada + foto de prueba).
- Al cambiar cualquier archivo cacheado, subir `CACHE` en `sw.js`, `VERSION` en
  `js/app.js` y el `?v=` de `app.js` y `styles.css` en `index.html` (los tres con el
  mismo número). El `?v=` evita que, durante una actualización, la pantalla nueva
  se mezcle con código antiguo guardado en el celular (pasó en la v12).
- Sincronización: `js/sync.js` envía **una colecta por llamada** (con foto) a
  `apps-script/Codigo.gs`; upsert por "ID colecta", foto idempotente por nombre,
  fotos en `BD_Colecta de semillas/Fotografías/AAAAMMDD_Faena_Recolector` (fecha de colecta + faena + recolector).
- Cambiar `apps-script/Codigo.gs` no basta: hay que pegarlo en el editor de
  Google y publicar una **nueva versión** de la implementación existente
  (nunca una implementación nueva: cambia la URL). Recordarlo siempre.
- El script se probó con Sheets/Drive simulados en Node; Apps Script no corre
  localmente. Las fórmulas (QUERY, ARRAYFORMULA) del Dashboard y de Metas no se
  pueden evaluar fuera de Google: revisarlas con cuidado y pedir una prueba real.
- Hojas Metas y Dashboard (script v6): las metas vienen SOLO del documento
  «proporción de plantas a kilos de semillas» (`datos/Metas_kilos_por_especie.xlsx`,
  hoja Resumen); el equipo no las edita. `tools/generar_metas.py` las copia a
  `METAS_INICIALES` + `METAS_VERSION` (huella); el script las recarga solo en la
  siguiente sincronización si la huella cambió (`_metasAlDia`), o con
  `actualizarMetas()` (menú). Re-agrega sin meta las especies colectadas que no
  están. Columnas nuevas de la hoja Colectas: SIEMPRE al final de `COLUMNAS`. Nombres científicos corregidos en
  `datos/correcciones_especies.json` (se aplica a app y metas: deben coincidir). Dashboard se reconstruye solo si cambia
  `DASHBOARD_VERSION`. Fórmulas con `setFormula` en inglés y con comas.
