"""Genera js/catalogos-datos.js a partir de las planillas de la carpeta datos/.

Uso (desde la raíz del repositorio):
    python3 tools/generar_catalogos.py

Lee:
  - datos/Modificaciones_ficha_colecta-listas_desplegables.xlsx
      columnas "Nombre común" + "Nombre científico" -> pares de especies
      columna "Cuenca" -> cuencas
      (las columnas se buscan por su título en la fila 1, así que pueden cambiar
      de posición; p. ej. al agregar la columna "Nombre anterior")
  - datos/Metas_kilos_por_especie.xlsx (hoja Resumen): toda especie con meta que
      no esté en la planilla de listas se agrega a la app con su nombre común de
      las metas, para que siempre se pueda registrar.
  - datos/Regiones_provincias_comunas.xlsx
      columnas A/B/C desde la fila 7 -> región, provincia, comuna
  - js/cuencas-poligonos.json (de tools/generar_cuencas.py): las comunas del
      mapa de cuencas que no estén en la planilla anterior se agregan (p. ej.
      Antofagasta y Taltal, o comunas del Maule por donde pasan las cuencas).

El resto de los catálogos (faena, hábito, estado, momento, etc.) son listas
cortas y viven escritas a mano en js/catalog.js.

Si cambia alguna planilla, se reemplaza el archivo en datos/, se vuelve a correr
este script y se suben CACHE en sw.js y VERSION en js/app.js.
"""
import json
import os
import sys

import openpyxl

RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FICHA = os.path.join(RAIZ, 'datos', 'Modificaciones_ficha_colecta-listas_desplegables.xlsx')
TERRITORIO = os.path.join(RAIZ, 'datos', 'Regiones_provincias_comunas.xlsx')
METAS = os.path.join(RAIZ, 'datos', 'Metas_kilos_por_especie.xlsx')
POLIGONOS = os.path.join(RAIZ, 'js', 'cuencas-poligonos.json')
# Orden de norte a sur, para mostrar las regiones en la lista.
ORDEN_REGIONES = ['Arica y Parinacota', 'Tarapacá', 'Antofagasta', 'Atacama', 'Coquimbo', 'Valparaíso',
                  'Metropolitana de Santiago', "Libertador General Bernardo O'Higgins", 'Maule', 'Ñuble', 'Biobío']
CORRECCIONES = os.path.join(RAIZ, 'datos', 'correcciones_especies.json')
SALIDA = os.path.join(RAIZ, 'js', 'catalogos-datos.js')


def limpio(v):
    # Normaliza espacios repetidos y bordes ("Rio Elqui  (043)" -> "Rio Elqui (043)").
    return ' '.join(str(v).split()) if v is not None else ''


def cientifico_limpio(v):
    # Además quita un punto final suelto ("Trichocereus coquimbanus." -> sin punto).
    return limpio(v).rstrip('.').strip()


def columna(ws, *inicios):
    # Número de columna cuyo título (fila 1) empieza con alguno de los textos dados.
    for c in range(1, ws.max_column + 1):
        t = limpio(ws.cell(1, c).value).lower()
        if any(t.startswith(i) for i in inicios):
            return c
    sys.exit(f'No encontré la columna {inicios[0]!r} en la fila 1 de la planilla de listas')


def especies(ws):
    # Nombres científicos actualizados (p. ej. Prosopis chilensis -> Neltuma chilensis).
    renombrar = json.load(open(CORRECCIONES, encoding='utf-8')).get('renombrar', {})
    c_comun, c_cient = columna(ws, 'nombre común', 'nombre comun'), columna(ws, 'nombre cient')
    pares = {}  # científico -> nombre común
    for fila in range(2, ws.max_row + 1):
        comun = limpio(ws.cell(fila, c_comun).value)
        cientifico = cientifico_limpio(ws.cell(fila, c_cient).value)
        cientifico = renombrar.get(cientifico, cientifico)
        if not comun and not cientifico:
            continue
        if not comun or not cientifico:
            sys.exit(f'Fila {fila}: especie incompleta (común={comun!r}, científico={cientifico!r})')
        if cientifico in pares:
            # Misma especie dos veces (p. ej. tras un cambio de nombre): una sola
            # fila, con los nombres comunes de ambas.
            if comun.lower() not in pares[cientifico].lower():
                pares[cientifico] += ', ' + comun
            print(f'  aviso: fila {fila}: {cientifico} estaba repetido; se unieron sus nombres comunes')
            continue
        pares[cientifico] = comun

    # Especies con meta que faltan en la planilla de listas.
    metas = next(w for w in openpyxl.load_workbook(METAS, data_only=True).worksheets
                 if w.title.strip().lower() == 'resumen')
    en_app = {c.lower() for c in pares}
    for r in metas.iter_rows(min_row=2, values_only=True):
        comun, cientifico = limpio(r[0]), cientifico_limpio(r[1])
        cientifico = renombrar.get(cientifico, cientifico)
        if cientifico and cientifico.lower() not in en_app and cientifico.lower() != 'sin identificar':
            pares[cientifico] = comun or cientifico
            en_app.add(cientifico.lower())
            print(f'  agregada desde las metas: {cientifico} ({comun})')
    return sorted(([c, n] for c, n in pares.items()), key=lambda p: p[0].lower())


def cuencas(ws):
    c = columna(ws, 'cuenca')
    return [limpio(ws.cell(f, c).value) for f in range(2, ws.max_row + 1) if ws.cell(f, c).value]


def territorio(ws):
    arbol = {}
    for fila in range(7, ws.max_row + 1):
        region, provincia, comuna = (limpio(ws.cell(fila, c).value) for c in (1, 2, 3))
        if not region:
            continue
        arbol.setdefault(region, {}).setdefault(provincia, []).append(comuna)
    # Comunas del mapa de cuencas que no están en la planilla.
    if os.path.exists(POLIGONOS):
        for z in json.load(open(POLIGONOS, encoding='utf-8'))['zonas']:
            region, provincia, comuna = z[1], z[2], z[3]
            lista = arbol.setdefault(region, {}).setdefault(provincia, [])
            if comuna not in lista:
                lista.append(comuna)
                print(f'  comuna agregada desde el mapa de cuencas: {comuna} ({provincia}, {region})')
    for provincias in arbol.values():
        for p in provincias:
            provincias[p].sort()
        for p in sorted(provincias):
            provincias[p] = provincias.pop(p)
    orden = {r: i for i, r in enumerate(ORDEN_REGIONES)}
    return dict(sorted(arbol.items(), key=lambda kv: orden.get(kv[0], 99)))


def lineas(items):
    return ''.join('  ' + json.dumps(i, ensure_ascii=False) + ',\n' for i in items)


def main():
    ficha = openpyxl.load_workbook(FICHA).worksheets[0]
    terr = openpyxl.load_workbook(TERRITORIO).worksheets[0]
    datos = {
        'ESPECIES': especies(ficha),
        'CUENCAS': cuencas(ficha),
        'TERRITORIO': territorio(terr),
    }
    with open(SALIDA, 'w', encoding='utf-8') as f:
        f.write('// ARCHIVO GENERADO por tools/generar_catalogos.py — no editar a mano.\n')
        f.write('// Fuente: planillas de la carpeta datos/.\n\n')
        f.write('// [nombre científico, nombre común], ordenado por nombre científico.\n')
        f.write('export const ESPECIES = [\n' + lineas(datos['ESPECIES']) + '];\n\n')
        f.write('export const CUENCAS = [\n' + lineas(datos['CUENCAS']) + '];\n\n')
        f.write('// { región: { provincia: [comunas] } }: regiones de norte a sur, provincias y comunas en orden alfabético.\n')
        f.write('export const TERRITORIO = ' + json.dumps(datos['TERRITORIO'], ensure_ascii=False, indent=1) + ';\n')
    print(f"{len(datos['ESPECIES'])} especies, {len(datos['CUENCAS'])} cuencas, "
          f"{len(datos['TERRITORIO'])} regiones -> {os.path.relpath(SALIDA, RAIZ)}")


if __name__ == '__main__':
    main()
