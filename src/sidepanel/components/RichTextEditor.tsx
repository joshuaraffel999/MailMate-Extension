import { useEffect, useRef, useState, type ReactNode } from 'react';
import { sanitizeHtml } from '../../campaign/rich-text';

// Small formatting editor for the email body. Uses the browser's own editing
// commands; what it produces is sanitized before it is stored or sent.

const FONTS = ['Verdana', 'Arial', 'Georgia', 'Tahoma', 'Times New Roman', 'Trebuchet MS', 'Courier New'];
/** execCommand fontSize levels with the CSS size they produce. */
const SIZES: { level: string; label: string }[] = [
  { level: '1', label: '10' },
  { level: '2', label: '13' },
  { level: '3', label: '16' },
  { level: '4', label: '18' },
  { level: '5', label: '24' },
  { level: '6', label: '32' },
];
const STATE_CMDS = ['bold', 'italic', 'underline', 'strikeThrough', 'insertUnorderedList', 'insertOrderedList', 'justifyLeft', 'justifyCenter', 'justifyRight'] as const;

const I = {
  ul: <svg viewBox="0 0 16 16"><circle cx="2.5" cy="4" r="1.3" /><circle cx="2.5" cy="8" r="1.3" /><circle cx="2.5" cy="12" r="1.3" /><path d="M6 4h9M6 8h9M6 12h9" /></svg>,
  ol: <svg viewBox="0 0 16 16"><text x="0" y="5.5" fontSize="5">1</text><text x="0" y="9.5" fontSize="5">2</text><text x="0" y="13.5" fontSize="5">3</text><path d="M6 4h9M6 8h9M6 12h9" /></svg>,
  left: <svg viewBox="0 0 16 16"><path d="M1 3h14M1 6.5h9M1 10h14M1 13.5h9" /></svg>,
  center: <svg viewBox="0 0 16 16"><path d="M1 3h14M3.5 6.5h9M1 10h14M3.5 13.5h9" /></svg>,
  right: <svg viewBox="0 0 16 16"><path d="M1 3h14M6 6.5h9M1 10h14M6 13.5h9" /></svg>,
  indent: <svg viewBox="0 0 16 16"><path d="M1 2h14M7 6h8M7 10h8M1 14h14M1 5.5l3 2.5-3 2.5" /></svg>,
  outdent: <svg viewBox="0 0 16 16"><path d="M1 2h14M7 6h8M7 10h8M1 14h14M4 5.5L1 8l3 2.5" /></svg>,
  link: <svg viewBox="0 0 16 16"><path d="M6.5 9.5l3-3M7 4.5l1.5-1.5a2.8 2.8 0 014 4L11 8.5M9 11.5L7.5 13a2.8 2.8 0 01-4-4L5 7.5" /></svg>,
  undo: <svg viewBox="0 0 16 16"><path d="M4 6h7a3.5 3.5 0 010 7H6M4 6l3-3M4 6l3 3" /></svg>,
  redo: <svg viewBox="0 0 16 16"><path d="M12 6H5a3.5 3.5 0 000 7h5M12 6L9 3M12 6L9 9" /></svg>,
  clear: <svg viewBox="0 0 16 16"><path d="M3 3h9M7.5 3L5 13M10 10l4 4M14 10l-4 4" /></svg>,
};

export function RichTextEditor({
  html,
  onChange,
  insertToken,
}: {
  html: string;
  onChange: (html: string, text: string) => void;
  /** A placeholder button at the end of the toolbar, e.g. {Name}. */
  insertToken?: { label: string; text: string; title: string };
}) {
  const ref = useRef<HTMLDivElement>(null);
  const saved = useRef<Range | null>(null);
  const lastEmitted = useRef<string | null>(null);
  const [active, setActive] = useState<Record<string, boolean>>({});
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState('https://');
  const [textColor, setTextColor] = useState('#000000');
  const [highlight, setHighlight] = useState('#ffff00');

  // Load content from outside (first render, new campaign); ignore our own echoes.
  useEffect(() => {
    if (ref.current && html !== lastEmitted.current) {
      ref.current.innerHTML = sanitizeHtml(html);
      lastEmitted.current = html;
    }
  }, [html]);

  useEffect(() => {
    const onSel = () => {
      const el = ref.current;
      const sel = document.getSelection();
      if (!el || !sel || sel.rangeCount === 0 || !el.contains(sel.anchorNode)) return;
      saved.current = sel.getRangeAt(0).cloneRange();
      const next: Record<string, boolean> = {};
      for (const c of STATE_CMDS) next[c] = document.queryCommandState(c);
      setActive(next);
    };
    document.addEventListener('selectionchange', onSel);
    return () => document.removeEventListener('selectionchange', onSel);
  }, []);

  const emit = () => {
    const el = ref.current;
    if (!el) return;
    const clean = sanitizeHtml(el.innerHTML);
    lastEmitted.current = clean;
    onChange(clean, el.innerText);
  };

  const restore = () => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    const sel = document.getSelection();
    if (saved.current && sel) {
      sel.removeAllRanges();
      sel.addRange(saved.current);
    }
  };

  const exec = (cmd: string, value?: string) => {
    restore();
    document.execCommand('styleWithCSS', false, cmd === 'fontSize' ? 'false' : 'true');
    document.execCommand(cmd, false, value);
    emit();
  };

  const btn = (cmd: string, title: string, content: ReactNode, value?: string) => (
    <button
      type="button"
      className={`rte-btn${active[cmd] ? ' on' : ''}`}
      title={title}
      aria-label={title}
      aria-pressed={cmd in active ? !!active[cmd] : undefined}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => exec(cmd, value)}
    >
      {content}
    </button>
  );

  const applyLink = () => {
    const url = linkUrl.trim();
    setLinkOpen(false);
    if (!/^(https?:\/\/|mailto:)\S+$/i.test(url)) return;
    const sel = saved.current;
    if (sel && sel.collapsed) {
      restore();
      document.execCommand('insertHTML', false, `<a href="${url.replace(/"/g, '%22')}">${url.replace(/</g, '&lt;')}</a>`);
      emit();
    } else exec('createLink', url);
  };

  return (
    <div className="rte">
      <div className="rte-bar" role="toolbar" aria-label="Formatting">
        {btn('undo', 'Undo', I.undo)}
        {btn('redo', 'Redo', I.redo)}
        <span className="rte-sep" />
        {btn('bold', 'Bold', <b>B</b>)}
        {btn('italic', 'Italic', <i>I</i>)}
        {btn('underline', 'Underline', <u>U</u>)}
        {btn('strikeThrough', 'Strikethrough', <s>S</s>)}
        <span className="rte-sep" />
        <select
          className="rte-select"
          title="Font"
          aria-label="Font"
          defaultValue=""
          onChange={(e) => {
            if (e.target.value) exec('fontName', e.target.value);
            e.target.value = '';
          }}
        >
          <option value="">Font</option>
          {FONTS.map((f) => (
            <option key={f} value={f} style={{ fontFamily: f }}>
              {f}
            </option>
          ))}
        </select>
        <select
          className="rte-select narrow"
          title="Size"
          aria-label="Font size"
          defaultValue=""
          onChange={(e) => {
            if (e.target.value) exec('fontSize', e.target.value);
            e.target.value = '';
          }}
        >
          <option value="">Size</option>
          {SIZES.map((s) => (
            <option key={s.level} value={s.level}>
              {s.label}
            </option>
          ))}
        </select>
        <span className="rte-sep" />
        <label className="rte-btn rte-color" title="Text color">
          <span className="rte-a" style={{ borderBottomColor: textColor }}>A</span>
          <input
            type="color"
            aria-label="Text color"
            value={textColor}
            onChange={(e) => {
              setTextColor(e.target.value);
              exec('foreColor', e.target.value);
            }}
          />
        </label>
        <label className="rte-btn rte-color" title="Highlight color">
          <span className="rte-hl" style={{ background: highlight }} />
          <input
            type="color"
            aria-label="Highlight color"
            value={highlight}
            onChange={(e) => {
              setHighlight(e.target.value);
              exec('hiliteColor', e.target.value);
            }}
          />
        </label>
        <span className="rte-sep" />
        {btn('justifyLeft', 'Align left', I.left)}
        {btn('justifyCenter', 'Align center', I.center)}
        {btn('justifyRight', 'Align right', I.right)}
        {btn('insertUnorderedList', 'Bulleted list', I.ul)}
        {btn('insertOrderedList', 'Numbered list', I.ol)}
        {btn('outdent', 'Decrease indent', I.outdent)}
        {btn('indent', 'Increase indent', I.indent)}
        <span className="rte-sep" />
        <button
          type="button"
          className={`rte-btn${linkOpen ? ' on' : ''}`}
          title="Insert link"
          aria-label="Insert link"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setLinkOpen((o) => !o)}
        >
          {I.link}
        </button>
        {btn('removeFormat', 'Clear formatting', I.clear)}
        {insertToken && (
          <button
            type="button"
            className="rte-btn token"
            title={insertToken.title}
            aria-label={insertToken.title}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              if (!saved.current && ref.current) {
                // Never clicked into the editor yet: add at the end.
                const r = document.createRange();
                r.selectNodeContents(ref.current);
                r.collapse(false);
                saved.current = r;
              }
              restore();
              document.execCommand('insertText', false, insertToken.text);
              emit();
            }}
          >
            {insertToken.label}
          </button>
        )}
      </div>
      {linkOpen && (
        <div className="rte-link">
          <input
            type="text"
            value={linkUrl}
            aria-label="Link address"
            autoFocus
            onChange={(e) => setLinkUrl(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                applyLink();
              } else if (e.key === 'Escape') setLinkOpen(false);
            }}
          />
          <button type="button" className="secondary" onClick={applyLink}>
            Apply
          </button>
        </div>
      )}
      <div
        ref={ref}
        id="body"
        className="rte-area"
        contentEditable
        role="textbox"
        aria-multiline="true"
        aria-label="Email body"
        data-placeholder="Write or paste your email content here…"
        suppressContentEditableWarning
        onInput={emit}
        onPaste={(e) => {
          e.preventDefault();
          const h = e.clipboardData.getData('text/html');
          const t = e.clipboardData.getData('text/plain');
          if (h) document.execCommand('insertHTML', false, sanitizeHtml(h));
          else document.execCommand('insertText', false, t);
          emit();
        }}
        onDrop={(e) => e.preventDefault()}
      />
    </div>
  );
}
