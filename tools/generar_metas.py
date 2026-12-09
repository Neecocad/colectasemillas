"""Copia las metas de kilos por especie al script de Google (apps-script/Codigo.gs).

Uso (desde la raíz del repositorio):
    python3 tools/generar_metas.py

Lee la hoja "Resumen" de datos/Metas_kilos_por_especie.xlsx (nombre común,
nombre científico, total kilos a colectar) y reescribe el bloque METAS_INICIALES
de Codigo.gs, entre las marcas // <METAS> y // </METAS>.

Esas metas solo se usan la PRIMERA vez, para crear la hoja "Metas" de la
planilla BD_Colectasemillas. Después la hoja Metas es la que manda y se edita
directamente en Google Sheets; volver a correr esto no la cambia.

Marca en la columna de observación los casos a revisar: nombres científicos
repetidos, "sin identificar", y especies que no están en el catálogo de la app
(no se pueden elegir al registrar una colecta).
"""
import json
import os
import re
from collections import Counter

import openpyxl

RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ORIGEN = os.path.join(RAIZ, 'datos', 'Metas_kilos_por_especie.xlsx')
CATALOGO = os.path.join(RAIZ, 'js', 'catalogos-datos.js')
SCRIPT = os.path.join(RAIZ, 'apps-script', 'Codigo.gs')


def limpio(v):
    return ' '.join(str(v).split()) if v is not None else ''


def main():
    wb = openpyxl.load_workbook(ORIGEN, data_only=True)
    hoja = next(ws for ws in wb.worksheets if ws.title.strip().lower() == 'resumen')
    filas = []
    for r in hoja.iter_rows(min_row=2, values_only=True):
        comun, cientifico, kilos = (limpio(r[0]), limpio(r[1]), r[2])
        if not cientifico and not comun:
            continue
        filas.append([cientifico, comun, round(float(kilos), 3) if isinstance(kilos, (int, float)) else ''])

    catalogo = {c.lower() for c in re.findall(r'\["([^"]+)", "[^"]+"\]', open(CATALOGO, encoding='utf-8').read())}
    repetidos = Counter(f[0].lower() for f in filas)
    for f in filas:
        obs = []
        clave = f[0].lower()
        if clave == 'sin identificar':
            obs.append('Sin nombre científico: no se puede cruzar con las colectas')
        elif repetidos[clave] > 1:
            otros = [g[1] for g in filas if g[0].lower() == clave and g is not f]
            obs.append(f'Nombre científico repetido (también «{", ".join(otros)}»): revisar')
        elif clave not in catalogo:
            obs.append('No está en el catálogo de la app: no se puede registrar todavía')
        f.append('; '.join(obs))

    bloque = '// <METAS> (generado por tools/generar_metas.py desde datos/Metas_kilos_por_especie.xlsx)\n'
    bloque += 'const METAS_INICIALES = [\n'
    bloque += ''.join('  ' + json.dumps(f, ensure_ascii=False) + ',\n' for f in filas)
    bloque += '];\n// </METAS>'

    script = open(SCRIPT, encoding='utf-8').read()
    nuevo, n = re.subn(r'// <METAS>.*?// </METAS>', lambda _: bloque, script, flags=re.S)
    if n != 1:
        raise SystemExit('No encontré las marcas // <METAS> y // </METAS> en Codigo.gs')
    open(SCRIPT, 'w', encoding='utf-8').write(nuevo)
    print(f'{len(filas)} metas, {sum(1 for f in filas if f[3])} con observación -> apps-script/Codigo.gs')


if __name__ == '__main__':
    main()
