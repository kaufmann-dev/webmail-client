# Repository Instructions

## Build and Verification

```bash
pnpm install
pnpm check             # svelte-kit sync + svelte-check; run after Svelte/TS changes
pnpm lint              # prettier --check + eslint
pnpm format            # prettier --write
pnpm test              # vitest (node environment, src/**/*.spec.ts)
pnpm build             # run after routing, server, or config changes
pnpm db:generate       # after editing src/lib/server/db/schema.ts
```

- Generate migrations with Drizzle Kit only; they live in `drizzle/` and run in the server `init`
  hook. `drizzle-kit generate` needs `DATABASE_URL` set (any value) because of `drizzle.config.ts`.
- Use Node 26 and pnpm 12. Better Auth tables live in `src/lib/server/db/auth-schema.ts`, the app's
  own tables in `src/lib/server/db/schema.ts`.
- Local Postgres is the Podman container `postgres-sveltekit` (database `webmail`). Use `podman`, not
  `docker`.
- Vitest requires an assertion in every test (`expect.requireAssertions`).
- Keep sign-in settings, environment variables, and Coolify settings together in the single
  `## Coolify Deployment` README section. Keep the README short and user-facing; implementation
  details belong in this file.
- Coolify builds with Railpack from `engines.node`, `packageManager`, and the `start` script; no
  `railpack.json` is needed.

## SvelteKit 3 Conventions

- There is no `svelte.config.js`; Kit options live in `sveltekit({...})` in `vite.config.ts`.
- `paths.origin` comes from `ORIGIN` at build time (adapter-node 6 has no runtime `ORIGIN`).
  Better Auth's `baseURL` and the MCP resource URL must match it.
- Declare env vars in `src/env.ts` (pass-through validators keep them optional for builds and
  tests) and read them from `$app/env/private`. Add required ones to `assertEnv()` in
  `src/lib/server/env.ts` and to `.env.example`.
- Import app code through `#lib/...` with `.js` extensions, not `$lib`.
- `resolve()` route IDs include the `(app)` group, e.g. `resolve('/(app)/compose')`.
- `goto` options are `replace`, `reset`, and `shallow` (with `state`; it changes the URL without
  loading and still runs navigation callbacks). There is no `replaceState`, `noScroll`, or
  `keepFocus`.
- Svelte 5 runes only; avoid `$effect`. Remote functions are not used.
- shadcn-svelte components in `src/lib/components/ui` are generated; adding more needs a temporary
  `tsconfig.json` with explicit `$lib` paths, then rewriting their `$lib/` imports to `#lib/`.

## Architecture Rules

- All IMAP/SMTP and Exchange access goes through `src/lib/server/mail/`. Routes and MCP tools never
  talk to `imapflow`, `nodemailer`, or Exchange directly. The public functions in `messages.ts`,
  `folders.ts`, `compose.ts`, and `accounts.ts` branch on `provider === 'exchange'`.
  - `folders.ts`: listing (cached) and creating, renaming, moving, and deleting folders. Role folders
    cannot be renamed, moved, or deleted; deleting is permanent and includes subfolders (IMAP deletes them
    deepest first, Exchange uses `HardDelete`). With `onlyEmpty` (MCP), a folder whose subtree
    still holds messages is refused.
  - `imap.ts`: the per-account connection pool (`withClient`, `withMailbox`). A command silent for
    30 s (`socketTimeout`) closes the connection; requests still waiting for the mailbox lock then
    retry once on a new one. Account failures are recorded in `mail_account.last_error` through
    `account-status.ts`.
  - `ews/`: Exchange accounts over either Exchange Web Services (`exchange_transport = 'ews'` or
    `null`: SOAP + Basic auth at `/EWS/Exchange.asmx`, with `redirect: 'manual'` so `/owa`
    redirects report a clear hint) or Outlook on the web (`exchange_transport = 'owa'`: Forms sign-in
    at `/owa/auth.owa` + WCF JSON at `/owa/service.svc`), with the account's `server` and optional
    `username`, and no IMAP: `client.ts` (transport dispatch, SOAP requests, errors),
    `owa.ts` (in-memory per-account OWA cookie/`X-OWA-CANARY` session cache, single re-login on
    expiry, sign-out at `/owa/logoff.owa` of connection tests and forgotten sessions, since Exchange
    keeps a session's mailbox sessions open until they time out and allows only a few dozen per
    mailbox (`MapiExceptionSessionLimit`, reported from the `errorfe.aspx` redirect), and
    `/owa/service.svc/s/GetFileAttachment` downloads of attached items as .eml, since OWA's
    `GetAttachment` refuses any `AttachmentShape` and so leaves out their MIME source),
    `requests.ts` (`EwsRequest` carrying both SOAP and OWA payloads), `owa-requests.ts` (WCF
    DataContract JSON builders; text searches are substring restrictions on subject, body, sender,
    and recipient names, since OWA answers an AQS `QueryString` with an empty search folder; and
    `calendar:Location` is requested as `EnhancedLocation`), `owa-normalize.ts` (maps OWA JSON
    responses into the same `XmlNode` shape as SOAP, including the CalendarItem members OWA names
    `ResponseType` and `FreeBusyType`), `items.ts` (response mapping), `folders.ts`, `messages.ts`,
    `compose.ts` (drafts and sending as MIME, meetings as calendar items, their updates and
    cancellations, native meeting responses), and `calendar.ts` (free/busy through
    `GetUserAvailability`, which `ewsOperation` calls because it has no response messages and
    which needs a UTC zone with two distinct transitions; sent meetings found by UID wherever they
    moved, through `PidLidCleanGlobalObjectId`, since Exchange's UIDs are that ID in hex, or in a
    calendar view of their time for UIDs Exchange did not create; events through `listEvents`, a
    calendar view of IDs then `GetItem`, and `getEvent`, whose attendee answers and reply times
    come only from items the user organizes). Lists page by received time (`timeCursors` in `items.ts`, so moving or
    flagging listed messages shifts no page; text searches page by position) and, like
    conversations, skip items Exchange is still sending (a sent meeting's invitation passes
    through Drafts), for up to 15 minutes after they were submitted; later they show again, as
    stuck, so they can be deleted. A submitted item is never a draft. Flag updates change the
    items still there and then throw `MessageGoneError` for any that are gone. Reading fetches the calendar part of meeting messages and of messages
    carrying a calendar part (meeting drafts); when that or the embedded images fail, the read is
    `incomplete`: shown without them (MCP `get_message` says `incomplete`), never cached, and
    refused for editing or sending drafts, answering invitations, and changing meetings, which
    would lose the meeting or the images. X.500 sender addresses are resolved in small batches, and only answers are
    remembered.
  - `messages.ts`: listing, search, reading, moving, and threads. The web list's first page uses
    `listMessagesInStages` (accounts still loading are left out of paging); MCP and "Load more"
    use `listMessages`, which waits for every account. Reading fetches only body text,
    calendar parts, and embedded images (`structure.ts`); attachments download on demand, and so do
    embedded images by part ID (`ReadMessage.images`, `MessagePlan.images`). Read
    messages stay in an in-memory cache that `setFlags`, `moveMessages`, and `deleteMessages` keep
    current; drafts are read `fresh`, since Exchange keeps a draft's item ID when another program
    edits it. imapflow reports failed commands as `false`: check every STORE, MOVE, EXPUNGE, and
    SEARCH result with `required` / `searchUids`. On Gmail, archiving outside Inbox, Spam, and
    Trash removes the Inbox label and leaves the message where it is, and deleting (drafts
    included) moves to Trash and expunges there, since an expunge elsewhere only removes the label
    (archiving or trashing the message, per the user's Gmail IMAP settings). Paged lists continue past
    messages they leave out (`AccountPage.last`), and accounts that are slow or failed count as
    done for "Load more".
  - `compose.ts`: drafts and sending. Outgoing mail is HTML (`html-body.ts`: the document around
    the editor HTML, in the account's font from `MAIL_FONTS` in `src/lib/html.ts` or none, and its
    `html-to-text` plain-text alternative); `data:` images go out as embedded parts.
    `Draft.meeting` makes a message a meeting invitation (`to` required, `cc` optional attendees,
    no Bcc or attachments): drafts are ordinary Drafts messages with an iMIP request part, which
    `meetingOf` reads back; sending creates an Exchange calendar item, or mails the request over
    SMTP (it does not enter the user's calendar there). `updateMeeting` and `cancelMeeting` change
    a sent, non-recurring meeting, given its invitation or any later update, as the meeting is
    now: Exchange updates or cancels the calendar item and takes its current state from it; SMTP
    continues from the newest version this app sent (`sent_meeting`, so an older invitation
    undoes nothing, and canceled meetings are refused) and sends the request again with a higher
    `SEQUENCE` (after a CANCEL to removed attendees; a failed update after it says so, and a
    retry sends both) or an iMIP CANCEL. When only the attendees change, only added (or role-changed)
    and removed attendees hear of it (`meetingNotices` in `invitations.ts`): Exchange uses
    `SendToChangedAndSaveCopy` and takes the attendees from the calendar item, since such an
    update names only its recipients; SMTP keeps every attendee in the headers and limits the
    envelope (`sendDraft`'s `deliverTo`, which stores only a Sent copy when it is empty).
    `sendDraft` marks the message a reply answers, found by its In-Reply-To when the reply comes
    from a draft.
  - `body-text.ts`: bodies as plain text for AI clients (`ReadMessage.detail.text`) from the HTML
    when there is one: decoded entities, Markdown data tables, embedded images numbered as
    `[image N: name]` (`ReadMessage.images[N-1]`; other images stay `[image: name]`), and the new text
    without quoted messages (`ReadMessage.newText`, by quote containers first, then text patterns;
    forwards keep everything), plus list previews. `messagePreviews` reads only the start of the
    IMAP text part, or Exchange's `item:Preview` (plain text; quote headers cut even where
    Exchange's 255-character cut left them incomplete).
  - `conversations.ts`: groups a listed page by conversation (the provider's conversation ID where
    there is one, else Message-ID / In-Reply-To / References). The other members come from
    `conversationMembers` in `messages.ts`, which searches the same sources as `getThread`, so
    counts and `last_from_me` agree with `get_thread`: every folder but Trash and Spam on Gmail and
    Exchange, elsewhere Inbox, Sent, and Archive.
  - `threading.ts`: pure reply and forward header logic, the HTML quote and forward block (dates
    in the `TIME_ZONE` env var's zone, default UTC, with the offset in effect then), and
    `composeBody` (text, `wm-signature` block, `wm-quote` block). `mail_account.reply_style` picks
    how both look: `standard`, or `outlook` for a German Outlook's header block (`Von:`,
    `Gesendet:`, …), unindented original, and `AW:` / `WG:` subjects. The account that received the
    original decides; changing the sender in the editor swaps only the signature.
  - `invitations.ts`: pure calendar invitation parsing, iMIP replies, and meeting requests
    (ical.js, in UTC); `respondToInvitation` in `compose.ts` sends replies. `time-zones.ts` converts
    wall-clock times in IANA zones with `Intl` only.
  - `availability.ts`: free times for a meeting (`freeTimes`, pure: weekdays, working hours,
    tentative counts as busy) from Exchange free/busy; served to the compose form by
    `/api/availability` and to MCP by `find_meeting_times`. Exchange only.
  - `calendar.ts`: calendar events for MCP `list_events` and `get_event` (at most 92 days, from a
    time window's start on). Exchange only; IMAP accounts have no calendar.
- Reply and forward headers (`In-Reply-To`, `References`, subject prefixes, recipients) are built
  only by `prepareReply` / `prepareForward` in `compose.ts`, using `threading.ts`. Never accept them
  from MCP input.
- Messages are addressed by opaque refs from `message-ref.ts`: account, path, UIDVALIDITY, and UID
  over IMAP; account, folder path, and EWS item ID on Exchange. Resolve them with `resolveRef` /
  `groupRefs`, which scope accounts to the user; `imapLocator` / `ewsLocator` reject a ref of the
  wrong kind. MCP clients never see these refs: `mcp/refs.ts` maps them to 10-character refs in
  `mcp_message_ref`. `moveMessages` finds every destination first and collects the new refs of
  moved messages as it goes (in a map the caller passes), so short refs follow them even when a
  later group fails, and `withMessage` in `tools.ts` finds a message moved elsewhere by its
  Message-ID when an
  operation throws `MessageGoneError` (`errors.ts`, thrown wherever a ref no longer finds its
  message); `update_messages` looks up moved messages the same way before acting.
  `findMessage` fails rather than report "not found" when a folder could not be searched. A ref
  never takes over a message that has its own ref (`McpRefs.followed`), and refs of messages that
  are gone lose their Message-ID (`McpRefs.gone`), so they fail at once instead of searching
  every folder again. `readDraft` (editing and `send_draft`) refuses messages that are not drafts.
- Mail is never stored in the database (`mcp_message_ref` and `mcp_event_ref` hold identifiers only;
  `invitation_response` holds the user's answer per invitation UID and SEQUENCE, which reading
  applies as `Invitation.ownStatus`, since the invitation's own calendar part never records it;
  `sent_meeting` holds the UID, SEQUENCE, and Message-ID of the newest version of meetings changed
  over SMTP). Credentials are AES-GCM encrypted with `CREDENTIALS_KEY`
  (`crypto.ts`, `credentials.ts`); never return `MailAccount.secret` to the browser (use
  `toSummary`, or `toAccountDetails` on the account settings page).
- Throw `MailError` for messages that are safe to show users and AI clients.
- Message HTML is sanitized in `render.ts` (style sheets from `<head>` are kept, since Outlook sets
  its paragraph spacing there) and rendered only in the sandboxed iframe in
  `message-body.svelte` (no `allow-scripts`, no referrer; the CSP blocks remote loads in Spam until
  allowed). A click on a loaded, unlinked image opens it in `image-viewer.svelte` outside the frame,
  without a referrer.
- Attachments open in a new tab when `viewType` (`src/lib/attachment-view.ts`) allows it: PDF, raster
  images, and text formats (always as `text/plain`). Everything else, above all HTML and SVG, which
  could run scripts in the app's origin, is served as `application/octet-stream` with
  `Content-Disposition: attachment`. Shown images and text carry a `sandbox` CSP; PDFs do not, since
  Chrome's viewer fails in a sandbox. `attachment-chip.svelte` shows attachments in the reader and the
  editor; its download links rely on the `download` attribute, and files not saved yet open as blob
  URLs typed by `viewType`, never by their own type.
- Editor HTML and signatures (sanitized HTML in `mail_account.signature`) come from the browser and
  are always sanitized again on the server with `sanitizeEmailHtml` before they are saved or sent.
  The editor (`html-editor.svelte`) is a `contentEditable` document in an iframe without
  `allow-scripts`, driven from the parent; its CSP blocks remote images while editing.

## Auth and MCP

- Construct `auth` only through `initAuth()` in the server `init` hook, after migrations.
- App sessions last seven days and are never extended; logout also ends the Pocket ID session. The
  Pocket ID client's allowed users or groups are the only admission control.
- MCP access tokens are 15-minute JWTs bound to `/mcp` with rotating refresh tokens. Access
  changes apply on the app's next request; revoking an app deletes its consent, grants, and refresh
  tokens. Clients register through Client ID Metadata Documents or Dynamic Client Registration, with PKCE (S256).
  Discovery is at `/.well-known/oauth-protected-resource/mcp` and
  `/.well-known/oauth-authorization-server/api/auth`.
- `src/lib/server/csrf.ts` replaces SvelteKit's CSRF check, minus `/api/auth/*` and
  `/mcp/uploads/*`. `hooks.server.ts` routes `/.well-known/*` to Better Auth.
- The MCP endpoint (`src/routes/mcp/+server.ts`) requires the single OAuth scope `mail`. Per-account
  access lives in `mcp_account_access`, set on `/consent` and in Settings → Connected apps (both
  through `access-grant-fields.svelte` and `grantsFromForm`): a level (`read` < `organize` <
  `send`), an optional time window (`max_age_days`: 7, 30, or 90; null for any age, compared with
  the received date `MessageSummary.date`), and `allow_attachments`.
- Every MCP tool in `src/lib/server/mcp/tools.ts` checks access in `access.ts` before touching mail,
  so the limits hold for IMAP and Exchange alike:
  - Account-level tools call `access.require` with their level. `read`: listing, searching, and
    reading mail, attachments, calendar events, and meeting times. `organize`: `update_messages`,
    folder tools, upload links, and drafts. `send`: sending anything, `send_draft`,
    `respond_to_invitation`, and changing or canceling meetings.
  - Tools that use an existing message go through `access.requireMessage` (level, attachment rule
    with `attachments: true`, then the time window on the cached `getMessage`); bulk actions go
    through `access.requireMessages`, which checks dates with `receivedDates` without reading.
  - Lists pass `access.notBefore(accounts)` to `listMessages`, and threads pass through
    `access.visible`.
  - Without attachments, `get_message` leaves out the attachment and image lists (file names
    included). Its `images` lists only the embedded images whose `[image N: …]` is in the returned
    body; `get_thread` lists none.
  - `create_meeting` needs `organize` for drafts and `send` to send, like `compose_new_message`;
    `find_meeting_times` needs `read`. `update_meeting` and `cancel_meeting` need `send`.
  - `list_events` and `get_event` need `read`; the time window applies by event start
    (`access.cutoff`, `assertInWindow`). Events get 10-character refs in `mcp_event_ref`
    (`mcp/event-refs.ts`), apart from message refs, so no message tool accepts them and folder
    moves never touch them. `get_message` leaves the attendee status out of invitations the user
    organizes, since their sent copies record everyone as needs-action.
  - Folder tools need `organize`. `delete_folder` deletes only empty folders, since a full delete
    would also destroy messages outside the time window. `rename_folder` and `move_folder` rewrite
    the short refs of messages in the changed subtree (`McpRefs.folderMoved`).
- Tool results are compact JSON that leave out defaults: boolean flags only when true, `account`
  only when results span several accounts, `to` in lists only when it is not just the account.
  A send whose draft could not be deleted afterwards reports `draft_kept`, one whose copy could
  not be stored in Sent `sent_copy_missing`, and a saved draft whose earlier version could not be
  deleted `previous_draft_kept`. `get_thread` always
  includes the given message and lists members it could not read with an `error`.
- Attachment bytes never pass through tool calls. `get_attachment` returns readable content
  (`mail/attachment-text.ts`: text files, and documents as Markdown via `officeparser`) and a
  download link; `create_attachment_upload` returns an upload link, and sending tools take
  `{upload_id}` or `{message_ref, part_id}`. Image content goes out only as PNG, JPEG, GIF, or
  WebP; other image types are offered for download. Exchange attachment IDs are checked against the
  message's own attachments and embedded images, so a part ID cannot reach a message outside the
  time window. The links (`mcp/transfers.ts`, routes
  `/mcp/files/[token]` and `/mcp/uploads/[token]`) live in memory only (downloads 15 minutes, uploads
  one hour and 25 MB), are authenticated by their token alone, and are bound to the user and OAuth client; downloads check access again when
  fetched.
- Bodies from AI clients are plain text and go out as HTML with the account's signature.
  `compose_new_message` rejects subjects that look like replies.
- Sending tools default to `mode: 'draft'`, except `respond_to_invitation` (a saved draft would
  lose its calendar part), `update_meeting`, and `cancel_meeting`, which always send.

## UI

- Follow the flat (no shadows), lightly rounded (`--radius`), motionless defaults enforced in
  `src/routes/layout.css`. Monochrome surfaces: a white light background and a soft near-black
  dark one.
- Gray fills come only from three tokens, without opacity modifiers: `muted` for hover and quiet
  strips (date group headers, banners), `accent` for form fields and menu focus, and `input` for
  checkboxes. Lines use `border`.
- Blue (`primary` as a fill, `primary-ink` as text, icon, or line, `selected`, `selected-foreground`) means only selected, active, primary action,
  or focus: the open message, current folder, active filter and tabs, primary buttons, checked
  checkboxes, and the focus outline. Nothing else is blue.
- Other color appears only as account colors (`--account-*`), always next to the account label.
  There are six (`ACCOUNT_COLORS`), as many as stay clearly distinct; `neutral` is black on light
  and white on dark. Menus that pick an account or its color show the squares, so they use `Select`,
  not `NativeSelect`.
- Icon buttons explain themselves on hover with `TooltipButton` (`src/lib/components/tooltip-button.svelte`,
  `shortcut` for a keyboard key), not `title`. They still need an `sr-only` or `aria-label` name.
- User actions show their result at once and finish in the background (`postAction` in
  `src/lib/form-action.ts`, resolving to `{ error, data }`); a failure undoes the change and shows
  a toast. Message actions reach the server in the order they were made and live in
  `src/lib/mail-actions.svelte.ts`, so they outlast a remount of the mail page. A finished change stays
  applied until data the server began loading after it finished arrives: actions return their
  server time `at`, the list `listedAt`, the counts `countedAt`. Flag changes reload nothing; the
  next scheduled refresh confirms them. Sending continues after the editor closes
  (`src/lib/outbox.ts`), so closing it never leaves the page load: going back past it would unload
  the document and cancel the send. Drafts being sent or discarded leave lists at once
  (`leavingDrafts`) and come back if that fails, or if the sent draft could not be deleted. A
  send or save that leaves something behind (`SendResult.draftKept`, `sentCopyMissing`,
  `saveDraft`'s `previousKept`) still succeeds and says so in its toast.
- The open message streams from the page load, which must stay free of side effects because links
  preload on tap (not hover, which would queue reads ahead of the click) and the next message
  preloads after one opens. The page marks a message read once it is shown.
- The message list, folders, and unread counts load in two stages (`inStages` in
  `src/lib/server/mail/stages.ts`), so one slow account blocks nothing: `list` / `mailboxes` hold
  the accounts that answered within 4 s, `lateList` / `lateMailboxes` all of them (null when the
  first stage had them all; an account that never answers fails after 60 s). The list names the
  accounts still loading. The first document load streams both stages (`streamed` in
  `src/lib/streamed.svelte.ts`), so the shell shows at once; data requests (navigations and
  refreshes) await the first stage, keeping the current view until then. A new list or mailboxes
  of the same view keep what was shown for accounts they still wait for, and the pages "Load more"
  added (`src/lib/list-refresh.ts`). The page shows the loaded messages by date (`newestFirst`), but
  pages and merges them in the server's order, which over IMAP is the order of arrival in the
  folder. Narrowing the account selection within the same view hides
  the other accounts' messages at once (`narrowedScope`) while the new list loads, and links
  already lead to the narrowed view. The window's focus refreshes the list, except when focus
  comes back from the message frame. The refresh button in the list header does the same on demand
  (`mail:list` and `mail:counts`) and shows a spinner until the first stage arrives.
- A list refresh returns a new object even when nothing changed. Reset view state such as the
  selection when `listKey` changes, never when `data.list` does.
- In the Unread and Starred filters, a message that stops matching (read, unstarred) stays listed
  while it is open and leaves once another message opens or the reader closes (`matchesFilter`);
  refreshes keep the open one (`refreshedMessages`' `open`).
- Recipients in the editor are chips (`recipient-field.svelte`): the name, plus the domain when it is
  not the sender's, with the full address in the tooltip and on click, as text to edit. Entries that
  are not an address stay as red-outlined chips and block sending and saving. The fields still post
  text, one recipient per line, through `src/lib/addresses.ts`: write such text only with
  `formatRecipients`, which quotes names (`Wolf (IT)` would lose its parentheses otherwise);
  `formatAddress` is for display. Text still being typed is part of the value.
- Every `overflow-y-auto` scroll area is also `relative`. Otherwise `sr-only` labels inside it
  (absolutely positioned) are placed against the page and stretch it past the `h-dvh` shell.
