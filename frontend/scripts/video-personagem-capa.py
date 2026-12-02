# Personagem vivo da capa (Dashboards › Econômico/Financeiro) a partir de um VÍDEO gerado no Veo
# (pedido do usuário, 01/12/2026): o executivo acompanha uma mosca voando em volta da cabeça, sobre
# fundo verde. Este script transforma o vídeo nos quadros que o PersonagemVivo.jsx "toca" seguindo o
# mouse. Etapas:
#   1. lê os quadros (pula a abertura: o quadro 0 é a imagem de entrada e os seguintes, a transição);
#   2. ESTABILIZA cada quadro pelo tronco (cv2.findTransformECC, afim) — o Veo balança a câmera;
#   3. RECORTA o verde (alfa suave pela "verdura" g − max(r, b)) e tira o verde das bordas (despill);
#   4. tira a MOSCA: solta no fundo, some por ser outro componente; encostada no personagem (pousada
#      no cabelo), é achada pelo molde dela e a área é reconstruída (contorno convexo + inpainting);
#   5. mede a DIREÇÃO DO ROSTO em cada quadro (pontos do rosto rastreados por fluxo óptico) — é por
#      ela que o mouse escolhe o quadro;
#   6. o corpo fica PARADO (placa tirada do ÚLTIMO quadro — de frente, limpo, sem mosca: é também a
#      pose de descanso); só a área da cabeça (cabeça, pescoço, gola e ombros) vem de cada quadro, com
#      borda esmaecida onde os dois são iguais;
#   7. grava a placa, a imagem estática (placa + cabeça de frente), os quadros da cabeça empacotados em
#      atlas .webp e o quadros.json.
# Uso: python scripts/video-personagem-capa.py "<video.mp4>" src/assets/dashboards/executivo-financeiro-video
import json, os, sys
import cv2
import numpy as np
from PIL import Image

VIDEO, SAIDA = sys.argv[1], sys.argv[2]
INICIO = 8                     # quadros do vídeo descartados no começo (entrada + transição com franja)
PASSO = 2                      # guarda 1 de cada 2 quadros (o player mistura os vizinhos)
PALCO = (236, 0, 1016, 720)    # recorte do personagem no vídeo (x0, y0, x1, y1)
CABECA = (410, 0, 900, 480)    # área que muda: cabeça, pescoço, gola, ombros (a cabeça vai de ~465 a ~810)
FAIXA = 30                     # esmaecimento nas bordas esquerda/direita/baixo da área da cabeça
TRONCO = (250, 440, 1010, 715) # região usada para estabilizar
ROSTO = (580, 150, 730, 280)   # olhos, nariz e boca no 1º quadro (pontos rastreados)
ATLAS_COLS, ATLAS_LINS = 4, 4

os.makedirs(SAIDA, exist_ok=True)
for f in os.listdir(SAIDA):
    if f.startswith('atlas-') or f in ('quadros.json', 'placa.webp', 'estatica.webp'):
        os.remove(os.path.join(SAIDA, f))

# 1. quadros -----------------------------------------------------------------------------------------
cap = cv2.VideoCapture(VIDEO)
brutos = []
while True:
    ok, f = cap.read()
    if not ok:
        break
    brutos.append(f)
brutos = brutos[INICIO:]
H, W = brutos[0].shape[:2]
print('quadros', len(brutos), 'de', W, 'x', H)

# 2. estabilização ------------------------------------------------------------------------------------
cinza = lambda im: cv2.cvtColor(im, cv2.COLOR_BGR2GRAY).astype(np.float32) / 255
ref = cinza(np.median(np.stack(brutos[::3]), axis=0).astype(np.uint8))
mt = np.zeros((H, W), np.uint8)
mt[TRONCO[1]:TRONCO[3], TRONCO[0]:TRONCO[2]] = 255
quadros = []
M = np.eye(2, 3, dtype=np.float32)
for f in brutos:
    _, M = cv2.findTransformECC(ref, cinza(f), M.copy(), cv2.MOTION_AFFINE,
                                (cv2.TERM_CRITERIA_EPS | cv2.TERM_CRITERIA_COUNT, 200, 1e-6), mt, 5)
    quadros.append(cv2.warpAffine(f, M, (W, H), flags=cv2.INTER_CUBIC | cv2.WARP_INVERSE_MAP,
                                  borderMode=cv2.BORDER_REPLICATE))

# 3. recorte do verde ----------------------------------------------------------------------------------
def recorte(f):
    c = f.astype(np.float32)
    b, g, r = c[..., 0], c[..., 1], c[..., 2]
    al = np.clip((42 - (g - np.maximum(r, b))) / 28, 0, 1)
    c[..., 1] = np.minimum(g, np.maximum(r, b) * 1.02)          # despill
    return np.clip(c, 0, 255).astype(np.uint8), (al * 255).astype(np.uint8)

def componentes(al):
    m = (al > 128).astype(np.uint8)
    n, lab, st, cen = cv2.connectedComponentsWithStats(m, 8)
    big = 1 + int(np.argmax(st[1:, cv2.CC_STAT_AREA]))
    return n, lab, st, cen, big

def maior_componente(al):
    # componentes pelo recorte FORTE: a borda fraca (halo) não pode ligar a mosca ao cabelo
    m = (al > 128).astype(np.uint8)
    n, lab, st, _ = cv2.connectedComponentsWithStats(m, 8)
    if n < 2:
        return al
    big = 1 + int(np.argmax(st[1:, cv2.CC_STAT_AREA]))
    keep = cv2.dilate((lab == big).astype(np.uint8), np.ones((5, 5), np.uint8))
    return (al.astype(np.float32) * keep).astype(np.uint8)

cores, alfas = zip(*[recorte(f) for f in quadros])
cores, alfas = list(cores), list(alfas)

# 4. mosca ---------------------------------------------------------------------------------------------
pos = [None] * len(quadros)
for i, al in enumerate(alfas):
    n, lab, st, cen, big = componentes(al)
    soltos = [k for k in range(1, n) if k != big and 25 <= st[k, cv2.CC_STAT_AREA] <= 3000]
    if soltos:
        k = max(soltos, key=lambda k: st[k, cv2.CC_STAT_AREA])
        pos[i] = (float(cen[k][0]), float(cen[k][1]), int(st[k, cv2.CC_STAT_AREA]), i, k)
# molde: a mosca solta de tamanho típico, longe das bordas
achadas = [p for p in pos if p]
areas = np.array([p[2] for p in achadas])
alvo_area = np.median(areas)
_, _, _, qi, k = min(achadas, key=lambda p: abs(p[2] - alvo_area))
_, lab, st, _, _ = componentes(alfas[qi])
x, y, w, h = st[k, :4]
p = 3
MOLDE = cores[qi][y - p:y + h + p, x - p:x + w + p].copy()
MOLDE_M = cv2.dilate((lab[y - p:y + h + p, x - p:x + w + p] == k).astype(np.uint8) * 255, np.ones((3, 3), np.uint8))

def tirar_mosca(f, al, centro, R=50):
    cx, cy = int(centro[0]), int(centro[1])
    th, tw = MOLDE.shape[:2]
    x0, y0 = max(0, cx - R - tw // 2), max(0, cy - R - th // 2)
    x1, y1 = min(W, cx + R + tw), min(H, cy + R + th)
    reg = f[y0:y1, x0:x1]
    if reg.shape[0] < th or reg.shape[1] < tw:
        return f, al, 0.0
    res = cv2.matchTemplate(reg, MOLDE, cv2.TM_CCORR_NORMED, mask=MOLDE_M)
    _, sc, _, loc = cv2.minMaxLoc(res)
    if sc < 0.85:
        return f, al, sc
    fx, fy = x0 + loc[0], y0 + loc[1]
    mask = np.zeros(al.shape, np.uint8)
    mask[fy:fy + th, fx:fx + tw] = MOLDE_M
    mask = cv2.dilate(mask, np.ones((13, 13), np.uint8))   # inclui as pernas
    # asas (cinza claro) e pernas (escuro azulado) em volta do achado
    bx0, by0, bx1, by1 = max(0, fx - 20), max(0, fy - 20), min(W, fx + tw + 20), min(H, fy + th + 20)
    c = f[by0:by1, bx0:bx1].astype(int)
    b, g, r = c[..., 0], c[..., 1], c[..., 2]
    mx, mn = c.max(2), c.min(2)
    extra = (((mn > 105) & (mx - mn < 40)) | ((mx < 80) & (r - b < 16))) & (al[by0:by1, bx0:bx1] > 60)
    mask[by0:by1, bx0:bx1] |= cv2.dilate(extra.astype(np.uint8) * 255, np.ones((3, 3), np.uint8))
    # contorno: sem a mosca, o casco convexo do personagem fecha o buraco (topo da cabeça é convexo)
    sem = al.copy()
    sem[mask > 0] = 0
    sem = maior_componente(sem)
    cs, _ = cv2.findContours((sem > 128).astype(np.uint8), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    casco = np.zeros_like(sem)
    if cs:
        cv2.fillConvexPoly(casco, cv2.convexHull(max(cs, key=cv2.contourArea)), 255, lineType=cv2.LINE_AA)
    fech = np.maximum(cv2.GaussianBlur(casco, (3, 3), 0), sem)
    al2 = al.copy()
    al2[mask > 0] = fech[mask > 0]
    # cor: reconstruída só a partir do personagem
    caixa = np.zeros_like(mask)
    caixa[max(0, by0 - 20):by1 + 20, max(0, bx0 - 20):bx1 + 20] = 255
    mask_cor = mask | (((sem < 200).astype(np.uint8) * 255) & caixa)
    f2 = cv2.inpaint(f, mask_cor, 7, cv2.INPAINT_TELEA)
    out = f.copy()
    out[mask_cor > 0] = f2[mask_cor > 0]
    # pernas: traços escuros finos (1–3 px) sobre o cabelo — o fechamento (5 px) apaga traço fino e
    # mantém as facetas grandes; só onde clareou bastante, e só em volta da mosca
    ex0, ey0, ex1, ey1 = max(0, bx0 - 10), max(0, by0 - 10), min(W, bx1 + 10), min(H, by1 + 25)
    pedaco = out[ey0:ey1, ex0:ex1]
    fechado = cv2.morphologyEx(pedaco, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5)))
    clareou = (fechado.astype(int) - pedaco.astype(int)).max(axis=2) > 14
    clareou = cv2.dilate(clareou.astype(np.uint8), np.ones((3, 3), np.uint8)) > 0
    pedaco[clareou] = fechado[clareou]
    # e o contorno de cima fica liso (o casco) nessa área
    a_ped = al2[ey0:ey1, ex0:ex1]
    a_ped[:] = np.maximum(a_ped, fech[ey0:ey1, ex0:ex1] * (a_ped > 0))
    return out, maior_componente(al2), sc

conhecidos = [i for i, p in enumerate(pos) if p]
xs = np.array([pos[i][0] for i in conhecidos])
ys = np.array([pos[i][1] for i in conhecidos])
removidas = 0
for i in range(len(quadros)):
    centro = None
    if pos[i] is None and conhecidos[0] < i < conhecidos[-1]:
        # mosca encostada no personagem: posição prevista entre os quadros em que estava solta
        centro = (np.interp(i, conhecidos, xs), np.interp(i, conhecidos, ys))
    elif pos[i] is not None:
        # solta, mas quase encostando (a menos de 40 px do personagem): também reconstrói
        _, lab, _, _, big = componentes(alfas[i])
        dist = cv2.distanceTransform((lab != big).astype(np.uint8), cv2.DIST_L2, 3)
        if dist[int(pos[i][1]), int(pos[i][0])] < 40:
            centro = pos[i][:2]
    if centro is not None:
        if CABECA[0] - 20 <= centro[0] <= CABECA[2] + 20 and centro[1] <= CABECA[3] + 20:
            cores[i], alfas[i], sc = tirar_mosca(cores[i], alfas[i], centro)
            removidas += sc >= 0.85
    alfas[i] = maior_componente(alfas[i])   # mosca solta (e qualquer resto) fora
print('mosca reconstruída em', removidas, 'quadros')

# 5. direção do rosto -----------------------------------------------------------------------------------
G = [cv2.cvtColor(f, cv2.COLOR_BGR2GRAY) for f in quadros]
centro0 = np.array([(ROSTO[0] + ROSTO[2]) / 2, (ROSTO[1] + ROSTO[3]) / 2])
meia = np.array([(ROSTO[2] - ROSTO[0]) / 2, (ROSTO[3] - ROSTO[1]) / 2])
def pontos(g, c):
    m = np.zeros_like(g)
    x0, y0 = (c - meia).astype(int)
    x1, y1 = (c + meia).astype(int)
    m[max(0, y0):y1, max(0, x0):x1] = 255
    return cv2.goodFeaturesToTrack(g, 60, 0.01, 5, mask=m)
acum = np.zeros(2)
traj = [acum.copy()]
pts = pontos(G[0], centro0)
for i in range(1, len(G)):
    nxt, s1, _ = cv2.calcOpticalFlowPyrLK(G[i - 1], G[i], pts, None, winSize=(21, 21), maxLevel=3)
    vol, s2, _ = cv2.calcOpticalFlowPyrLK(G[i], G[i - 1], nxt, None, winSize=(21, 21), maxLevel=3)
    fb = np.linalg.norm((vol - pts).reshape(-1, 2), axis=1)
    bom = (s1.ravel() == 1) & (s2.ravel() == 1) & (fb < 1.0)
    if bom.sum() > 5:
        acum = acum + np.median((nxt - pts).reshape(-1, 2)[bom], axis=0)
    traj.append(acum.copy())
    pts = pontos(G[i], centro0 + acum)
    if pts is None:
        pts = nxt
traj = np.array(traj)
# o vídeo começa e termina de frente: a sobra no fim é erro acumulado — distribuída ao longo do vídeo
traj = traj - np.outer(np.linspace(0, 1, len(traj)), traj[-1])
ESCALA_DIR = float(np.abs(traj).max())
direcao = traj / ESCALA_DIR
print('rosto: deslocamento máximo', round(ESCALA_DIR, 1), 'px')

# 6/7. placa, área da cabeça, atlas ----------------------------------------------------------------------
px0, py0, px1, py1 = PALCO
cx0, cy0, cx1, cy1 = CABECA
cw, ch = cx1 - cx0, cy1 - cy0
# peso da área da cabeça: 1 no miolo, esmaece nas bordas esquerda, direita e de baixo
yy, xx = np.mgrid[0:ch, 0:cw].astype(np.float32)
peso = np.minimum.reduce([np.clip(xx / FAIXA, 0, 1), np.clip((cw - 1 - xx) / FAIXA, 0, 1), np.clip((ch - 1 - yy) / FAIXA, 0, 1)])
peso = peso * peso * (3 - 2 * peso)   # suave

def rgba(cor, al):
    return np.dstack([cv2.cvtColor(cor, cv2.COLOR_BGR2RGB), al])

DESCANSO = len(quadros) - 1
placa = rgba(cores[DESCANSO], alfas[DESCANSO]).copy()
miolo = placa[cy0:cy1, cx0:cx1, 3].astype(np.float32)
placa[cy0:cy1, cx0:cx1, 3] = (miolo * (peso < 0.999)).astype(np.uint8)   # some só onde a cabeça é 100%
placa = placa[py0:py1, px0:px1]
Image.fromarray(placa, 'RGBA').save(os.path.join(SAIDA, 'placa.webp'), quality=90, method=6)

def area_cabeca(i):
    q = rgba(cores[i], alfas[i])[cy0:cy1, cx0:cx1].copy()
    q[..., 3] = (q[..., 3].astype(np.float32) * peso).astype(np.uint8)
    return q

estatica = Image.fromarray(placa.copy(), 'RGBA')
estatica.alpha_composite(Image.fromarray(area_cabeca(DESCANSO), 'RGBA'), (cx0 - px0, cy0 - py0))
estatica.save(os.path.join(SAIDA, 'estatica.webp'), quality=90, method=6)

usados = list(range(0, len(quadros), PASSO))
if usados[-1] != len(quadros) - 1:
    usados.append(len(quadros) - 1)
por_atlas = ATLAS_COLS * ATLAS_LINS
lista = []
for a in range(0, len(usados), por_atlas):
    grupo = usados[a:a + por_atlas]
    linhas = (len(grupo) + ATLAS_COLS - 1) // ATLAS_COLS
    atlas = np.zeros((linhas * ch, ATLAS_COLS * cw, 4), np.uint8)
    nome = f'atlas-{a // por_atlas:02d}.webp'
    for j, i in enumerate(grupo):
        r, c = divmod(j, ATLAS_COLS)
        atlas[r * ch:(r + 1) * ch, c * cw:(c + 1) * cw] = area_cabeca(i)
        lista.append({'atlas': a // por_atlas, 'x': c * cw, 'y': r * ch,
                      'dir': [round(float(direcao[i][0]), 3), round(float(direcao[i][1]), 3)]})
    Image.fromarray(atlas, 'RGBA').save(os.path.join(SAIDA, nome), quality=86, alpha_quality=90, method=6)

# o fim volta à frente: se o último quadro for quase igual ao primeiro, o vídeo é um ciclo
dif = float(np.abs(area_cabeca(usados[-1]).astype(np.float32) - area_cabeca(0).astype(np.float32)).mean())
indice = {
    'palco': {'w': px1 - px0, 'h': py1 - py0},
    'cabeca': {'x': cx0 - px0, 'y': cy0 - py0, 'w': cw, 'h': ch},
    'centro_rosto': [round(float(centro0[0] - px0), 1), round(float(centro0[1] - py0), 1)],
    'atlas': (len(usados) + por_atlas - 1) // por_atlas,
    'ciclo': dif < 12,
    'descanso': len(usados) - 1,
    'quadros': lista,
}
json.dump(indice, open(os.path.join(SAIDA, 'quadros.json'), 'w', encoding='utf-8'), ensure_ascii=False)
print('quadros guardados', len(usados), '| atlas', indice['atlas'], '| diferenca fim x comeco', round(dif, 1), '(ciclo)' if indice['ciclo'] else '')
