# Scripts personalizados do NyanGIF · NyanGIF custom scripts

[Português](#português) · [English](#english)

> ⚠️ **Scripts de terceiros podem ser perigosos.** Um script roda no seu computador com as suas permissões e pode ler, alterar ou apagar arquivos. Rode apenas scripts que você escreveu ou que vêm de quem você confia. **Você é totalmente responsável** pelos scripts que instalar e executar. O NyanGIF pede um aceite explícito (guardado uma vez) antes de instalar ou rodar qualquer script.
>
> ⚠️ **Third-party scripts can be dangerous.** A script runs on your computer with your permissions and can read, change or delete files. Only run scripts you wrote or that come from someone you trust. **You are fully responsible** for the scripts you install and run. NyanGIF asks for an explicit acknowledgement (stored once) before installing or running any script.

---

## Português

Com scripts você liga ao painel **Melhorar** os seus próprios modelos de IA ou processadores (Python, Node.js, um executável, o que quiser). O NyanGIF cuida de abrir o GIF/WebP, entregar os quadros, mostrar o progresso, conferir a saída, montar a prévia e salvar.

### Onde ficam
Painel **Melhorar → Scripts personalizados → Abrir pasta de scripts**. Cada script é uma pasta com um `nyangif-script.json`:

```
scripts/
  meu-upscaler/
    nyangif-script.json
    run.bat        (Windows)
    run.sh         (Linux/macOS)
    upscale.py
```
- Windows: `%APPDATA%\NyanGIF\scripts`
- Linux: `~/.config/NyanGIF/scripts`

Também dá para usar **Instalar script…** (escolha o `nyangif-script.json` ou um `.zip` com o script) e **Instalar exemplos**. Depois de mexer na pasta, clique em **Recarregar**.

### Manifesto (`nyangif-script.json`)
```json
{
  "contract": 1,
  "name": { "pt-BR": "Meu upscaler", "en": "My upscaler" },
  "description": { "pt-BR": "Amplia 2× com o meu modelo", "en": "2× upscale with my model" },
  "type": "upscale",
  "scales": [2, 4],
  "version": "1.0.0",
  "author": "Você",
  "command": {
    "win32": ["run.bat"],
    "linux": ["sh", "run.sh"],
    "darwin": ["sh", "run.sh"]
  },
  "timeoutSec": 900,
  "params": [
    { "id": "forca", "type": "number", "label": "Força", "min": 0, "max": 1, "step": 0.1, "default": 0.5 },
    { "id": "modelo", "type": "select", "label": "Modelo", "options": ["rapido", "qualidade"], "default": "rapido" },
    { "id": "tta", "type": "boolean", "label": "TTA", "default": false }
  ]
}
```
| Campo | Obrigatório | Significado |
|---|---|---|
| `contract` | não (padrão 1) | versão do contrato. Esta versão entende `1`. |
| `name` | sim | texto ou objeto por idioma (`pt-BR`, `en`, …). |
| `description` | não | idem. |
| `type` | sim | `upscale` (amplia), `interpolate` (cria quadros) ou `filter` (mesma quantidade e, normalmente, mesmo tamanho). |
| `scales` | só `upscale` | inteiros de 1 a 8 (padrão `[2]`); o usuário escolhe um. |
| `factors` | só `interpolate` | inteiros de 2 a 8 (padrão `[2]`). |
| `command` | sim | lista de textos por sistema (`win32`, `linux`, `darwin`) ou `default`. Também aceita uma lista direta. |
| `timeoutSec` | não | tempo limite (5 a 7200 s, padrão 600). Depois disso o processo é encerrado. |
| `params` | não | até 16 parâmetros: `number` (`min`, `max`, `step`, `default`), `select` (`options`: textos ou `{ "value", "label" }`), `boolean`. |

**Comando:** o primeiro item é o programa. Se for um arquivo da pasta do script (`run.bat`, `./meu.exe`), ele é resolvido dentro da pasta (nunca fora dela). Nomes simples (`python3`, `sh`, `py`) são procurados no PATH. `{node}` roda o próprio NyanGIF como Node.js (sem instalar nada). `{dir}` em qualquer argumento vira a pasta do script. Arquivos `.bat`/`.cmd` são executados pelo `cmd.exe`, com cada argumento entre aspas.

### Como o app chama o script
O processo roda **separado do app** (nunca na interface), com a pasta do script como diretório atual:
```
<comando do manifesto> --input <pasta de entrada> --output <pasta de saída> --job <job.json> [--scale N] [--factor N]
```
As mesmas informações vão em variáveis de ambiente: `NYANGIF_CONTRACT=1`, `NYANGIF_JOB`, `NYANGIF_INPUT`, `NYANGIF_OUTPUT`, `NYANGIF_SCRIPT_DIR` (e `PYTHONUNBUFFERED=1`, `PYTHONIOENCODING=utf-8`).

### Entrada
- `--input`: `00000000.png`, `00000001.png`, … — **PNG RGBA 8 bits, sem entrelaçamento**, todos do mesmo tamanho (quadros já compostos, como aparecem na tela).
- `job.json`:
```json
{
  "contract": 1, "app": "NyanGIF", "appVersion": "1.0.0", "script": "meu-upscaler", "type": "upscale",
  "input": "…/in", "output": "…/out", "resultFile": "…/out/result.json",
  "frameCount": 12, "width": 320, "height": 240, "format": "png-rgba8",
  "frames": [{ "file": "00000000.png", "delayMs": 100 }, …],
  "delaysMs": [100, …], "totalMs": 1200, "fps": 10, "loop": true,
  "scale": 2, "factor": null,
  "params": { "forca": 0.5, "modelo": "rapido", "tta": false },
  "locale": "pt-BR", "platform": "win32"
}
```
Os parâmetros chegam já validados (só os declarados, dentro de `min`/`max`, opções válidas).

### Saída esperada
- Em `--output`: `00000000.png`, `00000001.png`, … **contínuos a partir de zero**, todos **do mesmo tamanho** (qualquer tipo de PNG; RGBA recomendado), até 4096×4096 e 6000 quadros.
- Quantidade: `filter` e `upscale` = mesma quantidade da entrada; `interpolate` = entrada × fator (com laço: o último quadro interpola para o primeiro).
- **Tempos próprios (opcional):** grave `result.json` na pasta de saída com `{ "delays": [ms, …] }` (um número entre 10 e 60000 por quadro). Com isso, qualquer quantidade de quadros é aceita. Sem ele, os tempos vêm do original (dividido pelo fator na interpolação).
- Ampliação com tamanho diferente de largura×escala é aceita, mas anotada no log.

### Progresso e mensagens (stdout, uma por linha)
```
PROGRESS 3/10       (ou PROGRESS 0.3  ou  PROGRESS 30%)
MESSAGE Carregando o modelo…
ERROR O modelo não foi encontrado
```
Sem linhas `PROGRESS`, o app conta os PNGs que aparecem na saída. O stderr é guardado (últimas linhas) para a mensagem de erro e o log.

### Códigos de saída
| Código | Significado |
|---|---|
| 0 | sucesso (a saída então é conferida) |
| 2 | entrada ou parâmetros inválidos |
| 3 | falta uma dependência (Python, biblioteca, modelo…) |
| outro | falha |

A mensagem mostrada é a última linha `ERROR …` ou o fim do stderr. **Cancelar** encerra o processo (e os filhos, no Windows). Ao passar do `timeoutSec`, o processo é encerrado e aparece "tempo limite".

### Exemplos que acompanham o app
- **exemplo-cores-js** (filtro): inverter, cinza ou sépia, com parâmetros. Roda com `{node}`: funciona em qualquer PC.
- **exemplo-mistura-js** (interpolação 2×/3×/4×): mistura quadros vizinhos e grava `result.json` com os novos tempos.
- **exemplo-nearest-python** (ampliação 2×/3×/4×): vizinho mais próximo só com a biblioteca padrão do Python 3, com `run.bat`/`run.sh` (código 3 se o Python não existir).

Eles estão no app (**Instalar exemplos**) e na release como `NyanGIF-1.0.0-scripts-exemplo.zip`. O zip traz os três juntos: extraia e copie cada pasta `exemplo-…` para a pasta de scripts (ou compacte uma pasta sozinha e use **Instalar script…**), depois clique em **Recarregar**.

### Dicas
- Teste o script fora do app criando uma pasta com PNGs e um `job.json` como o de cima.
- Use `print(..., flush=True)` (Python) para o progresso aparecer na hora.
- Para usar a GPU ou bibliotecas pesadas (PyTorch, Pillow, OpenCV), chame o seu ambiente no `run.bat`/`run.sh` (por exemplo, ative um venv).

---

## English

Scripts let you plug your own AI models or processors (Python, Node.js, an executable, anything) into the **Enhance** panel. NyanGIF opens the GIF/WebP, hands over the frames, shows progress, validates the output, builds the before/after preview and saves.

### Where they live
**Enhance → Custom scripts → Open scripts folder**. Each script is a folder with a `nyangif-script.json` (see the layout above).
- Windows: `%APPDATA%\NyanGIF\scripts`
- Linux: `~/.config/NyanGIF/scripts`

You can also use **Install script…** (pick the `nyangif-script.json` or a `.zip` containing the script) and **Install examples**. After changing the folder, click **Reload**.

### Manifest
Same fields as the table above: `contract` (1), `name`, `description` (text or per-language object), `type` (`upscale` / `interpolate` / `filter`), `scales` (upscale, 1–8), `factors` (interpolate, 2–8), `command` (list of strings per OS — `win32`, `linux`, `darwin` — or `default`), `timeoutSec` (5–7200, default 600) and `params` (up to 16: `number`, `select`, `boolean`).

**Command:** the first item is the program. A file inside the script folder (`run.bat`, `./my.exe`) is resolved inside that folder (never outside it). Plain names (`python3`, `sh`, `py`) are looked up on PATH. `{node}` runs NyanGIF itself as Node.js (nothing to install). `{dir}` in any argument becomes the script folder. `.bat`/`.cmd` files run through `cmd.exe` with every argument quoted.

### How the app calls the script
In a **separate process** (never in the UI), with the script folder as the working directory:
```
<manifest command> --input <input dir> --output <output dir> --job <job.json> [--scale N] [--factor N]
```
Environment variables: `NYANGIF_CONTRACT=1`, `NYANGIF_JOB`, `NYANGIF_INPUT`, `NYANGIF_OUTPUT`, `NYANGIF_SCRIPT_DIR` (plus `PYTHONUNBUFFERED=1`, `PYTHONIOENCODING=utf-8`).

### Input
- `--input`: `00000000.png`, `00000001.png`, … — **8-bit RGBA PNG, non-interlaced**, all the same size (fully composited frames).
- `job.json`: see the example above (`frameCount`, `width`, `height`, `frames[].delayMs`, `delaysMs`, `totalMs`, `fps`, `loop`, `scale`, `factor`, validated `params`, `locale`, `platform`, `resultFile`).

### Expected output
- In `--output`: `00000000.png`, `00000001.png`, … **contiguous from zero**, all **the same size** (any PNG type; RGBA recommended), up to 4096×4096 and 6000 frames.
- Count: `filter` and `upscale` = same as the input; `interpolate` = input × factor (looping: the last frame interpolates into the first).
- **Custom delays (optional):** write `result.json` in the output folder with `{ "delays": [ms, …] }` (one number from 10 to 60000 per frame). Then any frame count is accepted. Without it, delays come from the source (split by the factor when interpolating).

### Progress (stdout, one per line)
`PROGRESS 3/10` (or `PROGRESS 0.3` / `PROGRESS 30%`), `MESSAGE text`, `ERROR text`. Without `PROGRESS` lines the app counts the PNGs appearing in the output folder. The tail of stderr is kept for error messages and the log.

### Exit codes
`0` success (the output is then validated) · `2` invalid input or parameters · `3` missing dependency · anything else = failure. **Cancel** kills the process (and its children on Windows). When `timeoutSec` is exceeded the process is killed and a timeout error is shown.

### Bundled examples
- **exemplo-cores-js** (filter): invert, grayscale or sepia, with parameters. Runs with `{node}`, so it works on any PC.
- **exemplo-mistura-js** (interpolate 2×/3×/4×): blends neighbouring frames and writes `result.json` with the new delays.
- **exemplo-nearest-python** (upscale 2×/3×/4×): nearest neighbour using only the Python 3 standard library, with `run.bat`/`run.sh` wrappers (exit code 3 when Python is missing).

They ship inside the app (**Install examples**) and on the release as `NyanGIF-1.0.0-scripts-exemplo.zip`. That zip holds all three: extract it and copy each `exemplo-…` folder into the scripts folder (or zip a single folder and use **Install script…**), then click **Reload**.
