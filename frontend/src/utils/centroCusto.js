// Nome do centro de custo para mostrar na tela: o apelido (Cadastros › Centros de Custos), se tiver,
// senão o nome original do Sienge. Mesma regra do backend: COALESCE(NULLIF(TRIM(apelido), ''), name).
export function nomeCentro(centro) {
  if (!centro) return '';
  return (centro.apelido || '').trim() || centro.name || '';
}
