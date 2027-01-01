import { bundledFonts } from '../../../public/ui/appearance.js';

const STYLE_ATTR = 'data-zenix-bundled-fonts';

export function registerBundledFonts(doc: Document = document): void {
  if (typeof doc === 'undefined' || !doc.head) return;
  if (doc.head.querySelector(`style[${STYLE_ATTR}="1"]`)) return;
  const base = doc.baseURI || (typeof window !== 'undefined' ? window.location.href : '');
  const rules = Object.values(bundledFonts).map(({ family, file }) => {
    const url = base ? new URL(`fonts/${file}`, base).href : `./fonts/${file}`;
    return `@font-face{font-family:'${family}';src:url('${url}') format('woff2');font-weight:100 900;font-style:normal;font-display:swap;}`;
  });
  const style = doc.createElement('style');
  style.setAttribute(STYLE_ATTR, '1');
  style.textContent = rules.join('\n');
  doc.head.appendChild(style);
}
