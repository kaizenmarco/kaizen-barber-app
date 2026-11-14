# Estúdio de Conteúdo Kaizen — 1 gravação, 10 vídeos

Este é o seu "estúdio" para fazer o que aparece no reel: **gravar uma vez, com o celular
parado, e o Claude transformar o mesmo take em várias versões** (outros ângulos, outra
luz, outro cenário, outra roupa) usando a Runway, que já está conectada a este Claude.

---

## 1. O que o vídeo mostra (e o que está por trás)

| No vídeo | O que é na prática |
|---|---|
| "Câmera parada vira produção de cinema" | Um take fixo é reeditado por IA de vídeo (Runway **Aleph**) |
| Novos ângulos (de cima, de lado, close no rosto) mantendo o gesto da mão | Edição "muda só o que você pede e preserva o resto": movimento, boca, tempo |
| Dia vira noite, luz quente atrás, clima azul | Re-iluminação (relight) por prompt |
| Levanta da poltrona e aparece na montanha de neve, roupa e objetos mudam juntos | Troca de cenário/figurino por prompt |
| "Claude conectado direto na Kairogen" | Claude orquestrando uma plataforma de IA de vídeo via conector (MCP). **Você já tem o equivalente: o conector Runway** |
| "Grava uma vez, sai com 10 vídeos pra testar no mesmo dia" | Mesma fala em 10 visuais diferentes → testar qual gancho visual performa melhor |

## 2. O que já está pronto e o que falta

- ✅ Runway conectada ao Claude (workspace "Marco Antonio").
- ✅ Estrutura de pastas, modelos de roteiro, checklist e biblioteca de prompts (esta pasta).
- ⚠️ **Falta: plano pago na Runway.** Hoje a conta está no plano Free (65 créditos), que só
  gera imagens. Edição de vídeo exige plano pago.

**Quanto custa na prática** (edição de vídeo ≈ 28 créditos por segundo, mínimo 56):

| Plano | Créditos/mês | Dá para editar aprox. |
|---|---|---|
| Standard (US$ 15) | 625 | ~22 s de vídeo por mês (ex.: 2 versões de um clipe de 10 s) |
| Pro (US$ 35) | 2.250 | ~80 s por mês (ex.: 8 versões de 10 s) |
| Max (US$ 95) | 9.500 | ~5 min por mês |

👉 Recomendação para começar: **Pro**, gravando clipes curtos (8–12 s) e transformando só
os melhores trechos (o gancho dos primeiros segundos é onde a troca visual mais rende).

## 3. As pastas

```
conteudo/
├── 00-modelos/            checklist de gravação, banco de ideias
├── 01-roteiros/           um arquivo .md por vídeo (copie o _MODELO)
├── 02-gravacoes-brutas/   seus vídeos originais (NÃO vão para o Git)
├── 03-prompts/            biblioteca de prompts de transformação prontos
├── 04-editados/           versões geradas pela IA (NÃO vão para o Git)
└── 05-publicados/         registro do que foi postado + resultados
```

> Vídeos são pesados: o `.gitignore` desta pasta impede que eles subam para o GitHub.
> Guarde os arquivos de vídeo no celular/computador e, de backup, numa pasta do Google
> Drive com a mesma estrutura (o Claude também está conectado ao seu Drive).

**Nome dos arquivos** (para o Claude achar tudo fácil):
`AAAA-MM-DD_tema_take01.mp4` → ex.: `2026-11-20_degrade-navalhado_take01.mp4`
Editados: `2026-11-20_degrade-navalhado_v03-neve.mp4`

## 4. Passo a passo completo

1. **Ideia** → escolha uma em `00-modelos/banco-de-ideias.md` (ou peça ao Claude:
   *"me dê 5 ideias de reel para a Kaizen essa semana"*).
2. **Roteiro** → copie `01-roteiros/_MODELO-roteiro.md`, ou peça:
   *"escreva o roteiro do reel X usando o modelo da pasta conteudo"*.
   (Existe a skill `ig-reel` que gera ganchos pontuados, roteiro falado e texto na tela.)
3. **Gravação** → siga `00-modelos/checklist-gravacao.md` à risca. As regras técnicas
   importam: **1080p, 30 fps, câmera travada, clipes de até 30 s**.
4. **Envio ao Claude** → anexe o vídeo na conversa (como você fez com este reel) e diga:
   *"transforma esse take em 4 versões: close no rosto, noite com luz quente, cenário
   japonês tradicional, e barbearia futurista"*.
5. **Prévia** → o Claude extrai um quadro, aplica a mudança numa imagem e te mostra
   **antes** de gastar créditos com o vídeo. Você aprova ou ajusta.
6. **Geração** → aprovado, a Runway gera o vídeo. O Claude te devolve o link; salve em
   `04-editados/`.
7. **Montagem** → no CapCut/InShot: original embaixo + versão IA em cima (como no reel),
   ou corte direto entre versões. Legenda grande, amarela, palavra a palavra.
8. **Legenda e publicação** → peça ao Claude a legenda (skill `ig-human` tira "cara de IA"
   do texto) e anote em `05-publicados/registro.md`.
9. **Análise** → depois de 48 h, anote alcance/salvamentos e diga ao Claude:
   *"compara os resultados do registro e me diz qual versão visual funcionou melhor"*.

## 5. Frases prontas para usar com o Claude

- "Lê a pasta conteudo e me ajuda a planejar os reels da semana."
- "Escreve 10 ganchos para um reel sobre [tema] para a Kaizen."
- "Transforma este vídeo usando o prompt 'Noite com neon' da biblioteca."
- "Gera a capa (thumbnail) desse reel com o título '[título]'."
- "Atualiza o registro de publicados com esses números: ..."
