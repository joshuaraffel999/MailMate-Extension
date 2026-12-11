# MailMate

Chrome (Manifest V3) side panel extension that helps prepare individual, authorized
business emails in Zoho Mail's normal web interface. No AI, and no SMTP or API delivery.
See `mailmate_final_specification.md`.

## Status

- Campaign editor: recipients (manual entry or local CSV import, with validation and duplicate removal),
  subject and formatted body, up to 5 attachments (20 MB total, the same files for every recipient),
  daily cap (50 / 80 / 100 / custom, rolling 24 hours), interval in minutes (0.5 to 120, typed or
  picked from presets, optionally random between half and 1.5x the value) and an optional sending window.
- Recipient names: a name column in CSV imports (first name, full name, or first + last), names pasted
  with addresses (`Anna Lee <anna@acme.com>` or `anna@acme.com, Anna`), names typed or fixed in the list,
  and an optional *Fill names from addresses* button whose guesses stay grey and unused until accepted.
  The **+ Name** button puts `{Name}` in the subject or body; each email gets that recipient's first or
  full name, or a word you choose (default "there") when there is no name.
- Review step with the exact message for each recipient (Prev / Next), warnings for missing names, and a
  recipient-consent confirmation before starting.
- Sending engine: for each recipient it opens Zoho's **New Mail**, fills To, Subject and body, attaches
  the files through Zoho's own attach control and waits for the upload to finish, reads
  every field back, clicks Zoho's **Send**, and records *Sent* only after Zoho shows a "sent" confirmation.
- Stops on Zoho warnings, CAPTCHA or security checks. An unconfirmed send is marked *Needs review* and is
  never retried automatically. After a browser or extension restart the campaign comes back *Paused*.
- Pause, Resume and Stop; progress, allowance and an activity log (message content is not logged).
- Settings (gear icon): composer diagnostics and *Clear campaign data*.

Supported for now: `https://mail.zoho.com` (standalone Mail) and `https://workplace.zoho.com` (Zoho Workplace, Mail app),
with the composer opening as a tab inside the Mail view. Other regional domains are not yet tested.

Known limits:
- The body replaces whatever Zoho puts in the composer, including an automatic signature. Put your
  signature at the end of the body.
- Attachments are uploaded again for every email, so large files make each send slower.
- Keep the Zoho tab open. Chrome slows down background tabs, which can make sends take longer.

## Build

```
npm install
npm run build
```

Output goes to `dist/`.

## Load in Chrome

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and select the `dist` folder.
3. After each rebuild, click the reload icon on the extension card, then reload the Zoho tab.

## Composer diagnostics

1. Sign in at https://mail.zoho.com/zm/ and click the MailMate toolbar icon.
2. Check that the panel shows **Connected**.
3. Click **New Mail** in Zoho. Leave the composer empty.
4. In the panel, click **Inspect composer**, then **Copy report (JSON)**.
5. Repeat with Zoho's other composer modes if you use them (Settings → Compose:
   inline, new tab, or pop-up window).

The report holds element attributes only (labels, roles, ids, classes, data attributes).
Field contents are replaced by their lengths, and attribute values containing `@` are dropped.

## Layout

```
src/
  background/service-worker.ts   message routing, Zoho tab tracking, session-expiry detection
  content/index.ts               content script entry: status heartbeat, inspection requests
  content/zoho-detector.ts       page and login detection
  content/composer-inspector.ts  read-only composer structure report (spike)
  sidepanel/                     React UI
  storage/local-storage.ts       chrome.storage wrappers
  types/index.ts                 shared types and messages
```

## Release for another PC

1. Raise `"version"` in `public/manifest.json`.
2. Run `npm run package`. It builds and writes `release/MailMate-<version>.zip`
   (the built extension plus `INSTALL.txt`). Add `-- --force` to overwrite an existing zip of the same version.
3. Send the zip. The other PC follows `INSTALL.txt` (Developer mode → Load unpacked).
