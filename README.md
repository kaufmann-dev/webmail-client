# Mail

[Features](#features) · [Mail Accounts](#mail-accounts) · [MCP Server](#mcp-server) ·
[Coolify Deployment](#coolify-deployment) · [Development](#development)

A private webmail client for Gmail, Purelymail, Microsoft 365, and Exchange. Read every account on
its own or all of them in one inbox. AI apps such as Claude and ChatGPT can connect to it, with the
access you choose.

Mail stays with your provider. The app stores only settings and encrypted account credentials.

## Features

| Area        | What you get                                                                                              |
| ----------- | --------------------------------------------------------------------------------------------------------- |
| Accounts    | One inbox for all accounts, a single account, or any combination                                          |
| Lists       | Grouped by date, search, unread and starred filters, multi-select, drag to a folder                       |
| Folders     | Create, rename, move, and delete                                                                          |
| Reading     | Conversation view; PDFs, images, and text attachments open in a browser tab                               |
| Privacy     | Scripts in messages never run, and remote images stay blocked in Spam                                     |
| Writing     | Formatting, images, attachments, drafts, reply, reply all, forward, signature and reply style per account |
| Invitations | Accept, Maybe, or Decline                                                                                 |
| Meetings    | Send invitations; Exchange also adds them to your calendar and finds free times                           |
| Keyboard    | `?` lists all shortcuts, `0`–`9` switch accounts                                                          |

## Mail Accounts

Go to **Settings → Mail accounts → Add account**. The connection is tested before it is saved.

| Provider      | What you need                                                          |
| ------------- | ---------------------------------------------------------------------- |
| Gmail         | An app password (turn on 2-Step Verification first)                    |
| Purelymail    | Your password, or an app password with two-factor authentication       |
| Microsoft 365 | Sign in with Microsoft; the server needs the setup below               |
| Exchange      | Server name, such as `webmail.example.org`, sign-in name, and password |

**Microsoft 365 setup** (once, in Microsoft Entra):

1. Register an app for "Accounts in any organizational directory".
2. Add the **Web** redirect URI `https://<your-domain>/accounts/microsoft/callback`.
3. Add the delegated permissions `offline_access`, `IMAP.AccessAsUser.All`, and `SMTP.Send` (the
   last two from Office 365 Exchange Online).
4. Create a client secret and set `MICROSOFT_CLIENT_ID` and `MICROSOFT_CLIENT_SECRET`.

If sign-in is refused, ask your IT department to approve the app and to enable IMAP and
authenticated SMTP for the mailbox.

## MCP Server

Add `https://<your-domain>/mcp` as a remote MCP server in your AI agent; it opens a browser window
for sign-in. You choose the access per mail account when connecting, and can change or revoke it any
time in **Settings → Connected apps**:

| Level           | The app can                                                           |
| --------------- | --------------------------------------------------------------------- |
| No access       | Nothing                                                               |
| Read only       | Read and search mail and attachments, see Exchange calendars          |
| Read & organize | Also flag, move, archive, and trash mail, manage folders, save drafts |
| Full            | Also send mail, answer invitations, and change meetings               |

You can also limit an app to the last 7, 30, or 90 days and withhold attachments.

## Coolify Deployment

Create a PostgreSQL resource, an OIDC client in Pocket ID, and an application with these settings.
Pocket ID decides who may sign in. Database migrations run on startup.

| Setting                  | Value                          |
| ------------------------ | ------------------------------ |
| Build Pack               | Railpack                       |
| Base Directory           | `/`                            |
| OIDC Public Client       | Off                            |
| OIDC Callback URL        | `/api/auth/callback/pocket-id` |
| OIDC Logout Callback URL | `/login`                       |

| Variable                  | Required | Purpose                                                                                             |
| ------------------------- | -------- | --------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`            | Yes      | Internal URL of the PostgreSQL resource                                                             |
| `ORIGIN`                  | Yes      | Public URL, such as `https://mail.example.com`; also available during build                         |
| `BETTER_AUTH_SECRET`      | Yes      | Signing secret (`openssl rand -base64 32`)                                                          |
| `POCKET_ID_ISSUER`        | Yes      | Pocket ID URL                                                                                       |
| `POCKET_ID_CLIENT_ID`     | Yes      | Client ID                                                                                           |
| `POCKET_ID_CLIENT_SECRET` | Yes      | Client secret                                                                                       |
| `CREDENTIALS_KEY`         | Yes      | Encrypts mail credentials (`openssl rand -base64 32`); changing it means adding every account again |
| `MICROSOFT_CLIENT_ID`     | No       | Microsoft 365 accounts                                                                              |
| `MICROSOFT_CLIENT_SECRET` | No       | Microsoft 365 accounts                                                                              |
| `TIME_ZONE`               | No       | Dates in reply and forward headers, such as `Europe/Vienna` (default `UTC`)                         |
| `BODY_SIZE_LIMIT`         | No       | Set `30M` for attachments up to about 25 MB (default `512K`)                                        |

## Development

Needs Node 26, pnpm 12, and PostgreSQL.

```bash
pnpm install
cp .env.example .env   # fill in the values
pnpm dev               # http://localhost:5173
```

Checks, architecture, and conventions are in [AGENTS.md](AGENTS.md).
