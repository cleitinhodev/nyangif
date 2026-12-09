// NyanGIF — idioma da interface.
// Preferência salva: 'auto' (segue o sistema) ou um idioma fixo. Idiomas com tradução completa: pt-BR, en, es, ja.
// Qualquer idioma do sistema sem tradução cai para o inglês. Português de Portugal usa a tradução pt-BR.
'use strict';
const SUPPORTED = ['pt-BR', 'en', 'es', 'ja'];
const FALLBACK = 'en';

function matchLocale(tag) {
  const s = String(tag || '').trim().replace('_', '-').toLowerCase();
  if (!s) return null;
  const base = s.split('-')[0];
  if (base === 'pt') return 'pt-BR';
  if (base === 'en') return 'en';
  if (base === 'es') return 'es';
  if (base === 'ja') return 'ja';
  return null;
}
// pref: 'auto' | idioma; system: lista de idiomas preferidos do sistema (em ordem)
function resolveLang(pref, system) {
  if (pref && pref !== 'auto' && SUPPORTED.includes(pref)) return pref;
  for (const tag of system || []) { const m = matchLocale(tag); if (m) return m; }
  return FALLBACK;
}
function systemLanguages(app) {
  const out = [];
  if (process.env.NYANGIF_FORCE_LOCALE) out.push(process.env.NYANGIF_FORCE_LOCALE); // testes
  else {
    try { if (app.getPreferredSystemLanguages) out.push(...app.getPreferredSystemLanguages()); } catch {}
    try { out.push(app.getSystemLocale ? app.getSystemLocale() : ''); } catch {}
    try { out.push(app.getLocale()); } catch {}
  }
  return out.filter(Boolean);
}

// textos usados pelo processo principal (diálogos nativos)
const MAIN_STRINGS = {
  'pt-BR': { images: 'Imagens', video: 'Vídeo', allFiles: 'Todos os arquivos', chooseScript: 'Escolha a pasta do script (com nyangif-script.json)' },
  en: { images: 'Images', video: 'Video', allFiles: 'All files', chooseScript: 'Choose the script folder (with nyangif-script.json)' },
  es: { images: 'Imágenes', video: 'Vídeo', allFiles: 'Todos los archivos', chooseScript: 'Elige la carpeta del script (con nyangif-script.json)' },
  ja: { images: '画像', video: '動画', allFiles: 'すべてのファイル', chooseScript: 'スクリプトのフォルダーを選択（nyangif-script.json を含む）' },
};
const mainText = (lang, key) => (MAIN_STRINGS[lang] || MAIN_STRINGS.en)[key] || MAIN_STRINGS.en[key] || key;

module.exports = { SUPPORTED, FALLBACK, matchLocale, resolveLang, systemLanguages, MAIN_STRINGS, mainText };
