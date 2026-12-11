import { useRef } from 'react';
import { textToHtml } from '../../campaign/rich-text';
import { hasNameToken, NAME_TOKEN, type NameFormat } from '../../campaign/personalize';
import { RichTextEditor } from './RichTextEditor';
import { AttachmentList } from './AttachmentList';
import type { Campaign } from '../../types';

const TOKEN_BUTTON = { label: '+ Name', text: NAME_TOKEN, title: "Insert {Name}: each email gets that recipient's name" };

export function MessageSection({ campaign, update }: { campaign: Campaign; update: (fn: (c: Campaign) => Campaign) => void }) {
  const subjectRef = useRef<HTMLInputElement>(null);
  const usesName = hasNameToken(campaign.subject) || hasNameToken(campaign.bodyHtml || campaign.body);
  const missing = campaign.recipients.filter((r) => r.state === 'pending' && (!r.name || r.nameGuessed)).length;

  /** Puts {Name} at the cursor in the subject (at the end if it was never clicked). */
  function insertInSubject() {
    const el = subjectRef.current;
    const v = campaign.subject;
    const start = el && document.activeElement === el ? el.selectionStart ?? v.length : v.length;
    const end = el && document.activeElement === el ? el.selectionEnd ?? start : start;
    const before = v.slice(0, start);
    const pad = before && !/\s$/.test(before) ? ' ' : '';
    const next = before + pad + NAME_TOKEN + v.slice(end);
    update((c) => ({ ...c, subject: next }));
    const caret = start + pad.length + NAME_TOKEN.length;
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(caret, caret);
    });
  }

  return (
    <section aria-labelledby="msg-h">
      <h3 className="step" id="msg-h">
        02 / Message
      </h3>
      <div className="label-row">
        <label htmlFor="subject">Subject</label>
        <button
          type="button"
          className="token-btn"
          onMouseDown={(e) => e.preventDefault()}
          onClick={insertInSubject}
          title={TOKEN_BUTTON.title}
        >
          {TOKEN_BUTTON.label}
        </button>
      </div>
      <input
        id="subject"
        ref={subjectRef}
        type="text"
        value={campaign.subject}
        placeholder="Your subject goes here"
        onChange={(e) => {
          const v = e.target.value;
          update((c) => ({ ...c, subject: v }));
        }}
      />
      <label id="body-l" onClick={() => document.getElementById('body')?.focus()}>Email body</label>
      <RichTextEditor
        html={campaign.bodyHtml || textToHtml(campaign.body)}
        onChange={(html, text) => update((c) => ({ ...c, bodyHtml: html, body: text }))}
        insertToken={TOKEN_BUTTON}
      />
      <div className="field-foot">
        <span>Formatted · include your signature here</span>
        <span>{campaign.body.trim().length} characters</span>
      </div>
      {usesName && (
        <div className="name-settings">
          <label htmlFor="name-format">{NAME_TOKEN} becomes</label>
          <select
            id="name-format"
            value={campaign.nameFormat}
            onChange={(e) => {
              const v = e.target.value as NameFormat;
              update((c) => ({ ...c, nameFormat: v }));
            }}
          >
            <option value="first">First name</option>
            <option value="full">Full name</option>
          </select>
          <label htmlFor="name-fallback">If no name, use</label>
          <input
            id="name-fallback"
            type="text"
            value={campaign.nameFallback}
            placeholder="(leave out)"
            maxLength={40}
            onChange={(e) => {
              const v = e.target.value;
              update((c) => ({ ...c, nameFallback: v }));
            }}
          />
          {missing > 0 && (
            <span className="muted">
              {missing} pending recipient{missing > 1 ? 's have' : ' has'} no name
            </span>
          )}
        </div>
      )}
      <AttachmentList campaign={campaign} update={update} />
    </section>
  );
}
