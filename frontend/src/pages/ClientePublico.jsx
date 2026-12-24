import React, { useState, useEffect, useRef } from 'react';
import { FaWhatsapp, FaInstagram, FaTiktok } from 'react-icons/fa';
import { supabase } from '../supabaseClient';
import { obterTokenRecaptcha } from '../config/recaptcha';
import PacotesAssinatura from '../components/PacotesAssinatura';
import { coberturaPacote, tPacotes } from '../config/traducoesPacotes';
import { tVarios, MAX_HORARIOS_POR_VEZ } from '../config/traducoesVariosHorarios';
import {
  getSlotsLivresNoDia,
  paraMinutos,
  buscarHorarioEstendido,
  HORARIO_ESTENDIDO_PADRAO,
  HORARIO_SALAO,
  HORARIO_ALMOCO,
  getDiaSemana,
  getHorarioDoDia,
  buscarHorariosSemanais,
} from '../config/horarios';
import { SERVICOS, getNomeServico, buscarServicosCompletos, buscarPacotesAtivos } from '../config/servicos';
import { buscarHorariosAlmoco } from '../config/profissionais';
import { buscarPromocoesAtivas, encontrarPromocaoAplicavel, calcularPrecoComPromocao } from '../config/promocoes';
import { IDIOMAS, IDIOMA_PADRAO, DIAS_ABREV_POR_IDIOMA, DIAS_NOMES_POR_IDIOMA, LOCALE_POR_IDIOMA, traduzir } from '../config/traducoes';
import { PAISES_TELEFONE, PAIS_TELEFONE_PADRAO, montarTelefoneInternacional, telefoneInternacionalValido } from '../config/paisesTelefone';
import { dadosOrigemAnuncio } from '../components/BannerAnuncio';
import { textoVale, consultarVale, erroValeDaMensagem, formatarIenes, nomeServicoVale } from '../config/valePresente';

const NOME_ESTABELECIMENTO = 'Kaizen Barber Shop';
const ENDERECO_ESTABELECIMENTO = 'Aichi-Ken Anjo-Shi, Hamatomi-Cho 4-17, San City Oomy 302';
const ENDERECO_JAPONES = '〒446-0022 Aichi, Anjo, Hamatomicho, 4−17 サン シテイ オーミ 302号';
// Link direto para a ficha da barbearia no Google Maps (Place ID), em vez de uma busca pelo endereço
const GOOGLE_MAPS_URL = 'https://maps.google.com/?cid=2036450293437971762';
const WHATSAPP_NUMERO = '818097242512'; // +81-80-9724-2512, só dígitos (formato exigido pelo wa.me)
const INSTAGRAM_USUARIO = 'kaizenbarbershopjp';
const TIKTOK_USUARIO = 'marco.kaizen';

const botaoContatoStyle = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: '6px',
  color: '#d4af37',
  border: '1px solid #d4af37',
  borderRadius: '4px',
  padding: '8px 14px',
  fontSize: '13px',
  fontWeight: 'bold',
  textDecoration: 'none',
};
const ORDEM_DIAS_SEMANA = ['segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado', 'domingo'];
const DIAS_CARROSSEL = 90; // até quantos dias à frente o cliente pode agendar (~3 meses, cobre os períodos de feriados prolongados no Japão)
const OPCOES_LEMBRETE = [15, 20, 30, 60];
const CHAVE_IDIOMA_STORAGE = 'kaizen_idioma';
const CHAVE_AGENDAMENTOS_LOCAIS_STORAGE = 'kaizen_agendamentos_locais';
const MAX_AGENDAMENTOS_LOCAIS = 15;

// Guarda o id de um agendamento recém-criado neste aparelho (mais recente
// primeiro, sem duplicar, com um teto de itens pra não crescer pra sempre).
const salvarIdAgendamentoLocal = (id) => {
  try {
    const atuais = JSON.parse(localStorage.getItem(CHAVE_AGENDAMENTOS_LOCAIS_STORAGE) || '[]');
    const novos = [id, ...atuais.filter((x) => x !== id)].slice(0, MAX_AGENDAMENTOS_LOCAIS);
    localStorage.setItem(CHAVE_AGENDAMENTOS_LOCAIS_STORAGE, JSON.stringify(novos));
  } catch {
    // localStorage indisponível (modo privado etc.) — só não salva o atalho
  }
};

// Comprovante de telefone confirmado por SMS (ver Edge Function
// verificar-telefone). Fica guardado neste aparelho até expirar, pra pessoa
// não precisar receber outro código a cada agendamento/troca de horário.
const CHAVE_TELEFONE_VERIFICADO_STORAGE = 'kaizen_telefone_verificado';

const salvarVerificacaoLocal = (verificacao) => {
  try {
    localStorage.setItem(CHAVE_TELEFONE_VERIFICADO_STORAGE, JSON.stringify(verificacao));
  } catch {
    // localStorage indisponível — vale só enquanto a página estiver aberta
  }
};

const lerVerificacaoLocal = () => {
  try {
    return JSON.parse(localStorage.getItem(CHAVE_TELEFONE_VERIFICADO_STORAGE) || 'null');
  } catch {
    return null;
  }
};

const limparVerificacaoLocal = () => {
  try {
    localStorage.removeItem(CHAVE_TELEFONE_VERIFICADO_STORAGE);
  } catch {
    // nada a limpar
  }
};

const SEGUNDOS_PARA_REENVIAR_SMS = 30;

const lerIdsAgendamentosLocais = () => {
  try {
    return JSON.parse(localStorage.getItem(CHAVE_AGENDAMENTOS_LOCAIS_STORAGE) || '[]');
  } catch {
    return [];
  }
};

// Converte um Date "de calendário" (ex: new Date(ano, mes, dia), meia-noite
// local) para a string AAAA-MM-DD correspondente. NÃO usar .toISOString()
// para isso — ela converte para UTC, e em fusos adiantados em relação a UTC
// (como o do Japão, UTC+9) a meia-noite local "volta" para o dia anterior em
// UTC, fazendo a data mostrada/salva ficar um dia errada.
const paraDataStr = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// Salão fica em Anjo, Aichi, Japão — sempre UTC+9, sem horário de verão.
// Calculamos "agora" nesse fuso a partir de Date.now() (que é sempre UTC,
// não depende do fuso/relógio do aparelho de quem está acessando o site),
// para nunca deixar agendar um horário que já passou lá no salão — mesmo
// que o cliente esteja acessando de outro fuso horário.
const obterAgoraNoJapao = () => {
  const utcMaisNove = new Date(Date.now() + 9 * 60 * 60 * 1000);
  return {
    dataStr: `${utcMaisNove.getUTCFullYear()}-${String(utcMaisNove.getUTCMonth() + 1).padStart(2, '0')}-${String(utcMaisNove.getUTCDate()).padStart(2, '0')}`,
    minutos: utcMaisNove.getUTCHours() * 60 + utcMaisNove.getUTCMinutes(),
  };
};

// Converte uma data_hora "AAAA-MM-DDTHH:MM:SS" salva no banco (sempre no
// horário civil do Japão, JST/UTC+9, sem sufixo de fuso) para o instante UTC
// real em milissegundos — usado pra calcular quanto tempo falta pro
// agendamento, corretamente não importa o fuso do aparelho do cliente.
const dataHoraJstParaUtcMs = (dataHoraStr) => {
  const comoSeFosseUtc = new Date(`${dataHoraStr}Z`);
  return comoSeFosseUtc.getTime() - 9 * 60 * 60 * 1000;
};

// Cliente só cancela sozinho pelo site com 2h ou mais de antecedência. Com
// menos que isso, precisa ligar/chamar no WhatsApp — combinado com o Marco.
const LIMITE_CANCELAMENTO_MINUTOS = 120;

const formatarPreco = (valor) => `¥${valor.toLocaleString('ja-JP')}`;

const somarMinutos = (horaStr, minutos) => {
  const total = paraMinutos(horaStr) + minutos;
  const h = String(Math.floor(total / 60)).padStart(2, '0');
  const m = String(total % 60).padStart(2, '0');
  return `${h}:${m}`;
};

// Gera um arquivo .ics (padrão universal de calendário) com um lembrete
// (VALARM) embutido, para o cliente importar no calendário do celular.
const gerarEventoICS = ({ servico, profissional, dataStr, horaInicio, horaFim, lembreteMinutos }) => {
  const dtStart = `${dataStr.replace(/-/g, '')}T${horaInicio.replace(':', '')}00`;
  const dtEnd = `${dataStr.replace(/-/g, '')}T${horaFim.replace(':', '')}00`;
  const agora = new Date().toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
  const uid = `${dataStr}-${horaInicio}-${Math.random().toString(36).slice(2)}@kaizenbarber`;

  return [
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${agora}`,
    `DTSTART;TZID=Asia/Tokyo:${dtStart}`,
    `DTEND;TZID=Asia/Tokyo:${dtEnd}`,
    `SUMMARY:${servico} - ${NOME_ESTABELECIMENTO}`,
    `DESCRIPTION:Profissional: ${profissional}`,
    `LOCATION:${ENDERECO_ESTABELECIMENTO}`,
    'BEGIN:VALARM',
    `TRIGGER:-PT${lembreteMinutos}M`,
    'ACTION:DISPLAY',
    `DESCRIPTION:Lembrete: seu horário na ${NOME_ESTABELECIMENTO} é em ${lembreteMinutos} minutos`,
    'END:VALARM',
    'END:VEVENT',
  ].join('\r\n');
};

// Um arquivo só com um ou mais agendamentos.
const gerarConteudoICS = (eventos) => [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'PRODID:-//Kaizen Barber Shop//Agendamento//PT',
  ...eventos.map(gerarEventoICS),
  'END:VCALENDAR',
].join('\r\n');

const baixarArquivoICS = (conteudo, nomeArquivo) => {
  const blob = new Blob([conteudo], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = nomeArquivo;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
};

const linkGoogleCalendar = ({ servico, profissional, dataStr, horaInicio, horaFim }) => {
  const inicio = `${dataStr.replace(/-/g, '')}T${horaInicio.replace(':', '')}00`;
  const fim = `${dataStr.replace(/-/g, '')}T${horaFim.replace(':', '')}00`;
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: `${servico} - ${NOME_ESTABELECIMENTO}`,
    dates: `${inicio}/${fim}`,
    details: `Profissional: ${profissional}`,
    location: ENDERECO_ESTABELECIMENTO,
    ctz: 'Asia/Tokyo',
  });
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
};

// Se o cliente chegou por um subdomínio de idioma (en.kaizenbarbershop.com,
// jp.kaizenbarbershop.com), usa isso como idioma inicial. Só vale na
// primeira visita — se a pessoa já escolheu um idioma manualmente antes
// (salvo no localStorage), essa escolha continua tendo prioridade.
const idiomaPorSubdominio = () => {
  const host = typeof window !== 'undefined' ? window.location.hostname : '';
  if (host.startsWith('en.')) return 'en';
  if (host.startsWith('jp.')) return 'ja';
  return null;
};

function ClientePublico() {
  const [idioma, setIdioma] = useState(() => {
    try {
      const salvo = localStorage.getItem(CHAVE_IDIOMA_STORAGE);
      if (salvo) return salvo;
    } catch {
      // localStorage indisponível — segue sem preferência salva
    }
    return idiomaPorSubdominio() || IDIOMA_PADRAO;
  });
  const t = (chave, valores) => traduzir(idioma, chave, valores);
  const localeAtual = LOCALE_POR_IDIOMA[idioma] || LOCALE_POR_IDIOMA[IDIOMA_PADRAO];
  const mudarIdioma = (novoIdioma) => {
    setIdioma(novoIdioma);
    try {
      localStorage.setItem(CHAVE_IDIOMA_STORAGE, novoIdioma);
    } catch {
      // localStorage indisponível (ex: modo privado) — segue sem persistir
    }
  };

  // Permite abrir o site direto numa aba específica via link/QR code, ex:
  // app.kaizenbarbershop.com/?aba=agendar — usado no QR code impresso na
  // barbearia, pra cair direto na tela de agendar em vez da de serviços.
  const ABAS_VALIDAS = ['servicos', 'pacotes', 'agendar', 'meusAgendamentos', 'endereco', 'profissionais', 'fidelidade', 'avaliacoes'];
  const [abaAtiva, setAbaAtiva] = useState(() => {
    if (typeof window === 'undefined') return 'servicos';
    const abaPedida = new URLSearchParams(window.location.search).get('aba');
    // A antiga aba "Assinatura" virou a de Pacotes (assinatura mensal no cartão)
    const abaUrl = abaPedida === 'assinatura' ? 'pacotes' : abaPedida;
    return ABAS_VALIDAS.includes(abaUrl) ? abaUrl : 'servicos';
  });
  const [agendamentoConfirmado, setAgendamentoConfirmado] = useState(null);
  const [carregando, setCarregando] = useState(false);
  const [horariosOcupados, setHorariosOcupados] = useState({});
  const [horarioEstendido, setHorarioEstendido] = useState(HORARIO_ESTENDIDO_PADRAO);
  const [horariosAlmoco, setHorariosAlmoco] = useState({});
  // Horário individual de cada profissional por dia da semana (quando não
  // segue o horário do salão) — ver buscarHorariosSemanais.
  const [horariosSemanais, setHorariosSemanais] = useState({});
  // Preço especial do cliente (grupo de preço criado no Admin), por uuid do
  // serviço: { [servicoUuid]: { preco, grupo } }. Só vem com o comprovante
  // do SMS guardado neste aparelho.
  const [precosEspeciais, setPrecosEspeciais] = useState({});
  const [diaHorarioSelecionado, setDiaHorarioSelecionado] = useState(null);
  const [modalAberto, setModalAberto] = useState(false);
  const [observacoesCliente, setObservacoesCliente] = useState('');
  // Nome de quem vai ser atendido, quando não é a própria pessoa do cadastro
  // (mãe marcando pro filho, tio pro sobrinho...). Vai nas observações.
  const [nomeAtendido, setNomeAtendido] = useState('');
  // Horários já escolhidos e ainda não confirmados, quando a pessoa marca
  // mais de um de uma vez (família, outros dias, outro profissional). São
  // gravados todos juntos, com um único código de SMS.
  const [carrinho, setCarrinho] = useState([]);
  const [avisoAdicionado, setAvisoAdicionado] = useState(false);
  const topoAgendarRef = useRef(null);
  // Dados de quem acabou de agendar, para "Marcar outro horário" não pedir
  // tudo de novo.
  const ultimoContatoRef = useRef(null);
  const tm = (chave, vars) => tVarios(idioma, chave, vars);

  const [dataSelecionada, setDataSelecionada] = useState(new Date());
  const [mesCalendario, setMesCalendario] = useState(() => {
    const d = new Date();
    d.setDate(1);
    d.setHours(0, 0, 0, 0);
    return d;
  });
  const [profissionalSelecionadoId, setProfissionalSelecionadoId] = useState(null);

  const [listaEsperaAberta, setListaEsperaAberta] = useState(false);
  const [listaEsperaDados, setListaEsperaDados] = useState({ nome: '', email: '', telefone: '' });
  const [listaEsperaEnviada, setListaEsperaEnviada] = useState(false);
  const [enviandoListaEspera, setEnviandoListaEspera] = useState(false);

  const [lembreteMinutos, setLembreteMinutos] = useState(30);
  const [presencaConfirmada, setPresencaConfirmada] = useState(false);


  const [emailConsultaAgendamentos, setEmailConsultaAgendamentos] = useState('');
  const [telefoneConsultaAgendamentos, setTelefoneConsultaAgendamentos] = useState('');
  const [agendamentosDoCliente, setAgendamentosDoCliente] = useState([]);
  const [consultandoAgendamentos, setConsultandoAgendamentos] = useState(false);
  const [consultaAgendamentosFeita, setConsultaAgendamentosFeita] = useState(false);
  const [identificacaoAgendamentosVerificada, setIdentificacaoAgendamentosVerificada] = useState(false);
  const [cancelandoId, setCancelandoId] = useState(null);

  const [emailConsultaAssinatura, setEmailConsultaAssinatura] = useState('');
  const [telefoneConsultaAssinatura, setTelefoneConsultaAssinatura] = useState('');
  const [clienteAssinaturaId, setClienteAssinaturaId] = useState(null);
  const [assinaturaAtual, setAssinaturaAtual] = useState(null);
  const [consultandoAssinatura, setConsultandoAssinatura] = useState(false);
  const [consultaAssinaturaFeita, setConsultaAssinaturaFeita] = useState(false);
  const [assinandoPlanoId, setAssinandoPlanoId] = useState(null);
  const [cancelandoAssinatura, setCancelandoAssinatura] = useState(false);

  // Agendamentos feitos NESTE aparelho/navegador (guardados só o id, no
  // localStorage) — permite achar e cancelar sem precisar digitar e-mail e
  // telefone de novo, que era a reclamação (achar complicado buscar antes
  // de poder cancelar). Reconsultado sempre no Supabase (nunca confia só no
  // que está salvo local) pra status/podeCancelar estarem sempre atuais.
  const [agendamentosLocalDispositivo, setAgendamentosLocalDispositivo] = useState([]);
  const [carregandoLocais, setCarregandoLocais] = useState(false);

  // Confirmação do telefone por SMS antes de agendar (só quando
  // configuracoes_horario.verificacao_telefone_ativa = true no banco).
  // etapaSms: 'form' (preenchendo dados) | 'codigo' (esperando o código).
  const [paisTelefone, setPaisTelefone] = useState(PAIS_TELEFONE_PADRAO);
  const [etapaSms, setEtapaSms] = useState('form');
  const [codigoSms, setCodigoSms] = useState('');
  const [telefoneSms, setTelefoneSms] = useState('');
  const [verificandoSms, setVerificandoSms] = useState(false);
  const [segundosReenvioSms, setSegundosReenvioSms] = useState(0);
  const verificacaoSessaoRef = useRef(null);

  const [dadosAgendamento, setDadosAgendamento] = useState({
    nome: '',
    email: '',
    telefone: '',
    dataNascimento: '',
    profissional: '',
    hora: '',
    servico: '',
    data: ''
  });

  const [avaliacoes, setAvaliacoes] = useState([
    { id: 1, nome: 'João Silva', estrelas: 5, texto: 'Excelente atendimento! Marco é o melhor barbeiro!', data: '2026-07-25' },
    { id: 2, nome: 'Carlos Santos', estrelas: 5, texto: 'Ambiente perfeito e profissionais incríveis!', data: '2026-07-20' },
  ]);
  const [novaAvaliacao, setNovaAvaliacao] = useState({
    nome: '',
    estrelas: 5,
    texto: ''
  });

  // Começa com o catálogo estático e, assim que a busca no Supabase volta,
  // passa a refletir o que o Admin cadastrou em Cadastros > Serviços —
  // inclui serviços novos, criados só pelo Admin, automaticamente.
  const [servicos, setServicos] = useState(SERVICOS);
  useEffect(() => {
    buscarServicosCompletos().then(setServicos);
  }, []);

  // Vale Presente: chega pelo link /valepresente/:codigo -> /?aba=agendar&vale=CODIGO
  // ou digitado no formulário. Quem aplica de verdade é o banco
  // (trigger trg_zzz_vale_presente); aqui é só pra mostrar o preço certo.
  const tv = (chave, valores) => textoVale(idioma, chave, valores);
  const [valeAplicado, setValeAplicado] = useState(null);
  const [campoVale, setCampoVale] = useState('');
  const [erroVale, setErroVale] = useState('');
  const aplicarVale = async (codigo, { selecionarServico = false } = {}) => {
    setErroVale('');
    if (!codigo || !codigo.trim()) return false;
    try {
      const v = await consultarVale(codigo.trim());
      if (!v?.encontrado) { setErroVale(tv('erro_VALE_INVALIDO')); return false; }
      const erroPorStatus = { pendente: 'VALE_PENDENTE', usado: 'VALE_JA_USADO', expirado: 'VALE_EXPIRADO', reservado: 'VALE_JA_RESERVADO', perdido: 'VALE_INVALIDO', cancelado: 'VALE_INVALIDO' };
      if (v.status !== 'ativo') { setErroVale(tv('erro_' + (erroPorStatus[v.status] || 'VALE_INVALIDO'))); return false; }
      setValeAplicado(v);
      setCampoVale('');
      if (selecionarServico && v.tipo === 'presente' && v.servico_id) {
        const s = SERVICOS.find(x => x.uuid === v.servico_id);
        if (s) setDadosAgendamento(d => ({ ...d, servico: s.nome }));
      }
      return true;
    } catch {
      setErroVale(tv('erro_VALE_INVALIDO'));
      return false;
    }
  };
  useEffect(() => {
    const codigoUrl = new URLSearchParams(window.location.search).get('vale');
    if (codigoUrl) aplicarVale(codigoUrl, { selecionarServico: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const descricaoValeAplicado = () => (valeAplicado?.tipo === 'bonus'
    ? tv('reserva_banner_bonus', { valor: formatarIenes(valeAplicado.valor) })
    : tv('reserva_banner', { servico: nomeServicoVale(valeAplicado?.servico_id, valeAplicado?.servico_nome, idioma) }));

  // Pacotes cadastrados pelo Admin em Cadastros > Pacotes > Meus Pacotes.
  const [pacotes, setPacotes] = useState([]);
  useEffect(() => {
    buscarPacotesAtivos().then(setPacotes);
  }, []);
  // Pacotes que o cliente assina (com o comprovante do SMS deste aparelho):
  // usados para mostrar o preço com o pacote na hora de agendar. Quem aplica
  // de verdade é o banco (trigger trg_zzzz_pacote_assinatura).
  const [assinaturasPacote, setAssinaturasPacote] = useState([]);
  const carregarMeusPacotes = async (token) => {
    if (!token) { setAssinaturasPacote([]); return; }
    const { data } = await supabase.rpc('meus_pacotes', { p_token: token });
    setAssinaturasPacote(data?.assinaturas || []);
  };

  // Planos de assinatura recorrente cadastrados pelo Admin em "Planos".
  // Só os ativos (ver policy publico_le_planos) aparecem aqui.
  const [planosAssinatura, setPlanosAssinatura] = useState([]);
  useEffect(() => {
    (async () => {
      const { data } = await supabase
        .from('planos_assinatura')
        .select('id, nome, descricao, preco, planos_assinatura_servicos(servico_id)')
        .order('preco');
      setPlanosAssinatura((data || []).map(p => ({
        id: p.id,
        nome: p.nome,
        descricao: p.descricao || '',
        preco: Number(p.preco),
        servicoIds: (p.planos_assinatura_servicos || []).map(s => s.servico_id),
      })));
    })();
  }, []);

  // Promoções cadastradas pelo Admin em Cadastros > Promoções (pausável a
  // qualquer momento por lá). Mostramos um popup ao entrar no app (1x por
  // dia por navegador, pra não incomodar) e aplicamos o preço promocional
  // automaticamente quando o horário escolhido se encaixa na promoção — o
  // corte de pontos de fidelidade é decidido automaticamente pelo banco.
  const [promocoes, setPromocoes] = useState([]);
  const [promocaoPopup, setPromocaoPopup] = useState(null);
  useEffect(() => {
    buscarPromocoesAtivas().then((lista) => {
      setPromocoes(lista);
      if (lista.length > 0) {
        const chaveVisto = `kaizen_promo_popup_${lista[0].id}`;
        const hojeStr = paraDataStr(new Date());
        if (localStorage.getItem(chaveVisto) !== hojeStr) {
          setPromocaoPopup(lista[0]);
          localStorage.setItem(chaveVisto, hojeStr);
        }
      }
    });
  }, []);

  // ------------------------------------------------------------------
  // Desconto de 1ª visita (campanha de fim de ano / anúncios no Meta).
  // Quem chega pelo anúncio vê um popup "Primeira vez na Kaizen?". Ao
  // clicar, o app entra no "modo 1ª visita": todos os preços aparecem
  // riscados com o valor com desconto ao lado, e no momento do agendamento
  // o cartão fidelidade do cliente é criado (fidelidade_entrar), o que
  // ativa o cupom de 1ª visita — quem grava o preço com desconto continua
  // sendo o banco (trigger trg_zz_desconto_primeira_visita), então quem já
  // é cliente não consegue o desconto só clicando no botão.
  // O % vem de config_fidelidade (o mesmo do Cartão Fidelidade, padrão 40%).
  // Link do anúncio com ?primeira=1 sempre abre o popup.
  // ------------------------------------------------------------------
  const CHAVE_PRIMEIRA_VISITA = 'kaizen_primeira_visita';
  const CHAVE_POPUP_PRIMEIRA_VISITA = 'kaizen_popup_primeira_visita_visto';
  const [pctPrimeiraVisita, setPctPrimeiraVisita] = useState(0);
  const [primeiraVisita, setPrimeiraVisita] = useState(() => {
    try { return localStorage.getItem('kaizen_primeira_visita') === '1'; } catch { return false; }
  });
  const [popupPrimeiraVisita, setPopupPrimeiraVisita] = useState(false);
  useEffect(() => {
    (async () => {
      try {
        const { data } = await supabase
          .from('config_fidelidade')
          .select('ativo, desconto_primeira_visita_pct')
          .eq('id', 1)
          .maybeSingle();
        const pct = data?.ativo ? Number(data.desconto_primeira_visita_pct) || 0 : 0;
        setPctPrimeiraVisita(pct);
        if (pct <= 0) return;
        const params = new URLSearchParams(window.location.search);
        const veioDoAnuncio = params.get('primeira') === '1' || !!params.get('utm_source');
        let jaViuPopup = false;
        let modoJaAtivo = false;
        try {
          jaViuPopup = sessionStorage.getItem(CHAVE_POPUP_PRIMEIRA_VISITA) === '1';
          modoJaAtivo = localStorage.getItem(CHAVE_PRIMEIRA_VISITA) === '1';
        } catch { /* storage indisponível */ }
        const jaAgendouNesteAparelho = lerIdsAgendamentosLocais().length > 0;
        if (veioDoAnuncio || (!jaViuPopup && !modoJaAtivo && !jaAgendouNesteAparelho)) {
          setPopupPrimeiraVisita(true);
        }
      } catch {
        setPctPrimeiraVisita(0);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const descontoPrimeiraVisitaAtivo = primeiraVisita && pctPrimeiraVisita > 0;
  // Arredonda para cima ao múltiplo de ¥500 (facilita o troco) — mesma regra
  // do banco (private.preco_primeira_visita). Ex.: 40% -> Corte ¥2.500.
  const precoPrimeiraVisita = (preco) => {
    const cheio = Number(preco || 0);
    const comDesconto = Math.round(cheio * (100 - pctPrimeiraVisita) / 100);
    return Math.max(0, Math.min(cheio, Math.ceil(comDesconto / 500) * 500));
  };

  const fecharPopupPrimeiraVisita = () => {
    setPopupPrimeiraVisita(false);
    try { sessionStorage.setItem(CHAVE_POPUP_PRIMEIRA_VISITA, '1'); } catch { /* ignora */ }
  };
  const ativarPrimeiraVisita = () => {
    setPrimeiraVisita(true);
    try { localStorage.setItem(CHAVE_PRIMEIRA_VISITA, '1'); } catch { /* ignora */ }
    fecharPopupPrimeiraVisita();
    setAbaAtiva('servicos');
    setTimeout(() => {
      const el = document.getElementById('kaizen-lista-servicos');
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 80);
  };
  const desativarPrimeiraVisita = () => {
    setPrimeiraVisita(false);
    try { localStorage.removeItem(CHAVE_PRIMEIRA_VISITA); } catch { /* ignora */ }
  };

  // Carrega os agendamentos feitos neste aparelho assim que o app abre, pra
  // já aparecerem prontos em "Meus Agendamentos" sem precisar buscar nada.
  useEffect(() => {
    buscarAgendamentosDoDispositivo();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const profissionais = [
    {
      id: 1,
      uuid: '11c0c7fb-e020-4c49-ab0a-28a16109b35f',
      nome: 'Marco Kaizen',
      especialidade: 'Especialista em Cortes e Barba',
      especialidadeEn: 'Cuts & Beard Specialist',
      especialidadeJa: 'カット・ひげ専門',
      especialidadeEs: 'Especialista en Cortes y Barba',
      qualificacoes: ['14 anos de experiência', 'Dono da Kaizen', 'Especialista em Barba'],
      servicos: ['Cortes', 'Barba', 'Coloração'],
      imagem: '/images/marco.jpg',
      email: 'marco@kaizenbarbershop.com',
    },
    {
      id: 2,
      uuid: '66266181-d06b-4f54-bcc9-12dccc100cb4',
      nome: 'Gabriel Little Kaizen',
      especialidade: 'Especialista em Cortes',
      especialidadeEn: 'Haircut Specialist',
      especialidadeJa: 'カット専門',
      especialidadeEs: 'Especialista en Cortes',
      qualificacoes: ['Profissional certificado', 'Especialista em Permanente', 'Técnica moderna'],
      servicos: ['Cortes', 'Permanente', 'Lavagem'],
      imagem: '/images/gabriel.jpg',
      email: 'gabriel@kaizenbarbershop.com',
    },
    {
      id: 3,
      uuid: 'ad232428-9872-46db-82b3-27819ab353ff',
      nome: 'Neia',
      especialidade: 'Especialista em Coloração e Estética',
      especialidadeEn: 'Coloring & Esthetics Specialist',
      especialidadeJa: 'カラーリング・エステ専門',
      especialidadeEs: 'Especialista en Coloración y Estética',
      qualificacoes: ['Coloração avançada', 'Limpeza facial', 'Massagem facial'],
      servicos: ['Coloração', 'Alisamento', 'Estética'],
      imagem: '/images/neia.jpg',
      email: 'neia@kaizenbarbershop.com',
    },
  ];
  const getEspecialidadeProf = (prof) => {
    if (idioma === 'en') return prof.especialidadeEn || prof.especialidade;
    if (idioma === 'ja') return prof.especialidadeJa || prof.especialidade;
    if (idioma === 'es') return prof.especialidadeEs || prof.especialidade;
    return prof.especialidade;
  };

  const servicoSelecionadoInfo = servicos.find(s => s.nome === dadosAgendamento.servico);
  const duracaoSelecionada = servicoSelecionadoInfo ? servicoSelecionadoInfo.duracaoMinutos : 60;
  const profissionaisAptos = servicoSelecionadoInfo
    ? profissionais.filter(p => servicoSelecionadoInfo.profissionaisIds.includes(p.id))
    : profissionais;
  const profissionalSelecionado = profissionaisAptos.find(p => p.id === profissionalSelecionadoId) || profissionaisAptos[0] || null;

  const hoje = new Date();
  hoje.setHours(0, 0, 0, 0);
  const limiteDataMax = new Date(hoje);
  limiteDataMax.setDate(hoje.getDate() + DIAS_CARROSSEL - 1);
  const inicioMesAtual = new Date(hoje.getFullYear(), hoje.getMonth(), 1);
  const podeVoltarMes = mesCalendario.getFullYear() > inicioMesAtual.getFullYear() ||
    (mesCalendario.getFullYear() === inicioMesAtual.getFullYear() && mesCalendario.getMonth() > inicioMesAtual.getMonth());
  const proximoMesRef = new Date(mesCalendario.getFullYear(), mesCalendario.getMonth() + 1, 1);
  const podeAvancarMes = proximoMesRef <= limiteDataMax;

  useEffect(() => {
    buscarHorariosOcupados();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    buscarHorarioEstendido().then(setHorarioEstendido);
  }, []);

  useEffect(() => {
    buscarHorariosAlmoco().then(setHorariosAlmoco);
    buscarHorariosSemanais().then(setHorariosSemanais);
  }, []);

  const carregarPrecosEspeciais = async (token) => {
    if (!token) { setPrecosEspeciais({}); return; }
    const { data, error } = await supabase.rpc('precos_especiais_cliente', { p_token: token });
    if (error) { console.error('Erro ao buscar preço especial:', error); return; }
    setPrecosEspeciais(Object.fromEntries((data || []).map(r => [r.servico_id, { preco: Number(r.preco), grupo: r.grupo }])));
  };

  useEffect(() => {
    const v = lerVerificacaoLocal();
    if (v?.token && new Date(v.expira_em).getTime() > Date.now()) {
      carregarPrecosEspeciais(v.token);
      carregarMeusPacotes(v.token);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sempre que o serviço muda, garante que o profissional selecionado
  // continua sendo um dos aptos para aquele serviço.
  useEffect(() => {
    if (profissionaisAptos.length > 0 && !profissionaisAptos.some(p => p.id === profissionalSelecionadoId)) {
      setProfissionalSelecionadoId(profissionaisAptos[0].id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dadosAgendamento.servico]);

  // Mantém o calendário sempre mostrando o mês da data selecionada (ex:
  // quando o serviço muda e a data volta para hoje, ou quando o cliente
  // escolhe uma data em outro mês).
  useEffect(() => {
    const novoMes = new Date(dataSelecionada.getFullYear(), dataSelecionada.getMonth(), 1);
    setMesCalendario(prev => (
      prev.getFullYear() === novoMes.getFullYear() && prev.getMonth() === novoMes.getMonth()
    ) ? prev : novoMes);
  }, [dataSelecionada]);

  // Compara só os últimos 9 dígitos do telefone (ignorando espaços, traços,
  // parênteses e se a pessoa digitou com "0" na frente ou com "+81" no
  // lugar dele) — assim "080-9724-2512" e "+81 80 9724 2512" batem com o
  // mesmo cliente, sem exigir que a pessoa digite exatamente igual ao que
  // está cadastrado.
  const normalizarTelefoneParaComparar = (str) => (str || '').replace(/\D/g, '').slice(-9);

  // Busca o histórico de agendamentos do cliente pelo TELEFONE (sozinho já
  // basta pra ver — clientes importados do sistema antigo às vezes têm um
  // e-mail desatualizado no cadastro, e decorar o telefone é bem mais fácil;
  // mesmo critério já usado na aba Fidelidade). O e-mail, quando também
  // informado e batendo com o cadastro, é que libera o botão de cancelar —
  // cancelar é uma ação sensível (mexe no horário de outra pessoa), então
  // continua exigindo os dois, só a visualização que ficou mais simples.
  const buscarAgendamentosCliente = async (emailParam, telefoneParam) => {
    const email = (emailParam || emailConsultaAgendamentos || '').trim();
    const telefoneAlvo = normalizarTelefoneParaComparar(telefoneParam || telefoneConsultaAgendamentos);
    if (!telefoneAlvo) return;
    setConsultandoAgendamentos(true);
    try {
      const { data: clientes } = await supabase
        .from('clientes')
        .select('id, telefone, email')
        .not('telefone', 'is', null);

      const clienteEncontrado = (clientes || []).find(c => normalizarTelefoneParaComparar(c.telefone) === telefoneAlvo);

      if (!clienteEncontrado) {
        setAgendamentosDoCliente([]);
        setIdentificacaoAgendamentosVerificada(false);
        return;
      }

      // E-mail bate (comparação sem diferenciar maiúsculas/minúsculas) só se
      // a pessoa informou um e-mail E ele é igual ao do cadastro.
      const emailBate = !!email && !!clienteEncontrado.email && clienteEncontrado.email.trim().toLowerCase() === email.toLowerCase();
      setIdentificacaoAgendamentosVerificada(emailBate);

      const clienteId = clienteEncontrado.id;
      const agoraMs = Date.now();

      // Histórico completo (passado e futuro, qualquer status) — é um
      // relatório de tudo que já foi marcado nesse cadastro, não só o que
      // ainda vai acontecer. O cancelamento continua só valendo pros
      // agendamentos futuros e ainda não cancelados (ver podeCancelar/futuro).
      const { data, error } = await supabase
        .from('agendamentos')
        .select('id, data_hora, status, observacoes, servicos(nome), profissionais(nome)')
        .eq('cliente_id', clienteId)
        .order('data_hora', { ascending: false });

      if (error) throw error;

      const todos = (data || []).map(a => {
        const minutosRestantes = (dataHoraJstParaUtcMs(a.data_hora) - agoraMs) / 60000;
        const futuro = minutosRestantes > 0;
        return {
          id: a.id,
          data: a.data_hora.split('T')[0],
          hora: a.data_hora.split('T')[1]?.substring(0, 5) || '',
          status: a.status,
          observacoes: a.observacoes,
          servico: a.servicos?.nome || '-',
          profissional: a.profissionais?.nome || '-',
          futuro,
          podeCancelar: emailBate && futuro && a.status !== 'CANCELADO' && minutosRestantes >= LIMITE_CANCELAMENTO_MINUTOS,
        };
      });

      setAgendamentosDoCliente(todos);
    } catch (error) {
      console.error('Erro ao buscar agendamentos do cliente:', error);
      setAgendamentosDoCliente([]);
    } finally {
      setConsultandoAgendamentos(false);
    }
  };

  // Mesma lógica de identificação (e-mail + telefone) usada em "Meus
  // Agendamentos", só que pra consultar/gerenciar a assinatura recorrente
  // do cliente, sem precisar de login.
  const buscarAssinaturaCliente = async (emailParam, telefoneParam) => {
    const email = (emailParam || emailConsultaAssinatura || '').trim();
    const telefoneAlvo = normalizarTelefoneParaComparar(telefoneParam || telefoneConsultaAssinatura);
    if (!email || !telefoneAlvo) return;
    setConsultandoAssinatura(true);
    try {
      const { data: clientes } = await supabase
        .from('clientes')
        .select('id, telefone')
        .ilike('email', email);

      const encontrado = (clientes || []).find(c => normalizarTelefoneParaComparar(c.telefone) === telefoneAlvo);

      if (!encontrado) {
        setClienteAssinaturaId(null);
        setAssinaturaAtual(null);
        return;
      }

      setClienteAssinaturaId(encontrado.id);

      const { data: assinaturas, error } = await supabase
        .from('assinaturas_clientes')
        .select('id, plano_id, status, metodo_pagamento, proxima_cobranca, cancelada_em, planos_assinatura(nome, preco)')
        .eq('cliente_id', encontrado.id)
        .order('criado_em', { ascending: false })
        .limit(1);

      if (error) throw error;
      setAssinaturaAtual((assinaturas && assinaturas[0]) || null);
    } catch (error) {
      console.error('Erro ao buscar assinatura do cliente:', error);
      setAssinaturaAtual(null);
    } finally {
      setConsultandoAssinatura(false);
    }
  };

  // Extrai a mensagem de erro específica que a edge function devolveu no
  // corpo da resposta (quando o status não é 2xx, o supabase-js só expõe
  // uma mensagem genérica em error.message — o corpo real fica em
  // error.context, que é o Response original).
  const mensagemErroFuncao = async (error, fallback) => {
    try {
      const corpo = await error?.context?.json();
      return corpo?.erro || fallback;
    } catch {
      return fallback;
    }
  };

  const handleAssinarPlano = async (planoId) => {
    if (!clienteAssinaturaId) {
      alert('⚠️ ' + t('assinatura_identifiqueSePrimeiro'));
      return;
    }
    setAssinandoPlanoId(planoId);
    try {
      const { data, error } = await supabase.functions.invoke('criar-checkout-assinatura', {
        body: { cliente_id: clienteAssinaturaId, email: emailConsultaAssinatura.trim(), plano_id: planoId },
      });
      if (error || !data?.checkout_url) {
        alert('⚠️ ' + (await mensagemErroFuncao(error, t('assinatura_erroCheckout'))));
        return;
      }
      window.location.href = data.checkout_url;
    } catch (error) {
      alert('⚠️ ' + t('assinatura_erroCheckout'));
    } finally {
      setAssinandoPlanoId(null);
    }
  };

  const handleCancelarAssinatura = async () => {
    if (!assinaturaAtual || !clienteAssinaturaId) return;
    if (!window.confirm(t('assinatura_confirmarCancelamento'))) return;
    setCancelandoAssinatura(true);
    try {
      const { data, error } = await supabase.functions.invoke('cancelar-assinatura', {
        body: { assinatura_id: assinaturaAtual.id, cliente_id: clienteAssinaturaId, email: emailConsultaAssinatura.trim() },
      });
      if (error || !data?.ok) {
        alert('⚠️ ' + (await mensagemErroFuncao(error, t('assinatura_erroCancelar'))));
        return;
      }
      alert(t('assinatura_canceladaSucesso'));
      await buscarAssinaturaCliente(emailConsultaAssinatura, telefoneConsultaAssinatura);
    } catch (error) {
      alert('⚠️ ' + t('assinatura_erroCancelar'));
    } finally {
      setCancelandoAssinatura(false);
    }
  };

  // Reconsulta no Supabase os agendamentos feitos NESTE aparelho (ids salvos
  // em localStorage) — mostra status/podeCancelar sempre atualizados, sem
  // precisar digitar e-mail/telefone. Ordem: mais recente criado primeiro
  // (ordem dos ids salvos), não por data do horário marcado.
  const buscarAgendamentosDoDispositivo = async () => {
    const ids = lerIdsAgendamentosLocais();
    if (ids.length === 0) {
      setAgendamentosLocalDispositivo([]);
      return;
    }
    setCarregandoLocais(true);
    try {
      const { data, error } = await supabase
        .from('agendamentos')
        .select('id, data_hora, status, observacoes, servicos(nome), profissionais(nome)')
        .in('id', ids);

      if (error) throw error;

      const agoraMs = Date.now();
      const porId = new Map((data || []).map(a => [a.id, a]));
      const mapeados = ids
        .map(id => porId.get(id))
        .filter(Boolean)
        .map(a => {
          const minutosRestantes = (dataHoraJstParaUtcMs(a.data_hora) - agoraMs) / 60000;
          const futuro = minutosRestantes > 0;
          return {
            id: a.id,
            data: a.data_hora.split('T')[0],
            hora: a.data_hora.split('T')[1]?.substring(0, 5) || '',
            status: a.status,
            observacoes: a.observacoes,
            servico: a.servicos?.nome || '-',
            profissional: a.profissionais?.nome || '-',
            futuro,
            podeCancelar: futuro && a.status !== 'CANCELADO' && minutosRestantes >= LIMITE_CANCELAMENTO_MINUTOS,
          };
        });

      setAgendamentosLocalDispositivo(mapeados);
    } catch (error) {
      console.error('Erro ao buscar agendamentos deste aparelho:', error);
    } finally {
      setCarregandoLocais(false);
    }
  };

  // Cancela o agendamento (o profissional é avisado automaticamente por
  // e-mail via trigger do banco — ver notificar-cancelamento). Marca a
  // observação com [CANCELADO PELO CLIENTE] só pra diferenciar, no Admin, de
  // um cancelamento feito pela própria equipe.
  const handleCancelarAgendamento = async (agendamento) => {
    if (!window.confirm(t('meusAgendamentos_confirmarCancelamento'))) return;

    setCancelandoId(agendamento.id);
    try {
      const novaObs = agendamento.observacoes
        ? `${agendamento.observacoes} [CANCELADO PELO CLIENTE]`
        : '[CANCELADO PELO CLIENTE]';

      const { error } = await supabase
        .from('agendamentos')
        .update({ status: 'CANCELADO', observacoes: novaObs })
        .eq('id', agendamento.id);

      if (error) throw error;

      alert(t('meusAgendamentos_cancelado_sucesso'));
      // Continua na lista (agora como histórico) em vez de sumir, já que a
      // tela virou um relatório completo — só perde a opção de cancelar.
      setAgendamentosDoCliente(prev => prev.map(a => (a.id === agendamento.id ? { ...a, status: 'CANCELADO', podeCancelar: false } : a)));
      setAgendamentosLocalDispositivo(prev => prev.map(a => (a.id === agendamento.id ? { ...a, status: 'CANCELADO', podeCancelar: false } : a)));
      // Libera o horário na hora: sem isso, quem cancela e volta pra aba
      // Agendar continua vendo o horário como ocupado até recarregar a página.
      buscarHorariosOcupados();
      return true;
    } catch (error) {
      alert(t('meusAgendamentos_erro_cancelar') + error.message);
      return false;
    } finally {
      setCancelandoId(null);
    }
  };

  const buscarHorariosOcupados = async () => {
    try {
      // cobre toda a janela de agendamento do calendário (hoje + DIAS_CARROSSEL dias),
      // não só o mês corrente, para não deixar passar conflitos perto da virada do mês.
      const hoje = new Date();
      hoje.setHours(0, 0, 0, 0);
      const fimJanela = new Date(hoje);
      fimJanela.setDate(hoje.getDate() + DIAS_CARROSSEL);

      const dataInicio = paraDataStr(hoje);
      const dataFim = paraDataStr(fimJanela);

      // Qualquer agendamento não cancelado ocupa o horário — inclui os
      // criados manualmente pelo Admin (status AGENDADO), que antes não
      // apareciam como ocupados aqui e causavam conflito com a agenda pública.
      const { data, error } = await supabase
        .from('agendamentos')
        .select('profissional_id, data_hora, servico_id, status, duracao_minutos_manual')
        .gte('data_hora', `${dataInicio}T00:00:00`)
        .lte('data_hora', `${dataFim}T23:59:59`)
        .neq('status', 'CANCELADO');

      if (error) throw error;

      const ocupados = {};
      data.forEach(agendamento => {
        const profUUID = agendamento.profissional_id;
        const [dataStr, horaCompleta] = agendamento.data_hora.split('T');
        const [hh, mm] = horaCompleta.split(':').map(Number);
        const inicioMin = hh * 60 + mm;
        // Duração ajustada no Admin (ou travada ao mudar a duração do
        // serviço) vale mais que a duração padrão do serviço.
        const servicoInfo = servicos.find(s => s.uuid === agendamento.servico_id);
        const duracaoMin = agendamento.duracao_minutos_manual || (servicoInfo ? servicoInfo.duracaoMinutos : 60);

        if (!ocupados[profUUID]) {
          ocupados[profUUID] = [];
        }
        ocupados[profUUID].push({ data: dataStr, inicioMin, fimMin: inicioMin + duracaoMin });
      });

      // Períodos bloqueados manualmente pelo Admin (ex: consulta médica, folga
      // parcial) também ocupam o horário — cliente não pode agendar em cima.
      const { data: bloqueios, error: erroBloqueios } = await supabase
        .from('bloqueios_horario')
        .select('profissional_id, data, horario_inicio, horario_fim')
        .gte('data', dataInicio)
        .lte('data', dataFim);

      if (erroBloqueios) throw erroBloqueios;

      (bloqueios || []).forEach(bloqueio => {
        const profUUID = bloqueio.profissional_id;
        const inicioMin = paraMinutos(bloqueio.horario_inicio.substring(0, 5));
        const fimMin = paraMinutos(bloqueio.horario_fim.substring(0, 5));

        if (!ocupados[profUUID]) {
          ocupados[profUUID] = [];
        }
        ocupados[profUUID].push({ data: bloqueio.data, inicioMin, fimMin });
      });

      setHorariosOcupados(ocupados);
      return ocupados;
    } catch (error) {
      console.error('Erro ao buscar horários:', error);
      return null;
    }
  };

  // Horários disponíveis para um profissional em uma data: parte dos slots
  // do horário do salão (config/horarios.js) e remove os que colidem com
  // agendamentos já existentes daquele profissional.
  const getHorariosProfissional = (prof, data, duracaoMinutos) => {
    if (!prof) return [];
    const duracao = duracaoMinutos || 60;
    const dataStr = paraDataStr(data);
    const intervalosOcupados = [
      ...(horariosOcupados[prof.uuid] || []),
      // o que a própria pessoa já escolheu e ainda vai confirmar
      ...carrinho.filter(i => i.prof.uuid === prof.uuid).map(i => ({ data: i.data, ...intervaloDoItem(i) })),
    ].filter(o => o.data === dataStr);
    const horarioAlmocoProf = horariosAlmoco[prof.uuid] || HORARIO_ALMOCO;
    const slots = getSlotsLivresNoDia(data, duracao, intervalosOcupados, horarioEstendido, horarioAlmocoProf, horariosSemanais[prof.uuid]);

    // Se o dia selecionado é "hoje" no horário do Japão, esconde os horários
    // que já passaram lá no salão (evita agendar às 9h sendo já 20h, por
    // exemplo), independente do fuso horário de quem está acessando o site.
    const agora = obterAgoraNoJapao();
    if (dataStr === agora.dataStr) {
      return slots.filter(h => paraMinutos(h) > agora.minutos);
    }
    return slots;
  };

  const intervaloDoItem = (item) => {
    const inicioMin = paraMinutos(item.hora);
    return { inicioMin, fimMin: inicioMin + item.servico.duracaoMinutos };
  };

  const itensColidem = (a, b) => {
    if (a.data !== b.data) return false;
    const x = intervaloDoItem(a);
    const y = intervaloDoItem(b);
    return x.inicioMin < y.fimMin && x.fimMin > y.inicioMin;
  };

  // Horário aberto no formulário agora (ou null).
  const itemAtual = () => {
    if (!diaHorarioSelecionado || !servicoSelecionadoInfo || !dadosAgendamento.data || !dadosAgendamento.hora) return null;
    return {
      chave: 'atual',
      prof: diaHorarioSelecionado.prof,
      servico: servicoSelecionadoInfo,
      data: dadosAgendamento.data,
      hora: dadosAgendamento.hora,
      nomeAtendido: nomeAtendido.trim(),
      observacoes: observacoesCliente,
      vale: valeAplicado,
    };
  };

  const itensParaConfirmar = () => [...carrinho, itemAtual()].filter(Boolean);

  // Preço de cada horário, na ordem em que vão ser gravados (a mesma em que
  // os triggers do banco rodam): o desconto de 1ª visita vale só para um, e
  // cada um consome as sessões do pacote.
  //   precoBanco   = o que vai no insert (sem os 40%: quem confere o direito
  //                  e aplica é o trigger trg_zz_desconto_primeira_visita)
  //   precoExibido = o que o cliente vê
  const avaliarItens = (itens) => {
    const assinaturas = assinaturasPacote.map(a => ({ ...a, itens: (a.itens || []).map(i => ({ ...i })) }));
    let primeiraVisitaLivre = descontoPrimeiraVisitaAtivo;
    return itens.map(item => {
      const { servico } = item;
      const preco = servico.preco;
      const promo = encontrarPromocaoAplicavel(promocoes, {
        servicoId: servico.uuid,
        dataStr: item.data,
        horaInicio: item.hora,
        duracaoMinutos: servico.duracaoMinutos,
      });
      const resultado = { ...item, promo, pacote: null, especial: false, primeiraVisita: false };
      if (item.vale) {
        const comVale = Math.max(0, preco - Number(item.vale.valor || 0));
        return { ...resultado, precoBanco: comVale, precoExibido: comVale };
      }
      const pacote = item.nomeAtendido ? null : coberturaPacote(assinaturas, servico, item.data,
        (id) => servicos.find(s => s.uuid === id)?.preco);
      if (pacote) {
        pacote.itensUsados.forEach(i => { i.usados = (i.usados || 0) + 1; });
        return { ...resultado, pacote, precoBanco: pacote.preco, precoExibido: pacote.preco };
      }
      const especial = precosEspeciais[servico.uuid]?.preco;
      let precoBanco = promo ? calcularPrecoComPromocao(preco, promo) : preco;
      // Preço especial do grupo do cliente (o banco grava o mesmo valor no
      // insert, trigger trg_preco_grupo).
      if (especial != null) precoBanco = Math.min(precoBanco, especial);
      precoBanco = Math.max(0, precoBanco);
      let precoExibido = precoBanco;
      if (primeiraVisitaLivre && precoPrimeiraVisita(preco) < precoBanco) {
        precoExibido = precoPrimeiraVisita(preco);
        primeiraVisitaLivre = false;
      }
      return { ...resultado, especial: especial != null, precoBanco, precoExibido, primeiraVisita: precoExibido < precoBanco };
    });
  };

  const abrirAgendamentoParaServico = (servico) => {
    setDadosAgendamento({ ...dadosAgendamento, servico: servico.nome });
    setDiaHorarioSelecionado(null);
    setDataSelecionada(new Date());
    setAbaAtiva('agendar');
  };

  const handleSelecionarHorario = (hora) => {
    if (!profissionalSelecionado) return;
    setDiaHorarioSelecionado({ data: dataSelecionada, prof: profissionalSelecionado, hora });
    setDadosAgendamento({
      ...dadosAgendamento,
      data: paraDataStr(dataSelecionada),
      profissional: profissionalSelecionado.nome,
      hora
    });
    setAvisoAdicionado(false);
    setModalAberto(true);
  };

  const fecharModalAgendamento = () => {
    setModalAberto(false);
    voltarEtapaSmsParaForm();
  };

  // Limpa só o que é do horário (não os dados da pessoa).
  const limparHorarioAtual = () => {
    setDiaHorarioSelecionado(null);
    setDadosAgendamento(d => ({ ...d, profissional: '', hora: '', data: '' }));
    setNomeAtendido('');
    setObservacoesCliente('');
  };

  const handleAdicionarOutroHorario = () => {
    const item = itemAtual();
    if (item) {
      if (carrinho.length + 1 >= MAX_HORARIOS_POR_VEZ) {
        alert('⚠️ ' + tm('limite', { n: MAX_HORARIOS_POR_VEZ }));
        return;
      }
      if (!item.nomeAtendido && carrinho.some(i => itensColidem(i, item))) {
        alert('⚠️ ' + t('alerta_mesmo_horario_outra_pessoa'));
        return;
      }
      setCarrinho([...carrinho, { ...item, chave: `${item.prof.uuid}-${item.data}-${item.hora}` }]);
      limparHorarioAtual();
      setValeAplicado(null); // o vale foi junto com este horário
      setAvisoAdicionado(true);
    }
    fecharModalAgendamento();
    setTimeout(() => topoAgendarRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  };

  const handleRemoverDoCarrinho = (chave) => {
    const restantes = carrinho.filter(i => i.chave !== chave);
    setCarrinho(restantes);
    setAvisoAdicionado(false);
    if (restantes.length === 0 && !diaHorarioSelecionado) fecharModalAgendamento();
  };

  // Abre a confirmação só com os horários da lista.
  const handleRevisarCarrinho = () => {
    limparHorarioAtual();
    setAvisoAdicionado(false);
    setModalAberto(true);
  };

  const handleMarcarOutroHorario = () => {
    setAgendamentoConfirmado(null);
    setDadosAgendamento({ nome: '', email: '', telefone: '', dataNascimento: '', ...(ultimoContatoRef.current || {}), profissional: '', hora: '', servico: '', data: '' });
    setAbaAtiva('agendar');
    window.scrollTo(0, 0);
  };

  const textoDataHoraItem = (item) => `${new Date(`${item.data}T00:00:00`).toLocaleDateString(localeAtual, { weekday: 'short', day: '2-digit', month: '2-digit' })} · ${item.hora} - ${somarMinutos(item.hora, item.servico.duracaoMinutos)}`;

  const renderLinhaCarrinho = (item) => (
    <div key={item.chave} style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '9px 0', borderBottom: '1px solid #404040' }}>
      <div style={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
        <p style={{ margin: 0, color: '#e8e8e8', fontWeight: 'bold', fontSize: '14px' }}>
          {getNomeServico(item.servico, idioma)}{item.nomeAtendido ? ` · ${tm('para', { nome: item.nomeAtendido })}` : ''}
        </p>
        <p style={{ margin: '2px 0 0', color: '#bbb', fontSize: '12px' }}>📅 {textoDataHoraItem(item)} · 💈 {item.prof.nome}</p>
      </div>
      <span style={{ color: item.precoExibido < item.servico.preco ? '#4ade80' : '#d4af37', fontWeight: 'bold', fontSize: '14px', whiteSpace: 'nowrap' }}>{formatarPreco(item.precoExibido)}</span>
      <button type="button" onClick={() => handleRemoverDoCarrinho(item.chave)} disabled={carregando} aria-label={tm('remover')} title={tm('remover')} style={{ background: 'transparent', border: 'none', color: '#f87171', fontSize: '16px', padding: '8px', cursor: 'pointer' }}>✕</button>
    </div>
  );

  // Contagem regressiva do botão "Reenviar código".
  useEffect(() => {
    if (segundosReenvioSms <= 0) return undefined;
    const id = setTimeout(() => setSegundosReenvioSms(s => s - 1), 1000);
    return () => clearTimeout(id);
  }, [segundosReenvioSms]);

  const voltarEtapaSmsParaForm = () => {
    setEtapaSms('form');
    setCodigoSms('');
  };

  // Lido na hora de confirmar (e não só ao abrir a página), pra valer na
  // mesma hora que for ligado/desligado no banco.
  const verificacaoTelefoneAtiva = async () => {
    const { data } = await supabase
      .from('configuracoes_horario')
      .select('verificacao_telefone_ativa')
      .eq('id', 1)
      .maybeSingle();
    return !!data?.verificacao_telefone_ativa;
  };

  // Comprovante ainda válido pra ESTE telefone (o da sessão tem prioridade,
  // pra funcionar mesmo sem localStorage).
  const verificacaoValidaPara = (telefone) => {
    const v = verificacaoSessaoRef.current || lerVerificacaoLocal();
    if (!v || v.telefone !== telefone || new Date(v.expira_em).getTime() <= Date.now()) return null;
    return v;
  };

  const esquecerVerificacao = () => {
    verificacaoSessaoRef.current = null;
    limparVerificacaoLocal();
  };

  const mensagemErroSms = (erro) => {
    const chaves = {
      telefone_invalido: 'sms_erro_telefone_invalido',
      muitas_tentativas: 'sms_erro_muitas_tentativas',
      codigo_incorreto: 'sms_erro_codigo_incorreto',
      codigo_expirado: 'sms_erro_codigo_expirado',
      cliente_bloqueado: 'alerta_cliente_bloqueado',
    };
    return t(chaves[erro] || 'sms_erro_falha');
  };

  const enviarCodigoSms = async (telefone) => {
    const captchaToken = await obterTokenRecaptcha('enviar_codigo_sms');
    const { data, error } = await supabase.functions.invoke('verificar-telefone', {
      body: { acao: 'enviar', telefone, idioma, captcha_token: captchaToken },
    });
    if (error || !data?.ok) {
      alert('⚠️ ' + mensagemErroSms(data?.erro));
      return false;
    }
    setTelefoneSms(telefone);
    setCodigoSms('');
    setEtapaSms('codigo');
    setSegundosReenvioSms(SEGUNDOS_PARA_REENVIAR_SMS);
    return true;
  };

  const handleReenviarCodigoSms = async () => {
    if (segundosReenvioSms > 0 || verificandoSms) return;
    setVerificandoSms(true);
    try {
      await enviarCodigoSms(telefoneSms);
    } finally {
      setVerificandoSms(false);
    }
  };

  const handleConfirmarCodigoSms = async () => {
    if (codigoSms.replace(/\D/g, '').length < 4 || verificandoSms) return;
    setVerificandoSms(true);
    try {
      const { data, error } = await supabase.functions.invoke('verificar-telefone', {
        body: {
          acao: 'confirmar',
          telefone: telefoneSms,
          codigo: codigoSms,
          nome: dadosAgendamento.nome,
          email: dadosAgendamento.email.trim(),
          data_nascimento: dadosAgendamento.dataNascimento || null,
        },
      });
      if (error || !data?.ok) {
        alert('⚠️ ' + mensagemErroSms(data?.erro));
        return;
      }
      const verificacao = { telefone: telefoneSms, token: data.token, cliente_id: data.cliente_id, expira_em: data.expira_em };
      verificacaoSessaoRef.current = verificacao;
      salvarVerificacaoLocal(verificacao);
      carregarPrecosEspeciais(data.token);
      carregarMeusPacotes(data.token);
      setEtapaSms('form');
      setCodigoSms('');
    } finally {
      setVerificandoSms(false);
    }
    // Telefone confirmado — segue direto pro agendamento.
    if (verificacaoSessaoRef.current?.telefone === telefoneSms) {
      await handleConfirmarAgendamento();
    }
  };

  const handleConfirmarAgendamento = async () => {
    if (!dadosAgendamento.nome || !dadosAgendamento.email) {
      alert('⚠️ ' + t('alerta_preencha_nome_email'));
      return;
    }

    // Telefone é obrigatório, com o país escolhido no seletor, e salvo no
    // formato internacional (+81..., +55...) — assim o Admin abre o WhatsApp
    // do cliente no país certo, e o SMS de confirmação chega no número certo.
    const telefoneCompleto = montarTelefoneInternacional(paisTelefone, dadosAgendamento.telefone);
    if (!telefoneInternacionalValido(telefoneCompleto)) {
      alert('⚠️ ' + t('alerta_telefone_invalido'));
      return;
    }

    const itens = avaliarItens(itensParaConfirmar());
    if (itens.length === 0) {
      alert('⚠️ ' + t('alerta_selecione_servico'));
      return;
    }

    setCarregando(true);

    try {
      let clienteId = null;
      let tokenVerificacao = null;

      const exigeVerificacao = await verificacaoTelefoneAtiva();

      if (exigeVerificacao) {
        // Com a confirmação por SMS ligada, quem acha/cria o cliente é a
        // Edge Function (depois do código certo) — e o banco só aceita o
        // agendamento com o comprovante (token) dela.
        const verificacao = verificacaoValidaPara(telefoneCompleto);
        if (!verificacao) {
          await enviarCodigoSms(telefoneCompleto);
          return;
        }
        clienteId = verificacao.cliente_id;
        tokenVerificacao = verificacao.token;
      } else {
        // Acha o cliente primeiro pelo e-mail (ilike pra tolerar
        // maiúsculas/minúsculas diferentes) e, se não achar, tenta pelo
        // telefone — mesma lógica usada no Admin. Sem o fallback por telefone,
        // a mesma pessoa digitando um e-mail diferente do que usou da última
        // vez (ou com um typo) virava um cadastro de cliente duplicado, com o
        // histórico e os pontos de fidelidade divididos entre dois cadastros.
        const { data: clientesPorEmail } = await supabase
          .from('clientes')
          .select('id')
          .ilike('email', dadosAgendamento.email.trim());

        let clienteExistente = clientesPorEmail?.[0] || null;

        if (!clienteExistente) {
          const alvoTelefone = normalizarTelefoneParaComparar(telefoneCompleto);
          if (alvoTelefone) {
            const { data: clientesComTelefone } = await supabase
              .from('clientes')
              .select('id, telefone')
              .not('telefone', 'is', null);
            clienteExistente = (clientesComTelefone || []).find(
              c => normalizarTelefoneParaComparar(c.telefone) === alvoTelefone
            ) || null;
          }
        }

        if (clienteExistente) {
          clienteId = clienteExistente.id;
          // Cliente já cadastrado — se faltava telefone ou data de nascimento,
          // aproveita o que a pessoa preencheu agora pra completar o cadastro
          // (sem sobrescrever o que já existia).
          await supabase
            .from('clientes')
            .update({
              telefone: telefoneCompleto,
              data_nascimento: dadosAgendamento.dataNascimento || undefined
            })
            .eq('id', clienteId)
            .or('telefone.is.null,data_nascimento.is.null');
        } else {
          const { data: novoCliente, error: erroClienteInsert } = await supabase
            .from('clientes')
            .insert([
              {
                nome: dadosAgendamento.nome,
                email: dadosAgendamento.email,
                telefone: telefoneCompleto,
                data_nascimento: dadosAgendamento.dataNascimento || null
              }
            ])
            .select('id')
            .single();

          if (erroClienteInsert) throw erroClienteInsert;
          clienteId = novoCliente.id;
        }
      }

      // O mesmo cadastro pode ter horários ao mesmo tempo com profissionais
      // diferentes (família: mãe com a Neia, filho com o Marco). Mas como já
      // houve duplicado por engano, quando colide com um horário que essa
      // pessoa já tem, exige o nome de quem vai ser atendido. O limite de
      // horários por cadastro fica no banco (exigir_telefone_verificado).
      const datas = itens.map(i => i.data).sort();
      const { data: agendamentosDoCliente, error: erroConflito } = await supabase
        .from('agendamentos')
        .select('data_hora, servico_id, duracao_minutos_manual')
        .eq('cliente_id', clienteId)
        .neq('status', 'CANCELADO')
        .gte('data_hora', `${datas[0]}T00:00:00`)
        .lte('data_hora', `${datas[datas.length - 1]}T23:59:59`);

      if (erroConflito) throw erroConflito;

      const itemSemNome = itens.find((item, indice) => {
        if (item.nomeAtendido) return false;
        if (itens.slice(0, indice).some(anterior => itensColidem(anterior, item))) return true;
        const novo = intervaloDoItem(item);
        return (agendamentosDoCliente || []).some(a => {
          const [dataExistente, horaCompleta] = a.data_hora.split('T');
          if (dataExistente !== item.data) return false;
          const inicioExistenteMin = paraMinutos(horaCompleta.substring(0, 5));
          const servicoExistente = servicos.find(s => s.uuid === a.servico_id);
          const duracaoExistente = a.duracao_minutos_manual || (servicoExistente ? servicoExistente.duracaoMinutos : 60);
          return novo.inicioMin < inicioExistenteMin + duracaoExistente && novo.fimMin > inicioExistenteMin;
        });
      });

      if (itemSemNome) {
        alert('⚠️ ' + (itens.length > 1 ? `${textoDataHoraItem(itemSemNome)}\n\n` : '') + t('alerta_mesmo_horario_outra_pessoa'));
        return;
      }

      // Modo 1ª visita: cria o cartão fidelidade (com o cupom de 1ª visita)
      // antes do insert, pra o trigger do banco aplicar o desconto. Se a
      // pessoa já foi atendida antes, o banco não gera cupom e a tela de
      // confirmação mostra o valor real.
      if (descontoPrimeiraVisitaAtivo) {
        try {
          await supabase.rpc('fidelidade_entrar', {
            p_nome: (dadosAgendamento.nome || '').trim(),
            p_telefone: telefoneCompleto,
          });
        } catch { /* segue: o banco decide o preço final */ }
      }

      // Todos num insert só: ou o banco aceita todos, ou nenhum é gravado
      // (não fica metade da família marcada).
      const { data: novosAgendamentos, error } = await supabase
        .from('agendamentos')
        .insert(itens.map(item => ({
          cliente_id: clienteId,
          profissional_id: item.prof.uuid,
          servico_id: item.servico.uuid,
          data_hora: `${item.data}T${item.hora}:00`,
          status: 'CONFIRMADO',
          preco_final: item.precoBanco,
          observacoes: [
            item.nomeAtendido ? `Atendimento para: ${item.nomeAtendido}` : null,
            item.promo ? `Promoção aplicada: ${item.promo.nome}` : null,
            item.observacoes ? `Observação do cliente: ${item.observacoes}` : null,
          ].filter(Boolean).join(' | ') || null,
          token_verificacao: tokenVerificacao,
          // Idioma da tela: a confirmação por WhatsApp/e-mail sai nele
          idioma,
          // De onde veio (anúncio do Meta etc.) — vazio se não veio de link marcado
          ...dadosOrigemAnuncio(),
          vale_presente_codigo: item.vale?.codigo || null
        })))
        .select('*'); // '*' em vez da lista: não quebra se a migração do cartão fidelidade ainda não rodou

      // Recusas da trava do banco (trigger exigir_telefone_verificado):
      // comprovante vencido/inválido -> pede um código novo; cliente
      // bloqueado pela equipe -> avisa pra falar pelo WhatsApp.
      if (error?.message?.includes('TELEFONE_NAO_VERIFICADO')) {
        esquecerVerificacao();
        await enviarCodigoSms(telefoneCompleto);
        return;
      }
      const erroDoVale = erroValeDaMensagem(error?.message);
      if (erroDoVale) {
        alert('⚠️ ' + tv('erro_' + erroDoVale));
        if (erroDoVale !== 'VALE_EXPIRADO') {
          setValeAplicado(null);
          setCarrinho(carrinho.map(i => ({ ...i, vale: null })));
        }
        return;
      }
      if (error?.message?.includes('FORA_HORARIO_PROFISSIONAL')) {
        alert('⚠️ ' + t('alerta_fora_horario_profissional'));
        return;
      }
      if (error?.message?.includes('CLIENTE_BLOQUEADO')) {
        alert('⚠️ ' + t('alerta_cliente_bloqueado'));
        return;
      }
      // Limites por cadastro (contra robô/brincadeira) — ver migração
      // limite_agendamentos_publicos e limitar_agendamentos_sequenciais_anonimo.
      if (error?.message?.includes('LIMITE_AGENDAMENTOS_FUTUROS')) {
        alert('⚠️ ' + (itens.length > 1 ? tm('limite_cadastro') : t('alerta_limite_agendamentos_futuros')));
        return;
      }
      if (error?.message?.includes('LIMITE_AGENDAMENTOS_DIA') || error?.message?.includes('MUITOS_AGENDAMENTOS_SEGUIDOS')) {
        alert('⚠️ ' + t('alerta_limite_agendamentos_dia'));
        return;
      }
      // Alguém pegou o horário enquanto a pessoa escolhia.
      if (error?.message?.includes('HORARIO_OCUPADO') || error?.message?.includes('HORARIO_BLOQUEADO')) {
        const ocupados = await buscarHorariosOcupados();
        const tomados = itens.filter(item => {
          const novo = intervaloDoItem(item);
          return (ocupados?.[item.prof.uuid] || []).some(o => o.data === item.data && novo.inicioMin < o.fimMin && novo.fimMin > o.inicioMin);
        });
        alert('⚠️ ' + tm('ocupado') + '\n\n' + tomados.map(i => `• ${textoDataHoraItem(i)} (${i.prof.nome})`).join('\n'));
        return;
      }
      if (error) throw error;

      await buscarHorariosOcupados();

      const confirmados = itens.map(item => {
        const gravado = (novosAgendamentos || []).find(a => a.profissional_id === item.prof.uuid
          && String(a.data_hora).replace(' ', 'T').startsWith(`${item.data}T${item.hora}`));
        const preco = item.servico.preco;
        const precoGravado = gravado?.preco_final ?? item.precoBanco;
        // Guarda o id deste aparelho pra ele aparecer em "Meus Agendamentos"
        // sem precisar buscar por e-mail/telefone depois.
        if (gravado?.id) salvarIdAgendamentoLocal(gravado.id);
        return {
          id: gravado?.id,
          numero: Math.floor(Math.random() * 100000),
          profissional: item.prof.nome,
          servico: item.servico.nome,
          servicoExibicao: getNomeServico(item.servico, idioma),
          nomeAtendido: item.nomeAtendido,
          observacoes: gravado?.observacoes || null,
          dataStr: item.data,
          data: new Date(`${item.data}T00:00:00`).toLocaleDateString(localeAtual),
          hora: item.hora,
          horaFim: somarMinutos(item.hora, item.servico.duracaoMinutos),
          duracaoMinutos: item.servico.duracaoMinutos,
          precoOriginal: preco,
          precoFinal: precoGravado,
          desconto: Math.max(0, preco - precoGravado),
          descontoPrimeiraVisita: !!gravado?.desconto_primeira_visita,
          primeiraVisitaNaoAplicada: item.primeiraVisita
            && !gravado?.vale_presente_id
            && !gravado?.desconto_primeira_visita
            && precoGravado > precoPrimeiraVisita(preco),
          precoEspecialGrupo: gravado?.grupo_preco_id ? (precosEspeciais[item.servico.uuid]?.grupo || true) : null,
          comVale: !!gravado?.vale_presente_id,
          promocaoNome: item.promo ? item.promo.nome : null
        };
      });
      buscarAgendamentosDoDispositivo();

      setAgendamentoConfirmado({ ...confirmados[0], lista: confirmados });

      if (confirmados.some(c => c.descontoPrimeiraVisita)) desativarPrimeiraVisita();

      ultimoContatoRef.current = {
        nome: dadosAgendamento.nome,
        email: dadosAgendamento.email,
        telefone: dadosAgendamento.telefone,
        dataNascimento: dadosAgendamento.dataNascimento,
      };
      const usouVale = itens.some(i => i.vale);
      setCarrinho([]);
      setAvisoAdicionado(false);
      window.scrollTo(0, 0);

      setPresencaConfirmada(false);
      setModalAberto(false);
      voltarEtapaSmsParaForm();
      setDadosAgendamento({ nome: '', email: '', telefone: '', dataNascimento: '', profissional: '', hora: '', servico: '', data: '' });
      setObservacoesCliente('');
      setNomeAtendido('');
      setDiaHorarioSelecionado(null);
      if (usouVale) {
        setValeAplicado(null);
        try {
          const url = new URL(window.location.href);
          url.searchParams.delete('vale');
          window.history.replaceState(null, '', url.toString());
        } catch { /* ignora */ }
      }

    } catch (error) {
      alert('❌ ' + t('alerta_erro_agendar') + error.message);
    } finally {
      setCarregando(false);
    }
  };

  const handleConfirmarPresenca = async () => {
    if (!agendamentoConfirmado?.id) {
      setPresencaConfirmada(true);
      return;
    }
    try {
      const { error } = await supabase
        .from('agendamentos')
        .update({ presenca_confirmada: true })
        .in('id', agendamentoConfirmado.lista.filter(a => a.id && !a.cancelado).map(a => a.id));
      if (error) throw error;
      setPresencaConfirmada(true);
    } catch (error) {
      alert('❌ ' + t('alerta_erro_presenca') + error.message);
    }
  };

  const handleAdicionarAoCalendario = (lista = [agendamentoConfirmado]) => {
    const conteudo = gerarConteudoICS(lista.map(a => ({
      servico: a.servicoExibicao || a.servico,
      profissional: a.profissional,
      dataStr: a.dataStr,
      horaInicio: a.hora,
      horaFim: a.horaFim,
      lembreteMinutos,
    })));
    baixarArquivoICS(conteudo, `agendamento-kaizen-${agendamentoConfirmado.dataStr}.ics`);

    // O lembrete do calendário do celular só funciona se a pessoa realmente
    // abrir o arquivo baixado — muito navegador de Android só salva sem abrir
    // nada. Por isso, além do .ics, guarda a escolha no agendamento pra
    // também mandar um e-mail de lembrete confiável, direto do servidor.
    const ids = lista.map(a => a.id).filter(Boolean);
    if (ids.length > 0) {
      supabase
        .from('agendamentos')
        .update({ lembrete_minutos_antes: lembreteMinutos })
        .in('id', ids)
        .then(({ error }) => {
          if (error) console.error('Erro ao salvar preferência de lembrete:', error);
        });
    }
  };

  const handleEnviarListaEspera = async (e) => {
    e.preventDefault();
    if (!listaEsperaDados.nome || !listaEsperaDados.email) return;
    setEnviandoListaEspera(true);
    try {
      const { error } = await supabase.from('lista_espera').insert([{
        nome: listaEsperaDados.nome,
        email: listaEsperaDados.email,
        telefone: listaEsperaDados.telefone || null,
        servico: dadosAgendamento.servico || null,
        profissional: profissionalSelecionado?.nome || null,
        data_desejada: paraDataStr(dataSelecionada),
      }]);
      if (error) throw error;
      setListaEsperaEnviada(true);
    } catch (error) {
      alert('❌ ' + t('alerta_erro_lista_espera') + error.message);
    } finally {
      setEnviandoListaEspera(false);
    }
  };

  const handleAdicionarAvaliacao = (e) => {
    e.preventDefault();
    if (novaAvaliacao.nome && novaAvaliacao.texto) {
      const hoje = new Date().toISOString().split('T')[0];
      setAvaliacoes([...avaliacoes, {
        id: avaliacoes.length + 1,
        ...novaAvaliacao,
        data: hoje
      }]);
      setNovaAvaliacao({ nome: '', estrelas: 5, texto: '' });
      alert('✅ ' + t('alerta_avaliacao_enviada'));
    }
  };

  const renderizarEstrelas = (num) => {
    return '★'.repeat(num);
  };

  // Monta a grade do mês (semanas de domingo a sábado) para o calendário
  // visual, com células vazias (null) preenchendo os dias fora do mês.
  const gerarGradeMes = (mesRef) => {
    const ano = mesRef.getFullYear();
    const mes = mesRef.getMonth();
    const primeiroDia = new Date(ano, mes, 1);
    const ultimoDia = new Date(ano, mes + 1, 0);
    const dias = [];
    for (let i = 0; i < primeiroDia.getDay(); i++) dias.push(null);
    for (let d = 1; d <= ultimoDia.getDate(); d++) dias.push(new Date(ano, mes, d));
    while (dias.length % 7 !== 0) dias.push(null);
    return dias;
  };

  const irMesAnterior = () => {
    if (!podeVoltarMes) return;
    setMesCalendario(new Date(mesCalendario.getFullYear(), mesCalendario.getMonth() - 1, 1));
  };

  const irProximoMes = () => {
    if (!podeAvancarMes) return;
    setMesCalendario(new Date(mesCalendario.getFullYear(), mesCalendario.getMonth() + 1, 1));
  };

  // Preços dos horários da lista + o que está aberto no formulário.
  const itensAvaliados = modalAberto ? avaliarItens(itensParaConfirmar()) : [];
  const atualAvaliado = itensAvaliados.find(i => i.chave === 'atual') || null;

  if (agendamentoConfirmado?.lista?.length > 1) {
    const { lista } = agendamentoConfirmado;
    const ativos = lista.filter(a => !a.cancelado);
    const cancelarDaLista = async (item) => {
      const ok = await handleCancelarAgendamento({ id: item.id, observacoes: item.observacoes });
      if (ok) {
        setAgendamentoConfirmado(atual => atual && ({
          ...atual,
          lista: atual.lista.map(a => (a.id === item.id ? { ...a, cancelado: true } : a)),
        }));
      }
    };
    const botaoSecundario = { width: '100%', padding: '13px', background: 'transparent', color: '#d4af37', border: '1px solid #d4af37', borderRadius: '6px', fontWeight: 'bold', cursor: 'pointer', marginBottom: '12px' };
    return (
      <div style={{ background: '#1a1a1a', minHeight: '100vh', paddingBottom: '40px' }}>
        <div style={{ background: '#166534', padding: '18px 20px', textAlign: 'center' }}>
          <p style={{ color: '#fff', fontWeight: 'bold', fontSize: '17px', margin: 0 }}>✅ {tm('conf_titulo', { n: lista.length })}</p>
          <p style={{ color: '#d1fae5', fontSize: '13px', margin: '6px 0 0 0' }}>📩 {t('conf_enviado_whatsapp')}</p>
        </div>
        <div style={{ maxWidth: '480px', margin: '24px auto', padding: '0 20px' }}>
          {lista.map(item => {
            const minutosRestantes = item.id ? (dataHoraJstParaUtcMs(`${item.dataStr}T${item.hora}:00`) - Date.now()) / 60000 : 0;
            return (
              <div key={item.id || `${item.dataStr}-${item.hora}-${item.profissional}`} style={{ background: '#2d2d2d', border: `1px solid ${item.cancelado ? '#404040' : '#d4af37'}`, borderRadius: '12px', padding: '16px', marginBottom: '12px', opacity: item.cancelado ? 0.55 : 1 }}>
                <h2 style={{ color: '#d4af37', margin: '0 0 8px 0', fontSize: '17px' }}>
                  {item.servicoExibicao}{item.nomeAtendido ? ` · ${tm('para', { nome: item.nomeAtendido })}` : ''}
                </h2>
                <div style={{ color: '#e8e8e8', fontSize: '14px', lineHeight: '1.8' }}>
                  <p style={{ margin: 0 }}>💈 {item.profissional}</p>
                  <p style={{ margin: 0 }}>📅 <strong>{item.data}</strong> · 🕐 <strong>{item.hora} - {item.horaFim}</strong></p>
                  <p style={{ margin: 0 }}>
                    💰 {item.desconto > 0 && <span style={{ textDecoration: 'line-through', color: '#999', marginRight: '6px' }}>{formatarPreco(item.precoOriginal)}</span>}
                    <strong style={item.desconto > 0 ? { color: '#4ade80' } : undefined}>{formatarPreco(item.precoFinal)}</strong>
                  </p>
                </div>
                {item.comVale && <p style={{ color: '#4ade80', fontSize: '12px', margin: '6px 0 0', fontWeight: 'bold' }}>{tv('conf_vale')}</p>}
                {item.descontoPrimeiraVisita && <p style={{ color: '#4ade80', fontSize: '12px', margin: '6px 0 0', fontWeight: 'bold' }}>🎟️ {t('conf_desconto_primeira_visita')}</p>}
                {item.primeiraVisitaNaoAplicada && <p style={{ color: '#fbbf24', fontSize: '12px', margin: '6px 0 0', lineHeight: 1.5 }}>ℹ️ {t('pv_conf_nao_aplicado')}</p>}
                {item.cancelado ? (
                  <p style={{ color: '#f87171', fontSize: '13px', margin: '8px 0 0', fontWeight: 'bold' }}>{tm('conf_cancelado')}</p>
                ) : minutosRestantes >= LIMITE_CANCELAMENTO_MINUTOS && (
                  <button onClick={() => cancelarDaLista(item)} disabled={cancelandoId === item.id} style={{ marginTop: '10px', padding: '8px 12px', background: 'transparent', color: '#f87171', border: '1px solid #f87171', borderRadius: '6px', fontSize: '13px', cursor: cancelandoId === item.id ? 'wait' : 'pointer' }}>
                    🗑️ {t('conf_cancelar_agendamento')}
                  </button>
                )}
              </div>
            );
          })}
          {ativos.length > 0 && (
            <>
              <p style={{ color: '#e8e8e8', textAlign: 'right', margin: '0 0 16px', fontSize: '16px' }}>
                {tm('total')}: <strong style={{ color: '#d4af37' }}>{formatarPreco(ativos.reduce((soma, a) => soma + Number(a.precoFinal || 0), 0))}</strong>
              </p>
              <button onClick={() => handleAdicionarAoCalendario(ativos)} style={{ ...botaoSecundario, background: '#d4af37', color: '#1a1a1a' }}>📲 {tm('conf_calendario')}</button>
              <button onClick={handleConfirmarPresenca} disabled={presencaConfirmada} style={{ ...botaoSecundario, background: presencaConfirmada ? '#166534' : 'transparent', color: presencaConfirmada ? '#fff' : '#4ade80', border: '1px solid #4ade80', cursor: presencaConfirmada ? 'default' : 'pointer' }}>
                {presencaConfirmada ? `✓ ${t('conf_presenca_confirmada')}` : t('conf_confirmar_presenca')}
              </button>
            </>
          )}
          <button onClick={handleMarcarOutroHorario} style={botaoSecundario}>➕ {tm('marcar_outro')}</button>
          <button onClick={() => { setAgendamentoConfirmado(null); setAbaAtiva('servicos'); }} style={{ ...botaoSecundario, color: '#999', border: '1px solid #404040', fontWeight: 'normal' }}>
            {t('conf_voltar_site')}
          </button>
        </div>
      </div>
    );
  }

  if (agendamentoConfirmado) {
    const horariosDisponiveisLembrete = OPCOES_LEMBRETE;

    // Mesma regra de 2h usada em "Meus Agendamentos" — aqui já dá pra
    // cancelar (ou trocar de horário) direto na hora de confirmar, sem
    // precisar procurar depois (era a reclamação: difícil achar e cancelar).
    const minutosRestantesConfirmado = agendamentoConfirmado.id
      ? (dataHoraJstParaUtcMs(`${agendamentoConfirmado.dataStr}T${agendamentoConfirmado.hora}:00`) - Date.now()) / 60000
      : 0;
    const podeCancelarConfirmado = agendamentoConfirmado.id && minutosRestantesConfirmado >= LIMITE_CANCELAMENTO_MINUTOS;

    const handleCancelarConfirmado = async () => {
      const ok = await handleCancelarAgendamento({ id: agendamentoConfirmado.id, observacoes: null });
      if (ok) {
        setAgendamentoConfirmado(null);
        setAbaAtiva('servicos');
      }
    };

    const handleTrocarHorarioConfirmado = async () => {
      const nomeServico = agendamentoConfirmado.servico;
      const ok = await handleCancelarAgendamento({ id: agendamentoConfirmado.id, observacoes: null });
      if (ok) {
        setAgendamentoConfirmado(null);
        setDadosAgendamento({ nome: '', email: '', telefone: '', dataNascimento: '', profissional: '', hora: '', servico: nomeServico, data: '' });
        setDiaHorarioSelecionado(null);
        setDataSelecionada(new Date());
        setAbaAtiva('agendar');
      }
    };

    return (
      <div style={{ background: '#1a1a1a', minHeight: '100vh', paddingBottom: '40px' }}>
        <div style={{ background: '#166534', padding: '18px 20px', textAlign: 'center' }}>
          <p style={{ color: '#fff', fontWeight: 'bold', fontSize: '17px', margin: 0 }}>✅ {t('conf_titulo')}</p>
          <p style={{ color: '#d1fae5', fontSize: '13px', margin: '6px 0 0 0' }}>📩 {t('conf_enviado_whatsapp')}</p>
        </div>

        <div style={{ maxWidth: '480px', margin: '30px auto', padding: '0 20px' }}>
          <div style={{ background: '#2d2d2d', border: '2px solid #d4af37', borderRadius: '12px', padding: '25px', marginBottom: '20px' }}>
            <p style={{ color: '#999', fontSize: '12px', margin: '0 0 4px 0' }}>#{agendamentoConfirmado.numero} · {NOME_ESTABELECIMENTO}</p>
            <h2 style={{ color: '#d4af37', margin: '0 0 15px 0' }}>{agendamentoConfirmado.servicoExibicao || agendamentoConfirmado.servico}</h2>
            <div style={{ color: '#e8e8e8', fontSize: '15px', lineHeight: '1.9' }}>
              <p style={{ margin: 0 }}>💈 {t('conf_profissional')} <strong>{agendamentoConfirmado.profissional}</strong></p>
              <p style={{ margin: 0 }}>📅 {t('conf_data')} <strong>{agendamentoConfirmado.data}</strong></p>
              <p style={{ margin: 0 }}>🕐 {t('conf_horario')} <strong>{agendamentoConfirmado.hora} - {agendamentoConfirmado.horaFim} ({agendamentoConfirmado.duracaoMinutos} min)</strong></p>
              <p style={{ margin: 0 }}>
                💰 {t('conf_valor')}{' '}
                {agendamentoConfirmado.desconto > 0 && (
                  <span style={{ textDecoration: 'line-through', color: '#999', marginRight: '6px' }}>{formatarPreco(agendamentoConfirmado.precoOriginal)}</span>
                )}
                <strong style={agendamentoConfirmado.desconto > 0 ? { color: '#4ade80' } : undefined}>{formatarPreco(agendamentoConfirmado.precoFinal)}</strong>
                {agendamentoConfirmado.desconto > 0 && (
                  <span style={{ color: '#4ade80' }}> {t('conf_desconto_aplicado', { valor: formatarPreco(agendamentoConfirmado.desconto) })}</span>
                )}
              </p>
            </div>
            {agendamentoConfirmado.comVale && (
              <p style={{ color: '#4ade80', fontSize: '13px', marginTop: '15px', fontWeight: 'bold' }}>{tv('conf_vale')}</p>
            )}
            {agendamentoConfirmado.precoEspecialGrupo && !agendamentoConfirmado.descontoPrimeiraVisita && (
              <p style={{ color: '#d4af37', fontSize: '13px', marginTop: '15px', fontWeight: 'bold' }}>💎 {t('preco_especial_tag')}</p>
            )}
            {agendamentoConfirmado.descontoPrimeiraVisita && (
              <p style={{ color: '#4ade80', fontSize: '13px', marginTop: '15px', fontWeight: 'bold' }}>🎟️ {t('conf_desconto_primeira_visita')}</p>
            )}
            {agendamentoConfirmado.primeiraVisitaNaoAplicada && (
              <p style={{ color: '#fbbf24', fontSize: '13px', marginTop: '15px', lineHeight: 1.5 }}>ℹ️ {t('pv_conf_nao_aplicado')}</p>
            )}
            <p style={{ color: '#999', fontSize: '13px', marginTop: '15px' }}>
              ⭐ {t('conf_pontos_fidelidade')}{' '}
              <a href="/cartao" style={{ color: '#d4af37' }}>{t('fidelidade_cartao_botao')}</a>
            </p>
          </div>

          <div style={{ background: '#2d2d2d', border: '1px solid #404040', borderRadius: '12px', padding: '20px', marginBottom: '15px' }}>
            <h3 style={{ color: '#d4af37', marginTop: 0, fontSize: '16px' }}>⏰ {t('conf_criar_lembrete')}</h3>
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '12px' }}>
              {horariosDisponiveisLembrete.map(min => (
                <button
                  key={min}
                  onClick={() => setLembreteMinutos(min)}
                  style={{
                    padding: '8px 14px',
                    borderRadius: '20px',
                    border: '1px solid #d4af37',
                    background: lembreteMinutos === min ? '#d4af37' : 'transparent',
                    color: lembreteMinutos === min ? '#1a1a1a' : '#d4af37',
                    fontWeight: 'bold',
                    cursor: 'pointer',
                    fontSize: '13px'
                  }}
                >
                  {t('conf_min_antes', { min })}
                </button>
              ))}
            </div>
            <button onClick={() => handleAdicionarAoCalendario()} style={{ width: '100%', padding: '12px', background: '#d4af37', color: '#1a1a1a', border: 'none', borderRadius: '6px', fontWeight: 'bold', cursor: 'pointer', marginBottom: '10px' }}>
              📲 {t('conf_add_calendario')}
            </button>
            <a
              href={linkGoogleCalendar({
                servico: agendamentoConfirmado.servicoExibicao || agendamentoConfirmado.servico,
                profissional: agendamentoConfirmado.profissional,
                dataStr: agendamentoConfirmado.dataStr,
                horaInicio: agendamentoConfirmado.hora,
                horaFim: agendamentoConfirmado.horaFim,
              })}
              target="_blank"
              rel="noreferrer"
              style={{ display: 'block', textAlign: 'center', color: '#999', fontSize: '13px', textDecoration: 'underline' }}
            >
              {t('conf_google_agenda')}
            </a>
          </div>

          <button
            onClick={handleConfirmarPresenca}
            disabled={presencaConfirmada}
            style={{
              width: '100%',
              padding: '14px',
              background: presencaConfirmada ? '#166534' : 'transparent',
              color: presencaConfirmada ? '#fff' : '#4ade80',
              border: '1px solid #4ade80',
              borderRadius: '6px',
              fontWeight: 'bold',
              cursor: presencaConfirmada ? 'default' : 'pointer',
              marginBottom: '20px'
            }}
          >
            {presencaConfirmada ? `✓ ${t('conf_presenca_confirmada')}` : t('conf_confirmar_presenca')}
          </button>

          {podeCancelarConfirmado ? (
            <div style={{ display: 'flex', gap: '10px', marginBottom: '20px' }}>
              <button
                onClick={handleTrocarHorarioConfirmado}
                disabled={cancelandoId === agendamentoConfirmado.id}
                style={{ flex: 1, padding: '12px', background: 'transparent', color: '#d4af37', border: '1px solid #d4af37', borderRadius: '6px', fontWeight: 'bold', cursor: cancelandoId === agendamentoConfirmado.id ? 'wait' : 'pointer' }}
              >
                🔁 {t('conf_trocar_horario')}
              </button>
              <button
                onClick={handleCancelarConfirmado}
                disabled={cancelandoId === agendamentoConfirmado.id}
                aria-label={t('conf_cancelar_agendamento')}
                title={t('conf_cancelar_agendamento')}
                style={{ padding: '12px 16px', background: 'transparent', color: '#f87171', border: '1px solid #f87171', borderRadius: '6px', fontWeight: 'bold', cursor: cancelandoId === agendamentoConfirmado.id ? 'wait' : 'pointer' }}
              >
                🗑️
              </button>
            </div>
          ) : (
            <div style={{ background: 'rgba(249, 115, 22, 0.12)', border: '1px solid #f97316', borderRadius: '6px', padding: '12px', marginBottom: '20px' }}>
              <p style={{ margin: '0 0 8px', fontSize: '13px', color: '#f97316' }}>{t('meusAgendamentos_menosDe2h')}</p>
              <a
                href={`https://wa.me/${WHATSAPP_NUMERO}?text=${encodeURIComponent(t('contato_whatsapp_mensagem'))}`}
                target="_blank"
                rel="noreferrer"
                style={{ ...botaoContatoStyle, color: '#25D366', border: '1px solid #25D366', display: 'inline-flex' }}
              >
                <FaWhatsapp size={16} /> WhatsApp
              </a>
            </div>
          )}

          <button
            onClick={handleMarcarOutroHorario}
            style={{ width: '100%', padding: '13px', background: 'transparent', color: '#d4af37', border: '1px solid #d4af37', borderRadius: '6px', fontWeight: 'bold', cursor: 'pointer', marginBottom: '12px' }}
          >
            ➕ {tm('marcar_outro')}
          </button>
          <button
            onClick={() => { setAgendamentoConfirmado(null); setAbaAtiva('servicos'); }}
            style={{ width: '100%', padding: '12px', background: 'transparent', color: '#999', border: '1px solid #404040', borderRadius: '6px', cursor: 'pointer' }}
          >
            {t('conf_voltar_site')}
          </button>
        </div>
      </div>
    );
  }

  // Usados tanto na lista "deste aparelho" (sem precisar buscar nada)
  // quanto no resultado da busca por e-mail/telefone — mesmo cartão, mesma
  // regra de cancelamento (lixeira só aparece se ainda der no prazo de 2h).
  const rotuloStatusAgendamento = (status) => {
    if (status === 'REALIZADO') return t('meusAgendamentos_statusRealizado');
    if (status === 'CANCELADO') return t('meusAgendamentos_statusCancelado');
    if (status === 'NÃO_COMPARECEU') return t('meusAgendamentos_statusNaoCompareceu');
    if (status === 'CONFIRMADO') return t('meusAgendamentos_statusConfirmado');
    return t('meusAgendamentos_statusAgendado');
  };
  const corStatusAgendamento = (status) => {
    if (status === 'REALIZADO') return '#4ade80';
    if (status === 'CANCELADO') return '#f87171';
    if (status === 'NÃO_COMPARECEU') return '#fb923c';
    return '#d4af37';
  };
  const ativoAgendamento = (a) => a.futuro && a.status !== 'CANCELADO';

  const CardAgendamento = (a) => (
    <div
      key={a.id}
      style={{ background: '#2d2d2d', border: '1px solid #404040', borderRadius: '8px', padding: '16px' }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '8px' }}>
        <p style={{ margin: '0 0 4px', fontSize: '16px' }}>
          <strong style={{ color: '#d4af37' }}>{new Date(`${a.data}T00:00:00`).toLocaleDateString(localeAtual)}</strong>
          {' · '}
          <strong style={{ color: '#d4af37' }}>{a.hora}</strong>
        </p>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <span style={{ color: corStatusAgendamento(a.status), fontSize: '11px', fontWeight: 'bold', border: `1px solid ${corStatusAgendamento(a.status)}`, borderRadius: '4px', padding: '2px 8px', whiteSpace: 'nowrap' }}>
            {rotuloStatusAgendamento(a.status)}
          </span>
          {a.podeCancelar && (
            <button
              onClick={() => handleCancelarAgendamento(a)}
              disabled={cancelandoId === a.id}
              aria-label={t('meusAgendamentos_cancelar_botao')}
              title={t('meusAgendamentos_cancelar_botao')}
              style={{
                background: 'transparent',
                color: '#f87171',
                border: '1px solid #f87171',
                borderRadius: '4px',
                padding: '4px 8px',
                cursor: cancelandoId === a.id ? 'wait' : 'pointer',
                fontSize: '14px',
                lineHeight: 1
              }}
            >
              {cancelandoId === a.id ? '⏳' : '🗑️'}
            </button>
          )}
        </div>
      </div>
      <p style={{ margin: '0 0 4px', color: '#e8e8e8' }}>{a.servico} — {a.profissional}</p>

      {ativoAgendamento(a) && !a.podeCancelar && (
        <div style={{ marginTop: '10px', background: 'rgba(249, 115, 22, 0.12)', border: '1px solid #f97316', borderRadius: '6px', padding: '10px' }}>
          <p style={{ margin: '0 0 8px', fontSize: '13px', color: '#f97316' }}>{t('meusAgendamentos_menosDe2h')}</p>
          <a
            href={`https://wa.me/${WHATSAPP_NUMERO}?text=${encodeURIComponent(t('contato_whatsapp_mensagem'))}`}
            target="_blank"
            rel="noreferrer"
            style={{ ...botaoContatoStyle, color: '#25D366', border: '1px solid #25D366', display: 'inline-flex' }}
          >
            <FaWhatsapp size={16} /> WhatsApp
          </a>
        </div>
      )}
    </div>
  );

  return (
    <div style={{ background: '#1a1a1a', color: '#e8e8e8', minHeight: '100vh' }}>
      {popupPrimeiraVisita && pctPrimeiraVisita > 0 && (() => {
        const exemplo = (servicos.find(s => s.uuid === SERVICOS[0].uuid) || servicos[0]);
        return (
          <div
            onClick={fecharPopupPrimeiraVisita}
            style={{
              position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.8)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              zIndex: 2100, padding: '20px'
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              style={{
                background: 'linear-gradient(160deg, #2d2d2d 0%, #141414 100%)', border: '2px solid #d4af37',
                borderRadius: '16px', padding: '28px 22px 20px', maxWidth: '380px', width: '100%',
                textAlign: 'center', position: 'relative', boxShadow: '0 10px 40px rgba(212,175,55,0.25)'
              }}
            >
              <button
                onClick={fecharPopupPrimeiraVisita}
                aria-label="Fechar"
                style={{ position: 'absolute', top: '10px', right: '12px', background: 'transparent', border: 'none', color: '#999', fontSize: '20px', cursor: 'pointer', lineHeight: 1 }}
              >
                ✕
              </button>
              <p style={{ color: '#d4af37', fontSize: '11px', letterSpacing: '2px', fontWeight: 'bold', margin: '0 0 8px 0' }}>KAIZEN BARBER SHOP</p>
              <h3 style={{ color: '#fff', margin: '0 0 6px 0', fontSize: '21px' }}>👋 {t('pv_popup_titulo')}</h3>
              <div style={{ color: '#d4af37', fontSize: '56px', fontWeight: 900, lineHeight: 1.05, margin: '6px 0 2px' }}>{pctPrimeiraVisita}% OFF</div>
              <p style={{ color: '#e8e8e8', fontSize: '14px', margin: '0 0 16px 0', lineHeight: 1.4 }}>{t('pv_popup_sub')}</p>
              {exemplo && exemplo.preco > 0 && (
                <div style={{ background: 'rgba(0,0,0,0.35)', border: '1px solid #404040', borderRadius: '10px', padding: '12px', marginBottom: '16px' }}>
                  <p style={{ color: '#e8e8e8', margin: '0 0 4px 0', fontSize: '14px', fontWeight: 'bold' }}>✂️ {getNomeServico(exemplo, idioma)}</p>
                  <p style={{ margin: 0 }}>
                    <span style={{ textDecoration: 'line-through', color: '#999', fontSize: '16px', marginRight: '10px' }}>{formatarPreco(exemplo.preco)}</span>
                    <span style={{ color: '#4ade80', fontWeight: 'bold', fontSize: '26px' }}>{formatarPreco(precoPrimeiraVisita(exemplo.preco))}</span>
                  </p>
                </div>
              )}
              <button
                onClick={ativarPrimeiraVisita}
                style={{ width: '100%', background: '#d4af37', color: '#1a1a1a', border: 'none', padding: '14px 12px', borderRadius: '8px', fontWeight: 'bold', cursor: 'pointer', fontSize: '15px', lineHeight: 1.3 }}
              >
                {t('pv_popup_botao')}
              </button>
              <button
                onClick={fecharPopupPrimeiraVisita}
                style={{ width: '100%', background: 'transparent', color: '#999', border: 'none', padding: '10px', marginTop: '4px', cursor: 'pointer', fontSize: '13px', textDecoration: 'underline' }}
              >
                {t('pv_popup_ja_cliente')}
              </button>
              <p style={{ color: '#777', fontSize: '11px', margin: '6px 0 0 0' }}>{t('pv_regra')}</p>
            </div>
          </div>
        );
      })()}
      {promocaoPopup && !popupPrimeiraVisita && (
        <div
          onClick={() => setPromocaoPopup(null)}
          style={{
            position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.75)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            zIndex: 2000, padding: '20px'
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              background: '#2d2d2d', border: '2px solid #d4af37', borderRadius: '12px',
              padding: '26px', maxWidth: '380px', width: '100%', textAlign: 'center', position: 'relative'
            }}
          >
            <button
              onClick={() => setPromocaoPopup(null)}
              aria-label="Fechar"
              style={{
                position: 'absolute', top: '10px', right: '10px', background: 'transparent',
                border: 'none', color: '#999', fontSize: '20px', cursor: 'pointer', lineHeight: 1
              }}
            >
              ✕
            </button>
            <div style={{ fontSize: '38px', marginBottom: '8px' }}>🏷️</div>
            <h3 style={{ color: '#d4af37', margin: '0 0 10px 0' }}>{promocaoPopup.nome}</h3>
            <p style={{ color: '#e8e8e8', fontSize: '14px', margin: '0 0 18px 0', lineHeight: 1.5 }}>{promocaoPopup.descricao}</p>
            <button
              onClick={() => { setPromocaoPopup(null); setAbaAtiva('agendar'); }}
              style={{ width: '100%', background: '#d4af37', color: '#1a1a1a', border: 'none', padding: '12px', borderRadius: '6px', fontWeight: 'bold', cursor: 'pointer', fontSize: '14px' }}
            >
              {t('modal_promocao_agendarAgora')}
            </button>
          </div>
        </div>
      )}
      <header style={{ borderBottom: '3px solid #d4af37', position: 'relative' }}>
        <div style={{ position: 'relative' }}>
          <img
            src="/images/header_banner.jpg"
            alt="Kaizen Barber Shop"
            style={{ width: '100%', aspectRatio: '16 / 7', objectFit: 'cover', objectPosition: 'center 30%', display: 'block' }}
          />
          <img
            src="/images/logo.jpg"
            alt="Logo Kaizen Barber Shop"
            style={{
              position: 'absolute',
              left: '24px',
              bottom: '-40px',
              width: 'clamp(84px, 10vw, 140px)',
              height: 'clamp(84px, 10vw, 140px)',
              objectFit: 'cover',
              borderRadius: '50%',
              border: '3px solid #1a1a1a',
              boxShadow: '0 2px 10px rgba(0,0,0,0.5)',
              background: '#1a1a1a',
            }}
          />
        </div>
        <div style={{ padding: '20px', textAlign: 'center', paddingTop: '52px' }}>
          {/* Seletor de idioma fica aqui embaixo, e não sobre a foto — no
              iPhone, a área de cima da tela (câmera frontal / Dynamic
              Island) cobria os botões quando eles ficavam por cima da
              imagem, dificultando trocar de idioma. */}
          <div style={{ display: 'flex', justifyContent: 'center', gap: '6px', marginBottom: '14px', flexWrap: 'wrap' }}>
            {IDIOMAS.map((op) => (
              <button
                key={op.codigo}
                onClick={() => mudarIdioma(op.codigo)}
                style={{
                  padding: '5px 10px',
                  borderRadius: '20px',
                  border: '1px solid #d4af37',
                  background: idioma === op.codigo ? '#d4af37' : 'transparent',
                  color: idioma === op.codigo ? '#1a1a1a' : '#d4af37',
                  fontWeight: 'bold',
                  fontSize: '12px',
                  cursor: 'pointer',
                }}
              >
                {op.bandeira} {op.rotulo}
              </button>
            ))}
          </div>
          <h1 style={{ color: '#d4af37', fontSize: '32px', margin: '0' }}>Kaizen Barber Shop</h1>
          <p style={{ color: '#999', margin: '0' }}>{t('header_subtitulo')}</p>
        </div>
      </header>

      {/* Mostra o último agendamento feito neste aparelho em qualquer aba,
          assim que o app abre — sem precisar entrar em "Meus Agendamentos"
          nem digitar e-mail/telefone (Marco: clientes achavam complicado
          descobrir rápido o dia/hora que tinham marcado). */}
      {agendamentosLocalDispositivo.length > 0 && (() => {
        const ultimo = agendamentosLocalDispositivo[0];
        return (
          <div
            onClick={() => setAbaAtiva('meusAgendamentos')}
            role="button"
            tabIndex={0}
            style={{
              background: '#2d2d2d',
              borderBottom: '1px solid #d4af37',
              padding: '10px 20px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '10px',
              flexWrap: 'wrap',
              cursor: 'pointer',
              fontSize: '13px',
              textAlign: 'center',
            }}
          >
            <span>
              📅 {t('bannerUltimoAgendamento_texto', {
                data: new Date(`${ultimo.data}T00:00:00`).toLocaleDateString(localeAtual),
                hora: ultimo.hora,
              })}
            </span>
            <span style={{ color: corStatusAgendamento(ultimo.status), fontWeight: 'bold', border: `1px solid ${corStatusAgendamento(ultimo.status)}`, borderRadius: '4px', padding: '1px 8px', fontSize: '11px' }}>
              {rotuloStatusAgendamento(ultimo.status)}
            </span>
            <span style={{ color: '#d4af37', textDecoration: 'underline' }}>{t('bannerUltimoAgendamento_verDetalhes')}</span>
          </div>
        );
      })()}

      <nav style={{ display: 'flex', gap: '10px', padding: '20px', borderBottom: '1px solid #404040', overflowX: 'auto' }}>
        {[
          { id: 'servicos', label: `💈 ${t('nav_servicos')}` },
          { id: 'pacotes', label: `🎁 ${t('nav_pacotes')}` },
          { id: 'agendar', label: `📅 ${t('nav_agendar')}` },
          { id: 'meusAgendamentos', label: `📋 ${t('nav_meusAgendamentos')}` },
          { id: 'endereco', label: `📍 ${t('nav_endereco')}` },
          { id: 'profissionais', label: `👥 ${t('nav_profissionais')}` },
          { id: 'fidelidade', label: `🎁 ${t('nav_fidelidade')}` },
          { id: 'avaliacoes', label: `★ ${t('nav_avaliacoes')}` },
        ].map((aba) => (
          <button
            key={aba.id}
            onClick={() => setAbaAtiva(aba.id)}
            style={{
              padding: '10px 15px',
              background: abaAtiva === aba.id ? '#d4af37' : 'transparent',
              color: abaAtiva === aba.id ? '#1a1a1a' : '#d4af37',
              border: '1px solid #d4af37',
              borderRadius: '4px',
              cursor: 'pointer',
              fontWeight: 'bold',
              whiteSpace: 'nowrap'
            }}
          >
            {aba.label}
          </button>
        ))}
      </nav>

      <main style={{ padding: '30px', maxWidth: '1200px', margin: '0 auto' }}>

        {abaAtiva === 'servicos' && (
          <section id="kaizen-lista-servicos" style={{ scrollMarginTop: '10px' }}>
            <h2 style={{ color: '#d4af37', marginBottom: descontoPrimeiraVisitaAtivo ? '16px' : '30px' }}>💈 {t('servicos_titulo')}</h2>
            {descontoPrimeiraVisitaAtivo && (
          <div style={{ background: 'rgba(22, 101, 52, 0.35)', border: '1px solid #4ade80', borderRadius: '10px', padding: '12px 14px', marginBottom: '16px' }}>
            <p style={{ color: '#e8e8e8', margin: 0, fontSize: '14px', lineHeight: 1.5, fontWeight: 'bold' }}>{t('pv_banner', { pct: pctPrimeiraVisita })}</p>
            <p style={{ color: '#aaa', margin: '6px 0 0 0', fontSize: '12px' }}>
              {t('pv_regra')}{' '}
              <button type="button" onClick={desativarPrimeiraVisita} style={{ background: 'transparent', border: 'none', color: '#999', fontSize: '12px', cursor: 'pointer', textDecoration: 'underline', padding: 0 }}>{t('pv_banner_desativar')}</button>
            </p>
          </div>
            )}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              {servicos.map((servico, idx) => {
                const nomeServico = getNomeServico(servico, idioma);

                return (
                  <div
                    key={servico.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '16px',
                      border: '1px solid #d4af37',
                      borderRadius: '10px',
                      background: '#2d2d2d',
                      padding: '14px',
                      flexWrap: 'wrap'
                    }}
                  >
                    <img
                      src={servico.imagem}
                      alt={servico.nome}
                      style={{ width: '92px', height: '92px', objectFit: 'cover', borderRadius: '8px', flexShrink: 0 }}
                    />

                    <div style={{ flex: '1 1 220px', minWidth: 0 }}>
                      <h3 style={{ color: '#d4af37', margin: '0 0 6px 0', fontSize: '16px', letterSpacing: '0.3px' }}>
                        {idx + 1}. {nomeServico.toUpperCase()}
                      </h3>
                      <div style={{ display: 'flex', gap: '16px', alignItems: 'center', flexWrap: 'wrap' }}>
                        {descontoPrimeiraVisitaAtivo && servico.preco > 0 ? (
                          <span style={{ display: 'inline-flex', alignItems: 'baseline', gap: '8px', flexWrap: 'wrap' }}>
                            <span style={{ textDecoration: 'line-through', color: '#999', fontSize: '14px' }}>{formatarPreco(servico.preco)}</span>
                            <span style={{ color: '#4ade80', fontWeight: 'bold', fontSize: '20px' }}>{formatarPreco(precoPrimeiraVisita(servico.preco))}</span>
                            <span style={{ background: '#dc2626', color: '#fff', fontSize: '11px', fontWeight: 'bold', padding: '2px 6px', borderRadius: '4px', alignSelf: 'center' }}>{t('pv_badge', { pct: pctPrimeiraVisita })}</span>
                          </span>
                        ) : precosEspeciais[servico.uuid] && precosEspeciais[servico.uuid].preco < servico.preco ? (
                          <span>
                            <span style={{ textDecoration: 'line-through', color: '#999', marginRight: '6px', fontSize: '13px' }}>{formatarPreco(servico.preco)}</span>
                            <span style={{ color: '#d4af37', fontWeight: 'bold', fontSize: '16px' }}>💎 {formatarPreco(precosEspeciais[servico.uuid].preco)}</span>
                          </span>
                        ) : (
                          <span style={{ color: '#d4af37', fontWeight: 'bold', fontSize: '16px' }}>{formatarPreco(servico.preco)}</span>
                        )}
                        <span style={{ color: '#999', fontSize: '13px' }}>⏱️ {servico.duracao}</span>
                      </div>
                    </div>

                    <button
                      onClick={() => abrirAgendamentoParaServico(servico)}
                      style={{
                        background: '#2563eb',
                        color: '#fff',
                        border: 'none',
                        padding: '12px 22px',
                        borderRadius: '6px',
                        fontWeight: 'bold',
                        cursor: 'pointer',
                        flexShrink: 0
                      }}
                    >
                      {t('servicos_agendar')}
                    </button>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {abaAtiva === 'pacotes' && (
          <section>
            <h2 style={{ color: '#d4af37', marginBottom: '30px' }}>🎁 {t('pacotes_titulo')}</h2>
            {pacotes.length === 0 ? (
              <p style={{ color: '#999' }}>{t('pacotes_nenhum')}</p>
            ) : (
              <PacotesAssinatura
                pacotes={pacotes}
                idioma={idioma}
                whatsappNumero={WHATSAPP_NUMERO}
                onAssinaturas={setAssinaturasPacote}
              />
            )}
          </section>
        )}

        {abaAtiva === 'agendar' && valeAplicado && (
          <div style={{ background: 'rgba(212, 175, 55, 0.12)', border: '1px solid #d4af37', borderRadius: '10px', padding: '12px 14px', marginBottom: '12px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px' }}>
            <span style={{ color: '#d4af37', fontWeight: 'bold', fontSize: '14px' }}>{descricaoValeAplicado()} · {valeAplicado.codigo}</span>
            <button type="button" onClick={() => setValeAplicado(null)} style={{ background: 'transparent', border: 'none', color: '#999', fontSize: '12px', cursor: 'pointer', textDecoration: 'underline' }}>{tv('reserva_remover')}</button>
          </div>
        )}
        {abaAtiva === 'agendar' && descontoPrimeiraVisitaAtivo && !valeAplicado && (
          <div style={{ background: 'rgba(22, 101, 52, 0.35)', border: '1px solid #4ade80', borderRadius: '10px', padding: '12px 14px', marginBottom: '16px' }}>
            <p style={{ color: '#e8e8e8', margin: 0, fontSize: '14px', lineHeight: 1.5, fontWeight: 'bold' }}>{t('pv_banner', { pct: pctPrimeiraVisita })}</p>
            <p style={{ color: '#aaa', margin: '6px 0 0 0', fontSize: '12px' }}>
              {t('pv_regra')}{' '}
              <button type="button" onClick={desativarPrimeiraVisita} style={{ background: 'transparent', border: 'none', color: '#999', fontSize: '12px', cursor: 'pointer', textDecoration: 'underline', padding: 0 }}>{t('pv_banner_desativar')}</button>
            </p>
          </div>
        )}
        {abaAtiva === 'agendar' && (
          <section style={{
            backgroundImage: 'url(/images/agendar_bg.jpg)',
            backgroundSize: 'cover',
            backgroundPosition: 'center 30%',
            borderRadius: '12px',
            overflow: 'hidden',
            boxShadow: '0 0 30px rgba(212, 175, 55, 0.3)'
          }}>
            <div style={{
              background: 'rgba(26, 26, 26, 0.55)',
              padding: '30px'
            }}>
              <h2 ref={topoAgendarRef} style={{ color: '#d4af37', marginBottom: '20px', scrollMarginTop: '80px' }}>📅 {t('agendar_titulo')}</h2>

              {carrinho.length === 0 ? (
                <p style={{ maxWidth: '500px', margin: '0 auto 20px', color: '#e8e8e8', fontSize: '13px', lineHeight: 1.5, background: 'rgba(26, 26, 26, 0.75)', border: '1px solid #404040', borderRadius: '8px', padding: '10px 12px', boxSizing: 'border-box' }}>{tm('dica')}</p>
              ) : (
                <div style={{ maxWidth: '500px', margin: '0 auto 25px', background: 'rgba(26, 26, 26, 0.92)', border: '2px solid #d4af37', borderRadius: '10px', padding: '14px', boxSizing: 'border-box' }}>
                  {avisoAdicionado && <p style={{ margin: '0 0 10px', color: '#4ade80', fontWeight: 'bold', fontSize: '14px' }}>{tm('adicionado')}</p>}
                  <p style={{ margin: 0, color: '#d4af37', fontWeight: 'bold' }}>🗓️ {tm('lista_titulo', { n: carrinho.length })}</p>
                  {avaliarItens(carrinho).map(renderLinhaCarrinho)}
                  <p style={{ margin: '10px 0', color: '#fbbf24', fontSize: '12px' }}>{tm('nao_confirmado')}</p>
                  <button type="button" onClick={handleRevisarCarrinho} style={{ width: '100%', background: '#d4af37', color: '#1a1a1a', border: 'none', padding: '12px', borderRadius: '6px', fontWeight: 'bold', cursor: 'pointer', fontSize: '15px' }}>
                    ✅ {tm('revisar', { n: carrinho.length })}
                  </button>
                </div>
              )}

              <div style={{ maxWidth: '500px', margin: '0 auto 25px' }}>
                <label style={{ color: '#d4af37', fontWeight: 'bold', display: 'block', marginBottom: '8px' }}>{t('agendar_servico_label')}</label>
                <select
                  value={dadosAgendamento.servico}
                  onChange={(e) => { setDadosAgendamento({ ...dadosAgendamento, servico: e.target.value }); setDiaHorarioSelecionado(null); }}
                  style={{ width: '100%', padding: '10px', borderRadius: '4px', border: '1px solid #404040', background: '#1a1a1a', color: '#e8e8e8', boxSizing: 'border-box' }}
                >
                  <option value="">{t('agendar_servico_placeholder')}</option>
                  {servicos.map(s => (
                    <option key={s.id} value={s.nome}>
                      {getNomeServico(s, idioma)} ({s.duracao}){descontoPrimeiraVisitaAtivo && s.preco > 0 ? ` — ${formatarPreco(s.preco)} → ${formatarPreco(precoPrimeiraVisita(s.preco))}` : ''}
                    </option>
                  ))}
                </select>
              </div>

              {!dadosAgendamento.servico ? (
                <p style={{ textAlign: 'center', color: '#999', padding: '20px' }}>👆 {t('agendar_escolha_servico')}</p>
              ) : (
                <div style={{ maxWidth: '560px', margin: '0 auto' }}>

                  {/* Calendário do mês: navegação por mês (até 3 meses de
                      antecedência) com visualização completa dos dias da
                      semana e números, para o cliente decidir com calma. */}
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '14px' }}>
                    <button
                      onClick={irMesAnterior}
                      disabled={!podeVoltarMes}
                      aria-label={t('agendar_mes_anterior')}
                      style={{
                        width: '34px',
                        height: '34px',
                        borderRadius: '50%',
                        border: '1px solid #d4af37',
                        background: 'transparent',
                        color: podeVoltarMes ? '#d4af37' : '#555',
                        fontSize: '18px',
                        cursor: podeVoltarMes ? 'pointer' : 'not-allowed',
                        opacity: podeVoltarMes ? 1 : 0.4
                      }}
                    >
                      ‹
                    </button>
                    <p style={{ color: '#d4af37', fontWeight: 'bold', margin: 0, fontSize: '17px', textTransform: 'capitalize' }}>
                      {mesCalendario.toLocaleDateString(localeAtual, { month: 'long', year: 'numeric' })}
                    </p>
                    <button
                      onClick={irProximoMes}
                      disabled={!podeAvancarMes}
                      aria-label={t('agendar_proximo_mes')}
                      style={{
                        width: '34px',
                        height: '34px',
                        borderRadius: '50%',
                        border: '1px solid #d4af37',
                        background: 'transparent',
                        color: podeAvancarMes ? '#d4af37' : '#555',
                        fontSize: '18px',
                        cursor: podeAvancarMes ? 'pointer' : 'not-allowed',
                        opacity: podeAvancarMes ? 1 : 0.4
                      }}
                    >
                      ›
                    </button>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: '4px', marginBottom: '6px' }}>
                    {(DIAS_ABREV_POR_IDIOMA[idioma] || DIAS_ABREV_POR_IDIOMA[IDIOMA_PADRAO]).map(dia => (
                      <div key={dia} style={{ textAlign: 'center', fontSize: '11px', fontWeight: 'bold', color: '#999' }}>
                        {dia}
                      </div>
                    ))}
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: '5px', marginBottom: '20px' }}>
                    {gerarGradeMes(mesCalendario).map((data, idx) => {
                      if (!data) return <div key={`vazio-${idx}`} />;
                      // Fechado = nenhum profissional que faz o serviço atende
                      // nesse dia (horário individual de cada um, ou o do salão).
                      const fechado = profissionaisAptos.length > 0
                        ? !profissionaisAptos.some(p => getHorarioDoDia(data, horarioEstendido, horariosSemanais[p.uuid]).aberto)
                        : !HORARIO_SALAO[getDiaSemana(data)]?.aberto;
                      const foraDoIntervalo = data < hoje || data > limiteDataMax;
                      const desabilitado = fechado || foraDoIntervalo;
                      const selecionado = data.toDateString() === dataSelecionada.toDateString();
                      return (
                        <button
                          key={data.toISOString()}
                          disabled={desabilitado}
                          onClick={() => { setDataSelecionada(data); setListaEsperaAberta(false); setListaEsperaEnviada(false); }}
                          title={fechado ? t('endereco_fechado') : (foraDoIntervalo ? t('agendar_fora_periodo') : undefined)}
                          style={{
                            aspectRatio: '1',
                            width: '100%',
                            borderRadius: '8px',
                            border: selecionado ? '2px solid #d4af37' : '1px solid #404040',
                            background: selecionado ? '#d4af37' : 'rgba(45, 45, 45, 0.85)',
                            color: desabilitado ? '#666' : (selecionado ? '#1a1a1a' : '#e8e8e8'),
                            cursor: desabilitado ? 'not-allowed' : 'pointer',
                            opacity: desabilitado ? 0.45 : 1,
                            fontWeight: selecionado ? 'bold' : 'normal',
                            fontSize: '14px'
                          }}
                        >
                          {data.getDate()}
                        </button>
                      );
                    })}
                  </div>

                  {/* Seletor de profissional */}
                  <p style={{ color: '#d4af37', fontWeight: 'bold', marginBottom: '10px' }}>{t('agendar_profissional_label')}</p>
                  <div style={{ display: 'flex', gap: '18px', marginBottom: '25px', flexWrap: 'wrap' }}>
                    {profissionaisAptos.map((prof) => {
                      const selecionado = profissionalSelecionado?.id === prof.id;
                      return (
                        <button
                          key={prof.id}
                          onClick={() => { setProfissionalSelecionadoId(prof.id); setListaEsperaAberta(false); setListaEsperaEnviada(false); }}
                          style={{ background: 'none', border: 'none', cursor: 'pointer', textAlign: 'center', padding: 0 }}
                        >
                          <img
                            src={prof.imagem}
                            alt={prof.nome}
                            style={{
                              width: '64px',
                              height: '64px',
                              borderRadius: '50%',
                              objectFit: 'cover',
                              border: selecionado ? '3px solid #d4af37' : '3px solid transparent',
                              display: 'block',
                              margin: '0 auto 6px'
                            }}
                          />
                          <span style={{ fontSize: '12px', color: selecionado ? '#d4af37' : '#e8e8e8', fontWeight: selecionado ? 'bold' : 'normal' }}>
                            {prof.nome}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {/* Grade de horários, dividida em Manhã / Tarde */}
                  {(() => {
                    const horarios = getHorariosProfissional(profissionalSelecionado, dataSelecionada, duracaoSelecionada);
                    const limiteManha = paraMinutos((horariosAlmoco[profissionalSelecionado?.uuid] || HORARIO_ALMOCO).inicio);
                    const manha = horarios.filter(h => paraMinutos(h) < limiteManha);
                    const tarde = horarios.filter(h => paraMinutos(h) >= limiteManha);

                    if (horarios.length === 0) {
                      return (
                        <div style={{ background: 'rgba(45, 45, 45, 0.9)', border: '1px solid #404040', borderRadius: '8px', padding: '20px', textAlign: 'center' }}>
                          <p style={{ color: '#e8e8e8', marginBottom: '15px' }}>😕 {t('agendar_sem_horario', { prof: profissionalSelecionado?.nome || t('agendar_este_profissional') })}</p>
                          {!listaEsperaAberta && !listaEsperaEnviada && (
                            <button
                              onClick={() => setListaEsperaAberta(true)}
                              style={{ background: 'transparent', color: '#d4af37', border: '1px solid #d4af37', padding: '10px 20px', borderRadius: '4px', fontWeight: 'bold', cursor: 'pointer' }}
                            >
                              {t('agendar_lista_espera')}
                            </button>
                          )}
                          {listaEsperaEnviada && (
                            <p style={{ color: '#4ade80', fontWeight: 'bold', margin: 0 }}>✅ {t('agendar_anotado')}</p>
                          )}
                          {listaEsperaAberta && !listaEsperaEnviada && (
                            <form onSubmit={handleEnviarListaEspera} style={{ marginTop: '15px', textAlign: 'left' }}>
                              <input type="text" placeholder={t('agendar_le_nome')} value={listaEsperaDados.nome} onChange={(e) => setListaEsperaDados({ ...listaEsperaDados, nome: e.target.value })} style={{ width: '100%', padding: '10px', marginBottom: '10px', borderRadius: '4px', border: '1px solid #404040', background: '#1a1a1a', color: '#e8e8e8', boxSizing: 'border-box' }} required />
                              <input type="email" placeholder={t('agendar_le_email')} value={listaEsperaDados.email} onChange={(e) => setListaEsperaDados({ ...listaEsperaDados, email: e.target.value })} style={{ width: '100%', padding: '10px', marginBottom: '10px', borderRadius: '4px', border: '1px solid #404040', background: '#1a1a1a', color: '#e8e8e8', boxSizing: 'border-box' }} required />
                              <input type="tel" placeholder={t('agendar_le_telefone')} value={listaEsperaDados.telefone} onChange={(e) => setListaEsperaDados({ ...listaEsperaDados, telefone: e.target.value })} style={{ width: '100%', padding: '10px', marginBottom: '15px', borderRadius: '4px', border: '1px solid #404040', background: '#1a1a1a', color: '#e8e8e8', boxSizing: 'border-box' }} />
                              <button type="submit" disabled={enviandoListaEspera} style={{ width: '100%', padding: '10px', background: '#d4af37', color: '#1a1a1a', border: 'none', borderRadius: '4px', fontWeight: 'bold', cursor: 'pointer' }}>
                                {enviandoListaEspera ? `⏳ ${t('agendar_le_enviando')}` : t('agendar_le_enviar')}
                              </button>
                            </form>
                          )}
                        </div>
                      );
                    }

                    return (
                      <>
                        {manha.length > 0 && (
                          <div style={{ marginBottom: '20px' }}>
                            <p style={{ color: '#d4af37', fontWeight: 'bold', marginBottom: '10px' }}>☀️ {t('agendar_manha', { n: manha.length })}</p>
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                              {manha.map(h => (
                                <button
                                  key={h}
                                  onClick={() => handleSelecionarHorario(h)}
                                  style={{ background: '#4ade80', color: '#1a1a1a', border: 'none', borderRadius: '999px', padding: '9px 18px', fontSize: '14px', fontWeight: 'bold', cursor: 'pointer' }}
                                >
                                  {h}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                        {tarde.length > 0 && (
                          <div>
                            <p style={{ color: '#d4af37', fontWeight: 'bold', marginBottom: '10px' }}>🌆 {t('agendar_tarde', { n: tarde.length })}</p>
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                              {tarde.map(h => (
                                <button
                                  key={h}
                                  onClick={() => handleSelecionarHorario(h)}
                                  style={{ background: '#4ade80', color: '#1a1a1a', border: 'none', borderRadius: '999px', padding: '9px 18px', fontSize: '14px', fontWeight: 'bold', cursor: 'pointer' }}
                                >
                                  {h}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                      </>
                    );
                  })()}
                </div>
              )}
            </div>
          </section>
        )}

        {abaAtiva === 'meusAgendamentos' && (
          <section>
            <h2 style={{ color: '#d4af37' }}>📋 {t('meusAgendamentos_titulo')}</h2>

            {agendamentosLocalDispositivo.length > 0 && (
              <div style={{ maxWidth: '600px', marginBottom: '26px' }}>
                <h3 style={{ color: '#d4af37', fontSize: '15px', marginBottom: '4px' }}>📱 {t('meusAgendamentos_desteAparelho')}</h3>
                <p style={{ color: '#999', fontSize: '12px', margin: '0 0 10px' }}>{t('meusAgendamentos_desteAparelhoAviso')}</p>
                {carregandoLocais ? (
                  <p style={{ color: '#999', fontSize: '13px' }}>{t('meusAgendamentos_carregandoLocais')}</p>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                    {agendamentosLocalDispositivo.map(CardAgendamento)}
                  </div>
                )}
              </div>
            )}

            <div style={{ background: '#2d2d2d', border: '1px solid #d4af37', borderRadius: '8px', padding: '20px', maxWidth: '600px', marginBottom: '20px' }}>
              <p style={{ color: '#999', fontSize: '12px', margin: '0 0 10px' }}>{t('meusAgendamentos_identificacaoAviso')}</p>
              <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                <input
                  type="email"
                  placeholder={t('fidelidade_email_placeholder')}
                  value={emailConsultaAgendamentos}
                  onChange={(e) => setEmailConsultaAgendamentos(e.target.value)}
                  style={{ flex: 1, minWidth: '200px', padding: '10px', borderRadius: '4px', border: '1px solid #404040', background: '#1a1a1a', color: '#e8e8e8', boxSizing: 'border-box' }}
                />
                <input
                  type="tel"
                  placeholder={t('fidelidade_telefone_placeholder')}
                  value={telefoneConsultaAgendamentos}
                  onChange={(e) => setTelefoneConsultaAgendamentos(e.target.value)}
                  style={{ flex: 1, minWidth: '200px', padding: '10px', borderRadius: '4px', border: '1px solid #404040', background: '#1a1a1a', color: '#e8e8e8', boxSizing: 'border-box' }}
                />
                <button
                  onClick={async () => { await buscarAgendamentosCliente(emailConsultaAgendamentos, telefoneConsultaAgendamentos); setConsultaAgendamentosFeita(true); }}
                  disabled={telefoneConsultaAgendamentos.replace(/\D/g, '').length < 8 || consultandoAgendamentos}
                  style={{ background: '#d4af37', color: '#1a1a1a', border: 'none', padding: '10px 20px', borderRadius: '4px', fontWeight: 'bold', cursor: consultandoAgendamentos ? 'wait' : 'pointer' }}
                >
                  {consultandoAgendamentos ? '⏳' : t('fidelidade_consultar_botao')}
                </button>
              </div>
            </div>

            {consultaAgendamentosFeita && !consultandoAgendamentos && (
              agendamentosDoCliente.length === 0 ? (
                <p style={{ color: '#999', maxWidth: '600px' }}>{t('meusAgendamentos_nenhum')}</p>
              ) : (() => {
                const avisoSomenteLeitura = !identificacaoAgendamentosVerificada ? (
                  <p style={{ color: '#d4af37', fontSize: '12px', maxWidth: '600px', marginBottom: '14px' }}>
                    ℹ️ {t('meusAgendamentos_somenteLeituraAviso')}
                  </p>
                ) : null;
                const proximos = agendamentosDoCliente.filter(ativoAgendamento).sort((a, b) => `${a.data}${a.hora}`.localeCompare(`${b.data}${b.hora}`));
                const historico = agendamentosDoCliente.filter(a => !ativoAgendamento(a));

                return (
                  <div style={{ maxWidth: '600px' }}>
                    {avisoSomenteLeitura}
                    {proximos.length > 0 && (
                      <div style={{ marginBottom: '26px' }}>
                        <h3 style={{ color: '#d4af37', fontSize: '15px', marginBottom: '10px' }}>{t('meusAgendamentos_proximos')}</h3>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                          {proximos.map(CardAgendamento)}
                        </div>
                      </div>
                    )}
                    <div>
                      <h3 style={{ color: '#d4af37', fontSize: '15px', marginBottom: '10px' }}>{t('meusAgendamentos_historico')}</h3>
                      {historico.length === 0 ? (
                        <p style={{ color: '#999', fontSize: '13px' }}>{t('meusAgendamentos_semHistorico')}</p>
                      ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                          {historico.map(CardAgendamento)}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })()
            )}
          </section>
        )}

        {abaAtiva === 'endereco' && (
          <section>
            <h2 style={{ color: '#d4af37' }}>📍 {t('endereco_titulo')}</h2>
            <div style={{ maxWidth: '600px' }}>
              <div style={{ background: '#2d2d2d', border: '1px solid #d4af37', borderRadius: '8px', padding: '20px', marginBottom: '20px', boxShadow: '0 4px 14px rgba(0,0,0,0.35)' }}>
                <h3 style={{ color: '#d4af37', marginTop: 0, marginBottom: '12px' }}>Kaizen Barber Shop</h3>
                <p style={{ margin: '0 0 12px 0', lineHeight: '1.6' }}>Aichi-Ken Anjo-Shi<br />Hamatomi-Cho 4-17<br />San City Oomy 302</p>
                <p style={{ margin: '0 0 16px 0', lineHeight: '1.6', color: '#e8e8e8' }}>{ENDERECO_JAPONES}</p>
                <p style={{ margin: '0 0 16px 0', lineHeight: '1.5', color: '#d4af37', fontSize: '14px' }}>📌 {t('endereco_referencia')}</p>
                <p style={{ margin: '0 0 8px 0', color: '#999', fontSize: '12px' }}>{t('contato_titulo')}</p>
                <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                  <a
                    href={GOOGLE_MAPS_URL}
                    target="_blank"
                    rel="noreferrer"
                    style={botaoContatoStyle}
                  >
                    🗺️ {t('endereco_ver_mapa')}
                  </a>
                  <a
                    href={`https://wa.me/${WHATSAPP_NUMERO}?text=${encodeURIComponent(t('contato_whatsapp_mensagem'))}`}
                    target="_blank"
                    rel="noreferrer"
                    style={{ ...botaoContatoStyle, color: '#25D366', border: '1px solid #25D366' }}
                  >
                    <FaWhatsapp size={16} /> WhatsApp
                  </a>
                  <a
                    href={`https://instagram.com/${INSTAGRAM_USUARIO}`}
                    target="_blank"
                    rel="noreferrer"
                    style={{ ...botaoContatoStyle, color: '#E4405F', border: '1px solid #E4405F' }}
                  >
                    <FaInstagram size={16} /> Instagram
                  </a>
                  <a
                    href={`https://www.tiktok.com/@${TIKTOK_USUARIO}`}
                    target="_blank"
                    rel="noreferrer"
                    style={{ ...botaoContatoStyle, color: '#e8e8e8', border: '1px solid #e8e8e8' }}
                  >
                    <FaTiktok size={16} /> TikTok
                  </a>
                </div>
              </div>

              <div style={{ background: '#2d2d2d', border: '1px solid #d4af37', borderRadius: '8px', padding: '20px', marginBottom: '20px', boxShadow: '0 4px 14px rgba(0,0,0,0.35)' }}>
                <h3 style={{ color: '#d4af37', marginTop: 0, marginBottom: '16px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                  🕒 {t('endereco_horario_titulo')}
                </h3>
                <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                  <tbody>
                    {ORDEM_DIAS_SEMANA.map((dia) => {
                      const h = HORARIO_SALAO[dia];
                      const ehHoje = dia === getDiaSemana(new Date());
                      const nomesDias = DIAS_NOMES_POR_IDIOMA[idioma] || DIAS_NOMES_POR_IDIOMA[IDIOMA_PADRAO];
                      return (
                        <tr
                          key={dia}
                          style={{
                            borderBottom: '1px solid #404040',
                            background: ehHoje ? 'rgba(212, 175, 55, 0.14)' : 'transparent',
                          }}
                        >
                          <td style={{ padding: '10px 8px', color: ehHoje ? '#d4af37' : '#e8e8e8', fontWeight: ehHoje ? 'bold' : 'normal' }}>
                            {ehHoje && '▶ '}{nomesDias[dia]}
                          </td>
                          <td style={{ padding: '10px 8px', textAlign: 'right', fontWeight: ehHoje ? 'bold' : 'normal' }}>
                            {h.aberto ? (
                              <span style={{ color: '#4ade80' }}>{h.abertura} - {h.fechamento}</span>
                            ) : (
                              <span style={{ color: '#f87171' }}>{t('endereco_fechado')}</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {(() => {
                  // Profissionais com horário próprio em algum dia da semana.
                  const abrev = DIAS_ABREV_POR_IDIOMA[idioma] || DIAS_ABREV_POR_IDIOMA[IDIOMA_PADRAO];
                  const linhas = profissionais
                    .map(p => {
                      const dias = horariosSemanais[p.uuid] || {};
                      const partes = [1, 2, 3, 4, 5, 6, 0]
                        .filter(d => dias[d])
                        .map(d => `${abrev[d]} ${dias[d].aberto ? `${dias[d].abertura}-${dias[d].fechamento}` : t('endereco_fechado')}`);
                      return partes.length ? `${p.nome.split(' ')[0]}: ${partes.join(', ')}` : null;
                    })
                    .filter(Boolean);
                  if (!linhas.length) return null;
                  return (
                    <p style={{ fontSize: '13px', color: '#e8e8e8', marginTop: '14px', marginBottom: 0 }}>
                      💈 {t('endereco_horario_individual')}<br />
                      {linhas.map(l => <span key={l} style={{ display: 'block', color: '#d4af37' }}>{l}</span>)}
                    </p>
                  );
                })()}
                <p style={{ fontSize: '13px', color: '#999', marginTop: '14px', marginBottom: 0 }}>
                  ☕ {(() => {
                    // Almoço é por profissional: se todos almoçam no mesmo
                    // horário mostra um só; senão, lista cada um.
                    const almocos = profissionais.map(p => ({ nome: p.nome.split(' ')[0], ...(horariosAlmoco[p.uuid] || HORARIO_ALMOCO) }));
                    const unicos = new Set(almocos.map(a => `${a.inicio}-${a.fim}`));
                    if (unicos.size <= 1) {
                      const a = almocos[0] || HORARIO_ALMOCO;
                      return t('endereco_almoco', { inicio: a.inicio, fim: a.fim });
                    }
                    return t('endereco_almoco_por_profissional', { lista: almocos.map(a => `${a.nome} ${a.inicio}-${a.fim}`).join(' · ') });
                  })()}
                </p>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '15px' }}>
                <img src="/images/fachada.jpg" alt={t('endereco_fachada')} style={{ width: '100%', height: '200px', objectFit: 'cover', borderRadius: '8px' }} />
                <img src="/images/interior.jpg" alt={t('endereco_interior')} style={{ width: '100%', height: '200px', objectFit: 'cover', borderRadius: '8px' }} />
                <img src="/images/detalhes.jpg" alt={t('endereco_detalhes')} style={{ width: '100%', height: '200px', objectFit: 'cover', borderRadius: '8px' }} />
                <img src="/images/ambiente.jpg" alt={t('endereco_ambiente')} style={{ width: '100%', height: '200px', objectFit: 'cover', borderRadius: '8px' }} />
              </div>
            </div>
          </section>
        )}

        {abaAtiva === 'profissionais' && (
          <section>
            <h2 style={{ color: '#d4af37', marginBottom: '30px' }}>👥 {t('profissionais_titulo')}</h2>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '20px' }}>
              {profissionais.map((prof) => (
                <div key={prof.id} style={{ border: '1px solid #d4af37', borderRadius: '8px', overflow: 'hidden', background: '#2d2d2d' }}>
                  <img src={prof.imagem} alt={prof.nome} style={{ width: '100%', aspectRatio: '2 / 3', objectFit: 'cover', objectPosition: 'center top' }} />
                  <div style={{ padding: '15px' }}>
                    <h3 style={{ color: '#d4af37' }}>{prof.nome}</h3>
                    <p style={{ color: '#999', fontSize: '14px' }}>{getEspecialidadeProf(prof)}</p>
                    {prof.email && (
                      <p style={{ marginTop: '10px', fontSize: '13px' }}>
                        <span style={{ color: '#666' }}>✉️ {t('profissionais_contato')}: </span>
                        <a href={`mailto:${prof.email}`} style={{ color: '#d4af37', textDecoration: 'none' }}>
                          {prof.email}
                        </a>
                      </p>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {abaAtiva === 'fidelidade' && (
          <section>
            <h2 style={{ color: '#d4af37' }}>🎁 {t('fidelidade_titulo')}</h2>
            <div style={{ background: 'linear-gradient(160deg, #1f1f1f 0%, #0d0d0d 100%)', border: '1.5px solid #d4af37', borderRadius: '16px', padding: '24px', maxWidth: '600px' }}>
              <h3 style={{ color: '#d4af37', marginTop: 0, fontSize: '22px' }}>{t('fidelidade_cartao_titulo')}</h3>
              <p style={{ color: '#e8e8e8', lineHeight: '1.7' }}>✂️ {t('fidelidade_regra1')}</p>
              <p style={{ color: '#e8e8e8', lineHeight: '1.7' }}>🎁 {t('fidelidade_regra2')}</p>
              <p style={{ color: '#e8e8e8', lineHeight: '1.7' }}>🎟️ {t('fidelidade_cartao_texto')}</p>
              <a href="/cartao" style={{ display: 'inline-block', marginTop: '10px', background: '#d4af37', color: '#1a1a1a', padding: '14px 22px', borderRadius: '10px', fontWeight: 'bold', textDecoration: 'none' }}>
                {t('fidelidade_cartao_botao')} →
              </a>
            </div>
          </section>
        )}

        {abaAtiva === 'assinatura' && (
          <section>
            <h2 style={{ color: '#d4af37' }}>💳 {t('assinatura_titulo')}</h2>

            <div style={{ background: '#2d2d2d', border: '1px solid #d4af37', borderRadius: '8px', padding: '20px', maxWidth: '600px', marginBottom: '20px' }}>
              <p style={{ color: '#999', fontSize: '12px', margin: '0 0 10px' }}>{t('assinatura_identificacaoAviso')}</p>
              <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                <input
                  type="email"
                  placeholder={t('fidelidade_email_placeholder')}
                  value={emailConsultaAssinatura}
                  onChange={(e) => setEmailConsultaAssinatura(e.target.value)}
                  style={{ flex: 1, minWidth: '200px', padding: '10px', borderRadius: '4px', border: '1px solid #404040', background: '#1a1a1a', color: '#e8e8e8', boxSizing: 'border-box' }}
                />
                <input
                  type="tel"
                  placeholder={t('fidelidade_telefone_placeholder')}
                  value={telefoneConsultaAssinatura}
                  onChange={(e) => setTelefoneConsultaAssinatura(e.target.value)}
                  style={{ flex: 1, minWidth: '200px', padding: '10px', borderRadius: '4px', border: '1px solid #404040', background: '#1a1a1a', color: '#e8e8e8', boxSizing: 'border-box' }}
                />
                <button
                  onClick={async () => { await buscarAssinaturaCliente(emailConsultaAssinatura, telefoneConsultaAssinatura); setConsultaAssinaturaFeita(true); }}
                  disabled={!emailConsultaAssinatura.includes('@') || telefoneConsultaAssinatura.replace(/\D/g, '').length < 8 || consultandoAssinatura}
                  style={{ background: '#d4af37', color: '#1a1a1a', border: 'none', padding: '10px 20px', borderRadius: '4px', fontWeight: 'bold', cursor: consultandoAssinatura ? 'wait' : 'pointer' }}
                >
                  {consultandoAssinatura ? '⏳' : t('fidelidade_consultar_botao')}
                </button>
              </div>
            </div>

            {consultaAssinaturaFeita && !consultandoAssinatura && !clienteAssinaturaId && (
              <p style={{ color: '#f87171', maxWidth: '600px' }}>{t('assinatura_clienteNaoEncontrado')}</p>
            )}

            {clienteAssinaturaId && assinaturaAtual && assinaturaAtual.status !== 'cancelada' && (
              <div style={{ background: '#2d2d2d', border: '1px solid #4ade80', borderRadius: '8px', padding: '20px', maxWidth: '600px', marginBottom: '26px' }}>
                <h3 style={{ color: '#4ade80', marginTop: 0 }}>{t('assinatura_suaAssinatura')}</h3>
                <p>{t('assinatura_planoAtual')} <strong style={{ color: '#d4af37' }}>{assinaturaAtual.planos_assinatura?.nome}</strong></p>
                <p>{t('assinatura_statusLabel')} <strong>{t(`assinatura_status_${assinaturaAtual.status}`)}</strong></p>
                {assinaturaAtual.proxima_cobranca && (
                  <p>{t('assinatura_proximaCobranca')} {new Date(`${assinaturaAtual.proxima_cobranca}T00:00:00`).toLocaleDateString(localeAtual)}</p>
                )}
                <button
                  onClick={handleCancelarAssinatura}
                  disabled={cancelandoAssinatura}
                  style={{ background: 'transparent', border: '1px solid #f87171', color: '#f87171', padding: '10px 18px', borderRadius: '4px', fontWeight: 'bold', cursor: cancelandoAssinatura ? 'wait' : 'pointer', marginTop: '10px' }}
                >
                  {cancelandoAssinatura ? '⏳' : t('assinatura_cancelarBotao')}
                </button>
              </div>
            )}

            <div style={{ maxWidth: '600px' }}>
              <h3 style={{ color: '#d4af37', fontSize: '15px', marginBottom: '4px' }}>{t('assinatura_planosDisponiveis')}</h3>
              {!clienteAssinaturaId && (
                <p style={{ color: '#999', fontSize: '12px', margin: '0 0 12px' }}>{t('assinatura_identifiqueSePrimeiro')}</p>
              )}
              {planosAssinatura.length === 0 ? (
                <p style={{ color: '#999' }}>{t('assinatura_semPlanos')}</p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                  {planosAssinatura.map(plano => {
                    const nomesServicos = plano.servicoIds.map(id => servicos.find(s => s.id === id)?.nome).filter(Boolean).join(', ');
                    const podeAssinar = !!clienteAssinaturaId && (!assinaturaAtual || assinaturaAtual.status === 'cancelada');
                    return (
                      <div key={plano.id} style={{ background: '#2d2d2d', border: '1px solid #d4af37', borderRadius: '8px', padding: '18px' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '10px', flexWrap: 'wrap' }}>
                          <div>
                            <strong style={{ color: '#e8e8e8', fontSize: '16px' }}>{plano.nome}</strong>
                            {plano.descricao && <p style={{ color: '#999', fontSize: '13px', margin: '6px 0 0' }}>{plano.descricao}</p>}
                            <p style={{ color: '#999', fontSize: '12px', margin: '6px 0 0' }}>{t('assinatura_servicosInclusos')}: {nomesServicos || '-'}</p>
                          </div>
                          <strong style={{ color: '#d4af37', fontSize: '18px', whiteSpace: 'nowrap' }}>¥{plano.preco.toLocaleString('ja-JP')}{t('assinatura_porMes')}</strong>
                        </div>
                        <button
                          onClick={() => handleAssinarPlano(plano.id)}
                          disabled={!podeAssinar || assinandoPlanoId === plano.id}
                          style={{
                            marginTop: '14px', width: '100%', padding: '12px',
                            background: podeAssinar ? '#d4af37' : '#404040',
                            color: podeAssinar ? '#1a1a1a' : '#777',
                            border: 'none', borderRadius: '6px', fontWeight: 'bold',
                            cursor: !podeAssinar ? 'not-allowed' : (assinandoPlanoId === plano.id ? 'wait' : 'pointer')
                          }}
                        >
                          {assinandoPlanoId === plano.id ? '⏳' : t('assinatura_assinarBotao')}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </section>
        )}

        {abaAtiva === 'avaliacoes' && (
          <section>
            <h2 style={{ color: '#d4af37' }}>★ {t('avaliacoes_titulo')}</h2>
            <div style={{ background: '#2d2d2d', border: '1px solid #d4af37', borderRadius: '8px', padding: '20px', marginBottom: '30px', maxWidth: '600px' }}>
              <h3 style={{ color: '#d4af37' }}>{t('avaliacoes_deixe')}</h3>
              <form onSubmit={handleAdicionarAvaliacao}>
                <input type="text" placeholder={t('avaliacoes_nome_placeholder')} value={novaAvaliacao.nome} onChange={(e) => setNovaAvaliacao({...novaAvaliacao, nome: e.target.value})} style={{ width: '100%', padding: '10px', marginBottom: '10px', borderRadius: '4px', border: '1px solid #404040', background: '#1a1a1a', color: '#e8e8e8', boxSizing: 'border-box' }} required />
                <textarea placeholder={t('avaliacoes_texto_placeholder')} value={novaAvaliacao.texto} onChange={(e) => setNovaAvaliacao({...novaAvaliacao, texto: e.target.value})} style={{ width: '100%', padding: '10px', marginBottom: '10px', borderRadius: '4px', border: '1px solid #404040', background: '#1a1a1a', color: '#e8e8e8', boxSizing: 'border-box', minHeight: '80px' }} required />
                <button type="submit" style={{ background: '#d4af37', color: '#1a1a1a', border: 'none', padding: '10px 20px', borderRadius: '4px', fontWeight: 'bold', cursor: 'pointer', width: '100%' }}>{t('avaliacoes_enviar')}</button>
              </form>
            </div>
            {avaliacoes.map((av) => (
              <div key={av.id} style={{ border: '1px solid #404040', borderRadius: '6px', padding: '15px', marginBottom: '15px', background: '#2d2d2d' }}>
                <h4 style={{ color: '#e8e8e8', margin: '0' }}>{av.nome}</h4>
                <span style={{ color: '#d4af37' }}>{renderizarEstrelas(av.estrelas)}</span>
                <p style={{ color: '#e8e8e8' }}>{av.texto}</p>
              </div>
            ))}
          </section>
        )}
      </main>

      <footer style={{ borderTop: '1px solid #404040', padding: '20px', textAlign: 'center', color: '#999' }}>
        <div style={{ display: 'flex', gap: '10px', justifyContent: 'center', flexWrap: 'wrap', marginBottom: '14px' }}>
          <a
            href={`https://wa.me/${WHATSAPP_NUMERO}?text=${encodeURIComponent(t('contato_whatsapp_mensagem'))}`}
            target="_blank"
            rel="noreferrer"
            style={{ ...botaoContatoStyle, color: '#25D366', border: '1px solid #25D366' }}
          >
            <FaWhatsapp size={16} /> WhatsApp
          </a>
          <a
            href={`https://instagram.com/${INSTAGRAM_USUARIO}`}
            target="_blank"
            rel="noreferrer"
            style={{ ...botaoContatoStyle, color: '#E4405F', border: '1px solid #E4405F' }}
          >
            <FaInstagram size={16} /> Instagram
          </a>
          <a
            href={`https://www.tiktok.com/@${TIKTOK_USUARIO}`}
            target="_blank"
            rel="noreferrer"
            style={{ ...botaoContatoStyle, color: '#e8e8e8', border: '1px solid #e8e8e8' }}
          >
            <FaTiktok size={16} /> TikTok
          </a>
        </div>
        <p>&copy; 2026 Kaizen Barber Shop. {t('footer_direitos')}</p>
      </footer>

      {/* Tela 3: modal de confirmação (bottom sheet) */}
      {modalAberto && (atualAvaliado || carrinho.length > 0) && (
        <div
          className="kaizen-modal-overlay"
          onClick={fecharModalAgendamento}
          style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)', zIndex: 100, display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}
        >
          <div
            className="kaizen-modal-sheet"
            onClick={(e) => e.stopPropagation()}
            style={{
              background: '#2d2d2d',
              borderTop: '2px solid #d4af37',
              borderRadius: '16px 16px 0 0',
              padding: '20px',
              width: '100%',
              maxWidth: '560px',
              maxHeight: '88vh',
              overflowY: 'auto'
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '12px' }}>
              <div style={{ width: '40px', height: '4px', borderRadius: '2px', background: '#555' }} />
            </div>

            {carrinho.length > 0 && (
              <div style={{ background: '#1a1a1a', border: '1px solid #404040', borderRadius: '8px', padding: '12px 14px', marginBottom: '15px' }}>
                <p style={{ margin: 0, color: '#d4af37', fontWeight: 'bold', fontSize: '14px' }}>🗓️ {tm('lista_titulo', { n: carrinho.length })}</p>
                {itensAvaliados.slice(0, carrinho.length).map(renderLinhaCarrinho)}
                <p style={{ margin: '10px 0 0', color: '#e8e8e8', textAlign: 'right' }}>
                  {tm('total')}: <strong style={{ color: '#d4af37' }}>{formatarPreco(itensAvaliados.reduce((soma, i) => soma + i.precoExibido, 0))}</strong>
                </p>
              </div>
            )}

            {atualAvaliado && (<>
            {carrinho.length > 0 && <p style={{ margin: '0 0 8px', color: '#4ade80', fontWeight: 'bold', fontSize: '13px' }}>➕ {tm('este')}</p>}
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '15px' }}>
              <img src={diaHorarioSelecionado.prof.imagem} alt={diaHorarioSelecionado.prof.nome} style={{ width: '48px', height: '48px', borderRadius: '50%', objectFit: 'cover' }} />
              <div>
                <p style={{ margin: 0, color: '#999', fontSize: '12px' }}>{NOME_ESTABELECIMENTO}</p>
                <p style={{ margin: 0, color: '#d4af37', fontWeight: 'bold' }}>{diaHorarioSelecionado.prof.nome}</p>
              </div>
            </div>

            <div style={{ background: 'rgba(212, 175, 55, 0.08)', border: '1px solid #404040', borderRadius: '8px', padding: '14px', marginBottom: '15px' }}>
              <p style={{ margin: '0 0 6px 0', color: '#e8e8e8', fontWeight: 'bold' }}>{getNomeServico(servicoSelecionadoInfo, idioma)}</p>
              <p style={{ margin: '0 0 6px 0', color: '#999', fontSize: '13px' }}>
                📅 {diaHorarioSelecionado.data.toLocaleDateString(localeAtual)} · 🕐 {diaHorarioSelecionado.hora} - {somarMinutos(diaHorarioSelecionado.hora, duracaoSelecionada)} ({duracaoSelecionada} min)
              </p>
              <p style={{ margin: 0 }}>
                {atualAvaliado.precoExibido < (servicoSelecionadoInfo.preco) ? (
                  <>
                    <span style={{ textDecoration: 'line-through', color: '#999', marginRight: '8px' }}>{formatarPreco(servicoSelecionadoInfo.preco)}</span>
                    <span style={{ color: '#4ade80', fontWeight: 'bold', fontSize: atualAvaliado.primeiraVisita ? '22px' : '18px' }}>{formatarPreco(atualAvaliado.precoExibido)}</span>
                  </>
                ) : (
                  <span style={{ color: '#d4af37', fontWeight: 'bold', fontSize: '18px' }}>{formatarPreco(atualAvaliado.precoExibido)}</span>
                )}
              </p>
              {valeAplicado && (
                <p style={{ margin: '6px 0 0 0', color: '#4ade80', fontSize: '12px', fontWeight: 'bold' }}>
                  {descricaoValeAplicado()} · {atualAvaliado.precoBanco > 0 ? tv('reserva_diferenca', { valor: formatarPreco(atualAvaliado.precoBanco) }) : tv('reserva_coberto')}
                </p>
              )}
              {atualAvaliado.pacote && (
                <p style={{ margin: '6px 0 0 0', color: '#4ade80', fontSize: '12px', fontWeight: 'bold' }}>
                  {tPacotes(idioma, atualAvaliado.pacote.preco > 0 ? 'banner_reserva_dif' : 'banner_reserva', { nome: atualAvaliado.pacote.pacoteNome })}
                </p>
              )}
              {!valeAplicado && !atualAvaliado.pacote && atualAvaliado.especial && (
                <p style={{ margin: '6px 0 0 0', color: '#d4af37', fontSize: '12px', fontWeight: 'bold' }}>
                  💎 {t('preco_especial_tag')}
                </p>
              )}
              {!valeAplicado && !atualAvaliado.pacote && atualAvaliado.promo && atualAvaliado.precoExibido === atualAvaliado.precoBanco && (
                <p style={{ margin: '6px 0 0 0', color: '#4ade80', fontSize: '12px', fontWeight: 'bold' }}>
                  🏷️ {t('modal_promocao_aplicada', { nome: atualAvaliado.promo.nome })}
                </p>
              )}
              {atualAvaliado.primeiraVisita && (
                <div style={{ marginTop: '10px', background: 'rgba(22, 101, 52, 0.35)', border: '1px solid #4ade80', borderRadius: '6px', padding: '8px 10px' }}>
                  <p style={{ margin: 0, color: '#4ade80', fontSize: '13px', fontWeight: 'bold', lineHeight: 1.4 }}>
                    {t('pv_modal_garantido', { pct: pctPrimeiraVisita, valor: formatarPreco(atualAvaliado.precoExibido) })}
                  </p>
                  <p style={{ margin: '4px 0 0 0', color: '#aaa', fontSize: '11px' }}>{t('pv_regra')}</p>
                </div>
              )}
            </div>
            </>)}

            {atualAvaliado && !valeAplicado && (
              <div style={{ marginBottom: '12px' }}>
                <div style={{ display: 'flex', gap: '6px' }}>
                  <input type="text" placeholder={tv('reserva_campo')} value={campoVale} onChange={(e) => setCampoVale(e.target.value)} style={{ flex: 1, minWidth: 0, padding: '10px', borderRadius: '4px', border: '1px dashed #d4af37', background: '#1a1a1a', color: '#e8e8e8', boxSizing: 'border-box', textTransform: 'uppercase' }} />
                  <button type="button" onClick={() => aplicarVale(campoVale)} style={{ padding: '10px 14px', background: 'transparent', color: '#d4af37', border: '1px solid #d4af37', borderRadius: '4px', fontWeight: 'bold', cursor: 'pointer' }}>{tv('reserva_aplicar')}</button>
                </div>
                {erroVale && <p style={{ margin: '6px 0 0 0', color: '#f87171', fontSize: '12px' }}>⚠️ {erroVale}</p>}
              </div>
            )}
            <input type="text" placeholder={t('modal_nome_placeholder')} value={dadosAgendamento.nome} onChange={(e) => setDadosAgendamento({...dadosAgendamento, nome: e.target.value})} style={{ width: '100%', padding: '10px', marginBottom: '10px', borderRadius: '4px', border: '1px solid #404040', background: '#1a1a1a', color: '#e8e8e8', boxSizing: 'border-box' }} />
            <input type="email" placeholder={t('modal_email_placeholder')} value={dadosAgendamento.email} onChange={(e) => setDadosAgendamento({...dadosAgendamento, email: e.target.value})} style={{ width: '100%', padding: '10px', marginBottom: '10px', borderRadius: '4px', border: '1px solid #404040', background: '#1a1a1a', color: '#e8e8e8', boxSizing: 'border-box' }} />
            <div style={{ display: 'flex', gap: '6px', marginBottom: '6px' }}>
              <select
                aria-label={t('modal_pais_telefone')}
                value={paisTelefone}
                onChange={(e) => { setPaisTelefone(e.target.value); voltarEtapaSmsParaForm(); }}
                style={{ flex: '0 0 auto', maxWidth: '45%', padding: '10px 6px', borderRadius: '4px', border: '1px solid #404040', background: '#1a1a1a', color: '#e8e8e8' }}
              >
                {PAISES_TELEFONE.map(p => (
                  <option key={p.codigo} value={p.codigo}>{p.bandeira} +{p.codigo} {p.nome}</option>
                ))}
              </select>
              <input type="tel" autoComplete="tel-national" placeholder={t('modal_telefone_placeholder')} value={dadosAgendamento.telefone} onChange={(e) => { setDadosAgendamento({...dadosAgendamento, telefone: e.target.value}); voltarEtapaSmsParaForm(); }} style={{ flex: 1, minWidth: 0, padding: '10px', borderRadius: '4px', border: '1px solid #404040', background: '#1a1a1a', color: '#e8e8e8', boxSizing: 'border-box' }} />
            </div>
            <p style={{ margin: '0 0 10px 0', fontSize: '11px', color: '#d4af37', lineHeight: '1.4' }}>
              {t('modal_aviso_dados_corretos')}
            </p>
            <label style={{ display: 'block', fontSize: '12px', color: '#d4af37', marginBottom: '4px' }}>
              {t('modal_data_nascimento_placeholder')}
            </label>
            <input type="date" value={dadosAgendamento.dataNascimento} onChange={(e) => setDadosAgendamento({...dadosAgendamento, dataNascimento: e.target.value})} style={{ width: '100%', padding: '10px', marginBottom: '15px', borderRadius: '4px', border: '1px solid #404040', background: '#1a1a1a', color: '#e8e8e8', boxSizing: 'border-box' }} />
            {atualAvaliado && (<>
            <input
              type="text"
              placeholder={t('modal_nome_atendido_placeholder')}
              value={nomeAtendido}
              onChange={(e) => setNomeAtendido(e.target.value)}
              maxLength={60}
              style={{ width: '100%', padding: '10px', marginBottom: '10px', borderRadius: '4px', border: '1px solid #404040', background: '#1a1a1a', color: '#e8e8e8', boxSizing: 'border-box' }}
            />
            <textarea
              placeholder={t('modal_obs_placeholder')}
              value={observacoesCliente}
              onChange={(e) => setObservacoesCliente(e.target.value)}
              style={{ width: '100%', padding: '10px', marginBottom: '15px', borderRadius: '4px', border: '1px solid #404040', background: '#1a1a1a', color: '#e8e8e8', boxSizing: 'border-box', minHeight: '60px' }}
            />
            </>)}

            {etapaSms === 'codigo' ? (
              <div style={{ background: 'rgba(212, 175, 55, 0.1)', border: '1px solid #d4af37', borderRadius: '8px', padding: '14px' }}>
                <p style={{ margin: '0 0 6px 0', color: '#d4af37', fontWeight: 'bold' }}>📱 {t('sms_titulo')}</p>
                <p style={{ margin: '0 0 12px 0', color: '#e8e8e8', fontSize: '13px', lineHeight: '1.4' }}>
                  {t('sms_enviado', { telefone: telefoneSms })}
                </p>
                <input
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={8}
                  autoFocus
                  placeholder={t('sms_codigo_placeholder')}
                  value={codigoSms}
                  onChange={(e) => setCodigoSms(e.target.value.replace(/\D/g, ''))}
                  onKeyDown={(e) => { if (e.key === 'Enter') handleConfirmarCodigoSms(); }}
                  style={{ width: '100%', padding: '12px', marginBottom: '10px', borderRadius: '4px', border: '1px solid #404040', background: '#1a1a1a', color: '#e8e8e8', boxSizing: 'border-box', fontSize: '20px', letterSpacing: '6px', textAlign: 'center' }}
                />
                <button onClick={handleConfirmarCodigoSms} disabled={verificandoSms || carregando || codigoSms.length < 4} style={{ width: '100%', background: '#d4af37', color: '#1a1a1a', border: 'none', padding: '14px', borderRadius: '6px', fontWeight: 'bold', cursor: (verificandoSms || carregando) ? 'wait' : 'pointer', fontSize: '15px', opacity: codigoSms.length < 4 ? 0.6 : 1 }}>
                  {(verificandoSms || carregando) ? `⏳ ${t('sms_verificando')}` : `✅ ${t('sms_confirmar')}`}
                </button>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '10px', fontSize: '13px' }}>
                  <button onClick={voltarEtapaSmsParaForm} style={{ background: 'transparent', border: 'none', color: '#999', cursor: 'pointer', padding: 0 }}>
                    ✏️ {t('sms_trocar_numero')}
                  </button>
                  <button onClick={handleReenviarCodigoSms} disabled={segundosReenvioSms > 0 || verificandoSms} style={{ background: 'transparent', border: 'none', color: segundosReenvioSms > 0 ? '#666' : '#d4af37', cursor: segundosReenvioSms > 0 ? 'default' : 'pointer', padding: 0 }}>
                    {segundosReenvioSms > 0 ? t('sms_reenviar_em', { s: segundosReenvioSms }) : `🔁 ${t('sms_reenviar')}`}
                  </button>
                </div>
                {segundosReenvioSms === 0 && (
                  <div style={{ marginTop: '12px', paddingTop: '10px', borderTop: '1px solid #404040' }}>
                    <p style={{ margin: '0 0 8px 0', color: '#bbb', fontSize: '12px', lineHeight: '1.45' }}>💡 {t('sms_dica_nao_chegou')}</p>
                    <a
                      href={`https://wa.me/${WHATSAPP_NUMERO}?text=${encodeURIComponent(`${t('sms_whatsapp_mensagem')} (${telefoneSms})`)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ display: 'inline-block', color: '#25D366', fontSize: '13px', fontWeight: 'bold', textDecoration: 'none' }}
                    >
                      💬 {t('sms_whatsapp_ajuda')}
                    </a>
                  </div>
                )}
              </div>
            ) : (
              <>
              {itensAvaliados.length < MAX_HORARIOS_POR_VEZ && (
                <button type="button" onClick={handleAdicionarOutroHorario} disabled={carregando} style={{ width: '100%', background: 'transparent', color: '#d4af37', border: '1px dashed #d4af37', padding: '13px', borderRadius: '6px', fontWeight: 'bold', cursor: 'pointer', fontSize: '15px', marginBottom: '10px' }}>
                  ➕ {tm('adicionar')}
                </button>
              )}
              <button onClick={handleConfirmarAgendamento} disabled={carregando} style={{ width: '100%', background: '#d4af37', color: '#1a1a1a', border: 'none', padding: '14px', borderRadius: '6px', fontWeight: 'bold', cursor: carregando ? 'wait' : 'pointer', fontSize: '15px' }}>
                {carregando ? `⏳ ${t('modal_agendando')}` : `✅ ${itensAvaliados.length > 1 ? tm('confirmar_todos', { n: itensAvaliados.length }) : t('modal_confirmar')}`}
              </button>
              </>
            )}
            <button onClick={fecharModalAgendamento} style={{ width: '100%', background: 'transparent', color: '#999', border: 'none', padding: '10px', marginTop: '6px', cursor: 'pointer' }}>
              {t('modal_cancelar')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default ClientePublico;
