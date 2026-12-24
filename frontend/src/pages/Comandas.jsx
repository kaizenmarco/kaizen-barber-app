import React, { useState, useEffect, useCallback } from 'react';
import { supabase } from '../supabaseClient';
import { SERVICOS } from '../config/servicos';
import { PROFISSIONAIS } from '../config/profissionais';
import { DIAS_SEMANA_ADMIN, IDIOMA_ADMIN_PADRAO, traduzirAdmin } from '../config/traducoesAdmin';

function Comandas({ t: tProp, idioma: idiomaProp }) {
  const idioma = idiomaProp || IDIOMA_ADMIN_PADRAO;
  const t = tProp || ((chave, valores) => traduzirAdmin(idioma, chave, valores));
  const diasNomes = DIAS_SEMANA_ADMIN[idioma] || DIAS_SEMANA_ADMIN['pt-BR'];

  const hoje = new Date();
  const hojeStr = hoje.toISOString().split('T')[0];

  // Antes a tela só mostrava o dia de hoje, então agendamentos de dias
  // anteriores que não foram "dados baixa" ficavam inacessíveis pra sempre.
  // Agora dá pra escolher qualquer data pra ver/fechar o que ficou pendente.
  const [dataSelecionada, setDataSelecionada] = useState(hojeStr);
  const ehHoje = dataSelecionada === hojeStr;
  const dataSelecionadaObj = new Date(`${dataSelecionada}T00:00:00`);

  const [caixaHoje, setCaixaHoje] = useState(null);
  const [comandasAbertas, setComandasAbertas] = useState([]);
  const [realizadosHoje, setRealizadosHoje] = useState([]);
  const [carregando, setCarregando] = useState(true);

  // Toast de sucesso ao dar baixa — substitui o alert() que exigia um
  // terceiro clique (Marco: "tenho que clicar 3 vezes"). Some sozinho.
  const [mensagemSucesso, setMensagemSucesso] = useState('');
  useEffect(() => {
    if (!mensagemSucesso) return;
    const timer = setTimeout(() => setMensagemSucesso(''), 2500);
    return () => clearTimeout(timer);
  }, [mensagemSucesso]);

  const [novoItem, setNovoItem] = useState({
    cliente: '',
    servico: '',
    valor: '',
    profissional: ''
  });

  // Fechamento de vários serviços do mesmo cliente de uma vez:
  // { cliente, linhas: [{ item, valor, incluir }] }
  const [fechamento, setFechamento] = useState(null);
  const [salvandoFechamento, setSalvandoFechamento] = useState(false);

  const caixaAberto = caixaHoje?.status === 'aberto';

  const profissionaisDoServico = novoItem.servico
    ? PROFISSIONAIS.filter(p => {
        const s = SERVICOS.find(sv => sv.nome === novoItem.servico);
        return s ? s.profissionaisIds.includes(p.id) : true;
      })
    : PROFISSIONAIS;

  const buscarTudo = useCallback(async () => {
    setCarregando(true);
    try {
      const [caixaResp, abertasResp, realizadasResp] = await Promise.all([
        supabase.from('caixa_dias').select('*').eq('data', dataSelecionada).maybeSingle(),
        supabase
          .from('agendamentos')
          .select(`
            id, cliente_id, profissional_id, servico_id, data_hora, status, preco_final, elegivel_desconto_recorrencia, origem_pagamento, observacoes, vale_presente_id,
            clientes(id, nome),
            profissionais:profissional_id(id, nome),
            servicos:servico_id(id, nome)
          `)
          .gte('data_hora', `${dataSelecionada}T00:00:00`)
          .lte('data_hora', `${dataSelecionada}T23:59:59`)
          .in('status', ['AGENDADO', 'CONFIRMADO'])
          .order('data_hora', { ascending: true }),
        supabase
          .from('agendamentos')
          .select(`
            id, cliente_id, profissional_id, servico_id, data_hora, status, preco_final, elegivel_desconto_recorrencia, origem_pagamento, observacoes, vale_presente_id,
            clientes(id, nome),
            profissionais:profissional_id(id, nome),
            servicos:servico_id(id, nome)
          `)
          .gte('data_hora', `${dataSelecionada}T00:00:00`)
          .lte('data_hora', `${dataSelecionada}T23:59:59`)
          .eq('status', 'REALIZADO')
          .order('data_hora', { ascending: false }),
      ]);

      if (caixaResp.error) throw caixaResp.error;
      if (abertasResp.error) throw abertasResp.error;
      if (realizadasResp.error) throw realizadasResp.error;

      const formatar = (a) => ({
        id: a.id,
        clienteId: a.cliente_id,
        profissionalId: a.profissional_id,
        servicoId: a.servico_id,
        cliente: a.clientes?.nome || t('agendamentos.desconhecido'),
        servico: a.servicos?.nome || 'N/A',
        profissional: a.profissionais?.nome || 'N/A',
        valor: a.preco_final || 0,
        hora: a.data_hora?.split('T')[1]?.substring(0, 5) || '',
        elegivelDescontoRecorrencia: !!a.elegivel_desconto_recorrencia,
        origemPagamento: a.origem_pagamento || 'avulso',
        observacoes: a.observacoes || null,
        comVale: !!a.vale_presente_id,
        nomeAtendido: (a.observacoes || '').match(/Atendimento para: ([^|]+)/)?.[1]?.trim() || '',
      });

      setCaixaHoje(caixaResp.data);
      setComandasAbertas(abertasResp.data.map(formatar));
      setRealizadosHoje(realizadasResp.data.map(formatar));
    } catch (error) {
      alert(t('comandas.erroBuscar', { msg: error.message }));
    } finally {
      setCarregando(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataSelecionada]);

  useEffect(() => {
    buscarTudo();
  }, [buscarTudo]);

  const handleInputChange = (e) => {
    const { name, value } = e.target;
    const atualizado = { ...novoItem, [name]: value };
    if (name === 'servico') {
      const s = SERVICOS.find(sv => sv.nome === value);
      atualizado.valor = s ? String(s.preco) : '';
      atualizado.profissional = '';
    }
    setNovoItem(atualizado);
  };

  const registrarNoCaixa = async ({ descricao, valor, profissionalId, agendamentoId }) => {
    const hora = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', hour12: false });
    const { error } = await supabase.from('caixa_movimentacoes').insert([{
      data: dataSelecionada,
      hora,
      tipo: 'entrada',
      descricao,
      valor,
      profissional_id: profissionalId,
      agendamento_id: agendamentoId,
    }]);
    if (error) throw error;
  };

  // Valor a cobrar por um serviço em aberto (agendamento feito pelo Admin
  // chega com 0 e usa o preço do catálogo).
  const valorSugerido = (item) => {
    const servicoInfo = SERVICOS.find(s => s.uuid === item.servicoId);
    const sugestaoCheia = item.valor > 0 ? item.valor : (servicoInfo?.preco ?? 0);
    const coberturaAssinatura = item.origemPagamento === 'assinatura';
    // Pacote por assinatura: o banco já gravou o valor a cobrar (¥0 ou só a
    // diferença do serviço maior) — ver trg_zzzz_pacote_assinatura.
    const coberturaPacote = item.origemPagamento === 'pacote';
    // O banco já grava o agendamento com os 15% (preço normal × 0,85,
    // arredondado ao múltiplo de ¥500 mais próximo — private.preco_recorrencia);
    // aqui só garante que não desconta duas vezes.
    const precoCheioRecorrencia = Number(servicoInfo?.preco || sugestaoCheia) || 0;
    const precoComRecorrencia = Math.min(precoCheioRecorrencia, Math.round(precoCheioRecorrencia * 0.85 / 500) * 500);
    // Vale presente: o banco já descontou o vale (pode dar ¥0).
    return (coberturaPacote || item.comVale)
      ? Math.max(0, Number(item.valor) || 0)
      : coberturaAssinatura
      ? 0
      : item.elegivelDescontoRecorrencia
        ? (item.valor > 0 ? Math.min(item.valor, precoComRecorrencia) : precoComRecorrencia)
        : sugestaoCheia;
  };

  // Dá baixa num serviço: marca como realizado e lança no caixa, em nome do
  // profissional que atendeu. O filtro de status evita lançar duas vezes.
  const darBaixa = async (item, valor) => {
    const marca = item.origemPagamento === 'pacote' ? null
      : item.origemPagamento === 'assinatura' ? '[COBERTO POR ASSINATURA]'
      : item.elegivelDescontoRecorrencia ? '[DESCONTO RECORRÊNCIA 15%]'
      : null;
    const { data: atualizados, error } = await supabase
      .from('agendamentos')
      .update({
        status: 'REALIZADO',
        preco_final: valor,
        ...(marca ? { observacoes: [item.observacoes, marca].filter(Boolean).join(' | ') } : {}),
      })
      .eq('id', item.id)
      .in('status', ['AGENDADO', 'CONFIRMADO'])
      .select('id');
    if (error) throw error;
    if (!atualizados?.length) throw new Error(t('comandas.jaFechada', { servico: item.servico }));

    await registrarNoCaixa({
      descricao: `${item.servico} - ${item.cliente}`,
      valor,
      profissionalId: item.profissionalId,
      agendamentoId: item.id,
    });
  };

  const handleFecharComanda = async (item) => {
    if (ehHoje && !caixaAberto) {
      alert(t('comandas.caixaNaoAberto'));
      return;
    }

    const chavePrompt = item.origemPagamento === 'pacote'
      ? 'comandas.fecharPromptPacote'
      : item.origemPagamento === 'assinatura'
      ? 'comandas.fecharPromptAssinatura'
      : item.elegivelDescontoRecorrencia
        ? 'comandas.fecharPromptComDesconto'
        : 'comandas.fecharPrompt';
    const valorStr = window.prompt(
      t(chavePrompt, { servico: item.servico, cliente: item.cliente, profissional: item.profissional }),
      String(valorSugerido(item))
    );
    if (valorStr === null) return;
    const valor = parseFloat(valorStr);
    if (isNaN(valor) || valor < 0) {
      alert(t('comandas.valorInvalido'));
      return;
    }

    try {
      await darBaixa(item, valor);
      setMensagemSucesso(t('comandas.fechadaComSucesso'));
    } catch (error) {
      alert(t('comandas.erroFechar', { msg: error.message }));
    }
    buscarTudo();
  };

  const abrirFechamento = (grupo) => {
    if (ehHoje && !caixaAberto) {
      alert(t('comandas.caixaNaoAberto'));
      return;
    }
    setFechamento({
      cliente: grupo.cliente,
      linhas: grupo.itens.map(item => ({ item, valor: String(valorSugerido(item)), incluir: true })),
    });
  };

  const alterarLinhaFechamento = (indice, mudanca) => setFechamento(f => ({
    ...f,
    linhas: f.linhas.map((l, i) => (i === indice ? { ...l, ...mudanca } : l)),
  }));

  const handleConfirmarFechamento = async (e) => {
    e.preventDefault();
    if (salvandoFechamento) return;
    const linhas = fechamento.linhas.filter(l => l.incluir);
    if (linhas.length === 0) {
      alert(t('comandas.nadaSelecionado'));
      return;
    }
    if (linhas.some(l => l.valor.trim() === '' || !(Number(l.valor) >= 0))) {
      alert(t('comandas.valorInvalido'));
      return;
    }
    setSalvandoFechamento(true);
    const erros = [];
    for (const { item, valor } of linhas) {
      try {
        await darBaixa(item, Number(valor));
      } catch (error) {
        erros.push(`${item.servico}: ${error.message}`);
      }
    }
    setSalvandoFechamento(false);
    setFechamento(null);
    if (erros.length > 0) alert(t('comandas.erroFechar', { msg: erros.join('\n') }));
    else setMensagemSucesso(t('comandas.fechadaComSucesso'));
    buscarTudo();
  };

  const handleAdicionarItem = async (e) => {
    e.preventDefault();

    if (!ehHoje) {
      alert(t('comandas.avulsoSoHoje'));
      return;
    }
    if (!caixaAberto) {
      alert(t('comandas.caixaNaoAbertoAvulso'));
      return;
    }
    if (!novoItem.cliente || !novoItem.servico || !novoItem.valor || !novoItem.profissional) {
      alert(t('comandas.preencherTodosCampos'));
      return;
    }

    try {
      const servicoInfo = SERVICOS.find(s => s.nome === novoItem.servico);
      const profInfo = PROFISSIONAIS.find(p => p.nome === novoItem.profissional);
      if (!servicoInfo || !profInfo) {
        alert(t('comandas.servicoOuProfInvalido'));
        return;
      }

      const { data: clienteExistente } = await supabase
        .from('clientes')
        .select('id')
        .eq('nome', novoItem.cliente)
        .maybeSingle();

      let clienteId = clienteExistente?.id;
      if (!clienteId) {
        const { data: novoCliente, error: erroCliente } = await supabase
          .from('clientes')
          .insert([{ nome: novoItem.cliente }])
          .select('id')
          .single();
        if (erroCliente) throw erroCliente;
        clienteId = novoCliente.id;
      }

      const valor = parseFloat(novoItem.valor);
      const { data: novoAgendamento, error: erroAgendamento } = await supabase
        .from('agendamentos')
        .insert([{
          cliente_id: clienteId,
          profissional_id: profInfo.uuid,
          servico_id: servicoInfo.uuid,
          data_hora: new Date().toISOString(),
          status: 'REALIZADO',
          preco_final: valor,
        }])
        .select('id')
        .single();
      if (erroAgendamento) throw erroAgendamento;

      await registrarNoCaixa({
        descricao: `${servicoInfo.nome} - ${novoItem.cliente}`,
        valor,
        profissionalId: profInfo.uuid,
        agendamentoId: novoAgendamento.id,
      });

      setNovoItem({ cliente: '', servico: '', valor: '', profissional: '' });
      alert(t('comandas.lancadaComSucesso'));
      buscarTudo();
    } catch (error) {
      alert(t('comandas.erroAdicionar', { msg: error.message }));
    }
  };

  // Uma comanda por cliente: tudo o que ele tem em aberto no dia.
  const gruposAbertos = Object.values(comandasAbertas.reduce((grupos, item) => {
    const chave = item.clienteId || item.id;
    if (!grupos[chave]) grupos[chave] = { chave, cliente: item.cliente, itens: [] };
    grupos[chave].itens.push(item);
    return grupos;
  }, {}));

  const totalRealizadoHoje = realizadosHoje.reduce((sum, item) => sum + item.valor, 0);

  const renderSelo = (item) => (
    item.origemPagamento === 'pacote' ? (
      <span title={t('comandas.pacoteBadgeTitulo')} style={{ marginLeft: '6px', color: '#4ade80', fontSize: '11px', fontWeight: 'bold' }}>
        📦 {t('comandas.pacoteBadgeTexto')}
      </span>
    ) : item.origemPagamento === 'assinatura' ? (
      <span title={t('comandas.coberturaAssinaturaBadge')} style={{ marginLeft: '6px', color: '#60a5fa', fontSize: '11px', fontWeight: 'bold' }}>
        💳 {t('comandas.assinaturaBadgeTexto')}
      </span>
    ) : item.elegivelDescontoRecorrencia && (
      <span title={t('comandas.descontoRecorrenciaBadge')} style={{ marginLeft: '6px', color: '#4ade80', fontSize: '11px', fontWeight: 'bold' }}>
        💰 -15%
      </span>
    )
  );

  const nomeDia = diasNomes[dataSelecionadaObj.getDay()];
  const dia = String(dataSelecionadaObj.getDate()).padStart(2, '0');
  const mes = String(dataSelecionadaObj.getMonth() + 1).padStart(2, '0');
  const ano = dataSelecionadaObj.getFullYear();
  const rotuloDia = ehHoje ? t('comandas.hoje') : `${dia}/${mes}/${ano}`;

  return (
    <div className="page-container">
      <h2>{t('comandas.titulo', { dia: nomeDia, data: `${dia}/${mes}/${ano}` })}</h2>

      {mensagemSucesso && (
        <div style={{ background: '#166534', color: '#fff', padding: '10px 16px', borderRadius: '6px', marginBottom: '14px', fontWeight: 'bold', fontSize: '14px' }}>
          ✅ {mensagemSucesso}
        </div>
      )}

      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', margin: '-6px 0 18px' }}>
        <label style={{ fontSize: '13px', color: '#999' }}>
          {t('comandas.selecionarData')}{' '}
          <input
            type="date"
            value={dataSelecionada}
            max={hojeStr}
            onChange={(e) => setDataSelecionada(e.target.value || hojeStr)}
            style={{ marginLeft: '6px' }}
          />
        </label>
        {!ehHoje && (
          <button
            type="button"
            onClick={() => setDataSelecionada(hojeStr)}
            style={{ padding: '6px 14px', background: 'transparent', color: '#d4af37', border: '1px solid #d4af37', borderRadius: '6px', fontWeight: 'bold', cursor: 'pointer', fontSize: '13px' }}
          >
            {t('comandas.voltarHoje')}
          </button>
        )}
      </div>

      <section className="caixa-status">
        <div className="status-card">
          <h3>{t('comandas.statusCaixa')}</h3>
          <p className={`status ${caixaAberto ? 'aberto' : 'fechado'}`}>
            {caixaAberto ? t('caixa.aberto') : t('caixa.fechado')}
          </p>
          {ehHoje && !caixaAberto && (
            <p style={{ fontSize: '13px', color: '#f87171' }}>
              {t('comandas.abraCaixaAviso')}
            </p>
          )}
        </div>

        <div className="status-card">
          <h3>{t('comandas.totalRealizadoRotulo', { rotulo: rotuloDia })}</h3>
          <p>{t('comandas.atendimentos')} <strong>{realizadosHoje.length}</strong></p>
          <p className="saldo-final">{t('comum.total')}: <strong>¥{totalRealizadoHoje.toLocaleString('ja-JP')}</strong></p>
        </div>
      </section>

      <section className="list-section">
        <h3>{t('comandas.comandasAbertasRotulo', { rotulo: rotuloDia })}</h3>
        {carregando ? (
          <p style={{ textAlign: 'center', color: '#d4af37' }}>{t('comum.carregando')}</p>
        ) : comandasAbertas.length === 0 ? (
          <p style={{ textAlign: 'center', color: '#999' }}>{t('comandas.nenhumaComandaAbertaData', { rotulo: rotuloDia })}</p>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="table">
              <thead>
                <tr>
                  <th>{t('comum.hora')}</th>
                  <th>{t('comum.cliente')}</th>
                  <th>{t('comum.servico')}</th>
                  <th>{t('comum.profissional')}</th>
                  <th>{t('comum.valor')}</th>
                  <th>{t('comum.acao')}</th>
                </tr>
              </thead>
              <tbody>
                {gruposAbertos.map((grupo) => (
                  <tr key={grupo.chave}>
                    <td>{grupo.itens.map(item => <div key={item.id} style={{ padding: '3px 0' }}>{item.hora}</div>)}</td>
                    <td>{grupo.cliente}</td>
                    <td>
                      {grupo.itens.map(item => (
                        <div key={item.id} style={{ padding: '3px 0' }}>
                          {item.servico}{item.nomeAtendido ? ` · ${t('comandas.para', { nome: item.nomeAtendido })}` : ''}
                          {renderSelo(item)}
                        </div>
                      ))}
                    </td>
                    <td>{grupo.itens.map(item => <div key={item.id} style={{ padding: '3px 0' }}>{item.profissional}</div>)}</td>
                    <td>
                      {grupo.itens.map(item => <div key={item.id} style={{ padding: '3px 0' }}>¥{Number(valorSugerido(item)).toLocaleString('ja-JP')}</div>)}
                      {grupo.itens.length > 1 && (
                        <div style={{ borderTop: '1px solid #d4af37', paddingTop: '4px', fontWeight: 'bold', color: '#d4af37' }}>
                          {t('comum.total')}: ¥{grupo.itens.reduce((soma, item) => soma + Number(valorSugerido(item)), 0).toLocaleString('ja-JP')}
                        </div>
                      )}
                    </td>
                    <td>
                      <button className="btn-primary" onClick={() => (grupo.itens.length > 1 ? abrirFechamento(grupo) : handleFecharComanda(grupo.itens[0]))}>
                        {grupo.itens.length > 1 ? t('comandas.fecharTudo', { n: grupo.itens.length }) : t('comandas.fechar')}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {!ehHoje && (
        <section className="form-section">
          <p style={{ color: '#999', fontSize: '13px', margin: 0 }}>{t('comandas.avulsoSoHoje')}</p>
        </section>
      )}

      {ehHoje && caixaAberto && (
        <section className="form-section">
          <h3>{t('comandas.lancarAvulso')}</h3>
          <form onSubmit={handleAdicionarItem}>
            <input
              type="text"
              name="cliente"
              placeholder={t('agendamentos.nomeCliente')}
              value={novoItem.cliente}
              onChange={handleInputChange}
              required
            />
            <select
              name="servico"
              value={novoItem.servico}
              onChange={handleInputChange}
              required
            >
              <option value="">{t('comum.selecioneServico')}</option>
              {SERVICOS.map((s) => (
                <option key={s.id} value={s.nome}>{s.nome} - ¥{s.preco.toLocaleString('ja-JP')}</option>
              ))}
            </select>
            <select
              name="profissional"
              value={novoItem.profissional}
              onChange={handleInputChange}
              required
            >
              <option value="">{t('comandas.selecioneProfissional')}</option>
              {profissionaisDoServico.map((p) => (
                <option key={p.uuid} value={p.nome}>{p.nome}</option>
              ))}
            </select>
            <input
              type="number"
              name="valor"
              placeholder={t('caixa.valorPlaceholder')}
              value={novoItem.valor}
              onChange={handleInputChange}
              required
            />
            <button type="submit" className="btn-primary">{t('comandas.adicionarServico')}</button>
          </form>
        </section>
      )}

      <section className="list-section">
        <h3>{t('comandas.servicosRealizadosRotulo', { rotulo: rotuloDia })}</h3>

        {carregando ? (
          <p style={{ textAlign: 'center', color: '#d4af37' }}>{t('comum.carregando')}</p>
        ) : realizadosHoje.length === 0 ? (
          <p style={{ textAlign: 'center', color: '#999' }}>{t('comandas.nenhumRealizadoAindaData', { rotulo: rotuloDia })}</p>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="table">
              <thead>
                <tr>
                  <th>{t('comum.hora')}</th>
                  <th>{t('comum.cliente')}</th>
                  <th>{t('comum.servico')}</th>
                  <th>{t('comum.profissional')}</th>
                  <th>{t('comum.valor')}</th>
                </tr>
              </thead>
              <tbody>
                {realizadosHoje.map((item) => (
                  <tr key={item.id}>
                    <td>{item.hora}</td>
                    <td>
                      {item.cliente}
                      {renderSelo(item)}
                    </td>
                    <td>{item.servico}</td>
                    <td>{item.profissional}</td>
                    <td style={{ fontWeight: 'bold', color: '#d4af37' }}>¥{item.valor.toLocaleString('ja-JP')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p style={{ fontSize: '12px', color: '#999', marginTop: '8px' }}>
              {t('comandas.jaLancadosNoCaixa')}
            </p>
          </div>
        )}
      </section>

      {fechamento && (
        <div className="agenda-modal-overlay" onClick={() => !salvandoFechamento && setFechamento(null)}>
          <form className="agenda-modal-conteudo" onClick={(e) => e.stopPropagation()} onSubmit={handleConfirmarFechamento}>
            <h3 style={{ margin: '0 0 6px' }}>{t('comandas.comandaDe', { cliente: fechamento.cliente })}</h3>
            <p style={{ margin: '0 0 12px', color: '#999', fontSize: '13px' }}>{t('comandas.fecharTudoAjuda')}</p>
            {fechamento.linhas.map(({ item, valor, incluir }, indice) => (
              <div key={item.id} style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '10px 0', borderBottom: '1px solid #404040', opacity: incluir ? 1 : 0.5 }}>
                <input
                  type="checkbox"
                  checked={incluir}
                  onChange={(e) => alterarLinhaFechamento(indice, { incluir: e.target.checked })}
                  aria-label={item.servico}
                  style={{ width: '20px', height: '20px', flex: 'none', margin: 0 }}
                />
                <div style={{ flex: 1, minWidth: 0, fontSize: '14px' }}>
                  <strong>{item.servico}</strong>{item.nomeAtendido ? ` · ${t('comandas.para', { nome: item.nomeAtendido })}` : ''}{renderSelo(item)}
                  <div style={{ color: '#999', fontSize: '12px' }}>{item.hora} · {item.profissional}</div>
                </div>
                <span>¥</span>
                <input
                  type="number"
                  min="0"
                  step="1"
                  inputMode="numeric"
                  value={valor}
                  disabled={!incluir}
                  onChange={(e) => alterarLinhaFechamento(indice, { valor: e.target.value })}
                  aria-label={`${t('comum.valor')} ${item.servico}`}
                  style={{ width: '100px', flex: 'none', margin: 0, textAlign: 'right' }}
                />
              </div>
            ))}
            <p style={{ textAlign: 'right', fontSize: '20px', margin: '14px 0' }}>
              {t('comum.total')}: <strong style={{ color: '#d4af37' }}>¥{fechamento.linhas.filter(l => l.incluir).reduce((soma, l) => soma + (Number(l.valor) || 0), 0).toLocaleString('ja-JP')}</strong>
            </p>
            <div style={{ display: 'flex', gap: '10px' }}>
              <button type="button" onClick={() => setFechamento(null)} disabled={salvandoFechamento} style={{ flex: 1, padding: '12px', background: 'transparent', color: '#d4af37', border: '1px solid #d4af37', borderRadius: '6px', fontWeight: 'bold', cursor: 'pointer' }}>
                {t('comum.cancelar')}
              </button>
              <button type="submit" className="btn-primary" disabled={salvandoFechamento} style={{ flex: 2 }}>
                {salvandoFechamento ? t('comum.carregando') : t('comandas.confirmarFechamento')}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

export default Comandas;
