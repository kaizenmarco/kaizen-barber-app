// Capa do Reel 03 (Noé). Texto e objetos dentro da faixa 3:4 que aparece no perfil (y ≈ 285–1635).
window.ROTEIRO = {
  nome: 'capa-03-noe',
  tema: 'antigo',
  cenas: [
    { dur: 3, fundo: 'mar', textoY: 330,
      linhas: [
        { txt: 'A ARCA', estilo: 'branco', tam: 170, em: 0 },
        { txt: 'NÃO TINHA', estilo: 'branco', tam: 150, em: 0 },
        { txt: 'LEME', estilo: 'lime', tam: 300, em: 0 },
      ],
      objetos: [
        { img: 'leme', anim: 'pop', y: 1190, x: 830, h: 340, em: 0, rot: 12 },
        { img: 'arca', anim: 'pop', y: 1310, x: 470, h: 480, em: 0 },
      ],
      widgets: [{ tipo: 'proibido', y: 1190, x: 830, tam: 185, em: 0 }] },
  ],
};
