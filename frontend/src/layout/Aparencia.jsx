import { useState } from 'react';
import { Check } from 'lucide-react';
import Modal from '../components/Modal';
import { useAuth } from '../auth/AuthContext';
import { MODOS, DESTAQUES } from '../tema/tema';

// Miniatura de cada modo: as cores são fixas de propósito (mostram o modo, não o tema atual).
const MINIATURA = {
  claro: { fundo: '#edeff2', cartao: '#ffffff', linha: '#d1d5db', texto: '#111827' },
  escuro: { fundo: '#0b0f17', cartao: '#161b26', linha: '#374151', texto: '#f3f4f6' },
  contraste: { fundo: '#f8f9fa', cartao: '#ffffff', linha: '#6b7280', texto: '#000000' },
};

function Miniatura({ modo, cor }) {
  const m = MINIATURA[modo];
  return (
    <div className="tema-claro-fixo flex h-16 w-full gap-1 rounded-md p-1.5" style={{ background: m.fundo }}>
      <div className="w-3 rounded-sm" style={{ background: cor }} />
      <div className="flex flex-1 flex-col gap-1 rounded-sm p-1.5" style={{ background: m.cartao, border: `1px solid ${m.linha}` }}>
        <div className="h-1.5 w-2/3 rounded-full" style={{ background: m.texto }} />
        <div className="h-1 w-full rounded-full" style={{ background: m.linha }} />
        <div className="h-1 w-4/5 rounded-full" style={{ background: m.linha }} />
        <div className="mt-auto h-2 w-6 rounded-sm" style={{ background: cor }} />
      </div>
    </div>
  );
}

export default function Aparencia({ open, onClose }) {
  const { user, atualizarTema } = useAuth();
  const [erro, setErro] = useState('');
  const modo = user?.tema_modo || 'claro';
  const destaque = user?.tema_destaque || 'azul';
  const corDestaque = DESTAQUES.find((d) => d.id === destaque)?.cor;

  const escolher = (tema) => {
    setErro('');
    atualizarTema({ tema_modo: modo, tema_destaque: destaque, ...tema }).catch(() =>
      setErro('Não foi possível salvar a aparência. Tente de novo.')
    );
  };

  return (
    <Modal open={open} title="Aparência" onClose={onClose} maxWidthClass="max-w-lg">
      <div className="space-y-5">
        <div>
          <p className="mb-2 text-sm font-medium text-gray-700">Modo</p>
          <div className="grid grid-cols-3 gap-3">
            {MODOS.map((m) => {
              const ativo = m.id === modo;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => escolher({ tema_modo: m.id })}
                  className={`rounded-lg border-2 p-2 text-left transition ${
                    ativo ? 'border-primary-600' : 'border-gray-200 hover:border-gray-300'
                  }`}
                >
                  <Miniatura modo={m.id} cor={corDestaque} />
                  <span className="mt-2 flex items-center justify-between text-sm text-gray-700">
                    {m.nome}
                    {ativo && <Check size={15} className="text-primary-600" />}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <p className="mb-2 text-sm font-medium text-gray-700">Cor de destaque</p>
          <div className="flex flex-wrap gap-3">
            {DESTAQUES.map((d) => {
              const ativo = d.id === destaque;
              return (
                <button
                  key={d.id}
                  type="button"
                  title={d.nome}
                  onClick={() => escolher({ tema_destaque: d.id })}
                  className={`flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm ${
                    ativo ? 'border-primary-600 text-gray-900' : 'border-gray-200 text-gray-600 hover:border-gray-300'
                  }`}
                >
                  <span className="flex h-4 w-4 items-center justify-center rounded-full" style={{ background: d.cor }}>
                    {ativo && <Check size={11} color="#fff" strokeWidth={3} />}
                  </span>
                  {d.nome}
                </button>
              );
            })}
          </div>
        </div>

        <p className="text-xs text-gray-500">A escolha vale para todas as telas e fica guardada no seu usuário.</p>
        {erro && <p className="text-sm text-red-600">{erro}</p>}
      </div>
    </Modal>
  );
}
