import React, { useState, useEffect } from 'react';
import {
  HORARIO_SALAO,
  HORARIO_ALMOCO,
  HORARIO_ESTENDIDO_PADRAO,
  buscarHorarioEstendido,
  salvarHorarioEstendido,
  buscarHorariosSemanais,
  salvarHorarioSemanal,
  buscarAgendamentosForaDoHorario,
  textoAvisoForaDoHorario,
} from '../config/horarios';
import { PROFISSIONAIS, COMISSAO_PADRAO, buscarComissoes, salvarComissao, buscarHorariosAlmoco, salvarHorarioAlmoco } from '../config/profissionais';
import { DIAS_SEMANA_ADMIN, IDIOMA_ADMIN_PADRAO, traduzirAdmin } from '../config/traducoesAdmin';

const INDICE_DIA = {
  domingo: 0, segunda: 1, terca: 2, quarta: 3, quinta: 4, sexta: 5, sabado: 6,
};

// índice 0-6 (0 = domingo) -> chave de HORARIO_SALAO
const ORDEM_DIAS_CHAVE = ['domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado'];

const ORDEM_DIAS = ['segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado', 'domingo'];

function Profissionais({ t: tProp, idioma: idiomaProp }) {
  const idioma = idiomaProp || IDIOMA_ADMIN_PADRAO;
  const t = tProp || ((chave, valores) => traduzirAdmin(idioma, chave, valores));
  const diasNomes = DIAS_SEMANA_ADMIN[idioma] || DIAS_SEMANA_ADMIN['pt-BR'];

  const [profissionaisExtras, setProfissionaisExtras] = useState([]);

  const [novoProfissional, setNovoProfissional] = useState({
    nome: '',
    especialidades: '',
    comissao: '40%',
  });

  const [horarioEstendido, setHorarioEstendido] = useState(HORARIO_ESTENDIDO_PADRAO);
  const [carregandoHorario, setCarregandoHorario] = useState(true);
  const [salvandoHorario, setSalvandoHorario] = useState(false);
  const [mensagemHorarioChave, setMensagemHorarioChave] = useState('');

  const [comissoes, setComissoes] = useState({});
  const [comissoesEditadas, setComissoesEditadas] = useState({});
  const [horariosAlmoco, setHorariosAlmoco] = useState({});
  const [horariosAlmocoEditados, setHorariosAlmocoEditados] = useState({});
  const [salvandoComissao, setSalvandoComissao] = useState(null);
  const [mensagemComissao, setMensagemComissao] = useState({});

  // Horário semanal individual: { [uuid]: { [0-6]: { aberto, abertura, fechamento } } }
  const [horariosSemanais, setHorariosSemanais] = useState({});
  const [semanalEditado, setSemanalEditado] = useState({});
  const [semanalAberto, setSemanalAberto] = useState(null); // uuid com o editor aberto
  const [salvandoSemanal, setSalvandoSemanal] = useState(null);
  const [mensagemSemanal, setMensagemSemanal] = useState({});

  useEffect(() => {
    buscarHorariosSemanais().then(mapa => { setHorariosSemanais(mapa); setSemanalEditado(mapa); });
    (async () => {
      const config = await buscarHorarioEstendido();
      setHorarioEstendido(config);
      setCarregandoHorario(false);
    })();
    (async () => {
      const mapa = await buscarComissoes();
      setComissoes(mapa);
      setComissoesEditadas(mapa);
    })();
    (async () => {
      const mapa = await buscarHorariosAlmoco();
      setHorariosAlmoco(mapa);
      setHorariosAlmocoEditados(mapa);
    })();
  }, []);

  const handleComissaoInputChange = (uuid, valor) => {
    setMensagemComissao({ ...mensagemComissao, [uuid]: '' });
    setComissoesEditadas({ ...comissoesEditadas, [uuid]: valor });
  };

  const handleSalvarComissao = async (uuid) => {
    const valor = parseFloat(comissoesEditadas[uuid]);
    if (isNaN(valor) || valor < 0 || valor > 100) {
      setMensagemComissao({ ...mensagemComissao, [uuid]: t('profissionais.digiteNumeroValido') });
      return;
    }
    setSalvandoComissao(uuid);
    try {
      await salvarComissao(uuid, valor);
      setComissoes({ ...comissoes, [uuid]: valor });
      setMensagemComissao({ ...mensagemComissao, [uuid]: t('profissionais.comissaoSalva') });
    } catch (erro) {
      console.error('Erro ao salvar comissão:', erro);
      setMensagemComissao({ ...mensagemComissao, [uuid]: t('profissionais.erroSalvarComissao') });
    } finally {
      setSalvandoComissao(null);
    }
  };


  const [salvandoAlmoco, setSalvandoAlmoco] = useState(null);
  const [mensagemAlmoco, setMensagemAlmoco] = useState({});

  const almocoDe = (uuid, mapa) => mapa[uuid] || HORARIO_ALMOCO;

  const handleAlmocoInputChange = (uuid, campo, valor) => {
    setMensagemAlmoco({ ...mensagemAlmoco, [uuid]: '' });
    setHorariosAlmocoEditados({
      ...horariosAlmocoEditados,
      [uuid]: { ...almocoDe(uuid, horariosAlmocoEditados), [campo]: valor },
    });
  };

  const handleSalvarAlmoco = async (uuid) => {
    const { inicio, fim } = almocoDe(uuid, horariosAlmocoEditados);
    if (!inicio || !fim || fim <= inicio) {
      setMensagemAlmoco({ ...mensagemAlmoco, [uuid]: t('profissionais.almocoInvalido') });
      return;
    }

    setSalvandoAlmoco(uuid);
    try {
      await salvarHorarioAlmoco(uuid, inicio, fim);
      setHorariosAlmoco({ ...horariosAlmoco, [uuid]: { inicio, fim } });
      setMensagemAlmoco({ ...mensagemAlmoco, [uuid]: t('profissionais.comissaoSalva') });
    } catch (erro) {
      console.error('Erro ao salvar horário de almoço:', erro);
      setMensagemAlmoco({ ...mensagemAlmoco, [uuid]: t('profissionais.erroSalvarAlmoco') });
    } finally {
      setSalvandoAlmoco(null);
    }
  };

  // Linha de um dia no editor: modo 'padrao' (sem linha no banco), 'proprio'
  // (horário diferente do salão) ou 'fechado' (não atende).
  const diaSemanalDe = (uuid, dow, mapa) => {
    const h = mapa[uuid]?.[dow];
    const salao = HORARIO_SALAO[ORDEM_DIAS_CHAVE[dow]];
    if (!h) return { modo: 'padrao', abertura: salao.abertura || '09:00', fechamento: salao.fechamento || '17:00' };
    if (!h.aberto) return { modo: 'fechado', abertura: salao.abertura || '09:00', fechamento: salao.fechamento || '17:00' };
    return { modo: 'proprio', abertura: h.abertura, fechamento: h.fechamento };
  };

  const alterarDiaSemanal = (uuid, dow, campo, valor) => {
    setMensagemSemanal({ ...mensagemSemanal, [uuid]: '' });
    const atual = diaSemanalDe(uuid, dow, semanalEditado);
    const novo = { ...atual, [campo]: valor };
    const doProf = { ...(semanalEditado[uuid] || {}) };
    if (novo.modo === 'padrao') delete doProf[dow];
    else doProf[dow] = { aberto: novo.modo === 'proprio', abertura: novo.abertura, fechamento: novo.fechamento };
    setSemanalEditado({ ...semanalEditado, [uuid]: doProf });
  };

  const semanalMudou = (uuid) => [0, 1, 2, 3, 4, 5, 6].some(dow =>
    JSON.stringify(diaSemanalDe(uuid, dow, semanalEditado)) !== JSON.stringify(diaSemanalDe(uuid, dow, horariosSemanais)));

  const handleSalvarSemanal = async (uuid) => {
    const dias = [0, 1, 2, 3, 4, 5, 6];
    const invalido = dias.some(dow => {
      const d = diaSemanalDe(uuid, dow, semanalEditado);
      return d.modo === 'proprio' && (!d.abertura || !d.fechamento || d.fechamento <= d.abertura);
    });
    if (invalido) {
      setMensagemSemanal({ ...mensagemSemanal, [uuid]: t('profissionais.horarioSemanalInvalido') });
      return;
    }
    setSalvandoSemanal(uuid);
    try {
      for (const dow of dias) {
        const novo = diaSemanalDe(uuid, dow, semanalEditado);
        if (JSON.stringify(novo) === JSON.stringify(diaSemanalDe(uuid, dow, horariosSemanais))) continue;
        await salvarHorarioSemanal(uuid, dow, novo.modo === 'padrao' ? null : {
          aberto: novo.modo === 'proprio', abertura: novo.abertura, fechamento: novo.fechamento,
        });
      }
      const mapa = await buscarHorariosSemanais();
      setHorariosSemanais(mapa);
      setSemanalEditado(mapa);
      setMensagemSemanal({ ...mensagemSemanal, [uuid]: t('profissionais.comissaoSalva') });
      const fora = await buscarAgendamentosForaDoHorario(uuid);
      if (fora.length > 0) {
        alert(t('agendamentos.foraHorarioAviso', { n: fora.length, lista: textoAvisoForaDoHorario(fora, t) }));
      }
    } catch (erro) {
      console.error('Erro ao salvar horário semanal:', erro);
      setMensagemSemanal({ ...mensagemSemanal, [uuid]: t('profissionais.erroSalvarHorario') });
    } finally {
      setSalvandoSemanal(null);
    }
  };

  const resumoSemanal = (uuid) => {
    const dias = Object.keys(horariosSemanais[uuid] || {});
    if (dias.length === 0) return t('profissionais.segueHorarioSalao');
    return t('profissionais.horarioPersonalizado', { n: dias.length });
  };

  const handleInputChange = (e) => {
    const { name, value } = e.target;
    setNovoProfissional({ ...novoProfissional, [name]: value });
  };

  const handleAdicionarProfissional = (e) => {
    e.preventDefault();
    if (novoProfissional.nome && novoProfissional.especialidades) {
      setProfissionaisExtras([...profissionaisExtras, {
        id: `extra-${profissionaisExtras.length + 1}`,
        ...novoProfissional,
        foto: '/images/logo.jpg'
      }]);
      setNovoProfissional({ nome: '', especialidades: '', comissao: '40%' });
    }
  };

  const handleHorarioEstendidoChange = (campo, valor) => {
    setMensagemHorarioChave('');
    setHorarioEstendido({ ...horarioEstendido, [campo]: valor });
  };

  const handleSalvarHorarioEstendido = async () => {
    if (horarioEstendido.ativo && (!horarioEstendido.dataInicio || !horarioEstendido.dataFim)) {
      setMensagemHorarioChave('profissionais.preencherDatas');
      return;
    }
    setSalvandoHorario(true);
    setMensagemHorarioChave('');
    try {
      await salvarHorarioEstendido(horarioEstendido);
      setMensagemHorarioChave('profissionais.salvo');
    } catch (erro) {
      console.error('Erro ao salvar horário estendido:', erro);
      setMensagemHorarioChave('profissionais.erroSalvarHorario');
    } finally {
      setSalvandoHorario(false);
    }
  };

  return (
    <div className="page-container">
      <h2>{t('nav.profissionais')}</h2>

      <section className="form-section">
        <h3>{t('profissionais.horarioSalao')}</h3>
        <p style={{ fontSize: '13px', color: '#999', marginBottom: '10px' }}>
          {t('profissionais.horarioSalaoDesc')}
        </p>
        <table style={{ width: '100%', borderCollapse: 'collapse', marginBottom: '12px' }}>
          <tbody>
            {ORDEM_DIAS.map(dia => {
              const h = HORARIO_SALAO[dia];
              return (
                <tr key={dia} style={{ borderBottom: '1px solid #333' }}>
                  <td style={{ padding: '6px 8px' }}>{diasNomes[INDICE_DIA[dia]]}</td>
                  <td style={{ padding: '6px 8px' }}>
                    {h.aberto ? `${h.abertura} - ${h.fechamento}` : t('comum.fechado')}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p style={{ fontSize: '13px' }}>
          <strong>{t('profissionais.almoco')}</strong> {t('profissionais.almocoPorProfissional')}
        </p>
      </section>

      <section className="form-section">
        <h3>{t('profissionais.horarioEstendido')}</h3>
        <p style={{ fontSize: '13px', color: '#999', marginBottom: '12px' }}>
          {t('profissionais.horarioEstendidoDesc')}
        </p>

        {carregandoHorario ? (
          <p style={{ fontSize: '13px', color: '#999' }}>{t('login.carregando')}</p>
        ) : (
          <>
            <label style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '14px', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={horarioEstendido.ativo}
                onChange={(e) => handleHorarioEstendidoChange('ativo', e.target.checked)}
              />
              <strong>{horarioEstendido.ativo ? t('profissionais.ativado') : t('profissionais.desativado')}</strong>
            </label>

            <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', marginBottom: '14px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '12px', color: '#999', marginBottom: '4px' }}>{t('profissionais.abertura')}</label>
                <input
                  type="time"
                  value={horarioEstendido.abertura || '08:00'}
                  onChange={(e) => handleHorarioEstendidoChange('abertura', e.target.value)}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '12px', color: '#999', marginBottom: '4px' }}>{t('profissionais.dataInicio')}</label>
                <input
                  type="date"
                  value={horarioEstendido.dataInicio || ''}
                  onChange={(e) => handleHorarioEstendidoChange('dataInicio', e.target.value)}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '12px', color: '#999', marginBottom: '4px' }}>{t('profissionais.dataFim')}</label>
                <input
                  type="date"
                  value={horarioEstendido.dataFim || ''}
                  onChange={(e) => handleHorarioEstendidoChange('dataFim', e.target.value)}
                />
              </div>
            </div>

            <button
              type="button"
              className="btn-primary"
              onClick={handleSalvarHorarioEstendido}
              disabled={salvandoHorario}
            >
              {salvandoHorario ? t('comum.salvando') : t('comum.salvar')}
            </button>

            {mensagemHorarioChave && (
              <p style={{ fontSize: '13px', marginTop: '10px', color: mensagemHorarioChave === 'profissionais.salvo' ? '#4ade80' : '#f87171' }}>
                {t(mensagemHorarioChave)}
              </p>
            )}
          </>
        )}
      </section>

      <section className="form-section">
        <h3>{t('profissionais.novoProfissional')}</h3>
        <p style={{ fontSize: '12px', color: '#999', marginBottom: '10px' }}>
          {t('profissionais.novoProfissionalDesc')}
        </p>
        <form onSubmit={handleAdicionarProfissional}>
          <input
            type="text"
            name="nome"
            placeholder={t('profissionais.nomeProfissional')}
            value={novoProfissional.nome}
            onChange={handleInputChange}
            required
          />
          <input
            type="text"
            name="especialidades"
            placeholder={t('profissionais.especialidadesPlaceholder')}
            value={novoProfissional.especialidades}
            onChange={handleInputChange}
            required
          />
          <select
            name="comissao"
            value={novoProfissional.comissao}
            onChange={handleInputChange}
            required
          >
            <option value="40%">40% {t('profissionais.comissao').replace(':', '')}</option>
            <option value="30%">30% {t('profissionais.comissao').replace(':', '')}</option>
            <option value="50%">50% {t('profissionais.comissao').replace(':', '')}</option>
          </select>
          <button type="submit" className="btn-primary">{t('profissionais.adicionarProfissional')}</button>
        </form>
      </section>

      <section className="profissionais-grid">
        {PROFISSIONAIS.map((profissional) => (
          <div key={profissional.uuid} className="profissional-card">
            <img src={profissional.imagem} alt={profissional.nome} className="profissional-foto" />
            <div className="profissional-info">
              <h3>{profissional.nome}</h3>
              <p className="especialidades">{profissional.especialidades}</p>
              <div className="detalhes">
                <p><strong>{t('profissionais.horarioLabel')}</strong> {resumoSemanal(profissional.uuid)}</p>
                <button
                  type="button"
                  className="btn-primary"
                  style={{ marginTop: '4px', marginBottom: '8px', background: 'transparent', color: '#d4af37', border: '1px solid #d4af37' }}
                  onClick={() => setSemanalAberto(semanalAberto === profissional.uuid ? null : profissional.uuid)}
                >
                  🗓️ {t('profissionais.editarHorarioSemanal')} {semanalAberto === profissional.uuid ? '▲' : '▼'}
                </button>
                {semanalAberto === profissional.uuid && (
                  <div style={{ border: '1px solid #333', borderRadius: '8px', padding: '10px', marginBottom: '10px' }}>
                    <p style={{ fontSize: '12px', color: '#999', margin: '0 0 8px 0' }}>{t('profissionais.horarioSemanalDesc')}</p>
                    {[1, 2, 3, 4, 5, 6, 0].map(dow => {
                      const d = diaSemanalDe(profissional.uuid, dow, semanalEditado);
                      const salao = HORARIO_SALAO[ORDEM_DIAS_CHAVE[dow]];
                      return (
                        <div key={dow} style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', padding: '6px 0', borderBottom: '1px solid #2a2a2a' }}>
                          <strong style={{ width: '82px', fontSize: '13px' }}>{diasNomes[dow]}</strong>
                          <select
                            value={d.modo}
                            onChange={(e) => alterarDiaSemanal(profissional.uuid, dow, 'modo', e.target.value)}
                            style={{ width: 'auto', marginBottom: 0 }}
                          >
                            <option value="padrao">
                              {t('profissionais.modoPadrao')} ({salao.aberto ? `${salao.abertura}-${salao.fechamento}` : t('comum.fechado')})
                            </option>
                            <option value="proprio">{t('profissionais.modoProprio')}</option>
                            <option value="fechado">{t('profissionais.modoFechado')}</option>
                          </select>
                          {d.modo === 'proprio' && (
                            <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                              <input type="time" value={d.abertura} onChange={(e) => alterarDiaSemanal(profissional.uuid, dow, 'abertura', e.target.value)} style={{ width: 'auto', marginBottom: 0 }} />
                              <span>-</span>
                              <input type="time" value={d.fechamento} onChange={(e) => alterarDiaSemanal(profissional.uuid, dow, 'fechamento', e.target.value)} style={{ width: 'auto', marginBottom: 0 }} />
                            </span>
                          )}
                        </div>
                      );
                    })}
                    <button
                      type="button"
                      className="btn-primary"
                      style={{ marginTop: '10px' }}
                      onClick={() => handleSalvarSemanal(profissional.uuid)}
                      disabled={salvandoSemanal === profissional.uuid || !semanalMudou(profissional.uuid)}
                    >
                      {salvandoSemanal === profissional.uuid ? t('comum.salvando') : t('profissionais.salvarHorarioSemanal')}
                    </button>
                    {mensagemSemanal[profissional.uuid] && (
                      <p style={{ fontSize: '12px', marginTop: '6px', color: mensagemSemanal[profissional.uuid] === t('profissionais.comissaoSalva') ? '#4ade80' : '#f87171' }}>
                        {mensagemSemanal[profissional.uuid]}
                      </p>
                    )}
                  </div>
                )}
                <label style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '8px' }}>
                  <strong>{t('profissionais.comissao')}</strong>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="1"
                    value={comissoesEditadas[profissional.uuid] ?? COMISSAO_PADRAO}
                    onChange={(e) => handleComissaoInputChange(profissional.uuid, e.target.value)}
                    style={{ width: '70px' }}
                  />
                  <span>%</span>
                </label>
                <button
                  type="button"
                  className="btn-primary"
                  style={{ marginTop: '8px' }}
                  onClick={() => handleSalvarComissao(profissional.uuid)}
                  disabled={salvandoComissao === profissional.uuid || Number(comissoesEditadas[profissional.uuid]) === Number(comissoes[profissional.uuid] ?? COMISSAO_PADRAO)}
                >
                  {salvandoComissao === profissional.uuid ? t('comum.salvando') : t('profissionais.salvarComissao')}
                </button>
                {mensagemComissao[profissional.uuid] && (
                  <p style={{ fontSize: '12px', marginTop: '6px', color: mensagemComissao[profissional.uuid] === t('profissionais.comissaoSalva') ? '#4ade80' : '#f87171' }}>
                    {mensagemComissao[profissional.uuid]}
                  </p>
                )}
                <label style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '12px', flexWrap: 'wrap' }}>
                  <strong>{t('profissionais.almoco')}</strong>
                  <input
                    type="time"
                    value={almocoDe(profissional.uuid, horariosAlmocoEditados).inicio}
                    onChange={(e) => handleAlmocoInputChange(profissional.uuid, 'inicio', e.target.value)}
                  />
                  <span>-</span>
                  <input
                    type="time"
                    value={almocoDe(profissional.uuid, horariosAlmocoEditados).fim}
                    onChange={(e) => handleAlmocoInputChange(profissional.uuid, 'fim', e.target.value)}
                  />
                </label>
                <button
                  type="button"
                  className="btn-primary"
                  style={{ marginTop: '8px' }}
                  onClick={() => handleSalvarAlmoco(profissional.uuid)}
                  disabled={salvandoAlmoco === profissional.uuid || JSON.stringify(almocoDe(profissional.uuid, horariosAlmocoEditados)) === JSON.stringify(almocoDe(profissional.uuid, horariosAlmoco))}
                >
                  {salvandoAlmoco === profissional.uuid ? t('comum.salvando') : t('profissionais.salvarAlmoco')}
                </button>
                {mensagemAlmoco[profissional.uuid] && (
                  <p style={{ fontSize: '12px', marginTop: '6px', color: mensagemAlmoco[profissional.uuid] === t('profissionais.comissaoSalva') ? '#4ade80' : '#f87171' }}>
                    {mensagemAlmoco[profissional.uuid]}
                  </p>
                )}
              </div>
            </div>
          </div>
        ))}

        {profissionaisExtras.map((profissional) => (
          <div key={profissional.id} className="profissional-card">
            <img src={profissional.foto} alt={profissional.nome} className="profissional-foto" />
            <div className="profissional-info">
              <h3>{profissional.nome}</h3>
              <p className="especialidades">{profissional.especialidades}</p>
              <div className="detalhes">
                <p><strong>{t('profissionais.comissao')}</strong> {profissional.comissao} {t('profissionais.comissaoNaoSalvo')}</p>
              </div>
            </div>
          </div>
        ))}
      </section>
    </div>
  );
}

export default Profissionais;
