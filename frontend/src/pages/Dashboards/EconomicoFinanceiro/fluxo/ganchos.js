import { createContext, useContext, useLayoutEffect, useRef, useState } from 'react';

// Peças compartilhadas pelos gráficos e seções do painel do Fluxo de Caixa.

// Mesmas cores dos tokens de painel.css, como var(--token, #cor): o SVG (Chromium/Firefox/Safari atuais) lê var() nos
// atributos, então o modo Escuro da Aparência (styles/index.css redefine os tokens no .painel-cfo) chega aos gráficos;
// fora do .painel-cfo vale a cor de reserva, a mesma de antes.
export const COR = {
  ink: 'var(--ink, #13202a)',
  ink2: 'var(--ink-2, #44525c)',
  muted: 'var(--muted, #6b7780)',
  grid: 'var(--grid, #e3e8eb)',
  surface: 'var(--surface, #fbfcfc)',
  surface2: 'var(--surface-2, #f2f5f6)',
  accent: 'var(--accent, #1d5c8a)',
  entrada: 'var(--s-in, #2a78d6)',
  cenario: 'var(--s-scen, #eb6834)',
  saida: 'var(--s-out, #e34948)',
  neutro: 'var(--s-neutral, #9aa6ae)',
  crit: 'var(--crit, #d03b3b)',
  critInk: 'var(--crit-ink, #b42d2d)',
};

// Dica flutuante (.cfo-tip): mostrar(evento, título, [[rótulo, valor], ...]) / esconder().
export const DicaCtx = createContext({ mostrar: () => {}, esconder: () => {} });
export const useDica = () => useContext(DicaCtx);

// Largura do quadro (ResizeObserver) — os gráficos desenham na largura exata.
export function useLargura(minimo = 320) {
  const ref = useRef(null);
  const [largura, setLargura] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    setLargura(el.clientWidth);
    const ro = new ResizeObserver(() => setLargura(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, Math.max(minimo, largura)];
}

// Sumário das análises: abrirSumario(aba) abre a janela direto na aba da seção (o "?" de cada título).
export const SumarioCtx = createContext(() => {});
export const useSumario = () => useContext(SumarioCtx);
