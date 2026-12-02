import { useEffect, useRef } from 'react';
import indiceExecutivo from '../../../assets/dashboards/executivo-financeiro-video/quadros.json';
import placaExecutivo from '../../../assets/dashboards/executivo-financeiro-video/placa.webp';
import estaticaExecutivo from '../../../assets/dashboards/executivo-financeiro-video/estatica.webp';

// Personagem da capa que acompanha o mouse (pedido do usuário, 01/12/2026), feito a partir de um VÍDEO
// gerado no Veo em que o executivo segue uma mosca voando em volta da cabeça (Desktop/modelo/
// Man_watching_fly_*.mp4). frontend/scripts/video-personagem-capa.py estabiliza o vídeo, recorta o
// verde, tira a mosca e grava: a PLACA (corpo parado, sem a área da cabeça), a imagem ESTÁTICA (placa +
// cabeça de frente) e os quadros da ÁREA DA CABEÇA empacotados em atlas, com a direção do rosto de cada
// um (quadros.json).
//
// Aqui a cabeça é uma "agulha" que anda pelo vídeo: o mouse (ou o centro da opção sob ele — a opção
// que vai ser clicada) define o quadro cuja direção do rosto mais combina, e a agulha corre até ele
// quadro a quadro, com aceleração e freio (mola), pelo caminho mais curto no ciclo (o vídeo começa e
// termina de frente). Entre dois quadros vizinhos, mistura os dois — fica com cara de vídeo. Mouse perto
// do rosto, parado por um tempo ou fora da janela: volta à pose de descanso (de frente).
// Enquanto os atlas carregam (e com "reduzir movimento" ligado) aparece a imagem estática.
// Desempenho: o corpo parado é uma <img> (com a sombra — calculada uma vez só) e o canvas cobre só a
// área da cabeça; a cada quadro só ela é redesenhada (o filtro de sombra sobre o canvas custava caro).

const atlasUrls = Object.entries(
  import.meta.glob('../../../assets/dashboards/executivo-financeiro-video/atlas-*.webp', { eager: true, import: 'default' })
)
  .sort(([a], [b]) => a.localeCompare(b))
  .map(([, url]) => url);

export const PERSONAGEM_EXECUTIVO = {
  indice: indiceExecutivo,
  placa: placaExecutivo,
  estatica: estaticaExecutivo,
  atlas: atlasUrls,
};

// Mouse → direção (-1..1), em px do palco (o recorte do vídeo, 780 × 720): distância em que chega ao limite.
const ALCANCE_X = 330;
const ALCANCE_Y = 260;
const ZONA_DESCANSO = 0.22; // mouse sobre o rosto: fica de frente
const HISTERESE = 0.03; // só troca o quadro-alvo se o novo for claramente melhor
// Custo por quadro de caminho até o alvo: o vídeo tem trechos em que a cabeça fica parada e só os olhos
// mexem (ex.: virado à direita, quadros 13–20) — entre quadros de direção parecida, vence o mais perto
// de onde a cabeça está (sem andar à toa pelo trecho nem ficar indo e vindo nele).
const CUSTO_CAMINHO = 0.006;
const VEL_MAX = 60; // quadros guardados por segundo (o vídeo tem 12/s) — até 5× a velocidade original
const MOLA = 110; // rigidez da mola (aceleração em direção ao alvo)
const AMORTECE = 2 * Math.sqrt(MOLA) * 0.92; // quase crítico: chega rápido, sem passar do ponto
const OCIOSO = 5000; // ms parado → volta à pose de descanso
const ALVOS = 'button, a, [role="button"], [role="option"], [role="menuitem"], [role="tab"], select, input';

async function carregarBitmap(url) {
  const resp = await fetch(url);
  const blob = await resp.blob();
  return createImageBitmap(blob);
}

export default function PersonagemVivo({ config }) {
  const caixaRef = useRef(null);
  const palcoRef = useRef(null);
  const canvasRef = useRef(null);
  const estaticaRef = useRef(null);
  const placaRef = useRef(null);

  useEffect(() => {
    const palco = palcoRef.current;
    const canvas = canvasRef.current;
    if (!palco || !canvas) return undefined;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined;

    const { indice } = config;
    const quadros = indice.quadros;
    const N = quadros.length;
    const { w: PW } = indice.palco;
    const cab = indice.cabeca;
    const [rx, ry] = indice.centro_rosto;
    const descanso = indice.descanso;

    let vivo = true;
    let bitmaps = [];
    let ctx = null;
    let escala = 1;
    let pos = descanso; // agulha (posição no ciclo, fracionária)
    let vel = 0;
    let alvo = descanso;
    let ultimoMovimento = performance.now();
    let ultimoQuadro = performance.now();
    let desenhado = -1;
    let quadro = 0;

    const anel = (i) => ((i % N) + N) % N;
    const distAnel = (de, para) => {
      let d = anel(para) - anel(de);
      if (d > N / 2) d -= N;
      if (d < -N / 2) d += N;
      return d;
    };

    // Direção desejada → quadro-alvo: rosto mais parecido + custo do caminho a partir de onde a cabeça
    // está; com histerese.
    const custo = (i, tx, ty) =>
      Math.hypot(quadros[i].dir[0] - tx, quadros[i].dir[1] - ty) + CUSTO_CAMINHO * Math.abs(distAnel(pos, i));
    const escolher = (tx, ty) => {
      if (Math.hypot(tx, ty) < ZONA_DESCANSO) {
        alvo = descanso;
        return;
      }
      let melhor = alvo;
      let c = Infinity;
      for (let i = 0; i < N; i++) {
        const ci = custo(i, tx, ty);
        if (ci < c) {
          c = ci;
          melhor = i;
        }
      }
      if (melhor !== alvo && c < custo(alvo, tx, ty) - HISTERESE) alvo = melhor;
    };

    // O canvas cobre só a área da cabeça (posição/tamanho em % no JSX); resolução = pixels reais da tela.
    const ajustarTamanho = () => {
      const r = canvas.getBoundingClientRect();
      if (!r.width) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(r.width * dpr);
      canvas.height = Math.round(r.height * dpr);
      escala = canvas.width / cab.w;
      desenhado = -1;
    };

    const desenhar = () => {
      if (!ctx) return;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const base = Math.floor(pos);
      const frac = pos - base;
      const um = (i, alfa) => {
        const q = quadros[anel(i)];
        ctx.globalAlpha = alfa;
        ctx.drawImage(bitmaps[q.atlas], q.x, q.y, cab.w, cab.h, 0, 0, cab.w * escala, cab.h * escala);
      };
      um(base, 1);
      if (frac > 0.02) um(base + 1, frac); // mistura com o vizinho: movimento contínuo
      ctx.globalAlpha = 1;
    };

    const passo = (agora) => {
      if (!vivo) return;
      const dt = Math.min((agora - ultimoQuadro) / 1000, 0.05);
      ultimoQuadro = agora;
      if (agora - ultimoMovimento > OCIOSO) alvo = descanso;
      const d = distAnel(pos, alvo);
      vel += (MOLA * d - AMORTECE * vel) * dt;
      vel = Math.max(-VEL_MAX, Math.min(VEL_MAX, vel));
      if (Math.abs(d) < 0.15 && Math.abs(vel) < 1.5) {
        pos = alvo; // encaixa no quadro (sem cauda lenta no fim)
        vel = 0;
      } else pos = anel(pos + vel * dt);
      if (Math.abs(pos - desenhado) > 0.002) {
        desenhar();
        desenhado = pos;
      }
      quadro = requestAnimationFrame(passo);
    };

    const mirar = (px, py) => {
      const r = palco.getBoundingClientRect();
      if (!r.width) return;
      const k = PW / r.width;
      let tx = ((px - r.left) * k - rx) / ALCANCE_X;
      let ty = ((py - r.top) * k - ry) / ALCANCE_Y;
      const m = Math.hypot(tx, ty);
      if (m > 1) {
        tx /= m;
        ty /= m;
      }
      escolher(tx, ty);
      ultimoMovimento = performance.now();
    };
    const mover = (e) => {
      const el = e.target instanceof Element ? e.target.closest(ALVOS) : null;
      if (el && !caixaRef.current?.contains(el)) {
        const r = el.getBoundingClientRect();
        mirar(r.left + r.width / 2, r.top + r.height / 2); // olha para a opção
      } else mirar(e.clientX, e.clientY);
    };
    const sair = (e) => {
      if (!e.relatedTarget) alvo = descanso;
    };

    const observador = new ResizeObserver(ajustarTamanho);

    const placaPronta = placaRef.current?.decode ? placaRef.current.decode().catch(() => {}) : Promise.resolve();
    Promise.all([placaPronta, ...config.atlas.map(carregarBitmap)])
      .then(([, ...b]) => {
        if (!vivo) {
          b.forEach((x) => x.close());
          return;
        }
        bitmaps = b;
        ctx = canvas.getContext('2d');
        ajustarTamanho();
        observador.observe(palco);
        desenhar();
        desenhado = pos;
        canvas.style.visibility = 'visible';
        if (placaRef.current) placaRef.current.style.visibility = 'visible';
        if (estaticaRef.current) estaticaRef.current.style.visibility = 'hidden';
        window.addEventListener('pointermove', mover, { passive: true });
        document.addEventListener('pointerout', sair);
        ultimoQuadro = performance.now();
        quadro = requestAnimationFrame(passo);
      })
      .catch(() => {}); // sem os quadros: fica a imagem estática

    return () => {
      vivo = false;
      cancelAnimationFrame(quadro);
      observador.disconnect();
      window.removeEventListener('pointermove', mover);
      document.removeEventListener('pointerout', sair);
      bitmaps.forEach((x) => x.close?.());
    };
  }, [config]);

  const { indice, estatica, placa } = config;
  const { palco: pl, cabeca: cb } = indice;
  const pct = (n, t) => `${(n / t) * 100}%`;
  return (
    <div ref={caixaRef} className="capa__vivo">
      <div ref={palcoRef} className="capa__palco" style={{ aspectRatio: `${pl.w} / ${pl.h}` }}>
        <img ref={estaticaRef} src={estatica} alt="" draggable="false" className="capa__corpo" />
        <img ref={placaRef} src={placa} alt="" draggable="false" className="capa__corpo" style={{ visibility: 'hidden' }} />
        <canvas
          ref={canvasRef}
          className="capa__cabeca"
          style={{ visibility: 'hidden', left: pct(cb.x, pl.w), top: pct(cb.y, pl.h), width: pct(cb.w, pl.w), height: pct(cb.h, pl.h) }}
        />
      </div>
    </div>
  );
}
