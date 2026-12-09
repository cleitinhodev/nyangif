<p align="center"><img src="build/icon.png" width="96" alt="NyanGIF"></p>

# NyanGIF

**Português** · [English](README.en.md)

Visualizador e editor de **GIF, WebP animado e APNG** para **Windows e Linux**. Organiza suas animações numa biblioteca em mosaico, abre cada uma quadro a quadro, edita, converte e melhora com IA. A memória fica sob controle porque **só as animações visíveis na tela ficam animadas**.

Versão **1.0.0** (estável) · feito por **CleitinhoDEV** / [Bugzinho](https://www.bugzinho.com/) · [Donate](https://www.bugzinho.com/donate)

![Biblioteca em mosaico](docs/screenshots/biblioteca.webp)

## Download

Baixe na página da [última versão](https://github.com/cleitinhodev/nyangif/releases/latest):

| Sistema | Arquivo | Observação |
|---|---|---|
| Windows 10/11 (64 bits) | `NyanGIF-1.0.0-instalador-x64.exe` | Instalador (português ou inglês). |
| Windows | `NyanGIF-1.0.0-portatil-x64.exe` | Portátil: roda sem instalar. |
| Windows | `NyanGIF-1.0.0-win-x64.zip` | Pasta pronta, sem instalador. |
| Linux (x64) | `NyanGIF-1.0.0-linux-x86_64.AppImage` | `chmod +x` e execute. Sem FUSE: `--appimage-extract-and-run`. |
| Debian/Ubuntu | `NyanGIF-1.0.0-linux-amd64.deb` | `sudo apt install ./NyanGIF-1.0.0-linux-amd64.deb` |
| Linux (x64) | `NyanGIF-1.0.0-linux-x64.tar.gz` | Extraia e rode `./nyangif`. |
| Scripts de exemplo | `NyanGIF-1.0.0-scripts-exemplo.zip` | Modelos de script para o painel Melhorar. |

Confira os downloads com o `SHA256SUMS.txt` da release (`sha256sum -c SHA256SUMS.txt`). O app ainda não tem assinatura digital, então o Windows pode avisar no SmartScreen: clique em **Mais informações → Executar assim mesmo**.

## Recursos

- **Biblioteca em mosaico justificado**: escolha uma pasta (com ou sem subpastas). Só os itens visíveis animam; os que saem da tela voltam a uma miniatura parada.
- **Barra lateral recolhível**: a seta no topo esconde a barra e a grade ocupa o espaço. A seta fina na borda esquerda traz a barra de volta. Também funciona com `Ctrl+B`, e o estado fica salvo.
- Favoritos, coleções/tags, pastas recentes, atalhos, estrelas (1–5), filtro por cor dominante, busca por nome/tamanho/duração/resolução e detecção de duplicados.
- **Visualizador** com zoom, tela cheia, quadro a quadro, velocidade 0,25×–4×, reverso, vai-e-volta, laço A–B, exportar quadro em PNG, copiar arquivo ou quadro, comparar lado a lado e apresentação de slides.
- **Edição**: recortar tempo e área, escala, velocidade, paleta, legenda, otimizar, juntar animações, criar a partir de imagens ou vídeo e extrair quadros. Exporta em **GIF ou WebP animado** e preserva os tempos.
- Converter GIF ↔ WebP ↔ MP4 (o MP4 e o "criar a partir de vídeo" usam o [ffmpeg](https://ffmpeg.org/) instalado).
- **Importar da web**: link único ou em lote, com prévia e limites. O app respeita o site e nunca contorna login ou captcha.
- **Painel Melhorar**: com IA (RIFE, Real-ESRGAN, Real-CUGAN, waifu2x), sem IA (Lanczos, pixel art Scale2x/3x, nitidez, redução de ruído, interpolação) e **scripts personalizados**.
- Lixeira interna com restauração, pastas monitoradas e associação de arquivos `.gif`/`.webp`.
- **Idioma automático**: segue o idioma do sistema (português ou inglês; espanhol e japonês também estão incluídos). Sem tradução para o idioma do sistema, usa inglês. Para escolher à mão, use **Configurações → Idioma**: Automático (sistema), Português, English…
- Temas escuro e claro (roxo neon).

| Barra lateral recolhida | Visualizador |
|---|---|
| ![Barra lateral recolhida](docs/screenshots/barra-recolhida.webp) | ![Visualizador](docs/screenshots/visualizador.webp) |

## Como usar

1. Abra o NyanGIF e clique em **Selecionar pasta**. Marque **Incluir subpastas** se quiser.
2. Role a grade: só o que está na tela anima. Passe o mouse para ver detalhes. Use `F` para favoritar, `1`–`5` para dar estrelas e `/` para buscar.
3. Clique numa animação para abrir o visualizador. Lá, `Espaço` pausa, `←`/`→` andam quadro a quadro, `↑`/`↓` trocam de arquivo, `[`/`]` mudam a velocidade, `F` ou `F11` alterna a tela cheia e `Esc` fecha.
4. Precisa de mais espaço? Clique na seta **‹** no topo da barra lateral (ou `Ctrl+B`) e use a seta **›** na borda para trazer a barra de volta.
5. No visualizador, **Exportar editado…** recorta e converte, e **Melhorar** amplia, interpola e limpa.

## Melhorar com IA

No visualizador, clique em **Melhorar** (ou use o menu **Ferramentas → Melhorar…**):

- **RIFE** cria quadros intermediários (2×/4×) para a animação ficar mais fluida.
- **Real-ESRGAN**, **Real-CUGAN** e **waifu2x** ampliam 2×–4× com redução de ruído.
- As ferramentas são baixadas no primeiro uso das **releases oficiais no GitHub**, já na versão do seu sistema (Windows ou Linux), e conferidas por **tamanho e SHA-256**.
- Antes de cada trabalho, o app testa a placa de vídeo. Se a placa devolver imagem cinza, distorcida ou preta, ele tenta blocos menores, depois outra placa e por fim o processador. Você também pode escolher a placa e usar **Testar placa**.
- **Abrir pasta dos modelos** abre a pasta raiz das ferramentas e modelos (e cria a pasta, se não existir). Modelos extras colocados ali aparecem sozinhos na lista:
  - Real-ESRGAN: um par `nome.param` + `nome.bin` em `realesrgan-0.2.5.0/models/`. A escala vem do nome (`2x-…`, `…_x3`); sem indicação no nome, vale 4×.
  - RIFE: uma pasta `rife-…` com `flownet.param` e `flownet.bin` dentro de `rife-20221029/`.
- Métodos **sem IA** funcionam em qualquer PC, sem download.

![Painel Melhorar](docs/screenshots/melhorar.webp)

## Scripts personalizados

Ligue ao painel Melhorar **os seus próprios modelos ou processadores**, em Python, Node.js, um executável ou o que preferir. O NyanGIF entrega os quadros, mostra o progresso, confere a saída e monta o resultado.

> ⚠️ **Scripts de terceiros podem ser perigosos.** Um script roda no seu computador com as suas permissões e pode ler, alterar ou apagar arquivos. Rode apenas scripts que você escreveu ou que vêm de quem você confia. **Você é totalmente responsável** pelos scripts que instalar e executar. Antes do primeiro uso, o app pede que você marque a caixa de aceite, e a confirmação aparece de novo a cada instalação.

- **Melhorar → Scripts personalizados**: **Abrir pasta de scripts**, **Instalar script…** (a partir de um `nyangif-script.json` ou de um `.zip`), **Instalar exemplos** e **Recarregar**.
- Cada script é uma pasta com um manifesto `nyangif-script.json`, com estes campos:
  - nome e descrição;
  - tipo: `upscale`, `interpolate` ou `filter`;
  - comando para cada sistema;
  - escalas ou fatores, parâmetros e tempo limite.
- O app chama o comando com `--input <pasta> --output <pasta> --job <job.json>` (e `--scale N` / `--factor N`):
  - a entrada são PNGs RGBA de 8 bits `00000000.png`… acompanhados de um `job.json` com os tempos de cada quadro, o fps e o tamanho;
  - o script grava os PNGs na pasta de saída e pode informar novos tempos em `result.json`;
  - o progresso vai pelo stdout (`PROGRESS 3/10`, `MESSAGE …`, `ERROR …`);
  - códigos de saída: `0` ok, `2` entrada recusada, `3` dependência ausente.
- Os exemplos (`NyanGIF-1.0.0-scripts-exemplo.zip` ou **Instalar exemplos**) cobrem um filtro de cores e uma interpolação por mistura, os dois sem dependências (usam o Node.js embutido no app), e uma ampliação em Python puro com `run.bat`/`run.sh`.
- O contrato completo está em [docs/SCRIPTS.md](docs/SCRIPTS.md) (português e inglês).

![Scripts personalizados](docs/screenshots/scripts.webp)

## Em inglês / English UI

![Interface em inglês, tema claro](docs/screenshots/interface-ingles.webp)

## Compilar a partir do código

Requer **Node.js 20+** (testado com Node 22) e Git.

```bash
git clone https://github.com/cleitinhodev/nyangif.git
cd nyangif
npm ci
npm start                  # roda o app
npm run dist               # Windows: instalador NSIS, portátil e zip em dist/
npm run dist:linux         # Linux: AppImage, tar.gz e .deb em dist/
```

No Linux, o build do Windows usa o Wine (`wine` + `wine32`). Os testes de ponta a ponta usam um display virtual e nunca acessam sites reais. Eles precisam de Python 3 com Pillow e do ffmpeg:

```bash
Xvfb :97 -screen 0 1440x900x24 &
DISPLAY=:97 npm test       # unidade + ponta a ponta (biblioteca, 0.3.x, Melhorar, IA, 1.0.0)
DISPLAY=:97 npm run test:100   # só as novidades da 1.0.0
```

O teste de IA usa uma cópia local dos zips oficiais (`GIFLIB_AI_CACHE`, padrão `/workspace/nyangif-ai-cache`) e Vulkan (lavapipe serve).

## Diagnóstico de problemas

- Os erros ficam em `nyangif.log`, na pasta de dados do app: `%APPDATA%\NyanGIF\` no Windows e `~/.config/NyanGIF/` no Linux.
- `Ctrl+Shift+I` abre as ferramentas de desenvolvedor.
- Linux: as ferramentas de IA precisam de um driver Vulkan (`libvulkan1` + `mesa-vulkan-drivers`). Sem Vulkan, use o RIFE/Real-CUGAN no processador ou os métodos sem IA.

## Histórico

As novidades das versões anteriores estão em [docs/CHANGELOG.md](docs/CHANGELOG.md).

## Créditos e links

- Feito por **CleitinhoDEV** ([cleitinhodev](https://github.com/cleitinhodev)) / **Bugzinho**
- Site: https://www.bugzinho.com/
- Donate: https://www.bugzinho.com/donate
- Repositório: https://github.com/cleitinhodev/nyangif
- Ferramentas de IA de terceiros (baixadas à parte, cada uma com a sua licença): [rife-ncnn-vulkan](https://github.com/nihui/rife-ncnn-vulkan), [Real-ESRGAN](https://github.com/xinntao/Real-ESRGAN), [realcugan-ncnn-vulkan](https://github.com/nihui/realcugan-ncnn-vulkan), [waifu2x-ncnn-vulkan](https://github.com/nihui/waifu2x-ncnn-vulkan). WebP: [wasm-webp](https://github.com/nieyuyao/webp-wasm) (MIT).

## Licença

MIT © 2026 cleitinhodev
