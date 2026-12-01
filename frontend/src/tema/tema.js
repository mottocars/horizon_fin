// Aparência do sistema (menu do usuário › Aparência): modo e cor de destaque gravados no usuário (usuarios.tema_modo /
// tema_destaque). O tema vira dois atributos no <html> — data-modo e data-destaque — e o styles/index.css redefine as
// variáveis de cor do Tailwind para cada um; todas as classes (bg-gray-50, text-primary-600…) seguem sozinhas.
// O index.html repete esta leitura num script inline, antes do React, para a tela não piscar em claro ao recarregar.

export const MODOS = [
  { id: 'claro', nome: 'Claro' },
  { id: 'escuro', nome: 'Escuro' },
  { id: 'contraste', nome: 'Alto contraste' },
];

export const DESTAQUES = [
  { id: 'azul', nome: 'Azul', cor: '#2563eb' },
  { id: 'verde', nome: 'Verde', cor: '#059669' },
  { id: 'grafite', nome: 'Grafite', cor: '#475569' },
  { id: 'roxo', nome: 'Roxo', cor: '#7c3aed' },
  { id: 'laranja', nome: 'Laranja', cor: '#ea580c' },
];

const MODOS_VALIDOS = new Set(MODOS.map((m) => m.id));
const DESTAQUES_VALIDOS = new Set(DESTAQUES.map((d) => d.id));

// Sem usuário (tela de login) = Claro/Azul, o visual de sempre.
export function aplicarTema(user) {
  const raiz = document.documentElement;
  const modo = MODOS_VALIDOS.has(user?.tema_modo) ? user.tema_modo : 'claro';
  const destaque = DESTAQUES_VALIDOS.has(user?.tema_destaque) ? user.tema_destaque : 'azul';
  if (modo === 'claro') raiz.removeAttribute('data-modo');
  else raiz.setAttribute('data-modo', modo);
  if (destaque === 'azul') raiz.removeAttribute('data-destaque');
  else raiz.setAttribute('data-destaque', destaque);
}
