// Ubica un punto GPS en su cuenca y comuna, sin internet, con los polígonos del
// mapa de cuencas (js/cuencas-poligonos.json, generado desde el KMZ por
// tools/generar_cuencas.py). El archivo se guarda en el celular con el resto de
// la app (service worker), así que funciona en terreno sin señal.
//
// Cómo decide: revisa en qué polígono "cuenca × comuna" cae el punto. Si no cae
// en ninguno (p. ej. en una rendija que deja la simplificación de los límites),
// toma el más cercano si está a menos de DISTANCIA_MAX_M metros. Si está más
// lejos (mar, islas, fuera del mapa), devuelve null y el formulario deja elegir
// a mano.
import { CUENCAS, TERRITORIO } from './catalog.js';
import { normalizar } from './combobox.js';

export const DISTANCIA_MAX_M = 200;

let cargando = null;

// Carga y decodifica los polígonos una sola vez.
export function cargar() {
  if (!cargando) {
    cargando = fetch('js/cuencas-poligonos.json')
      .then((r) => { if (!r.ok) throw new Error('No se pudo leer el mapa de cuencas'); return r.json(); })
      .then(decodificar)
      .catch((err) => { cargando = null; throw err; });
  }
  return cargando;
}

function decodificar(j) {
  const e = j.escala;
  return j.zonas.map(([cod, region, provincia, comuna, caja, poligonos]) => ({
    cod, region, provincia, comuna,
    caja: caja.map((v) => v / e),
    poligonos: poligonos.map((anillos) => anillos.map((plano) => {
      const pts = [];
      let x = 0, y = 0;
      for (let i = 0; i < plano.length; i += 2) {
        x += plano[i]; y += plano[i + 1];
        pts.push([x / e, y / e]);
      }
      return pts;
    })),
  }));
}

// Nombre de la cuenca tal como está en la lista de la app, por su código ("057" -> "Rio Maipo (057)").
const CUENCA_POR_CODIGO = new Map(CUENCAS.map((c) => [(c.match(/\((\d+)\)\s*$/) || [])[1], c]));

// Región, provincia y comuna escritas igual que en la lista de la app.
const TERRITORIO_POR_COMUNA = new Map();
for (const [region, provincias] of Object.entries(TERRITORIO)) {
  for (const [provincia, comunas] of Object.entries(provincias)) {
    for (const comuna of comunas) TERRITORIO_POR_COMUNA.set(normalizar(comuna), { region, provincia, comuna });
  }
}

// ¿Está (x, y) dentro del anillo? (rayo horizontal)
function dentro(x, y, anillo) {
  let c = false;
  for (let i = 0, j = anillo.length - 1; i < anillo.length; j = i++) {
    const [xi, yi] = anillo[i], [xj, yj] = anillo[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

function enPoligono(x, y, anillos) {
  return dentro(x, y, anillos[0]) && !anillos.slice(1).some((h) => dentro(x, y, h));
}

// Distancia en metros del punto al borde del anillo (aproximación plana, suficiente a 200 m).
function distanciaM(lon, lat, anillo) {
  const kx = 111320 * Math.cos((lat * Math.PI) / 180), ky = 110540;
  let min = Infinity;
  for (let i = 0, j = anillo.length - 1; i < anillo.length; j = i++) {
    const ax = (anillo[j][0] - lon) * kx, ay = (anillo[j][1] - lat) * ky;
    const bx = (anillo[i][0] - lon) * kx, by = (anillo[i][1] - lat) * ky;
    const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
    const t = L ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L)) : 0;
    min = Math.min(min, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return min;
}

function resultado(z, modo, distancia = 0) {
  const t = TERRITORIO_POR_COMUNA.get(normalizar(z.comuna)) || { region: z.region, provincia: z.provincia, comuna: z.comuna };
  return { cuenca: CUENCA_POR_CODIGO.get(z.cod) || z.cod, ...t, modo, distancia: Math.round(distancia) };
}

// Devuelve { cuenca, region, provincia, comuna, modo: 'dentro'|'cercano', distancia } o null.
export async function ubicar(lat, lon) {
  const zonas = await cargar();
  for (const z of zonas) {
    const [x0, y0, x1, y1] = z.caja;
    if (lon < x0 || lon > x1 || lat < y0 || lat > y1) continue;
    if (z.poligonos.some((a) => enPoligono(lon, lat, a))) return resultado(z, 'dentro');
  }
  const margen = (DISTANCIA_MAX_M * 1.5) / 111000;
  let mejor = null, dmin = Infinity;
  for (const z of zonas) {
    const [x0, y0, x1, y1] = z.caja;
    if (lon < x0 - margen || lon > x1 + margen || lat < y0 - margen || lat > y1 + margen) continue;
    for (const anillos of z.poligonos) {
      const d = distanciaM(lon, lat, anillos[0]);
      if (d < dmin) { dmin = d; mejor = z; }
    }
  }
  return mejor && dmin <= DISTANCIA_MAX_M ? resultado(mejor, 'cercano', dmin) : null;
}
