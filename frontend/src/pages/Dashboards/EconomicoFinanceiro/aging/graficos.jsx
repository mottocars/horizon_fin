import { useState } from 'react';
import { COR, useDica, useLargura } from '../fluxo/ganchos';
import { niceTicks } from '../fluxo/modelo';
import { brl, dm, eixo, semana } from './modelo';

// Gráfico do simulador do Aging List: o caixa dia a dia — entradas (para cima) e saídas (para baixo)
// de cada dia, a linha do saldo no fim do dia e — quando o saldo desce até ele — o valor do cheque especial
// que está dentro do saldo (abaixo da linha, o caixa está usando o cheque).
// Fim de semana em faixa cinza (o que vence nele cai na segunda; os títulos manuais do Horizon ficam no dia exato, em
// barras próprias: a receber verde-azulado e a pagar roxo). Clicar num dia abre as parcelas dele.
// Duas escalas: o saldo na da esquerda e as entradas/saídas do dia na da direita, numa faixa embaixo —
// com o caixa muito maior que o movimento do dia (ex.: R$ 9 mi de saldo e R$ 20 mil de entrada), as
// barras na mesma escala do saldo ficavam com 1 px e pareciam não existir.
// Cor dos títulos manuais do Horizon (Contas Pagar / Receber) no simulador: a parte manual da barra do dia.
// Títulos manuais do Horizon: barras próprias, ao lado das do Sienge, com cor própria para receber e para pagar.
export const COR_MANUAL_RECEBER = '#0d9488';
export const COR_MANUAL_PAGAR = '#7c3aed';
export const corManual = (lado) => (lado === 'p' ? COR_MANUAL_PAGAR : COR_MANUAL_RECEBER);

export function CaixaDiario({ sim, diaSel, onDia }) {
  const [ref, W] = useLargura();
  const { mostrar, esconder } = useDica();
  const [cursor, setCursor] = useState(null);
  const { dias, ini, cheque } = sim;
  const n = dias.length;
  const H = W < 560 ? 250 : 300;
  const m = { l: 84, r: 84, t: 18, b: 32 }; // escalas por extenso (12.345.678)
  const piso = cheque > 0 && sim.min < cheque ? cheque : null;
  // Saldo (eixo da esquerda)
  const valores = [ini, 0, ...dias.map((d) => d.fim), ...(piso !== null ? [piso] : [])];
  const ymin = Math.min(...valores) * 1.08;
  const ymax = Math.max(...valores) * 1.08 || 1;
  const bw = (W - m.l - m.r) / Math.max(1, n);
  const cx = (i) => m.l + bw * i + bw / 2;
  const y = (v) => m.t + (H - m.t - m.b) * (1 - (v - ymin) / (ymax - ymin || 1));
  // Entradas/saídas do dia (eixo da direita): faixa nos 40% de baixo, entradas para cima e saídas
  // para baixo da linha de base delas, cada lado proporcional ao maior valor do período.
  // Com títulos manuais, cada dia tem até quatro barras: entrada (Sienge) e entrada manual para cima, saída (Sienge)
  // e saída manual para baixo — a escala vai pela maior barra de cada lado.
  const temManual = dias.some((d) => d.entM > 0 || d.saiM > 0);
  const maxEnt = Math.max(0, ...dias.map((d) => Math.max(d.ent - d.entM, d.entM)));
  const maxSai = Math.max(0, ...dias.map((d) => Math.max(d.sai - d.saiM, d.saiM)));
  const temBarras = maxEnt + maxSai > 0;
  const faixaAlt = (H - m.t - m.b) * 0.4;
  const faixaTopo = H - m.b - faixaAlt;
  const base = faixaTopo + (temBarras ? faixaAlt * (maxEnt / (maxEnt + maxSai)) : faixaAlt / 2);
  const escalaB = temBarras ? faixaAlt / (maxEnt + maxSai) : 0;
  const yb = (v) => base - v * escalaB;
  const w = temManual ? Math.max(2, Math.min(14, bw * 0.19)) : Math.max(2, Math.min(26, bw * 0.34));
  // Posição de cada barra no dia (da esquerda para a direita): entrada, entrada manual | saída, saída manual.
  const xBarra = (i, k) => (temManual ? cx(i) - 2 * w - 1.5 + k * (w + 1) : k === 0 ? cx(i) - w - 1 : cx(i) + 1);
  const kSai = temManual ? 2 : 1;
  const passo = Math.max(1, Math.ceil(n / (W < 560 ? 6 : 16)));
  const linha = [`M${m.l},${y(ini)}`, ...dias.map((d, i) => `L${cx(i).toFixed(1)},${y(d.fim).toFixed(1)}`)].join('');
  const iMin = dias.findIndex((d) => d.data === sim.minData);
  return (
    <div className="chart" ref={ref}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Saldo de caixa no fim de cada dia">
        {dias.map((d, i) =>
          d.util ? null : <rect key={`f${d.data}`} x={m.l + bw * i} y={m.t} width={bw} height={H - m.t - m.b} fill={COR.surface2} />
        )}
        {diaSel && dias.some((d) => d.data === diaSel) && (
          <rect x={m.l + bw * dias.findIndex((d) => d.data === diaSel)} y={m.t} width={bw} height={H - m.t - m.b} fill="var(--accent-soft, #dbe8f2)" />
        )}
        {niceTicks(ymin, ymax, 5).map((v) => (
          <g key={v}>
            <line x1={m.l} x2={W - m.r} y1={y(v)} y2={y(v)} stroke={v === 0 ? COR.ink2 : COR.grid} strokeWidth={1} />
            <text x={m.l - 8} y={y(v) + 4} textAnchor="end">
              {eixo(v)}
            </text>
          </g>
        ))}
        {temBarras && (
          <g>
            <line x1={m.l} x2={W - m.r} y1={base} y2={base} stroke={COR.grid} strokeWidth={1} strokeDasharray="3 3" />
            {maxEnt > 0 && (
              <text x={W - m.r + 6} y={yb(maxEnt) + 4} textAnchor="start" style={{ fill: COR.entrada }}>
                +{eixo(maxEnt)}
              </text>
            )}
            <text x={W - m.r + 6} y={base + 4} textAnchor="start">
              0
            </text>
            {maxSai > 0 && (
              <text x={W - m.r + 6} y={yb(-maxSai) + 4} textAnchor="start" style={{ fill: COR.saida }}>
                −{eixo(maxSai)}
              </text>
            )}
          </g>
        )}
        {dias.map((d, i) => (
          <g key={d.data}>
            {/* Barras do dia: Sienge nas cores normais e os títulos manuais do Horizon em barras próprias, ao lado. */}
            {d.ent - d.entM > 0.005 && (
              <rect x={xBarra(i, 0)} y={yb(d.ent - d.entM)} width={w} height={Math.max(1, base - yb(d.ent - d.entM))} rx={2} fill={COR.entrada} fillOpacity={0.85} />
            )}
            {d.entM > 0 && <rect x={xBarra(i, 1)} y={yb(d.entM)} width={w} height={Math.max(2, base - yb(d.entM))} rx={2} fill={COR_MANUAL_RECEBER} />}
            {d.sai - d.saiM > 0.005 && (
              <rect x={xBarra(i, kSai)} y={base} width={w} height={Math.max(1, yb(-(d.sai - d.saiM)) - base)} rx={2} fill={COR.saida} fillOpacity={0.85} />
            )}
            {d.saiM > 0 && <rect x={xBarra(i, 3)} y={base} width={w} height={Math.max(2, yb(-d.saiM) - base)} rx={2} fill={COR_MANUAL_PAGAR} />}
            {(i % passo === 0 || i === n - 1) && (
              <text x={cx(i)} y={H - 12} textAnchor="middle" style={d.util ? undefined : { opacity: 0.6 }}>
                {i === 0 ? 'hoje' : dm(d.data)}
              </text>
            )}
          </g>
        ))}
        {piso !== null && (
          <>
            <line x1={m.l} x2={W - m.r} y1={y(piso)} y2={y(piso)} stroke="var(--warn-ink, #8a5a00)" strokeWidth={1.5} strokeDasharray="6 4" />
            <text x={W - m.r - 4} y={y(piso) + 14} textAnchor="end" style={{ fill: 'var(--warn-ink, #8a5a00)' }}>
              abaixo daqui, cheque especial ({eixo(piso)})
            </text>
          </>
        )}
        <path d={linha} fill="none" stroke={COR.ink} strokeWidth={2.25} strokeLinejoin="round" />
        <circle cx={m.l} cy={y(ini)} r={4} fill={COR.ink} stroke={COR.surface} strokeWidth={2} />
        <text x={m.l + 2} y={y(ini) - 10} className="val">
          {eixo(ini)}
        </text>
        {iMin >= 0 && (
          <>
            <circle cx={cx(iMin)} cy={y(sim.min)} r={5} fill={sim.min < 0 ? COR.saida : COR.ink} stroke={COR.surface} strokeWidth={2} />
            {/* Rótulo para dentro do gráfico nas pontas (não encosta no do saldo de partida). */}
            <text
              x={iMin < n / 4 ? cx(iMin) + 8 : iMin > (3 * n) / 4 ? cx(iMin) - 8 : cx(iMin)}
              y={y(sim.min) + 18}
              textAnchor={iMin < n / 4 ? 'start' : iMin > (3 * n) / 4 ? 'end' : 'middle'}
              className="val"
            >
              mín. {eixo(sim.min)}
            </text>
          </>
        )}
        {dias.map((d, i) => (
          <circle key={`p${d.data}`} cx={cx(i)} cy={y(d.fim)} r={cursor === i ? 4 : 2.2} fill={d.fim < 0 ? COR.saida : COR.ink} />
        ))}
        {cursor !== null && <line x1={cx(cursor)} x2={cx(cursor)} y1={m.t} y2={H - m.b} stroke={COR.ink2} strokeWidth={1} opacity={0.4} />}
        {dias.map((d, i) => (
          <rect
            key={`h${d.data}`}
            x={m.l + bw * i}
            y={m.t}
            width={bw}
            height={H - m.t - m.b}
            fill="transparent"
            style={{ cursor: 'pointer' }}
            onClick={() => onDia(d.data === diaSel ? null : d.data)}
            onMouseMove={(ev) => {
              setCursor(i);
              mostrar(ev, `${semana(d.n)}, ${dm(d.data)}${d.util ? '' : ' · fim de semana'}`, [
                ['Saldo no início', brl(d.ini)],
                ['Entradas', brl(d.ent)],
                ...(d.entM > 0 ? [['· manuais do Horizon', brl(d.entM)]] : []),
                ['Saídas', brl(-d.sai)],
                ...(d.saiM > 0 ? [['· manuais do Horizon', brl(-d.saiM)]] : []),
                ['Saldo no fim', brl(d.fim)],
              ]);
            }}
            onMouseLeave={() => {
              setCursor(null);
              esconder();
            }}
          />
        ))}
      </svg>
    </div>
  );
}
