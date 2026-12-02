# Carregamento do sistema a partir do vídeo "carregamento.mp4" gerado no Veo (pedido do usuário, 02/12/2026):
# o logo do Horizon se desfaz em fumaça e a fumaça forma um anel segmentado de carregamento. Guardado para
# usar depois (componente frontend/src/components/Carregamento.jsx, ainda sem uso nas telas).
# Este script gera a ABERTURA (logo → fumaça → anel) em quadros; o laço depois dela é o anel DESENHADO pelo
# componente (geometria e cores medidas no fim do vídeo, gravadas no quadros.json). Etapas:
#   1. pula o começo (tela preta + logo parado) e usa até o último quadro (anel limpo, sem fumaça);
#   2. recorte pela distância à cor do fundo DE CADA QUADRO (o fundo vai de cinza-claro a verde no meio do
#      vídeo — uma cor só por quadro, mediana das bordas), alfa suave (fumaça semitransparente) e
#      desmistura da cor (cor = (pixel − (1 − alfa)·fundo) / alfa) e o verde que sobrar é tirado;
#   3. palco = largura toda × a altura do logo, bordas esmaecidas (a fumaça some sem corte reto);
#   4. guarda 1 de cada PASSO quadros, reduzidos, em atlas .webp + quadros.json (com o anel no palco).
# Uso: python scripts/video-carregamento.py "<carregamento.mp4>" src/assets/carregamento
import json, os, sys
import cv2
import numpy as np
from PIL import Image

VIDEO, SAIDA = sys.argv[1], sys.argv[2]
INICIO = 28                  # logo já sobre o cinza, pouco antes da fumaça começar
PASSO = 2
PALCO = (0, 190, 720, 1090)  # x0, y0, x1, y1 (o logo vai de y 198 a 1084 e ocupa a largura toda)
LARGURA = 256                # px guardados (o componente amplia/reduz)
DIST_FUNDO, DIST_OBJETO = 14, 58   # distância à cor do fundo: ≤ 14 é fundo; ≥ 58 é logo/anel
BORDA = 40                   # esmaecimento nas bordas do palco (px do vídeo)
ATLAS_COLS, ATLAS_LINS = 6, 4
# anel no fim do vídeo (medido no último quadro, px do vídeo): centro, raios, cores e o arco roxo
ANEL = {'cx': 368.5, 'cy': 587.7, 'r_int': 223.8, 'r_ext': 304.5,
        'azul': [73, 148, 205], 'roxo': [76, 68, 140], 'roxo_de': 174, 'roxo_ate': 286, 'graus_por_s': 150}

os.makedirs(SAIDA, exist_ok=True)
for f in os.listdir(SAIDA):
    if f.startswith('atlas-') or f == 'quadros.json':
        os.remove(os.path.join(SAIDA, f))

cap = cv2.VideoCapture(VIDEO)
fps = cap.get(cv2.CAP_PROP_FPS) or 24
quadros = []
while True:
    ok, f = cap.read()
    if not ok:
        break
    quadros.append(f)
quadros = quadros[INICIO:]
H, W = quadros[0].shape[:2]
x0, y0, x1, y1 = PALCO
pw, ph = x1 - x0, y1 - y0
esc = LARGURA / pw
lw, lh = LARGURA, round(ph * esc)
print('quadros', len(quadros), '| palco', pw, 'x', ph, '->', lw, 'x', lh)

# esmaecimento das bordas do palco
yy, xx = np.mgrid[0:ph, 0:pw].astype(np.float32)
borda = np.minimum.reduce([xx / BORDA, (pw - 1 - xx) / BORDA, yy / BORDA, (ph - 1 - yy) / BORDA]).clip(0, 1)
borda = borda * borda * (3 - 2 * borda)

def fundo(f):
    b = np.concatenate([f[:8].reshape(-1, 3), f[-8:].reshape(-1, 3), f[:, :8].reshape(-1, 3), f[:, -8:].reshape(-1, 3)])
    return np.median(b.astype(np.float32), axis=0)

def recorte(f):
    B = fundo(f)
    p = f[y0:y1, x0:x1].astype(np.float32)
    d = np.linalg.norm(p - B, axis=2)
    a = np.clip((d - DIST_FUNDO) / (DIST_OBJETO - DIST_FUNDO), 0, 1) * borda
    ae = np.maximum(a, 1e-3)[..., None]
    c = np.clip((p - (1 - a[..., None]) * B) / ae, 0, 255)
    c[..., 1] = np.minimum(c[..., 1], np.maximum(c[..., 0], c[..., 2]))   # sem verde (logo/fumaça/anel não têm)
    c = np.where(a[..., None] > 0.02, c, 0)
    rgba = np.dstack([cv2.cvtColor(c.astype(np.uint8), cv2.COLOR_BGR2RGB), (a * 255).astype(np.uint8)])
    # redução com cor pré-multiplicada (sem halo escuro na borda da fumaça)
    pm = rgba.astype(np.float32)
    pm[..., :3] *= pm[..., 3:4] / 255
    pm = cv2.resize(pm, (lw, lh), interpolation=cv2.INTER_AREA)
    al = pm[..., 3:4]
    pm[..., :3] = np.where(al > 0, pm[..., :3] * 255 / np.maximum(al, 1e-3), 0)
    return np.clip(pm, 0, 255).astype(np.uint8)

usados = list(range(0, len(quadros), PASSO))
if usados[-1] != len(quadros) - 1:
    usados.append(len(quadros) - 1)
por_atlas = ATLAS_COLS * ATLAS_LINS
lista = []
for a in range(0, len(usados), por_atlas):
    grupo = usados[a:a + por_atlas]
    lin = (len(grupo) + ATLAS_COLS - 1) // ATLAS_COLS
    atlas = np.zeros((lin * lh, ATLAS_COLS * lw, 4), np.uint8)
    for j, i in enumerate(grupo):
        r, c = divmod(j, ATLAS_COLS)
        atlas[r * lh:(r + 1) * lh, c * lw:(c + 1) * lw] = recorte(quadros[i])
        lista.append({'atlas': a // por_atlas, 'x': c * lw, 'y': r * lh})
    Image.fromarray(atlas, 'RGBA').save(os.path.join(SAIDA, f'atlas-{a // por_atlas:02d}.webp'), quality=90, alpha_quality=92, method=6)

indice = {
    'palco': {'w': lw, 'h': lh},
    'quadros_por_segundo': fps / PASSO,
    'quadros': lista,
    'atlas': (len(usados) + por_atlas - 1) // por_atlas,
    # anel em frações da LARGURA do palco (cx, raios) e da ALTURA (cy)
    'anel': {
        'cx': round((ANEL['cx'] - x0) / pw, 4), 'cy': round((ANEL['cy'] - y0) / ph, 4),
        'r_int': round(ANEL['r_int'] / pw, 4), 'r_ext': round(ANEL['r_ext'] / pw, 4),
        'azul': ANEL['azul'], 'roxo': ANEL['roxo'],
        'roxo_de': ANEL['roxo_de'], 'roxo_ate': ANEL['roxo_ate'], 'graus_por_s': ANEL['graus_por_s'],
    },
}
json.dump(indice, open(os.path.join(SAIDA, 'quadros.json'), 'w', encoding='utf-8'), ensure_ascii=False)
tot = sum(os.path.getsize(os.path.join(SAIDA, f)) for f in os.listdir(SAIDA))
print('quadros guardados', len(usados), '| atlas', indice['atlas'], '|', tot // 1024, 'KB')
