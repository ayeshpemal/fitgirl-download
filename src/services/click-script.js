const CLICK_DOWNLOAD_SCRIPT = `(() => {
  const candidates = [...document.querySelectorAll('a, button, input[type="button"], input[type="submit"], [role="button"], img')];
  const visible = candidates.filter((el) => {
    const rect = el.getBoundingClientRect();
    const style = window.getComputedStyle(el);
    return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
  });

  const strongWord = /\\b(download|direct|get file|start download|continue|mirror)\\b/i;
  const imgDownloadWord = /(download|get[-_ ]?file|btn[-_ ]?dl|dl[-_ ]?btn|mirror)/i;
  const avoidWord = /\\b(premium|upgrade|register|sign up|login|advertisement|adblock|logo|banner|avatar|icon-close)\\b/i;

  let best = null;
  let bestScore = 0;

  for (const el of visible) {
    const childImgs = el.tagName === 'IMG' ? [el] : [...el.querySelectorAll('img')];
    const imgText = childImgs
      .map((img) => [img.alt || '', img.title || '', img.id || '', img.className || '', img.getAttribute('src') || ''].join(' '))
      .join(' ');

    const label = [
      el.innerText || el.value || '',
      el.getAttribute('aria-label') || '',
      el.getAttribute('title') || '',
      el.id || '',
      el.className || '',
      el.getAttribute('href') || '',
      imgText
    ].join(' ').trim();

    if (!label || avoidWord.test(label)) continue;

    let score = 0;
    if (el.hasAttribute('download')) score += 10;
    if (strongWord.test(label)) score += 6;
    if (/\\bdownload\\b/i.test(el.innerText || el.value || '')) score += 6;
    if (imgDownloadWord.test(imgText)) score += 6;
    if (el.tagName === 'BUTTON' || el.getAttribute('role') === 'button') score += 2;
    if (el.tagName === 'IMG') {
      const style = window.getComputedStyle(el);
      if (el.onclick || el.getAttribute('onclick') || style.cursor === 'pointer' || el.closest('a, button, [role="button"]')) {
        score += 3;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      best = el;
    }
  }

  if (!best) return { clicked: false };
  const clickTarget = best.tagName === 'IMG' ? (best.closest('a, button, [role="button"]') || best) : best;
  clickTarget.scrollIntoView({ block: 'center' });
  clickTarget.click();
  return {
    clicked: true,
    text: (clickTarget.innerText || clickTarget.value || best.getAttribute('alt') || clickTarget.getAttribute('aria-label') || '').trim().slice(0, 80),
    href: clickTarget.getAttribute('href') || null
  };
})()`;

const HAS_DOWNLOAD_BUTTON_SCRIPT = `(() => {
  const els = [...document.querySelectorAll('a, button, input[type="button"], input[type="submit"], [role="button"]')];
  return els.some((el) => /\\b(download|direct|get file|start download)\\b/i.test(el.innerText || el.value || ''));
})()`;

module.exports = { CLICK_DOWNLOAD_SCRIPT, HAS_DOWNLOAD_BUTTON_SCRIPT };

