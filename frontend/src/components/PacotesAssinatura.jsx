// ============================================================================
// Aba "Pacotes" do app do cliente: assinatura mensal dos pacotes no cartão.
//
// - Lista os pacotes (Cadastros > Pacotes > Meus Pacotes) com o que cada um
//   inclui (pacote_itens) e o botão "Assinar com cartão" (Stripe Checkout,
//   Edge Function pacote-assinatura).
// - Para assinar, o cliente confirma o telefone por SMS (mesmo comprovante
//   usado para agendar, guardado em localStorage).
// - Mostra "Meus pacotes" com as sessões que restam no período e permite
//   cancelar a renovação.
// - Ao voltar do Stripe (?pacote_sessao=cs_...), confirma o pagamento.
// ============================================================================
import React, { useCallback, useEffect, useState } from 'react';
import { FaWhatsapp } from 'react-icons/fa';
import { supabase } from '../supabaseClient';
import { obterTokenRecaptcha } from '../config/recaptcha';
import { PAISES_TELEFONE, PAIS_TELEFONE_PADRAO, montarTelefoneInternacional } from '../config/paisesTelefone';
import { tPacotes } from '../config/traducoesPacotes';

const CHAVE_VERIFICACAO = 'kaizen_telefone_verificado';

const lerVerificacao = () => {
  try {
    const v = JSON.parse(localStorage.getItem(CHAVE_VERIFICACAO) || 'null');
    return v?.token && new Date(v.expira_em).getTime() > Date.now() ? v : null;
  } catch {
    return null;
  }
};

const salvarVerificacao = (v) => {
  try { localStorage.setItem(CHAVE_VERIFICACAO, JSON.stringify(v)); } catch { /* sem localStorage */ }
};

const limparVerificacao = () => {
  try { localStorage.removeItem(CHAVE_VERIFICACAO); } catch { /* nada */ }
};

const ienes = (v) => `¥${Number(v || 0).toLocaleString('ja-JP')}`;

const estiloInput = { width: '100%', padding: '10px', marginBottom: '10px', borderRadius: '4px', border: '1px solid #404040', background: '#1a1a1a', color: '#e8e8e8', boxSizing: 'border-box' };
const estiloBotao = { width: '100%', background: '#d4af37', color: '#1a1a1a', border: 'none', padding: '13px', borderRadius: '6px', fontWeight: 'bold', fontSize: '15px', cursor: 'pointer' };

export default function PacotesAssinatura({ pacotes, idioma, whatsappNumero, onAssinaturas }) {
  const tp = useCallback((chave, vars) => tPacotes(idioma, chave, vars), [idioma]);
  const locale = idioma === 'pt-BR' ? 'pt-BR' : idioma;
  const formatarData = (iso) => (iso ? new Date(`${iso}T00:00:00`).toLocaleDateString(locale) : '');

  const [itensPorPacote, setItensPorPacote] = useState({});
  const [verificacao, setVerificacao] = useState(lerVerificacao);
  const [assinaturas, setAssinaturas] = useState([]);
  const [pacoteEscolhido, setPacoteEscolhido] = useState(null);
  const [ocupado, setOcupado] = useState(false);
  const [aviso, setAviso] = useState(null); // { tipo: 'ok'|'erro'|'info', texto }

  // Formulário de confirmação do telefone
  const [form, setForm] = useState({ nome: '', email: '', pais: PAIS_TELEFONE_PADRAO, telefone: '' });
  const [etapa, setEtapa] = useState('form');
  const [codigo, setCodigo] = useState('');
  const [telefoneEnviado, setTelefoneEnviado] = useState('');
  const [segundos, setSegundos] = useState(0);

  useEffect(() => {
    if (segundos <= 0) return undefined;
    const id = setTimeout(() => setSegundos(s => s - 1), 1000);
    return () => clearTimeout(id);
  }, [segundos]);

  useEffect(() => {
    (async () => {
      const { data } = await supabase
        .from('pacote_itens')
        .select('pacote_id, quantidade, servicos:servico_id(nome)');
      const mapa = {};
      (data || []).forEach(i => {
        (mapa[i.pacote_id] = mapa[i.pacote_id] || []).push({ nome: i.servicos?.nome || '?', quantidade: i.quantidade });
      });
      setItensPorPacote(mapa);
    })();
  }, []);

  const carregarAssinaturas = useCallback(async (v) => {
    if (!v?.token) { setAssinaturas([]); onAssinaturas?.([]); return; }
    const { data } = await supabase.rpc('meus_pacotes', { p_token: v.token });
    if (data?.ok === false && data?.erro === 'token_invalido') {
      limparVerificacao();
      setVerificacao(null);
      setAssinaturas([]);
      onAssinaturas?.([]);
      return;
    }
    const lista = data?.assinaturas || [];
    setAssinaturas(lista);
    onAssinaturas?.(lista);
  }, [onAssinaturas]);

  useEffect(() => { carregarAssinaturas(verificacao); }, [verificacao, carregarAssinaturas]);

  // Volta do Stripe
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const sessao = params.get('pacote_sessao');
    const cancelado = params.get('pacote_cancelado');
    if (!sessao && !cancelado) return;
    const limparUrl = () => {
      params.delete('pacote_sessao');
      params.delete('pacote_cancelado');
      const resto = params.toString();
      window.history.replaceState({}, '', `${window.location.pathname}${resto ? `?${resto}` : ''}`);
    };
    if (cancelado) {
      setAviso({ tipo: 'info', texto: tp('cancelou_checkout') });
      limparUrl();
      return;
    }
    (async () => {
      setOcupado(true);
      try {
        const { data } = await supabase.functions.invoke('pacote-assinatura', { body: { acao: 'confirmar', session_id: sessao } });
        if (data?.pago) {
          setAviso({ tipo: 'ok', texto: tp('sucesso', { nome: data.pacote_nome || '' }) });
        } else {
          setAviso({ tipo: 'info', texto: tp('processando') });
        }
        await carregarAssinaturas(lerVerificacao());
      } finally {
        setOcupado(false);
        limparUrl();
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const mensagemErro = (erro) => {
    const mapa = {
      ja_assinante: 'erro_ja_assinante',
      token_invalido: 'erro_token',
      codigo_incorreto: 'erro_codigo_incorreto',
      codigo_expirado: 'erro_codigo_expirado',
      muitas_tentativas: 'erro_muitas_tentativas',
      telefone_invalido: 'erro_telefone_invalido',
      cliente_bloqueado: 'erro_cliente_bloqueado',
      dados_incompletos: 'erro_nome',
    };
    return tp(mapa[erro] || 'erro');
  };

  const erroDaFuncao = async (error, data) => {
    if (data?.erro) return data.erro;
    try { return (await error?.context?.json())?.erro; } catch { return null; }
  };

  const irParaCheckout = async (pacote, v) => {
    setOcupado(true);
    setAviso(null);
    try {
      const { data, error } = await supabase.functions.invoke('pacote-assinatura', {
        body: { acao: 'checkout', token: v.token, pacote_id: pacote.id, idioma, origem: window.location.origin },
      });
      if (data?.checkout_url) {
        window.location.href = data.checkout_url;
        return;
      }
      const erro = await erroDaFuncao(error, data);
      if (erro === 'token_invalido') {
        limparVerificacao();
        setVerificacao(null);
        setPacoteEscolhido(pacote);
      }
      setAviso({ tipo: 'erro', texto: mensagemErro(erro) });
    } finally {
      setOcupado(false);
    }
  };

  const handleAssinar = (pacote) => {
    const v = lerVerificacao();
    if (v) {
      irParaCheckout(pacote, v);
    } else {
      setPacoteEscolhido(pacote);
      setEtapa('form');
      setAviso(null);
    }
  };

  const enviarCodigo = async () => {
    if (!form.nome.trim() || !form.email.includes('@')) {
      setAviso({ tipo: 'erro', texto: tp('erro_nome') });
      return;
    }
    const telefone = montarTelefoneInternacional(form.pais, form.telefone);
    if (!telefone) {
      setAviso({ tipo: 'erro', texto: tp('erro_telefone_invalido') });
      return;
    }
    setOcupado(true);
    setAviso(null);
    try {
      const captchaToken = await obterTokenRecaptcha('enviar_codigo_sms');
      const { data, error } = await supabase.functions.invoke('verificar-telefone', {
        body: { acao: 'enviar', telefone, idioma, captcha_token: captchaToken },
      });
      if (!data?.ok) {
        setAviso({ tipo: 'erro', texto: mensagemErro(await erroDaFuncao(error, data)) });
        return;
      }
      setTelefoneEnviado(telefone);
      setCodigo('');
      setEtapa('codigo');
      setSegundos(30);
    } finally {
      setOcupado(false);
    }
  };

  const confirmarCodigo = async () => {
    if (codigo.length < 4) return;
    setOcupado(true);
    setAviso(null);
    let nova = null;
    try {
      const { data, error } = await supabase.functions.invoke('verificar-telefone', {
        body: { acao: 'confirmar', telefone: telefoneEnviado, codigo, nome: form.nome.trim(), email: form.email.trim(), data_nascimento: null },
      });
      if (!data?.ok) {
        setAviso({ tipo: 'erro', texto: mensagemErro(await erroDaFuncao(error, data)) });
        return;
      }
      nova = { telefone: telefoneEnviado, token: data.token, cliente_id: data.cliente_id, expira_em: data.expira_em };
      salvarVerificacao(nova);
      setVerificacao(nova);
      setEtapa('form');
    } finally {
      setOcupado(false);
    }
    if (nova && pacoteEscolhido) {
      const pacote = pacoteEscolhido;
      setPacoteEscolhido(null);
      await irParaCheckout(pacote, nova);
    }
  };

  const cancelarRenovacao = async (assinatura) => {
    if (!window.confirm(tp('confirmar_cancelar'))) return;
    setOcupado(true);
    try {
      const { data, error } = await supabase.functions.invoke('pacote-assinatura', {
        body: { acao: 'cancelar', token: verificacao?.token, assinatura_id: assinatura.id },
      });
      if (data?.ok) {
        setAviso({ tipo: 'ok', texto: tp('cancelado_ok') });
        await carregarAssinaturas(verificacao);
      } else {
        setAviso({ tipo: 'erro', texto: mensagemErro(await erroDaFuncao(error, data)) });
      }
    } finally {
      setOcupado(false);
    }
  };

  const sair = () => {
    limparVerificacao();
    setVerificacao(null);
    setPacoteEscolhido(null);
  };

  const periodicidade = (pacote) => {
    const meses = Math.min(12, Math.max(1, Math.round((pacote.validadeDias || 30) / 30)));
    return meses === 1 ? tp('por_mes') : tp('por_meses', { n: meses });
  };

  const assinaturaDoPacote = (pacoteId) => assinaturas.find(a => a.pacote_id === pacoteId);
  const corAviso = { ok: '#4ade80', erro: '#f87171', info: '#d4af37' };

  const formularioTelefone = (
    <div style={{ background: 'rgba(212, 175, 55, 0.08)', border: '1px solid #d4af37', borderRadius: '8px', padding: '16px', marginTop: '12px' }}>
      <p style={{ margin: '0 0 4px', color: '#d4af37', fontWeight: 'bold' }}>📱 {tp('identifique')}</p>
      <p style={{ margin: '0 0 12px', color: '#bbb', fontSize: '12px' }}>{tp('identifique_sub')}</p>
      {etapa === 'form' ? (
        <>
          <input type="text" placeholder={tp('nome')} value={form.nome} onChange={(e) => setForm({ ...form, nome: e.target.value })} style={estiloInput} />
          <input type="email" placeholder={tp('email')} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} style={estiloInput} />
          <div style={{ display: 'flex', gap: '6px', marginBottom: '10px' }}>
            <select value={form.pais} onChange={(e) => setForm({ ...form, pais: e.target.value })} style={{ flex: '0 0 auto', maxWidth: '45%', padding: '10px 6px', borderRadius: '4px', border: '1px solid #404040', background: '#1a1a1a', color: '#e8e8e8' }}>
              {PAISES_TELEFONE.map(p => <option key={p.codigo} value={p.codigo}>{p.bandeira} +{p.codigo} {p.nome}</option>)}
            </select>
            <input type="tel" autoComplete="tel-national" placeholder={tp('telefone')} value={form.telefone} onChange={(e) => setForm({ ...form, telefone: e.target.value })} style={{ ...estiloInput, marginBottom: 0, flex: 1, minWidth: 0 }} />
          </div>
          <button onClick={enviarCodigo} disabled={ocupado} style={{ ...estiloBotao, cursor: ocupado ? 'wait' : 'pointer' }}>
            {ocupado ? tp('aguarde') : tp('enviar_codigo')}
          </button>
        </>
      ) : (
        <>
          <input
            type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={8} autoFocus
            placeholder={tp('codigo')} value={codigo}
            onChange={(e) => setCodigo(e.target.value.replace(/\D/g, ''))}
            onKeyDown={(e) => { if (e.key === 'Enter') confirmarCodigo(); }}
            style={{ ...estiloInput, fontSize: '20px', letterSpacing: '6px', textAlign: 'center' }}
          />
          <button onClick={confirmarCodigo} disabled={ocupado || codigo.length < 4} style={{ ...estiloBotao, opacity: codigo.length < 4 ? 0.6 : 1, cursor: ocupado ? 'wait' : 'pointer' }}>
            {ocupado ? tp('aguarde') : tp('confirmar')}
          </button>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '10px', fontSize: '13px' }}>
            <button onClick={() => setEtapa('form')} style={{ background: 'transparent', border: 'none', color: '#999', cursor: 'pointer', padding: 0 }}>{tp('trocar_numero')}</button>
            <button onClick={enviarCodigo} disabled={segundos > 0 || ocupado} style={{ background: 'transparent', border: 'none', color: segundos > 0 ? '#666' : '#d4af37', cursor: segundos > 0 ? 'default' : 'pointer', padding: 0 }}>
              {segundos > 0 ? tp('reenviar_em', { s: segundos }) : tp('reenviar')}
            </button>
          </div>
          {segundos === 0 && (
            <a href={`https://wa.me/${whatsappNumero}?text=${encodeURIComponent(`SMS (${telefoneEnviado})`)}`} target="_blank" rel="noopener noreferrer" style={{ display: 'inline-block', marginTop: '10px', color: '#25D366', fontSize: '13px', fontWeight: 'bold', textDecoration: 'none' }}>
              💬 {tp('nao_chegou')}
            </a>
          )}
        </>
      )}
    </div>
  );

  return (
    <div>
      {aviso && (
        <div style={{ border: `1px solid ${corAviso[aviso.tipo]}`, color: corAviso[aviso.tipo], background: '#2d2d2d', borderRadius: '8px', padding: '12px 14px', marginBottom: '18px', fontWeight: 'bold', lineHeight: 1.45 }}>
          {aviso.texto}
        </div>
      )}

      {assinaturas.length > 0 && (
        <div style={{ marginBottom: '26px' }}>
          <h3 style={{ color: '#4ade80', margin: '0 0 10px' }}>{tp('meus_pacotes')}</h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            {assinaturas.map(a => (
              <div key={a.id} style={{ background: '#2d2d2d', border: `1px solid ${a.status === 'ativa' ? '#4ade80' : '#f87171'}`, borderRadius: '8px', padding: '14px' }}>
                <strong style={{ color: '#d4af37', fontSize: '15px' }}>{a.pacote_nome}</strong>
                <p style={{ margin: '6px 0', color: a.status === 'ativa' ? '#4ade80' : '#f87171', fontSize: '13px', fontWeight: 'bold' }}>
                  {a.status === 'ativa' ? tp('ativo') : tp('inadimplente')}
                  {a.status === 'ativa' && a.periodo_fim && ' · ' + (a.metodo_pagamento && a.metodo_pagamento !== 'cartao' ? tp('balcao_ate', { data: formatarData(a.periodo_fim) }) : a.cancela_no_fim ? tp('vale_ate', { data: formatarData(a.periodo_fim) }) : tp('renova_em', { data: formatarData(a.periodo_fim) }))}
                </p>
                {a.periodo_inicio && (
                  <p style={{ margin: '0 0 6px', color: '#999', fontSize: '12px' }}>{tp('periodo', { inicio: formatarData(a.periodo_inicio), fim: formatarData(a.periodo_fim) })}</p>
                )}
                <ul style={{ margin: '0 0 8px', paddingLeft: '18px', color: '#e8e8e8', fontSize: '13px' }}>
                  {(a.itens || []).map(i => (
                    <li key={i.servico_id}>
                      {i.servico_nome}: {i.quantidade == null ? tp('ilimitado') : tp('restam', { n: Math.max(0, i.quantidade - i.usados), total: i.quantidade })}
                    </li>
                  ))}
                </ul>
                {!a.cancela_no_fim && (
                  <button onClick={() => cancelarRenovacao(a)} disabled={ocupado} style={{ background: 'transparent', border: '1px solid #f87171', color: '#f87171', padding: '7px 12px', borderRadius: '4px', fontSize: '12px', cursor: ocupado ? 'wait' : 'pointer' }}>
                    {tp('cancelar')}
                  </button>
                )}
              </div>
            ))}
          </div>
          <button onClick={sair} style={{ background: 'transparent', border: 'none', color: '#777', fontSize: '12px', marginTop: '8px', cursor: 'pointer', padding: 0 }}>{tp('sair')}</button>
        </div>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
        {pacotes.map((pacote) => {
          const itens = itensPorPacote[pacote.id] || [];
          const jaAssina = assinaturaDoPacote(pacote.id);
          const podeAssinar = itens.length > 0 && pacote.preco > 0;
          return (
            <div key={pacote.id} style={{ border: '1px solid #d4af37', borderRadius: '10px', background: '#2d2d2d', padding: '14px' }}>
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: '14px', flexWrap: 'wrap' }}>
                <img src={pacote.imagem || '/images/servico_corte.jpg'} alt={pacote.nome} style={{ width: '92px', height: '92px', objectFit: 'cover', borderRadius: '8px', flexShrink: 0 }} />
                <div style={{ flex: '1 1 220px', minWidth: 0 }}>
                  <h3 style={{ color: '#d4af37', margin: '0 0 6px 0', fontSize: '16px', letterSpacing: '0.3px' }}>{pacote.nome.toUpperCase()}</h3>
                  {pacote.descricao && <p style={{ color: '#ccc', fontSize: '13px', margin: '0 0 6px 0' }}>{pacote.descricao}</p>}
                  <p style={{ margin: '0 0 6px' }}>
                    <span style={{ color: '#d4af37', fontWeight: 'bold', fontSize: '18px' }}>{ienes(pacote.preco)}</span>
                    <span style={{ color: '#999', fontSize: '13px' }}> {periodicidade(pacote)}</span>
                  </p>
                  {itens.length > 0 && (
                    <p style={{ color: '#bbb', fontSize: '12px', margin: 0 }}>
                      {tp('inclui')}: {itens.map(i => `${i.nome} ${i.quantidade == null ? `(${tp('ilimitado')})` : tp('vezes', { n: i.quantidade })}`).join(' + ')}
                    </p>
                  )}
                </div>
              </div>

              {jaAssina ? (
                <p style={{ margin: '12px 0 0', color: '#4ade80', fontWeight: 'bold', fontSize: '14px' }}>{tp('ja_assina')}</p>
              ) : podeAssinar && (
                <button onClick={() => handleAssinar(pacote)} disabled={ocupado} style={{ ...estiloBotao, marginTop: '12px', cursor: ocupado ? 'wait' : 'pointer' }}>
                  {ocupado && pacoteEscolhido?.id !== pacote.id ? tp('aguarde') : tp('assinar')}
                </button>
              )}

              {pacoteEscolhido?.id === pacote.id && !verificacao && formularioTelefone}

              <a
                href={`https://wa.me/${whatsappNumero}?text=${encodeURIComponent(pacote.nome)}`}
                target="_blank" rel="noopener noreferrer"
                style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', marginTop: '10px', color: '#25D366', fontSize: '13px', textDecoration: 'none' }}
              >
                <FaWhatsapp /> {tp('duvidas')}
              </a>
            </div>
          );
        })}
      </div>

      <p style={{ color: '#888', fontSize: '12px', lineHeight: 1.5, marginTop: '18px' }}>ℹ️ {tp('como_funciona')}</p>
    </div>
  );
}
