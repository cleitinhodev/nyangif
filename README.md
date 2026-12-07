# NyanGIF

Visualizador de GIFs, WebP animado e APNG para Windows, focado em uma biblioteca em mosaico e no uso cuidadoso de memória: **somente os arquivos visíveis na tela ficam animados**.

Versão **0.2.2** · feito por [cleitinhodev](https://github.com/cleitinhodev) / [Bugzinho](https://www.bugzinho.com/)

## Recursos

- Grade em mosaico justificado (quebra-cabeça) após escolher uma pasta
- Animação apenas dos itens visíveis; os que saem da tela voltam a uma miniatura parada
- Entrada/saída suave (fade + leve deslocamento) sem forçar a decodificação de GIFs fora da tela
- Visualizador com zoom, tela cheia, quadro a quadro, velocidade (0,25×–4×) e exportação do quadro atual em PNG
- Favoritos, coleções/tags manuais, pastas recentes e atalhos na barra lateral
- Busca por nome, tamanho, duração e resolução (metadados em cache)
- Recortar (tempo e área) e exportar um GIF editado; ajustar velocidade e exportar
- Extrair todos os quadros como PNG
- Converter GIF ↔ WebP animado / MP4 (requer [ffmpeg](https://ffmpeg.org/) no PATH)
- Prévia só no hover (opcional), comparação lado a lado, detecção de duplicados (SHA-256)
- Arrastar um arquivo para fora do app ou copiar para outra pasta
- Atalhos na grade: setas, Enter para abrir, `F` favorito, `/` busca
- Temas claro e escuro (roxo neon do ícone) e controle de densidade do mosaico
- Idiomas: Português (Brasil), English, Español, 日本語

## Sobre / links

- Site: https://www.bugzinho.com/
- Repositório: https://github.com/cleitinhodev/nyangif
- Donate: https://www.bugzinho.com/donate

## Como executar (desenvolvimento)

Requer Node.js 18+.

```bash
npm install
npm start
```

Testes ponta a ponta (Linux, com display virtual):

```bash
Xvfb :99 -screen 0 1440x900x24 &
DISPLAY=:99 xfwm4 &
DISPLAY=:99 npm test
```

## Empacotar para Windows

```bash
npm run dist
```

Gera instalador NSIS, executável portátil e zip em `dist/`. O Windows pode avisar no SmartScreen (app ainda sem assinatura digital): use **Mais informações** → **Executar assim mesmo**.

### Conversão MP4 / WebP

A extração de quadros e a exportação de GIF (recorte/velocidade) funcionam sem extras. A conversão para **MP4** e **WebP animado** usa o `ffmpeg` instalado no sistema. Se ele não estiver no PATH, o app avisa e as demais funções seguem normais.

## Diagnóstico de problemas

- Erros (com stack trace) ficam em `nyangif.log`, na pasta de dados do app. No Windows: `%APPDATA%\NyanGIF\nyangif.log` (o arquivo anterior vira `nyangif.log.old` ao passar de 2 MB).
- `Ctrl+Shift+I` abre as ferramentas de desenvolvedor (DevTools).
- GIFs são decodificados por um decodificador JavaScript próprio (`src/renderer/gifdecoder.js`); WebP/APNG usam o `ImageDecoder` do Chromium, com tempo limite e reserva para imagem estática.

## Novidades da 0.2.2

- Esc sai da tela cheia em qualquer tela (primeiro Esc só sai da tela cheia; no visualizador, o segundo Esc fecha o GIF). F11 continua alternando. Vale mesmo com o foco no slider ou nos botões, e também se o atalho for tratado no processo principal.
- Ao entrar em tela cheia, aparece no topo o aviso “Pressione Esc para sair da tela cheia” (traduzido) por 5 segundos, depois some em fade. O botão de sair permanece visível.
- Corrigido um condicionamento de corrida no mosaico: alguns tiles visíveis às vezes não começavam a animar (IntersectionObserver disparava “fora da tela” quando o tile ainda não estava no DOM).

## Novidades da 0.2.1

- Corrigido: ao clicar em um GIF, o visualizador (e a tela Comparar) abriam fora da área visível da janela, abaixo da biblioteca. Agora são sobreposições de tela inteira.
- Leitura dos arquivos do visualizador/comparar via IPC (sem `fetch` no protocolo customizado), tempos limite em todas as etapas de abertura e aviso de erro na tela.
- Log de erros `nyangif.log` e atalho `Ctrl+Shift+I`.

## Licença

MIT © 2026 cleitinhodev

---

## English

**NyanGIF** is a Windows-focused viewer for GIFs, animated WebP and APNG. Pick a folder to build a justified mosaic library. Only on-screen items keep their animation decoded; off-screen tiles unload the animated file and show a still thumbnail. Entrance/exit fades are CSS-only and do not force GIF decode.

Also included: favorites and collections, advanced search, recent folders, crop/speed export, frame extraction, optional ffmpeg conversion to WebP/MP4, hover-only preview, side-by-side compare, duplicate detection, drag-out, keyboard shortcuts, light/dark neon themes, and UI in pt-BR, en, es and ja.

Links: [website](https://www.bugzinho.com/) · [repository](https://github.com/cleitinhodev/nyangif) · [donate](https://www.bugzinho.com/donate)
