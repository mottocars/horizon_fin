import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, Search, Users as UsersIcon, Crown, User as UserIcon, LogOut } from 'lucide-react';
import Card from '../../components/Card';
import Button from '../../components/Button';
import Pagination from '../../components/Pagination';
import SearchableSelect from '../../components/SearchableSelect';
import Modal from '../../components/Modal';
import { listUsuarios, encerrarSessoesDeTodos } from '../../api/usuarios.api';
import { useAuth } from '../../auth/AuthContext';
import { podeCriarUsuario } from '../../utils/permissoes';

const LIMIT = 8;

const PERMISSAO_INFO = {
  MASTER: { label: 'Master', className: 'bg-purple-50 text-purple-600', Icon: Crown },
  BASICO: { label: 'Básico', className: 'bg-gray-100 text-gray-600', Icon: UserIcon },
};

export default function UsuariosList() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const podeCriar = podeCriarUsuario(user);
  // Só Master vê usuários de todas as empresas — Básico só
  // enxergam quem é da própria empresa, e nem faz sentido mostrar a coluna
  // Empresa pra eles (é sempre a mesma).
  const isMaster = user?.permissao === 'MASTER';
  const [usuarios, setUsuarios] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, totalPages: 1 });
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('todos');
  const [loading, setLoading] = useState(false);
  // Encerrar sessões de todos: null = fechado; { etapa: 'confirmar' | 'feito', ... }
  const [encerrar, setEncerrar] = useState(null);

  async function confirmarEncerrar() {
    setEncerrar({ etapa: 'confirmar', salvando: true });
    try {
      const r = await encerrarSessoesDeTodos();
      setEncerrar({ etapa: 'feito', usuariosAtivos: r.usuariosAtivos });
    } catch (err) {
      setEncerrar({ etapa: 'confirmar', erro: err.response?.data?.message || 'Não foi possível encerrar as sessões.' });
    }
  }

  // O backend já restringe sozinho (empresas em comum + esconde Master) —
  // não precisa mandar nenhum filtro daqui.
  const loadUsuarios = useCallback(async (page, searchTerm, status) => {
    setLoading(true);
    try {
      const ativo = status === 'ativos' ? true : status === 'inativos' ? false : undefined;
      const result = await listUsuarios({ page, limit: LIMIT, search: searchTerm, ativo });
      setUsuarios(result.data);
      setPagination(result.pagination);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timeout = setTimeout(() => {
      loadUsuarios(1, search, statusFilter);
    }, 300);
    return () => clearTimeout(timeout);
  }, [search, statusFilter, loadUsuarios]);

  return (
    <div className="space-y-4">
      <Card className="rounded-tl-none">
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-1 flex-col gap-3 sm:flex-row sm:items-center">
            <div className="relative w-full sm:max-w-xs">
              <Search
                size={16}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-400"
              />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar por nome, e-mail ou usuário..."
                className="w-full rounded-lg border border-gray-200 py-2 pl-9 pr-3 text-sm focus:outline-none focus:ring-2 focus:ring-primary-100"
              />
            </div>
            <div className="w-40">
              <SearchableSelect
                value={statusFilter}
                onChange={setStatusFilter}
                options={[
                  { value: 'todos', label: 'Todos' },
                  { value: 'ativos', label: 'Ativos' },
                  { value: 'inativos', label: 'Inativos' },
                ]}
                clearable={false}
              />
            </div>
          </div>
          <div className="flex items-center gap-2">
            {isMaster && (
              <Button variant="secondary" onClick={() => setEncerrar({ etapa: 'confirmar' })}>
                <LogOut size={16} />
                Encerrar sessões
              </Button>
            )}
            {podeCriar && (
              <Button onClick={() => navigate('/cadastros/usuarios/novo')}>
                <Plus size={16} />
                Novo Usuário
              </Button>
            )}
          </div>
        </div>

        {loading ? (
          <div className="py-12 text-center text-sm text-gray-400">Carregando...</div>
        ) : usuarios.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-12 text-center text-sm text-gray-400">
            <UsersIcon size={28} className="text-gray-300" />
            Nenhum usuário encontrado.
          </div>
        ) : (
          <>
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-gray-100 text-xs uppercase tracking-wide text-gray-400">
                  <th className="py-3 font-medium">Nome</th>
                  {isMaster && <th className="py-3 font-medium">Empresas</th>}
                  <th className="py-3 font-medium">Permissão</th>
                  <th className="py-3 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {usuarios.map((usuario) => {
                  const permissao = PERMISSAO_INFO[usuario.permissao] || PERMISSAO_INFO.BASICO;
                  const PermissaoIcon = permissao.Icon;
                  // Ninguém pode se editar por aqui — evita o usuário mudar
                  // a própria permissão/telas e se dar mais acesso do que devia.
                  const isSelf = String(usuario.id) === String(user?.id);
                  return (
                    <tr
                      key={usuario.id}
                      onClick={isSelf ? undefined : () => navigate(`/cadastros/usuarios/${usuario.id}`)}
                      title={isSelf ? 'Você não pode editar seu próprio usuário por aqui.' : undefined}
                      className={`border-b border-gray-50 last:border-0 ${
                        isSelf ? 'cursor-default' : 'cursor-pointer hover:bg-gray-50'
                      }`}
                    >
                      <td className="py-3">
                        <div className="flex items-center gap-2.5">
                          <div className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-primary-50 text-primary-600">
                            {usuario.avatar_url ? (
                              <img src={usuario.avatar_url} alt="" className="h-full w-full object-cover" />
                            ) : (
                              <UserIcon size={14} />
                            )}
                          </div>
                          <div>
                            <div className="flex items-center gap-1.5 text-gray-900">
                              {usuario.nome}
                              {isSelf && (
                                <span className="inline-flex items-center rounded-full bg-gray-100 px-1.5 py-0.5 text-[10px] font-medium text-gray-500">
                                  Você
                                </span>
                              )}
                            </div>
                            <div className="text-xs text-gray-400">
                              {usuario.email}
                              {usuario.username && ` · @${usuario.username}`}
                            </div>
                          </div>
                        </div>
                      </td>
                      {isMaster && (
                        <td className="py-3 text-gray-600">
                          {usuario.permissao === 'MASTER'
                            ? 'Todas as empresas'
                            : usuario.empresa_nomes?.length
                              ? usuario.empresa_nomes.join(', ')
                              : '—'}
                        </td>
                      )}
                      <td className="py-3">
                        <span
                          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${permissao.className}`}
                        >
                          <PermissaoIcon size={12} />
                          {permissao.label}
                        </span>
                      </td>
                      <td className="py-3">
                        <span
                          className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-medium ${
                            usuario.ativo ? 'bg-emerald-50 text-emerald-600' : 'bg-gray-100 text-gray-500'
                          }`}
                        >
                          {usuario.ativo ? 'Ativo' : 'Inativo'}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <Pagination
              page={pagination.page}
              totalPages={pagination.totalPages}
              onChange={(page) => loadUsuarios(page, search, statusFilter)}
            />
          </>
        )}
      </Card>

      <Modal open={!!encerrar} title="Encerrar sessões de todos" onClose={() => !encerrar?.salvando && setEncerrar(null)}>
        {encerrar?.etapa === 'feito' ? (
          <div className="space-y-4 text-sm text-gray-600">
            <p>
              Pronto. As sessões de {encerrar.usuariosAtivos} usuário{encerrar.usuariosAtivos === 1 ? '' : 's'} ativo
              {encerrar.usuariosAtivos === 1 ? '' : 's'} foram encerradas: cada navegador ou celular aberto volta para o login
              na próxima ação.
            </p>
            <p>Você continua conectado neste navegador.</p>
            <div className="flex justify-end">
              <Button onClick={() => setEncerrar(null)}>Fechar</Button>
            </div>
          </div>
        ) : (
          <div className="space-y-4 text-sm text-gray-600">
            <p>
              Todos os usuários, de todas as empresas, serão desconectados e precisarão entrar de novo com usuário e senha.
              Inclui os seus outros aparelhos — só este navegador continua conectado.
            </p>
            <p>Use em caso de suspeita de acesso indevido. As conexões de IA (Claude) e as chaves da API não são afetadas.</p>
            {encerrar?.erro && <p className="text-red-600">{encerrar.erro}</p>}
            <div className="flex justify-end gap-2">
              <Button variant="secondary" disabled={encerrar?.salvando} onClick={() => setEncerrar(null)}>
                Cancelar
              </Button>
              <Button variant="danger" loading={encerrar?.salvando} onClick={confirmarEncerrar}>
                <LogOut size={16} />
                Encerrar sessões
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
