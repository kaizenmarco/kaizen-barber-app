import React, { useState, useEffect, useRef } from 'react';
import { supabase } from '../supabaseClient';
import CampoTelefone from '../components/CampoTelefone';
import { getSlotsLivresNoDia, paraMinutos, paraHHMM, getHorarioDoDia, buscarHorarioEstendido, buscarHorariosSemanais, buscarAgendamentosForaDoHorario, textoAvisoForaDoHorario, HORARIO_ESTENDIDO_PADRAO, HORARIO_ALMOCO } from '../config/horarios';
import { buscarHorariosAlmoco } from '../config/profissionais';
import { SERVICOS, buscarServicosCompletos } from '../config/servicos';
import { LOCALE_POR_IDIOMA_ADMIN, DIAS_SEMANA_ABREV_ADMIN, DIAS_SEMANA_ADMIN, IDIOMA_ADMIN_PADRAO, traduzirAdmin } from '../config/traducoesAdmin';
import { contarCancelamentosUltimaHora, LIMITE_ULTIMA_HORA_MIN } from '../config/reincidencias';

function Agendamentos({ t: tProp, idioma: idiomaProp, focoAgendamento, aoUsarFoco }) {
  const idioma = idiomaProp || IDIOMA_ADMIN_PADRAO;
  const t = tProp || ((chave, valores) => traduzirAdmin(idioma, chave, valores));
  const locale = LOCALE_POR_IDIOMA_ADMIN[idioma] || 'pt-BR';
  const diasAbrev = DIAS_SEMANA_ABREV_ADMIN[idioma] || DIAS_SEMANA_ABREV_ADMIN['pt-BR'];
  const diasNomes = DIAS_SEMANA_ADMIN[idioma] || DIAS_SEMANA_ADMIN['pt-BR'];

  const [agendamentos, setAgendamentos] = useState([]);
  const [carregando, setCarregando] = useState(true);
  const [abaProfissional, setAbaProfissional] = useState('11c0c7fb-e020-4c49-ab0a-28a16109b35f');
  const [mesAtual, setMesAtual] = useState(new Date());
  const [filtroStatus, setFiltroStatus] = useState('todos');
  const [horarioEstendido, setHorarioEstendido] = useState(HORARIO_ESTENDIDO_PADRAO);
  const [horariosAlmoco, setHorariosAlmoco] = useState({});
  const [horariosSemanais, setHorariosSemanais] = useState({}); // horário individual de cada profissional por dia da semana
  const [diaModal, setDiaModal] = useState(null); // data (YYYY-MM-DD) do dia clicado no calendário, ou null se fechado
  const [bloqueios, setBloqueios] = useState([]);
  const [agendamentoEditando, setAgendamentoEditando] = useState(null); // agendamento sendo editado (data/hora), ou null se fechado
  const [edicaoForm, setEdicaoForm] = useState({ data: '', horario: '', encaixe: false });
  const [salvandoEdicao, setSalvandoEdicao] = useState(false);

  // ---- Tela de Detalhes do Agendamento (modal ao tocar num bloco da timeline) ----
  const [detalhesAgendamento, setDetalhesAgendamento] = useState(null); // agendamento aberto nos detalhes, ou null se fechado
  const [campoRapidoEditando, setCampoRapidoEditando] = useState(null); // 'servico' | 'profissional' | 'duracao' | null
  const [valorCampoRapido, setValorCampoRapido] = useState('');
  const [salvandoCampoRapido, setSalvandoCampoRapido] = useState(false);
  const [notasDetalhes, setNotasDetalhes] = useState('');
  const [salvandoNotas, setSalvandoNotas] = useState(false);
  const [prontuarioAberto, setProntuarioAberto] = useState(false);
  const [carregandoProntuario, setCarregandoProntuario] = useState(false);
  const [prontuarioItens, setProntuarioItens] = useState([]);
  const [anamneseAberta, setAnamneseAberta] = useState(false);
  const [carregandoAnamnese, setCarregandoAnamnese] = useState(false);
  const [anamneseTexto, setAnamneseTexto] = useState('');
  const [salvandoAnamnese, setSalvandoAnamnese] = useState(false);

  // ---- Cancelamento com motivo (exige "quem cancelou" + motivo, alimenta a
  // tela Reincidentes em Mais quando é o cliente cancelando em cima da hora) ----
  const [cancelamentoAlvo, setCancelamentoAlvo] = useState(null); // agendamento sendo cancelado, ou null se modal fechado
  const [cancelamentoQuem, setCancelamentoQuem] = useState('cliente'); // 'cliente' | 'barbearia'
  const [cancelamentoMotivo, setCancelamentoMotivo] = useState('');
  const [salvandoCancelamento, setSalvandoCancelamento] = useState(false);

  // ---- Tela principal reformulada: dia selecionado + sub-abas ----
  // "dia" é a visão padrão ao abrir (grade horária de um único dia, sem
  // rolagem longa); "mes"/"lista"/"bloqueios" são as telas antigas,
  // preservadas do jeito que já funcionavam, só que atrás de sub-abas.
  // Usa os getters locais (não toISOString(), que converte pra UTC e erra
  // o dia entre 00h–09h no fuso do Japão) — mesmo motivo do gerarIntervaloDatas.
  const formatarDataLocalISO = (date) => {
    const ano = date.getFullYear();
    const mes = String(date.getMonth() + 1).padStart(2, '0');
    const dia = String(date.getDate()).padStart(2, '0');
    return `${ano}-${mes}-${dia}`;
  };
  // Mesma ideia da de cima, mas com hora — usada pra gravar cancelado_em
  // como timestamp "local" (sem timezone), no mesmo formato que data_hora
  // já usa, pra dar pra comparar os dois direto (ver config/reincidencias.js).
  const formatarDataHoraLocalISO = (date) => {
    const hora = String(date.getHours()).padStart(2, '0');
    const min = String(date.getMinutes()).padStart(2, '0');
    const seg = String(date.getSeconds()).padStart(2, '0');
    return `${formatarDataLocalISO(date)}T${hora}:${min}:${seg}`;
  };
  const hojeISO = formatarDataLocalISO(new Date());
  const [diaSelecionado, setDiaSelecionado] = useState(hojeISO);
  const [semanaAncora, setSemanaAncora] = useState(() => new Date());
  const [subView, setSubView] = useState('dia');

  // Relógio ao vivo — só usado pra desenhar a linha do "agora" na Agenda
  // (visão Dia). Atualiza a cada 30s, o suficiente pra linha ir andando
  // sem gastar bateria/recursos com atualização a cada segundo.
  const [agora, setAgora] = useState(() => new Date());
  useEffect(() => {
    const intervalo = setInterval(() => setAgora(new Date()), 30000);
    return () => clearInterval(intervalo);
  }, []);

  // No iPhone, o PWA às vezes recarrega a página sozinho quando a pessoa
  // sai pra outro app (Contatos, Telefone etc.) e volta — isso zera o
  // estado do React normalmente. Pra não perder o que já tinha sido
  // digitado no meio de um "Novo Agendamento", o formulário fica salvo no
  // localStorage (que sobrevive a esse recarregamento) e é restaurado
  // automaticamente assim que a tela abre de novo.
  const RASCUNHO_NOVO_AGENDAMENTO_STORAGE = 'kaizen_admin_rascunho_novo_agendamento';

  const lerRascunhoNovoAgendamento = () => {
    try {
      const salvo = localStorage.getItem(RASCUNHO_NOVO_AGENDAMENTO_STORAGE);
      return salvo ? JSON.parse(salvo) : null;
    } catch {
      return null;
    }
  };

  const rascunhoInicial = lerRascunhoNovoAgendamento();

  const [modalNovoAberto, setModalNovoAberto] = useState(() => !!rascunhoInicial?.modalAberto);
  const [modoEncaixe, setModoEncaixe] = useState(() => !!rascunhoInicial?.modoEncaixe);

  const [novoAgendamento, setNovoAgendamento] = useState(() => ({
    cliente: '',
    email: '',
    telefone: '',
    dataNascimento: '',
    data: '',
    horario: '',
    servico: '',
    profissional: '',
    ...(rascunhoInicial?.form || {})
  }));

  // Serviços já adicionados para o mesmo cliente (ex.: corte com um
  // profissional e coloração com outra) — gravados todos juntos no "Agendar".
  const [salvandoAgendamento, setSalvandoAgendamento] = useState(false);
  const [servicosAdicionados, setServicosAdicionados] = useState(() => rascunhoInicial?.servicosAdicionados || []);

  // Mantém o rascunho salvo enquanto a pessoa digita, e limpa quando o
  // modal fecha sem nada digitado (evita guardar rascunho "vazio" pra
  // sempre reabrir o modal à toa nas próximas visitas).
  useEffect(() => {
    try {
      const temAlgoDigitado = Object.values(novoAgendamento).some(v => !!v);
      if (!modalNovoAberto && !temAlgoDigitado) {
        localStorage.removeItem(RASCUNHO_NOVO_AGENDAMENTO_STORAGE);
        return;
      }
      localStorage.setItem(RASCUNHO_NOVO_AGENDAMENTO_STORAGE, JSON.stringify({
        modalAberto: modalNovoAberto,
        modoEncaixe,
        servicosAdicionados,
        form: novoAgendamento
      }));
    } catch {
      // sem localStorage disponível, só não persiste — não trava o app.
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [novoAgendamento, modalNovoAberto, modoEncaixe, servicosAdicionados]);

  const limparRascunhoNovoAgendamento = () => {
    try {
      localStorage.removeItem(RASCUNHO_NOVO_AGENDAMENTO_STORAGE);
    } catch {
      // ignora
    }
  };

  // Fechar de propósito (botão ✕ ou tocar fora do modal) descarta o
  // rascunho — diferente de a página recarregar sozinha, que restaura.
  const fecharModalNovoAgendamentoEDescartar = () => {
    setModalNovoAberto(false);
    setModoEncaixe(false);
    setServicosAdicionados([]);
    setNovoAgendamento({ cliente: '', email: '', telefone: '', dataNascimento: '', data: '', horario: '', servico: '', profissional: '' });
    limparRascunhoNovoAgendamento();
  };

  // Compara só os últimos 9 dígitos do telefone (ignora espaço/traço/+81 na
  // frente ou 0 local) — usado pra achar um cliente já cadastrado quando
  // não tem e-mail (agora opcional) pra procurar por ele.
  const normalizarTelefoneParaComparar = (str) => (str || '').replace(/\D/g, '').slice(-9);

  const [novoBloqueio, setNovoBloqueio] = useState({
    profissional: '',
    data: '',
    dataFim: '',
    diaInteiro: false,
    horaInicio: '',
    horaFim: '',
    motivo: ''
  });

  // Bloqueio rápido: clicar direto num horário vazio da timeline do dia
  // já abre este popup pré-preenchido (profissional/data/hora vêm de onde
  // clicou) — só falta confirmar o período e, se quiser, o motivo.
  const [bloqueioRapido, setBloqueioRapido] = useState(null);
  const [salvandoBloqueioRapido, setSalvandoBloqueioRapido] = useState(false);
  const DURACAO_PADRAO_BLOQUEIO_RAPIDO = 30; // minutos

  // Sentinela usado para representar "dia inteiro" — cobre de sobra o
  // horário de funcionamento do salão (ver getSlotsLivresNoDia), então
  // nenhum slot sobra livre naquele dia, sem precisar saber o horário exato.
  const HORA_INICIO_DIA_INTEIRO = '00:00';
  const HORA_FIM_DIA_INTEIRO = '23:59';
  const ehBloqueioDiaInteiro = (b) => b.horaInicio === HORA_INICIO_DIA_INTEIRO && b.horaFim === HORA_FIM_DIA_INTEIRO;
  const formatarHorarioBloqueio = (b) => ehBloqueioDiaInteiro(b) ? t('agendamentos.diaTodo') : `${b.horaInicio}–${b.horaFim}`;

  // Gera a lista de datas (YYYY-MM-DD) entre dataInicio e dataFim, inclusive.
  // IMPORTANTE: usa os getters locais (getFullYear/getMonth/getDate), não
  // toISOString() — toISOString() converte pra UTC, e no fuso do Japão
  // (UTC+9) meia-noite local vira 15h do dia anterior em UTC, fazendo o
  // bloqueio salvar sempre um dia antes do escolhido.
  const gerarIntervaloDatas = (dataInicioStr, dataFimStr) => {
    const datas = [];
    const cursor = new Date(`${dataInicioStr}T00:00:00`);
    const fim = new Date(`${dataFimStr || dataInicioStr}T00:00:00`);
    while (cursor <= fim) {
      const ano = cursor.getFullYear();
      const mes = String(cursor.getMonth() + 1).padStart(2, '0');
      const dia = String(cursor.getDate()).padStart(2, '0');
      datas.push(`${ano}-${mes}-${dia}`);
      cursor.setDate(cursor.getDate() + 1);
    }
    return datas;
  };

  // Gera os 7 dias (domingo a sábado) da semana que contém `ancora`, para o
  // carrossel de datas do topo da Agenda.
  const obterDiasDaSemana = (ancora) => {
    const inicioSemana = new Date(ancora);
    inicioSemana.setDate(inicioSemana.getDate() - inicioSemana.getDay());
    const dias = [];
    for (let i = 0; i < 7; i++) {
      const d = new Date(inicioSemana);
      d.setDate(inicioSemana.getDate() + i);
      dias.push(d);
    }
    return dias;
  };

  const mudarSemana = (deltaSemanas) => {
    const novaAncora = new Date(semanaAncora);
    novaAncora.setDate(novaAncora.getDate() + deltaSemanas * 7);
    setSemanaAncora(novaAncora);
  };

  // Iniciais pro avatar circular do profissional (ex: "Marco Kaizen" -> "MK").
  const obterIniciais = (nome) => nome
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map(parte => parte[0].toUpperCase())
    .join('');

  const statusOpcoes = ['AGENDADO', 'CONFIRMADO', 'REALIZADO', 'CANCELADO'];

  const profissionaisLista = [
    { id: 1, uuid: '11c0c7fb-e020-4c49-ab0a-28a16109b35f', nome: 'Marco Kaizen' },
    { id: 2, uuid: '66266181-d06b-4f54-bcc9-12dccc100cb4', nome: 'Gabriel Little Kaizen' },
    { id: 3, uuid: 'ad232428-9872-46db-82b3-27819ab353ff', nome: 'Neia' },
  ];

  // Serviços (nome, duração, preço) começam do array estático de
  // config/servicos.js e, assim que a busca no Supabase volta, passam a
  // refletir o catálogo cadastrado pelo Admin em Cadastros > Serviços —
  // mesma fonte usada pelo site público, pra nunca mais ficarem
  // dessincronizados (nem entre si, nem com o que foi editado no Admin).
  const [servicosLista, setServicosLista] = useState(SERVICOS);
  useEffect(() => {
    buscarServicosCompletos().then(setServicosLista);
  }, []);

  useEffect(() => {
    buscarHorarioEstendido().then(setHorarioEstendido);
    buscarHorariosAlmoco().then(setHorariosAlmoco);
    buscarHorariosSemanais().then(setHorariosSemanais);
  }, []);

  // Lista de clientes já cadastrados (nome/email/telefone/nascimento) — usada
  // só pra alimentar o autocomplete de "encontrar cliente já existente" ao
  // digitar o nome no formulário de Novo Agendamento (tanto pelo botão "+"
  // quanto pelo agendar-a-partir-do-clique na timeline). Busca uma vez só;
  // como é uma lista simples de nomes, não precisa recarregar a cada
  // agendamento criado.
  const [clientesLista, setClientesLista] = useState([]);
  useEffect(() => {
    supabase
      .from('clientes')
      .select('id, nome, email, telefone, data_nascimento')
      .order('nome', { ascending: true })
      .then(({ data, error }) => {
        if (!error && data) setClientesLista(data);
      });
  }, []);

  // Sugestões de nome que COMEÇAM com o texto digitado (não "contém" — é o
  // que foi pedido: conforme a pessoa vai digitando mais letras, a lista vai
  // ficando mais específica), no máximo 8 pra não virar uma lista enorme.
  const [sugestoesClienteAbertas, setSugestoesClienteAbertas] = useState(false);
  const filtrarClientesPorNome = (texto) => {
    const alvo = (texto || '').trim().toLowerCase();
    if (!alvo) return [];
    return clientesLista.filter(c => (c.nome || '').toLowerCase().startsWith(alvo)).slice(0, 8);
  };
  const selecionarClienteSugerido = (cliente) => {
    setNovoAgendamento(prev => ({
      ...prev,
      cliente: cliente.nome || '',
      email: cliente.email || '',
      telefone: cliente.telefone || '',
      dataNascimento: cliente.data_nascimento || ''
    }));
    setSugestoesClienteAbertas(false);
  };

  // Buscar agendamentos
  useEffect(() => {
    buscarAgendamentos();
    buscarBloqueios();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Tocou no aviso de "novo agendamento"/"cancelado" (ou na notificação
  // push): vai direto pro profissional, dia e horário dele, rola até o
  // cartão e deixa ele piscando em dourado. Cancelado não aparece na grade,
  // então abre os detalhes.
  const abertoPeloAviso = useRef(false); // a Agenda está no dia de um aviso tocado
  const [idEmFoco, setIdEmFoco] = useState(null);
  const [focoPendente, setFocoPendente] = useState(null);
  useEffect(() => {
    if (!focoAgendamento?.id) return;
    let cancelado = false;
    (async () => {
      const { data } = await supabase
        .from('agendamentos')
        .select('id, data_hora, profissional_id')
        .eq('id', focoAgendamento.id)
        .maybeSingle();
      if (cancelado) return;
      // Usado uma vez só: sem isso, ao voltar pra Agenda (ou reabrir o app)
      // ela pulava de novo pro dia do aviso em vez de abrir hoje.
      aoUsarFoco?.();
      if (!data) return;
      abertoPeloAviso.current = true;
      const dataStr = data.data_hora.split('T')[0];
      setAbaProfissional(data.profissional_id);
      setDiaSelecionado(dataStr);
      setSemanaAncora(new Date(`${dataStr}T00:00:00`));
      setSubView('dia');
      setFiltroStatus('todos');
      setDetalhesAgendamento(null);
      setFocoPendente(data.id);
      await buscarAgendamentos();
    })();
    return () => { cancelado = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focoAgendamento?.n]);

  // Voltou pro app (iPhone: saiu pra tela de início e abriu de novo) depois
  // de ter aberto um agendamento pelo aviso, ou depois de 10+ min fora, ou
  // virou o dia: a Agenda volta pra hoje.
  useEffect(() => {
    let saiuEm = null;
    const aoMudarVisibilidade = () => {
      if (document.visibilityState === 'hidden') {
        saiuEm = Date.now();
        return;
      }
      if (saiuEm === null) return;
      const ficouFora = Date.now() - saiuEm;
      const diaSaida = formatarDataLocalISO(new Date(saiuEm));
      saiuEm = null;
      const hoje = formatarDataLocalISO(new Date());
      if (!abertoPeloAviso.current && ficouFora < 10 * 60 * 1000 && diaSaida === hoje) return;
      abertoPeloAviso.current = false;
      setDiaSelecionado(hoje);
      setSemanaAncora(new Date());
      setMesAtual(new Date());
      setIdEmFoco(null);
      buscarAgendamentos();
    };
    document.addEventListener('visibilitychange', aoMudarVisibilidade);
    return () => document.removeEventListener('visibilitychange', aoMudarVisibilidade);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!focoPendente) return undefined;
    const ag = agendamentos.find(a => a.id === focoPendente);
    if (!ag) return undefined;
    setFocoPendente(null);
    if (ag.status === 'CANCELADO') {
      abrirDetalhesAgendamento(ag);
      return undefined;
    }
    setIdEmFoco(ag.id);
    // Sem cleanup de propósito: o setFocoPendente(null) acima re-roda este
    // efeito e um cleanup cancelaria a rolagem.
    setTimeout(() => {
      document.getElementById(`agenda-card-${ag.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 150);
    setTimeout(() => setIdEmFoco(atual => (atual === ag.id ? null : atual)), 6000);
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agendamentos, focoPendente]);

  // ---- Cálculo de horários disponíveis para o formulário "Novo Agendamento" ----
  // Usa a mesma lógica de duração por serviço do site público (config/horarios.js
  // + config/servicos.js), e os agendamentos já carregados nesta tela para saber
  // o que está ocupado — assim Admin e site público nunca mais mostram
  // disponibilidades diferentes para o mesmo dia.
  const profissionalNovoObj = profissionaisLista.find(p => p.nome === novoAgendamento.profissional);
  const servicoNovoObj = servicosLista.find(s => s.nome === novoAgendamento.servico);
  const duracaoNovoAgendamento = servicoNovoObj ? servicoNovoObj.duracaoMinutos : 60;

  const intervalosOcupadosNoDia = (!profissionalNovoObj || !novoAgendamento.data) ? [] : [
    ...agendamentos
      .filter(a => a.profissionalId === profissionalNovoObj.uuid && a.data === novoAgendamento.data && a.status !== 'CANCELADO')
      .map(a => {
        const inicioMin = paraMinutos(a.hora);
        const duracao = a.duracaoMinutosManual || servicosLista.find(s => s.nome === a.servico)?.duracaoMinutos || 60;
        return { inicioMin, fimMin: inicioMin + duracao, cliente: a.cliente, hora: a.hora, servico: a.servico };
      }),
    ...bloqueios
      .filter(b => b.profissionalId === profissionalNovoObj.uuid && b.data === novoAgendamento.data)
      .map(b => ({
        inicioMin: paraMinutos(b.horaInicio),
        fimMin: paraMinutos(b.horaFim),
        cliente: b.motivo ? `${t('agendamentos.bloqueioTag')} — ${b.motivo}` : t('agendamentos.bloqueioTag'),
        hora: b.horaInicio,
        servico: t('agendamentos.bloqueioTag')
      })),
    ...servicosAdicionados
      .filter(i => i.profissional === novoAgendamento.profissional && i.data === novoAgendamento.data)
      .map(i => ({
        inicioMin: paraMinutos(i.horario),
        fimMin: paraMinutos(i.horario) + i.duracaoMinutos,
        cliente: novoAgendamento.cliente,
        hora: i.horario,
        servico: i.servico
      }))
  ];

  const slotsDisponiveisNovoAgendamento = (!profissionalNovoObj || !servicoNovoObj || !novoAgendamento.data) ? [] : (() => {
    const dataObj = new Date(`${novoAgendamento.data}T00:00:00`);
    return getSlotsLivresNoDia(dataObj, duracaoNovoAgendamento, intervalosOcupadosNoDia, horarioEstendido, horariosAlmoco[profissionalNovoObj.uuid] || HORARIO_ALMOCO, horariosSemanais[profissionalNovoObj.uuid]);
  })();

  const totalServicosAAgendar = servicosAdicionados.length + (novoAgendamento.servico ? 1 : 0);

  const conflitosEncaixe = (!modoEncaixe || !novoAgendamento.horario) ? [] : (() => {
    const inicioMin = paraMinutos(novoAgendamento.horario);
    const fimMin = inicioMin + duracaoNovoAgendamento;
    return intervalosOcupadosNoDia.filter(o => inicioMin < o.fimMin && fimMin > o.inicioMin);
  })();

  // ---- Cálculo de horários disponíveis para o modal "Editar Agendamento" ----
  // Mesma lógica do "Novo Agendamento" acima, mas excluindo o próprio
  // agendamento em edição da lista de ocupados (senão ele "colidiria" consigo
  // mesmo e nenhum horário apareceria livre, nem o horário atual dele).
  const duracaoEdicao = agendamentoEditando
    ? (agendamentoEditando.duracaoMinutosManual || servicosLista.find(s => s.nome === agendamentoEditando.servico)?.duracaoMinutos || 60)
    : 60;

  // Profissional escolhido na edição (pode ser outro que o atual) — os
  // horários livres e o almoço são os DELE.
  const profissionalEdicaoId = edicaoForm.profissionalId || agendamentoEditando?.profissionalId;
  const profissionalEdicaoNome = profissionaisLista.find(p => p.uuid === profissionalEdicaoId)?.nome || agendamentoEditando?.profissional;

  const intervalosOcupadosEdicao = (!agendamentoEditando || !edicaoForm.data) ? [] : [
    ...agendamentos
      .filter(a => a.id !== agendamentoEditando.id && a.profissionalId === profissionalEdicaoId && a.data === edicaoForm.data && a.status !== 'CANCELADO')
      .map(a => {
        const inicioMin = paraMinutos(a.hora);
        const duracao = a.duracaoMinutosManual || servicosLista.find(s => s.nome === a.servico)?.duracaoMinutos || 60;
        return { inicioMin, fimMin: inicioMin + duracao, cliente: a.cliente, hora: a.hora, servico: a.servico };
      }),
    ...bloqueios
      .filter(b => b.profissionalId === profissionalEdicaoId && b.data === edicaoForm.data)
      .map(b => ({
        inicioMin: paraMinutos(b.horaInicio),
        fimMin: paraMinutos(b.horaFim),
        cliente: b.motivo ? `${t('agendamentos.bloqueioTag')} — ${b.motivo}` : t('agendamentos.bloqueioTag'),
        hora: b.horaInicio,
        servico: t('agendamentos.bloqueioTag')
      }))
  ];

  const slotsDisponiveisEdicao = (!agendamentoEditando || !edicaoForm.data) ? [] : (() => {
    const dataObj = new Date(`${edicaoForm.data}T00:00:00`);
    return getSlotsLivresNoDia(dataObj, duracaoEdicao, intervalosOcupadosEdicao, horarioEstendido, horariosAlmoco[profissionalEdicaoId] || HORARIO_ALMOCO, horariosSemanais[profissionalEdicaoId]);
  })();

  const conflitosEncaixeEdicao = (!edicaoForm.encaixe || !edicaoForm.horario) ? [] : (() => {
    const inicioMin = paraMinutos(edicaoForm.horario);
    const fimMin = inicioMin + duracaoEdicao;
    return intervalosOcupadosEdicao.filter(o => inicioMin < o.fimMin && fimMin > o.inicioMin);
  })();

  const buscarAgendamentos = async () => {
    setCarregando(true);
    try {
      const { data, error } = await supabase
        .from('agendamentos')
        .select(`
          id,
          cliente_id,
          profissional_id,
          servico_id,
          data_hora,
          status,
          preco_final,
          observacoes,
          criado_em,
          preferencia_profissional,
          duracao_minutos_manual,
          motivo_cancelamento,
          cancelado_por,
          cancelado_em,
          utm_source, utm_campaign, utm_content,
          grupo_preco_id, grupos_preco:grupo_preco_id(nome), elegivel_desconto_recorrencia, preco_antes_desconto,
          clientes(id, nome, email, telefone),
          profissionais:profissional_id(id, nome),
          servicos:servico_id(id, nome)
        `)
        .order('data_hora', { ascending: false });

      if (error) throw error;

      const agendamentosFormatados = data.map(agendamento => {
        const dataHora = new Date(agendamento.data_hora);

        return {
          id: agendamento.id,
          clienteId: agendamento.cliente_id,
          cliente: agendamento.clientes?.nome || t('agendamentos.desconhecido'),
          email: agendamento.clientes?.email || '',
          telefone: agendamento.clientes?.telefone || '',
          data: agendamento.data_hora?.split('T')[0] || '',
          hora: agendamento.data_hora?.split('T')[1]?.substring(0, 5) || '',
          diaSemanaIndex: dataHora.getDay(),
          servico: agendamento.servicos?.nome || 'N/A',
          servicoId: agendamento.servico_id,
          profissional: agendamento.profissionais?.nome || 'N/A',
          profissionalId: agendamento.profissional_id,
          status: agendamento.status,
          preco: agendamento.preco_final,
          grupoPreco: agendamento.grupo_preco_id ? (agendamento.grupos_preco?.nome || t('agendamentos.precoEspecial')) : null,
          descontoRecorrencia: !!agendamento.elegivel_desconto_recorrencia,
          precoAntesDesconto: agendamento.preco_antes_desconto ? Number(agendamento.preco_antes_desconto) : null,
          observacoesCompletas: agendamento.observacoes || '',
          encaixe: !!agendamento.observacoes?.startsWith('[ENCAIXE]'),
          origemAnuncio: agendamento.utm_source ? [agendamento.utm_source, agendamento.utm_campaign, agendamento.utm_content].filter(Boolean).join(' · ') : null,
          origemAnuncioCurto: agendamento.utm_content || agendamento.utm_campaign || agendamento.utm_source || null,
          criadoEm: agendamento.criado_em,
          preferenciaProfissional: !!agendamento.preferencia_profissional,
          duracaoMinutosManual: agendamento.duracao_minutos_manual || null,
          motivoCancelamento: agendamento.motivo_cancelamento || '',
          canceladoPor: agendamento.cancelado_por || null,
          canceladoEm: agendamento.cancelado_em || null
        };
      });

      setAgendamentos(agendamentosFormatados);
    } catch (error) {
      alert(t('agendamentos.erroBuscar', { msg: error.message }));
    } finally {
      setCarregando(false);
    }
  };

  const buscarBloqueios = async () => {
    try {
      const { data, error } = await supabase
        .from('bloqueios_horario')
        .select('id, profissional_id, data, horario_inicio, horario_fim, motivo')
        .order('data', { ascending: true });

      if (error) throw error;

      const bloqueiosFormatados = data.map(b => ({
        id: b.id,
        profissionalId: b.profissional_id,
        data: b.data,
        horaInicio: b.horario_inicio?.substring(0, 5) || '',
        horaFim: b.horario_fim?.substring(0, 5) || '',
        motivo: b.motivo || ''
      }));

      setBloqueios(bloqueiosFormatados);
    } catch (error) {
      console.error('Erro ao buscar bloqueios:', error);
    }
  };

  const handleInputChange = (e) => {
    const { name, value } = e.target;
    setNovoAgendamento({ ...novoAgendamento, [name]: value });
  };

  const handleBloqueioInputChange = (e) => {
    const { name, value, type, checked } = e.target;
    setNovoBloqueio({ ...novoBloqueio, [name]: type === 'checkbox' ? checked : value });
  };

  const handleCriarBloqueio = async (e) => {
    e.preventDefault();

    if (!novoBloqueio.profissional || !novoBloqueio.data) {
      alert(t('agendamentos.preencherObrigatorios'));
      return;
    }

    if (!novoBloqueio.diaInteiro && (!novoBloqueio.horaInicio || !novoBloqueio.horaFim)) {
      alert(t('agendamentos.preencherObrigatorios'));
      return;
    }

    if (novoBloqueio.dataFim && novoBloqueio.dataFim < novoBloqueio.data) {
      alert(t('agendamentos.dataFimAntesInicio'));
      return;
    }

    if (!novoBloqueio.diaInteiro && paraMinutos(novoBloqueio.horaFim) <= paraMinutos(novoBloqueio.horaInicio)) {
      alert(t('agendamentos.horarioFimAntesInicio'));
      return;
    }

    try {
      const profissionalSelecionado = profissionaisLista.find(p => p.nome === novoBloqueio.profissional);
      const horaInicio = novoBloqueio.diaInteiro ? HORA_INICIO_DIA_INTEIRO : novoBloqueio.horaInicio;
      const horaFim = novoBloqueio.diaInteiro ? HORA_FIM_DIA_INTEIRO : novoBloqueio.horaFim;
      const datas = gerarIntervaloDatas(novoBloqueio.data, novoBloqueio.dataFim);

      const linhas = datas.map(data => ({
        profissional_id: profissionalSelecionado?.uuid,
        data,
        horario_inicio: horaInicio,
        horario_fim: horaFim,
        motivo: novoBloqueio.motivo || null
      }));

      const { error } = await supabase
        .from('bloqueios_horario')
        .insert(linhas);

      if (error) throw error;

      alert(datas.length > 1 ? t('agendamentos.bloqueioCriadoPeriodo', { n: datas.length }) : t('agendamentos.bloqueioCriado'));
      setNovoBloqueio({ profissional: '', data: '', dataFim: '', diaInteiro: false, horaInicio: '', horaFim: '', motivo: '' });
      buscarBloqueios();
    } catch (error) {
      alert(t('agendamentos.erroCriarBloqueio', { msg: error.message }));
    }
  };

  const handleDeletarBloqueio = async (bloqueioId) => {
    if (!window.confirm(t('agendamentos.confirmarDeletarBloqueio'))) return;

    try {
      const { error } = await supabase
        .from('bloqueios_horario')
        .delete()
        .eq('id', bloqueioId);

      if (error) throw error;

      alert(t('agendamentos.bloqueioDeletado'));
      buscarBloqueios();
    } catch (error) {
      alert(t('agendamentos.erroDeletarBloqueio', { msg: error.message }));
    }
  };

  // Abre o popup de bloqueio rápido já com profissional/data/hora
  // preenchidos a partir de onde a pessoa clicou na timeline do dia.
  const abrirBloqueioRapido = (minutosClicados) => {
    const inicioArredondado = Math.floor(minutosClicados / SLOT_MINUTOS) * SLOT_MINUTOS;
    const inicio = Math.min(Math.max(inicioArredondado, aberturaMinDia), Math.max(aberturaMinDia, fechamentoMinDia - SLOT_MINUTOS));
    const fim = Math.min(fechamentoMinDia, inicio + DURACAO_PADRAO_BLOQUEIO_RAPIDO);
    setBloqueioRapido({
      profissionalId: abaProfissional,
      data: diaSelecionado,
      horaInicio: paraHHMM(inicio),
      horaFim: paraHHMM(fim),
      motivo: ''
    });
  };

  const fecharBloqueioRapido = () => setBloqueioRapido(null);

  const handleConfirmarBloqueioRapido = async () => {
    if (!bloqueioRapido.horaInicio || !bloqueioRapido.horaFim) {
      alert(t('agendamentos.preencherObrigatorios'));
      return;
    }
    if (paraMinutos(bloqueioRapido.horaFim) <= paraMinutos(bloqueioRapido.horaInicio)) {
      alert(t('agendamentos.horarioFimAntesInicio'));
      return;
    }

    setSalvandoBloqueioRapido(true);
    try {
      const { error } = await supabase.from('bloqueios_horario').insert([{
        profissional_id: bloqueioRapido.profissionalId,
        data: bloqueioRapido.data,
        horario_inicio: bloqueioRapido.horaInicio,
        horario_fim: bloqueioRapido.horaFim,
        motivo: bloqueioRapido.motivo || null
      }]);

      if (error) throw error;

      const profBloqueado = bloqueioRapido.profissionalId;
      setBloqueioRapido(null);
      buscarBloqueios();
      const fora = await buscarAgendamentosForaDoHorario(profBloqueado);
      if (fora.length > 0) {
        alert(t('agendamentos.foraHorarioAviso', { n: fora.length, lista: textoAvisoForaDoHorario(fora, t) }));
      }
    } catch (error) {
      alert(t('agendamentos.erroCriarBloqueio', { msg: error.message }));
    } finally {
      setSalvandoBloqueioRapido(false);
    }
  };

  // Confere o serviço que está aberto no formulário e devolve o item pronto
  // pra gravar (ou null, se faltar algo ou a pessoa desistir no aviso).
  const validarServicoDoFormulario = () => {
    if (!novoAgendamento.data || !novoAgendamento.horario || !servicoNovoObj || !profissionalNovoObj) {
      alert(t('agendamentos.preencherObrigatorios'));
      return null;
    }

    // Fora do modo Encaixe, só deixa agendar em horários que a própria tela
    // calculou como livres (evita conflito criado por engano).
    if (!modoEncaixe && !slotsDisponiveisNovoAgendamento.includes(novoAgendamento.horario)) {
      alert(t('agendamentos.horarioIndisponivel'));
      return null;
    }

    // No modo Encaixe, se colide com outro agendamento, exige confirmação
    // explícita descrevendo o conflito — quem confirma assume a responsabilidade.
    if (modoEncaixe && conflitosEncaixe.length > 0) {
      const resumoConflito = conflitosEncaixe
        .map(c => `${c.hora} - ${c.cliente} (${c.servico})`)
        .join('\n');
      const confirmou = window.confirm(
        t('agendamentos.confirmarEncaixe', { horario: novoAgendamento.horario, prof: novoAgendamento.profissional, resumo: resumoConflito })
      );
      if (!confirmou) return null;
    }

    // Mesmo cliente, mesmo horário, com outro profissional.
    const inicio = paraMinutos(novoAgendamento.horario);
    const sobrepostos = servicosAdicionados.filter(i => i.profissional !== novoAgendamento.profissional
      && i.data === novoAgendamento.data
      && inicio < paraMinutos(i.horario) + i.duracaoMinutos
      && inicio + duracaoNovoAgendamento > paraMinutos(i.horario));
    if (sobrepostos.length > 0 && !window.confirm(t('agendamentos.mesmoHorarioCliente', {
      lista: sobrepostos.map(i => `${i.horario} - ${i.servico} (${i.profissional})`).join('\n')
    }))) return null;

    return {
      servico: servicoNovoObj.nome,
      servicoId: servicoNovoObj.uuid,
      profissional: profissionalNovoObj.nome,
      profissionalId: profissionalNovoObj.uuid,
      data: novoAgendamento.data,
      horario: novoAgendamento.horario,
      duracaoMinutos: duracaoNovoAgendamento,
      observacoes: (modoEncaixe && conflitosEncaixe.length > 0)
        ? `[ENCAIXE] Agendado manualmente pelo Admin, sobrepondo: ${conflitosEncaixe.map(c => `${c.hora} ${c.cliente}`).join(', ')}`
        : (modoEncaixe ? '[ENCAIXE] Agendado manualmente pelo Admin fora dos horários padrão.' : null)
    };
  };

  const handleAdicionarOutroServico = () => {
    const item = validarServicoDoFormulario();
    if (!item) return;
    setServicosAdicionados([...servicosAdicionados, item]);
    // Mantém o cliente e a data; só o serviço seguinte é escolhido de novo.
    setNovoAgendamento(prev => ({ ...prev, servico: '', profissional: '', horario: '' }));
    setModoEncaixe(false);
  };

  const handleAgendar = async (e) => {
    e.preventDefault();
    if (salvandoAgendamento) return;

    if (!novoAgendamento.cliente || !novoAgendamento.telefone) {
      alert(t('agendamentos.preencherObrigatorios'));
      return;
    }

    // Com serviços já na lista, o formulário pode estar vazio.
    const formularioVazio = !novoAgendamento.servico && !novoAgendamento.profissional && !novoAgendamento.horario;
    const itens = [...servicosAdicionados];
    if (itens.length === 0 || !formularioVazio) {
      const item = validarServicoDoFormulario();
      if (!item) return;
      itens.push(item);
    }

    setSalvandoAgendamento(true);
    try {
      let clienteId = null;

      // Tenta achar o cliente pelo e-mail primeiro (se foi digitado — agora
      // é opcional); se não achar (ou não tiver e-mail), tenta pelo
      // telefone, que é sempre obrigatório aqui.
      if (novoAgendamento.email) {
        const { data: porEmail } = await supabase
          .from('clientes')
          .select('id')
          .eq('email', novoAgendamento.email)
          .single();
        if (porEmail) clienteId = porEmail.id;
      }

      if (!clienteId) {
        const alvo = normalizarTelefoneParaComparar(novoAgendamento.telefone);
        if (alvo) {
          const { data: candidatos } = await supabase
            .from('clientes')
            .select('id, telefone')
            .not('telefone', 'is', null);
          const achado = (candidatos || []).find(c => normalizarTelefoneParaComparar(c.telefone) === alvo);
          if (achado) clienteId = achado.id;
        }
      }

      if (clienteId) {
        // Cliente já existia — se ele não tinha e-mail/data de nascimento
        // salvos ainda, aproveita os dados digitados agora pra completar o
        // cadastro (sem sobrescrever o que já tinha).
        await supabase
          .from('clientes')
          .update({
            email: novoAgendamento.email || undefined,
            data_nascimento: novoAgendamento.dataNascimento || undefined
          })
          .eq('id', clienteId)
          .or('email.is.null,data_nascimento.is.null');

        // Cadastro antigo com telefone sem "+país": grava no formato
        // internacional que veio do seletor (pro WhatsApp abrir no país certo).
        await supabase
          .from('clientes')
          .update({ telefone: novoAgendamento.telefone })
          .eq('id', clienteId)
          .not('telefone', 'like', '+%');
      } else {
        const { data: novoCliente, error: erroCliente } = await supabase
          .from('clientes')
          .insert([{
            nome: novoAgendamento.cliente,
            email: novoAgendamento.email || null,
            telefone: novoAgendamento.telefone || null,
            data_nascimento: novoAgendamento.dataNascimento || null
          }])
          .select('id')
          .single();

        if (erroCliente) throw erroCliente;
        clienteId = novoCliente.id;
      }

      // Um insert só: ou grava todos os serviços, ou nenhum.
      const { error: erroAgendamento } = await supabase
        .from('agendamentos')
        .insert(itens.map(item => ({
          cliente_id: clienteId,
          profissional_id: item.profissionalId,
          servico_id: item.servicoId,
          data_hora: `${item.data}T${item.horario}:00`,
          status: 'AGENDADO',
          preco_final: 0,
          observacoes: item.observacoes
        })));

      if (erroAgendamento) throw erroAgendamento;

      alert(itens.length > 1 ? t('agendamentos.criadosComSucesso', { n: itens.length }) : t('agendamentos.criadoComSucesso'));
      setServicosAdicionados([]);
      setNovoAgendamento({ cliente: '', email: '', telefone: '', dataNascimento: '', data: '', horario: '', servico: '', profissional: '' });
      setModoEncaixe(false);
      setModalNovoAberto(false);
      limparRascunhoNovoAgendamento();
      buscarAgendamentos();
    } catch (error) {
      alert(t('agendamentos.erroAoCriar', { msg: error.message }));
    } finally {
      setSalvandoAgendamento(false);
    }
  };

  const handleAlterarStatus = async (agendamentoId, novoStatus) => {
    try {
      const { error } = await supabase
        .from('agendamentos')
        .update({ status: novoStatus })
        .eq('id', agendamentoId);

      if (error) throw error;

      alert(t('agendamentos.statusAtualizado'));
      buscarAgendamentos();
    } catch (error) {
      alert(t('agendamentos.erroAtualizarStatus', { msg: error.message }));
    }
  };

  // Sempre que o novo status for CANCELADO, abre o modal pedindo motivo +
  // quem cancelou (em vez de aplicar direto) — é o que alimenta a tela
  // Reincidentes quando é o cliente cancelando em cima da hora. Qualquer
  // outro status continua indo direto, como sempre.
  const handleMudarStatusOuCancelar = (agendamento, novoStatus) => {
    if (novoStatus === 'CANCELADO') {
      iniciarCancelamento(agendamento);
    } else {
      handleAlterarStatus(agendamento.id, novoStatus);
    }
  };

  const iniciarCancelamento = (agendamento) => {
    setCancelamentoAlvo(agendamento);
    setCancelamentoQuem('cliente');
    setCancelamentoMotivo('');
  };

  const fecharModalCancelamento = () => {
    setCancelamentoAlvo(null);
    setCancelamentoMotivo('');
  };

  const handleConfirmarCancelamento = async () => {
    if (!cancelamentoAlvo) return;
    if (!cancelamentoMotivo.trim()) {
      alert(t('agendamentos.motivoCancelamentoObrigatorio'));
      return;
    }
    setSalvandoCancelamento(true);
    try {
      const agora = new Date();
      const { error } = await supabase
        .from('agendamentos')
        .update({
          status: 'CANCELADO',
          motivo_cancelamento: cancelamentoMotivo.trim(),
          cancelado_por: cancelamentoQuem,
          cancelado_em: formatarDataHoraLocalISO(agora)
        })
        .eq('id', cancelamentoAlvo.id);

      if (error) throw error;

      // Se foi o cliente que pediu e faltava menos de 2h pro horário, é uma
      // reincidência de última hora — avisa o Admin na hora, além de já
      // aparecer depois na tela Reincidentes (menu Mais).
      if (cancelamentoQuem === 'cliente') {
        const dataHoraAgendamento = new Date(`${cancelamentoAlvo.data}T${cancelamentoAlvo.hora}:00`);
        const diffMin = (dataHoraAgendamento - agora) / 60000;
        if (diffMin < LIMITE_ULTIMA_HORA_MIN) {
          const total = await contarCancelamentosUltimaHora(cancelamentoAlvo.clienteId);
          alert(t('agendamentos.avisoReincidencia', { nome: cancelamentoAlvo.cliente, n: total }));
        }
      }

      alert(t('agendamentos.cancelado'));
      fecharModalCancelamento();
      fecharDetalhesAgendamento();
      buscarAgendamentos();
    } catch (error) {
      alert(t('agendamentos.erroCancelar', { msg: error.message }));
    } finally {
      setSalvandoCancelamento(false);
    }
  };

  const handleDeletar = async (agendamentoId) => {
    if (!window.confirm(t('agendamentos.confirmarDeletar'))) return;

    try {
      const { error } = await supabase
        .from('agendamentos')
        .delete()
        .eq('id', agendamentoId);

      if (error) throw error;

      alert(t('agendamentos.deletado'));
      buscarAgendamentos();
    } catch (error) {
      alert(t('agendamentos.erroDeletar', { msg: error.message }));
    }
  };

  const abrirEdicao = (agendamento, profissionalId = agendamento.profissionalId) => {
    setAgendamentoEditando(agendamento);
    setEdicaoForm({ data: agendamento.data, horario: agendamento.hora, encaixe: false, profissionalId });
  };

  const fecharEdicao = () => {
    setAgendamentoEditando(null);
    setEdicaoForm({ data: '', horario: '', encaixe: false, profissionalId: '' });
  };

  const handleEdicaoInputChange = (e) => {
    const { name, value, type, checked } = e.target;
    setEdicaoForm(prev => ({ ...prev, [name]: type === 'checkbox' ? checked : value }));
  };

  // ==========================================================================
  // Tela de Detalhes do Agendamento — abre ao tocar num bloco da timeline.
  // Funciona como painel de controle daquele atendimento: edição rápida,
  // observações, toggles de status, lembrete via WhatsApp, prontuário e
  // anamnese simplificados do cliente.
  // ==========================================================================

  // observacoes guarda um possível marcador de sistema "[ENCAIXE] ..." na
  // primeira linha — separa esse marcador das notas livres do Admin, pra não
  // perder a tag ao salvar novas anotações.
  const separarObservacoes = (obs) => {
    if (!obs) return { tag: '', notas: '' };
    if (obs.startsWith('[ENCAIXE]')) {
      const linhas = obs.split('\n');
      return { tag: linhas[0], notas: linhas.slice(1).join('\n') };
    }
    return { tag: '', notas: obs };
  };

  const abrirDetalhesAgendamento = (agendamento) => {
    setDetalhesAgendamento(agendamento);
    setNotasDetalhes(separarObservacoes(agendamento.observacoesCompletas).notas);
    setCampoRapidoEditando(null);
    setValorCampoRapido('');
    setProntuarioAberto(false);
    setProntuarioItens([]);
    setAnamneseAberta(false);
    setAnamneseTexto('');
  };

  const fecharDetalhesAgendamento = () => {
    setDetalhesAgendamento(null);
    setCampoRapidoEditando(null);
    setValorCampoRapido('');
    setNotasDetalhes('');
    setProntuarioAberto(false);
    setProntuarioItens([]);
    setAnamneseAberta(false);
    setAnamneseTexto('');
  };

  const handleToggleConfirmadoDetalhes = async () => {
    if (!detalhesAgendamento) return;
    const statusAnterior = detalhesAgendamento.status;
    const novoStatus = statusAnterior === 'CONFIRMADO' ? 'AGENDADO' : 'CONFIRMADO';
    setDetalhesAgendamento(prev => ({ ...prev, status: novoStatus }));
    try {
      const { error } = await supabase.from('agendamentos').update({ status: novoStatus }).eq('id', detalhesAgendamento.id);
      if (error) throw error;
      buscarAgendamentos();
    } catch (error) {
      alert(t('agendamentos.erroAtualizarStatus', { msg: error.message }));
      setDetalhesAgendamento(prev => ({ ...prev, status: statusAnterior }));
    }
  };

  const handleToggleAusenteDetalhes = async () => {
    if (!detalhesAgendamento) return;
    const statusAnterior = detalhesAgendamento.status;
    const novoStatus = statusAnterior === 'NÃO_COMPARECEU' ? 'AGENDADO' : 'NÃO_COMPARECEU';
    setDetalhesAgendamento(prev => ({ ...prev, status: novoStatus }));
    try {
      const { error } = await supabase.from('agendamentos').update({ status: novoStatus }).eq('id', detalhesAgendamento.id);
      if (error) throw error;
      buscarAgendamentos();
    } catch (error) {
      alert(t('agendamentos.erroAtualizarStatus', { msg: error.message }));
      setDetalhesAgendamento(prev => ({ ...prev, status: statusAnterior }));
    }
  };

  const handleTogglePreferenciaDetalhes = async () => {
    if (!detalhesAgendamento) return;
    const anterior = detalhesAgendamento.preferenciaProfissional;
    const novoValor = !anterior;
    setDetalhesAgendamento(prev => ({ ...prev, preferenciaProfissional: novoValor }));
    try {
      const { error } = await supabase.from('agendamentos').update({ preferencia_profissional: novoValor }).eq('id', detalhesAgendamento.id);
      if (error) throw error;
      buscarAgendamentos();
    } catch (error) {
      alert(t('agendamentos.erroAtualizarStatus', { msg: error.message }));
      setDetalhesAgendamento(prev => ({ ...prev, preferenciaProfissional: anterior }));
    }
  };

  const handleSalvarNotasDetalhes = async () => {
    if (!detalhesAgendamento) return;
    const { tag } = separarObservacoes(detalhesAgendamento.observacoesCompletas);
    const novaObservacao = tag
      ? `${tag}${notasDetalhes ? `\n${notasDetalhes}` : ''}`
      : (notasDetalhes || null);
    setSalvandoNotas(true);
    try {
      const { error } = await supabase.from('agendamentos').update({ observacoes: novaObservacao }).eq('id', detalhesAgendamento.id);
      if (error) throw error;
      setDetalhesAgendamento(prev => ({ ...prev, observacoesCompletas: novaObservacao || '' }));
      buscarAgendamentos();
      alert(t('agendamentos.notasSalvas'));
    } catch (error) {
      alert(t('agendamentos.erroSalvarCampo', { msg: error.message }));
    } finally {
      setSalvandoNotas(false);
    }
  };

  const handleAlterarParaEncaixeDetalhes = async () => {
    if (!detalhesAgendamento || detalhesAgendamento.encaixe) return;
    if (!window.confirm(t('agendamentos.confirmarAlterarEncaixe'))) return;
    const { notas } = separarObservacoes(detalhesAgendamento.observacoesCompletas);
    const novaObservacao = `[ENCAIXE] ${t('agendamentos.encaixeConvertidoTag')}${notas ? `\n${notas}` : ''}`;
    try {
      const { error } = await supabase.from('agendamentos').update({ observacoes: novaObservacao }).eq('id', detalhesAgendamento.id);
      if (error) throw error;
      setDetalhesAgendamento(prev => ({ ...prev, observacoesCompletas: novaObservacao, encaixe: true }));
      buscarAgendamentos();
    } catch (error) {
      alert(t('agendamentos.erroSalvarCampo', { msg: error.message }));
    }
  };

  const abrirCampoRapido = (campo) => {
    if (!detalhesAgendamento) return;
    setCampoRapidoEditando(campo);
    if (campo === 'servico') setValorCampoRapido(detalhesAgendamento.servico);
    else if (campo === 'profissional') setValorCampoRapido(detalhesAgendamento.profissional);
    else if (campo === 'duracao') {
      const duracaoAtual = detalhesAgendamento.duracaoMinutosManual || servicosLista.find(s => s.nome === detalhesAgendamento.servico)?.duracaoMinutos || 60;
      setValorCampoRapido(String(duracaoAtual));
    }
  };

  const cancelarCampoRapido = () => {
    setCampoRapidoEditando(null);
    setValorCampoRapido('');
  };

  const handleSalvarCampoRapido = async () => {
    if (!detalhesAgendamento || !campoRapidoEditando) return;
    setSalvandoCampoRapido(true);
    try {
      let updatePayload = {};
      let atualizacaoLocal = {};

      if (campoRapidoEditando === 'servico') {
        const servicoObj = servicosLista.find(s => s.nome === valorCampoRapido);
        if (!servicoObj) throw new Error(t('comum.selecioneServico'));
        updatePayload = { servico_id: servicoObj.uuid };
        atualizacaoLocal = { servico: servicoObj.nome, servicoId: servicoObj.uuid };
      } else if (campoRapidoEditando === 'profissional') {
        const profObj = profissionaisLista.find(p => p.nome === valorCampoRapido);
        if (!profObj) throw new Error(t('comum.selecioneProfissional'));
        updatePayload = { profissional_id: profObj.uuid };
        atualizacaoLocal = { profissional: profObj.nome, profissionalId: profObj.uuid };
      } else if (campoRapidoEditando === 'duracao') {
        const minutos = parseInt(valorCampoRapido, 10);
        if (!minutos || minutos <= 0) throw new Error(t('agendamentos.duracaoInvalida'));
        updatePayload = { duracao_minutos_manual: minutos };
        atualizacaoLocal = { duracaoMinutosManual: minutos };
      }

      const { error } = await supabase.from('agendamentos').update(updatePayload).eq('id', detalhesAgendamento.id);
      if (error) throw error;

      setDetalhesAgendamento(prev => ({ ...prev, ...atualizacaoLocal }));
      setCampoRapidoEditando(null);
      setValorCampoRapido('');
      buscarAgendamentos();
    } catch (error) {
      alert(t('agendamentos.erroSalvarCampo', { msg: error.message }));
    } finally {
      setSalvandoCampoRapido(false);
    }
  };

  const abrirEdicaoDataHoraDeDetalhes = () => {
    if (!detalhesAgendamento) return;
    // Se a pessoa já tinha escolhido outro profissional no campo rápido mas
    // não tocou no ✓, leva a escolha junto pra edição (antes ela se perdia
    // e só o horário era salvo).
    const profPendente = campoRapidoEditando === 'profissional'
      ? profissionaisLista.find(p => p.nome === valorCampoRapido)?.uuid
      : null;
    abrirEdicao(detalhesAgendamento, profPendente || detalhesAgendamento.profissionalId);
    setCampoRapidoEditando(null);
    setValorCampoRapido('');
    fecharDetalhesAgendamento();
  };

  const normalizarTelefoneParaWhatsapp = (telefone) => {
    const digitos = (telefone || '').replace(/\D/g, '');
    if (!digitos) return '';
    // Salvo com "+país" (cadastro novo do site público) — já está completo,
    // seja Japão, Brasil ou outro país.
    if ((telefone || '').trim().startsWith('+')) return digitos;
    if (digitos.startsWith('81')) return digitos;
    if (digitos.startsWith('0')) return `81${digitos.slice(1)}`;
    return `81${digitos}`;
  };

  const abrirLembreteWhatsapp = () => {
    if (!detalhesAgendamento) return;
    const numero = normalizarTelefoneParaWhatsapp(detalhesAgendamento.telefone);
    if (!numero) {
      alert(t('agendamentos.semTelefoneParaLembrete'));
      return;
    }
    const dataFormatada = new Date(`${detalhesAgendamento.data}T00:00:00`).toLocaleDateString(locale);
    const mensagem = t('agendamentos.mensagemLembrete', {
      nome: detalhesAgendamento.cliente,
      data: dataFormatada,
      hora: detalhesAgendamento.hora,
      servico: detalhesAgendamento.servico
    });
    window.open(`https://wa.me/${numero}?text=${encodeURIComponent(mensagem)}`, '_blank');
  };

  const abrirProntuario = async () => {
    if (!detalhesAgendamento?.clienteId) return;
    setProntuarioAberto(true);
    setCarregandoProntuario(true);
    try {
      const { data, error } = await supabase
        .from('agendamentos')
        .select('id, data_hora, preco_final, servicos:servico_id(nome), profissionais:profissional_id(nome)')
        .eq('cliente_id', detalhesAgendamento.clienteId)
        .eq('status', 'REALIZADO')
        .order('data_hora', { ascending: false });
      if (error) throw error;
      setProntuarioItens((data || []).map(item => ({
        id: item.id,
        data: item.data_hora,
        servico: item.servicos?.nome || 'N/A',
        profissional: item.profissionais?.nome || 'N/A',
        preco: item.preco_final
      })));
    } catch (error) {
      alert(t('agendamentos.erroSalvarCampo', { msg: error.message }));
    } finally {
      setCarregandoProntuario(false);
    }
  };

  const fecharProntuario = () => {
    setProntuarioAberto(false);
    setProntuarioItens([]);
  };

  const abrirAnamnese = async () => {
    if (!detalhesAgendamento?.clienteId) return;
    setAnamneseAberta(true);
    setCarregandoAnamnese(true);
    try {
      const { data, error } = await supabase.from('clientes').select('anamnese').eq('id', detalhesAgendamento.clienteId).single();
      if (error) throw error;
      setAnamneseTexto(data?.anamnese || '');
    } catch (error) {
      alert(t('agendamentos.erroSalvarCampo', { msg: error.message }));
    } finally {
      setCarregandoAnamnese(false);
    }
  };

  const fecharAnamnese = () => {
    setAnamneseAberta(false);
    setAnamneseTexto('');
  };

  const handleSalvarAnamnese = async () => {
    if (!detalhesAgendamento?.clienteId) return;
    setSalvandoAnamnese(true);
    try {
      const { error } = await supabase.from('clientes').update({ anamnese: anamneseTexto || null }).eq('id', detalhesAgendamento.clienteId);
      if (error) throw error;
      alert(t('agendamentos.anamneseSalva'));
    } catch (error) {
      alert(t('agendamentos.erroSalvarCampo', { msg: error.message }));
    } finally {
      setSalvandoAnamnese(false);
    }
  };

  const handleDeletarDetalhes = async () => {
    if (!detalhesAgendamento) return;
    if (!window.confirm(t('agendamentos.confirmarDeletar'))) return;
    try {
      const { error } = await supabase.from('agendamentos').delete().eq('id', detalhesAgendamento.id);
      if (error) throw error;
      alert(t('agendamentos.deletado'));
      fecharDetalhesAgendamento();
      buscarAgendamentos();
    } catch (error) {
      alert(t('agendamentos.erroDeletar', { msg: error.message }));
    }
  };

  // Altera a data/hora do agendamento. O e-mail para o cliente e para o
  // profissional é disparado automaticamente pelo trigger do banco (ver
  // migração trg_notificar_reagendamento) assim que o UPDATE abaixo mudar
  // o campo data_hora — não precisa chamar nada daqui.
  const handleSalvarEdicao = async (e) => {
    e.preventDefault();
    if (!agendamentoEditando) return;

    if (!edicaoForm.data || !edicaoForm.horario) {
      alert(t('agendamentos.preencherObrigatorios'));
      return;
    }

    const mudouProfissional = profissionalEdicaoId !== agendamentoEditando.profissionalId;
    const semMudanca = edicaoForm.data === agendamentoEditando.data && edicaoForm.horario === agendamentoEditando.hora && !mudouProfissional;
    if (semMudanca) {
      fecharEdicao();
      return;
    }

    if (!edicaoForm.encaixe && !slotsDisponiveisEdicao.includes(edicaoForm.horario)) {
      alert(t('agendamentos.horarioIndisponivel'));
      return;
    }

    if (edicaoForm.encaixe && conflitosEncaixeEdicao.length > 0) {
      const resumoConflito = conflitosEncaixeEdicao
        .map(c => `${c.hora} - ${c.cliente} (${c.servico})`)
        .join('\n');
      const confirmou = window.confirm(
        t('agendamentos.confirmarEncaixe', { horario: edicaoForm.horario, prof: profissionalEdicaoNome, resumo: resumoConflito })
      );
      if (!confirmou) return;
    }

    setSalvandoEdicao(true);
    try {
      const { error } = await supabase
        .from('agendamentos')
        .update({ data_hora: `${edicaoForm.data}T${edicaoForm.horario}:00`, profissional_id: profissionalEdicaoId })
        .eq('id', agendamentoEditando.id);

      if (error) throw error;

      alert(t('agendamentos.alteracaoSalva'));
      fecharEdicao();
      buscarAgendamentos();
    } catch (error) {
      alert(t('agendamentos.erroSalvarAlteracao', { msg: error.message }));
    } finally {
      setSalvandoEdicao(false);
    }
  };

  const getCorStatus = (status) => {
    switch(status) {
      case 'AGENDADO': return '#d4af37';
      case 'CONFIRMADO': return '#4ade80';
      case 'REALIZADO': return '#60a5fa';
      case 'CANCELADO': return '#f87171';
      case 'NÃO_COMPARECEU': return '#fb923c';
      case 'PREÇO_PENDENTE': return '#f97316';
      default: return '#9ca3af';
    }
  };

  // Filtrar agendamentos da aba ativa
  const agendamentosFiltrados = agendamentos.filter(a => {
    const statusOk = filtroStatus === 'todos' || a.status === filtroStatus;
    const profissionalOk = a.profissionalId === abaProfissional;
    return statusOk && profissionalOk;
  });

  // Bloqueios (folgas/consultas etc.) da aba ativa
  const bloqueiosFiltrados = bloqueios.filter(b => b.profissionalId === abaProfissional);

  // Gerar calendário
  const gerarCalendario = () => {
    const ano = mesAtual.getFullYear();
    const mes = mesAtual.getMonth();

    const primeiroDia = new Date(ano, mes, 1);
    const ultimoDia = new Date(ano, mes + 1, 0);
    const diasMes = ultimoDia.getDate();
    const diaInicio = primeiroDia.getDay();

    const dias = [];
    for (let i = 0; i < diaInicio; i++) {
      dias.push(null);
    }
    for (let i = 1; i <= diasMes; i++) {
      dias.push(i);
    }

    const agendadosDeste = agendamentosFiltrados.filter(a => {
      const dataAgendamento = new Date(a.data);
      return dataAgendamento.getFullYear() === ano && dataAgendamento.getMonth() === mes
        && (filtroStatus !== 'todos' || a.status !== 'CANCELADO');
    });

    const bloqueadosDeste = bloqueiosFiltrados.filter(b => {
      const dataBloqueio = new Date(b.data);
      return dataBloqueio.getFullYear() === ano && dataBloqueio.getMonth() === mes;
    });

    return dias.map((dia, idx) => {
      if (!dia) return <div key={`vazio-${idx}`} style={{ padding: '10px' }}></div>;

      const dataStr = `${ano}-${String(mes + 1).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
      const agendadosNoDia = agendadosDeste.filter(a => a.data === dataStr);
      const bloqueiosNoDia = bloqueadosDeste.filter(b => b.data === dataStr);

      const temConteudo = agendadosNoDia.length > 0 || bloqueiosNoDia.length > 0;

      return (
        <div
          key={dia}
          onClick={temConteudo ? () => setDiaModal(dataStr) : undefined}
          title={temConteudo ? t('agendamentos.agendamentosDoDia', { data: dia }) : undefined}
          style={{
            border: '1px solid #404040',
            padding: '10px',
            borderRadius: '6px',
            background: agendadosNoDia.length > 0 ? '#2d3d2d' : (bloqueiosNoDia.length > 0 ? '#3d2d2d' : '#2d2d2d'),
            minHeight: '80px',
            cursor: temConteudo ? 'pointer' : 'default',
            transition: 'border-color 0.15s, background 0.15s'
          }}
          onMouseEnter={(e) => { if (temConteudo) e.currentTarget.style.borderColor = '#d4af37'; }}
          onMouseLeave={(e) => { if (temConteudo) e.currentTarget.style.borderColor = '#404040'; }}
        >
          <strong style={{ color: '#d4af37' }}>{dia}</strong>
          {bloqueiosNoDia.map(b => (
            <div key={`b-${b.id}`} style={{ fontSize: '11px', color: '#f87171', marginTop: '5px', paddingTop: '5px', borderTop: '1px solid #404040' }}>
              🚫 {formatarHorarioBloqueio(b)}
              {b.motivo && <div style={{ color: '#999', fontSize: '10px' }}>{b.motivo}</div>}
            </div>
          ))}
          {agendadosNoDia.map(a => (
            <div key={a.id} style={{ fontSize: '11px', color: '#e8e8e8', marginTop: '5px', paddingTop: '5px', borderTop: '1px solid #404040' }}>
              <span style={{ color: getCorStatus(a.status), fontWeight: 'bold' }}>● </span>
              {a.hora} - {a.cliente}
              {a.encaixe && <span style={{ color: '#f97316', fontWeight: 'bold' }}> {t('agendamentos.encaixeTag')}</span>}{a.origemAnuncio && <span title={a.origemAnuncio} style={{ color: '#38bdf8', fontWeight: 'bold', marginLeft: '6px', fontSize: '11px', whiteSpace: 'nowrap' }}>📣 {a.origemAnuncioCurto}</span>}
              <div style={{ color: '#999', fontSize: '10px' }}>{a.servico}</div>
            </div>
          ))}
        </div>
      );
    });
  };

  // ---- Visão "Dia" (padrão ao abrir a tela) ----
  const dataDiaSelecionadoObj = new Date(`${diaSelecionado}T00:00:00`);
  // A régua do dia cobre o horário do salão E o do profissional (ele pode
  // ter horário próprio, até num dia em que o salão fecha). O que fica fora
  // do horário do profissional aparece como faixa cinza "fora do horário".
  const horarioSemanalProfSelecionado = horariosSemanais[abaProfissional];
  const nomeProfSelecionado = (profissionaisLista.find(p => p.uuid === abaProfissional)?.nome || '').split(' ')[0];
  const uniaoHorarios = (a, b) => {
    const abertos = [a, b].filter(h => h.aberto);
    if (abertos.length === 0) return { aberto: false, abertura: null, fechamento: null };
    return {
      aberto: true,
      abertura: paraHHMM(Math.min(...abertos.map(h => paraMinutos(h.abertura)))),
      fechamento: paraHHMM(Math.max(...abertos.map(h => paraMinutos(h.fechamento)))),
    };
  };
  const horarioProfDoDia = (d) => getHorarioDoDia(d, horarioEstendido, horarioSemanalProfSelecionado);
  const horarioReguaDoDia = (d) => uniaoHorarios(getHorarioDoDia(d, horarioEstendido), horarioProfDoDia(d));
  const horarioDoDiaSelecionado = horarioReguaDoDia(dataDiaSelecionadoObj);
  const horarioProfDiaSelecionado = horarioProfDoDia(dataDiaSelecionadoObj);
  const agendamentosDoDiaSelecionado = agendamentosFiltrados
    .filter(a => a.data === diaSelecionado && (filtroStatus !== 'todos' || a.status !== 'CANCELADO'))
    .sort((a, b) => a.hora.localeCompare(b.hora));
  const bloqueiosDoDiaSelecionado = bloqueiosFiltrados
    .filter(b => b.data === diaSelecionado)
    .sort((a, b) => a.horaInicio.localeCompare(b.horaInicio));

  // ---- Timeline vertical de 15 em 15 minutos ----
  // SLOT_ALTURA_PX = quantos pixels representam 15 minutos na tela. Todo o
  // resto (posição e altura dos blocos, linhas de grade, marcas de hora)
  // deriva desse único número, pra manter tudo proporcional e "encaixado"
  // na grade de 15 min (nunca solto/flutuando entre marcas).
  const SLOT_MINUTOS = 15;
  const SLOT_ALTURA_PX = 26;

  const arredondarParaBaixo15 = (min) => Math.floor(min / SLOT_MINUTOS) * SLOT_MINUTOS;
  const arredondarParaCima15 = (min) => Math.ceil(min / SLOT_MINUTOS) * SLOT_MINUTOS;

  const aberturaMinDia = horarioDoDiaSelecionado.aberto ? paraMinutos(horarioDoDiaSelecionado.abertura) : 0;
  const fechamentoMinDia = horarioDoDiaSelecionado.aberto ? paraMinutos(horarioDoDiaSelecionado.fechamento) : 0;
  const totalSlotsDia = horarioDoDiaSelecionado.aberto ? Math.round((fechamentoMinDia - aberturaMinDia) / SLOT_MINUTOS) : 0;
  const alturaTimelinePx = totalSlotsDia * SLOT_ALTURA_PX;

  const marcasDeHoraDia = [];
  if (horarioDoDiaSelecionado.aberto) {
    for (let m = aberturaMinDia; m <= fechamentoMinDia; m += 60) {
      marcasDeHoraDia.push(m);
    }
  }

  // Atribui uma "coluna" pra cada agendamento/bloqueio que se sobrepõe no
  // tempo (ex: um encaixe colidindo com outro atendimento), pra desenhar
  // lado a lado em vez de um por cima do outro.
  const atribuirColunasTimeline = (itens) => {
    const ordenados = [...itens].sort((x, y) => x.inicioMin - y.inicioMin || x.fimMin - y.fimMin);
    const fimOcupadoPorColuna = [];
    const comColuna = ordenados.map(item => {
      let coluna = fimOcupadoPorColuna.findIndex(fim => fim <= item.inicioMin);
      if (coluna === -1) {
        coluna = fimOcupadoPorColuna.length;
        fimOcupadoPorColuna.push(item.fimMin);
      } else {
        fimOcupadoPorColuna[coluna] = item.fimMin;
      }
      return { ...item, coluna };
    });
    const totalColunas = Math.max(1, fimOcupadoPorColuna.length);
    return comColuna.map(item => ({ ...item, totalColunas }));
  };

  const itensTimeline = !horarioDoDiaSelecionado.aberto ? [] : atribuirColunasTimeline([
    ...agendamentosDoDiaSelecionado.map(a => {
      const duracaoReal = a.duracaoMinutosManual || servicosLista.find(s => s.nome === a.servico)?.duracaoMinutos || 60;
      const inicioReal = paraMinutos(a.hora);
      const fimReal = inicioReal + duracaoReal;
      const inicioMin = Math.max(aberturaMinDia, arredondarParaBaixo15(inicioReal));
      const fimMin = Math.min(fechamentoMinDia, Math.max(inicioMin + SLOT_MINUTOS, arredondarParaCima15(fimReal)));
      return { tipo: 'agendamento', id: `ag-${a.id}`, inicioMin, fimMin, dado: a };
    }),
    ...bloqueiosDoDiaSelecionado.map(b => {
      const inicioReal = Math.max(aberturaMinDia, paraMinutos(b.horaInicio));
      const fimReal = Math.min(fechamentoMinDia, paraMinutos(b.horaFim));
      const inicioMin = arredondarParaBaixo15(inicioReal);
      const fimMin = Math.min(fechamentoMinDia, Math.max(inicioMin + SLOT_MINUTOS, arredondarParaCima15(fimReal)));
      return { tipo: 'bloqueio', id: `bl-${b.id}`, inicioMin, fimMin, dado: b };
    }),
  ].filter(item => item.fimMin > item.inicioMin && item.inicioMin < fechamentoMinDia));

  // Linha do "agora" na timeline do dia — só aparece quando o dia
  // selecionado é hoje e o horário atual está dentro do expediente.
  const agoraMin = agora.getHours() * 60 + agora.getMinutes();
  const mostrarLinhaAgora = horarioDoDiaSelecionado.aberto
    && diaSelecionado === formatarDataLocalISO(agora)
    && agoraMin >= aberturaMinDia
    && agoraMin <= fechamentoMinDia;
  const topLinhaAgora = ((agoraMin - aberturaMinDia) / SLOT_MINUTOS) * SLOT_ALTURA_PX;

  // Faixa de almoço do profissional selecionado (só visual, de fundo): não
  // ocupa coluna nem impede encaixe/bloqueio — quem tira o almoço dos
  // horários livres é getSlotsLivresNoDia.
  const almocoProfSelecionado = horariosAlmoco[abaProfissional] || HORARIO_ALMOCO;

  // Faixas cinzas "fora do horário do profissional" dentro da régua
  // [abertura, fechamento] — ex.: Marco fecha domingo às 12:45, então de
  // 12:45 até 17:00 fica cinza. Profissional sem expediente no dia = régua
  // inteira cinza.
  const faixasForaDoHorario = (horarioProf, abertura, fechamento, alturaSlotPx) => {
    const trechos = !horarioProf.aberto
      ? [[abertura, fechamento]]
      : [[abertura, paraMinutos(horarioProf.abertura)], [paraMinutos(horarioProf.fechamento), fechamento]];
    return trechos
      .map(([ini, fim]) => [Math.max(abertura, ini), Math.min(fechamento, fim)])
      .filter(([ini, fim]) => fim > ini)
      .map(([ini, fim]) => ({
        chave: `${ini}-${fim}`,
        inteiro: !horarioProf.aberto,
        estilo: {
          top: `${((ini - abertura) / SLOT_MINUTOS) * alturaSlotPx}px`,
          height: `${((fim - ini) / SLOT_MINUTOS) * alturaSlotPx}px`,
        },
      }));
  };

  const faixaAlmoco = (abertura, fechamento, alturaSlotPx) => {
    const inicio = Math.max(abertura, paraMinutos(almocoProfSelecionado.inicio));
    const fim = Math.min(fechamento, paraMinutos(almocoProfSelecionado.fim));
    if (fim <= inicio) return null;
    return {
      top: `${((inicio - abertura) / SLOT_MINUTOS) * alturaSlotPx}px`,
      height: `${((fim - inicio) / SLOT_MINUTOS) * alturaSlotPx}px`,
    };
  };

  const diasDaSemanaAtual = obterDiasDaSemana(semanaAncora);

  // ---- Visão "Semana": mesma lógica da timeline do Dia, só que com uma
  // coluna por dia em vez de uma coluna só. Usa um eixo de horário único
  // (o mais cedo que abre até o mais tarde que fecha na semana) pra todas
  // as colunas ficarem alinhadas na mesma régua de horas. ----
  const SLOT_ALTURA_PX_SEMANA = 18;
  const horariosPorDiaSemana = diasDaSemanaAtual.map(d => horarioReguaDoDia(d));
  const diasAbertosSemana = horariosPorDiaSemana.filter(h => h.aberto);
  const aberturaMinSemana = diasAbertosSemana.length ? Math.min(...diasAbertosSemana.map(h => paraMinutos(h.abertura))) : 0;
  const fechamentoMinSemana = diasAbertosSemana.length ? Math.max(...diasAbertosSemana.map(h => paraMinutos(h.fechamento))) : 0;
  const totalSlotsSemana = diasAbertosSemana.length ? Math.round((fechamentoMinSemana - aberturaMinSemana) / SLOT_MINUTOS) : 0;
  const alturaGradeSemanaPx = totalSlotsSemana * SLOT_ALTURA_PX_SEMANA;

  const marcasDeHoraSemana = [];
  if (diasAbertosSemana.length) {
    for (let m = aberturaMinSemana; m <= fechamentoMinSemana; m += 60) {
      marcasDeHoraSemana.push(m);
    }
  }

  const colunasSemana = diasDaSemanaAtual.map((d, idx) => {
    const dataStr = formatarDataLocalISO(d);
    const horarioDoDia = horariosPorDiaSemana[idx];
    const agendamentosNoDia = agendamentosFiltrados.filter(a => a.data === dataStr && (filtroStatus !== 'todos' || a.status !== 'CANCELADO')).sort((a, b) => a.hora.localeCompare(b.hora));
    const bloqueiosNoDia = bloqueiosFiltrados.filter(b => b.data === dataStr).sort((a, b) => a.horaInicio.localeCompare(b.horaInicio));

    const itens = !horarioDoDia.aberto ? [] : atribuirColunasTimeline([
      ...agendamentosNoDia.map(a => {
        const duracaoReal = a.duracaoMinutosManual || servicosLista.find(s => s.nome === a.servico)?.duracaoMinutos || 60;
        const inicioReal = paraMinutos(a.hora);
        const fimReal = inicioReal + duracaoReal;
        const inicioMin = Math.max(aberturaMinSemana, arredondarParaBaixo15(inicioReal));
        const fimMin = Math.min(fechamentoMinSemana, Math.max(inicioMin + SLOT_MINUTOS, arredondarParaCima15(fimReal)));
        return { tipo: 'agendamento', id: `ag-${a.id}`, inicioMin, fimMin, dado: a };
      }),
      ...bloqueiosNoDia.map(b => {
        const inicioReal = Math.max(aberturaMinSemana, paraMinutos(b.horaInicio));
        const fimReal = Math.min(fechamentoMinSemana, paraMinutos(b.horaFim));
        const inicioMin = arredondarParaBaixo15(inicioReal);
        const fimMin = Math.min(fechamentoMinSemana, Math.max(inicioMin + SLOT_MINUTOS, arredondarParaCima15(fimReal)));
        return { tipo: 'bloqueio', id: `bl-${b.id}`, inicioMin, fimMin, dado: b };
      }),
    ].filter(item => item.fimMin > item.inicioMin && item.inicioMin < fechamentoMinSemana));

    return { data: d, dataStr, horarioDoDia, horarioProf: horarioProfDoDia(d), itens };
  });

  return (
    <div className="page-container agenda-espaco-fab">
      <h2>{t('agendamentos.titulo')}</h2>

      {/* FILTRO POR PROFISSIONAL — avatares circulares */}
      <div className="agenda-avatares">
        {profissionaisLista.map(prof => (
          <button
            key={prof.uuid}
            type="button"
            className={`agenda-avatar-btn${abaProfissional === prof.uuid ? ' ativo' : ''}`}
            onClick={() => setAbaProfissional(prof.uuid)}
          >
            <span className="agenda-avatar-circulo">{obterIniciais(prof.nome)}</span>
            <span className="agenda-avatar-nome">{prof.nome.split(' ')[0]}</span>
          </button>
        ))}
      </div>

      {/* SELETOR DE DATA — carrossel semanal */}
      <div className="agenda-dias-semana">
        <button type="button" className="agenda-seta-semana" onClick={() => mudarSemana(-1)} aria-label={t('agendamentos.anterior')}>‹</button>
        {diasDaSemanaAtual.map(d => {
          // formatarDataLocalISO (não toISOString, que converte pra UTC e
          // "puxa" a data de cada botão um dia pra trás no fuso do Japão,
          // fazendo o carrossel selecionar/mostrar sempre o dia errado —
          // ex: clicar em "Sáb" carregava os dados reais de sexta-feira).
          const dataStr = formatarDataLocalISO(d);
          return (
            <button
              key={dataStr}
              type="button"
              className={`agenda-dia-btn${diaSelecionado === dataStr ? ' ativo' : ''}${dataStr === hojeISO ? ' hoje' : ''}`}
              onClick={() => { setDiaSelecionado(dataStr); setSubView('dia'); }}
            >
              <span className="agenda-dia-semana-label">{diasAbrev[d.getDay()]}</span>
              <span className="agenda-dia-numero">{d.getDate()}</span>
            </button>
          );
        })}
        <button type="button" className="agenda-seta-semana" onClick={() => mudarSemana(1)} aria-label={t('agendamentos.proximo')}>›</button>
      </div>

      {/* SUB-ABAS: Dia (padrão) | Mês | Lista | Bloqueios */}
      <div className="agenda-subview-tabs">
        <button type="button" className={subView === 'dia' ? 'ativo' : ''} onClick={() => setSubView('dia')}>{t('agendamentos.subDia')}</button>
        <button type="button" className={subView === 'semana' ? 'ativo' : ''} onClick={() => setSubView('semana')}>{t('agendamentos.subSemana')}</button>
        <button type="button" className={subView === 'mes' ? 'ativo' : ''} onClick={() => setSubView('mes')}>{t('agendamentos.subMes')}</button>
        <button type="button" className={subView === 'lista' ? 'ativo' : ''} onClick={() => setSubView('lista')}>{t('agendamentos.subLista')}</button>
        <button type="button" className={subView === 'bloqueios' ? 'ativo' : ''} onClick={() => setSubView('bloqueios')}>{t('agendamentos.subBloqueios')}</button>
      </div>

      {/* VISÃO DIA: grade horária do dia selecionado, sem rolagem longa */}
      {subView === 'dia' && (
        <section className="agenda-dia-view">
          {!horarioDoDiaSelecionado.aberto ? (
            <p className="agenda-fechado-aviso">{t('agendamentos.salaoFechadoNesseDia')}</p>
          ) : (
            <>
              {agendamentosDoDiaSelecionado.length === 0 && bloqueiosDoDiaSelecionado.length === 0 && (
                <p className="agenda-dia-vazio">{t('agendamentos.nenhumAgendamentoNoDia')}</p>
              )}

              <div className="agenda-timeline-wrapper" style={{ height: `${alturaTimelinePx}px` }}>
                {/* Marcas de hora (coluna fixa à esquerda) */}
                <div className="agenda-timeline-marcas">
                  {marcasDeHoraDia.map(m => (
                    <div
                      key={`marca-${m}`}
                      className="agenda-timeline-marca-hora"
                      style={{ top: `${((m - aberturaMinDia) / SLOT_MINUTOS) * SLOT_ALTURA_PX}px` }}
                    >
                      {paraHHMM(m)}
                    </div>
                  ))}
                </div>

                {/* Grade com linhas a cada 15min (finas) e a cada hora (mais fortes) */}
                <div
                  className="agenda-timeline-grade"
                  style={{
                    backgroundImage:
                      `repeating-linear-gradient(to bottom, rgba(212,175,55,0.35) 0, rgba(212,175,55,0.35) 1px, transparent 1px, transparent ${SLOT_ALTURA_PX * 4}px),` +
                      `repeating-linear-gradient(to bottom, var(--border-color) 0, var(--border-color) 1px, transparent 1px, transparent ${SLOT_ALTURA_PX}px)`,
                    cursor: 'pointer'
                  }}
                  title={t('agendamentos.cliqueParaBloquear')}
                  onClick={(e) => {
                    // Só abre o bloqueio rápido se o clique foi no fundo vazio
                    // da grade — clicar em cima de um agendamento/bloqueio já
                    // tem sua própria ação (abrir detalhes, deletar etc.).
                    if (e.target !== e.currentTarget) return;
                    const rect = e.currentTarget.getBoundingClientRect();
                    const offsetY = e.clientY - rect.top;
                    const minutosClicados = aberturaMinDia + (offsetY / SLOT_ALTURA_PX) * SLOT_MINUTOS;
                    abrirBloqueioRapido(minutosClicados);
                  }}
                >
                  {faixasForaDoHorario(horarioProfDiaSelecionado, aberturaMinDia, fechamentoMinDia, SLOT_ALTURA_PX).map(f => (
                    <div key={f.chave} className="agenda-timeline-fora" style={f.estilo}>
                      {f.inteiro ? t('agendamentos.profNaoAtendeNesseDia', { nome: nomeProfSelecionado }) : t('agendamentos.foraDoHorarioProf', { nome: nomeProfSelecionado })}
                    </div>
                  ))}
                  {horarioProfDiaSelecionado.aberto && faixaAlmoco(aberturaMinDia, fechamentoMinDia, SLOT_ALTURA_PX) && (
                    <div className="agenda-timeline-almoco" style={faixaAlmoco(aberturaMinDia, fechamentoMinDia, SLOT_ALTURA_PX)}>
                      🍽️ {t('agendamentos.almoco')} {almocoProfSelecionado.inicio}–{almocoProfSelecionado.fim}
                    </div>
                  )}
                  {itensTimeline.map(item => {
                    const top = ((item.inicioMin - aberturaMinDia) / SLOT_MINUTOS) * SLOT_ALTURA_PX;
                    const altura = ((item.fimMin - item.inicioMin) / SLOT_MINUTOS) * SLOT_ALTURA_PX;
                    const larguraPercentual = 100 / item.totalColunas;
                    const estiloPosicao = {
                      top: `${top}px`,
                      height: `${altura - 2}px`,
                      left: `calc(${item.coluna * larguraPercentual}% + 2px)`,
                      width: `calc(${larguraPercentual}% - 4px)`
                    };

                    if (item.tipo === 'bloqueio') {
                      const b = item.dado;
                      return (
                        <div key={item.id} className="agenda-timeline-evento agenda-timeline-bloqueio" style={estiloPosicao}>
                          <span>
                            🚫 {formatarHorarioBloqueio(b)}
                            {b.motivo && altura >= 40 && <span className="agenda-timeline-bloqueio-motivo"> — {b.motivo}</span>}
                          </span>
                          {altura >= 28 && (
                            <button className="btn-delete agenda-timeline-del" onClick={() => handleDeletarBloqueio(b.id)}>🗑️</button>
                          )}
                        </div>
                      );
                    }

                    const a = item.dado;
                    const compacto = altura < 56;
                    return (
                      <div
                        key={item.id}
                        id={`agenda-card-${a.id}`}
                        className={`agenda-timeline-evento agenda-card${idEmFoco === a.id ? ' agenda-card-em-foco' : ''}`}
                        style={{ ...estiloPosicao, borderLeftColor: getCorStatus(a.status), cursor: 'pointer' }}
                        onClick={() => abrirDetalhesAgendamento(a)}
                      >
                        <div className="agenda-card-topo">
                          <strong title={t('agendamentos.verDetalhesTooltip')} className="agenda-card-cliente">
                            {a.hora} · {a.cliente}
                          </strong>
                          {!compacto && <button className="btn-delete" onClick={(e) => { e.stopPropagation(); handleDeletar(a.id); }}>🗑️</button>}
                        </div>
                        {!compacto && (
                          <>
                            <div className="agenda-card-servico">
                              {a.servico}
                              {a.encaixe && <span className="agenda-card-encaixe"> {t('agendamentos.encaixeTag')}</span>}{a.origemAnuncio && <span title={a.origemAnuncio} style={{ color: '#38bdf8', fontWeight: 'bold', marginLeft: '6px', fontSize: '11px', whiteSpace: 'nowrap' }}>📣 {a.origemAnuncioCurto}</span>}
                            </div>
                            <div className="agenda-card-rodape">
                              <select
                                value={a.status}
                                onClick={(e) => e.stopPropagation()}
                                onChange={(e) => handleMudarStatusOuCancelar(a, e.target.value)}
                                style={{ background: getCorStatus(a.status), color: '#1a1a1a', border: 'none', borderRadius: '4px', padding: '4px 8px', fontWeight: 'bold', fontSize: '12px', cursor: 'pointer' }}
                              >
                                {statusOpcoes.map(s => <option key={s} value={s}>{t(`statusAg.${s}`)}</option>)}
                              </select>
                              <span className="agenda-card-preco" title={a.descontoRecorrencia ? t('agendamentos.descontoRecorrencia') : (a.grupoPreco || undefined)}>{a.grupoPreco ? '💎 ' : ''}{a.preco ? `¥${a.preco.toLocaleString('ja-JP')}` : '-'}{a.descontoRecorrencia && <span className="agenda-card-recorrencia"> 🔁 -15%</span>}</span>
                            </div>
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Linha do "agora" — atravessa a grade inteira, atualiza sozinha */}
                {mostrarLinhaAgora && (
                  <div className="agenda-timeline-linha-agora" style={{ top: `${topLinhaAgora}px` }}>
                    <span className="agenda-timeline-linha-agora-hora">{paraHHMM(agoraMin)}</span>
                  </div>
                )}
              </div>
            </>
          )}
        </section>
      )}

      {/* VISÃO SEMANA: grade com uma coluna por dia, mesma régua de horário pra todos */}
      {subView === 'semana' && (
        <section className="agenda-semana-view">
          {diasAbertosSemana.length === 0 ? (
            <p className="agenda-fechado-aviso">{t('agendamentos.salaoFechadoNaSemana')}</p>
          ) : (
            <div className="agenda-semana-scroll">
              <div className="agenda-semana-grade">
                <div className="agenda-timeline-marcas agenda-semana-marcas" style={{ height: `${alturaGradeSemanaPx}px` }}>
                  {marcasDeHoraSemana.map(m => (
                    <div
                      key={`sm-${m}`}
                      className="agenda-timeline-marca-hora"
                      style={{ top: `${((m - aberturaMinSemana) / SLOT_MINUTOS) * SLOT_ALTURA_PX_SEMANA}px` }}
                    >
                      {paraHHMM(m)}
                    </div>
                  ))}
                </div>

                {colunasSemana.map(col => (
                  <div key={col.dataStr} className={`agenda-semana-coluna${col.dataStr === hojeISO ? ' hoje' : ''}`}>
                    <div className="agenda-semana-coluna-cabecalho">
                      <span>{diasAbrev[col.data.getDay()]}</span>
                      <span>{col.data.getDate()}</span>
                    </div>
                    <div
                      className="agenda-semana-coluna-corpo"
                      style={{
                        height: `${alturaGradeSemanaPx}px`,
                        backgroundImage: col.horarioDoDia.aberto
                          ? `repeating-linear-gradient(to bottom, var(--border-color) 0, var(--border-color) 1px, transparent 1px, transparent ${SLOT_ALTURA_PX_SEMANA * 4}px)`
                          : 'none'
                      }}
                    >
                      {!col.horarioDoDia.aberto && <span className="agenda-semana-fechado-label">{t('agendamentos.fechado')}</span>}
                      {col.horarioDoDia.aberto && faixasForaDoHorario(col.horarioProf, aberturaMinSemana, fechamentoMinSemana, SLOT_ALTURA_PX_SEMANA).map(f => (
                        <div key={f.chave} className="agenda-timeline-fora" style={f.estilo} title={t('agendamentos.foraDoHorarioProf', { nome: nomeProfSelecionado })} />
                      ))}
                      {col.horarioDoDia.aberto && col.horarioProf.aberto && faixaAlmoco(aberturaMinSemana, fechamentoMinSemana, SLOT_ALTURA_PX_SEMANA) && (
                        <div
                          className="agenda-timeline-almoco agenda-semana-almoco"
                          style={faixaAlmoco(aberturaMinSemana, fechamentoMinSemana, SLOT_ALTURA_PX_SEMANA)}
                          title={`${t('agendamentos.almoco')} ${almocoProfSelecionado.inicio}–${almocoProfSelecionado.fim}`}
                        >
                          🍽️
                        </div>
                      )}

                      {col.itens.map(item => {
                        const top = ((item.inicioMin - aberturaMinSemana) / SLOT_MINUTOS) * SLOT_ALTURA_PX_SEMANA;
                        const altura = ((item.fimMin - item.inicioMin) / SLOT_MINUTOS) * SLOT_ALTURA_PX_SEMANA;
                        const larguraPercentual = 100 / item.totalColunas;
                        const estiloPosicao = {
                          top: `${top}px`,
                          height: `${Math.max(altura - 2, 14)}px`,
                          left: `calc(${item.coluna * larguraPercentual}% + 1px)`,
                          width: `calc(${larguraPercentual}% - 2px)`
                        };

                        if (item.tipo === 'bloqueio') {
                          const b = item.dado;
                          return (
                            <div
                              key={item.id}
                              className="agenda-semana-evento agenda-semana-bloqueio"
                              style={estiloPosicao}
                              title={`${formatarHorarioBloqueio(b)}${b.motivo ? ' — ' + b.motivo : ''}`}
                              onClick={() => handleDeletarBloqueio(b.id)}
                            >
                              🚫
                            </div>
                          );
                        }

                        const a = item.dado;
                        return (
                          <div
                            key={item.id}
                            className="agenda-semana-evento agenda-semana-agendamento"
                            style={{ ...estiloPosicao, borderLeftColor: getCorStatus(a.status) }}
                            title={`${a.hora} · ${a.cliente} · ${a.servico}`}
                            onClick={() => abrirDetalhesAgendamento(a)}
                          >
                            <span className="agenda-semana-evento-hora">{a.hora}</span>
                            <span className="agenda-semana-evento-nome">{a.cliente.split(' ')[0]}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {/* BOTÃO FLUTUANTE — abre o modal de Novo Agendamento */}
      <button
        type="button"
        className="agenda-fab"
        onClick={() => setModalNovoAberto(true)}
        aria-label={t('agendamentos.novoBtnFlutuante')}
        title={t('agendamentos.novoBtnFlutuante')}
      >
        +
      </button>

      {/* MODAL: NOVO AGENDAMENTO (mesmo formulário de antes, agora dentro de um modal) */}
      {modalNovoAberto && (
        <div className="agenda-modal-overlay" onClick={fecharModalNovoAgendamentoEDescartar}>
          <div className="agenda-modal-conteudo" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
              <h3 style={{ margin: 0 }}>{t('agendamentos.novoAgendamento')}</h3>
              <button
                type="button"
                onClick={fecharModalNovoAgendamentoEDescartar}
                style={{ background: 'transparent', border: '1px solid #d4af37', color: '#d4af37', borderRadius: '6px', padding: '6px 12px', cursor: 'pointer', fontWeight: 'bold' }}
              >
                ✕ {t('comum.cancelar')}
              </button>
            </div>
            <form onSubmit={handleAgendar}>
              <div style={{ position: 'relative' }}>
                <input
                  type="text"
                  name="cliente"
                  placeholder={t('agendamentos.nomeCliente')}
                  value={novoAgendamento.cliente}
                  onChange={(e) => { handleInputChange(e); setSugestoesClienteAbertas(!!e.target.value); }}
                  onFocus={() => setSugestoesClienteAbertas(!!novoAgendamento.cliente)}
                  onBlur={() => setTimeout(() => setSugestoesClienteAbertas(false), 150)}
                  autoComplete="off"
                  required
                />
                {sugestoesClienteAbertas && filtrarClientesPorNome(novoAgendamento.cliente).length > 0 && (
                  <div
                    style={{
                      position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 20,
                      background: '#2d2d2d', border: '1px solid #d4af37', borderRadius: '6px',
                      marginTop: '2px', maxHeight: '200px', overflowY: 'auto'
                    }}
                  >
                    {filtrarClientesPorNome(novoAgendamento.cliente).map(c => (
                      <div
                        key={c.id}
                        onMouseDown={() => selecionarClienteSugerido(c)}
                        style={{ padding: '9px 12px', cursor: 'pointer', fontSize: '13px', borderBottom: '1px solid #404040' }}
                        onMouseEnter={(e) => { e.currentTarget.style.background = '#3a3a3a'; }}
                        onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
                      >
                        <strong>{c.nome}</strong>
                        {c.telefone ? <span style={{ color: '#999' }}> — {c.telefone}</span> : null}
                      </div>
                    ))}
                  </div>
                )}
              </div>
              <input
                type="email"
                name="email"
                placeholder={t('agendamentos.emailClienteOpcional')}
                value={novoAgendamento.email}
                onChange={handleInputChange}
              />
              <CampoTelefone
                value={novoAgendamento.telefone}
                onChange={(telefone) => setNovoAgendamento(prev => ({ ...prev, telefone }))}
                placeholder={t('agendamentos.telefoneOpcional')}
                required
              />
              <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '12px', color: '#999' }}>
                {t('agendamentos.dataNascimento')}
                <div className="campo-data-wrapper">
                  <input
                    type="date"
                    name="dataNascimento"
                    value={novoAgendamento.dataNascimento}
                    onChange={handleInputChange}
                  />
                </div>
              </label>
              {servicosAdicionados.length > 0 && (
                <div style={{ border: '1px solid #d4af37', borderRadius: '8px', padding: '10px 12px', margin: '4px 0' }}>
                  <strong style={{ color: '#d4af37', fontSize: '14px' }}>{t('agendamentos.servicosEscolhidos', { n: servicosAdicionados.length })}</strong>
                  {servicosAdicionados.map((item, indice) => (
                    <div key={`${item.profissionalId}-${item.data}-${item.horario}`} style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '7px 0', borderBottom: '1px solid #404040', fontSize: '13px' }}>
                      <div style={{ flex: 1 }}>
                        <strong>{item.servico}</strong> — {item.profissional}<br />
                        <span style={{ color: '#999' }}>{new Date(`${item.data}T00:00:00`).toLocaleDateString(locale)} · {item.horario}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setServicosAdicionados(servicosAdicionados.filter((_, i) => i !== indice))}
                        aria-label={t('agendamentos.removerServico')}
                        title={t('agendamentos.removerServico')}
                        style={{ background: 'transparent', border: 'none', color: '#f87171', fontSize: '16px', padding: '8px', cursor: 'pointer' }}
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                  <p style={{ margin: '8px 0 0', fontSize: '12px', color: '#fbbf24' }}>{t('agendamentos.servicosNaoSalvos')}</p>
                </div>
              )}
              <select
                name="servico"
                value={novoAgendamento.servico}
                onChange={(e) => { handleInputChange(e); setNovoAgendamento(prev => ({ ...prev, servico: e.target.value, horario: '' })); }}
                required={servicosAdicionados.length === 0}
              >
                <option value="">{t('comum.selecioneServico')}</option>
                {servicosLista.map(s => (
                  <option key={s.id} value={s.nome}>{s.nome} ({s.duracao})</option>
                ))}
              </select>
              <select
                name="profissional"
                value={novoAgendamento.profissional}
                onChange={(e) => { handleInputChange(e); setNovoAgendamento(prev => ({ ...prev, profissional: e.target.value, horario: '' })); }}
                required={servicosAdicionados.length === 0}
              >
                <option value="">{t('comum.selecioneProfissional')}</option>
                {profissionaisLista.map(p => (
                  <option key={p.id} value={p.nome}>{p.nome}</option>
                ))}
              </select>
              <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '12px', color: '#999' }}>
                {t('agendamentos.escolhaData')}
                <div className="campo-data-wrapper">
                  <input
                    type="date"
                    name="data"
                    value={novoAgendamento.data}
                    onChange={(e) => { handleInputChange(e); setNovoAgendamento(prev => ({ ...prev, data: e.target.value, horario: '' })); }}
                    required
                  />
                </div>
              </label>

              <label style={{ display: 'flex', alignItems: 'center', gap: '8px', margin: '12px 0', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={modoEncaixe}
                  onChange={(e) => { setModoEncaixe(e.target.checked); setNovoAgendamento(prev => ({ ...prev, horario: '' })); }}
                />
                <strong style={{ color: modoEncaixe ? '#f97316' : undefined }}>
                  {t('agendamentos.modoEncaixe')} {modoEncaixe ? t('agendamentos.modoEncaixeAtivado') : ''}
                </strong>
              </label>

              {!novoAgendamento.profissional || !novoAgendamento.servico || !novoAgendamento.data ? (
                <p style={{ fontSize: '13px', color: '#999' }}>{t('agendamentos.selecioneParaVerHorarios')}</p>
              ) : modoEncaixe ? (
                <>
                  <input
                    type="time"
                    name="horario"
                    value={novoAgendamento.horario}
                    onChange={handleInputChange}
                    required
                  />
                  {novoAgendamento.horario && conflitosEncaixe.length > 0 && (
                    <div style={{ background: 'rgba(249, 115, 22, 0.12)', border: '1px solid #f97316', borderRadius: '6px', padding: '10px', margin: '8px 0', fontSize: '13px' }}>
                      <strong style={{ color: '#f97316' }}>{t('agendamentos.conflito')} </strong>
                      {conflitosEncaixe.map(c => `${c.hora} - ${c.cliente} (${c.servico})`).join('; ')}
                    </div>
                  )}
                  {intervalosOcupadosNoDia.length > 0 && (
                    <p style={{ fontSize: '12px', color: '#999', margin: '4px 0' }}>
                      {t('agendamentos.jaOcupadoNesseDia', { lista: intervalosOcupadosNoDia.map(o => o.hora).join(', ') })}
                    </p>
                  )}
                </>
              ) : (
                <div style={{ margin: '8px 0' }}>
                  {slotsDisponiveisNovoAgendamento.length === 0 ? (
                    <p style={{ fontSize: '13px', color: '#f87171' }}>{t('agendamentos.nenhumHorarioLivre')}</p>
                  ) : (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                      {slotsDisponiveisNovoAgendamento.map(h => (
                        <button
                          key={h}
                          type="button"
                          onClick={() => setNovoAgendamento(prev => ({ ...prev, horario: h }))}
                          style={{
                            padding: '7px 12px',
                            borderRadius: '999px',
                            border: '1px solid #4ade80',
                            background: novoAgendamento.horario === h ? '#4ade80' : 'transparent',
                            color: novoAgendamento.horario === h ? '#1a1a1a' : '#4ade80',
                            fontWeight: 'bold',
                            fontSize: '13px',
                            cursor: 'pointer'
                          }}
                        >
                          {h}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {novoAgendamento.servico && novoAgendamento.profissional && novoAgendamento.horario && (
                <button
                  type="button"
                  onClick={handleAdicionarOutroServico}
                  disabled={salvandoAgendamento}
                  style={{ padding: '11px', background: 'transparent', color: '#d4af37', border: '1px dashed #d4af37', borderRadius: '6px', fontWeight: 'bold', cursor: 'pointer', marginBottom: '8px' }}
                >
                  ➕ {t('agendamentos.adicionarOutroServico')}
                </button>
              )}
              <button type="submit" className="btn-primary" disabled={salvandoAgendamento}>{totalServicosAAgendar > 1 ? t('agendamentos.agendarVarios', { n: totalServicosAAgendar }) : t('agendamentos.agendar')}</button>
            </form>
          </div>
        </div>
      )}

      {/* SUB-ABA BLOQUEIOS: bloqueio de horário (folga, consulta médica etc.) */}
      {subView === 'bloqueios' && (
      <section className="form-section">
        <h3>{t('agendamentos.bloquearHorario')}</h3>
        <p style={{ fontSize: '13px', color: '#999', marginTop: '-6px', marginBottom: '10px' }}>
          {t('agendamentos.bloquearHorarioDescricao')}
        </p>
        <form onSubmit={handleCriarBloqueio}>
          <select
            name="profissional"
            value={novoBloqueio.profissional}
            onChange={handleBloqueioInputChange}
            required
          >
            <option value="">{t('comum.selecioneProfissional')}</option>
            {profissionaisLista.map(p => (
              <option key={p.id} value={p.nome}>{p.nome}</option>
            ))}
          </select>
          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
            <label style={{ flex: 1, minWidth: '140px', display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '12px', color: '#999' }}>
              {t('agendamentos.dataInicioLabel')}
              <div className="campo-data-wrapper">
                <input
                  type="date"
                  name="data"
                  value={novoBloqueio.data}
                  onChange={handleBloqueioInputChange}
                  required
                />
              </div>
            </label>
            <label style={{ flex: 1, minWidth: '140px', display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '12px', color: '#999' }}>
              {t('agendamentos.dataFimOpcionalLabel')}
              <div className="campo-data-wrapper">
                <input
                  type="date"
                  name="dataFim"
                  value={novoBloqueio.dataFim}
                  min={novoBloqueio.data || undefined}
                  onChange={handleBloqueioInputChange}
                />
              </div>
            </label>
          </div>

          <label style={{ display: 'flex', alignItems: 'center', gap: '8px', margin: '12px 0', cursor: 'pointer' }}>
            <input
              type="checkbox"
              name="diaInteiro"
              checked={novoBloqueio.diaInteiro}
              onChange={handleBloqueioInputChange}
            />
            <strong>{t('agendamentos.diaInteiroLabel')}</strong>
          </label>

          {!novoBloqueio.diaInteiro && (
            <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
              <input
                type="time"
                name="horaInicio"
                value={novoBloqueio.horaInicio}
                onChange={handleBloqueioInputChange}
                required={!novoBloqueio.diaInteiro}
                style={{ flex: 1, minWidth: '120px' }}
              />
              <input
                type="time"
                name="horaFim"
                value={novoBloqueio.horaFim}
                onChange={handleBloqueioInputChange}
                required={!novoBloqueio.diaInteiro}
                style={{ flex: 1, minWidth: '120px' }}
              />
            </div>
          )}

          <input
            type="text"
            name="motivo"
            placeholder={t('agendamentos.motivoOpcional')}
            value={novoBloqueio.motivo}
            onChange={handleBloqueioInputChange}
          />
          <button type="submit" className="btn-primary">{t('agendamentos.criarBloqueio')}</button>
        </form>

        {bloqueiosFiltrados.filter(b => b.data >= hojeISO).length > 0 && (
          <div style={{ marginTop: '18px' }}>
            <p style={{ color: '#d4af37', fontWeight: 'bold', fontSize: '14px', marginBottom: '8px' }}>
              {t('agendamentos.bloqueiosAtivos')}
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {bloqueiosFiltrados
                .filter(b => b.data >= hojeISO)
                .sort((a, b) => (a.data + a.horaInicio).localeCompare(b.data + b.horaInicio))
                .map(b => (
                  <div
                    key={b.id}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      border: '1px solid #404040',
                      borderRadius: '6px',
                      padding: '8px 12px',
                      fontSize: '13px'
                    }}
                  >
                    <span style={{ color: '#e8e8e8' }}>
                      🚫 {b.data} · {formatarHorarioBloqueio(b)}
                      {b.motivo && <span style={{ color: '#999' }}> — {b.motivo}</span>}
                    </span>
                    <button className="btn-delete" onClick={() => handleDeletarBloqueio(b.id)}>🗑️</button>
                  </div>
                ))}
            </div>
          </div>
        )}
      </section>
      )}

      {/* SUB-ABA MÊS: calendário visual do mês (profissional já filtrado pelos avatares do topo) */}
      {subView === 'mes' && (
      <section className="list-section">
        <h3>{t('agendamentos.calendario', { nome: profissionaisLista.find(p => p.uuid === abaProfissional)?.nome })}</h3>

        <div style={{ marginBottom: '20px', display: 'flex', gap: '10px', alignItems: 'center' }}>
          <button
            onClick={() => setMesAtual(new Date(mesAtual.getFullYear(), mesAtual.getMonth() - 1))}
            style={{ padding: '8px 16px', background: '#d4af37', color: '#1a1a1a', border: 'none', borderRadius: '6px', cursor: 'pointer', fontWeight: 'bold' }}
          >
            {t('agendamentos.anterior')}
          </button>
          <span style={{ color: '#d4af37', fontWeight: 'bold', minWidth: '150px', textAlign: 'center' }}>
            {mesAtual.toLocaleDateString(locale, { month: 'long', year: 'numeric' })}
          </span>
          <button
            onClick={() => setMesAtual(new Date(mesAtual.getFullYear(), mesAtual.getMonth() + 1))}
            style={{ padding: '8px 16px', background: '#d4af37', color: '#1a1a1a', border: 'none', borderRadius: '6px', cursor: 'pointer', fontWeight: 'bold' }}
          >
            {t('agendamentos.proximo')}
          </button>
        </div>

        {/* GRID DO CALENDÁRIO */}
        <div style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(7, 1fr)',
          gap: '10px',
          marginBottom: '30px'
        }}>
          {diasAbrev.map(dia => (
            <div key={dia} style={{ textAlign: 'center', color: '#d4af37', fontWeight: 'bold', padding: '10px' }}>
              {dia}
            </div>
          ))}
          {gerarCalendario()}
        </div>
      </section>
      )}

      {/* SUB-ABA LISTA: tabela detalhada com dia da semana */}
      {subView === 'lista' && (
      <section className="list-section">
        <h3>{t('agendamentos.listaDetalhada')}</h3>

        <div style={{ marginBottom: '20px', display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
          <select
            value={filtroStatus}
            onChange={(e) => setFiltroStatus(e.target.value)}
            style={{ padding: '8px', borderRadius: '6px', border: '1px solid #d4af37', background: '#2d2d2d', color: '#e8e8e8' }}
          >
            <option value="todos">{t('statusAg.todos')}</option>
            {statusOpcoes.map(s => (
              <option key={s} value={s}>{t(`statusAg.${s}`)}</option>
            ))}
          </select>

          <p style={{ color: '#d4af37', fontWeight: 'bold' }}>
            {t('agendamentos.totalAgendamentos', { n: agendamentosFiltrados.length })}
          </p>
        </div>

        {carregando ? (
          <p style={{ textAlign: 'center', color: '#d4af37' }}>{t('comum.carregando')}</p>
        ) : agendamentosFiltrados.length === 0 ? (
          <p style={{ textAlign: 'center', color: '#999' }}>{t('agendamentos.nenhumEncontrado')}</p>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="table">
              <thead>
                <tr>
                  <th>{t('comum.cliente')}</th>
                  <th>{t('comum.email')}</th>
                  <th>{t('comum.data')}</th>
                  <th>{t('agendamentos.diaSemana')}</th>
                  <th>{t('comum.hora')}</th>
                  <th>{t('comum.servico')}</th>
                  <th>{t('comum.status')}</th>
                  <th>{t('agendamentos.preco')}</th>
                  <th>{t('comum.acoes')}</th>
                </tr>
              </thead>
              <tbody>
                {agendamentosFiltrados.map((agendamento) => (
                  <tr key={agendamento.id}>
                    <td style={{ fontWeight: 'bold' }}>
                      <span
                        onClick={() => abrirEdicao(agendamento)}
                        title={t('agendamentos.editarTooltip')}
                        style={{ cursor: 'pointer', textDecoration: 'underline dotted', textUnderlineOffset: '3px' }}
                      >
                        {agendamento.cliente} ✏️
                      </span>
                      {agendamento.encaixe && <span title={t('agendamentos.criadoComoEncaixe')} style={{ color: '#f97316', marginLeft: '6px', fontSize: '11px' }}>{t('agendamentos.encaixeTag')}</span>}{agendamento.origemAnuncio && <span title={agendamento.origemAnuncio} style={{ color: '#38bdf8', fontWeight: 'bold', marginLeft: '6px', fontSize: '11px', whiteSpace: 'nowrap' }}>📣 {agendamento.origemAnuncioCurto}</span>}
                    </td>
                    <td style={{ fontSize: '12px', color: '#999' }}>{agendamento.email}</td>
                    <td>{agendamento.data}</td>
                    <td style={{ color: '#d4af37', fontWeight: 'bold' }}>{diasNomes[agendamento.diaSemanaIndex]}</td>
                    <td>{agendamento.hora}</td>
                    <td>{agendamento.servico}</td>
                    <td>
                      <select
                        value={agendamento.status}
                        onChange={(e) => handleMudarStatusOuCancelar(agendamento, e.target.value)}
                        style={{
                          padding: '6px',
                          borderRadius: '4px',
                          border: 'none',
                          background: getCorStatus(agendamento.status),
                          color: '#1a1a1a',
                          fontWeight: 'bold',
                          cursor: 'pointer'
                        }}
                      >
                        {statusOpcoes.map(s => (
                          <option key={s} value={s}>{t(`statusAg.${s}`)}</option>
                        ))}
                      </select>
                    </td>
                    <td style={{ textAlign: 'center', fontWeight: 'bold', color: '#d4af37' }}>
                      {agendamento.preco || '-'}
                    </td>
                    <td>
                      <button
                        className="btn-delete"
                        onClick={() => handleDeletar(agendamento.id)}
                      >
                        🗑️
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      )}

      {/* MODAL DE AGENDAMENTOS DO DIA */}
      {diaModal && (() => {
        const agendamentosDoDia = agendamentosFiltrados
          .filter(a => a.data === diaModal)
          .sort((a, b) => a.hora.localeCompare(b.hora));
        const bloqueiosDoDia = bloqueiosFiltrados
          .filter(b => b.data === diaModal)
          .sort((a, b) => a.horaInicio.localeCompare(b.horaInicio));
        const dataFormatada = new Date(`${diaModal}T00:00:00`)
          .toLocaleDateString(locale, { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' });

        return (
          <div
            onClick={() => setDiaModal(null)}
            style={{
              position: 'fixed',
              top: 0, left: 0, right: 0, bottom: 0,
              background: 'rgba(0, 0, 0, 0.65)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              zIndex: 1000,
              padding: '20px'
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              style={{
                background: '#2d2d2d',
                border: '1px solid #d4af37',
                borderRadius: '10px',
                padding: '24px',
                maxWidth: '600px',
                width: '100%',
                maxHeight: '80vh',
                overflowY: 'auto'
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '18px' }}>
                <h3 style={{ color: '#d4af37', margin: 0, textTransform: 'capitalize' }}>
                  {t('agendamentos.agendamentosDoDia', { data: dataFormatada })}
                </h3>
                <button
                  onClick={() => setDiaModal(null)}
                  style={{
                    background: 'transparent',
                    border: '1px solid #d4af37',
                    color: '#d4af37',
                    borderRadius: '6px',
                    padding: '6px 12px',
                    cursor: 'pointer',
                    fontWeight: 'bold'
                  }}
                >
                  ✕ {t('agendamentos.fecharModal')}
                </button>
              </div>

              {bloqueiosDoDia.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginBottom: agendamentosDoDia.length > 0 ? '16px' : 0 }}>
                  {bloqueiosDoDia.map(b => (
                    <div
                      key={`b-${b.id}`}
                      style={{
                        border: '1px solid #f87171',
                        borderRadius: '8px',
                        padding: '12px 14px',
                        background: '#1a1a1a',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: '8px'
                      }}
                    >
                      <span style={{ color: '#f87171', fontWeight: 'bold' }}>
                        🚫 {formatarHorarioBloqueio(b)}
                        {b.motivo && <span style={{ color: '#999', fontWeight: 'normal' }}> — {b.motivo}</span>}
                      </span>
                      <button className="btn-delete" onClick={() => handleDeletarBloqueio(b.id)}>🗑️</button>
                    </div>
                  ))}
                </div>
              )}

              {agendamentosDoDia.length === 0 && bloqueiosDoDia.length === 0 ? (
                <p style={{ color: '#999', textAlign: 'center' }}>{t('agendamentos.nenhumAgendamentoNoDia')}</p>
              ) : agendamentosDoDia.length === 0 ? null : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  {agendamentosDoDia.map(a => (
                    <div
                      key={a.id}
                      style={{
                        border: '1px solid #404040',
                        borderRadius: '8px',
                        padding: '14px',
                        background: '#1a1a1a'
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '8px' }}>
                        <div>
                          <strong style={{ color: '#d4af37', fontSize: '16px' }}>{a.hora}</strong>
                          {' — '}
                          <strong
                            onClick={() => { setDiaModal(null); abrirEdicao(a); }}
                            title={t('agendamentos.editarTooltip')}
                            style={{ color: '#e8e8e8', cursor: 'pointer', textDecoration: 'underline dotted', textUnderlineOffset: '3px' }}
                          >
                            {a.cliente} ✏️
                          </strong>
                          {a.encaixe && <span style={{ color: '#f97316', fontWeight: 'bold', marginLeft: '6px', fontSize: '11px' }}>{t('agendamentos.encaixeTag')}</span>}{a.origemAnuncio && <span title={a.origemAnuncio} style={{ color: '#38bdf8', fontWeight: 'bold', marginLeft: '6px', fontSize: '11px', whiteSpace: 'nowrap' }}>📣 {a.origemAnuncioCurto}</span>}
                        </div>
                        <button
                          className="btn-delete"
                          onClick={() => handleDeletar(a.id)}
                        >
                          🗑️
                        </button>
                      </div>

                      <div style={{ color: '#999', fontSize: '13px', marginTop: '6px' }}>{a.servico}</div>

                      {(a.telefone || a.email) && (
                        <div style={{ color: '#666', fontSize: '12px', marginTop: '4px' }}>
                          {a.telefone && <span>📞 {a.telefone}</span>}
                          {a.telefone && a.email && <span> · </span>}
                          {a.email && <span>✉️ {a.email}</span>}
                        </div>
                      )}

                      <div style={{ marginTop: '10px' }}>
                        <select
                          value={a.status}
                          onChange={(e) => handleMudarStatusOuCancelar(a, e.target.value)}
                          style={{
                            padding: '6px',
                            borderRadius: '4px',
                            border: 'none',
                            background: getCorStatus(a.status),
                            color: '#1a1a1a',
                            fontWeight: 'bold',
                            cursor: 'pointer'
                          }}
                        >
                          {statusOpcoes.map(s => (
                            <option key={s} value={s}>{t(`statusAg.${s}`)}</option>
                          ))}
                        </select>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* MODAL DE EDIÇÃO DE AGENDAMENTO (data/hora) */}
      {agendamentoEditando && (
        <div
          onClick={fecharEdicao}
          style={{
            position: 'fixed',
            top: 0, left: 0, right: 0, bottom: 0,
            background: 'rgba(0, 0, 0, 0.65)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1100,
            padding: '20px'
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              background: '#2d2d2d',
              border: '1px solid #d4af37',
              borderRadius: '10px',
              padding: '24px',
              maxWidth: '480px',
              width: '100%',
              maxHeight: '85vh',
              overflowY: 'auto'
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
              <h3 style={{ color: '#d4af37', margin: 0 }}>{t('agendamentos.editarAgendamento')}</h3>
              <button
                onClick={fecharEdicao}
                style={{
                  background: 'transparent',
                  border: '1px solid #d4af37',
                  color: '#d4af37',
                  borderRadius: '6px',
                  padding: '6px 12px',
                  cursor: 'pointer',
                  fontWeight: 'bold'
                }}
              >
                ✕ {t('comum.cancelar')}
              </button>
            </div>

            <p style={{ color: '#999', fontSize: '13px', marginBottom: '18px' }}>
              {t('agendamentos.editarAgendamentoAviso')}
            </p>

            <div style={{ marginBottom: '16px', fontSize: '14px', color: '#e8e8e8' }}>
              <div><span style={{ color: '#666' }}>{t('comum.cliente')}: </span><strong>{agendamentoEditando.cliente}</strong></div>
              <div><span style={{ color: '#666' }}>{t('comum.servico')}: </span><strong>{agendamentoEditando.servico}</strong></div>
            </div>

            <form onSubmit={handleSalvarEdicao}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '12px', color: '#999', marginBottom: '12px' }}>
                {t('comum.profissional')}
                <select
                  value={profissionalEdicaoId || ''}
                  onChange={(e) => setEdicaoForm(prev => ({ ...prev, profissionalId: e.target.value, horario: '' }))}
                  style={{ width: '100%', padding: '10px', background: '#1a1a1a', color: '#e8e8e8', border: '1px solid #404040', borderRadius: '4px', fontSize: '14px' }}
                >
                  {profissionaisLista.map(p => <option key={p.uuid} value={p.uuid}>{p.nome}</option>)}
                </select>
              </label>

              <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '12px', color: '#999' }}>
                {t('agendamentos.escolhaData')}
                <div className="campo-data-wrapper">
                  <input
                    type="date"
                    name="data"
                    value={edicaoForm.data}
                    onChange={(e) => { handleEdicaoInputChange(e); setEdicaoForm(prev => ({ ...prev, data: e.target.value, horario: '' })); }}
                    required
                    style={{ width: '100%', padding: '10px', background: '#1a1a1a', color: '#e8e8e8', border: '1px solid #404040', borderRadius: '4px', fontSize: '14px', paddingRight: '34px' }}
                  />
                </div>
              </label>

              <label style={{ display: 'flex', alignItems: 'center', gap: '8px', margin: '12px 0', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  name="encaixe"
                  checked={edicaoForm.encaixe}
                  onChange={(e) => { handleEdicaoInputChange(e); setEdicaoForm(prev => ({ ...prev, horario: '' })); }}
                />
                <strong style={{ color: edicaoForm.encaixe ? '#f97316' : undefined }}>
                  {t('agendamentos.modoEncaixe')} {edicaoForm.encaixe ? t('agendamentos.modoEncaixeAtivado') : ''}
                </strong>
              </label>

              {edicaoForm.encaixe ? (
                <>
                  <input
                    type="time"
                    name="horario"
                    value={edicaoForm.horario}
                    onChange={handleEdicaoInputChange}
                    required
                  />
                  {edicaoForm.horario && conflitosEncaixeEdicao.length > 0 && (
                    <div style={{ background: 'rgba(249, 115, 22, 0.12)', border: '1px solid #f97316', borderRadius: '6px', padding: '10px', margin: '8px 0', fontSize: '13px' }}>
                      <strong style={{ color: '#f97316' }}>{t('agendamentos.conflito')} </strong>
                      {conflitosEncaixeEdicao.map(c => `${c.hora} - ${c.cliente} (${c.servico})`).join('; ')}
                    </div>
                  )}
                </>
              ) : (
                <div style={{ margin: '8px 0' }}>
                  {slotsDisponiveisEdicao.length === 0 ? (
                    <p style={{ fontSize: '13px', color: '#f87171' }}>{t('agendamentos.nenhumHorarioLivre')}</p>
                  ) : (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                      {slotsDisponiveisEdicao.map(h => (
                        <button
                          key={h}
                          type="button"
                          onClick={() => setEdicaoForm(prev => ({ ...prev, horario: h }))}
                          style={{
                            padding: '7px 12px',
                            borderRadius: '999px',
                            border: '1px solid #4ade80',
                            background: edicaoForm.horario === h ? '#4ade80' : 'transparent',
                            color: edicaoForm.horario === h ? '#1a1a1a' : '#4ade80',
                            fontWeight: 'bold',
                            fontSize: '13px',
                            cursor: 'pointer'
                          }}
                        >
                          {h}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <button type="submit" className="btn-primary" disabled={salvandoEdicao}>
                {salvandoEdicao ? t('comum.carregando') : t('agendamentos.salvarAlteracao')}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* ==================== Tela de Detalhes do Agendamento ==================== */}
      {detalhesAgendamento && (
        <div
          onClick={fecharDetalhesAgendamento}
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
              padding: '24px', maxWidth: '480px', width: '100%', maxHeight: '88vh', overflowY: 'auto'
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '2px' }}>
              <h3 style={{ color: '#d4af37', margin: 0, fontSize: '20px' }}>{detalhesAgendamento.cliente}</h3>
              <button
                onClick={fecharDetalhesAgendamento}
                style={{ background: 'transparent', border: '1px solid #d4af37', color: '#d4af37', borderRadius: '6px', padding: '6px 12px', cursor: 'pointer', fontWeight: 'bold', flexShrink: 0 }}
              >
                ✕
              </button>
            </div>
            <p style={{ color: '#999', fontSize: '12px', marginBottom: '14px' }}>{t('agendamentos.detalhesAgendamento')}</p>

            <div className="detalhe-campo-linha">
              <div className="detalhe-campo-texto">
                <span className="detalhe-campo-label">{t('agendamentos.valor')}</span>
                <span className="detalhe-campo-valor">
                  {detalhesAgendamento.preco ? `¥${detalhesAgendamento.preco.toLocaleString('ja-JP')}` : '-'}
                  {detalhesAgendamento.grupoPreco && <span style={{ color: '#d4af37', marginLeft: '6px', fontSize: '12px' }}>💎 {detalhesAgendamento.grupoPreco}</span>}
                  {detalhesAgendamento.descontoRecorrencia && (
                    <div style={{ color: '#4ade80', fontSize: '12px', marginTop: '4px', fontWeight: 'bold' }}>
                      🔁 {t('agendamentos.descontoRecorrencia')}
                      {detalhesAgendamento.precoAntesDesconto ? ` (¥${detalhesAgendamento.precoAntesDesconto.toLocaleString('ja-JP')} → ¥${Number(detalhesAgendamento.preco || 0).toLocaleString('ja-JP')})` : ''}
                    </div>
                  )}
                </span>
              </div>
            </div>

            <div className="detalhe-campo-linha">
              {campoRapidoEditando === 'servico' ? (
                <div className="detalhe-campo-edicao">
                  <select value={valorCampoRapido} onChange={(e) => setValorCampoRapido(e.target.value)}>
                    {servicosLista.map(s => <option key={s.id} value={s.nome}>{s.nome}</option>)}
                  </select>
                  <button className="btn-salvar-campo" onClick={handleSalvarCampoRapido} disabled={salvandoCampoRapido}>✓</button>
                  <button className="btn-cancelar-campo" onClick={cancelarCampoRapido}>✕</button>
                </div>
              ) : (
                <>
                  <div className="detalhe-campo-texto">
                    <span className="detalhe-campo-label">{t('comum.servico')}</span>
                    <span className="detalhe-campo-valor">{detalhesAgendamento.servico}</span>
                  </div>
                  <button className="detalhe-campo-editar-btn" onClick={() => abrirCampoRapido('servico')}>✏️</button>
                </>
              )}
            </div>

            <div className="detalhe-campo-linha">
              {campoRapidoEditando === 'profissional' ? (
                <div className="detalhe-campo-edicao">
                  <select value={valorCampoRapido} onChange={(e) => setValorCampoRapido(e.target.value)}>
                    {profissionaisLista.map(p => <option key={p.id} value={p.nome}>{p.nome}</option>)}
                  </select>
                  <button className="btn-salvar-campo" onClick={handleSalvarCampoRapido} disabled={salvandoCampoRapido}>✓</button>
                  <button className="btn-cancelar-campo" onClick={cancelarCampoRapido}>✕</button>
                </div>
              ) : (
                <>
                  <div className="detalhe-campo-texto">
                    <span className="detalhe-campo-label">{t('comum.profissional')}</span>
                    <span className="detalhe-campo-valor">{detalhesAgendamento.profissional}</span>
                  </div>
                  <button className="detalhe-campo-editar-btn" onClick={() => abrirCampoRapido('profissional')}>✏️</button>
                </>
              )}
            </div>

            <div className="detalhe-campo-linha">
              <div className="detalhe-campo-texto">
                <span className="detalhe-campo-label">{t('agendamentos.dataHoraLabel')}</span>
                <span className="detalhe-campo-valor">
                  {new Date(`${detalhesAgendamento.data}T00:00:00`).toLocaleDateString(locale)} · {detalhesAgendamento.hora}
                </span>
              </div>
              <button className="detalhe-campo-editar-btn" onClick={abrirEdicaoDataHoraDeDetalhes}>✏️</button>
            </div>

            <div className="detalhe-campo-linha">
              {campoRapidoEditando === 'duracao' ? (
                <div className="detalhe-campo-edicao">
                  <input type="number" min="5" step="5" value={valorCampoRapido} onChange={(e) => setValorCampoRapido(e.target.value)} />
                  <button className="btn-salvar-campo" onClick={handleSalvarCampoRapido} disabled={salvandoCampoRapido}>✓</button>
                  <button className="btn-cancelar-campo" onClick={cancelarCampoRapido}>✕</button>
                </div>
              ) : (
                <>
                  <div className="detalhe-campo-texto">
                    <span className="detalhe-campo-label">{t('agendamentos.duracao')}</span>
                    <span className="detalhe-campo-valor">
                      {t('agendamentos.duracaoMinutosSufixo', { n: detalhesAgendamento.duracaoMinutosManual || servicosLista.find(s => s.nome === detalhesAgendamento.servico)?.duracaoMinutos || 60 })}
                    </span>
                  </div>
                  <button className="detalhe-campo-editar-btn" onClick={() => abrirCampoRapido('duracao')}>✏️</button>
                </>
              )}
            </div>

            <div className="detalhe-campo-linha">
              <div className="detalhe-campo-texto">
                <span className="detalhe-campo-label">{t('agendamentos.criadoEm')}</span>
                <span className="detalhe-campo-valor" style={{ fontWeight: 400, fontSize: '13px', color: '#999' }}>
                  {detalhesAgendamento.criadoEm ? new Date(detalhesAgendamento.criadoEm).toLocaleString(locale) : '-'}
                </span>
              </div>
            </div>

            <div style={{ marginTop: '16px' }}>
              <label className="detalhe-campo-label" style={{ display: 'block', marginBottom: '6px' }}>{t('agendamentos.notas')}</label>
              <textarea
                className="detalhe-notas-textarea"
                value={notasDetalhes}
                onChange={(e) => setNotasDetalhes(e.target.value)}
                placeholder={t('agendamentos.notasPlaceholder')}
              />
              <button className="btn-primary" style={{ marginTop: '8px', width: '100%' }} onClick={handleSalvarNotasDetalhes} disabled={salvandoNotas}>
                {salvandoNotas ? t('comum.salvando') : t('agendamentos.salvarNotas')}
              </button>
            </div>

            <div style={{ marginTop: '18px' }}>
              <div className="toggle-switch-row">
                <span>{t('agendamentos.statusConfirmado')}</span>
                <label className="toggle-switch">
                  <input type="checkbox" checked={detalhesAgendamento.status === 'CONFIRMADO'} onChange={handleToggleConfirmadoDetalhes} />
                  <span className="toggle-switch-track"></span>
                </label>
              </div>
              <div className="toggle-switch-row">
                <span>{t('agendamentos.statusPreferencia')}</span>
                <label className="toggle-switch">
                  <input type="checkbox" checked={!!detalhesAgendamento.preferenciaProfissional} onChange={handleTogglePreferenciaDetalhes} />
                  <span className="toggle-switch-track"></span>
                </label>
              </div>
              <div className="toggle-switch-row">
                <span>{t('agendamentos.statusAusente')}</span>
                <label className="toggle-switch">
                  <input type="checkbox" checked={detalhesAgendamento.status === 'NÃO_COMPARECEU'} onChange={handleToggleAusenteDetalhes} />
                  <span className="toggle-switch-track"></span>
                </label>
              </div>
            </div>

            <div style={{ marginTop: '18px' }}>
              <button className="detalhe-acao-btn whatsapp" onClick={abrirLembreteWhatsapp}>
                <span>{t('agendamentos.enviarLembrete')}</span>
              </button>
              <button className="detalhe-acao-btn" onClick={abrirProntuario}>
                <span>{t('agendamentos.prontuario')}</span>
                <span>›</span>
              </button>
              <button className="detalhe-acao-btn" onClick={abrirAnamnese}>
                <span>{t('agendamentos.anamnese')}</span>
                <span>›</span>
              </button>
              {!detalhesAgendamento.encaixe && (
                <button className="detalhe-acao-btn encaixe" onClick={handleAlterarParaEncaixeDetalhes}>
                  <span>{t('agendamentos.alterarParaEncaixe')}</span>
                </button>
              )}
              {detalhesAgendamento.status !== 'CANCELADO' && (
                <button className="detalhe-acao-btn cancelar" onClick={() => iniciarCancelamento(detalhesAgendamento)}>
                  <span>{t('agendamentos.cancelarAgendamento')}</span>
                </button>
              )}
              {detalhesAgendamento.status === 'CANCELADO' && detalhesAgendamento.motivoCancelamento && (
                <div className="agenda-timeline-bloqueio-motivo" style={{ marginTop: '4px', fontSize: '12px', color: '#999' }}>
                  🚫 {t('agendamentos.canceladoPorLabel', { quem: t(`agendamentos.canceladoPor.${detalhesAgendamento.canceladoPor || 'barbearia'}`) })}
                  {': "'}{detalhesAgendamento.motivoCancelamento}{'"'}
                </div>
              )}
            </div>

            <div className="detalhe-barra-inferior">
              <button className="btn-delete" onClick={handleDeletarDetalhes}>{t('agendamentos.deletarAgendamento')}</button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== Cancelar agendamento (motivo + quem cancelou) ==================== */}
      {cancelamentoAlvo && (
        <div
          onClick={fecharModalCancelamento}
          style={{
            position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.75)',
            display: 'flex', alignItems: 'flex-start', justifyContent: 'center',
            zIndex: 1200, padding: '20px', paddingTop: 'calc(20px + env(safe-area-inset-top))', overflowY: 'auto'
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{ background: '#2d2d2d', border: '1px solid #f87171', borderRadius: '10px', padding: '22px', maxWidth: '440px', width: '100%', maxHeight: '85vh', overflowY: 'auto' }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
              <h3 style={{ color: '#f87171', margin: 0 }}>{t('agendamentos.cancelarAgendamento')}</h3>
              <button onClick={fecharModalCancelamento} style={{ background: 'transparent', border: '1px solid #f87171', color: '#f87171', borderRadius: '6px', padding: '6px 12px', cursor: 'pointer', fontWeight: 'bold' }}>
                ✕
              </button>
            </div>
            <p style={{ color: '#999', fontSize: '12px', marginBottom: '16px' }}>
              {cancelamentoAlvo.cliente} · {new Date(`${cancelamentoAlvo.data}T00:00:00`).toLocaleDateString(locale)} · {cancelamentoAlvo.hora}
            </p>

            <label className="detalhe-campo-label" style={{ display: 'block', marginBottom: '6px' }}>{t('agendamentos.quemCancelou')}</label>
            <div style={{ display: 'flex', gap: '10px', marginBottom: '16px' }}>
              <button
                type="button"
                onClick={() => setCancelamentoQuem('cliente')}
                style={{
                  flex: 1, padding: '10px', borderRadius: '6px', cursor: 'pointer', fontWeight: 'bold',
                  border: `1px solid ${cancelamentoQuem === 'cliente' ? '#d4af37' : '#404040'}`,
                  background: cancelamentoQuem === 'cliente' ? '#d4af37' : 'transparent',
                  color: cancelamentoQuem === 'cliente' ? '#1a1a1a' : '#e8e8e8'
                }}
              >
                {t('agendamentos.canceladoPor.cliente')}
              </button>
              <button
                type="button"
                onClick={() => setCancelamentoQuem('barbearia')}
                style={{
                  flex: 1, padding: '10px', borderRadius: '6px', cursor: 'pointer', fontWeight: 'bold',
                  border: `1px solid ${cancelamentoQuem === 'barbearia' ? '#d4af37' : '#404040'}`,
                  background: cancelamentoQuem === 'barbearia' ? '#d4af37' : 'transparent',
                  color: cancelamentoQuem === 'barbearia' ? '#1a1a1a' : '#e8e8e8'
                }}
              >
                {t('agendamentos.canceladoPor.barbearia')}
              </button>
            </div>

            <label className="detalhe-campo-label" style={{ display: 'block', marginBottom: '6px' }}>{t('agendamentos.motivoCancelamento')}</label>
            <textarea
              className="detalhe-notas-textarea"
              value={cancelamentoMotivo}
              onChange={(e) => setCancelamentoMotivo(e.target.value)}
              placeholder={t('agendamentos.motivoCancelamentoPlaceholder')}
            />

            {cancelamentoQuem === 'cliente' && (
              <p style={{ color: '#f97316', fontSize: '12px', marginTop: '10px' }}>
                ℹ️ {t('agendamentos.avisoReincidenciaExplicacao')}
              </p>
            )}

            <button
              className="btn-primary"
              style={{ marginTop: '14px', width: '100%', background: '#f87171' }}
              onClick={handleConfirmarCancelamento}
              disabled={salvandoCancelamento}
            >
              {salvandoCancelamento ? t('comum.salvando') : t('agendamentos.confirmarCancelamento')}
            </button>
          </div>
        </div>
      )}

      {/* ==================== Bloqueio rápido (clique direto na timeline do Dia) ==================== */}
      {bloqueioRapido && (
        <div
          onClick={fecharBloqueioRapido}
          style={{
            position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.75)',
            display: 'flex', alignItems: 'flex-start', justifyContent: 'center',
            zIndex: 1220, padding: '20px', paddingTop: 'calc(20px + env(safe-area-inset-top))', overflowY: 'auto'
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{ background: '#2d2d2d', border: '1px solid #d4af37', borderRadius: '10px', padding: '22px', maxWidth: '400px', width: '100%', maxHeight: '85vh', overflowY: 'auto' }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
              <h3 style={{ color: '#d4af37', margin: 0 }}>🚫 {t('agendamentos.bloquearHorarioRapido')}</h3>
              <button onClick={fecharBloqueioRapido} style={{ background: 'transparent', border: '1px solid #d4af37', color: '#d4af37', borderRadius: '6px', padding: '6px 12px', cursor: 'pointer', fontWeight: 'bold' }}>
                ✕
              </button>
            </div>
            <p style={{ color: '#999', fontSize: '12px', marginBottom: '16px' }}>
              {profissionaisLista.find(p => p.uuid === bloqueioRapido.profissionalId)?.nome} · {new Date(`${bloqueioRapido.data}T00:00:00`).toLocaleDateString(locale)}
            </p>

            {/* Escolha rápida: continuar bloqueando este horário (form abaixo,
                sem mudar nada) ou virar pro fluxo de Agendar — que reaproveita
                o mesmo modal/formulário do botão "+", já com profissional,
                data e horário pré-preenchidos a partir de onde clicou. */}
            <div style={{ display: 'flex', gap: '8px', marginBottom: '16px' }}>
              <button
                type="button"
                onClick={() => {
                  const nomeProf = profissionaisLista.find(p => p.uuid === bloqueioRapido.profissionalId)?.nome || '';
                  setNovoAgendamento({
                    cliente: '', email: '', telefone: '', dataNascimento: '',
                    data: bloqueioRapido.data, horario: bloqueioRapido.horaInicio,
                    servico: '', profissional: nomeProf
                  });
                  setBloqueioRapido(null);
                  setModalNovoAberto(true);
                }}
                style={{ flex: 1, padding: '9px', borderRadius: '6px', border: '1px solid #4ade80', background: 'transparent', color: '#4ade80', fontWeight: 'bold', fontSize: '13px', cursor: 'pointer' }}
              >
                📅 {t('agendamentos.agendarHorarioRapido')}
              </button>
              <button
                type="button"
                disabled
                style={{ flex: 1, padding: '9px', borderRadius: '6px', border: '1px solid #d4af37', background: '#d4af37', color: '#1a1a1a', fontWeight: 'bold', fontSize: '13px', cursor: 'default' }}
              >
                🚫 {t('agendamentos.bloquearHorarioRapido')}
              </button>
            </div>

            <label className="detalhe-campo-label" style={{ display: 'block', marginBottom: '6px' }}>{t('agendamentos.periodoBloqueio')}</label>
            <div style={{ display: 'flex', gap: '10px', marginBottom: '16px' }}>
              <input
                type="time"
                value={bloqueioRapido.horaInicio}
                onChange={(e) => setBloqueioRapido(prev => ({ ...prev, horaInicio: e.target.value }))}
                style={{ flex: 1, padding: '10px', background: '#1a1a1a', color: '#e8e8e8', border: '1px solid #404040', borderRadius: '4px', fontSize: '14px' }}
              />
              <span style={{ color: '#999', alignSelf: 'center' }}>–</span>
              <input
                type="time"
                value={bloqueioRapido.horaFim}
                onChange={(e) => setBloqueioRapido(prev => ({ ...prev, horaFim: e.target.value }))}
                style={{ flex: 1, padding: '10px', background: '#1a1a1a', color: '#e8e8e8', border: '1px solid #404040', borderRadius: '4px', fontSize: '14px' }}
              />
            </div>

            <label className="detalhe-campo-label" style={{ display: 'block', marginBottom: '6px' }}>{t('agendamentos.motivoBloqueioOpcional')}</label>
            <textarea
              className="detalhe-notas-textarea"
              value={bloqueioRapido.motivo}
              onChange={(e) => setBloqueioRapido(prev => ({ ...prev, motivo: e.target.value }))}
              placeholder={t('agendamentos.motivoBloqueioPlaceholder')}
            />

            <button
              className="btn-primary"
              style={{ marginTop: '14px', width: '100%' }}
              onClick={handleConfirmarBloqueioRapido}
              disabled={salvandoBloqueioRapido}
            >
              {salvandoBloqueioRapido ? t('comum.salvando') : t('agendamentos.confirmarBloqueio')}
            </button>
          </div>
        </div>
      )}

      {/* ==================== Prontuário (histórico de atendimentos REALIZADO) ==================== */}
      {prontuarioAberto && (
        <div
          onClick={fecharProntuario}
          style={{
            position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.75)',
            display: 'flex', alignItems: 'flex-start', justifyContent: 'center',
            zIndex: 1100, padding: '20px', paddingTop: 'calc(20px + env(safe-area-inset-top))', overflowY: 'auto'
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{ background: '#2d2d2d', border: '1px solid #d4af37', borderRadius: '10px', padding: '22px', maxWidth: '440px', width: '100%', maxHeight: '80vh', overflowY: 'auto' }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
              <h3 style={{ color: '#d4af37', margin: 0 }}>{t('agendamentos.prontuarioTitulo')}</h3>
              <button onClick={fecharProntuario} style={{ background: 'transparent', border: '1px solid #d4af37', color: '#d4af37', borderRadius: '6px', padding: '6px 12px', cursor: 'pointer', fontWeight: 'bold' }}>
                ✕ {t('comum.cancelar')}
              </button>
            </div>
            {carregandoProntuario ? (
              <p style={{ color: '#d4af37', textAlign: 'center' }}>{t('comum.carregando')}</p>
            ) : prontuarioItens.length === 0 ? (
              <p style={{ color: '#999', textAlign: 'center' }}>{t('agendamentos.prontuarioVazio')}</p>
            ) : (
              prontuarioItens.map(item => (
                <div key={item.id} className="prontuario-item">
                  <strong>{new Date(item.data).toLocaleDateString(locale)}</strong> — {item.servico} ({item.profissional})
                  {item.preco ? <span style={{ float: 'right', color: '#d4af37' }}>¥{item.preco.toLocaleString('ja-JP')}</span> : null}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* ==================== Anamnese (formulário simples por cliente) ==================== */}
      {anamneseAberta && (
        <div
          onClick={fecharAnamnese}
          style={{
            position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.75)',
            display: 'flex', alignItems: 'flex-start', justifyContent: 'center',
            zIndex: 1100, padding: '20px', paddingTop: 'calc(20px + env(safe-area-inset-top))', overflowY: 'auto'
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{ background: '#2d2d2d', border: '1px solid #d4af37', borderRadius: '10px', padding: '22px', maxWidth: '440px', width: '100%', maxHeight: '80vh', overflowY: 'auto' }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
              <h3 style={{ color: '#d4af37', margin: 0 }}>{t('agendamentos.anamneseTitulo')}</h3>
              <button onClick={fecharAnamnese} style={{ background: 'transparent', border: '1px solid #d4af37', color: '#d4af37', borderRadius: '6px', padding: '6px 12px', cursor: 'pointer', fontWeight: 'bold' }}>
                ✕ {t('comum.cancelar')}
              </button>
            </div>
            {carregandoAnamnese ? (
              <p style={{ color: '#d4af37', textAlign: 'center' }}>{t('comum.carregando')}</p>
            ) : (
              <>
                <textarea
                  className="detalhe-notas-textarea"
                  style={{ minHeight: '140px' }}
                  value={anamneseTexto}
                  onChange={(e) => setAnamneseTexto(e.target.value)}
                  placeholder={t('agendamentos.anamnesePlaceholder')}
                />
                <button className="btn-primary" style={{ marginTop: '10px', width: '100%' }} onClick={handleSalvarAnamnese} disabled={salvandoAnamnese}>
                  {salvandoAnamnese ? t('comum.salvando') : t('agendamentos.salvarAnamnese')}
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default Agendamentos;
