import { useEffect, useRef } from 'react';
import indiceEngenheiro from '../../../assets/dashboards/engenheiro-obras-video/quadros.json';
import estaticaEngenheiro from '../../../assets/dashboards/engenheiro-obras-video/estatica.webp';

// Personagem da capa que se mexe ENQUANTO O MOUSE SE MEXE (pedido do usuário, 01/12/2026 — Obra 360º):
// o vídeo (gerado no Veo sobre fundo verde: o engenheiro pega a planta, abre, aponta e enrola de novo)
// anda no ritmo do mouse — devagar, anda devagar; rápido, até 2,5×; parado, para onde está. Ao chegar a
// uma ponta, volta (ida e volta). Começa no quadro de descanso (o último: de frente).
// Os quadros vêm de frontend/scripts/video-engenheiro-capa.py (recorte do verde, atlas .webp +
// quadros.json) e são desenhados num canvas — um <video> na capa deixava o mouse da página lento.
// Entre dois quadros vizinhos, mistura os dois (movimento contínuo). Enquanto os atlas carregam, e com
// "reduzir movimento" ligado, fica a imagem estática.

const atlasUrls = Object.entries(
  import.meta.glob('../../../assets/dashboards/engenheiro-obras-video/atlas-*.webp', { eager: true, import: 'default' })
)
  .sort(([a], [b]) => a.localeCompare(b))
  .map(([, url]) => url);

export const ENGENHEIRO_VIDEO = {
  indice: indiceEngenheiro,
  estatica: estaticaEngenheiro,
  atlas: atlasUrls,
  // altura do palco em relação ao quadrado do personagem: neste vídeo ele se inclina para a planta e,
  // em 100%, o capacete encostava no letreiro "Dashboards"
  altura: 0.85,
};

const PX_POR_SEGUNDO_1X = 550; // mouse a esta velocidade = vídeo na velocidade normal
const VEL_MAX = 2.5;
const ACOMPANHA = 6; // quão rápido a velocidade do vídeo segue a do mouse (por segundo)
const FREIA = 10; // mouse parado: quão rápido o vídeo freia (por segundo)

async function carregarBitmap(url) {
  const resp = await fetch(url);
  return createImageBitmap(await resp.blob());
}

export default function PersonagemVideo({ config }) {
  const palcoRef = useRef(null);
  const canvasRef = useRef(null);
  const estaticaRef = useRef(null);

  useEffect(() => {
    const palco = palcoRef.current;
    const canvas = canvasRef.current;
    if (!palco || !canvas) return undefined;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined;

    const { indice } = config;
    const quadros = indice.quadros;
    const N = quadros.length;
    const { w: PW, h: PH } = indice.palco;
    const QPS = indice.quadros_por_segundo; // quadros guardados por segundo de vídeo (velocidade 1×)

    let vivo = true;
    let bitmaps = [];
    let ctx = null;
    let escala = 1;
    let pos = indice.descanso; // agulha (fracionária)
    let sentido = -1; // do descanso (último quadro) volta para o começo; nas pontas, inverte
    let taxa = 0; // velocidade atual do vídeo (1 = normal)
    let percorrido = 0; // px do mouse desde o último quadro da tela
    let ultimoPonto = null;
    let antes = performance.now();
    let desenhado = -1;
    let quadro = 0;

    const ajustarTamanho = () => {
      const r = canvas.getBoundingClientRect();
      if (!r.width) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(r.width * dpr);
      canvas.height = Math.round(r.height * dpr);
      escala = canvas.width / PW;
      desenhado = -1;
    };

    const desenhar = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const base = Math.floor(pos);
      const frac = pos - base;
      const um = (i, alfa) => {
        const q = quadros[Math.max(0, Math.min(N - 1, i))];
        ctx.globalAlpha = alfa;
        ctx.drawImage(bitmaps[q.atlas], q.x, q.y, PW, PH, 0, 0, PW * escala, PH * escala);
      };
      um(base, 1);
      if (frac > 0.02 && base + 1 < N) um(base + 1, frac); // mistura com o vizinho
      ctx.globalAlpha = 1;
    };

    const passo = (agora) => {
      if (!vivo) return;
      const dt = Math.min(Math.max((agora - antes) / 1000, 1 / 240), 0.1);
      antes = agora;
      const velMouse = percorrido / dt;
      percorrido = 0;
      const alvo = Math.min(VEL_MAX, velMouse / PX_POR_SEGUNDO_1X);
      // acelera seguindo o mouse; parado, freia rápido (sem se arrastar)
      const k = alvo > taxa ? ACOMPANHA : FREIA;
      taxa += (alvo - taxa) * Math.min(1, dt * k);
      if (taxa < 0.02) taxa = 0;
      if (taxa > 0) {
        pos += sentido * taxa * QPS * dt;
        if (pos >= N - 1) {
          pos = 2 * (N - 1) - pos;
          sentido = -1;
        } else if (pos <= 0) {
          pos = -pos;
          sentido = 1;
        }
      }
      if (Math.abs(pos - desenhado) > 0.002) {
        desenhar();
        desenhado = pos;
      }
      quadro = requestAnimationFrame(passo);
    };

    const mover = (e) => {
      if (ultimoPonto) percorrido += Math.hypot(e.clientX - ultimoPonto[0], e.clientY - ultimoPonto[1]);
      ultimoPonto = [e.clientX, e.clientY];
    };
    const sair = (e) => {
      if (!e.relatedTarget) ultimoPonto = null;
    };

    const observador = new ResizeObserver(ajustarTamanho);
    Promise.all(config.atlas.map(carregarBitmap))
      .then((b) => {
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
        if (estaticaRef.current) estaticaRef.current.style.visibility = 'hidden';
        window.addEventListener('pointermove', mover, { passive: true });
        document.addEventListener('pointerout', sair);
        antes = performance.now();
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

  const { indice, estatica, altura = 1 } = config;
  const { w, h } = indice.palco;
  // altura = fração do quadrado do personagem (ancorado embaixo); a largura passa dele (a planta sai à direita)
  return (
    <div className="capa__vivo">
      <div ref={palcoRef} className="capa__palco-video" style={{ width: `${(w / h) * altura * 100}%`, aspectRatio: `${w} / ${h}` }}>
        <img ref={estaticaRef} src={estatica} alt="" draggable="false" />
        <canvas ref={canvasRef} style={{ visibility: 'hidden' }} />
      </div>
    </div>
  );
}
