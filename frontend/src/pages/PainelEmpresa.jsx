import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabaseSaaS } from '../config/supabaseClientSaaS';
import { IDIOMAS_ADMIN, IDIOMA_ADMIN_PADRAO, idiomaAdminPorNavegador, traduzirAdmin } from '../config/traducoesAdmin';
import Dashboard from './tenant/Dashboard';
import Clientes from './tenant/Clientes';
import Fidelidade from './tenant/Fidelidade';
import Aniversariantes from './tenant/Aniversariantes';
import Profissionais from './tenant/Profissionais';
import Servicos from './tenant/Servicos';
import Visual from './tenant/Visual';
import HorariosProfissionais from './tenant/HorariosProfissionais';
import Agenda from './tenant/Agenda';
import Comandas from './tenant/Comandas';
import Caixa from './tenant/Caixa';
import MinhaComissao from './tenant/MinhaComissao';
import ClientesAusentes from './tenant/ClientesAusentes';
import MeusBonus from './tenant/MeusBonus';

// Painel administrativo MULTI-TENANT do Kaizen Flow App — Dashboard,
// Clientes, Fidelidade, Aniversariantes, Profissionais, Serviços, Identidade
// Visual, Horário de Trabalho, Agenda, Comandas e Caixa já portados; falta
// OrdemChegada e a página pública de agendamento (slug/subdomínio).
//
// Login separado do /admin (que continua servindo só a barbearia do
// Marco, no projeto de produção antigo) — aqui a autenticação e os dados
// são sempre do projeto kaizen-saas, isolados por empresa via RLS.

// Primeiro acesso / esqueci minha senha (2026-12-10): o link do convite e o
// de recuperação abrem o painel já logado. Capturamos o endereço logo no
// carregamento (antes do supabase-js limpar o #access_token) para mostrar a
// tela "Crie sua senha" em vez de deixar a pessoa sem senha.
const ENDERECO_INICIAL = typeof window !== 'undefined' ? window.location.search + window.location.hash : '';
const VEIO_PARA_DEFINIR_SENHA = /primeiro_acesso=1|redefinir_senha=1|type=invite|type=recovery/.test(ENDERECO_INICIAL);

const TEXTOS_SENHA = {
  'pt-BR': {
    titulo: 'Crie sua senha',
    corpo: 'Escolha uma senha para entrar no painel nas próximas vezes.',
    senha: 'Nova senha (mínimo 6 caracteres)',
    repetir: 'Repita a senha',
    salvar: 'Salvar senha e entrar',
    diferentes: 'As duas senhas não são iguais.',
    esqueci: 'Esqueci minha senha',
    recuperarTitulo: 'Criar nova senha',
    recuperarCorpo: 'Digite o e-mail da sua conta. Vamos enviar um link para você criar uma nova senha.',
    enviarLink: 'Enviar link',
    linkEnviado: 'Se esse e-mail tiver conta, enviamos o link para criar uma nova senha. Confira também o spam.',
    voltarLogin: 'Voltar para o login',
  },
  en: {
    titulo: 'Create your password',
    corpo: 'Choose a password to sign in to your dashboard next time.',
    senha: 'New password (at least 6 characters)',
    repetir: 'Repeat the password',
    salvar: 'Save password and continue',
    diferentes: 'The two passwords do not match.',
    esqueci: 'Forgot my password',
    recuperarTitulo: 'Create a new password',
    recuperarCorpo: 'Enter your account email. We will send you a link to create a new password.',
    enviarLink: 'Send link',
    linkEnviado: 'If this email has an account, we sent a link to create a new password. Please also check your spam folder.',
    voltarLogin: 'Back to sign in',
  },
  ja: {
    titulo: 'パスワードを設定',
    corpo: '次回からダッシュボードにログインするためのパスワードを決めてください。',
    senha: '新しいパスワード(6文字以上)',
    repetir: 'もう一度入力',
    salvar: '保存してはじめる',
    diferentes: '2つのパスワードが一致しません。',
    esqueci: 'パスワードを忘れた場合',
    recuperarTitulo: '新しいパスワードを作成',
    recuperarCorpo: 'アカウントのメールアドレスを入力してください。新しいパスワードを作成するリンクをお送りします。',
    enviarLink: 'リンクを送信',
    linkEnviado: 'このメールアドレスのアカウントがあれば、新しいパスワードを作成するリンクを送信しました。迷惑メールフォルダもご確認ください。',
    voltarLogin: 'ログインに戻る',
  },
};
const textosSenha = (idioma) => TEXTOS_SENHA[idioma] || TEXTOS_SENHA['pt-BR'];

const CHAVES_ABAS = [
  { key: 'dashboard', labelChave: 'nav.dashboard', admin: true, restrito: false },
  { key: 'clientes', labelChave: 'nav.clientes', admin: true, restrito: false },
  { key: 'fidelidade', labelChave: 'nav.fidelidade', admin: true, restrito: false },
  { key: 'aniversariantes', labelChave: 'nav.aniversariantes', admin: true, restrito: false },
  { key: 'profissionais', labelChave: 'nav.profissionais', admin: true, restrito: false },
  { key: 'servicos', labelChave: 'nav.servicos', admin: true, restrito: false },
  { key: 'visual', labelChave: 'nav.visual', admin: true, restrito: false },
  { key: 'horarios', labelChave: 'nav.horarios', admin: true, restrito: false },
  { key: 'agenda', labelChave: 'nav.agenda', admin: true, restrito: true },
  { key: 'comandas', labelChave: 'nav.comandas', admin: true, restrito: true },
  { key: 'caixa', labelChave: 'nav.caixa', admin: true, restrito: false },
  { key: 'minhaComissao', labelChave: 'nav.minhaComissao', admin: false, restrito: true },
  { key: 'clientesAusentes', labelChave: 'nav.clientesAusentes', admin: true, restrito: false },
  { key: 'meusBonus', labelChave: 'nav.meusBonus', admin: true, restrito: false },
];
// Visão do Profissional (2026-10-14): login com role='profissional' só vê
// Agenda, Comandas e Minha Comissão — igual ao profissional_restrito que já
// existe no Kaizen Barber Shop (AdminLogin.jsx), replicado aqui pro SaaS.

const estilos = {
  pagina: { minHeight: '100vh', background: '#1a1a1a', color: '#e8e8e8', fontFamily: 'system-ui, sans-serif' },
  centralizado: { display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '100vh', padding: '20px' },
  cartao: { background: '#2d2d2d', border: '2px solid #d4af37', borderRadius: '12px', padding: '40px', maxWidth: '380px', width: '100%' },
  input: { width: '100%', padding: '12px', marginBottom: '14px', background: '#1a1a1a', border: '1px solid #d4af37', borderRadius: '6px', color: '#e8e8e8', boxSizing: 'border-box' },
  botao: { width: '100%', padding: '12px', background: '#d4af37', color: '#1a1a1a', border: 'none', borderRadius: '6px', fontWeight: 'bold', cursor: 'pointer', marginBottom: '10px' },
  botaoSecundario: { width: '100%', padding: '12px', background: 'transparent', color: '#d4af37', border: '1px solid #d4af37', borderRadius: '6px', cursor: 'pointer' },
  header: { padding: '16px 20px', borderBottom: '1px solid #333', display: 'flex', justifyContent: 'space-between', alignItems: 'center' },
  seletorIdioma: { display: 'flex', justifyContent: 'center', gap: '6px', padding: '10px 0', borderBottom: '1px solid #333' },
  botaoIdioma: { padding: '4px 10px', borderRadius: '999px', border: '1px solid #d4af37', background: 'transparent', color: '#d4af37', fontWeight: 'bold', fontSize: '11px', cursor: 'pointer' },
  botaoIdiomaAtivo: { background: '#d4af37', color: '#1a1a1a' },
  main: { paddingBottom: '76px' },
  nav: { position: 'fixed', bottom: 0, left: 0, right: 0, display: 'flex', background: '#2d2d2d', borderTop: '1px solid #333' },
  navItem: { flex: 1, padding: '10px 4px', textAlign: 'center', background: 'none', border: 'none', color: '#999', cursor: 'pointer', fontSize: '11px' },
  navItemAtivo: { color: '#d4af37' },
  navIcone: { display: 'block', fontSize: '18px', marginBottom: '2px' },
};

function SeletorIdioma({ idioma, mudarIdioma, estilo }) {
  return (
    <div style={{ ...estilos.seletorIdioma, ...estilo }}>
      {IDIOMAS_ADMIN.map((op) => (
        <button
          key={op.codigo}
          type="button"
          onClick={() => mudarIdioma(op.codigo)}
          style={{ ...estilos.botaoIdioma, ...(idioma === op.codigo ? estilos.botaoIdiomaAtivo : {}) }}
        >
          {op.rotulo}
        </button>
      ))}
    </div>
  );
}

function TelaCarregando({ t }) {
  return <div style={{ ...estilos.pagina, ...estilos.centralizado, color: '#d4af37' }}>{t('login.carregando')}</div>;
}

function TelaAguardandoVinculo({ email, aoSair, t }) {
  return (
    <div style={{ ...estilos.pagina, ...estilos.centralizado }}>
      <div style={estilos.cartao}>
        <h2 style={{ color: '#d4af37', marginBottom: '10px' }}>{t('painel.vinculoTitulo')}</h2>
        <p style={{ color: '#ccc', fontSize: '14px', marginBottom: '20px' }}>
          {t('painel.vinculoCorpo', { email })}
        </p>
        <button style={estilos.botao} onClick={aoSair}>{t('painel.sair')}</button>
      </div>
    </div>
  );
}

function TelaAssinaturaCancelada({ empresa, aoSair, t }) {
  return (
    <div style={{ ...estilos.pagina, ...estilos.centralizado }}>
      <div style={estilos.cartao}>
        <h2 style={{ color: '#f87171', marginBottom: '10px' }}>{t('painel.canceladaTitulo')}</h2>
        <p style={{ color: '#ccc', fontSize: '14px', marginBottom: '20px' }}>
          {t('painel.canceladaCorpo', { empresa: empresa?.nome || 'sua barbearia' })}
          {empresa?.observacao_status ? ` (${empresa.observacao_status})` : ''}
        </p>
        <a href="/cadastro" style={{ ...estilos.botao, display: 'block', textAlign: 'center', textDecoration: 'none', boxSizing: 'border-box' }}>
          {t('painel.reativarAssinatura')}
        </a>
        <button style={estilos.botaoSecundario} onClick={aoSair}>{t('painel.sair')}</button>
      </div>
    </div>
  );
}

function TelaDefinirSenha({ idioma, mudarIdioma, t, aoConcluir }) {
  const ts = textosSenha(idioma);
  const [senha, setSenha] = useState('');
  const [repetir, setRepetir] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');

  const salvar = async (e) => {
    e.preventDefault();
    setErro('');
    if (senha !== repetir) { setErro(ts.diferentes); return; }
    setEnviando(true);
    const { error } = await supabaseSaaS.auth.updateUser({ password: senha });
    setEnviando(false);
    if (error) { setErro(error.message); return; }
    aoConcluir();
  };

  return (
    <div style={{ ...estilos.pagina, ...estilos.centralizado }}>
      <div style={estilos.cartao}>
        <SeletorIdioma idioma={idioma} mudarIdioma={mudarIdioma} estilo={{ borderBottom: 'none', padding: 0, marginBottom: '16px' }} />
        <h2 style={{ color: '#d4af37', textAlign: 'center', marginBottom: '8px' }}>{ts.titulo}</h2>
        <p style={{ color: '#ccc', fontSize: '14px', textAlign: 'center', marginBottom: '20px' }}>{ts.corpo}</p>
        <form onSubmit={salvar}>
          <input style={estilos.input} type="password" autoComplete="new-password" placeholder={ts.senha} value={senha} onChange={(e) => setSenha(e.target.value)} minLength={6} required />
          <input style={estilos.input} type="password" autoComplete="new-password" placeholder={ts.repetir} value={repetir} onChange={(e) => setRepetir(e.target.value)} minLength={6} required />
          {erro && <p style={{ color: '#f87171', fontSize: '13px', marginBottom: '14px' }}>{erro}</p>}
          <button type="submit" style={estilos.botao} disabled={enviando}>
            {enviando ? t('login.aguarde') : ts.salvar}
          </button>
        </form>
      </div>
    </div>
  );
}

function TelaLogin({ idioma, mudarIdioma, t }) {
  const ts = textosSenha(idioma);
  const navigate = useNavigate();
  const [modo, setModo] = useState('login');
  const [nome, setNome] = useState('');
  const [email, setEmail] = useState('');
  const [senha, setSenha] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');
  const [mensagem, setMensagem] = useState('');

  const handleLogin = async (e) => {
    e.preventDefault();
    setErro(''); setMensagem(''); setEnviando(true);
    const { error } = await supabaseSaaS.auth.signInWithPassword({ email, password: senha });
    if (error) setErro(error.message);
    setEnviando(false);
  };

  const handleRecuperar = async (e) => {
    e.preventDefault();
    setErro(''); setMensagem(''); setEnviando(true);
    const { error } = await supabaseSaaS.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/?redefinir_senha=1`,
    });
    setEnviando(false);
    if (error) { setErro(error.message); return; }
    setMensagem(ts.linkEnviado);
  };

  const handleCadastro = async (e) => {
    e.preventDefault();
    setErro(''); setMensagem(''); setEnviando(true);
    const { data, error } = await supabaseSaaS.auth.signUp({
      email, password: senha, options: { data: { nome } },
    });
    setEnviando(false);
    if (error) { setErro(error.message); return; }
    if (data.session) return;
    setMensagem(t('painel.mensagemContaCriada'));
    setModo('login');
  };

  return (
    <div style={{ ...estilos.pagina, ...estilos.centralizado }}>
      <div style={estilos.cartao}>
        <SeletorIdioma idioma={idioma} mudarIdioma={mudarIdioma} estilo={{ borderBottom: 'none', padding: 0, marginBottom: '16px' }} />
        <h2 style={{ color: '#d4af37', textAlign: 'center', marginBottom: '4px' }}>Kaizen Flow App</h2>
        <p style={{ color: '#999', fontSize: '13px', textAlign: 'center', marginBottom: '24px' }}>
          {t('painel.subtitulo')}
        </p>
        {modo === 'recuperar' ? (
          <form onSubmit={handleRecuperar}>
            <p style={{ color: '#ccc', fontSize: '14px', marginBottom: '14px' }}><strong style={{ color: '#d4af37' }}>{ts.recuperarTitulo}</strong><br />{ts.recuperarCorpo}</p>
            <input style={estilos.input} type="email" placeholder={t('login.email')} value={email} onChange={(e) => setEmail(e.target.value)} required />
            {erro && <p style={{ color: '#f87171', fontSize: '13px', marginBottom: '14px' }}>{erro}</p>}
            {mensagem && <p style={{ color: '#4ade80', fontSize: '13px', marginBottom: '14px' }}>{mensagem}</p>}
            <button type="submit" style={estilos.botao} disabled={enviando}>{enviando ? t('login.aguarde') : ts.enviarLink}</button>
            <button type="button" style={estilos.botaoSecundario} onClick={() => { setModo('login'); setErro(''); setMensagem(''); }}>{ts.voltarLogin}</button>
          </form>
        ) : (
        <form onSubmit={modo === 'login' ? handleLogin : handleCadastro}>
          {modo === 'cadastro' && (
            <input style={estilos.input} placeholder={t('login.nome')} value={nome} onChange={(e) => setNome(e.target.value)} required />
          )}
          <input style={estilos.input} type="email" placeholder={t('login.email')} value={email} onChange={(e) => setEmail(e.target.value)} required />
          <input style={estilos.input} type="password" placeholder={t('login.senha')} value={senha} onChange={(e) => setSenha(e.target.value)} minLength={6} required />

          {erro && <p style={{ color: '#f87171', fontSize: '13px', marginBottom: '14px' }}>{erro}</p>}
          {mensagem && <p style={{ color: '#4ade80', fontSize: '13px', marginBottom: '14px' }}>{mensagem}</p>}

          <button type="submit" style={estilos.botao} disabled={enviando}>
            {enviando ? t('login.aguarde') : (modo === 'login' ? t('login.entrar') : t('login.criarConta'))}
          </button>
          <button type="button" style={estilos.botaoSecundario} onClick={() => { setModo(modo === 'login' ? 'cadastro' : 'login'); setErro(''); setMensagem(''); }}>
            {modo === 'login' ? t('login.criarUmaConta') : t('login.jaTenhoConta')}
          </button>
          {modo === 'login' && (
            <button type="button" style={{ ...estilos.botaoSecundario, marginTop: '10px', border: 'none', fontSize: '13px' }} onClick={() => { setModo('recuperar'); setErro(''); setMensagem(''); }}>
              {ts.esqueci}
            </button>
          )}
        </form>
        )}
        <button type="button" style={{ ...estilos.botaoSecundario, marginTop: '14px', border: 'none' }} onClick={() => navigate('/')}>
          {t('painel.voltar')}
        </button>
      </div>
    </div>
  );
}

function PainelPrincipal({ perfil, empresa, profissionalId, aoSair, idioma, mudarIdioma, t }) {
  const ABAS = CHAVES_ABAS.map((a) => ({ ...a, label: t(a.labelChave) }));
  // super_admin (Marco testando como se fosse o dono da empresa) deve
  // ver pelo menos tudo que um admin ve - antes caia na regra de baixo
  // (so restrito: true) e sumia com quase todas as abas, incluindo
  // Horario de Trabalho.
  const ehAdminOuSuperAdmin = perfil?.role === 'admin' || perfil?.role === 'super_admin';
  const abasVisiveis = ABAS.filter((a) => (ehAdminOuSuperAdmin ? a.admin : a.restrito));

  const [abaSelecionada, setAbaSelecionada] = useState(() => abasVisiveis[0]?.key || 'dashboard');

  // Se o papel mudar (ou a aba atual sumir da lista visível), volta pra
  // primeira disponível — mesma proteção que o AdminLogin.jsx (single-tenant)
  // já usa pro profissional restrito.
  useEffect(() => {
    if (abasVisiveis.length > 0 && !abasVisiveis.some((a) => a.key === abaSelecionada)) {
      setAbaSelecionada(abasVisiveis[0].key);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [perfil?.role]);

  return (
    <div style={estilos.pagina}>
      <SeletorIdioma idioma={idioma} mudarIdioma={mudarIdioma} />
      <header style={estilos.header}>
        <div>
          <strong style={{ color: '#d4af37' }}>{empresa?.nome || 'Kaizen Flow App'}</strong>
          <div style={{ fontSize: '12px', color: '#999' }}>{perfil.nome || perfil.email}</div>
        </div>
        <button type="button" style={{ ...estilos.botaoSecundario, width: 'auto', padding: '8px 14px', fontSize: '13px' }} onClick={aoSair}>
          {t('painel.sair')}
        </button>
      </header>

      {empresa?.status === 'inadimplente' && (
        <div style={{ background: '#4a2b1a', color: '#fbbf24', fontSize: '13px', padding: '10px 20px', textAlign: 'center' }}>
          {t('painel.pagamentoPendente')}
        </div>
      )}

      <main style={estilos.main}>
        {abaSelecionada === 'dashboard' && <Dashboard t={t} idioma={idioma} empresaId={perfil.empresa_id} />}
        {abaSelecionada === 'clientes' && <Clientes t={t} idioma={idioma} empresaId={perfil.empresa_id} />}
        {abaSelecionada === 'fidelidade' && <Fidelidade t={t} idioma={idioma} empresaId={perfil.empresa_id} empresa={empresa} />}
        {abaSelecionada === 'aniversariantes' && <Aniversariantes t={t} idioma={idioma} empresaId={perfil.empresa_id} />}
        {abaSelecionada === 'profissionais' && <Profissionais empresa={empresa} empresaId={perfil.empresa_id} idioma={idioma} t={t} />}
        {abaSelecionada === 'servicos' && <Servicos empresa={empresa} empresaId={perfil.empresa_id} idioma={idioma} t={t} />}
        {abaSelecionada === 'visual' && <Visual empresaId={perfil.empresa_id} idioma={idioma} t={t} />}
        {abaSelecionada === 'horarios' && <HorariosProfissionais empresaId={perfil.empresa_id} idioma={idioma} t={t} />}
        {abaSelecionada === 'agenda' && <Agenda empresa={empresa} empresaId={perfil.empresa_id} idioma={idioma} t={t} />}
        {abaSelecionada === 'comandas' && <Comandas empresa={empresa} empresaId={perfil.empresa_id} idioma={idioma} t={t} />}
        {abaSelecionada === 'caixa' && <Caixa empresa={empresa} empresaId={perfil.empresa_id} idioma={idioma} t={t} />}
        {abaSelecionada === 'minhaComissao' && <MinhaComissao empresa={empresa} empresaId={perfil.empresa_id} profissionalId={profissionalId} idioma={idioma} t={t} />}
        {abaSelecionada === 'clientesAusentes' && <ClientesAusentes empresaId={perfil.empresa_id} idioma={idioma} t={t} />}
        {abaSelecionada === 'meusBonus' && <MeusBonus empresa={empresa} idioma={idioma} t={t} />}
      </main>

      <nav style={estilos.nav}>
        {abasVisiveis.map((aba) => (
          <button
            key={aba.key}
            type="button"
            style={{ ...estilos.navItem, ...(abaSelecionada === aba.key ? estilos.navItemAtivo : {}) }}
            onClick={() => setAbaSelecionada(aba.key)}
          >
            <span style={estilos.navIcone}>{aba.icone}</span>
            {aba.label}
          </button>
        ))}
      </nav>
    </div>
  );
}

const CHAVE_IDIOMA_PAINEL_STORAGE = 'kaizen_painel_idioma';

export default function PainelEmpresa() {
  const [carregando, setCarregando] = useState(true);
  const [session, setSession] = useState(null);
  const [perfil, setPerfil] = useState(null);
  const [empresa, setEmpresa] = useState(null);
  const [profissionalId, setProfissionalId] = useState(null);
  const [definirSenha, setDefinirSenha] = useState(VEIO_PARA_DEFINIR_SENHA);

  // Idioma: detecta automaticamente pt-BR / en / ja pelo idioma do
  // navegador na primeira visita; depois disso, a escolha manual (seletor
  // no topo) tem prioridade e fica salva no localStorage. Vale tanto pra
  // tela de login quanto pro painel depois de entrar.
  const [idioma, setIdioma] = useState(() => {
    try {
      const salvo = localStorage.getItem(CHAVE_IDIOMA_PAINEL_STORAGE);
      if (salvo) return salvo;
    } catch {
      // localStorage indisponível — segue pra detecção pelo navegador.
    }
    return idiomaAdminPorNavegador() || IDIOMA_ADMIN_PADRAO;
  });
  const t = (chave, valores) => traduzirAdmin(idioma, chave, valores);
  const mudarIdioma = (novoIdioma) => {
    setIdioma(novoIdioma);
    try {
      localStorage.setItem(CHAVE_IDIOMA_PAINEL_STORAGE, novoIdioma);
    } catch {
      // sem localStorage, só não persiste entre sessões.
    }
  };

  useEffect(() => {
    supabaseSaaS.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setCarregando(false);
    });
    const { data: listener } = supabaseSaaS.auth.onAuthStateChange((evento, novaSession) => {
      if (evento === 'PASSWORD_RECOVERY') setDefinirSenha(true);
      setSession(novaSession);
    });
    return () => listener.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!session?.user) { setPerfil(null); setEmpresa(null); setProfissionalId(null); return; }

    let cancelado = false;
    (async () => {
      const { data: perfilData } = await supabaseSaaS
        .from('usuarios')
        .select('nome, email, role, empresa_id')
        .eq('id', session.user.id)
        .maybeSingle();
      if (cancelado) return;
      setPerfil(perfilData || { email: session.user.email, role: null, empresa_id: null });

      if (perfilData?.empresa_id) {
        const { data: empresaData } = await supabaseSaaS
          .from('empresas')
          .select('id, nome, slug, plano, moeda, status, profissionais_extras, observacao_status')
          .eq('id', perfilData.empresa_id)
          .maybeSingle();
        if (!cancelado) setEmpresa(empresaData);
      }

      // Visão do Profissional: descobre qual linha de profissionais está
      // ligada a este login, pra filtrar a própria comissão (Minha
      // Comissão) sem depender do que o front manda.
      if (perfilData?.role === 'profissional') {
        const { data: profissionalData } = await supabaseSaaS
          .from('profissionais')
          .select('id')
          .eq('usuario_id', session.user.id)
          .maybeSingle();
        if (!cancelado) setProfissionalId(profissionalData?.id || null);
      } else if (!cancelado) {
        setProfissionalId(null);
      }
    })();

    return () => { cancelado = true; };
  }, [session]);

  const handleSair = async () => {
    await supabaseSaaS.auth.signOut();
  };

  if (carregando) return <TelaCarregando t={t} />;
  if (!session) return <TelaLogin idioma={idioma} mudarIdioma={mudarIdioma} t={t} />;
  if (definirSenha) {
    return (
      <TelaDefinirSenha
        idioma={idioma}
        mudarIdioma={mudarIdioma}
        t={t}
        aoConcluir={() => {
          setDefinirSenha(false);
          try { window.history.replaceState(null, '', window.location.pathname); } catch { /* sem history */ }
        }}
      />
    );
  }
  if (!perfil) return <TelaCarregando t={t} />;
  if (!perfil.empresa_id) return <TelaAguardandoVinculo email={perfil.email} aoSair={handleSair} t={t} />;
  if (empresa?.status === 'cancelado') return <TelaAssinaturaCancelada empresa={empresa} aoSair={handleSair} t={t} />;

  return <PainelPrincipal perfil={perfil} empresa={empresa} profissionalId={profissionalId} aoSair={handleSair} idioma={idioma} mudarIdioma={mudarIdioma} t={t} />;
}
