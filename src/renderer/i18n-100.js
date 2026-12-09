// NyanGIF 1.0.0 — textos novos: barra lateral recolhível, idioma automático, pasta dos modelos e scripts.
const HELP_PT = `<ul>
<li>Cada script fica numa pasta dentro da <b>pasta de scripts</b>, com um manifesto <code>nyangif-script.json</code> (nome, descrição, tipo <code>upscale</code>/<code>interpolate</code>/<code>filter</code>, comando por sistema, parâmetros, tempo limite).</li>
<li>O app grava os quadros como <b>PNG RGBA 8 bits</b> (<code>00000000.png</code>, <code>00000001.png</code>…) numa pasta temporária e um <code>job.json</code> com tamanho, tempos (ms), fps, escala/fator e parâmetros.</li>
<li>Comando executado: <code>&lt;comando do manifesto&gt; --input PASTA --output PASTA --job job.json [--scale N] [--factor N]</code>, na pasta do script. <code>{node}</code> usa o próprio NyanGIF como Node.js.</li>
<li>Saída esperada: <code>00000000.png</code>… contínuos e do mesmo tamanho; filtro/ampliação = mesma quantidade; interpolação = quantidade × fator. Tempos próprios: <code>result.json</code> com <code>{"delays": [...]}</code>.</li>
<li>Progresso pelo stdout: <code>PROGRESS 3/10</code>, <code>MESSAGE texto</code>, <code>ERROR texto</code>. Código de saída: 0 ok, 2 entrada inválida, 3 dependência ausente, outro = falha.</li>
<li>O script roda num processo separado; Cancelar encerra o processo. Detalhes e exemplos: <code>docs/SCRIPTS.md</code> no repositório e o pacote <code>scripts-exemplo</code> da release.</li>
</ul>`;
const HELP_EN = `<ul>
<li>Each script lives in a folder inside the <b>scripts folder</b>, with a <code>nyangif-script.json</code> manifest (name, description, type <code>upscale</code>/<code>interpolate</code>/<code>filter</code>, command per OS, parameters, timeout).</li>
<li>The app writes the frames as <b>8-bit RGBA PNGs</b> (<code>00000000.png</code>, <code>00000001.png</code>…) to a temporary folder, plus a <code>job.json</code> with size, delays (ms), fps, scale/factor and parameters.</li>
<li>Command run: <code>&lt;manifest command&gt; --input DIR --output DIR --job job.json [--scale N] [--factor N]</code>, inside the script folder. <code>{node}</code> runs NyanGIF itself as Node.js.</li>
<li>Expected output: contiguous <code>00000000.png</code>… of equal size; filter/upscale = same count; interpolate = count × factor. Custom delays: <code>result.json</code> with <code>{"delays": [...]}</code>.</li>
<li>Progress on stdout: <code>PROGRESS 3/10</code>, <code>MESSAGE text</code>, <code>ERROR text</code>. Exit code: 0 ok, 2 invalid input, 3 missing dependency, anything else = failure.</li>
<li>The script runs in a separate process; Cancel kills it. Details and examples: <code>docs/SCRIPTS.md</code> in the repository and the release's <code>scripts-exemplo</code> package.</li>
</ul>`;
const HELP_ES = `<ul>
<li>Cada script vive en una carpeta dentro de la <b>carpeta de scripts</b>, con un manifiesto <code>nyangif-script.json</code> (nombre, descripción, tipo <code>upscale</code>/<code>interpolate</code>/<code>filter</code>, comando por sistema, parámetros, tiempo límite).</li>
<li>La app guarda los fotogramas como <b>PNG RGBA de 8 bits</b> (<code>00000000.png</code>, <code>00000001.png</code>…) en una carpeta temporal y un <code>job.json</code> con tamaño, tiempos (ms), fps, escala/factor y parámetros.</li>
<li>Comando: <code>&lt;comando del manifiesto&gt; --input CARPETA --output CARPETA --job job.json [--scale N] [--factor N]</code>, en la carpeta del script. <code>{node}</code> usa el propio NyanGIF como Node.js.</li>
<li>Salida esperada: <code>00000000.png</code>… continuos y del mismo tamaño; filtro/ampliación = misma cantidad; interpolación = cantidad × factor. Tiempos propios: <code>result.json</code> con <code>{"delays": [...]}</code>.</li>
<li>Progreso por stdout: <code>PROGRESS 3/10</code>, <code>MESSAGE texto</code>, <code>ERROR texto</code>. Código de salida: 0 ok, 2 entrada inválida, 3 dependencia ausente, otro = fallo.</li>
<li>El script corre en un proceso aparte; Cancelar lo termina. Detalles y ejemplos: <code>docs/SCRIPTS.md</code> en el repositorio.</li>
</ul>`;
const HELP_JA = `<ul>
<li>各スクリプトは<b>スクリプト フォルダー</b>内の個別フォルダーに置き、マニフェスト <code>nyangif-script.json</code>（名前、説明、種類 <code>upscale</code>/<code>interpolate</code>/<code>filter</code>、OS ごとのコマンド、パラメーター、タイムアウト）を含めます。</li>
<li>アプリはフレームを <b>8 ビット RGBA PNG</b>（<code>00000000.png</code>、<code>00000001.png</code>…）として一時フォルダーに書き出し、サイズ・ディレイ（ms）・fps・倍率・パラメーターを含む <code>job.json</code> を作成します。</li>
<li>実行コマンド: <code>&lt;マニフェストのコマンド&gt; --input DIR --output DIR --job job.json [--scale N] [--factor N]</code>（スクリプトのフォルダーで実行）。<code>{node}</code> は NyanGIF 自身を Node.js として使います。</li>
<li>出力: 連番の <code>00000000.png</code>…（同じサイズ）。フィルター/拡大 = 同じ枚数、補間 = 枚数 × 倍率。独自のディレイは <code>result.json</code> に <code>{"delays": [...]}</code>。</li>
<li>進捗は stdout に <code>PROGRESS 3/10</code>、<code>MESSAGE テキスト</code>、<code>ERROR テキスト</code>。終了コード: 0 成功、2 入力が不正、3 依存関係なし、その他 = 失敗。</li>
<li>スクリプトは別プロセスで動作し、キャンセルで終了します。詳細: リポジトリの <code>docs/SCRIPTS.md</code>。</li>
</ul>`;

export const EXTRA100 = {
  'pt-BR': {
    langAuto: 'Automático (sistema)',
    sideTitle: 'Biblioteca', sideHide: 'Ocultar barra lateral', sideHideTip: 'Ocultar barra lateral (Ctrl+B)', sideShow: 'Mostrar barra lateral', sideShowTip: 'Mostrar barra lateral (Ctrl+B)',
    modelsOpenFolder: 'Abrir pasta dos modelos', modelsOpenFolderTip: 'Abre a pasta onde ficam as ferramentas e os modelos de IA (para ver ou acrescentar modelos à mão)',
    modelsFolderAt: 'Pasta: {path}', modelsOpenFail: 'Não foi possível abrir a pasta', modelsCustomGroup: 'Modelos adicionados por você', modelsCustomFound: '{n} modelo(s) extra(s) encontrado(s)',
    scrGroup: 'Scripts personalizados', scrGroupDesc: 'Ligue seus próprios modelos ou processadores por meio de um script.',
    scrWarnTitle: 'Atenção: scripts de terceiros podem ser perigosos',
    scrWarnText: 'Um script roda no seu computador com as mesmas permissões que você e pode ler, alterar ou apagar arquivos. Rode apenas scripts que você mesmo escreveu ou que vêm de quem você confia. Você é totalmente responsável pelos scripts que instalar e executar.',
    scrAckLabel: 'Li o aviso, entendo os riscos e assumo total responsabilidade',
    scrOpenFolder: 'Abrir pasta de scripts', scrInstall: 'Instalar script…', scrExamples: 'Instalar exemplos', scrReload: 'Recarregar',
    scrEmpty: 'Nenhum script instalado. Use "Instalar exemplos" para ver como funciona, ou coloque a pasta de um script na pasta de scripts.',
    scrHelpTitle: 'Como o app executa um script (contrato v1)', scrHelpHtml: HELP_PT,
    scrErrAck: 'Aceite o aviso sobre scripts antes de continuar', scrErrMissing: 'Script não encontrado ou inválido', scrErrCmd: 'Não foi possível iniciar o comando do script',
    scrErrTimeout: 'O script passou do tempo limite e foi encerrado', scrErrInput: 'O script recusou a entrada ou os parâmetros (código 2)', scrErrDependency: 'Falta uma dependência para o script (código 3)',
    scrErrFailed: 'O script terminou com erro', scrErrOutput: 'A saída do script não segue o contrato', scrErrCount: 'O script gerou uma quantidade de quadros inesperada',
    scrErrManifest: 'Manifesto do script inválido', scrErrExists: 'Já existe um script com esse nome', scrErrInstall: 'Não foi possível instalar o script', scrErrTooLarge: 'A pasta do script é grande demais (máx. 512 MB)',
    scrNeedAck: 'Para usar scripts, leia o aviso acima e marque a caixa de aceite.',
    scrReady: 'Script "{name}" pronto · pasta {dir} · tempo limite {sec} s',
    scrTypeUpscale: 'ampliação', scrTypeInterpolate: 'interpolação', scrTypeFilter: 'filtro', scrTag: 'script', scrInvalid: 'Manifesto inválido',
    scrInstallConfirm: 'Instalar um script?\n\nScripts de terceiros podem ser perigosos: eles rodam com as suas permissões. Instale apenas scripts que você conhece ou de fontes confiáveis. Você é totalmente responsável pelo que instalar.',
    scrReplaceConfirm: 'Já existe o script "{id}". Substituir?', scrInstalled: 'Script "{id}" instalado', scrExamplesInstalled: '{n} script(s) de exemplo instalado(s)',
  },
  en: {
    langAuto: 'Automatic (system)',
    sideTitle: 'Library', sideHide: 'Hide sidebar', sideHideTip: 'Hide sidebar (Ctrl+B)', sideShow: 'Show sidebar', sideShowTip: 'Show sidebar (Ctrl+B)',
    modelsOpenFolder: 'Open models folder', modelsOpenFolderTip: 'Opens the folder where the AI tools and models are stored (to look at them or add models by hand)',
    modelsFolderAt: 'Folder: {path}', modelsOpenFail: 'Could not open the folder', modelsCustomGroup: 'Models you added', modelsCustomFound: '{n} extra model(s) found',
    scrGroup: 'Custom scripts', scrGroupDesc: 'Plug in your own models or processors through a script.',
    scrWarnTitle: 'Warning: third-party scripts can be dangerous',
    scrWarnText: 'A script runs on your computer with the same permissions as you and can read, change or delete files. Only run scripts you wrote yourself or that come from someone you trust. You are fully responsible for the scripts you install and run.',
    scrAckLabel: 'I have read the warning, understand the risks and take full responsibility',
    scrOpenFolder: 'Open scripts folder', scrInstall: 'Install script…', scrExamples: 'Install examples', scrReload: 'Reload',
    scrEmpty: 'No scripts installed. Use "Install examples" to see how it works, or put a script folder inside the scripts folder.',
    scrHelpTitle: 'How the app runs a script (contract v1)', scrHelpHtml: HELP_EN,
    scrErrAck: 'Accept the scripts warning before continuing', scrErrMissing: 'Script not found or invalid', scrErrCmd: 'Could not start the script command',
    scrErrTimeout: 'The script exceeded its time limit and was stopped', scrErrInput: 'The script rejected the input or parameters (exit code 2)', scrErrDependency: 'The script is missing a dependency (exit code 3)',
    scrErrFailed: 'The script ended with an error', scrErrOutput: 'The script output does not follow the contract', scrErrCount: 'The script produced an unexpected number of frames',
    scrErrManifest: 'Invalid script manifest', scrErrExists: 'A script with this name already exists', scrErrInstall: 'Could not install the script', scrErrTooLarge: 'The script folder is too large (max. 512 MB)',
    scrNeedAck: 'To use scripts, read the warning above and tick the acknowledgement box.',
    scrReady: 'Script "{name}" ready · folder {dir} · time limit {sec} s',
    scrTypeUpscale: 'upscale', scrTypeInterpolate: 'interpolation', scrTypeFilter: 'filter', scrTag: 'script', scrInvalid: 'Invalid manifest',
    scrInstallConfirm: 'Install a script?\n\nThird-party scripts can be dangerous: they run with your permissions. Only install scripts you know or from trusted sources. You are fully responsible for what you install.',
    scrReplaceConfirm: 'The script "{id}" already exists. Replace it?', scrInstalled: 'Script "{id}" installed', scrExamplesInstalled: '{n} example script(s) installed',
  },
  es: {
    langAuto: 'Automático (sistema)',
    sideTitle: 'Biblioteca', sideHide: 'Ocultar barra lateral', sideHideTip: 'Ocultar barra lateral (Ctrl+B)', sideShow: 'Mostrar barra lateral', sideShowTip: 'Mostrar barra lateral (Ctrl+B)',
    modelsOpenFolder: 'Abrir carpeta de modelos', modelsOpenFolderTip: 'Abre la carpeta donde se guardan las herramientas y los modelos de IA (para verlos o añadir modelos a mano)',
    modelsFolderAt: 'Carpeta: {path}', modelsOpenFail: 'No se pudo abrir la carpeta', modelsCustomGroup: 'Modelos añadidos por ti', modelsCustomFound: '{n} modelo(s) extra encontrado(s)',
    scrGroup: 'Scripts personalizados', scrGroupDesc: 'Conecta tus propios modelos o procesadores mediante un script.',
    scrWarnTitle: 'Atención: los scripts de terceros pueden ser peligrosos',
    scrWarnText: 'Un script se ejecuta en tu equipo con tus mismos permisos y puede leer, cambiar o borrar archivos. Ejecuta solo scripts que hayas escrito tú o que vengan de alguien de confianza. Eres totalmente responsable de los scripts que instales y ejecutes.',
    scrAckLabel: 'He leído el aviso, entiendo los riesgos y asumo toda la responsabilidad',
    scrOpenFolder: 'Abrir carpeta de scripts', scrInstall: 'Instalar script…', scrExamples: 'Instalar ejemplos', scrReload: 'Recargar',
    scrEmpty: 'No hay scripts instalados. Usa "Instalar ejemplos" para ver cómo funciona, o coloca la carpeta de un script en la carpeta de scripts.',
    scrHelpTitle: 'Cómo ejecuta la app un script (contrato v1)', scrHelpHtml: HELP_ES,
    scrErrAck: 'Acepta el aviso sobre scripts antes de continuar', scrErrMissing: 'Script no encontrado o inválido', scrErrCmd: 'No se pudo iniciar el comando del script',
    scrErrTimeout: 'El script superó el tiempo límite y se detuvo', scrErrInput: 'El script rechazó la entrada o los parámetros (código 2)', scrErrDependency: 'Al script le falta una dependencia (código 3)',
    scrErrFailed: 'El script terminó con error', scrErrOutput: 'La salida del script no sigue el contrato', scrErrCount: 'El script generó una cantidad de fotogramas inesperada',
    scrErrManifest: 'Manifiesto del script inválido', scrErrExists: 'Ya existe un script con ese nombre', scrErrInstall: 'No se pudo instalar el script', scrErrTooLarge: 'La carpeta del script es demasiado grande (máx. 512 MB)',
    scrNeedAck: 'Para usar scripts, lee el aviso de arriba y marca la casilla de aceptación.',
    scrReady: 'Script "{name}" listo · carpeta {dir} · tiempo límite {sec} s',
    scrTypeUpscale: 'ampliación', scrTypeInterpolate: 'interpolación', scrTypeFilter: 'filtro', scrTag: 'script', scrInvalid: 'Manifiesto inválido',
    scrInstallConfirm: '¿Instalar un script?\n\nLos scripts de terceros pueden ser peligrosos: se ejecutan con tus permisos. Instala solo scripts que conozcas o de fuentes confiables. Eres totalmente responsable de lo que instales.',
    scrReplaceConfirm: 'Ya existe el script "{id}". ¿Reemplazarlo?', scrInstalled: 'Script "{id}" instalado', scrExamplesInstalled: '{n} script(s) de ejemplo instalado(s)',
  },
  ja: {
    langAuto: '自動（システム）',
    sideTitle: 'ライブラリ', sideHide: 'サイドバーを隠す', sideHideTip: 'サイドバーを隠す（Ctrl+B）', sideShow: 'サイドバーを表示', sideShowTip: 'サイドバーを表示（Ctrl+B）',
    modelsOpenFolder: 'モデルのフォルダーを開く', modelsOpenFolderTip: 'AI ツールとモデルの保存先フォルダーを開きます（確認や手動でのモデル追加に）',
    modelsFolderAt: 'フォルダー: {path}', modelsOpenFail: 'フォルダーを開けませんでした', modelsCustomGroup: '追加したモデル', modelsCustomFound: '追加モデル {n} 件',
    scrGroup: 'カスタム スクリプト', scrGroupDesc: '独自のモデルや処理をスクリプト経由で接続できます。',
    scrWarnTitle: '注意: 第三者のスクリプトは危険な場合があります',
    scrWarnText: 'スクリプトはあなたと同じ権限でコンピューター上で動作し、ファイルの読み取り・変更・削除ができます。自分で書いたもの、または信頼できる人からのスクリプトだけを実行してください。インストール・実行するスクリプトについては、すべてあなたの責任となります。',
    scrAckLabel: '注意を読み、リスクを理解し、すべての責任を負います',
    scrOpenFolder: 'スクリプトのフォルダーを開く', scrInstall: 'スクリプトをインストール…', scrExamples: 'サンプルをインストール', scrReload: '再読み込み',
    scrEmpty: 'スクリプトがありません。「サンプルをインストール」で使い方を確認するか、スクリプトのフォルダーをスクリプト フォルダーに置いてください。',
    scrHelpTitle: 'スクリプトの実行方法（契約 v1）', scrHelpHtml: HELP_JA,
    scrErrAck: '続行する前にスクリプトの注意に同意してください', scrErrMissing: 'スクリプトが見つからないか無効です', scrErrCmd: 'スクリプトのコマンドを開始できませんでした',
    scrErrTimeout: 'スクリプトが制限時間を超えたため停止しました', scrErrInput: 'スクリプトが入力またはパラメーターを拒否しました（コード 2）', scrErrDependency: 'スクリプトに必要なものがありません（コード 3）',
    scrErrFailed: 'スクリプトがエラーで終了しました', scrErrOutput: 'スクリプトの出力が契約に従っていません', scrErrCount: 'スクリプトが想定外の枚数のフレームを出力しました',
    scrErrManifest: 'スクリプトのマニフェストが無効です', scrErrExists: '同じ名前のスクリプトが既にあります', scrErrInstall: 'スクリプトをインストールできませんでした', scrErrTooLarge: 'スクリプトのフォルダーが大きすぎます（最大 512 MB）',
    scrNeedAck: 'スクリプトを使うには、上の注意を読んで同意のチェックを入れてください。',
    scrReady: 'スクリプト「{name}」準備完了 · フォルダー {dir} · 制限時間 {sec} 秒',
    scrTypeUpscale: '拡大', scrTypeInterpolate: '補間', scrTypeFilter: 'フィルター', scrTag: 'スクリプト', scrInvalid: '無効なマニフェスト',
    scrInstallConfirm: 'スクリプトをインストールしますか？\n\n第三者のスクリプトは危険な場合があります。あなたの権限で動作します。知っているスクリプト、または信頼できる提供元のものだけをインストールしてください。インストールするものについては、すべてあなたの責任となります。',
    scrReplaceConfirm: 'スクリプト「{id}」は既にあります。置き換えますか？', scrInstalled: 'スクリプト「{id}」をインストールしました', scrExamplesInstalled: 'サンプル スクリプトを {n} 件インストールしました',
  },
};
