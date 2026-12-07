# NyanGIF

Visualizador de GIFs, WebP animado e APNG para Windows, focado em uma biblioteca em mosaico e no uso cuidadoso de memória: **somente os arquivos visíveis na tela ficam animados**.

Versão **0.3.0** · feito por [cleitinhodev](https://github.com/cleitinhodev) / [Bugzinho](https://www.bugzinho.com/)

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
- **WebP animado com os mesmos recursos do GIF** (biblioteca, visualizador, edição, IA, importação pela web)
- Copiar arquivo / quadro para a área de transferência, lixeira interna com restauração, apresentação de slides
- Reprodução normal, reversa, vai-e-volta e laço A–B; avaliação de 1 a 5 estrelas; filtro por cor dominante
- Pastas monitoradas, criar animação a partir de imagens ou vídeo, juntar animações, legenda, otimização
- Importação pela web (link único ou em lote, no estilo do Yomuchu) e ferramentas de IA (RIFE, Real-ESRGAN, waifu2x)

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
DISPLAY=:99 npm test          # as três suítes abaixo
DISPLAY=:99 node tests/e2e.js      # biblioteca, memória, visualizador (0.2.x)
DISPLAY=:99 node tests/e2e-030.js  # WebP, recursos novos e importação pela web (servidor HTTP local)
DISPLAY=:99 node tests/e2e-ai.js   # IA: pacotes oficiais servidos por um servidor local (GIFLIB_AI_CACHE)
```

Os testes nunca acessam sites reais. Requerem Python 3 com Pillow e ffmpeg; o de IA usa uma cópia local dos zips oficiais (padrão `/workspace/nyangif-ai-cache`) e Vulkan (lavapipe serve).

## Empacotar para Windows

```bash
npm run dist
```

Gera instalador NSIS, executável portátil e zip em `dist/`. O Windows pode avisar no SmartScreen (app ainda sem assinatura digital): use **Mais informações** → **Executar assim mesmo**.

### Conversão MP4 / WebP

A extração de quadros e a exportação editada em **GIF ou WebP animado** funcionam sem extras. A conversão rápida para **MP4**/**WebP** e “criar a partir de vídeo” usam o `ffmpeg` instalado no sistema. Se ele não estiver no PATH, o app avisa (com o link para baixar) e as demais funções seguem normais.

### Exportar editado em WebP animado

No visualizador, **Exportar editado…** (também usado para recorte, escala, velocidade, paleta e legenda) grava **GIF ou WebP animado**. Se o arquivo aberto é WebP, o formato já vem como WebP. O WebP é codificado pela libwebp compilada para WebAssembly (`src/renderer/vendor/webp`, [wasm-webp](https://github.com/nieyuyao/webp-wasm), MIT) num worker, sem ffmpeg; qualidade 1–100 ou sem perdas. As durações de todos os quadros são preservadas (inclusive a do último). Para proteger a memória, animações acima de ~600 MB de quadros brutos pedem GIF ou escala menor.

WebP → MP4 também funciona: como o ffmpeg não lê WebP animado, o app decodifica um quadro por vez e o ffmpeg só codifica o vídeo, com os tempos exatos.

## Diagnóstico de problemas

- Erros (com stack trace) ficam em `nyangif.log`, na pasta de dados do app. No Windows: `%APPDATA%\NyanGIF\nyangif.log` (o arquivo anterior vira `nyangif.log.old` ao passar de 2 MB).
- `Ctrl+Shift+I` abre as ferramentas de desenvolvedor (DevTools).
- GIFs são decodificados por um decodificador JavaScript próprio (`src/renderer/gifdecoder.js`); WebP/APNG usam o `ImageDecoder` do Chromium, com tempo limite e reserva para imagem estática.

## Novidades da 0.3.0

### A. WebP animado igual ao GIF
- Biblioteca (só os visíveis animam), visualizador quadro a quadro, velocidade, reverso, exportar quadro, recorte de tempo e área, extrair quadros, comparar, exportar editado, IA, importação pela web.
- Decodificação: `ImageDecoder` do Chromium; reserva com **libwebp (WASM)** para WebP animado quando o `ImageDecoder` falha (mesmos quadros e tempos).
- Exportar editado grava **WebP animado** (ver acima). WebP → MP4 sem depender do ffmpeg ler WebP.

### B. Recursos
- **Copiar arquivo** (`Ctrl+C`; no Windows, lista de arquivos CF_HDROP via PowerShell, com reserva `FileNameW`) e **copiar quadro** como imagem (`Ctrl+Shift+C`).
- **Lixeira interna** (`Delete`): os arquivos vão para `<biblioteca>/.nyangif-trash` e podem ser restaurados; esvaziar manda para a Lixeira do Windows.
- **Apresentação** (`F5`): intervalo, esperar o fim da animação, ordem aleatória; só 2 imagens carregadas e a biblioteca pausada.
- **Modos** (`R`): normal → reverso → vai-e-volta; **laço A–B** (`A`, `B`, `X` limpa). O intervalo e o modo valem também para exportar.
- **Estrelas** 1–5 (teclas `1`–`5` no tile, `0` limpa; no visualizador, clique nas estrelas), ordenar e filtrar; **cor dominante** automática com filtro por cor.
- **Pasta monitorada**: arquivos novos/apagados aparecem sozinhos.
- **Otimizar**: paleta reduzida/com perdas, remover quadros repetidos (tempos somados), escala; **legenda** com posição e tamanho.
- **Criar** a partir de imagens ou de vídeo (ffmpeg; se não houver, o app explica como instalar) e **juntar** animações (uma fonte decodificada por vez).
- Associação de arquivos **.gif/.webp** (“Abrir com”) e instância única (o segundo clique abre na janela já aberta).
- **Verificar atualizações**: electron-updater incluído, mas **desativado enquanto o repositório for privado** (o app explica isso). Nenhuma versão é publicada automaticamente.

### C. Importação pela web (no estilo do Yomuchu)
- **Link único**: mapeia `img`/`srcset` (só a maior), `data-*` preguiçosos, links, `og:image`, CSS `url()` e URLs em JSON; grade de prévia (só as visíveis carregam), só animados, duplicados por hash, baixar selecionados ou todos, subpasta com o título da página.
- **Lote**: lista de links ou **sequência** com `{n}` (número/letra, início, fim, passo, zeros à esquerda); fila com progresso e ETA, nomes (original ou numerados), nomes seguros, limite de 500 links (confirmação acima de 100), falhas listadas com **Tentar de novo**, **Cancelar** e **Retomar** lote interrompido.
- **Renderizar a página** (opcional): abre o site numa janela oculta e isolada (sandbox, sem acesso ao app) para achar imagens inseridas por script.
- Respeita o site: sem contornar login ou captcha (mostra mensagem clara), 3 downloads em paralelo com pausa entre páginas, limites de tamanho e tempo.

### D. Ferramentas de IA
- **RIFE** (interpolação 2×/4×), **Real-ESRGAN** (2×/3×/4×, anime ou geral) e **waifu2x** (2×, redução de ruído).
- Baixadas na primeira vez dos **releases oficiais no GitHub** (nihui/rife-ncnn-vulkan, xinntao/Real-ESRGAN, nihui/waifu2x-ncnn-vulkan) e **conferidas por tamanho e SHA-256** antes de instalar em `%APPDATA%\NyanGIF\ai-tools`. Podem ser removidas no próprio diálogo.
- Progresso, ETA, cancelar, prévia **antes/depois** e salvar como GIF ou WebP. RIFE divide os tempos de cada quadro pelo fator.
- Precisa de GPU com Vulkan; sem Vulkan, Real-ESRGAN/waifu2x mostram uma mensagem explicando (atualizar driver) e o RIFE roda na CPU (mais lento).

### Limitações conhecidas
- RIFE ignora a transparência (o resultado sai opaco); Real-ESRGAN/waifu2x tratam o alfa à parte.
- WebP animado muito grande (> ~600 MB de quadros brutos) não é exportado como WebP: use GIF ou reduza a escala.
- O MP4 gerado a partir de WebP tem uma cópia de 1 ms do último quadro (necessária para manter a duração dele).
- A cópia de arquivos para a área de transferência só foi testada no Linux (lista `text/uri-list`); o caminho do Windows (PowerShell/CF_HDROP) segue a API documentada, mas não pôde ser executado aqui.
- As ferramentas de IA foram testadas no Linux com Vulkan por software (lavapipe); os pacotes Windows têm URL, tamanho e SHA-256 verificados, mas não foram executados.
- Atualização automática fica desligada até o repositório ser público.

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

### What's new in 0.3.0

- **A. Animated WebP parity with GIF**: library, frame-by-frame viewer, speed, reverse, frame export, time/area crop, frame extraction, compare, editing, AI and web import. Chromium `ImageDecoder` with a vendored **libwebp (WASM, MIT)** fallback. *Export edited…* writes **animated WebP** (quality 1–100 or lossless, all frame durations preserved) or GIF; WebP → MP4 works even though ffmpeg cannot read animated WebP.
- **B. Features**: copy file (`Ctrl+C`, CF_HDROP on Windows) and copy frame (`Ctrl+Shift+C`); internal trash with restore (`Delete`); slideshow (`F5`); reverse / ping-pong (`R`) and A–B loop (`A`/`B`/`X`); 1–5 star ratings with sort/filter; automatic dominant-colour tags with a filter; watched folders; optimize (lossy palette, duplicate-frame removal, scale); text caption; merge; create from images or video (ffmpeg detected and explained); `.gif`/`.webp` file associations with single-instance open; electron-updater bundled but disabled while the repository is private.
- **C. Web import (Yomuchu-like)**: single page mapping with a lazy preview grid, hash dedupe, batch lists and `{n}` sequences, queue with progress/ETA, naming, safe names, limits, retry, cancel, resume, failure list, and an optional sandboxed hidden-window render mode. Never bypasses logins or captchas.
- **D. AI tools**: RIFE (2×/4×), Real-ESRGAN and waifu2x, downloaded on first use from the official GitHub releases and verified by size and SHA-256; progress, ETA, cancel, before/after preview; clear message without Vulkan (RIFE falls back to CPU).
- Known limitations: RIFE drops alpha; very large WebP exports (> ~600 MB raw frames) ask for GIF or a smaller scale; Windows clipboard and Windows AI binaries were verified by URL/hash but not executed in CI; auto-update stays off while the repo is private.

Links: [website](https://www.bugzinho.com/) · [repository](https://github.com/cleitinhodev/nyangif) · [donate](https://www.bugzinho.com/donate)
