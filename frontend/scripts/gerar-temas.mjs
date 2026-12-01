// Gera src/styles/temas.css (Aparência: menu do usuário › Aparência) a partir das paletas do próprio Tailwind.
// Rodar de novo depois de mexer aqui: node scripts/gerar-temas.mjs
//
// Como funciona: o Tailwind v4 compila cada classe de cor como var(--color-…) — .bg-gray-50 vira
// background-color: var(--color-gray-50). Os temas só redefinem essas variáveis sob atributos do <html>
// (data-modo / data-destaque, gravados por src/tema/tema.js), então todas as telas seguem sem mudar nenhuma classe.
//
// O Claro/Azul (sem atributo nenhum) é exatamente o visual de antes: nada aqui vale sem data-modo/data-destaque.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
const theme = readFileSync(join(raiz, 'node_modules/tailwindcss/theme.css'), 'utf8');
const pal = {};
for (const [, hue, n, v] of theme.matchAll(/--color-([a-z]+)-(\d+):\s*([^;]+);/g)) (pal[hue] ??= {})[n] = v.trim();

const TONS = ['50', '100', '200', '300', '400', '500', '600', '700', '800', '900', '950'];
const STATUS = ['red', 'amber', 'emerald', 'green', 'blue', 'sky', 'violet', 'orange', 'indigo', 'rose', 'purple', 'yellow', 'teal', 'cyan', 'lime', 'pink', 'fuchsia'];
// O primary do projeto só tem estes tons no @theme (index.css); os outros (200/300/400/800) não geram classe.
const TONS_PRIMARY = ['50', '100', '500', '600', '700'];
const DESTAQUES = { verde: 'emerald', grafite: 'slate', roxo: 'violet', laranja: 'orange' };
const AZUL = { 50: '#eff6ff', 100: '#dbeafe', 500: '#3b82f6', 600: '#2563eb', 700: '#1d4ed8' };

const linhas = [];
const out = (s = '') => linhas.push(s);
const bloco = (sel, decl) => {
  out(`${sel} {`);
  for (const [k, v] of decl) out(`  ${k}: ${v};`);
  out('}');
};
const esc = (cls) => cls.replace(/[:/]/g, (c) => `\\${c}`);

out('/* GERADO por frontend/scripts/gerar-temas.mjs — não editar à mão. Aparência do sistema (src/tema/tema.js). */');
out();

// ---------- Cor de destaque ----------
out('/* Cor de destaque: troca a escala primary (botões, abas, menu, links). --fixo-primary-* guarda o tom original');
out('   do destaque para o modo Escuro manter os fundos saturados dos botões. */');
bloco(':root', TONS_PRIMARY.map((t) => [`--fixo-primary-${t}`, AZUL[t]]));
for (const [nome, hue] of Object.entries(DESTAQUES)) {
  bloco(
    `html[data-destaque='${nome}']`,
    TONS_PRIMARY.flatMap((t) => [
      [`--color-primary-${t}`, pal[hue][t]],
      [`--fixo-primary-${t}`, pal[hue][t]],
    ])
  );
}
out();

// ---------- Alto contraste ----------
out('/* Alto contraste: textos e ícones cinza dois tons mais escuros, bordas mais fortes; cores de status um tom acima. */');
const contraste = [
  ['--color-gray-100', pal.gray['200']],
  ['--color-gray-200', pal.gray['300']],
  ['--color-gray-300', pal.gray['400']],
  ['--color-gray-400', pal.gray['600']],
  ['--color-gray-500', pal.gray['700']],
  ['--color-gray-600', pal.gray['800']],
  ['--color-gray-700', pal.gray['900']],
  ['--color-gray-800', pal.gray['950']],
  ['--color-gray-900', '#000'],
  ['--color-app-bg', '#e3e6ea'],
];
for (const h of STATUS) {
  for (const [de, para] of [
    ['500', '600'],
    ['600', '700'],
    ['700', '800'],
    ['800', '900'],
  ]) {
    contraste.push([`--color-${h}-${de}`, pal[h][para]]);
  }
}
bloco("html[data-modo='contraste']", contraste);
out();

// ---------- Escuro ----------
out('/* Escuro. Superfície = cartões (bg-white); app-bg = fundo da página.');
out('   Cinzas invertidos (texto escuro vira claro, fundo claro vira escuro). Cores de status: 50–300 viram tintas');
out('   escuras (fundos de etiqueta/alerta) e 600–900 viram tons claros (texto legível no escuro); os fundos');
out('   saturados (bg-*-600…950, botões com texto branco) voltam ao tom original por classe, logo abaixo. */');
const SUP = 'oklch(21.5% 0.022 262)';
const cinzaEscuro = {
  50: 'oklch(24.5% 0.022 262)',
  100: 'oklch(27.5% 0.024 262)',
  200: 'oklch(32% 0.026 262)',
  300: 'oklch(40% 0.028 262)',
  400: 'oklch(58% 0.025 262)',
  500: 'oklch(68% 0.022 262)',
  600: 'oklch(76% 0.018 262)',
  700: 'oklch(84% 0.012 262)',
  800: 'oklch(90% 0.008 262)',
  900: 'oklch(95% 0.004 262)',
  950: 'oklch(98% 0.002 262)',
};
const tinta = (cor, pct) => `color-mix(in srgb, ${cor} ${pct}%, ${SUP})`;
const escuro = [
  ['color-scheme', 'dark'],
  ['--tema-superficie', SUP],
  ['--color-app-bg', 'oklch(16.5% 0.02 262)'],
  ['--shadow-card', '0 1px 2px rgba(0, 0, 0, 0.4), 0 4px 12px rgba(0, 0, 0, 0.35)'],
  ...TONS.map((t) => [`--color-gray-${t}`, cinzaEscuro[t]]),
  ...TONS.map((t) => [`--color-slate-${t}`, cinzaEscuro[t]]),
];
for (const h of STATUS) {
  const p = pal[h];
  escuro.push(
    [`--color-${h}-50`, tinta(p['600'], 14)],
    [`--color-${h}-100`, tinta(p['600'], 24)],
    [`--color-${h}-200`, tinta(p['500'], 38)],
    [`--color-${h}-300`, tinta(p['500'], 58)],
    [`--color-${h}-600`, p['400']],
    [`--color-${h}-700`, p['300']],
    [`--color-${h}-800`, p['200']],
    [`--color-${h}-900`, p['100']],
    [`--color-${h}-950`, p['50']]
  );
}
// primary: só os tons existentes; o 600/700 claro vale para texto/borda, o fundo do botão volta pelo --fixo.
escuro.push(
  ['--color-primary-50', tinta('var(--fixo-primary-600)', 16)],
  ['--color-primary-100', tinta('var(--fixo-primary-600)', 28)],
  ['--color-primary-600', 'color-mix(in oklch, var(--fixo-primary-500) 70%, white)'],
  ['--color-primary-700', 'color-mix(in oklch, var(--fixo-primary-500) 50%, white)']
);
bloco("html[data-modo='escuro']", escuro);
out();

const E = "html[data-modo='escuro']";
out('/* Escuro: cartões brancos viram superfície (o branco de texto e os véus bg-white/10 sobre fundos coloridos ficam). */');
out(`${E} .bg-white,`);
out(`${E} .hover\\:bg-white:hover {`);
out('  background-color: var(--tema-superficie);');
out('}');
for (const a of [60, 70, 80, 90, 95]) {
  out(`${E} .bg-white\\/${a},`);
  out(`${E} .hover\\:bg-white\\/${a}:hover {`);
  out(`  background-color: color-mix(in oklch, var(--tema-superficie) ${a}%, transparent);`);
  out('}');
}
out();

out('/* Escuro: fundos saturados voltam ao tom original (botões e marcadores com texto branco). */');
const regraFundo = (cls, valor) => {
  out(`${E} .${esc(cls)},`);
  out(`${E} .${esc('hover:' + cls)}:hover {`);
  out(`  background-color: ${valor};`);
  out('}');
};
for (const h of STATUS) for (const t of ['600', '700', '800', '900', '950']) regraFundo(`bg-${h}-${t}`, pal[h][t]);
for (const t of ['600', '700']) regraFundo(`bg-primary-${t}`, `var(--fixo-primary-${t})`);
// Cinzas escuros como fundo (tooltips, botões escuros, véus de modal) continuam escuros.
for (const t of ['600', '700', '800', '900', '950']) regraFundo(`bg-gray-${t}`, pal.gray[t]);
for (const a of [50, 60, 95]) {
  out(`${E} .bg-gray-900\\/${a} {`);
  out(`  background-color: color-mix(in oklch, ${pal.gray['950']} ${a}%, transparent);`);
  out('}');
}
out();

out('/* Elementos que imitam algo de fora (prévia de WhatsApp/e-mail, miniaturas) ficam sempre no Claro. */');
const claro = [['color-scheme', 'light'], ['--color-app-bg', '#edeff2'], ...TONS.map((t) => [`--color-gray-${t}`, pal.gray[t]])];
for (const h of STATUS) for (const t of TONS) claro.push([`--color-${h}-${t}`, pal[h][t]]);
for (const t of TONS_PRIMARY) claro.push([`--color-primary-${t}`, `var(--fixo-primary-${t})`]);
bloco('html .tema-claro-fixo', claro);
out(`${E} .tema-claro-fixo .bg-white {`);
out('  background-color: #fff;');
out('}');

writeFileSync(join(raiz, 'src/styles/temas.css'), linhas.join('\n') + '\n');
console.log('src/styles/temas.css:', linhas.length, 'linhas');
