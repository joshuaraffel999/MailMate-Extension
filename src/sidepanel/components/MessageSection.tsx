import { textToHtml } from '../../campaign/rich-text';
import { RichTextEditor } from './RichTextEditor';
import { AttachmentList } from './AttachmentList';
import type { Campaign } from '../../types';

export function MessageSection({ campaign, update }: { campaign: Campaign; update: (fn: (c: Campaign) => Campaign) => void }) {
  return (
    <section aria-labelledby="msg-h">
      <h3 className="step" id="msg-h">
        02 / Message
      </h3>
      <label htmlFor="subject">Subject</label>
      <input
        id="subject"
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
      />
      <div className="field-foot">
        <span>Formatted · include your signature here</span>
        <span>{campaign.body.trim().length} characters</span>
      </div>
      <AttachmentList campaign={campaign} update={update} />
    </section>
  );
}
