/**
 * Colecta de semillas — Vivero Guayacanes · Web App de sincronización.
 *
 * Recibe las colectas que envía la app del celular (botón "Sincronizar") y:
 *   1. guarda la fotografía en la unidad compartida, en una carpeta por fecha,
 *      faena y recolector:  BD_Colecta de semillas / Fotografías / AAAAMMDD_Faena_Recolector /
 *   2. escribe (o actualiza) una fila por colecta en la hoja "Colectas" de la
 *      planilla BD_Colectasemillas.
 *   3. mantiene las hojas "Metas" (kilos a colectar por especie) y "Dashboard"
 *      (días de colecta, zonas y avance de las metas), que se calculan solas
 *      con fórmulas a partir de la hoja Colectas.
 *
 * La app envía UNA colecta por llamada ("por partes"): así cada llamada es
 * corta y nunca choca con el límite de tiempo de Apps Script, aunque haya
 * cientos de fotos pendientes. Si la señal se corta a la mitad, lo ya enviado
 * queda guardado y el resto sigue pendiente en el celular.
 *
 * Es idempotente (enviar dos veces lo mismo no duplica nada): la fila se busca
 * por "ID colecta" y la foto por su nombre de archivo dentro de su carpeta.
 *
 * Correcciones (colectas editadas en la app): la fila se actualiza en su lugar
 * y la foto anterior se reutiliza a partir del enlace de esa fila: si solo
 * cambió la especie, la fecha, la faena o el recolector, se renombra y/o se mueve a su nueva
 * carpeta; si la imagen cambió (otra foto o nueva etiqueta), se sube la nueva y
 * la anterior va a la papelera. Nunca quedan dos fotos para una colecta.
 *
 * --- Instalación --- (guía detallada: apps-script/COMO-INSTALAR.md)
 * 1. Abre la planilla BD_Colectasemillas → Extensiones → Apps Script.
 *    Borra todo y pega este archivo. Guarda (Ctrl/Cmd+S).
 * 2. Implementar → Nueva implementación → Aplicación web:
 *      - Ejecutar como: Yo
 *      - Quién tiene acceso: Cualquier persona
 * 3. Copia la URL .../exec y pégala en la app (Sincronizar → Configuración).
 *    Para crear de inmediato las hojas Metas y Dashboard (sin esperar una
 *    sincronización), elige la función instalarDashboard arriba y presiona Ejecutar.
 * 4. Para actualizar este archivo más adelante NO crees otra implementación:
 *    Implementar → Administrar implementaciones → editar (lápiz) →
 *    Versión: Nueva versión → Implementar. Así la URL no cambia.
 */

// Planilla "BD_Colectasemillas" (lo que va entre /d/ y /edit en su URL).
const SPREADSHEET_ID = '1CuRf2aO6EklG0IUOTHKdSmF0IP4IS1-1iw2PqtNxIeU';

// Carpeta "BD_Colecta de semillas" (unidad compartida VIVERO 2026). Dentro se
// crea sola la carpeta de fotografías y, dentro de ella, una por fecha, faena y recolector.
const CARPETA_BD_ID = '1oBUJN5G3MpZLwHg74JM0deOOyUY6w7hd';
const CARPETA_FOTOS = 'Fotografías';

const HOJA = 'Colectas';
const VERSION_SCRIPT = 'v8';

// Columnas de la hoja. Las 18 primeras son las de la ficha de colecta, en el
// mismo orden que el Excel de la app (js/catalog.js → COLUMNAS). Las que siguen
// son de control: sirven para ubicar el punto con precisión y para que el
// script encuentre la fila al reenviar. `campo` es la clave que manda la app.
const COLUMNAS = [
  ['Fecha colecta', 'fecha'],
  ['Nombre de recolector', 'recolector'],
  ['Faena (en caso que corresponda)', 'faena'],
  ['Nombre científico', 'nombre_cientifico'],
  ['Nombre común', 'nombre_comun'],
  // Ya no se pregunta en la app (v12), pero la columna se mantiene: quitarla
  // correría todas las demás y desordenaría los datos ya guardados.
  ['Hábito de crecimiento', 'habito'],
  ['Estado identificación', 'estado_identificacion'],
  ['Momento de colecta', 'momento_colecta'],
  ['Adjuntar una fotografía de individuo georeferenciada', 'foto_nombre'],
  ['Cuenca', 'cuenca'],
  ['Región', 'region'],
  ['Provincia', 'provincia'],
  ['Comuna', 'comuna'],
  ['Coordenada Este', 'utm_este'],
  ['Coordenada Norte', 'utm_norte'],
  ['Semillas colectadas de', 'semillas_de'],
  ['Cantidad colectada (gramos)', 'cantidad_gramos'],
  ['Comentarios', 'comentarios'],
  // --- Control ---
  ['Huso UTM', 'huso'],
  ['Latitud', 'latitud'],
  ['Longitud', 'longitud'],
  ['Precisión GPS (m)', 'precision_m'],
  ['Foto tomada', 'foto_tomada'],
  ['Registrada en la app', 'fecha_creacion'],
  ['Sincronizada', '_sincronizada'],
  ['Versión app', '_version_app'],
  ['ID colecta', 'record_id'],
  // Agregada después: va al final para no mover las columnas que ya tienen datos.
  ['Origen de la ubicación', 'ubicacion_origen'],
];
const COL_FOTO = COLUMNAS.findIndex(function (c) { return c[1] === 'foto_nombre'; }) + 1;
const COL_ID = COLUMNAS.findIndex(function (c) { return c[1] === 'record_id'; }) + 1;
const COLUMNAS_TEXTO = ['fecha', 'foto_tomada', 'fecha_creacion', '_sincronizada', 'record_id'];

function doPost(e) {
  // Evita que dos celulares sincronizando a la vez escriban la misma fila.
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const payload = JSON.parse(e.parameter && e.parameter.data ? e.parameter.data : e.postData.contents);
    if (payload.tipo !== 'colecta_semillas') {
      return _json({ status: 'error', mensaje: 'Este Web App solo recibe tipo: colecta_semillas. Recibido: ' + payload.tipo });
    }
    const c = payload.colecta;
    if (!c || !c.record_id) return _json({ status: 'error', mensaje: 'Falta la colecta o su record_id' });

    const sh = _hoja();
    const filaExistente = _filaDeId(sh, c.record_id);
    const carpeta = _carpetaDelDia(c.fecha, c.faena, c.recolector);
    const anterior = filaExistente ? _fotoDeFila(sh, filaExistente) : null;
    const foto = _guardarFoto(carpeta, c.foto, c.foto_nombre, anterior);
    const fila = _escribirFila(sh, filaExistente, c, payload.version_app, foto.url);
    const r = { status: 'ok', fila: fila, foto_url: foto.url, carpeta: carpeta.getName(), version_script: VERSION_SCRIPT };
    if (foto.aviso) r.aviso = foto.aviso;
    // Metas y dashboard son accesorios: si fallan, la colecta YA quedó escrita y
    // el envío no se da por fallido (si no, el celular la reenviaría sin motivo).
    try {
      _metasAlDia();
      _agregarEspecieAMetas(c.nombre_cientifico, c.nombre_comun);
      _asegurarDashboard(false);
    } catch (err) {
      r.dashboard_error = String(err && err.message ? err.message : err);
    }
    return _json(r);
  } catch (err) {
    return _json({ status: 'error', mensaje: String(err && err.message ? err.message : err) });
  } finally {
    lock.releaseLock();
  }
}

// Diagnóstico: abrir la URL /exec en el navegador muestra a qué planilla y a
// qué carpeta está conectado este deployment, y si la cuenta tiene acceso.
function doGet() {
  const r = { status: 'ok', mensaje: 'Colecta de semillas – Vivero Guayacanes – API activa', version_script: VERSION_SCRIPT };
  try {
    const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
    r.planilla = ss.getName();
    r.planilla_url = ss.getUrl();
    r.hojas = ss.getSheets().map(function (h) { return h.getName(); });
  } catch (err) {
    r.status = 'error';
    r.mensaje = 'No se pudo abrir la planilla: ' + err;
  }
  try {
    r.carpeta = DriveApp.getFolderById(CARPETA_BD_ID).getName();
  } catch (err) {
    r.status = 'error';
    r.mensaje = 'No se pudo abrir la carpeta de fotos: ' + err;
  }
  return _json(r);
}

// ---------- Hoja ----------

function _hoja() {
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  let sh = ss.getSheetByName(HOJA);
  if (!sh) {
    // La planilla venía con una "Hoja 1" vacía: se reutiliza en vez de dejarla sobrando.
    const unica = ss.getSheets().length === 1 ? ss.getSheets()[0] : null;
    sh = unica && unica.getLastRow() === 0 ? unica.setName(HOJA) : ss.insertSheet(HOJA);
  }
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, COLUMNAS.length)
      .setValues([COLUMNAS.map(function (c) { return c[0]; })])
      .setFontWeight('bold')
      .setWrap(true)
      .setVerticalAlignment('middle');
    sh.setFrozenRows(1);
  } else {
    // Hoja ya existente: si se agregó una columna nueva al final, se le pone su título.
    const titulos = sh.getRange(1, 1, 1, COLUMNAS.length).getValues()[0];
    COLUMNAS.forEach(function (c, i) {
      if (!String(titulos[i] || '').trim()) {
        sh.getRange(1, i + 1).setValue(c[0]).setFontWeight('bold').setWrap(true).setVerticalAlignment('middle');
      }
    });
  }
  return sh;
}

// Fila de la colecta (upsert): si ya existe su ID, se sobrescribe; si no, se agrega al final.
function _escribirFila(sh, filaExistente, c, versionApp, fotoUrl) {
  const ahora = Utilities.formatDate(new Date(), 'America/Santiago', 'yyyy-MM-dd HH:mm:ss');
  const valores = COLUMNAS.map(function (col) {
    const campo = col[1];
    if (campo === '_sincronizada') return ahora;
    if (campo === '_version_app') return versionApp || '';
    if (campo === 'foto_tomada' || campo === 'fecha_creacion') return _fechaHora(c[campo]);
    const v = c[campo];
    return v === null || v === undefined ? '' : v;
  });

  const fila = filaExistente || sh.getLastRow() + 1;
  // Las fechas van como texto AAAA-MM-DD: así Sheets no las reinterpreta según
  // la configuración regional (18-11 vs 11-18) y se ordenan bien alfabéticamente.
  COLUMNAS.forEach(function (col, i) {
    if (COLUMNAS_TEXTO.indexOf(col[1]) !== -1) sh.getRange(fila, i + 1).setNumberFormat('@');
  });
  sh.getRange(fila, 1, 1, COLUMNAS.length).setValues([valores]);

  // El nombre de la foto queda como enlace al archivo en Drive.
  if (fotoUrl) {
    sh.getRange(fila, COL_FOTO).setRichTextValue(
      SpreadsheetApp.newRichTextValue().setText(c.foto_nombre).setLinkUrl(fotoUrl).build());
  }
  return fila;
}

function _filaDeId(sh, id) {
  if (sh.getLastRow() < 2) return 0;
  const celda = sh.getRange(2, COL_ID, sh.getLastRow() - 1, 1)
    .createTextFinder(id).matchEntireCell(true).findNext();
  return celda ? celda.getRow() : 0;
}

// ---------- Fotos ----------

// BD_Colecta de semillas / Fotografías / AAAAMMDD_Faena_Recolector
// (p. ej. 20261119_Canalistas_Vera Collao Patricia Isabel).
// La fecha va primero para que, ordenadas por nombre, las carpetas queden en
// orden cronológico; la faena y el recolector distinguen a dos personas que
// colectan el mismo día en la misma faena.
function _carpetaDelDia(fechaIso, faena, recolector) {
  const base = DriveApp.getFolderById(CARPETA_BD_ID);
  const fotos = _subcarpeta(base, CARPETA_FOTOS);
  const dia = String(fechaIso || '').replace(/-/g, '') || 'sin_fecha';
  return _subcarpeta(fotos, [dia, _limpio(faena, 'Sin faena'), _limpio(recolector, 'Sin recolector')].join('_'));
}

// Texto apto para un nombre de carpeta: sin / \ : * ? " < > | ni espacios repetidos.
function _limpio(texto, siVacio) {
  return String(texto || siVacio).replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim() || siVacio;
}

function _subcarpeta(padre, nombre) {
  const it = padre.getFoldersByName(nombre);
  return it.hasNext() ? it.next() : padre.createFolder(nombre);
}

// Archivo de la foto enlazada en una fila (o null si no hay o ya está en la papelera).
function _fotoDeFila(sh, fila) {
  try {
    const rt = sh.getRange(fila, COL_FOTO).getRichTextValue();
    const url = rt && rt.getLinkUrl();
    const m = url && String(url).match(/[-\w]{25,}/);
    if (!m) return null;
    const archivo = DriveApp.getFileById(m[0]);
    return archivo.isTrashed() ? null : archivo;
  } catch (err) {
    return null;
  }
}

function _estaEn(archivo, carpeta) {
  const padres = archivo.getParents();
  while (padres.hasNext()) if (padres.next().getId() === carpeta.getId()) return true;
  return false;
}

// Guarda la foto (dataURL base64) y devuelve { url, aviso? }.
// - Colecta nueva: si ya existe un archivo con ese nombre en la carpeta
//   (reenvío), se reutiliza en vez de duplicarlo.
// - Colecta corregida (`anterior` = su foto actual): si la imagen es la misma
//   (mismo tamaño en bytes), solo se renombra y/o se mueve; si cambió, se sube
//   la nueva y la anterior va a la papelera.
function _guardarFoto(carpeta, dataUrl, nombre, anterior) {
  if (!dataUrl || !nombre) throw new Error('La colecta llegó sin fotografía');
  const partes = String(dataUrl).split(',');
  const bytes = Utilities.base64Decode(partes[1] || partes[0]);

  if (anterior && anterior.getSize() === bytes.length) {
    const avisos = [];
    if (anterior.getName() !== nombre) anterior.setName(nombre);
    if (!_estaEn(anterior, carpeta)) {
      try { anterior.moveTo(carpeta); } catch (err) { avisos.push('No se pudo mover la foto a ' + carpeta.getName() + ': ' + err); }
    }
    return { url: anterior.getUrl(), aviso: avisos.join(' ') };
  }

  // Un archivo con ese nombre que NO sea la foto anterior y tenga el mismo
  // tamaño es esta misma foto subida en un intento que se cortó: se reutiliza.
  let url = null;
  const existentes = carpeta.getFilesByName(nombre);
  while (!url && existentes.hasNext()) {
    const f = existentes.next();
    if ((!anterior || f.getId() !== anterior.getId()) && f.getSize() === bytes.length) url = f.getUrl();
  }
  if (!url) url = carpeta.createFile(Utilities.newBlob(bytes, 'image/jpeg', nombre)).getUrl();
  if (anterior && anterior.getUrl() !== url) {
    try {
      anterior.setTrashed(true);
    } catch (err) {
      return { url: url, aviso: 'Foto nueva subida, pero no se pudo enviar la anterior a la papelera (' + anterior.getName() + '): ' + err };
    }
  }
  return { url: url };
}

// ---------- Metas y dashboard ----------
//
// Hoja "Metas": una fila por especie con su meta en kilos, tomada del
// documento "proporción de plantas a kilos de semillas" (hoja Resumen). Las
// metas NO se escriben a mano: si el documento cambia, se actualiza
// datos/Metas_kilos_por_especie.xlsx, se corre tools/generar_metas.py, se pega
// este script y se ejecuta actualizarMetas(). De la columna E a la I se
// calculan solas con fórmulas a partir de la hoja Colectas. Una especie que se
// colecta y no está en el documento se agrega sola, sin meta.
//
// Hoja "Dashboard": indicadores, tablas y gráficos con fórmulas vivas (QUERY):
// se actualizan solos con cada colecta nueva, sin volver a correr nada. Solo se
// reconstruye si cambia DASHBOARD_VERSION o desde el menú "Colecta de semillas".

const HOJA_METAS = 'Metas';
const HOJA_DASH = 'Dashboard';
const DASHBOARD_VERSION = '2';
const COLUMNAS_METAS = ['Nombre científico', 'Nombre común', 'Meta (kg)', 'Origen de la meta',
  'Colectado (kg)', 'Avance', 'Falta (kg)', 'N° colectas', 'Estado', 'Observación'];
const ORIGEN_PLANILLA = 'Planilla proporción de plantas a kilos de semillas';
const ORIGEN_AUTOMATICO = 'Agregada automáticamente desde una colecta (sin meta)';

// <METAS> (generado por tools/generar_metas.py desde datos/Metas_kilos_por_especie.xlsx)
const METAS_INICIALES = [
  ["Lithraea caustica", "Litre", 43.402, ""],
  ["Schinus polygamus", "Huingan", 10.026, ""],
  ["Neltuma chilensis", "Algarrobo", 11.462, "Nombre corregido (en la planilla original dice «Prosopis chilensis»)"],
  ["Porlieria chilensis", "Guayacan", 38.95, ""],
  ["Vachellia caven", "Espino", 60.082, ""],
  ["Cryptocarya alba", "Peumo", 16.083, ""],
  ["Crinodendron patagua", "Patagua", 0.282, ""],
  ["Maytenus boaria", "Maiten", 1.226, ""],
  ["Sophora macrocarpa", "mayo", 4.457, ""],
  ["Schinus latifolius", "Molle", 0.81, ""],
  ["Melia azedarach", "Melia", 2.667, ""],
  ["Beilschmiedia miersii", "Belloto del norte", 32.0, ""],
  ["Beilschmiedia berteroana", "Belloto del sur", 32.0, ""],
  ["Persea lingue", "Lingue", 8.972, ""],
  ["Aristotelia chilensis", "Maqui", 0.114, ""],
  ["Luma apiculata", "Arrayan", 0.25, ""],
  ["Jubaea chilensis", "Palma Chilena", 17.231, ""],
  ["Kageneckia oblonga", "Bollen", 3.57, ""],
  ["Peumus boldus", "Boldo", 3.677, ""],
  ["Caesalpinia spinosa", "Tara", 1.935, ""],
  ["Cestrum parqui", "Palqui", 0.056, ""],
  ["Azara petiolaris", "Maquicillo", 0.024, ""],
  ["Guindilia trinervis", "Guindilla", 5.407, ""],
  ["Colliguaja odorifera", "Colliguay", 2.351, ""],
  ["Austrocedrus chilensis", "Cipres de la cordillera", 0.069, ""],
  ["Drimys winteri", "Canelo", 0.264, ""],
  ["Llagunoa glandulosa", "Atutemo", 1.55, ""],
  ["Azara serrata", "Corcolen/lilen", 0.045, ""],
  ["Araucaria araucana", "Araucaria", 8.166, ""],
  ["Nothofagus macrocarpa", "Roble de Santiago, roble blanco, roble, hualle, pellín,hualo", 0.253, ""],
  ["Muehlenbeckia hastulata", "Quilo", 0.125, ""],
  ["Senna candolleana", "Quebracho", 2.372, ""],
  ["Puya chilensis", "Puya", 0.045, ""],
  ["Sophora cassioides", "Pelu", 0.537, ""],
  ["Acer palmatum", "Acer Japónico", 0.18, ""],
  ["Adesmia argyrophylla", "Adesmia", 0.098, ""],
  ["Balsamocarpon brevifolium", "Algorrobilla", 0.774, ""],
  ["Aphyllocladus denticulatus", "Aphyllocladus denticulatus", 0.607, ""],
  ["Eriosyce aurata", "Asiento de suegra", 0.265, ""],
  ["Avellanita bustillosii", "Avellanita", 2.4, ""],
  ["Gevuina avellana", "Avellano", 7.577, ""],
  ["Brachychiton populneus", "Braquiquito", 0.625, ""],
  ["Cordia decandra", "Carbonillo", 5.627, ""],
  ["Geoffroea decorticans", "Chañar", 5.81, ""],
  ["Baccharis paniculata", "Chilca", 1.099, ""],
  ["Crataegus monogyna", "Crateus", 0.457, ""],
  ["Abatia parviflora", "Duraznillo", 2.715, ""],
  ["Quercus alba", "Encino", 5.333, ""],
  ["Kageneckia angustifolia", "Frangel", 0.026, ""],
  ["Gleditsia triacanthos", "Gleditsia", 0.966, ""],
  ["Proustia cuneifolia", "Huañil", 0.609, ""],
  ["Jacaranda mimosifolia", "Jacaranda", 0.232, ""],
  ["Liquidambar styraciflua", "Liquidambar", 1.165, ""],
  ["Myrcianthes coquimbensis", "Lucumillo", 6.17, ""],
  ["Flourensia thurifera", "Maravilla de Campo", 0.135, ""],
  ["Podanthus mitiqui", "Mitique", 0.191, ""],
  ["Schinus montanus", "Muchi", 0.222, ""],
  ["Citronella mucronata", "Naranjillo", 6.887, ""],
  ["Solanum crispum", "Natre", 0.318, ""],
  ["Escallonia rubra", "Ñipa", 0.15, ""],
  ["Vasconcellea chilensis", "palo gordo", 2.4, ""],
  ["Cistanthe longiscapa", "Pata de Guanaco", 0.032, ""],
  ["Pintoa chilensis", "Pintoa Chilensis", 0.279, ""],
  ["Platanus orientalis", "Platano Oriental", 1.008, ""],
  ["Quillaja saponaria", "Quillay", 3.85, ""],
  ["Trichocereus chiloensis", "Quisco", 0.48, ""],
  ["Pyrrhocactus confinis", "Quisquito", 0.141, ""],
  ["Baccharis linearis", "Romerillo", 0.08, ""],
  ["Retanilla trinervia", "Tebo", 0.49, ""],
  ["Monttea chilensis", "uvillo", 0.24, ""],
  ["Cercis siliquastrum", "Arbol de Judea", 0.139, ""],
  ["Ginkgo biloba", "Ginkgo", 11.085, ""],
];
const METAS_VERSION = '0e440ac86f';
// </METAS>

// Ejecutar a mano desde el editor (o el menú) para crear Metas y Dashboard ya.
function instalarDashboard() {
  _hoja();
  _hojaMetas();
  _metasAlDia();
  _asegurarDashboard(true);
}

// Vuelve a cargar las metas desde METAS_INICIALES (el documento) y agrega, sin
// meta, las especies ya colectadas que no están en él.
function actualizarMetas() {
  _recargarMetas();
  SpreadsheetApp.getActive().toast('Metas actualizadas desde el documento');
}

// Recarga las metas solo si cambiaron desde la última carga (METAS_VERSION la
// calcula tools/generar_metas.py a partir de su contenido). Se llama en cada
// sincronización: así, al pegar un script con metas nuevas, la hoja Metas se
// actualiza sola, sin depender de ejecutar nada a mano.
function _metasAlDia() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('metas_version') === METAS_VERSION) return;
  _recargarMetas();
}

function _recargarMetas() {
  _hoja();
  const sh = _hojaMetas();
  const max = sh.getMaxRows();
  sh.getRange(2, 1, max - 1, 4).clearContent();
  sh.getRange(2, 10, max - 1, 1).clearContent();
  _escribirMetasIniciales(sh);
  if (!sh.getProtections(SpreadsheetApp.ProtectionType.SHEET).length) {
    sh.protect().setDescription('Metas: vienen del documento, no se editan a mano').setWarningOnly(true);
  }
  _agregarEspeciesColectadas();
  PropertiesService.getScriptProperties().setProperty('metas_version', METAS_VERSION);
}

function reconstruirDashboard() {
  _asegurarDashboard(true);
  SpreadsheetApp.getActive().toast('Dashboard reconstruido');
}

// Menú en la planilla (solo funciona si el script está pegado dentro de ella).
function onOpen() {
  SpreadsheetApp.getUi().createMenu('Colecta de semillas')
    .addItem('Reconstruir dashboard', 'reconstruirDashboard')
    .addItem('Actualizar metas desde el documento', 'actualizarMetas')
    .addToUi();
}

// Letra de columna de un campo de la hoja Colectas (calculada desde COLUMNAS,
// así las fórmulas siguen apuntando bien si cambia el orden de las columnas).
function _L(campo) {
  let n = COLUMNAS.findIndex(function (c) { return c[1] === campo; }) + 1;
  let s = '';
  while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
  return s;
}

function _hojaMetas() {
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  let sh = ss.getSheetByName(HOJA_METAS);
  if (sh) return sh;
  sh = ss.insertSheet(HOJA_METAS);
  sh.getRange(1, 1, 1, COLUMNAS_METAS.length).setValues([COLUMNAS_METAS])
    .setFontWeight('bold').setWrap(true).setVerticalAlignment('middle');
  sh.setFrozenRows(1);
  _escribirMetasIniciales(sh);
  const cien = 'Colectas!' + _L('nombre_cientifico') + '2:' + _L('nombre_cientifico');
  const gramos = 'Colectas!' + _L('cantidad_gramos') + '2:' + _L('cantidad_gramos');
  sh.getRange('E2').setFormula('=ARRAYFORMULA(IF(A2:A="",,SUMIF(' + cien + ',A2:A,' + gramos + ')/1000))');
  sh.getRange('F2').setFormula('=ARRAYFORMULA(IF((A2:A="")+(C2:C=""),,IFERROR(E2:E/C2:C,)))');
  sh.getRange('G2').setFormula('=ARRAYFORMULA(IF((A2:A="")+(C2:C=""),,IF(C2:C>E2:E,C2:C-E2:E,0)))');
  sh.getRange('H2').setFormula('=ARRAYFORMULA(IF(A2:A="",,COUNTIF(' + cien + ',A2:A)))');
  sh.getRange('I2').setFormula('=ARRAYFORMULA(IF(A2:A="",,IF(C2:C="",IF(H2:H>0,"Sin meta (con colectas)","Sin meta"),' +
    'IF(E2:E>=C2:C,"Meta cumplida",IF(E2:E>0,"En curso","Sin colectas")))))');
  sh.getRange('C2:C').setNumberFormat('0.00');
  sh.getRange('E2:E').setNumberFormat('0.00');
  sh.getRange('G2:G').setNumberFormat('0.00');
  sh.getRange('F2:F').setNumberFormat('0%');
  sh.getRange('E1:I1').setBackground('#eef3e6').setNote('Columnas calculadas: no escribir aquí.');
  sh.getRange('A1').setNote('Las metas vienen del documento "proporción de plantas a kilos de semillas". ' +
    'No se editan aquí: si el documento cambia, se actualiza desde el menú Colecta de semillas → Actualizar metas.');
  // Aviso (no bloqueo) para quien intente escribir a mano.
  sh.protect().setDescription('Metas: vienen del documento, no se editan a mano').setWarningOnly(true);
  sh.setColumnWidth(1, 200); sh.setColumnWidth(2, 170); sh.setColumnWidth(4, 260); sh.setColumnWidth(9, 170); sh.setColumnWidth(10, 360);
  return sh;
}

function _escribirMetasIniciales(sh) {
  const n = METAS_INICIALES.length;
  sh.getRange(2, 1, n, 4).setValues(METAS_INICIALES.map(function (m) {
    return [m[0], m[1], m[2], m[2] === '' ? ORIGEN_AUTOMATICO : ORIGEN_PLANILLA];
  }));
  sh.getRange(2, 10, n, 1).setValues(METAS_INICIALES.map(function (m) { return [m[3]]; }));
}

// Especies que ya están en la hoja Colectas y no en Metas: se agregan sin meta.
function _agregarEspeciesColectadas() {
  const col = _hoja();
  const n = col.getLastRow();
  if (n < 2) return;
  const ic = COLUMNAS.findIndex(function (c) { return c[1] === 'nombre_cientifico'; }) + 1;
  col.getRange(2, ic, n - 1, 2).getValues().forEach(function (f) { _agregarEspecieAMetas(f[0], f[1]); });
}

// Agrega la especie a Metas, sin meta, si todavía no está (sin distinguir
// mayúsculas ni espacios de más).
function _agregarEspecieAMetas(cientifico, comun) {
  const nombre = String(cientifico || '').replace(/\s+/g, ' ').trim();
  if (!nombre) return;
  const sh = _hojaMetas();
  const valores = sh.getRange('A2:A').getValues();
  let ultima = 1;
  for (let i = 0; i < valores.length; i++) {
    const v = String(valores[i][0]).replace(/\s+/g, ' ').trim();
    if (!v) continue;
    ultima = i + 2;
    if (v.toLowerCase() === nombre.toLowerCase()) return;
  }
  sh.getRange(ultima + 1, 1, 1, 4).setValues([[nombre, comun || '', '', ORIGEN_AUTOMATICO]]);
}

function _asegurarDashboard(forzar) {
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  const props = PropertiesService.getScriptProperties();
  const existe = ss.getSheetByName(HOJA_DASH);
  if (existe && !forzar && props.getProperty('dashboard_version') === DASHBOARD_VERSION) return;
  _hoja();
  _hojaMetas();
  _construirDashboard(ss, existe || ss.insertSheet(HOJA_DASH, 0));
  props.setProperty('dashboard_version', DASHBOARD_VERSION);
}

function _construirDashboard(ss, sh) {
  sh.clear();
  sh.getCharts().forEach(function (g) { sh.removeChart(g); });
  const col = function (campo) { return 'Colectas!' + _L(campo) + '2:' + _L(campo); };
  const fecha = col('fecha'), reco = col('recolector'), faena = col('faena'), cien = col('nombre_cientifico');
  const comuna = col('comuna'), gramos = col('cantidad_gramos'), id = col('record_id'), sinc = col('_sincronizada');
  const F = _L('fecha'), Q = _L('cantidad_gramos');
  const nada = '"Sin datos todavía"';

  sh.getRange('A1').setValue('Dashboard · Colecta de semillas · Vivero Guayacanes').setFontSize(16).setFontWeight('bold');
  sh.getRange('A2').setFormula('="Se actualiza solo con cada sincronización. Última: "&IFERROR(INDEX(SORT(FILTER(' + sinc + ',' + sinc + '<>""),1,FALSE),1),"—")');
  sh.getRange('A2').setFontColor('#5f6b5a');

  // Indicadores
  const kpis = [
    ['Colectas', '=COUNTA(' + id + ')', '0'],
    ['Kilos colectados', '=SUM(' + gramos + ')/1000', '0.00'],
    ['Días de colecta', '=COUNTUNIQUE(' + fecha + ')', '0'],
    ['Jornadas persona-día', '=IFERROR(ROWS(UNIQUE(FILTER(' + fecha + '&"|"&' + reco + ',' + fecha + '<>""))),0)', '0'],
    ['Especies colectadas', '=COUNTUNIQUE(' + cien + ')', '0'],
    ['Comunas', '=COUNTUNIQUE(' + comuna + ')', '0'],
    ['Meta total (kg)', '=SUM(Metas!C2:C)', '0.00'],
    ['Avance de las metas', '=IFERROR(ARRAYFORMULA(SUMPRODUCT(IF(Metas!C2:C="",0,IF(Metas!E2:E>Metas!C2:C,Metas!C2:C,Metas!E2:E))))/SUM(Metas!C2:C),0)', '0%'],
  ];
  kpis.forEach(function (k, i) {
    sh.getRange(4, i + 1).setValue(k[0]).setFontColor('#5f6b5a').setWrap(true);
    sh.getRange(5, i + 1).setFormula(k[1]).setNumberFormat(k[2]).setFontSize(18).setFontWeight('bold').setFontColor('#2f4f1b');
  });
  sh.getRange('A6').setValue('Avance de las metas: kilos colectados de especies con meta (sin pasar de la meta de cada una) sobre la meta total.')
    .setFontColor('#5f6b5a').setFontStyle('italic');

  // Tablas (fila 28 en adelante, cada una en sus propias columnas para que al
  // crecer hacia abajo no se tapen entre sí).
  const tablas = [
    ['A28', 'Días de colecta por mes',
      '=IFERROR(ARRAYFORMULA(QUERY(UNIQUE({LEFT(' + fecha + ',7),' + fecha + '}),"select Col1, count(Col2) where Col1 <> \'\' group by Col1 order by Col1 label Col1 \'Mes\', count(Col2) \'Días de colecta\'",0)),' + nada + ')'],
    ['D28', 'Días por recolector',
      '=IFERROR(QUERY(UNIQUE({' + reco + ',' + fecha + '}),"select Col1, count(Col2) where Col1 <> \'\' group by Col1 order by count(Col2) desc label Col1 \'Recolector\', count(Col2) \'Días\'",0),' + nada + ')'],
    ['G28', 'Días por faena',
      '=IFERROR(QUERY(UNIQUE({' + faena + ',' + fecha + '}),"select Col1, count(Col2) where Col1 <> \'\' group by Col1 order by count(Col2) desc label Col1 \'Faena\', count(Col2) \'Días\'",0),' + nada + ')'],
    ['J28', 'Zonas: colectas por comuna',
      '=IFERROR(QUERY(Colectas!A2:' + Q + ',"select ' + _L('region') + ', ' + _L('provincia') + ', ' + _L('comuna') + ', count(' + F + '), sum(' + Q + ')/1000 where ' + F + ' <> \'\' group by ' + _L('region') + ', ' + _L('provincia') + ', ' + _L('comuna') + ' order by count(' + F + ') desc label ' + _L('region') + ' \'Región\', ' + _L('provincia') + ' \'Provincia\', ' + _L('comuna') + ' \'Comuna\', count(' + F + ') \'Colectas\', sum(' + Q + ')/1000 \'Kilos\'",0),' + nada + ')'],
    ['P28', 'Zonas: colectas por cuenca',
      '=IFERROR(QUERY(Colectas!A2:' + Q + ',"select ' + _L('cuenca') + ', count(' + F + '), sum(' + Q + ')/1000 where ' + F + ' <> \'\' group by ' + _L('cuenca') + ' order by count(' + F + ') desc label ' + _L('cuenca') + ' \'Cuenca\', count(' + F + ') \'Colectas\', sum(' + Q + ')/1000 \'Kilos\'",0),' + nada + ')'],
    ['T28', 'Avance de metas por especie (metas según el documento de proporción de plantas a kilos)',
      '=IFERROR(QUERY(Metas!A2:J,"select A, B, C, E, F, G, I where A <> \'\' order by E desc, C desc label A \'Nombre científico\', B \'Nombre común\', C \'Meta (kg)\', E \'Colectado (kg)\', F \'Avance\', G \'Falta (kg)\', I \'Estado\'",0),' + nada + ')'],
  ];
  tablas.forEach(function (t) {
    const celda = sh.getRange(t[0]);
    celda.setValue(t[1]).setFontWeight('bold').setFontColor('#2f4f1b');
    celda.offset(1, 0).setFormula(t[2]);
  });
  sh.getRange('29:29').setFontWeight('bold').setBackground('#eef3e6');
  ['N', 'R', 'V', 'W', 'Y'].forEach(function (c) { sh.getRange(c + '30:' + c).setNumberFormat('0.00'); });
  sh.getRange('X30:X').setNumberFormat('0%');
  sh.setColumnWidth(4, 220); sh.setColumnWidth(7, 160); sh.setColumnWidth(12, 150); sh.setColumnWidth(16, 300); sh.setColumnWidth(20, 190); sh.setColumnWidth(26, 170);

  // Gráficos (filas 7 a 26).
  sh.insertChart(sh.newChart().setChartType(Charts.ChartType.COLUMN)
    .addRange(sh.getRange('A29:B60')).setNumHeaders(1)
    .setOption('title', 'Días de colecta por mes').setOption('legend', { position: 'none' })
    .setOption('colors', ['#4d7a2a']).setOption('width', 520).setOption('height', 360)
    .setPosition(8, 1, 0, 0).build());
  const colectas = ss.getSheetByName(HOJA);
  sh.insertChart(sh.newChart().setChartType(Charts.ChartType.SCATTER)
    .addRange(colectas.getRange(_L('utm_este') + '1:' + _L('utm_norte'))).setNumHeaders(1)
    .setOption('title', 'Dónde se colecta (UTM 19S: Este y Norte, en metros)')
    .setOption('legend', { position: 'none' }).setOption('colors', ['#2f4f1b']).setOption('pointSize', 6)
    .setOption('hAxis', { title: 'Este (m)', format: '#' }).setOption('vAxis', { title: 'Norte (m)', format: '#' })
    .setOption('width', 520).setOption('height', 360)
    .setPosition(8, 7, 0, 0).build());
}

// ---------- Utilidades ----------

function _fechaHora(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return isNaN(d) ? String(iso) : Utilities.formatDate(d, 'America/Santiago', 'yyyy-MM-dd HH:mm');
}

function _json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
