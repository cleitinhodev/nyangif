// NyanGIF — diálogo da lixeira interna (restaurar / excluir definitivamente / esvaziar).
import { $, toast, escapeHtml, fmtSize, loc } from './util.js';
import { t } from './i18n.js';
import { openSheet } from './ui.js';

export class TrashUI {
  constructor(api, { onChanged }) {
    this.api = api; this.onChanged = onChanged; this.entries = [];
    $('#trashAll').addEventListener('change', (e) => { $('#trashList').querySelectorAll('input[type=checkbox]').forEach((c) => { c.checked = e.target.checked; }); this.syncButtons(); });
    $('#trashList').addEventListener('change', () => this.syncButtons());
    $('#trashRestore').addEventListener('click', () => this.restore(this.selected()));
    $('#trashPurge').addEventListener('click', () => this.purge(this.selected()));
    $('#trashEmpty').addEventListener('click', () => this.purge('*'));
  }
  selected() { return [...$('#trashList').querySelectorAll('input[type=checkbox]:checked')].map((c) => c.value); }
  syncButtons() { const n = this.selected().length; $('#trashRestore').disabled = !n; $('#trashPurge').disabled = !n; $('#trashEmpty').disabled = !this.entries.length; }
  async count() { try { this.entries = await this.api.trashList(); } catch { this.entries = []; } return this.entries.length; }
  async open() { await this.render(); openSheet('trashDlg'); }
  async render() {
    await this.count();
    const ul = $('#trashList'); ul.textContent = '';
    $('#trashEmptyMsg').classList.toggle('hidden', this.entries.length > 0);
    $('#trashAll').checked = false;
    const fmt = new Intl.DateTimeFormat(loc(), { dateStyle: 'short', timeStyle: 'short' });
    for (const e of this.entries) {
      const li = document.createElement('li');
      li.innerHTML = `<label class="chk"><input type="checkbox" value="${escapeHtml(e.id)}"></label>
        <img loading="lazy" decoding="async" alt="" src="${this.api.gifUrl(e.stored)}">
        <div class="tl-info"><b title="${escapeHtml(e.name)}">${escapeHtml(e.name)}</b>
        <span class="muted small" title="${escapeHtml(e.original)}">${escapeHtml(e.original)}</span>
        <span class="muted small">${fmtSize(e.size)} · ${t('deletedAt')} ${fmt.format(new Date(e.deletedAt))}</span></div>
        <button type="button" class="ghost" data-restore="${escapeHtml(e.id)}">${t('restore')}</button>`;
      ul.appendChild(li);
    }
    ul.querySelectorAll('[data-restore]').forEach((b) => b.addEventListener('click', () => this.restore([b.dataset.restore])));
    this.syncButtons();
    if (this.onChanged) this.onChanged(this.entries.length, false);
  }
  async restore(ids) {
    if (!ids.length) return;
    const r = await this.api.trashRestore(ids);
    if (r.restored && r.restored.length) toast(t('restoredN').replace('{n}', r.restored.length));
    if (r.failed && r.failed.length) toast(t('restoreFail') + ': ' + r.failed.map((f) => f.error).join(', '), true);
    await this.render();
    if (this.onChanged) this.onChanged(this.entries.length, true);
  }
  async purge(ids) {
    const n = ids === '*' ? this.entries.length : ids.length;
    if (!n) return;
    if (!confirm(t('purgeConfirm').replace('{n}', n))) return;
    const r = ids === '*' ? await this.api.trashEmpty() : await this.api.trashPurge(ids);
    toast(t('purgedN').replace('{n}', r.count || 0));
    await this.render();
  }
}
