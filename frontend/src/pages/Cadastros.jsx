import React, { useState, useEffect } from 'react';
import { supabase } from '../supabaseClient';
import { IDIOMA_ADMIN_PADRAO, traduzirAdmin } from '../config/traducoesAdmin';
import { formatarDiasSemanaPt } from '../config/promocoes';

const DIAS_SEMANA_OPCOES = [0, 1, 2, 3, 4, 5, 6]; // 0=domingo..6=sábado (extract(dow) do Postgres)
const CHAVES_DIA = ['diaDom', 'diaSeg', 'diaTer', 'diaQua', 'diaQui', 'diaSex', 'diaSab'];

// ============================================================================
// Módulo de Cadastros — Menu principal (Serviços / Produtos / Pacotes) que
// navega pra telas de listagem (padrão CRUD: pesquisar, criar, editar,
// remover). Navegação em pilha simples via useState (mesmo padrão de
// subView já usado em Agendamentos.jsx), sem depender de rotas.
//
// Os dados vêm de data/cadastrosMockData.js — propositalmente mockados e
// separados da UI. Pra conectar no Supabase de verdade depois, troca só
// os useState(...MOCK) por um useEffect com supabase.from(...).select(...),
// sem precisar mexer no resto do componente.
// ============================================================================

// ---- Sub-componentes de apresentação (recebem tudo via props) ----

function ItemMenuCadastro({ icone, cor, titulo, subtitulo, onClick }) {
  return (
    <div className="cadastros-menu-item" onClick={onClick} role="button" tabIndex={0}>
      <div className="cadastros-menu-icone-circulo" style={{ background: cor }}>{icone}</div>
      <div className="cadastros-menu-corpo">
        <div className="cadastros-menu-titulo">{titulo}</div>
        <div className="cadastros-menu-subtitulo">{subtitulo}</div>
      </div>
      <div className="cadastros-menu-chevron">›</div>
    </div>
  );
}

function CabecalhoLista({ titulo, aoVoltar, aoAdicionar, labelAdicionar }) {
  return (
    <div className="cadastros-lista-header">
      <button type="button" className="cadastros-header-btn-voltar" onClick={aoVoltar} aria-label="Voltar">‹</button>
      <h2 className="cadastros-lista-header-titulo">{titulo}</h2>
      {aoAdicionar ? (
        <button type="button" className="cadastros-header-btn-add" onClick={aoAdicionar} aria-label={labelAdicionar} title={labelAdicionar}>+</button>
      ) : (
        <span className="cadastros-header-espaco" />
      )}
    </div>
  );
}

function BarraBusca({ valor, onChange, placeholder }) {
  return (
    <div className="campo-busca-wrapper cadastros-busca-sticky">
      <span className="campo-busca-icone">🔍</span>
      <input
        type="text"
        className="campo-busca-input"
        placeholder={placeholder}
        value={valor}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

function ItemLista({ titulo, linha2, badge, preco, imagemUrl, onEditar, onDeletar, iconeAcao }) {
  return (
    <div className="cadastros-item-linha">
      {imagemUrl && <img src={imagemUrl} alt="" className="cadastros-item-thumb" />}
      <div className="cadastros-item-corpo" onClick={onEditar}>
        <div className="cadastros-item-titulo">{titulo}</div>
        {linha2 && <div className="cadastros-item-subtitulo">{linha2}</div>}
        {badge}
      </div>
      <div className="cadastros-item-acoes">
        {preco != null && <span className="cadastros-item-preco">¥{Number(preco).toLocaleString('ja-JP')}</span>}
        <button type="button" className="btn-delete" onClick={(e) => { e.stopPropagation(); onDeletar(); }}>{iconeAcao || '🗑️'}</button>
      </div>
    </div>
  );
}

function Cadastros({ t: tProp, idioma: idiomaProp }) {
  const idioma = idiomaProp || IDIOMA_ADMIN_PADRAO;
  const t = tProp || ((chave, valores) => traduzirAdmin(idioma, chave, valores));

  // 'menu' | 'servicos' | 'produtos' | 'pacotesMenu' | 'meusPacotes' | 'vendaPacotes'
  const [tela, setTela] = useState('menu');
  const [busca, setBusca] = useState('');

  // Serviços, Produtos e Meus Pacotes são ligados de verdade ao Supabase.
  // Serviços e Pacotes moram na mesma tabela "servicos" (coluna eh_pacote),
  // que a Agenda e o site público também leem — criar, editar, desativar ou
  // trocar a imagem aqui reflete automaticamente nos dois (ver
  // config/servicos.js > buscarServicosCompletos / buscarPacotesAtivos).
  // Produtos tem sua própria tabela. Venda de Pacotes continua mockada/local
  // por enquanto (histórico de vendas, não catálogo).
  const [servicos, setServicos] = useState([]);
  const [carregandoServicos, setCarregandoServicos] = useState(true);
  const [salvandoServico, setSalvandoServico] = useState(false);

  const [produtos, setProdutos] = useState([]);
  const [carregandoProdutos, setCarregandoProdutos] = useState(true);
  const [salvandoProduto, setSalvandoProduto] = useState(false);

  const [meusPacotes, setMeusPacotes] = useState([]);
  const [carregandoMeusPacotes, setCarregandoMeusPacotes] = useState(true);
  const [salvandoPacote, setSalvandoPacote] = useState(false);

  // Serviços incluídos em cada pacote (pacote_itens): { [pacoteId]: [{ servicoId, quantidade }] }
  const [itensPacotes, setItensPacotes] = useState({});
  // Assinaturas de pacote dos clientes (cartão, Stripe) — Venda de Pacotes
  const [assinaturasPacotes, setAssinaturasPacotes] = useState([]);
  const [carregandoAssinaturasPacotes, setCarregandoAssinaturasPacotes] = useState(false);
  // Venda de pacote no balcão (dinheiro etc.) — RPC vender_pacote_balcao
  const [vendaBalcao, setVendaBalcao] = useState(null); // null = fechado
  const [clientesBusca, setClientesBusca] = useState([]);
  const [salvandoVendaBalcao, setSalvandoVendaBalcao] = useState(false);

  // Promoções (pausáveis/retomáveis) têm sua própria tabela "promocoes" — o
  // preço/pontos-de-fidelidade são aplicados automaticamente pelo banco em
  // qualquer agendamento (público ou criado aqui no Admin) que se encaixe
  // nos dias/horário configurados (ver config/promocoes.js).
  const [promocoes, setPromocoes] = useState([]);
  const [carregandoPromocoes, setCarregandoPromocoes] = useState(true);
  const [salvandoPromocao, setSalvandoPromocao] = useState(false);

  const [modalAberto, setModalAberto] = useState(false);
  const [itemEditando, setItemEditando] = useState(null); // null = criando novo
  const [formModal, setFormModal] = useState({});

  const buscarServicosAdmin = async () => {
    setCarregandoServicos(true);
    try {
      const { data, error } = await supabase
        .from('servicos')
        .select('id, nome, descricao, preco, duracao_minutos, imagem_url, ativo')
        .eq('eh_pacote', false)
        .order('nome');
      if (error) throw error;
      setServicos((data || []).map(row => ({
        id: row.id,
        nome: row.nome,
        descricao: row.descricao || '',
        preco: row.preco != null ? Number(row.preco) : 0,
        duracaoMinutos: row.duracao_minutos || 0,
        imagemUrl: row.imagem_url || '',
        ativo: row.ativo !== false
      })));
    } catch (error) {
      alert(t('cadastros.erroCarregarServicos', { msg: error.message }));
    } finally {
      setCarregandoServicos(false);
    }
  };

  const buscarProdutosAdmin = async () => {
    setCarregandoProdutos(true);
    try {
      const { data, error } = await supabase
        .from('produtos')
        .select('id, nome, descricao, preco, estoque, imagem_url, ativo')
        .order('nome');
      if (error) throw error;
      setProdutos((data || []).map(row => ({
        id: row.id,
        nome: row.nome,
        descricao: row.descricao || '',
        preco: row.preco != null ? Number(row.preco) : 0,
        estoque: row.estoque || 0,
        imagemUrl: row.imagem_url || '',
        ativo: row.ativo !== false
      })));
    } catch (error) {
      alert(t('cadastros.erroCarregarProdutos', { msg: error.message }));
    } finally {
      setCarregandoProdutos(false);
    }
  };

  const buscarMeusPacotesAdmin = async () => {
    setCarregandoMeusPacotes(true);
    try {
      const { data, error } = await supabase
        .from('servicos')
        .select('id, nome, descricao, preco, quantidade_sessoes, validade_dias, imagem_url, ativo')
        .eq('eh_pacote', true)
        .order('nome');
      if (error) throw error;
      const { data: itens } = await supabase.from('pacote_itens').select('pacote_id, servico_id, quantidade');
      const mapa = {};
      (itens || []).forEach(i => {
        (mapa[i.pacote_id] = mapa[i.pacote_id] || []).push({ servicoId: i.servico_id, quantidade: i.quantidade });
      });
      setItensPacotes(mapa);
      setMeusPacotes((data || []).map(row => ({
        id: row.id,
        nome: row.nome,
        descricao: row.descricao || '',
        preco: row.preco != null ? Number(row.preco) : 0,
        quantidadeSessoes: row.quantidade_sessoes,
        validadeDias: row.validade_dias || 0,
        imagemUrl: row.imagem_url || '',
        ativo: row.ativo !== false
      })));
    } catch (error) {
      alert(t('cadastros.erroCarregarPacotes', { msg: error.message }));
    } finally {
      setCarregandoMeusPacotes(false);
    }
  };

  const buscarAssinaturasPacotes = async () => {
    setCarregandoAssinaturasPacotes(true);
    try {
      const { data, error } = await supabase.rpc('pacotes_assinaturas_admin');
      if (error) throw error;
      setAssinaturasPacotes(data || []);
    } catch (error) {
      alert(t('cadastros.erroCarregarPacotes', { msg: error.message }));
    } finally {
      setCarregandoAssinaturasPacotes(false);
    }
  };

  const abrirVendaBalcao = () => {
    setClientesBusca([]);
    setVendaBalcao({ busca: '', cliente: null, pacoteId: meusPacotes.find(p => p.ativo)?.id || '', forma: 'dinheiro' });
  };

  const buscarClientesVenda = async (texto) => {
    setVendaBalcao(prev => ({ ...prev, busca: texto, cliente: null }));
    const termo = texto.trim();
    if (termo.length < 2) { setClientesBusca([]); return; }
    const digitos = termo.replace(/\D/g, '');
    let consulta = supabase.from('clientes').select('id, nome, telefone').order('nome').limit(8);
    consulta = digitos.length >= 4 && digitos.length === termo.replace(/[\s+-]/g, '').length
      ? consulta.ilike('telefone', `%${digitos}%`)
      : consulta.ilike('nome', `%${termo}%`);
    const { data } = await consulta;
    setClientesBusca(data || []);
  };

  const confirmarVendaBalcao = async () => {
    if (!vendaBalcao?.cliente || !vendaBalcao.pacoteId) {
      alert(t('cadastros.vendaBalcaoFaltaDados'));
      return;
    }
    const pacote = meusPacotes.find(p => p.id === vendaBalcao.pacoteId);
    if (!window.confirm(t('cadastros.vendaBalcaoConfirmar', {
      cliente: vendaBalcao.cliente.nome, pacote: pacote?.nome || '', valor: `¥${Number(pacote?.preco || 0).toLocaleString('ja-JP')}`,
    }))) return;
    setSalvandoVendaBalcao(true);
    try {
      const { data, error } = await supabase.rpc('vender_pacote_balcao', {
        p_cliente_id: vendaBalcao.cliente.id, p_pacote_id: vendaBalcao.pacoteId, p_forma: vendaBalcao.forma,
      });
      if (error) throw error;
      alert(t('cadastros.vendaBalcaoOk', { inicio: dataCurta(data?.periodo_inicio), fim: dataCurta(data?.periodo_fim) }));
      setVendaBalcao(null);
      buscarAssinaturasPacotes();
    } catch (error) {
      alert(error.message?.includes('JA_ASSINA_NO_CARTAO') ? t('cadastros.vendaBalcaoJaCartao') : t('cadastros.erroSalvarPacote', { msg: error.message }));
    } finally {
      setSalvandoVendaBalcao(false);
    }
  };

  const encerrarVendaBalcao = async (v) => {
    if (!window.confirm(t('cadastros.vendaBalcaoEncerrarConfirmar', { cliente: v.cliente_nome }))) return;
    const { error } = await supabase.rpc('encerrar_pacote_balcao', { p_id: v.id });
    if (error) alert(t('cadastros.erroSalvarPacote', { msg: error.message }));
    buscarAssinaturasPacotes();
  };

  const textoItensPacote = (pacoteId) => (itensPacotes[pacoteId] || [])
    .map(i => `${servicos.find(sv => sv.id === i.servicoId)?.nome || '?'} ${i.quantidade == null ? `(${t('cadastros.ilimitado')})` : `${i.quantidade}x`}`)
    .join(' + ');

  const buscarPromocoesAdmin = async () => {
    setCarregandoPromocoes(true);
    try {
      const { data, error } = await supabase
        .from('promocoes')
        .select('id, nome, descricao, servico_ids, tipo_desconto, valor_desconto, dias_semana, hora_inicio, hora_fim, pontos_fidelidade, ativo, data_inicio, data_fim')
        .order('nome');
      if (error) throw error;
      setPromocoes((data || []).map(row => ({
        id: row.id,
        nome: row.nome,
        descricao: row.descricao || '',
        servicoIds: row.servico_ids || [],
        tipoDesconto: row.tipo_desconto,
        valorDesconto: row.valor_desconto != null ? Number(row.valor_desconto) : 0,
        diasSemana: row.dias_semana || [],
        horaInicio: (row.hora_inicio || '').substring(0, 5),
        horaFim: (row.hora_fim || '').substring(0, 5),
        pontosFidelidade: row.pontos_fidelidade !== false,
        ativo: row.ativo !== false,
        dataInicio: row.data_inicio || '',
        dataFim: row.data_fim || ''
      })));
    } catch (error) {
      alert(t('cadastros.erroCarregarPromocoes', { msg: error.message }));
    } finally {
      setCarregandoPromocoes(false);
    }
  };

  useEffect(() => {
    buscarServicosAdmin();
    buscarProdutosAdmin();
    buscarMeusPacotesAdmin();
    buscarPromocoesAdmin();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const irPara = (novaTela) => {
    setTela(novaTela);
    setBusca('');
    if (novaTela === 'vendaPacotes') buscarAssinaturasPacotes();
  };

  const fecharModal = () => {
    setModalAberto(false);
    setItemEditando(null);
    setFormModal({});
  };

  const TELAS_COM_IMAGEM = ['servicos', 'produtos', 'meusPacotes'];

  const abrirNovo = () => {
    setItemEditando(null);
    if (tela === 'servicos') {
      setFormModal({ nome: '', descricao: '', preco: '', duracaoMinutos: '', ativo: true, imagemUrl: '', imagemArquivo: null, imagemPreview: '' });
    } else if (tela === 'produtos') {
      setFormModal({ nome: '', descricao: '', preco: '', estoque: '', ativo: true, imagemUrl: '', imagemArquivo: null, imagemPreview: '' });
    } else if (tela === 'meusPacotes') {
      setFormModal({ nome: '', descricao: '', preco: '', quantidadeSessoes: '', validadeDias: '30', itens: {}, ativo: true, imagemUrl: '', imagemArquivo: null, imagemPreview: '' });
    } else if (tela === 'promocoes') {
      setFormModal({
        nome: '', descricao: '', servicoIds: [], tipoDesconto: 'preco_fixo', valorDesconto: '',
        diasSemana: [], horaInicio: '', horaFim: '', pontosFidelidade: false, ativo: true,
        dataInicio: '', dataFim: ''
      });
    }
    setModalAberto(true);
  };

  const abrirEditar = (item) => {
    setItemEditando(item);
    if (tela === 'promocoes') {
      setFormModal({ ...item, valorDesconto: item.valorDesconto != null ? String(item.valorDesconto) : '' });
    } else if (TELAS_COM_IMAGEM.includes(tela)) {
      setFormModal({
        nome: item.nome,
        descricao: item.descricao || '',
        preco: item.preco != null ? String(item.preco) : '',
        duracaoMinutos: item.duracaoMinutos != null ? String(item.duracaoMinutos) : '',
        estoque: item.estoque != null ? String(item.estoque) : '',
        quantidadeSessoes: item.quantidadeSessoes == null ? '' : String(item.quantidadeSessoes),
        validadeDias: item.validadeDias != null ? String(item.validadeDias) : '',
        itens: Object.fromEntries((itensPacotes[item.id] || []).map(i => [i.servicoId, i.quantidade == null ? '' : String(i.quantidade)])),
        ativo: item.ativo !== false,
        imagemUrl: item.imagemUrl || '',
        imagemArquivo: null,
        imagemPreview: ''
      });
    } else {
      setFormModal({
        ...item,
        sessoesRestantes: item.sessoesRestantes == null ? '' : String(item.sessoesRestantes)
      });
    }
    setModalAberto(true);
  };

  const handleSelecionarImagem = (e) => {
    const arquivo = e.target.files?.[0];
    if (!arquivo) return;
    setFormModal(prev => ({ ...prev, imagemArquivo: arquivo, imagemPreview: URL.createObjectURL(arquivo) }));
  };

  // Faz upload da imagem (se uma nova foi escolhida) pro bucket indicado e
  // devolve a URL pública a usar no registro — ou a URL que já existia, se
  // nenhuma imagem nova foi selecionada.
  const enviarImagemSeHouver = async (bucket, prefixo) => {
    if (!formModal.imagemArquivo) return formModal.imagemUrl || null;
    const extensao = formModal.imagemArquivo.name.split('.').pop();
    const caminho = `${prefixo}-${itemEditando?.id || 'novo'}-${Date.now()}.${extensao}`;
    const { error: erroUpload } = await supabase.storage
      .from(bucket)
      .upload(caminho, formModal.imagemArquivo, { upsert: true });
    if (erroUpload) throw erroUpload;
    const { data: urlData } = supabase.storage.from(bucket).getPublicUrl(caminho);
    return urlData.publicUrl;
  };

  const salvarModalServico = async () => {
    if (!formModal.nome?.trim()) {
      alert(t('cadastros.nomeObrigatorio'));
      return;
    }
    setSalvandoServico(true);
    try {
      const imagemUrl = await enviarImagemSeHouver('servicos-imagens', 'servico');
      const payload = {
        nome: formModal.nome.trim(),
        descricao: formModal.descricao || null,
        preco: Number(formModal.preco) || 0,
        duracao_minutos: Number(formModal.duracaoMinutos) || null,
        imagem_url: imagemUrl,
        ativo: formModal.ativo !== false
      };

      if (itemEditando) {
        const { error } = await supabase.from('servicos').update(payload).eq('id', itemEditando.id);
        if (error) throw error;
      } else {
        const { error } = await supabase.from('servicos').insert([{ ...payload, eh_pacote: false, preco_minimo: payload.preco }]);
        if (error) throw error;
      }

      alert(t('cadastros.servicoSalvo'));
      fecharModal();
      buscarServicosAdmin();
    } catch (error) {
      alert(t('cadastros.erroSalvarServico', { msg: error.message }));
    } finally {
      setSalvandoServico(false);
    }
  };

  const salvarModalProduto = async () => {
    if (!formModal.nome?.trim()) {
      alert(t('cadastros.nomeObrigatorio'));
      return;
    }
    setSalvandoProduto(true);
    try {
      const imagemUrl = await enviarImagemSeHouver('produtos-imagens', 'produto');
      const payload = {
        nome: formModal.nome.trim(),
        descricao: formModal.descricao || null,
        preco: Number(formModal.preco) || 0,
        estoque: Number(formModal.estoque) || 0,
        imagem_url: imagemUrl,
        ativo: formModal.ativo !== false
      };

      if (itemEditando) {
        const { error } = await supabase.from('produtos').update(payload).eq('id', itemEditando.id);
        if (error) throw error;
      } else {
        const { error } = await supabase.from('produtos').insert([payload]);
        if (error) throw error;
      }

      alert(t('cadastros.produtoSalvo'));
      fecharModal();
      buscarProdutosAdmin();
    } catch (error) {
      alert(t('cadastros.erroSalvarProduto', { msg: error.message }));
    } finally {
      setSalvandoProduto(false);
    }
  };

  const salvarModalPacote = async () => {
    if (!formModal.nome?.trim()) {
      alert(t('cadastros.nomeObrigatorio'));
      return;
    }
    setSalvandoPacote(true);
    try {
      const imagemUrl = await enviarImagemSeHouver('servicos-imagens', 'pacote');
      // Serviços incluídos: quantidade em branco = ilimitado. O total de
      // sessões mostrado no app sai da soma (ilimitado se algum for).
      const itens = Object.entries(formModal.itens || {}).map(([servicoId, qtd]) => ({
        servico_id: servicoId,
        quantidade: qtd === '' || qtd == null ? null : Math.max(1, parseInt(qtd, 10) || 1),
      }));
      const totalSessoes = itens.length === 0 || itens.some(i => i.quantidade == null)
        ? null
        : itens.reduce((acc, i) => acc + i.quantidade, 0);
      const payload = {
        nome: formModal.nome.trim(),
        descricao: formModal.descricao || null,
        preco: Number(formModal.preco) || 0,
        quantidade_sessoes: itens.length ? totalSessoes : (formModal.quantidadeSessoes === '' ? null : Number(formModal.quantidadeSessoes)),
        validade_dias: Number(formModal.validadeDias) || 30,
        imagem_url: imagemUrl,
        ativo: formModal.ativo !== false
      };

      let pacoteId = itemEditando?.id;
      if (itemEditando) {
        const { error } = await supabase.from('servicos').update(payload).eq('id', itemEditando.id);
        if (error) throw error;
      } else {
        const { data: novo, error } = await supabase.from('servicos').insert([{ ...payload, eh_pacote: true, preco_minimo: payload.preco }]).select('id').single();
        if (error) throw error;
        pacoteId = novo.id;
      }

      const { error: erroDel } = await supabase.from('pacote_itens').delete().eq('pacote_id', pacoteId);
      if (erroDel) throw erroDel;
      if (itens.length) {
        const { error: erroIns } = await supabase.from('pacote_itens').insert(itens.map(i => ({ ...i, pacote_id: pacoteId })));
        if (erroIns) throw erroIns;
      }

      alert(t('cadastros.pacoteSalvo'));
      fecharModal();
      buscarMeusPacotesAdmin();
    } catch (error) {
      alert(t('cadastros.erroSalvarPacote', { msg: error.message }));
    } finally {
      setSalvandoPacote(false);
    }
  };

  const salvarModalPromocao = async () => {
    if (!formModal.nome?.trim()) {
      alert(t('cadastros.nomeObrigatorio'));
      return;
    }
    if (!(formModal.diasSemana || []).length) {
      alert(t('cadastros.diasSemanaObrigatorio'));
      return;
    }
    if (!formModal.horaInicio || !formModal.horaFim) {
      alert(t('cadastros.horarioObrigatorio'));
      return;
    }
    setSalvandoPromocao(true);
    try {
      const payload = {
        nome: formModal.nome.trim(),
        descricao: formModal.descricao || null,
        servico_ids: (formModal.servicoIds || []).length > 0 ? formModal.servicoIds : null,
        tipo_desconto: formModal.tipoDesconto || 'preco_fixo',
        valor_desconto: Number(formModal.valorDesconto) || 0,
        dias_semana: formModal.diasSemana || [],
        hora_inicio: formModal.horaInicio,
        hora_fim: formModal.horaFim,
        pontos_fidelidade: formModal.pontosFidelidade === true,
        ativo: formModal.ativo !== false,
        data_inicio: formModal.dataInicio || null,
        data_fim: formModal.dataFim || null
      };

      if (itemEditando) {
        const { error } = await supabase.from('promocoes').update(payload).eq('id', itemEditando.id);
        if (error) throw error;
      } else {
        const { error } = await supabase.from('promocoes').insert([payload]);
        if (error) throw error;
      }

      alert(t('cadastros.promocaoSalva'));
      fecharModal();
      buscarPromocoesAdmin();
    } catch (error) {
      alert(t('cadastros.erroSalvarPromocao', { msg: error.message }));
    } finally {
      setSalvandoPromocao(false);
    }
  };

  const toggleAtivoPromocao = async (promocao) => {
    const novoValor = !promocao.ativo;
    if (!window.confirm(novoValor ? t('cadastros.confirmarRetomarPromocao') : t('cadastros.confirmarPausarPromocao'))) return;
    try {
      const { error } = await supabase.from('promocoes').update({ ativo: novoValor }).eq('id', promocao.id);
      if (error) throw error;
      buscarPromocoesAdmin();
    } catch (error) {
      alert(t('cadastros.erroSalvarPromocao', { msg: error.message }));
    }
  };

  const toggleDiaSemanaForm = (dia) => {
    setFormModal(prev => {
      const atual = prev.diasSemana || [];
      const novo = atual.includes(dia) ? atual.filter(d => d !== dia) : [...atual, dia].sort((a, b) => a - b);
      return { ...prev, diasSemana: novo };
    });
  };

  const toggleAtivoServico = async (servico) => {
    const novoValor = !servico.ativo;
    if (!window.confirm(novoValor ? t('cadastros.confirmarReativarServico') : t('cadastros.confirmarDesativarServico'))) return;
    try {
      const { error } = await supabase.from('servicos').update({ ativo: novoValor }).eq('id', servico.id);
      if (error) throw error;
      buscarServicosAdmin();
    } catch (error) {
      alert(t('cadastros.erroSalvarServico', { msg: error.message }));
    }
  };

  const toggleAtivoProduto = async (produto) => {
    const novoValor = !produto.ativo;
    if (!window.confirm(novoValor ? t('cadastros.confirmarReativarProduto') : t('cadastros.confirmarDesativarProduto'))) return;
    try {
      const { error } = await supabase.from('produtos').update({ ativo: novoValor }).eq('id', produto.id);
      if (error) throw error;
      buscarProdutosAdmin();
    } catch (error) {
      alert(t('cadastros.erroSalvarProduto', { msg: error.message }));
    }
  };

  const toggleAtivoPacote = async (pacote) => {
    const novoValor = !pacote.ativo;
    if (!window.confirm(novoValor ? t('cadastros.confirmarReativarPacote') : t('cadastros.confirmarDesativarPacote'))) return;
    try {
      const { error } = await supabase.from('servicos').update({ ativo: novoValor }).eq('id', pacote.id);
      if (error) throw error;
      buscarMeusPacotesAdmin();
    } catch (error) {
      alert(t('cadastros.erroSalvarPacote', { msg: error.message }));
    }
  };

  const salvarModal = () => {
    if (tela === 'servicos') { salvarModalServico(); return; }
    if (tela === 'produtos') { salvarModalProduto(); return; }
    if (tela === 'meusPacotes') { salvarModalPacote(); return; }
    if (tela === 'promocoes') { salvarModalPromocao(); return; }

  };

  const buscaLower = busca.trim().toLowerCase();
  const servicosFiltrados = servicos.filter(s => s.nome.toLowerCase().includes(buscaLower));
  const produtosFiltrados = produtos.filter(p => p.nome.toLowerCase().includes(buscaLower));
  const meusPacotesFiltrados = meusPacotes.filter(p => p.nome.toLowerCase().includes(buscaLower));
  const promocoesFiltradas = promocoes.filter(p => p.nome.toLowerCase().includes(buscaLower));
  const assinaturasPacotesFiltradas = assinaturasPacotes.filter(v =>
    (v.cliente_nome || '').toLowerCase().includes(buscaLower) || (v.pacote_nome || '').toLowerCase().includes(buscaLower)
  );
  const dataCurta = (iso) => (iso ? new Date(`${iso}T00:00:00`).toLocaleDateString(idioma === 'ja' ? 'ja-JP' : idioma === 'en' ? 'en-US' : 'pt-BR') : '');

  return (
    <div className="page-container">
      {tela === 'menu' && (
        <>
          <h2>{t('cadastros.titulo')}</h2>
          <div className="cadastros-menu-lista">
            <ItemMenuCadastro
              icone="✂️" cor="#3b82f6"
              titulo={t('cadastros.servicos.titulo')} subtitulo={t('cadastros.servicos.subtitulo')}
              onClick={() => irPara('servicos')}
            />
            <ItemMenuCadastro
              icone="🧴" cor="#22c55e"
              titulo={t('cadastros.produtos.titulo')} subtitulo={t('cadastros.produtos.subtitulo')}
              onClick={() => irPara('produtos')}
            />
            <ItemMenuCadastro
              icone="🎁" cor="#a855f7"
              titulo={t('cadastros.pacotes.titulo')} subtitulo={t('cadastros.pacotes.subtitulo')}
              onClick={() => irPara('pacotesMenu')}
            />
            <ItemMenuCadastro
              icone="🏷️" cor="#ef4444"
              titulo={t('cadastros.promocoes.titulo')} subtitulo={t('cadastros.promocoes.subtitulo')}
              onClick={() => irPara('promocoes')}
            />
          </div>
        </>
      )}

      {tela === 'pacotesMenu' && (
        <>
          <CabecalhoLista titulo={t('cadastros.pacotes.titulo')} aoVoltar={() => irPara('menu')} />
          <div className="cadastros-menu-lista">
            <ItemMenuCadastro
              icone="📦" cor="#a855f7"
              titulo={t('cadastros.pacotes.meusPacotes')} subtitulo={t('cadastros.pacotes.meusPacotesSubtitulo')}
              onClick={() => irPara('meusPacotes')}
            />
            <ItemMenuCadastro
              icone="🧾" cor="#f97316"
              titulo={t('cadastros.pacotes.vendaPacotes')} subtitulo={t('cadastros.pacotes.vendaPacotesSubtitulo')}
              onClick={() => irPara('vendaPacotes')}
            />
          </div>
        </>
      )}

      {tela === 'servicos' && (
        <>
          <CabecalhoLista titulo={t('cadastros.servicos.titulo')} aoVoltar={() => irPara('menu')} aoAdicionar={abrirNovo} labelAdicionar={t('cadastros.novoServico')} />
          <BarraBusca valor={busca} onChange={setBusca} placeholder={t('cadastros.buscarPlaceholder')} />
          <div className="cadastros-lista-corpo">
            {carregandoServicos ? (
              <p className="cadastros-vazio">{t('comum.carregando')}</p>
            ) : servicosFiltrados.length === 0 ? (
              <p className="cadastros-vazio">{t('cadastros.nenhumEncontrado')}</p>
            ) : servicosFiltrados.map(s => (
              <ItemLista
                key={s.id}
                titulo={s.nome}
                linha2={`${s.descricao}${s.descricao ? ' · ' : ''}${s.duracaoMinutos} min${!s.ativo ? ` · ${t('cadastros.inativo')}` : ''}`}
                preco={s.preco}
                imagemUrl={s.imagemUrl}
                onEditar={() => abrirEditar(s)}
                onDeletar={() => toggleAtivoServico(s)}
                iconeAcao={s.ativo ? '🚫' : '♻️'}
              />
            ))}
          </div>
        </>
      )}

      {tela === 'produtos' && (
        <>
          <CabecalhoLista titulo={t('cadastros.produtos.titulo')} aoVoltar={() => irPara('menu')} aoAdicionar={abrirNovo} labelAdicionar={t('cadastros.novoProduto')} />
          <BarraBusca valor={busca} onChange={setBusca} placeholder={t('cadastros.buscarPlaceholder')} />
          <div className="cadastros-lista-corpo">
            {carregandoProdutos ? (
              <p className="cadastros-vazio">{t('comum.carregando')}</p>
            ) : produtosFiltrados.length === 0 ? (
              <p className="cadastros-vazio">{t('cadastros.nenhumEncontrado')}</p>
            ) : produtosFiltrados.map(p => (
              <ItemLista
                key={p.id}
                titulo={p.nome}
                linha2={`${p.descricao}${!p.ativo ? `${p.descricao ? ' · ' : ''}${t('cadastros.inativo')}` : ''}`}
                badge={
                  <span className={`cadastros-badge-estoque${p.estoque === 0 ? ' zero' : ''}`}>
                    {p.estoque === 0 ? t('cadastros.semEstoque') : t('cadastros.estoqueUnidades', { n: p.estoque })}
                  </span>
                }
                preco={p.preco}
                imagemUrl={p.imagemUrl}
                onEditar={() => abrirEditar(p)}
                onDeletar={() => toggleAtivoProduto(p)}
                iconeAcao={p.ativo ? '🚫' : '♻️'}
              />
            ))}
          </div>
        </>
      )}

      {tela === 'meusPacotes' && (
        <>
          <CabecalhoLista titulo={t('cadastros.pacotes.meusPacotes')} aoVoltar={() => irPara('pacotesMenu')} aoAdicionar={abrirNovo} labelAdicionar={t('cadastros.novoPacote')} />
          <BarraBusca valor={busca} onChange={setBusca} placeholder={t('cadastros.buscarPlaceholder')} />
          <div className="cadastros-lista-corpo">
            {carregandoMeusPacotes ? (
              <p className="cadastros-vazio">{t('comum.carregando')}</p>
            ) : meusPacotesFiltrados.length === 0 ? (
              <p className="cadastros-vazio">{t('cadastros.nenhumEncontrado')}</p>
            ) : meusPacotesFiltrados.map(p => (
              <ItemLista
                key={p.id}
                titulo={p.nome}
                linha2={`${textoItensPacote(p.id) || (p.quantidadeSessoes == null ? t('cadastros.sessoesIlimitadas') : t('cadastros.sessoesRestantesLabel', { n: p.quantidadeSessoes }))} · ${t('cadastros.cobrancaCadaDias', { n: p.validadeDias })}${!p.ativo ? ` · ${t('cadastros.inativo')}` : ''}`}
                preco={p.preco}
                imagemUrl={p.imagemUrl}
                onEditar={() => abrirEditar(p)}
                onDeletar={() => toggleAtivoPacote(p)}
                iconeAcao={p.ativo ? '🚫' : '♻️'}
              />
            ))}
          </div>
        </>
      )}

      {tela === 'promocoes' && (
        <>
          <CabecalhoLista titulo={t('cadastros.promocoes.titulo')} aoVoltar={() => irPara('menu')} aoAdicionar={abrirNovo} labelAdicionar={t('cadastros.novaPromocao')} />
          <BarraBusca valor={busca} onChange={setBusca} placeholder={t('cadastros.buscarPlaceholder')} />
          <div className="cadastros-lista-corpo">
            {carregandoPromocoes ? (
              <p className="cadastros-vazio">{t('comum.carregando')}</p>
            ) : promocoesFiltradas.length === 0 ? (
              <p className="cadastros-vazio">{t('cadastros.nenhumEncontrado')}</p>
            ) : promocoesFiltradas.map(p => {
              const servicoNome = (p.servicoIds || []).length > 0
                ? p.servicoIds.map(id => servicos.find(s => s.id === id)?.nome).filter(Boolean).join(', ')
                : t('cadastros.servicoTodos');
              const precoLabel = p.tipoDesconto === 'percentual'
                ? `-${p.valorDesconto}%`
                : p.tipoDesconto === 'desconto_fixo'
                  ? `-¥${Number(p.valorDesconto).toLocaleString('ja-JP')}`
                  : `¥${Number(p.valorDesconto).toLocaleString('ja-JP')}`;
              return (
                <ItemLista
                  key={p.id}
                  titulo={p.nome}
                  linha2={`${servicoNome} · ${formatarDiasSemanaPt(p.diasSemana)} · ${p.horaInicio}-${p.horaFim}${!p.ativo ? ` · ${t('cadastros.pausada')}` : ''}`}
                  preco={null}
                  badge={<span className="cadastros-badge-estoque">{precoLabel}</span>}
                  onEditar={() => abrirEditar(p)}
                  onDeletar={() => toggleAtivoPromocao(p)}
                  iconeAcao={p.ativo ? '⏸️' : '▶️'}
                />
              );
            })}
          </div>
        </>
      )}

      {tela === 'vendaPacotes' && (
        <>
          <CabecalhoLista titulo={t('cadastros.pacotes.vendaPacotes')} aoVoltar={() => irPara('pacotesMenu')} aoAdicionar={abrirVendaBalcao} labelAdicionar={t('cadastros.vendaBalcaoTitulo')} />
          <BarraBusca valor={busca} onChange={setBusca} placeholder={t('cadastros.buscarPlaceholder')} />
          <p style={{ color: '#999', fontSize: '12px', margin: '0 0 10px', lineHeight: 1.45 }}>{t('cadastros.assinaturasPacoteAjuda')}</p>
          <div className="cadastros-lista-corpo">
            {carregandoAssinaturasPacotes ? (
              <p className="cadastros-vazio">⏳</p>
            ) : assinaturasPacotesFiltradas.length === 0 ? (
              <p className="cadastros-vazio">{t('cadastros.nenhumaAssinaturaPacote')}</p>
            ) : assinaturasPacotesFiltradas.map(v => {
              const cor = v.status === 'ativa' ? (v.cancela_no_fim ? '#d4af37' : '#4ade80') : v.status === 'inadimplente' ? '#f87171' : '#999';
              const statusTexto = v.status === 'ativa'
                ? (v.cancela_no_fim ? t('cadastros.assinaturaPacoteCancelando', { data: dataCurta(v.periodo_fim) }) : t('cadastros.assinaturaPacoteAtiva', { data: dataCurta(v.periodo_fim) }))
                : t(`cadastros.assinaturaPacoteStatus_${v.status}`);
              return (
                <div key={v.id} className="cadastros-item-linha">
                  <div className="cadastros-item-corpo">
                    <div className="cadastros-item-titulo">{v.cliente_nome}</div>
                    <div className="cadastros-item-subtitulo">{v.pacote_nome} · ¥{Number(v.valor || 0).toLocaleString('ja-JP')}{v.intervalo_meses > 1 ? ` / ${v.intervalo_meses}m` : ' / m'} · {v.metodo_pagamento === 'cartao' ? `💳 ${t('cadastros.pagoCartaoApp')}` : `💵 ${t('cadastros.pagoBalcao')}`}</div>
                    <div className="cadastros-item-subtitulo" style={{ color: cor, fontWeight: 'bold' }}>{statusTexto}</div>
                    {v.status === 'ativa' && (
                      <div className="cadastros-item-subtitulo">
                        {dataCurta(v.periodo_inicio)} – {dataCurta(v.periodo_fim)} · {(v.itens || []).map(i => `${i.servico_nome} ${i.quantidade == null ? `${i.usados}/∞` : `${i.usados}/${i.quantidade}`}`).join(' · ')}
                      </div>
                    )}
                  </div>
                  {v.status === 'ativa' && v.metodo_pagamento !== 'cartao' && (
                    <div className="cadastros-item-acoes">
                      <button type="button" className="btn-delete" title={t('cadastros.vendaBalcaoEncerrar')} onClick={() => encerrarVendaBalcao(v)}>✖️</button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}

      {vendaBalcao && (
        <div
          onClick={() => setVendaBalcao(null)}
          style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.7)', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', zIndex: 1000, padding: '20px', paddingTop: 'calc(20px + env(safe-area-inset-top))', overflowY: 'auto' }}
        >
          <div onClick={(e) => e.stopPropagation()} style={{ background: '#2d2d2d', border: '1px solid #d4af37', borderRadius: '10px', padding: '24px', maxWidth: '460px', width: '100%' }}>
            <h3 style={{ color: '#d4af37', margin: '0 0 6px' }}>💵 {t('cadastros.vendaBalcaoTitulo')}</h3>
            <p style={{ color: '#999', fontSize: '12px', margin: '0 0 14px', lineHeight: 1.45 }}>{t('cadastros.vendaBalcaoAjuda')}</p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              {vendaBalcao.cliente ? (
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px', border: '1px solid #4ade80', borderRadius: '4px', color: '#e8e8e8', fontSize: '14px' }}>
                  <span>👤 {vendaBalcao.cliente.nome} <span style={{ color: '#999', fontSize: '12px' }}>{vendaBalcao.cliente.telefone || ''}</span></span>
                  <button type="button" onClick={() => setVendaBalcao(prev => ({ ...prev, cliente: null }))} style={{ background: 'transparent', border: 'none', color: '#999', cursor: 'pointer' }}>✕</button>
                </div>
              ) : (
                <div>
                  <input
                    type="text" autoFocus placeholder={t('cadastros.vendaBalcaoBuscarCliente')}
                    value={vendaBalcao.busca} onChange={(e) => buscarClientesVenda(e.target.value)}
                    style={{ width: '100%', boxSizing: 'border-box', padding: '10px', background: '#1a1a1a', color: '#e8e8e8', border: '1px solid #404040', borderRadius: '4px', fontSize: '14px' }}
                  />
                  {clientesBusca.map(c => (
                    <div key={c.id} onClick={() => setVendaBalcao(prev => ({ ...prev, cliente: c }))} style={{ padding: '8px 10px', borderBottom: '1px solid #404040', color: '#e8e8e8', fontSize: '13px', cursor: 'pointer' }}>
                      {c.nome} <span style={{ color: '#999' }}>{c.telefone || ''}</span>
                    </div>
                  ))}
                </div>
              )}
              <select
                value={vendaBalcao.pacoteId} onChange={(e) => setVendaBalcao(prev => ({ ...prev, pacoteId: e.target.value }))}
                style={{ padding: '10px', background: '#1a1a1a', color: '#e8e8e8', border: '1px solid #404040', borderRadius: '4px', fontSize: '14px' }}
              >
                {meusPacotes.filter(p => p.ativo).map(p => (
                  <option key={p.id} value={p.id}>{p.nome} — ¥{Number(p.preco || 0).toLocaleString('ja-JP')}</option>
                ))}
              </select>
              <select
                value={vendaBalcao.forma} onChange={(e) => setVendaBalcao(prev => ({ ...prev, forma: e.target.value }))}
                style={{ padding: '10px', background: '#1a1a1a', color: '#e8e8e8', border: '1px solid #404040', borderRadius: '4px', fontSize: '14px' }}
              >
                <option value="dinheiro">💵 {t('cadastros.formaDinheiro')}</option>
                <option value="paypay">📱 PayPay</option>
                <option value="cartao_maquina">💳 {t('cadastros.formaCartaoMaquina')}</option>
                <option value="outro">{t('cadastros.formaOutro')}</option>
              </select>
              <button
                type="button" onClick={confirmarVendaBalcao} disabled={salvandoVendaBalcao}
                style={{ background: '#d4af37', color: '#1a1a1a', border: 'none', borderRadius: '6px', padding: '12px', fontWeight: 'bold', fontSize: '15px', cursor: salvandoVendaBalcao ? 'wait' : 'pointer' }}
              >
                {salvandoVendaBalcao ? '⏳' : `✅ ${t('cadastros.vendaBalcaoBotao')}`}
              </button>
              <button type="button" onClick={() => setVendaBalcao(null)} style={{ background: 'transparent', color: '#999', border: 'none', padding: '6px', cursor: 'pointer' }}>
                {t('comum.cancelar')}
              </button>
            </div>
          </div>
        </div>
      )}

      {modalAberto && (
        <div
          onClick={fecharModal}
          style={{
            position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.7)',
            display: 'flex', alignItems: 'flex-start', justifyContent: 'center',
            zIndex: 1000, padding: '20px', paddingTop: 'calc(20px + env(safe-area-inset-top))', overflowY: 'auto'
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              background: '#2d2d2d', border: '1px solid #d4af37', borderRadius: '10px',
              padding: '24px', maxWidth: '460px', width: '100%', maxHeight: '88vh', overflowY: 'auto'
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '18px' }}>
              <h3 style={{ color: '#d4af37', margin: 0 }}>
                {itemEditando ? t('cadastros.editarItem') : t('cadastros.novoItem')}
              </h3>
              <button
                onClick={fecharModal}
                style={{ background: 'transparent', border: '1px solid #d4af37', color: '#d4af37', borderRadius: '6px', padding: '6px 12px', cursor: 'pointer', fontWeight: 'bold' }}
              >
                ✕ {t('comum.cancelar')}
              </button>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              {tela === 'promocoes' ? (
                <>
                  <input
                    type="text" placeholder={t('cadastros.nomeCampo')}
                    value={formModal.nome || ''} onChange={(e) => setFormModal(prev => ({ ...prev, nome: e.target.value }))}
                    style={{ padding: '10px', background: '#1a1a1a', color: '#e8e8e8', border: '1px solid #404040', borderRadius: '4px', fontSize: '14px' }}
                  />
                  <textarea
                    placeholder={t('cadastros.descricaoCampo')}
                    value={formModal.descricao || ''} onChange={(e) => setFormModal(prev => ({ ...prev, descricao: e.target.value }))}
                    style={{ padding: '10px', background: '#1a1a1a', color: '#e8e8e8', border: '1px solid #404040', borderRadius: '4px', fontSize: '14px', minHeight: '50px', fontFamily: 'inherit', resize: 'vertical' }}
                  />

                  <label style={{ fontSize: '12px', color: '#999' }}>{t('cadastros.servicoCampo')}</label>
                  <p style={{ margin: '-6px 0 0', fontSize: '11px', color: '#777' }}>{t('cadastros.servicoCampoAjuda')}</p>
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                    {servicos.map(s => {
                      const marcado = (formModal.servicoIds || []).includes(s.id);
                      return (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => setFormModal(prev => {
                            const atual = prev.servicoIds || [];
                            const novo = atual.includes(s.id) ? atual.filter(id => id !== s.id) : [...atual, s.id];
                            return { ...prev, servicoIds: novo };
                          })}
                          style={{
                            padding: '8px 10px', borderRadius: '6px', fontSize: '13px', cursor: 'pointer',
                            border: '1px solid #d4af37',
                            background: marcado ? '#d4af37' : 'transparent',
                            color: marcado ? '#1a1a1a' : '#d4af37',
                            fontWeight: 'bold'
                          }}
                        >
                          {s.nome}
                        </button>
                      );
                    })}
                  </div>
                  {(formModal.servicoIds || []).length === 0 && (
                    <p style={{ margin: 0, fontSize: '11px', color: '#f97316' }}>{t('cadastros.servicoTodosAviso')}</p>
                  )}

                  <label style={{ fontSize: '12px', color: '#999' }}>{t('cadastros.tipoDescontoCampo')}</label>
                  <select
                    value={formModal.tipoDesconto || 'preco_fixo'} onChange={(e) => setFormModal(prev => ({ ...prev, tipoDesconto: e.target.value }))}
                    style={{ padding: '10px', background: '#1a1a1a', color: '#e8e8e8', border: '1px solid #404040', borderRadius: '4px', fontSize: '14px' }}
                  >
                    <option value="preco_fixo">{t('cadastros.tipoDescontoPrecoFixo')}</option>
                    <option value="desconto_fixo">{t('cadastros.tipoDescontoDescontoFixo')}</option>
                    <option value="percentual">{t('cadastros.tipoDescontoPercentual')}</option>
                  </select>

                  <input
                    type="number"
                    placeholder={
                      formModal.tipoDesconto === 'percentual' ? t('cadastros.valorDescontoCampoPercentual')
                        : formModal.tipoDesconto === 'desconto_fixo' ? t('cadastros.valorDescontoCampoDescontoFixo')
                        : t('cadastros.valorDescontoCampoFixo')
                    }
                    value={formModal.valorDesconto ?? ''} onChange={(e) => setFormModal(prev => ({ ...prev, valorDesconto: e.target.value }))}
                    style={{ padding: '10px', background: '#1a1a1a', color: '#e8e8e8', border: '1px solid #404040', borderRadius: '4px', fontSize: '14px' }}
                  />

                  <label style={{ fontSize: '12px', color: '#999' }}>{t('cadastros.diasSemanaCampo')}</label>
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                    {DIAS_SEMANA_OPCOES.map((dia, idx) => (
                      <button
                        key={dia}
                        type="button"
                        onClick={() => toggleDiaSemanaForm(dia)}
                        style={{
                          padding: '8px 10px', borderRadius: '6px', fontSize: '13px', cursor: 'pointer',
                          border: '1px solid #d4af37',
                          background: (formModal.diasSemana || []).includes(dia) ? '#d4af37' : 'transparent',
                          color: (formModal.diasSemana || []).includes(dia) ? '#1a1a1a' : '#d4af37',
                          fontWeight: 'bold'
                        }}
                      >
                        {t(`cadastros.${CHAVES_DIA[idx]}`)}
                      </button>
                    ))}
                  </div>

                  <label style={{ fontSize: '12px', color: '#999' }}>{t('cadastros.horaInicioCampo')}</label>
                  <input
                    type="time" value={formModal.horaInicio || ''} onChange={(e) => setFormModal(prev => ({ ...prev, horaInicio: e.target.value }))}
                    style={{ padding: '10px', background: '#1a1a1a', color: '#e8e8e8', border: '1px solid #404040', borderRadius: '4px', fontSize: '14px' }}
                  />
                  <label style={{ fontSize: '12px', color: '#999' }}>{t('cadastros.horaFimCampo')}</label>
                  <input
                    type="time" value={formModal.horaFim || ''} onChange={(e) => setFormModal(prev => ({ ...prev, horaFim: e.target.value }))}
                    style={{ padding: '10px', background: '#1a1a1a', color: '#e8e8e8', border: '1px solid #404040', borderRadius: '4px', fontSize: '14px' }}
                  />

                  <label style={{ fontSize: '12px', color: '#999' }}>{t('cadastros.dataInicioCampo')}</label>
                  <div className="campo-data-wrapper">
                    <input
                      type="date" value={formModal.dataInicio || ''} onChange={(e) => setFormModal(prev => ({ ...prev, dataInicio: e.target.value }))}
                      style={{ width: '100%', padding: '10px', background: '#1a1a1a', color: '#e8e8e8', border: '1px solid #404040', borderRadius: '4px', fontSize: '14px', paddingRight: '34px', boxSizing: 'border-box' }}
                    />
                  </div>
                  <label style={{ fontSize: '12px', color: '#999' }}>{t('cadastros.dataFimCampo')}</label>
                  <div className="campo-data-wrapper">
                    <input
                      type="date" value={formModal.dataFim || ''} onChange={(e) => setFormModal(prev => ({ ...prev, dataFim: e.target.value }))}
                      style={{ width: '100%', padding: '10px', background: '#1a1a1a', color: '#e8e8e8', border: '1px solid #404040', borderRadius: '4px', fontSize: '14px', paddingRight: '34px', boxSizing: 'border-box' }}
                    />
                  </div>

                  <label style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#999', fontSize: '13px', cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={formModal.pontosFidelidade === true}
                      onChange={(e) => setFormModal(prev => ({ ...prev, pontosFidelidade: e.target.checked }))}
                    />
                    {t('cadastros.pontosFidelidadeCampo')}
                  </label>

                  <label style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#999', fontSize: '13px', cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={formModal.ativo !== false}
                      onChange={(e) => setFormModal(prev => ({ ...prev, ativo: e.target.checked }))}
                    />
                    {t('cadastros.ativoCampo')}
                  </label>
                </>
              ) : (
                <>
                  <input
                    type="text" placeholder={t('cadastros.nomeCampo')}
                    value={formModal.nome || ''} onChange={(e) => setFormModal(prev => ({ ...prev, nome: e.target.value }))}
                    style={{ padding: '10px', background: '#1a1a1a', color: '#e8e8e8', border: '1px solid #404040', borderRadius: '4px', fontSize: '14px' }}
                  />
                  <textarea
                    placeholder={t('cadastros.descricaoCampo')}
                    value={formModal.descricao || ''} onChange={(e) => setFormModal(prev => ({ ...prev, descricao: e.target.value }))}
                    style={{ padding: '10px', background: '#1a1a1a', color: '#e8e8e8', border: '1px solid #404040', borderRadius: '4px', fontSize: '14px', minHeight: '60px', fontFamily: 'inherit', resize: 'vertical' }}
                  />
                  {TELAS_COM_IMAGEM.includes(tela) && (
                    <div>
                      <label style={{ display: 'block', fontSize: '12px', color: '#999', marginBottom: '6px' }}>
                        {t('cadastros.imagemCampo')}
                      </label>
                      {(formModal.imagemPreview || formModal.imagemUrl) && (
                        <img
                          src={formModal.imagemPreview || formModal.imagemUrl}
                          alt=""
                          style={{ width: '100%', maxHeight: '140px', objectFit: 'cover', borderRadius: '6px', marginBottom: '8px' }}
                        />
                      )}
                      <input
                        type="file"
                        accept="image/*"
                        onChange={handleSelecionarImagem}
                        style={{ width: '100%', padding: '8px', background: '#1a1a1a', color: '#e8e8e8', border: '1px solid #404040', borderRadius: '4px', fontSize: '13px' }}
                      />
                    </div>
                  )}
                  <input
                    type="number" placeholder={t('cadastros.precoCampo')}
                    value={formModal.preco ?? ''} onChange={(e) => setFormModal(prev => ({ ...prev, preco: e.target.value }))}
                    style={{ padding: '10px', background: '#1a1a1a', color: '#e8e8e8', border: '1px solid #404040', borderRadius: '4px', fontSize: '14px' }}
                  />
                  {tela === 'servicos' && (
                    <input
                      type="number" placeholder={t('cadastros.duracaoCampo')}
                      value={formModal.duracaoMinutos ?? ''} onChange={(e) => setFormModal(prev => ({ ...prev, duracaoMinutos: e.target.value }))}
                      style={{ padding: '10px', background: '#1a1a1a', color: '#e8e8e8', border: '1px solid #404040', borderRadius: '4px', fontSize: '14px' }}
                    />
                  )}
                  {tela === 'produtos' && (
                    <input
                      type="number" placeholder={t('cadastros.estoqueCampo')}
                      value={formModal.estoque ?? ''} onChange={(e) => setFormModal(prev => ({ ...prev, estoque: e.target.value }))}
                      style={{ padding: '10px', background: '#1a1a1a', color: '#e8e8e8', border: '1px solid #404040', borderRadius: '4px', fontSize: '14px' }}
                    />
                  )}
                  {tela === 'meusPacotes' && (
                    <>
                      <div style={{ border: '1px solid #404040', borderRadius: '6px', padding: '10px' }}>
                        <div style={{ color: '#d4af37', fontSize: '13px', fontWeight: 'bold', marginBottom: '4px' }}>{t('cadastros.itensPacoteTitulo')}</div>
                        <div style={{ color: '#999', fontSize: '11px', marginBottom: '8px' }}>{t('cadastros.itensPacoteAjuda')}</div>
                        {servicos.filter(sv => sv.ativo !== false).map(sv => {
                          const marcado = Object.prototype.hasOwnProperty.call(formModal.itens || {}, sv.id);
                          return (
                            <div key={sv.id} style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '6px' }}>
                              <label style={{ flex: 1, display: 'flex', alignItems: 'center', gap: '8px', color: '#e8e8e8', fontSize: '13px', cursor: 'pointer' }}>
                                <input
                                  type="checkbox" checked={marcado}
                                  onChange={(e) => setFormModal(prev => {
                                    const itens = { ...(prev.itens || {}) };
                                    if (e.target.checked) itens[sv.id] = '1'; else delete itens[sv.id];
                                    return { ...prev, itens };
                                  })}
                                />
                                {sv.nome}
                              </label>
                              {marcado && (
                                <input
                                  type="number" min="1" placeholder="∞"
                                  value={formModal.itens[sv.id]}
                                  onChange={(e) => setFormModal(prev => ({ ...prev, itens: { ...prev.itens, [sv.id]: e.target.value } }))}
                                  style={{ width: '70px', padding: '6px', background: '#1a1a1a', color: '#e8e8e8', border: '1px solid #404040', borderRadius: '4px', fontSize: '13px' }}
                                />
                              )}
                            </div>
                          );
                        })}
                      </div>
                      <label style={{ color: '#999', fontSize: '12px' }}>{t('cadastros.cobrancaCampo')}</label>
                      <select
                        value={String(formModal.validadeDias || '30')} onChange={(e) => setFormModal(prev => ({ ...prev, validadeDias: e.target.value }))}
                        style={{ padding: '10px', background: '#1a1a1a', color: '#e8e8e8', border: '1px solid #404040', borderRadius: '4px', fontSize: '14px' }}
                      >
                        <option value="30">{t('cadastros.cobrancaMensal')}</option>
                        <option value="60">{t('cadastros.cobrancaBimestral')}</option>
                        <option value="90">{t('cadastros.cobrancaTrimestral')}</option>
                      </select>
                    </>
                  )}
                  {TELAS_COM_IMAGEM.includes(tela) && (
                    <label style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#999', fontSize: '13px', cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={formModal.ativo !== false}
                        onChange={(e) => setFormModal(prev => ({ ...prev, ativo: e.target.checked }))}
                      />
                      {t('cadastros.ativoCampo')}
                    </label>
                  )}
                </>
              )}

              <button
                type="button" className="btn-primary" onClick={salvarModal} style={{ marginTop: '4px' }}
                disabled={salvandoServico || salvandoProduto || salvandoPacote || salvandoPromocao}
              >
                {(salvandoServico || salvandoProduto || salvandoPacote || salvandoPromocao) ? t('comum.salvando') : t('comum.salvar')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default Cadastros;
