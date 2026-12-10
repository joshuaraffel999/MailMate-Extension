# MailMate --- Final Product Specification

**Version:** 1.0\
**Date:** December 2, 2026\
**Product:** Chrome browser extension for Zoho Mail\
**Primary interface:** Persistent browser side panel\
**Email delivery:** Zoho Mail's normal web interface\
**AI:** Not used\
**Email APIs / SMTP:** Not used for message delivery

------------------------------------------------------------------------

## 1. Product overview

MailMate is a Chrome extension that helps an authorized user prepare and
manage a sequence of individual business emails from their logged-in
Zoho Mail account.

The user supplies the recipient addresses, subject, and complete message
body. The user configures a daily cap and a delay between sends, reviews
the campaign, and clicks **Start**. The extension then processes
eligible recipients in order through Zoho Mail's visible web interface.

The extension must not pretend to be a human, disguise automation, evade
spam controls, bypass CAPTCHA or security checks, or work around Zoho's
sending restrictions. It must only be used for legitimate, relevant
business correspondence to recipients the sender is authorized to
contact.

**Important Zoho policy constraint:** Zoho Mail's published policy says
Zoho Mail is not for mass or marketing email to unknown recipients and
does not support bulk/burst sending. MailMate must not be used as a
bulk-email or cold-outreach system. If the intended campaign is mass
marketing, promotional distribution, or unsolicited outreach, use a
purpose-built service that permits that use case, such as Zoho
Campaigns, subject to its rules and consent requirements.

## 2. Goals

-   Provide a persistent side panel while the user works in Zoho Mail.
-   Allow recipients to be entered manually or imported from CSV.
-   Allow the user to supply the exact subject and body.
-   Provide daily cap choices of **50**, **80**, **100**, or **Custom**.
-   Allow a user-configured delay between eligible messages.
-   Start, pause, resume, and stop a campaign.
-   Send each message as a separate email through Zoho Mail's native
    interface.
-   Track confirmed sends, failures, skipped recipients, and pending
    recipients.
-   Prevent duplicate sends after reloads or interruptions.
-   Enforce provider restrictions and stop on warnings, blocks, or
    security challenges.

## 3. Non-goals

-   No AI writing, rewriting, classification, or recipient research.
-   No Gmail, Microsoft Graph, Zoho Mail API, SMTP, or direct-send
    endpoint for delivery.
-   No password collection or storage.
-   No CAPTCHA solving, MFA bypass, anti-bot evasion, or hidden
    automation.
-   No randomized mouse movement or typing intended to conceal
    automation.
-   No bulk marketing, unsolicited cold email, purchased lists, or mass
    distribution.
-   No guarantee that a configured daily cap is permitted by Zoho or the
    sender's organization.

## 4. Supported platform

### Initial release

-   Google Chrome desktop.
-   Zoho Mail web application, using the user's existing authenticated
    browser session.
-   Chrome Manifest V3.
-   Persistent Chrome side panel.

### Future compatibility

Firefox and other Chromium-based browsers may be considered after the
Chrome implementation is stable. Other Zoho interfaces or regional
domains must be tested separately before being declared supported.

## 5. User workflow

1.  User signs in to Zoho Mail normally.
2.  User opens the MailMate side panel.
3.  User adds recipients manually or imports a CSV file.
4.  Extension validates addresses and identifies duplicates.
5.  User enters the email subject and complete body.
6.  User selects a daily cap: 50, 80, 100, or Custom.
7.  User configures an interval and optional permitted sending window.
8.  Extension displays a campaign preview and validation summary.
9.  User confirms that recipients are appropriate to contact and clicks
    **Start**.
10. Extension prepares one individual message at a time in Zoho Mail.
11. Before each send, the extension checks the recipient, subject, body,
    campaign state, daily cap, and provider status.
12. The message is submitted using Zoho Mail's normal Send control.
13. The extension verifies the result before recording the message as
    sent.
14. The extension waits for the configured interval before processing
    the next eligible recipient.
15. The campaign pauses or completes when its conditions are met.

The user must be able to pause or stop the campaign at any time. A stop
request must prevent any further message from being submitted.

## 6. Side panel interface

The side panel contains these sections:

### 6.1 Campaign

-   Campaign name (optional).
-   Current Zoho account identity, when it can be safely read from the
    visible page.
-   Connection status: Connected, Not detected, Session expired, or
    Attention required.
-   Campaign status: Draft, Ready, Running, Paused, Stopped, Completed,
    or Blocked.

### 6.2 Recipients

Support two input methods:

**Manual entry** - Add one address at a time. - Paste multiple addresses
separated by commas, semicolons, spaces, or new lines. - Remove
individual addresses. - Clear the list after confirmation.

**CSV import** - Accept `.csv` files. - Support a header named `email`;
optionally allow a user to select the email column when the header
differs. - Parse locally in the browser. - Preview imported rows before
adding them. - Show valid, invalid, and duplicate counts. - Allow
invalid rows to be downloaded or copied for correction. - Do not upload
the CSV to an external service.

Example:

``` csv
email
person1@example.com
person2@example.com
person3@example.com
```

The extension sends one separate message per recipient. It must not put
the whole list in To, CC, or BCC.

### 6.3 Email content

-   **From:** Use the account selected in Zoho's native composer. Do not
    silently change the sender identity.
-   **To:** One recipient for the current message.
-   **Subject:** User-provided text.
-   **Body:** User-provided content.
-   **Format:** Plain text for MVP; rich-text support may be added after
    testing.
-   **Signature:** Use Zoho's configured signature only if the user has
    enabled it and the behavior is verified. Avoid appending a second
    signature.

No AI is used to generate or alter the content. The extension must
preserve the user's supplied subject and body.

### 6.4 Sending settings

**Daily cap selector** - 50 emails - 80 emails - 100 emails - Custom
number

The custom value must be a positive whole number. The UI must explain
that this is a local campaign ceiling, not a statement of Zoho's
permitted quota.

**Interval** - User-configured delay between messages. - Display the
interval clearly in seconds or minutes. - Reject zero or negative
values. - Do not use random delays to disguise automation. - The
extension must not use the interval to bypass provider limits or
anti-abuse systems.

**Optional schedule** - Start time. - End time. - Time zone shown
explicitly. - Pause outside the configured window.

### 6.5 Controls

-   **Start:** Begins the approved campaign.
-   **Pause:** Stops progression after the current operation reaches a
    safe point.
-   **Resume:** Continues with the next eligible recipient after
    revalidation.
-   **Stop:** Ends the campaign and prevents further sends.
-   **Preview:** Shows the exact message and recipient before the
    campaign starts.

A campaign-level Start action is not permission to ignore provider
warnings or send to recipients who have not been authorized for contact.

## 7. Daily cap and provider-limit enforcement

The selected value (50, 80, 100, or Custom) is a maximum number of
successful sends MailMate may initiate within its configured tracking
period.

The effective sending ceiling must be the lowest of:

1.  The user's MailMate campaign cap.
2.  Any lower organization or administrator policy.
3.  Zoho's current account-specific sending and recipient restrictions.
4.  Any applicable legal, consent, or recipient-contact restriction.

Zoho's published limits are dynamic and can depend on account type,
sender reputation, recipient engagement, and other factors. The
published Zoho documentation describes external sending limits on a
rolling hourly basis and states that bulk/burst sending is not
supported. The extension must not assume that 50, 80, or 100 messages
per day is automatically permitted.

### Counting rules

-   Count a message only after successful submission is confirmed.
-   Do not count a failed or unconfirmed attempt as a confirmed send.
-   However, an ambiguous submission must be marked **Needs review** and
    must not be retried automatically, because the message may already
    have been sent.
-   Track the campaign's successful sends and the extension's own recent
    sending activity.
-   Do not claim to know the account's complete Zoho quota unless Zoho
    exposes a reliable account-specific value through the visible
    interface.
-   If the provider's limit is unknown, the extension must not treat the
    user's selected cap as permission to send.

### When a restriction is detected

-   Stop the campaign immediately.
-   Show the provider's visible warning or error in the side panel.
-   Do not retry repeatedly.
-   Do not switch accounts, routes, or sending methods to get around the
    restriction.
-   Require the user to resolve the issue and explicitly resume, if
    resumption is permitted.

## 8. Zoho Mail browser interaction

All message delivery must use the normal Zoho Mail website interface and
the user's existing login session.

The browser controller may: - Detect the supported Zoho Mail page. -
Open the native New Mail composer. - Locate the To, Subject, body, and
Send controls. - Populate the fields with the exact user-provided
content. - Read back the visible values to verify them. - Submit only
after all pre-send checks pass. - Observe visible confirmation and/or
the Sent folder to verify submission.

The controller must: - Prefer stable accessible labels, roles, and DOM
attributes over screen coordinates. - Avoid brittle selectors tied to
transient CSS classes where possible. - Detect composer changes and
unexpected page states. - Never bypass login, MFA, CAPTCHA, security
challenges, or provider restrictions. - Stop when the page structure is
unsupported or the correct controls cannot be identified. - Never report
success merely because the Send button was clicked.

Zoho's composer can be configured for inline, new-tab, or new-window
behavior. The extension must document and test the supported composer
configuration. MVP should support one documented Zoho composer mode and
clearly report unsupported configurations.

## 9. Campaign state and sending logic

Each recipient has one of these states:

-   Pending
-   In progress
-   Sent (confirmed)
-   Failed (confirmed not sent)
-   Needs review (submission outcome ambiguous)
-   Skipped
-   Invalid

Recommended per-recipient process:

1.  Confirm campaign is Running.
2.  Confirm daily cap and schedule permit another send.
3.  Confirm the Zoho page is authenticated and supported.
4.  Select the next Pending recipient.
5.  Open the native composer.
6.  Populate one recipient, subject, and body.
7.  Verify the visible fields exactly match the campaign data.
8.  Check for provider warnings or unexpected prompts.
9.  Submit through Zoho's native Send control.
10. Verify confirmation.
11. Record Sent only when confirmed.
12. If outcome is ambiguous, record Needs review and stop automatic
    retry for that recipient.
13. Wait the configured interval before the next eligible operation.

No message should be sent to multiple recipients in a single To, CC, or
BCC field.

## 10. Progress and activity log

Display:

-   Total imported recipients.
-   Valid recipients.
-   Invalid recipients.
-   Duplicates removed.
-   Confirmed sends in the current tracking period.
-   Remaining campaign allowance.
-   Pending recipients.
-   Failed messages.
-   Messages requiring review.
-   Current campaign state.
-   Next eligible action time, when known.

Each activity record should include: - Recipient address. - Subject. -
Timestamp and time zone. - Outcome. - Error or provider message, if any.

The log must distinguish **submitted** from **confirmed sent**. Do not
expose message content in logs unless the user explicitly enables that
option.

## 11. Persistence and recovery

Use `chrome.storage.local` for campaign state and settings.

Persist: - Recipient list and per-recipient states. - Subject and
body. - Selected cap and interval. - Schedule and time zone. - Campaign
state. - Confirmed send count and timestamps. - Activity log.

Because Manifest V3 service workers may be suspended, the extension must
not depend on a continuously running background timer. Use recoverable
state and re-check all conditions when the browser or Zoho tab becomes
active.

After a browser restart or extension reload: - Restore the campaign as
Paused, not Running. - Show the last known progress. - Require explicit
user action to resume. - Never automatically resend an ambiguous
message.

## 12. Security and privacy

-   Never request or store the user's Zoho password.
-   Reuse the authenticated Zoho browser session.
-   Request only the Chrome permissions needed for the supported Zoho
    Mail domain and side panel.
-   Process CSV data locally.
-   Do not transmit recipient lists or message bodies to a third-party
    server.
-   Do not include analytics that collect email addresses or message
    content.
-   Protect local campaign data and provide a Clear Campaign Data
    action.
-   Do not read unrelated mailbox messages.
-   Only inspect the compose page and visible status information needed
    for the task.
-   Provide a persistent indicator when automation is active.

## 13. Error handling

The extension must handle:

-   Zoho page not open.
-   Unsupported Zoho domain or page layout.
-   Session expired or user signed out.
-   Composer not found.
-   Recipient field not found.
-   Subject or body field not editable.
-   Recipient validation error.
-   Send control unavailable.
-   Network interruption.
-   Provider rate-limit or policy warning.
-   CAPTCHA, MFA, or security challenge.
-   Browser tab closed or navigated away.
-   Submission outcome ambiguous.
-   Duplicate recipient.
-   Daily cap reached.
-   Schedule window closed.

For security challenges, provider restrictions, and ambiguous send
outcomes, stop and ask the user to resolve the condition. Do not attempt
automated circumvention.

## 14. Recommended technology

  Layer                     Technology
  ------------------------- ---------------------------------------------
  Browser extension         Chrome Manifest V3
  Language                  TypeScript
  UI                        React
  Styling                   CSS or Tailwind CSS
  Side panel                Chrome Side Panel API
  Zoho interaction          Content scripts and DOM
  Background coordination   Extension service worker
  Local persistence         `chrome.storage.local`
  CSV parsing               Local JavaScript CSV parser
  Testing                   Playwright plus manual Zoho account testing
  Build                     Vite

Suggested project structure:

``` text
mailmate/
├── public/
│   └── icons/
├── src/
│   ├── background/
│   │   └── service-worker.ts
│   ├── content/
│   │   ├── zoho-detector.ts
│   │   ├── composer-controller.ts
│   │   └── send-verifier.ts
│   ├── sidepanel/
│   │   ├── App.tsx
│   │   ├── components/
│   │   └── styles/
│   ├── csv/
│   │   └── import-parser.ts
│   ├── campaign/
│   │   ├── campaign-manager.ts
│   │   ├── scheduler.ts
│   │   ├── limits.ts
│   │   └── state.ts
│   ├── storage/
│   │   └── local-storage.ts
│   └── types/
│       └── index.ts
├── manifest.json
├── package.json
└── README.md
```

## 15. Development phases

### Phase 1 --- Extension foundation

-   Create Manifest V3 project.
-   Build persistent side panel.
-   Add settings and local storage.
-   Detect supported Zoho Mail pages.

### Phase 2 --- Recipient management

-   Manual entry.
-   CSV import.
-   Validation and duplicate detection.
-   Preview and removal.

### Phase 3 --- Message editor

-   Subject and body fields.
-   Exact-content preview.
-   Optional signature handling.
-   Draft campaign persistence.

### Phase 4 --- Safe Zoho UI integration

-   Detect native composer.
-   Populate fields.
-   Verify field values.
-   Implement user-confirmed sending.
-   Verify sent status.

### Phase 5 --- Campaign controls

-   Daily cap presets: 50, 80, 100, Custom.
-   Configurable interval.
-   Start, Pause, Resume, Stop.
-   Provider restriction handling.
-   Daily tracking and progress display.

### Phase 6 --- Reliability and release

-   Restart recovery.
-   Duplicate prevention.
-   Ambiguous-send handling.
-   Accessibility and responsive layout.
-   Manual testing against the supported Zoho UI.
-   Privacy and permission review.

## 16. Acceptance criteria

The MVP is complete when:

1.  The extension opens a persistent Chrome side panel.
2.  It recognizes the supported Zoho Mail interface.
3.  Users can add recipients manually.
4.  Users can import and preview a CSV recipient list.
5.  Invalid and duplicate addresses are identified.
6.  Users can enter a subject and body without AI modification.
7.  Users can select 50, 80, 100, or a custom campaign cap.
8.  Users can configure a sending interval.
9.  Users can preview and approve the campaign.
10. Start, Pause, Resume, and Stop controls work reliably.
11. Each message is addressed to one recipient.
12. Sending occurs through Zoho Mail's native interface.
13. Confirmed sends are recorded accurately.
14. Ambiguous submissions are never automatically resent.
15. Provider restrictions and security challenges stop the campaign.
16. Campaign state survives browser or extension restarts.
17. The extension does not use email APIs or SMTP for delivery.
18. No feature attempts to disguise automation or bypass provider
    limits.

## 17. Official Zoho references

-   [Zoho Mail --- Rates, limits, and
    policies](https://www.zoho.com/mail/help/adminconsole/rates-and-limits.html)
-   [Zoho Mail --- Usage
    policy](https://www.zoho.com/mail/help/usage-policy.html)
-   [Zoho Mail --- Create and send
    email](https://www.zoho.com/mail/help/sending-mails.html)
-   [Zoho Mail --- Compose
    preferences](https://www.zoho.com/mail/help/compose.html)

Zoho's published limits and policies may change. Verify the current
account-specific limits and organizational rules before enabling any
campaign.

------------------------------------------------------------------------

## Final product definition

MailMate is a **non-AI, Zoho Mail browser-side assistant for preparing
and managing authorized individual business correspondence**. It imports
recipients, uses user-written content, enforces a configurable local cap
and interval, and operates through Zoho's normal web interface. It does
not provide a mechanism for bulk marketing, unsolicited mass outreach,
or evading Zoho's sending controls.
