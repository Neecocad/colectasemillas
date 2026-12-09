"""Genera js/cuencas-poligonos.json desde el KMZ de cuencas y comunas.

Uso (desde la raíz del repositorio):
    python3 tools/generar_cuencas.py

Lee datos/Cuencas_y_Comunas_Colecta_Semilla.kmz: un polígono por cada trozo
"cuenca × comuna", con COD_CUEN, NOM_CUEN, REGION, PROVINCIA y COMUNA en su
ficha. La app usa el resultado para saber, sin internet, en qué cuenca y comuna
cae el punto GPS de una colecta.

Para que pese poco en el celular:
  - simplifica los contornos (Douglas-Peucker) con TOLERANCIA_M metros;
  - guarda las coordenadas como enteros en diez milésimas de grado (~11 m),
    cada punto como diferencia con el anterior (números cortos).
La simplificación deja rendijas o solapes de algunos metros en los límites; la
app las cubre tomando el polígono más cercano si el punto queda a menos de
200 m de uno.

Después de correrlo, correr también tools/generar_catalogos.py (agrega a la
lista de la app las comunas del KMZ que no estén) y subir CACHE / VERSION.
"""
import json
import math
import os
import re
import sys
import zipfile
import xml.etree.ElementTree as ET

RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
KMZ = os.path.join(RAIZ, 'datos', 'Cuencas_y_Comunas_Colecta_Semilla.kmz')
SALIDA = os.path.join(RAIZ, 'js', 'cuencas-poligonos.json')
TOLERANCIA_M = 25
ESCALA = 10000  # 1e-4 grados
NS = {'k': 'http://www.opengis.net/kml/2.2'}


def atributo(pm, campo):
    d = pm.findtext('k:description', '', NS) or ''
    m = re.search(r'<td>' + campo + r'</td>\s*<td>(.*?)</td>', d, re.S)
    return ' '.join(m.group(1).split()) if m else ''


def coords(el):
    return [tuple(map(float, t.split(',')[:2])) for t in el.text.split()]


def dp_abierto(pts, tol):
    if len(pts) < 3:
        return pts
    keep = [False] * len(pts)
    keep[0] = keep[-1] = True
    pila = [(0, len(pts) - 1)]
    while pila:
        a, b = pila.pop()
        ax, ay = pts[a]
        bx, by = pts[b]
        dx, dy = bx - ax, by - ay
        largo = math.hypot(dx, dy) or 1e-12
        imax, dmax = -1, 0.0
        for i in range(a + 1, b):
            px, py = pts[i]
            d = abs(dy * px - dx * py + bx * ay - by * ax) / largo
            if d > dmax:
                dmax, imax = d, i
        if dmax > tol:
            keep[imax] = True
            pila += [(a, imax), (imax, b)]
    return [p for p, k in zip(pts, keep) if k]


def simplificar_anillo(pts, tol):
    # Un anillo cerrado (primer punto = último) se parte en dos mitades.
    if len(pts) > 4 and pts[0] == pts[-1]:
        m = len(pts) // 2
        r = dp_abierto(pts[:m + 1], tol)[:-1] + dp_abierto(pts[m:], tol)
    else:
        r = dp_abierto(pts, tol)
    return r


def codificar(anillo):
    enteros = [(round(x * ESCALA), round(y * ESCALA)) for x, y in anillo]
    plano, px, py = [], 0, 0
    for x, y in enteros:
        if (x, y) == (px, py) and plano:
            continue  # punto repetido tras redondear
        plano += [x - px, y - py]
        px, py = x, y
    return plano


def main():
    kml = None
    with zipfile.ZipFile(KMZ) as z:
        for info in z.infolist():
            if info.filename.lower().endswith('.kml'):
                kml = z.read(info)
                break
    if kml is None:
        sys.exit('El KMZ no trae un archivo .kml')
    raiz = ET.fromstring(kml)
    tol = TOLERANCIA_M / 111000  # metros -> grados (aprox.)
    zonas, puntos = [], 0
    for pm in raiz.findall('.//k:Placemark', NS):
        cod = atributo(pm, 'COD_CUEN')
        datos = [atributo(pm, c) for c in ('REGION', 'PROVINCIA', 'COMUNA')]
        poligonos, xs, ys = [], [], []
        for poly in pm.iter('{http://www.opengis.net/kml/2.2}Polygon'):
            ext = poly.find('k:outerBoundaryIs/k:LinearRing/k:coordinates', NS)
            anillos = [simplificar_anillo(coords(ext), tol)]
            for hueco in poly.findall('k:innerBoundaryIs/k:LinearRing/k:coordinates', NS):
                anillos.append(simplificar_anillo(coords(hueco), tol))
            if len(anillos[0]) < 4:
                continue  # islote más chico que la tolerancia
            anillos = [a for a in anillos if len(a) >= 4]
            for x, y in anillos[0]:
                xs.append(x)
                ys.append(y)
            puntos += sum(len(a) for a in anillos)
            poligonos.append([codificar(a) for a in anillos])
        if poligonos:
            caja = [round(min(xs) * ESCALA), round(min(ys) * ESCALA), round(max(xs) * ESCALA), round(max(ys) * ESCALA)]
            zonas.append([cod] + datos + [caja, poligonos])
    salida = {
        '_explicacion': 'Generado por tools/generar_cuencas.py desde datos/Cuencas_y_Comunas_Colecta_Semilla.kmz. '
                        'zonas: [código cuenca, región, provincia, comuna, caja [minX,minY,maxX,maxY], polígonos]. '
                        'Coordenadas en diezmilésimas de grado (lon, lat), cada punto como diferencia con el anterior.',
        'escala': ESCALA,
        'zonas': zonas,
    }
    with open(SALIDA, 'w', encoding='utf-8') as f:
        json.dump(salida, f, ensure_ascii=False, separators=(',', ':'))
    print(f'{len(zonas)} zonas, {puntos} puntos, {os.path.getsize(SALIDA) / 1024:.0f} KB -> {os.path.relpath(SALIDA, RAIZ)}')


if __name__ == '__main__':
    main()
