// Formatted email body: an allowlist sanitizer shared by the side-panel editor
// (paste, storage) and the content script (before inserting into Zoho).
// Only plain formatting survives: no scripts, images, forms, event handlers or
// CSS that can load anything.

const ALLOWED_TAGS = new Set([
  'B', 'STRONG', 'I', 'EM', 'U', 'S', 'STRIKE', 'DEL', 'SPAN', 'FONT', 'DIV', 'P', 'BR',
  'UL', 'OL', 'LI', 'A', 'BLOCKQUOTE', 'H1', 'H2', 'H3', 'SUB', 'SUP', 'HR',
]);
/** Dropped together with everything inside them. */
const DROP_WITH_CONTENT = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'IFRAME', 'OBJECT', 'EMBED', 'NOSCRIPT', 'HEAD', 'TITLE', 'META', 'LINK', 'SVG', 'MATH']);
const ALLOWED_CSS = [
  'color', 'background-color', 'font-family', 'font-size', 'font-weight', 'font-style',
  'text-decoration', 'text-decoration-line', 'text-align', 'margin-left', 'padding-left', 'line-height',
];

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Plain text (older campaigns) → editor HTML, one <div> per line. */
export function textToHtml(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => (line ? `<div>${escapeHtml(line)}</div>` : '<div><br></div>'))
    .join('');
}

function cleanStyle(style: CSSStyleDeclaration): string {
  const out: string[] = [];
  for (const prop of ALLOWED_CSS) {
    const v = style.getPropertyValue(prop).trim();
    if (!v || /url\s*\(|expression|javascript:|[<>]/i.test(v)) continue;
    out.push(`${prop}: ${v}`);
  }
  return out.join('; ');
}

function safeHref(href: string): string | null {
  const h = href.trim();
  return /^(https?:|mailto:)/i.test(h) ? h : null;
}

function cleanNode(node: Node, doc: Document): Node | null {
  if (node.nodeType === Node.TEXT_NODE) return doc.createTextNode(node.textContent ?? '');
  if (node.nodeType !== Node.ELEMENT_NODE) return null;
  const el = node as HTMLElement;
  const tag = el.tagName.toUpperCase();
  if (DROP_WITH_CONTENT.has(tag)) return null;

  const children = Array.from(el.childNodes)
    .map((c) => cleanNode(c, doc))
    .filter((c): c is Node => c !== null);

  if (!ALLOWED_TAGS.has(tag)) {
    // Unknown wrapper (e.g. <section>, <table> from a paste): keep its content.
    const frag = doc.createDocumentFragment();
    const block = /^(TABLE|TR|SECTION|ARTICLE|HEADER|FOOTER|MAIN|ASIDE|NAV|FIGURE|PRE|H4|H5|H6|TD|TH)$/.test(tag);
    if (block) {
      const div = doc.createElement('div');
      children.forEach((c) => div.appendChild(c));
      frag.appendChild(div);
    } else children.forEach((c) => frag.appendChild(c));
    return frag;
  }

  const out = doc.createElement(tag.toLowerCase());
  const style = cleanStyle(el.style);
  if (style) out.setAttribute('style', style);
  if (tag === 'A') {
    const href = safeHref(el.getAttribute('href') ?? '');
    if (href) {
      out.setAttribute('href', href);
      out.setAttribute('target', '_blank');
      out.setAttribute('rel', 'noopener noreferrer');
    }
  }
  if (tag === 'FONT') {
    const color = el.getAttribute('color');
    const face = el.getAttribute('face');
    const size = el.getAttribute('size');
    if (color && /^#?[\w(),.\s%]+$/.test(color)) out.setAttribute('color', color);
    if (face && /^[\w\s,'"-]+$/.test(face)) out.setAttribute('face', face);
    if (size && /^[1-7]$/.test(size)) out.setAttribute('size', size);
  }
  if (/^(DIV|P|H1|H2|H3)$/.test(tag)) {
    const align = el.getAttribute('align');
    if (align && /^(left|right|center|justify)$/i.test(align)) out.setAttribute('align', align);
  }
  children.forEach((c) => out.appendChild(c));
  return out;
}

/** Returns safe HTML containing only allowed formatting. */
export function sanitizeHtml(html: string): string {
  const parsed = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  const target = document.implementation.createHTMLDocument('');
  const box = target.createElement('div');
  Array.from(parsed.body.childNodes).forEach((n) => {
    const c = cleanNode(n, target);
    if (c) box.appendChild(c);
  });
  return box.innerHTML;
}

/** Visible text of some HTML, whitespace removed: used to compare what Zoho holds with what was meant. */
export function textFingerprint(html: string): string {
  const d = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  return (d.body.textContent ?? '').replace(/[\s ​]+/g, '');
}
