// The in-game credits screen shows CREDITS.md itself, so the two can't drift apart.
import text from '../CREDITS.md?raw';

/** Only what CREDITS.md uses: headings, bullet lists, paragraphs and [links](url). */
export function renderCredits(el) {
  if (el.childElementCount) return;
  const inline = (s) => s
    .replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  el.innerHTML = text.split(/\r?\n\r?\n/).map((block) => {
    const lines = block.trim().split(/\r?\n/);
    if (!lines[0]) return '';
    if (lines[0].startsWith('## ')) return `<h4>${inline(lines[0].slice(3))}</h4>`;
    if (lines[0].startsWith('# ')) return `<h3>${inline(lines[0].slice(2))}</h3>`;
    if (lines[0].startsWith('- ')) return `<ul>${lines.map((l) => `<li>${inline(l.slice(2))}</li>`).join('')}</ul>`;
    return `<p>${inline(lines.join(' '))}</p>`;
  }).join('');
}
