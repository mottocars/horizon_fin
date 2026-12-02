import { useEffect, useRef } from 'react';
import indiceCarregamento from '../assets/carregamento/quadros.json';

// Carregamento do sistema (pedido do usuário, 02/12/2026 — GUARDADO PARA USAR DEPOIS: ainda não é usado
// nas telas, que seguem com o Loader2). Vem do vídeo "carregamento.mp4" do Veo: o logo do Horizon se desfaz
// em fumaça e a fumaça forma um anel segmentado azul-claro/roxo.
//   <Carregamento />                         anel girando (o roxo corre em volta) — indicador comum
//   <Carregamento abertura tamanho={220} />  a abertura do vídeo (logo → fumaça → anel) e depois o anel girando
//   <Carregamento progresso={0.4} />         barra de progresso: os segmentos ficam roxos do topo até 40%
//   <Carregamento texto="Carregando..." />   com legenda embaixo (`rotulo`: só para leitor de tela)
//   aoTerminarAbertura={fn}                  avisa quando a abertura acabou (ou foi pulada) — para quem quer
//                                            esperar a animação inteira antes de seguir (ex.: Login com Horizon)
//   esperarAbertura={ms}                     quanto esperar os quadros da abertura (tela limpa enquanto isso)
//   preCarregarAbertura()                    baixa os quadros antes (cache do navegador), ex.: ao abrir a tela
// O anel é DESENHADO (nítido em qualquer tamanho) com a geometria e as cores medidas no fim do vídeo; a
// abertura são quadros do vídeo (frontend/scripts/video-carregamento.py → src/assets/carregamento/), baixados
// só quando ela é usada. Se os quadros demoram a chegar, pula a abertura e fica só o anel. Com "reduzir
// movimento" ligado: anel parado, sem abertura.

const atlasUrls = Object.entries(
  import.meta.glob('../assets/carregamento/atlas-*.webp', { eager: true, import: 'default' })
)
  .sort(([a], [b]) => a.localeCompare(b))
  .map(([, url]) => url);

const SEGMENTOS = 24; // abaixo de 48 px, 12 (24 viram um anel liso em tamanho pequeno)
const FRESTA = 3; // graus entre segmentos (com 12 segmentos, 6)
const VELOCIDADE_ABERTURA = 2.5; // abertura 2,5× mais rápida que o vídeo (~2,7 s)
const ESPERA_QUADROS = 400; // ms (padrão): se a abertura não carregou até aqui, fica só o anel
const PASSAGEM = 300; // ms: esmaecimento do último quadro do vídeo para o anel desenhado

const { anel: ANEL, palco: PALCO } = indiceCarregamento;
const RAZAO_RAIOS = ANEL.r_int / ANEL.r_ext;
const CAUDA = ANEL.roxo_ate - ANEL.roxo_de; // comprimento do arco roxo (graus)

const mistura = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
const corCss = (c) => `rgb(${c[0]},${c[1]},${c[2]})`;

// Peso do roxo num segmento cujo meio está `atras` graus atrás da ponta do arco (sentido horário).
function pesoRoxo(atras) {
  const a = ((atras % 360) + 360) % 360;
  if (a <= CAUDA) return Math.min(1, (CAUDA - a) / (CAUDA * 0.4) + 0.0001); // cauda esmaece no fim
  const frente = 360 - a; // logo à frente da ponta: entra suave em meio segmento
  return frente < 7.5 ? 1 - frente / 7.5 : 0;
}

function desenharAnel(ctx, cx, cy, rExt, { ponta = ANEL.roxo_ate, progresso = null, alfa = 1, segmentos = SEGMENTOS }) {
  const rInt = rExt * RAZAO_RAIOS;
  const passo = 360 / segmentos;
  const fresta = segmentos < SEGMENTOS ? FRESTA * 2 : FRESTA;
  ctx.save();
  ctx.globalAlpha = alfa;
  for (let i = 0; i < segmentos; i++) {
    const ini = i * passo - 90 + fresta / 2; // começa no topo
    const fim = (i + 1) * passo - 90 - fresta / 2;
    const meio = (ini + fim) / 2;
    let t;
    if (progresso != null) {
      const ate = progresso * 360; // graus a partir do topo
      const dentro = (i + 0.5) * passo;
      t = Math.max(0, Math.min(1, (ate - i * passo) / passo)); // segmento parcial = mistura
      if (dentro > ate + passo) t = 0;
    } else {
      t = pesoRoxo(ponta - (meio + 360));
    }
    ctx.fillStyle = corCss(mistura(ANEL.azul, ANEL.roxo, t));
    ctx.beginPath();
    ctx.arc(cx, cy, rExt, (ini * Math.PI) / 180, (fim * Math.PI) / 180);
    ctx.arc(cx, cy, rInt, (fim * Math.PI) / 180, (ini * Math.PI) / 180, true);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

async function carregarBitmap(url) {
  const resp = await fetch(url);
  return createImageBitmap(await resp.blob());
}

// Baixa os quadros da abertura para o cache do navegador (sem decodificar nem guardar na memória) —
// chamar na tela de onde a abertura vai aparecer logo depois (o cache vale também para iframes do Horizon).
let preCarregando = null;
export function preCarregarAbertura() {
  if (!preCarregando) {
    preCarregando = Promise.all(atlasUrls.map((u) => fetch(u).then((r) => r.blob()))).catch(() => {
      preCarregando = null;
    });
  }
  return preCarregando;
}

export default function Carregamento({
  tamanho = 64,
  abertura = false,
  progresso = null,
  texto = null,
  rotulo = null,
  aoTerminarAbertura = null,
  esperarAbertura = ESPERA_QUADROS,
  className = '',
}) {
  const canvasRef = useRef(null);
  const progressoRef = useRef(progresso);
  progressoRef.current = progresso;
  const terminouRef = useRef(aoTerminarAbertura);
  terminouRef.current = aoTerminarAbertura;

  // caixa: com abertura, a proporção do palco do vídeo (o anel fica onde o vídeo termina); sem, quadrada
  const largura = tamanho;
  const altura = abertura ? Math.round((tamanho * PALCO.h) / PALCO.w) : tamanho;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high'; // reduzir os quadros sem serrilhar
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(largura * dpr);
    canvas.height = Math.round(altura * dpr);
    const W = canvas.width;
    const H = canvas.height;
    // anel: no lugar dele no palco (abertura) ou centrado
    const cx = abertura ? ANEL.cx * W : W / 2;
    const cy = abertura ? ANEL.cy * H : H / 2;
    const rExt = abertura ? ANEL.r_ext * W : (W / 2) * 0.96;
    const parado = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const segmentos = largura < 48 ? 12 : SEGMENTOS;

    let vivo = true;
    let quadro = 0;
    let bitmaps = null;
    let inicioAbertura = null; // quando a abertura começou (null = sem abertura)
    let aguardando = abertura && !parado && atlasUrls.length > 0; // esperando os quadros: tela limpa
    let inicioAnel = performance.now();
    let avisou = false;
    const avisar = () => {
      if (avisou) return;
      avisou = true;
      terminouRef.current?.();
    };
    const quadros = indiceCarregamento.quadros;
    const duracaoAbertura = (quadros.length / (indiceCarregamento.quadros_por_segundo * VELOCIDADE_ABERTURA)) * 1000;

    const desenharQuadro = (pos, alfa = 1) => {
      const base = Math.min(quadros.length - 1, Math.floor(pos));
      const frac = pos - base;
      const um = (i, a) => {
        const q = quadros[Math.min(quadros.length - 1, i)];
        ctx.globalAlpha = a;
        ctx.drawImage(bitmaps[q.atlas], q.x, q.y, PALCO.w, PALCO.h, 0, 0, W, H);
      };
      um(base, alfa);
      if (frac > 0.02 && base + 1 < quadros.length) um(base + 1, frac * alfa);
      ctx.globalAlpha = 1;
    };

    const passo = (agora) => {
      if (!vivo) return;
      ctx.clearRect(0, 0, W, H);
      if (aguardando) {
        quadro = requestAnimationFrame(passo);
        return;
      }
      const prog = progressoRef.current;
      if (inicioAbertura != null && bitmaps) {
        const t = agora - inicioAbertura;
        if (t < duracaoAbertura) {
          desenharQuadro((t / duracaoAbertura) * (quadros.length - 1));
          quadro = requestAnimationFrame(passo);
          return;
        }
        // passagem: o último quadro do vídeo some enquanto o anel desenhado aparece (mesma fase do roxo)
        const p = Math.min(1, (t - duracaoAbertura) / PASSAGEM);
        if (p < 1) {
          desenharQuadro(quadros.length - 1, 1 - p);
          desenharAnel(ctx, cx, cy, rExt, { ponta: ANEL.roxo_ate, alfa: p, segmentos });
          quadro = requestAnimationFrame(passo);
          return;
        }
        inicioAbertura = null;
        inicioAnel = agora;
        avisar();
      }
      const ponta = ANEL.roxo_ate + (parado ? 0 : ((agora - inicioAnel) / 1000) * ANEL.graus_por_s);
      desenharAnel(ctx, cx, cy, rExt, { ponta, progresso: prog, segmentos });
      if (!parado || prog != null) quadro = requestAnimationFrame(passo);
    };

    let relogio = 0;
    if (abertura && !parado && atlasUrls.length) {
      // a abertura só entra se os quadros chegarem logo; senão, fica o anel (e avisa que acabou)
      const limite = performance.now() + esperarAbertura;
      relogio = window.setTimeout(() => {
        if (inicioAbertura == null) {
          aguardando = false; // desiste: fica o anel
          inicioAnel = performance.now();
          avisar();
        }
      }, esperarAbertura + 20);
      Promise.all(atlasUrls.map(carregarBitmap))
        .then((b) => {
          if (!vivo) {
            b.forEach((x) => x.close());
            return;
          }
          bitmaps = b;
          if (performance.now() <= limite && !avisou) {
            inicioAbertura = performance.now();
            // o aviso de fim vai por RELÓGIO (o laço de desenho pausa em iframe oculto/aba em segundo plano)
            window.clearTimeout(relogio);
            relogio = window.setTimeout(avisar, duracaoAbertura + PASSAGEM);
          }
          aguardando = false;
        })
        .catch(() => {
          aguardando = false;
          avisar();
        });
    } else avisar();
    quadro = requestAnimationFrame(passo);
    return () => {
      vivo = false;
      window.clearTimeout(relogio);
      cancelAnimationFrame(quadro);
      bitmaps?.forEach((x) => x.close?.());
    };
  }, [abertura, largura, altura, esperarAbertura]);

  const pct = progresso != null ? Math.round(Math.max(0, Math.min(1, progresso)) * 100) : null;
  return (
    <div
      className={`inline-flex flex-col items-center gap-2 ${className}`}
      role={pct != null ? 'progressbar' : 'status'}
      aria-label={texto || rotulo || 'Carregando'}
      aria-valuenow={pct ?? undefined}
      aria-valuemin={pct != null ? 0 : undefined}
      aria-valuemax={pct != null ? 100 : undefined}
    >
      <canvas ref={canvasRef} style={{ width: largura, height: altura }} />
      {texto ? <span className="text-sm text-slate-500">{texto}</span> : null}
    </div>
  );
}
