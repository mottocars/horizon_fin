# Engenheiro vivo da capa (Dashboards › Obra 360º) a partir de um vídeo gerado no Veo sobre FUNDO VERDE
# (pedido do usuário, 01/12/2026): o engenheiro pega a planta, abre, aponta, enrola de novo. Na tela o
# vídeo AVANÇA conforme o mouse se mexe (PersonagemVideo.jsx). Etapas:
#   1. pula a abertura (o Veo começa na imagem de entrada, sobre azul, e faz a transição para o verde);
#   2. recorte pelo verde: alfa suave pela "verdura" g − max(r, b) (o fundo tem ~115; o engenheiro não
#      tem verde), furinhos dentro do personagem fechados, só os pedaços grandes ficam (nada solto);
#   3. DESMISTURA a cor da borda com o fundo conhecido (placa verde = mediana dos quadros onde é fundo):
#      cor = (pixel − (1 − alfa)·fundo) / alfa — sem franja verde —, e o verde que sobrar é tirado
#      (g ≤ max(r, b): o personagem não tem verde);
#   4. recorta o palco (a caixa do personagem em todos os quadros), guarda 1 de cada PASSO quadros em
#      atlas .webp + quadros.json, e a imagem estática (o quadro de descanso: o último, de frente).
# Uso: python scripts/video-engenheiro-capa.py "<video.mp4>" src/assets/dashboards/engenheiro-obras-video
import json, os, sys
import cv2
import numpy as np
from PIL import Image
from scipy import ndimage

VIDEO, SAIDA = sys.argv[1], sys.argv[2]
INICIO = 64        # 1º quadro com o fundo 100% verde (antes: imagem de entrada + transição)
PASSO = 2          # guarda 1 de cada 2 quadros (o player mistura os vizinhos)
VERDE_FUNDO, VERDE_PERSONAGEM = 80, 30   # verdura: ≥ 80 é fundo; ≤ 30 é personagem
ATLAS_COLS, ATLAS_LINS = 3, 3
MARGEM = 6

os.makedirs(SAIDA, exist_ok=True)
for f in os.listdir(SAIDA):
    if f.startswith('atlas-') or f in ('quadros.json', 'estatica.webp', 'engenheiro.webm', 'video.json'):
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
print('quadros', len(quadros), W, 'x', H)

def verdura(f):
    f = f.astype(np.float32)
    return f[..., 1] - np.maximum(f[..., 0], f[..., 2])

# placa do fundo (verde) para desmisturar a borda: mediana onde é fundo; atrás do personagem, preenchida
amostra = quadros[::4]
fundo_px = np.stack([verdura(f) >= VERDE_FUNDO for f in amostra])
pilha = np.stack(amostra).astype(np.float32)
PLACA = np.zeros((H, W, 3), np.float32)
for c in range(3):
    v = np.where(fundo_px, pilha[..., c], np.nan)
    with np.errstate(all='ignore'):
        PLACA[..., c] = np.nanmedian(v, axis=0)
nunca = np.isnan(PLACA[..., 0])
PLACA = cv2.inpaint(np.nan_to_num(PLACA).clip(0, 255).astype(np.uint8), nunca.astype(np.uint8) * 255, 9, cv2.INPAINT_TELEA).astype(np.float32)
del pilha, fundo_px

def recorte(f):
    v = verdura(f)
    a = np.clip((VERDE_FUNDO - v) / (VERDE_FUNDO - VERDE_PERSONAGEM), 0, 1)
    forte = a > 0.5
    # só os pedaços grandes (personagem + planta); furinhos internos fechados
    lab, n = ndimage.label(forte)
    if n:
        tam = ndimage.sum(forte, lab, range(1, n + 1))
        grandes = np.isin(lab, 1 + np.nonzero(tam >= 3000)[0])
        perto = cv2.dilate(grandes.astype(np.uint8), np.ones((5, 5), np.uint8)) > 0
        a = a * perto
        forte = a > 0.5
    buracos = ndimage.binary_fill_holes(forte) & ~forte
    lab, n = ndimage.label(buracos)
    if n:
        tam = ndimage.sum(buracos, lab, range(1, n + 1))
        a = np.where(np.isin(lab, 1 + np.nonzero(tam < 1500)[0]), 1.0, a)
    ff = f.astype(np.float32)
    ae = np.maximum(a, 1e-3)[..., None]
    c = np.clip((ff - (1 - a[..., None]) * PLACA) / ae, 0, 255)
    c[..., 1] = np.minimum(c[..., 1], np.maximum(c[..., 0], c[..., 2]))      # sem verde
    c = np.where(a[..., None] > 0.02, c, 0)
    return np.dstack([cv2.cvtColor(c.astype(np.uint8), cv2.COLOR_BGR2RGB), (a * 255).astype(np.uint8)])

usados = list(range(0, len(quadros), PASSO))
if usados[-1] != len(quadros) - 1:
    usados.append(len(quadros) - 1)
rgba = {i: recorte(quadros[i]) for i in usados}
uniao = np.zeros((H, W), bool)
for q in rgba.values():
    uniao |= q[..., 3] > 30
ys, xs = np.nonzero(uniao)
x0, y0 = max(0, xs.min() - MARGEM), max(0, ys.min() - MARGEM)
x1, y1 = min(W, xs.max() + 1 + MARGEM), H        # embaixo o personagem é cortado pela borda do vídeo
x0, y0, x1, y1 = int(x0), int(y0), int(x1), int(y1)
pw, ph = x1 - x0, y1 - y0
print('palco', (x0, y0, x1, y1), pw, 'x', ph)

por_atlas = ATLAS_COLS * ATLAS_LINS
lista = []
for a in range(0, len(usados), por_atlas):
    grupo = usados[a:a + por_atlas]
    lin = (len(grupo) + ATLAS_COLS - 1) // ATLAS_COLS
    atlas = np.zeros((lin * ph, ATLAS_COLS * pw, 4), np.uint8)
    for j, i in enumerate(grupo):
        r, c = divmod(j, ATLAS_COLS)
        atlas[r * ph:(r + 1) * ph, c * pw:(c + 1) * pw] = rgba[i][y0:y1, x0:x1]
        lista.append({'atlas': a // por_atlas, 'x': c * pw, 'y': r * ph})
    Image.fromarray(atlas, 'RGBA').save(os.path.join(SAIDA, f'atlas-{a // por_atlas:02d}.webp'), quality=84, alpha_quality=90, method=6)
descanso = len(usados) - 1
Image.fromarray(rgba[usados[descanso]][y0:y1, x0:x1], 'RGBA').save(os.path.join(SAIDA, 'estatica.webp'), quality=90, method=6)
json.dump({'palco': {'w': pw, 'h': ph}, 'quadros_por_segundo': fps / PASSO, 'descanso': descanso, 'quadros': lista,
           'atlas': (len(usados) + por_atlas - 1) // por_atlas},
          open(os.path.join(SAIDA, 'quadros.json'), 'w', encoding='utf-8'))
tot = sum(os.path.getsize(os.path.join(SAIDA, f)) for f in os.listdir(SAIDA))
print('quadros guardados', len(usados), '| atlas', (len(usados) + por_atlas - 1) // por_atlas, '|', tot // 1024, 'KB')
