# Patrones para nuevas fichas de terreno

Guía para construir una **app nueva** (por ejemplo, la ficha de avance de
Santiago Solar) a partir de esta, sin redescubrir lo que ya se resolvió aquí.
Léela junto con el `CLAUDE.md` y el `README.md` de este repositorio.

## Cómo partir

1. Crear un **repositorio nuevo** para la app; no mezclarla con este.
2. Copiar los archivos del **motor** (tabla de abajo) y adaptar solo el
   **contenido**: campos, listas, metas, logo, colores y planilla de destino.
3. Partir pidiendo a la persona la **ficha** (Excel con columnas y listas
   desplegables), igual que se hizo con la ficha de colecta.
4. Antes de programar, aclarar con ella:
   - qué es **un registro** (por día, por frente, por actividad, por punto…);
   - si lleva **foto** y **punto GPS**;
   - si hay **metas** o un plan contra el cual medir el avance;
   - en qué **planilla y carpeta de Drive** (unidad compartida) quedan los datos.
5. Mantener la forma de comunicarse del `CLAUDE.md`: la persona no es
   programadora; explicar el porqué y qué revisar para comprobar que funciona.

## Qué se copia tal cual y qué se adapta

| Archivo | Para qué sirve | En una app nueva |
|---|---|---|
| `js/db.js` | Guarda los registros en el celular (IndexedDB) | Igual; cambiar `DB_NAME` |
| `js/sync.js` | Envía al Apps Script, un registro por llamada | Igual; cambiar `DEFAULT_URL`, `URL_KEY`, `PLANILLA_ID` y `tipo` del paquete |
| `js/combobox.js` | Listas con búsqueda, táctiles | Igual |
| `js/utm.js` | GPS → UTM 19S fijo | Igual |
| `js/xlsx-mini.js`, `js/export.js` | Excel y .zip sin internet | Igual; `export.js` usa `COLUMNAS` |
| `js/cuencas.js` + `tools/generar_cuencas.py` | Cuenca y comuna desde el punto GPS (KMZ) | Solo si la ficha usa cuencas o territorio |
| `sw.js`, `manifest.webmanifest`, `icons/` | Instalación como app y uso sin señal | Igual; cambiar nombre, colores, íconos y la lista `ASSETS` |
| `js/app.js` | Formulario: validación, foto, edición, lista, sincronizar | **Adaptar** los campos; conservar la lógica de foto, GPS, edición y validación |
| `js/catalog.js` | Listas cortas y `COLUMNAS` (orden de la planilla) | **Adaptar** |
| `index.html`, `css/styles.css` | Pantalla y estilos | **Adaptar** campos, logo y colores |
| `tools/generar_*.py` | Listas desde los Excel de `datos/` | Adaptar a las planillas nuevas; buscar columnas por título |
| `apps-script/Codigo.gs` | Planilla + fotos en Drive + Metas + Dashboard | **Adaptar** `COLUMNAS`, IDs de planilla y carpeta, metas y tablas del dashboard |

## Reglas aprendidas (no romperlas)

**En terreno y sin señal**
- La app funciona **sin internet**: todo se guarda en el celular y se sincroniza
  con un botón. Nada puede depender de la red al registrar.
- **Todos los campos obligatorios** salvo comentarios: no se guarda nada
  incompleto; lo que falta se marca en rojo y se lista.
- Los datos que se repiten en una salida (fecha, persona, faena) se reponen
  **solo el mismo día** (localStorage con la fecha).

**Sincronización**
- **Un registro por llamada**, con su foto (experiencia de Verano Energy: todo
  junto falla por tamaño y tiempo). Si uno falla, los demás siguen y el fallido
  queda *Pendiente*.
- **Upsert por UUID**: cada registro tiene un `record_id`; reenviar actualiza la
  misma fila, nunca la duplica. Los ya sincronizados no se reenvían.
- Envío como `application/x-www-form-urlencoded` (`data=…`) para evitar el
  *preflight* de CORS, que Apps Script no responde. Apps Script contesta 200 aun
  con error: revisar `status: "ok"` en el JSON.
- `LockService` en `doPost` para que dos celulares no escriban a la vez.

**Planilla de Google**
- Columnas nuevas **siempre al final** de `COLUMNAS`, para no mover las que ya
  tienen datos; el script pone el título si falta. Buscar columnas por campo,
  no por posición.
- Fechas como texto `AAAA-MM-DD` (Sheets no las reinterpreta).
- Fórmulas con `setFormula` en **inglés y con comas**. Las tablas que crecen
  (QUERY) van en columnas distintas para no taparse.
- Metas o catálogos que vienen de un documento: se copian al script con una
  **huella** (`METAS_VERSION`) y el script se recarga solo si cambió.
- Lo accesorio (metas, dashboard) va en `try/catch`: si falla, el registro ya
  quedó escrito y el envío no se da por fallido.

**Fotos y GPS**
- La etiqueta va **dibujada sobre la foto** (Canvas), nunca solo en EXIF.
- Se guarda la imagen **original sin etiqueta** para re-etiquetar si se corrige
  un dato que aparece en la etiqueta.
- Carpetas de fotos con nombre útil para buscar (aquí
  `AAAAMMDD_Faena_Recolector`); fecha primero para orden cronológico.
- UTM **huso 19S fijo** (la costa central cruza el límite 18/19).
- Si una foto cambia, en Drive se reemplaza y la anterior va a la papelera;
  si no cambia, solo se renombra o mueve. Nunca dos fotos por registro.

**Correcciones**
- Se corrige **desde la app** (✏️), no en la planilla: lo editado a mano en la
  planilla se pierde si el registro se reenvía.
- Al editar, **foto, punto GPS y lo que sale del GPS quedan bloqueados**: se
  corrige lejos del lugar y no se puede volver a tomar.

**Datos y privacidad**
- **Nunca** subir datos personales al repositorio (nóminas con RUT, correos,
  direcciones): extraer solo lo necesario (nombres) con un script.
- Listas largas (especies, comunas, personas) desde Excel en `datos/` con
  scripts de `tools/`, nunca escritas a mano. Correcciones de nombres en un
  archivo aparte (`datos/correcciones_especies.json`), sin tocar el original.

## Publicar y actualizar

- App en **GitHub Pages** (HTTPS: obligatorio para GPS, cámara e instalación).
- Cada cambio en archivos de la app: subir `CACHE` en `sw.js`, `VERSION` en
  `js/app.js` y el `?v=` de `app.js` y `styles.css` en `index.html`; en el
  celular, abrir con internet hasta ver la versión nueva.
- El service worker pide los archivos con `cache: 'no-cache'` y la pantalla
  carga `app.js?v=N`: así una actualización nunca mezcla pantalla nueva con
  código antiguo (en la v12 eso dejó listas vacías). El código que llena la
  pantalla debe tolerar un campo que ya no exista.
- Cambiar `Codigo.gs` en el repositorio **no basta**: pegarlo en el editor de
  Apps Script y publicar **Nueva versión** de la implementación existente
  (nunca «Nueva implementación»: cambia la URL `/exec`). Al usuario le gusta
  recibir el script como adjunto y paso a paso.
- Instalar en Android con Chrome (*Instalar aplicación*) y en iPhone con Safari
  (*Agregar a pantalla de inicio*); usar siempre el ícono.

## Verificar antes de entregar

- App: probar en Chromium con Playwright, con GPS simulado y una foto de prueba
  (formulario, validación, edición, sincronización contra un servidor simulado).
- Script: Apps Script no corre localmente; probarlo en Node con Sheets y Drive
  simulados. Las fórmulas de Sheets solo se comprueban en Google: pedir una
  prueba real y revisar la planilla.
