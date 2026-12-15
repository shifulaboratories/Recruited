import Link from "next/link";
import { baseUrl, currentSessionHash, requireSeat } from "@/lib/auth";
import { listSessions } from "@/lib/data/users";
import { listTeam } from "@/lib/data/team";
import { listJobs } from "@/lib/data/jobs";
import { MEMBER_ROLES, ROLE_FOR_YOU, ROLE_LABEL, ROLE_SUMMARY, toolAllowed } from "@/lib/team";
import { EXTENSION_CONNECTION, listConnections, listSignedInConnections, mcpPath, primaryConnection } from "@/lib/data/connections";
import { ExtensionLink } from "@/components/extension-link";
import { MCP_RESOURCE_PATH } from "@/lib/mcp/oauth-meta";
import { WORKFLOWS, workflowLink } from "@/lib/workflows";
import { claudeProjectInstructions } from "@/lib/claude-project";
import {
  connectMailboxAction,
  disconnectMailboxAction,
  setOffsiteBackupAction,
  runOffsiteBackupAction,
  removeOffsiteBackupAction,
  loadSampleAction,
  inviteTeammateAction,
  removeTeammateAction,
  revokeInviteAction,
  rotateConnection,
  disconnectConnectionAction,
  extensionLinkAction,
  updateTeammateAction,
  saveAccount,
  signOutOthersAction,
  beginTwoFactorAction,
  disableTwoFactorAction,
  requireTwoFactorAction,
  resetTeammateTwoFactorAction,
  saveReceiptAction,
  saveBriefEmailAction,
  saveRepliesAction,
  addWebhookAction,
  updateWebhookAction,
  removeWebhookAction,
  testWebhookAction,
  saveTemplateAction,
  deleteTemplateAction,
  addStarterTemplatesAction,
  setSpamCheck,
  setSleepWhenIdleAction,
  setGoogleSignInAction,
  deleteWorkspaceAction,
  wipeSampleAction,
  unsubscribePushAction,
  setApprovalsAction,
  connectTextingAction,
  disconnectTextingAction,
} from "@/server/actions";
import { googleStatus } from "@/lib/data/sign-in";
import { approvalsOn } from "@/lib/data/approvals";
import { textingStatus } from "@/lib/data/texting";
import { getMailbox } from "@/lib/data/mailbox";
import { getOffsiteBackup } from "@/lib/data/offsite";
import { listTemplates } from "@/lib/data/templates";
import { BULK_PLACEHOLDERS, KIND_LABEL, TEMPLATE_KINDS } from "@/lib/messages";
import { MAX_RETENTION_MONTHS, privacyNotice } from "@/lib/privacy";
import { addressWarning, publicAddress, spamCheckStatus } from "@/lib/data/settings";
import { hasSample } from "@/lib/data/sample";
import { ALERT_AT, instanceHealth, latestRelease } from "@/lib/data/system";
import { ActionForm, ConnectionUrl, CopyButton, LocalTime, TimeZoneField } from "@/components/forms";
import { getBriefEmail } from "@/lib/data/brief-mail";
import { EVENT_LABEL, EVENTS, listWebhooks } from "@/lib/data/notify";
import { RestoreBackup } from "@/components/restore-backup";
import { PushAlerts } from "@/components/push-alerts";
import { pushStatus } from "@/lib/data/push";
import { RenewRecoveryCodes, TwoFactorConfirm } from "@/components/two-factor";
import { pendingTwoFactor, twoFactorStatus } from "@/lib/data/two-factor";
import { TOOLS } from "@/lib/mcp/tools";
import pkg from "../../../../package.json";
import { SETTINGS_TABS, visibleSettingsTabs, type SettingsTab } from "@/lib/settings-tabs";

export const metadata = { title: "Settings" };

/**
 * One nav item, eight tabs (Health only for the instance's owner). Each tab is its own query string, so a link can open
 * the one it means (/settings?tab=mailbox) and the checklist on Jobs can send
 * each step to the right place. A role sees only the tabs it can use.
 */
const TABS = SETTINGS_TABS;
type Tab = SettingsTab;

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ tab?: string; recovered?: string }> }) {
  // person: your own account and connection. user: the workspace (its owner's account), for the company and the mailbox.
  const { person, workspace: user, seat, userId } = await requireSeat();
  const owner = seat.role === "OWNER";
  const instanceOwner = owner && person.role === "OWNER";
  const visible: Tab[] = visibleSettingsTabs(seat.role, instanceOwner);
  const params = await searchParams;
  const asked = params.tab as Tab | undefined;
  const tab: Tab = asked && visible.includes(asked) ? asked : "claude";
  const origin = await baseUrl();

  return (
    <div className="space-y-6 max-w-2xl">
      <header className="rise space-y-1.5">
        <p className="eyebrow">Settings</p>
        <h1 className="h-page">{TABS.find((t) => t.key === tab)!.label}</h1>
      </header>
      <nav className="flex flex-wrap gap-1 border-b border-rt-border" aria-label="Settings sections">
        {TABS.filter((t) => visible.includes(t.key)).map((t) => (
          <Link
            key={t.key}
            href={`/settings?tab=${t.key}`}
            aria-current={t.key === tab ? "page" : undefined}
            className={`px-3 py-2 -mb-px border-b-2 text-[13px] ${t.key === tab ? "border-rt-primary text-rt-foreground font-medium" : "border-transparent text-rt-muted hover:text-rt-foreground"}`}
          >
            {t.label}
          </Link>
        ))}
      </nav>
      {tab === "claude" && <ClaudeTab />}
      {tab === "company" && <CompanyTab />}
      {tab === "mailbox" && <MailboxTab />}
      {tab === "templates" && <TemplatesTab />}
      {tab === "team" && <TeamTab />}
      {tab === "account" && <AccountTab />}
      {tab === "advanced" && <AdvancedTab />}
      {tab === "health" && <HealthTab />}
    </div>
  );

  async function ClaudeTab() {
    const conn = await primaryConnection(person.id);
    const url = conn.token ? `${origin}${mcpPath(conn.token)}` : undefined;
    const masked = `${origin}${mcpPath(`rct_…${conn.hint}`)}`;
    const tools = TOOLS.filter((t) => toolAllowed(seat.role, t.name)).length;
    const signedIn = await listSignedInConnections(person.id);
    const extension = (await listConnections(person.id)).find((c) => c.name === EXTENSION_CONNECTION && !c.clientId);
    const oneClick = `${origin}${MCP_RESOURCE_PATH}`;
    // Claude signs in from Anthropic's servers, so the instance has to be reachable on the internet over https.
    const reachable = /^https:\/\//.test(origin) && !/^https:\/\/(localhost|127\.|10\.|192\.168\.)/.test(origin);
    const lastUsed = [conn.lastUsedAt, ...signedIn.map((c) => c.lastUsedAt)].filter((d): d is Date => !!d).sort((a, b) => b.getTime() - a.getTime())[0];
    return (
      <div className="space-y-4">
        <section className="card rise p-5 space-y-4">
          <div className="space-y-1">
            <p className="text-rt-muted">
              Recruited is built to be run from a conversation. Connect Claude and it can do what you can here
              {owner || seat.role === "RECRUITER"
                ? ": write listings for each board, build forms, read applicants and move them along."
                : `, as a ${ROLE_LABEL[seat.role].toLowerCase()}. The connection acts as you, with your role.`}
            </p>
            <p className={`text-[12.5px] ${lastUsed ? "text-rt-success" : "text-rt-faint"}`}>
              {lastUsed ? (
                <>
                  Connected. Claude last used it <LocalTime iso={lastUsed.toISOString()} />.
                </>
              ) : (
                "Not connected yet. Once Claude uses Recruited, this says so."
              )}
            </p>
          </div>
          {reachable ? (
            <div className="space-y-3">
              <h2 className="h-section">Connect in one click</h2>
              <ol className="list-decimal pl-5 text-rt-muted space-y-1 marker:text-rt-faint text-[13px]">
                <li>Press Add to Claude. Claude opens with Recruited filled in; press Add.</li>
                <li>Press Connect. Recruited asks you to allow it, signed in as {person.email}.</li>
                <li>That&apos;s it. It works in Claude on the web, desktop and phone.</li>
              </ol>
              <div className="flex flex-wrap items-center gap-2">
                <a
                  className="btn btn-primary"
                  href={`https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=Recruited&connectorUrl=${encodeURIComponent(oneClick)}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  Add to Claude
                </a>
                <code className="text-xs inset px-2.5 py-2 break-all">{oneClick}</code>
                <CopyButton text={oneClick} label="Copy address" />
              </div>
              <p className="text-[12.5px] text-rt-faint">
                In Claude Code: <code className="font-mono">claude mcp add --transport http --scope user recruited {oneClick}</code>, then /mcp to sign in.
                The address holds no key; each person signs in as themselves.
              </p>
            </div>
          ) : (
            <p className="text-[12.5px] text-rt-faint">
              One-click connecting needs Recruited on a public https address, because Claude signs in from the internet. Until it has one, use the
              connection URL below.
            </p>
          )}
          {signedIn.length > 0 && (
            <ul className="divide-y divide-rt-border border-y border-rt-border text-[13px]">
              {signedIn.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center gap-2 py-2">
                  <span className="font-medium">{c.name}</span>
                  <span className="text-rt-faint text-[12.5px] flex-1">
                    connected <LocalTime iso={c.createdAt.toISOString()} />
                    {c.lastUsedAt && (
                      <>
                        , last used <LocalTime iso={c.lastUsedAt.toISOString()} />
                      </>
                    )}
                  </span>
                  <form action={disconnectConnectionAction.bind(null, c.id)}>
                    <button className="text-xs text-rt-muted hover:text-rt-foreground px-1">Disconnect</button>
                  </form>
                </li>
              ))}
            </ul>
          )}
          <p className="text-[12.5px] text-rt-faint">{tools} tools are available to your role.</p>
        </section>
        <section className="card rise p-5 space-y-3">
          <h2 className="h-section">Add people from any page</h2>
          <p className="text-rt-muted text-[13px]">
            The Recruited extension for Chrome adds the person you&apos;re looking at to a role: a LinkedIn profile, an Upwork proposal, an OnlineJobs.ph
            message, an email. It fills in what it can see and sends nothing until you press Add.
          </p>
          <ol className="list-decimal pl-5 text-rt-muted space-y-1 marker:text-rt-faint text-[13px]">
            <li>
              Download{" "}
              <a className="underline" href="https://github.com/shifulaboratories/Recruited/releases/latest/download/recruited-extension.zip">
                the extension
              </a>{" "}
              and unzip it. In Chrome, open chrome://extensions, turn on Developer mode, press Load unpacked and pick the folder.
            </li>
            <li>Make a link below and paste it into the extension. It acts as you, with your role.</li>
          </ol>
          <ExtensionLink make={extensionLinkAction} has={!!extension} />
          {extension && (
            <p className="text-[12.5px] text-rt-faint">
              The extension has a link
              {extension.lastUsedAt ? (
                <>
                  , last used <LocalTime iso={extension.lastUsedAt.toISOString()} />
                </>
              ) : (
                ", not used yet"
              )}
              .
            </p>
          )}
        </section>
        <section className="card rise p-5 space-y-3">
          <h2 className="h-section">Workflows</h2>
          <p className="text-rt-muted text-[13px]">Each opens a new Claude chat with the ask typed. Claude also lists them in its + menu, under Recruited.</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {WORKFLOWS.map((w) => (
              <a key={w.key} className="inset px-3 py-2.5 block hover:border-rt-primary" href={workflowLink(w.key)} target="_blank" rel="noreferrer">
                <span className="block font-medium text-[13.5px]">{w.title}</span>
                <span className="block text-rt-muted text-[12.5px]">{w.what}</span>
              </a>
            ))}
          </div>
        </section>
        <section className="card rise p-5 space-y-3">
          <h2 className="h-section">A Claude Project for hiring</h2>
          <p className="text-rt-muted text-[13px]">
            In Claude, make a project called Hiring, turn on the Recruited connector in it, and paste these as the project&apos;s instructions. Every
            chat in it then follows your rules without being told.
          </p>
          <pre tabIndex={0} aria-label="Project instructions" className="text-xs inset px-3 py-2.5 whitespace-pre-wrap max-h-48 overflow-auto">{claudeProjectInstructions(user.companyName || undefined)}</pre>
          <div className="flex gap-2">
            <CopyButton text={claudeProjectInstructions(user.companyName || undefined)} label="Copy instructions" />
            <a className="btn text-xs" href="https://claude.ai/projects/create" target="_blank" rel="noreferrer">
              New project in Claude
            </a>
          </div>
        </section>
        <details className="card p-5 text-sm" open={!reachable}>
          <summary className="cursor-pointer font-medium">Use a connection URL instead</summary>
          <p className="text-[12.5px] text-rt-faint pt-2 pb-3">
            For ChatGPT, Cursor and other clients, and for an instance Claude can&apos;t reach. The URL is a key: anyone who has it acts as you.
          </p>
          <ConnectionUrl url={url} masked={masked} rotate={rotateConnection.bind(null, conn.id)} />
        </details>
      </div>
    );
  }

  async function TemplatesTab() {
    const saved = await listTemplates(userId);
    const fields = (t?: (typeof saved)[number]) => (
      <>
        {t && <input type="hidden" name="templateId" value={t.id} />}
        <div className="grid gap-3 sm:grid-cols-[1fr_200px]">
          <input className="field" name="name" defaultValue={t?.name} placeholder="Name, e.g. Rejection after an interview" aria-label="Name" />
          <select name="kind" className="field" defaultValue={t?.kind ?? "REJECTION"} aria-label="What it's for">
            {TEMPLATE_KINDS.map((k) => (
              <option key={k} value={k}>
                {KIND_LABEL[k]}
              </option>
            ))}
          </select>
        </div>
        <input className="field" name="subject" defaultValue={t?.subject} placeholder="Subject" aria-label="Subject" />
        <textarea className="field min-h-40 font-mono text-[12.5px]" name="body" defaultValue={t?.body ?? "Hi {first_name},\n\n\n\n{sender}"} aria-label="Message" />
      </>
    );
    return (
      <div className="space-y-4">
        <section className="card rise p-5 space-y-2">
          <p className="text-rt-muted">
            Wording you send again and again. Draft from one on an applicant&apos;s page, from the bar on Applicants, or ask Claude to use it. A
            template only makes drafts; nothing goes out until you send it.
          </p>
          <p className="text-[12.5px] text-rt-faint">
            Filled in for each person: {BULK_PLACEHOLDERS.map((k) => `{${k}}`).join(", ")}. The screening link needs the job to have exactly one
            screening form.
          </p>
          {saved.length === 0 && (
            <form action={addStarterTemplatesAction}>
              <button className="btn btn-primary text-xs">Start from four plain templates</button>
            </form>
          )}
        </section>
        {saved.map((t) => (
          <section key={t.id} className="card p-5 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono uppercase tracking-wide text-[11px] text-rt-muted">{KIND_LABEL[t.kind]}</span>
              <h2 className="h-section flex-1">{t.name}</h2>
              <form action={deleteTemplateAction.bind(null, t.id)}>
                <button className="text-xs text-rt-muted hover:text-rt-foreground px-1">Delete</button>
              </form>
            </div>
            <details className="text-sm">
              <summary className="cursor-pointer text-rt-muted text-[13px] line-clamp-2 whitespace-pre-wrap">{t.subject || t.body.slice(0, 140)}</summary>
              <ActionForm action={saveTemplateAction} submit="Save" className="pt-3">
                {fields(t)}
              </ActionForm>
            </details>
          </section>
        ))}
        <details className="card p-5 text-sm">
          <summary className="btn btn-quiet text-xs cursor-pointer">Add a template</summary>
          <ActionForm action={saveTemplateAction} submit="Add template" className="pt-3">
            {fields()}
          </ActionForm>
        </details>
      </div>
    );
  }

  async function CompanyTab() {
    const [mail, address] = await Promise.all([getMailbox(userId), publicAddress()]);
    const addressWarn = addressWarning(address);
    return (
          <section className="card p-5">
            <h2 className="h-section mb-1">Your company</h2>
            <p className="text-[12.5px] text-rt-faint mb-3">
              Shown at the top of every public job page; a listing can&apos;t go live until the company has a name. Claude can write the description with you.
            </p>
            <ActionForm action={saveAccount} submit="Save">
              <label className="block space-y-1">
                <span className="text-rt-muted">Name</span>
                <input className="field" name="companyName" defaultValue={user.companyName} />
              </label>
              <label className="block space-y-1">
                <span className="text-rt-muted">About, in a few sentences: what you make, who for, how you work</span>
                <textarea className="field min-h-24" name="companyAbout" defaultValue={user.companyAbout} maxLength={2000} />
              </label>
              <label className="block space-y-1">
                <span className="text-rt-muted">Website</span>
                <input className="field" name="companyWebsite" type="url" placeholder="https://" defaultValue={user.companyWebsite} />
              </label>
              <label className="block space-y-1">
                <span className="text-rt-muted">
                  Careers page address: {origin}/careers/<b>{user.careersSlug || "your-company"}</b>. It lists every open job with a live careers listing.
                </span>
                <input className="field" name="careersSlug" placeholder="acme" defaultValue={user.careersSlug ?? ""} />
              </label>
              <label className="block space-y-1">
                <span className="text-rt-muted">How applicants&apos; pages look: the apply page, the careers page and every link you send them</span>
                <select className="field" name="publicTheme" defaultValue={user.publicTheme}>
                  <option value="dark">Dark, like this app</option>
                  <option value="light">Light</option>
                  <option value="system">Follow the applicant&apos;s device</option>
                </select>
              </label>
              {instanceOwner && (
                <label className="block space-y-1">
                  <span className="text-rt-muted">
                    Public address applicants use. Every link Recruited hands out starts with it; empty uses whatever address you&apos;re on.
                  </span>
                  <input className="field" name="publicAddress" placeholder="https://hire.yourcompany.com" defaultValue={address ?? ""} />
                  {addressWarn && <span className="block text-[12.5px] text-rt-destructive">{addressWarn}</span>}
                </label>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-[150px_1fr] gap-3">
                <label className="block space-y-1">
                  <span className="text-rt-muted">Keep applicants for (months)</span>
                  <input className="field" name="retentionMonths" type="number" min={0} max={MAX_RETENTION_MONTHS} defaultValue={user.retentionMonths} />
                </label>
                <label className="block space-y-1">
                  <span className="text-rt-muted">Address for data requests</span>
                  <input className="field" name="privacyEmail" type="email" placeholder={mail.connected ? mail.fromEmail : "privacy@yourcompany.com"} defaultValue={user.privacyEmail} />
                </label>
              </div>
              <p className="text-[12.5px] text-rt-faint">
                Every apply form says: &ldquo;{privacyNotice({ company: user.companyName, retentionMonths: user.retentionMonths, contactEmail: user.privacyEmail || (mail.connected ? mail.fromEmail : "") })}&rdquo;
                Recruited deletes an applicant&apos;s data that long after their role closes, except people you hire. 0 keeps it until you delete it.
              </p>
              {user.careersSlug && (
                <p className="text-[12.5px]">
                  <a className="text-rt-primary underline" href={`/careers/${user.careersSlug}`} target="_blank" rel="noreferrer">
                    Open your careers page
                  </a>
                  <span className="text-rt-faint">
                    {" "}
                    · Job feed for boards that take one: <code className="text-[11.5px]">{origin}/careers/{user.careersSlug}/feed.xml</code>
                  </span>
                </p>
              )}
            </ActionForm>
          </section>
    );
  }

  async function MailboxTab() {
    const [mail, hooks] = await Promise.all([getMailbox(userId), listWebhooks(userId)]);
    // Never prefill the address made before the setup screen existed.
    const realEmail = user.email.endsWith("@localhost") ? "" : user.email;
    return (
      <div className="space-y-6">
          <section className="card p-5 space-y-4">
            <div>
              <h2 className="h-section mb-1">Your mailbox</h2>
              <p className="text-[12.5px] text-rt-muted">
                Recruited sends from your own email account, never from an address of its own. Once it&apos;s connected, everyone who applies through
                an apply link gets a short receipt, and a draft goes out when you press Send on it or tell Claude to send it. Nothing else leaves
                by itself, and no more than {mail.dailyLimit} a day.
                {mail.connected ? ` Connected as ${mail.fromEmail}; ${mail.sentLast24h} sent in the last 24 hours.` : " Not connected."}
              </p>
            </div>
            <ActionForm action={connectMailboxAction} submit={mail.connected ? "Save and test" : "Connect"}>
              <p className="text-[12.5px] text-rt-faint">
                Gmail: smtp.gmail.com, port 587, and an app password (Google account, Security, App passwords). Microsoft 365: smtp.office365.com, port 587.
                Recruited signs in before saving, so a saved mailbox is one that works.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-[1fr_90px_170px] gap-3">
                <label className="block space-y-1">
                  <span className="text-rt-muted">Mail server</span>
                  <input className="field" name="host" placeholder="smtp.gmail.com" defaultValue={mail.connected ? mail.host : ""} autoComplete="off" />
                </label>
                <label className="block space-y-1">
                  <span className="text-rt-muted">Port</span>
                  <input className="field" name="port" inputMode="numeric" defaultValue={mail.connected ? mail.port : 587} />
                </label>
                <label className="block space-y-1">
                  <span className="text-rt-muted">Security</span>
                  <select className="field" name="security" defaultValue={mail.connected ? mail.security : "starttls"}>
                    <option value="starttls">STARTTLS (587)</option>
                    <option value="tls">TLS (465)</option>
                    <option value="none">None (private relay)</option>
                  </select>
                </label>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-rt-muted">Username</span>
                  <input className="field" name="username" defaultValue={mail.connected ? mail.username : realEmail} autoComplete="off" />
                </label>
                <label className="block space-y-1">
                  <span className="text-rt-muted">Password or app password{mail.connected ? " (saved; leave empty to keep it)" : ""}</span>
                  <input className="field" name="password" type="password" autoComplete="new-password" />
                </label>
                <label className="block space-y-1">
                  <span className="text-rt-muted">From address applicants see</span>
                  <input className="field" name="fromEmail" type="email" defaultValue={mail.connected ? mail.fromEmail : realEmail} />
                </label>
                <label className="block space-y-1">
                  <span className="text-rt-muted">From name</span>
                  <input className="field" name="fromName" placeholder={user.companyName ? `${user.name || "Dana"} at ${user.companyName}` : ""} defaultValue={mail.connected ? mail.fromName : ""} />
                </label>
              </div>
            </ActionForm>
            {mail.connected && (
              <>
                <ActionForm action={saveReceiptAction} submit="Save" className="border-t border-rt-border pt-4">
                  <label className="flex items-center gap-2">
                    <input type="checkbox" name="on" defaultChecked={mail.receipt.on} />
                    <span>Send a receipt to everyone who applies, and a confirmation with a calendar invite when someone picks an interview time</span>
                  </label>
                  <label className="flex items-center gap-2">
                    <input type="checkbox" name="reminders" defaultChecked={mail.remindersOn} />
                    <span>Remind applicants by email the day before an interview</span>
                  </label>
                  <p className="text-[12.5px] text-rt-faint">
                    These go out without you pressing send, so they only state what was already agreed: the time, the place, who they&apos;ll meet.
                    Everything else waits for you.
                  </p>
                  <p className="text-[12.5px] text-rt-faint">
                    Leave these empty for the wording shown. You can use {"{first_name}"}, {"{job}"}, {"{company}"}, {"{sender}"} and {"{status_link}"}, the applicant&apos;s own page showing where their application stands. A receipt says the
                    application arrived; promise a reply only if you mean to keep it.
                  </p>
                  <input className="field" name="subject" placeholder={mail.defaultReceipt.subject} defaultValue={mail.receipt.subject} />
                  <textarea className="field min-h-28" name="body" placeholder={mail.defaultReceipt.body} defaultValue={mail.receipt.body} />
                </ActionForm>
                <div className="border-t border-rt-border pt-4 space-y-2" id="replies">
                  <h3 className="font-medium text-[13px]">Replies</h3>
                  <p className="text-[12.5px] text-rt-faint">
                    {mail.replies.on
                      ? `On: every fifteen minutes Recruited reads ${mail.replies.host} and files what applicants write back under their application.`
                      : "Read what applicants write back into each applicant's messages. Recruited checks this account's inbox every fifteen minutes, read-only, with the same sign-in, and keeps only mail from applicants."}
                    {mail.replies.on && mail.replies.checkedAt && !mail.replies.error ? " Last checked " : ""}
                    {mail.replies.on && mail.replies.checkedAt && !mail.replies.error ? <LocalTime iso={mail.replies.checkedAt.toISOString()} /> : null}
                  </p>
                  {mail.replies.error && <p className="text-xs text-rt-destructive">The last check failed: {mail.replies.error}</p>}
                  <ActionForm action={saveRepliesAction} submit={mail.replies.on ? "Save" : "Turn on"}>
                    <div className="grid grid-cols-1 sm:grid-cols-[1fr_90px] gap-3">
                      <label className="block space-y-1">
                        <span className="text-rt-muted">IMAP server</span>
                        <input className="field" name="host" placeholder="imap.gmail.com" defaultValue={mail.replies.host} autoComplete="off" />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-rt-muted">Port</span>
                        <input className="field" name="port" inputMode="numeric" defaultValue={mail.replies.port} />
                      </label>
                    </div>
                    <p className="text-[12.5px] text-rt-faint">Gmail: imap.gmail.com. Microsoft 365: outlook.office365.com. Leave it empty and save to stop.</p>
                  </ActionForm>
                </div>
                <form action={disconnectMailboxAction}>
                  <button className="btn btn-quiet text-xs">Disconnect the mailbox</button>
                </form>
              </>
            )}
          </section>
          <section className="card p-5 space-y-4" aria-labelledby="webhooks">
            <div>
              <h2 id="webhooks" className="h-section mb-1">Slack and webhooks</h2>
              <p className="text-[12.5px] text-rt-muted">
                Post a line to a Slack channel, or JSON to any https address, when something happens. It carries the applicant&apos;s name, the job, the
                stage or tier and a link into Recruited, never an email address, a phone number or an answer. For Slack, make an incoming webhook in your
                Slack workspace and paste its URL. A JSON hook is signed: X-Recruited-Signature is sha256= and the HMAC of the body with the hook&apos;s secret.
              </p>
            </div>
            {hooks.length > 0 && (
              <ul className="divide-y divide-rt-border">
                {hooks.map((h) => (
                  <li key={h.id} className="py-2.5 space-y-2">
                    <div className="flex flex-wrap items-baseline gap-x-3">
                      <span className="font-medium break-all">{h.kind === "slack" ? "Slack" : "JSON"}: {h.url.replace(/^https:\/\//, "").slice(0, 48)}…</span>
                      <span className={`text-xs ${h.lastError ? "text-rt-destructive" : "text-rt-faint"}`}>
                        {h.lastAt ? (h.lastError ? `Last try failed: ${h.lastError}` : `Last sent, answered ${h.lastStatus}`) : "Nothing sent yet"}
                      </span>
                    </div>
                    <details className="text-sm">
                      <summary className="btn btn-quiet text-xs cursor-pointer">Events, test or remove</summary>
                      <ActionForm action={updateWebhookAction.bind(null, h.id)} submit="Save events" className="pt-3">
                        <WebhookEvents chosen={h.events} />
                      </ActionForm>
                      {h.secret && <p className="pt-3 text-[12.5px] text-rt-faint break-all">Secret: <code>{h.secret}</code></p>}
                      <ActionForm action={testWebhookAction.bind(null, h.id)} submit="Send a test" className="pt-3">
                        {null}
                      </ActionForm>
                      <form action={removeWebhookAction.bind(null, h.id)} className="pt-3">
                        <button className="btn btn-quiet text-xs">Remove this hook</button>
                      </form>
                    </details>
                  </li>
                ))}
              </ul>
            )}
            <details className="text-sm">
              <summary className="btn text-xs cursor-pointer">Add a hook</summary>
              <ActionForm action={addWebhookAction} submit="Add" className="pt-3">
                <label className="block space-y-1">
                  <span className="text-rt-muted">URL</span>
                  <input className="field" name="url" type="url" placeholder="https://hooks.slack.com/services/…" required autoComplete="off" />
                </label>
                <WebhookEvents chosen={["applied", "a_tier", "hired"]} />
              </ActionForm>
            </details>
          </section>
          <TextingSection />
      </div>
    );
  }

  async function TextingSection() {
    const t = await textingStatus(userId);
    return (
      <section className="card p-5 space-y-4" aria-labelledby="texting">
        <div>
          <h2 id="texting" className="h-section mb-1">WhatsApp and SMS</h2>
          <p className="text-[12.5px] text-rt-muted">
            Off unless you connect your own Twilio account; Recruited has no texting service of its own, and Twilio bills you for each message.
            Once connected, a draft can go by WhatsApp or SMS instead of email, still only when you press Send. Receipts stay email.
            WhatsApp only lets a business start a conversation with an approved template, so a free-text message reaches someone who wrote to
            you in the last 24 hours.
            {t.connected ? ` Connected: ${[t.whatsapp ? `WhatsApp from ${t.whatsappFrom}` : "", t.sms ? `SMS from ${t.smsFrom}` : ""].filter(Boolean).join(", ")}; ${t.sentToday} sent in the last 24 hours of ${t.dailyLimit}.` : " Not connected."}
          </p>
        </div>
        <details>
          <summary className="btn text-xs cursor-pointer">{t.connected ? "Change" : "Connect Twilio"}</summary>
          <ActionForm action={connectTextingAction} submit="Check and save" className="pt-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <input className="field" name="accountSid" placeholder="Account SID, AC…" defaultValue={t.connected ? t.accountSid : ""} required autoComplete="off" aria-label="Account SID" />
              <input className="field" name="authToken" type="password" placeholder={t.connected ? "Auth token (leave empty to keep)" : "Auth token"} autoComplete="off" aria-label="Auth token" />
              <input className="field" name="whatsappFrom" placeholder="WhatsApp sender, +14155550100" defaultValue={t.connected ? t.whatsappFrom : ""} aria-label="WhatsApp sender" />
              <input className="field" name="smsFrom" placeholder="SMS number, +14155550100" defaultValue={t.connected ? t.smsFrom : ""} aria-label="SMS number" />
            </div>
            <p className="text-[12.5px] text-rt-faint">Recruited checks the SID and token with Twilio before saving, and never shows the token again.</p>
          </ActionForm>
        </details>
        {t.connected && (
          <form action={disconnectTextingAction}>
            <button className="btn btn-quiet text-xs">Disconnect Twilio</button>
          </form>
        )}
      </section>
    );
  }

  async function TeamTab() {
    const [team, jobs, signOff] = await Promise.all([listTeam(userId), owner ? listJobs(userId) : Promise.resolve([]), approvalsOn(userId)]);
    return (
          <section className="card p-5 space-y-4">
            <div>
              <h2 className="h-section mb-1">Your team</h2>
              <p className="text-[12.5px] text-rt-muted">
                {owner
                  ? "Invite the people you hire with. Each signs in with their own password and connects their own Claude, which reaches only what their role does."
                  : `You're a ${ROLE_LABEL[seat.role].toLowerCase()} here. ${ROLE_FOR_YOU[seat.role]}`}
              </p>
            </div>
            <ul className="divide-y divide-rt-border">
              {team.members.map((m) => (
                <li key={m.id} className="py-2.5 space-y-2">
                  <div className="flex flex-wrap items-baseline gap-x-3">
                    <span className="font-medium">{m.name || m.email}</span>
                    {m.name && <span className="text-xs text-rt-muted">{m.email}</span>}
                    <span className="chip">{ROLE_LABEL[m.role]}</span>
                    {m.jobs.length > 0 && <span className="text-xs text-rt-faint">{m.jobs.map((j) => j.title).join(", ")}</span>}
                    {owner && <span className="text-xs text-rt-faint">{m.twoFactor ? "Two-factor on" : "Two-factor off"}</span>}
                  </div>
                  {owner && m.role !== "OWNER" && (
                    <details className="text-sm">
                      <summary className="btn btn-quiet text-xs cursor-pointer">Change or remove</summary>
                      <ActionForm action={updateTeammateAction} submit="Save role" className="pt-3">
                        <input type="hidden" name="memberId" value={m.id} />
                        <RoleFields jobs={jobs} role={m.role} jobIds={m.jobs.map((j) => j.id)} />
                      </ActionForm>
                      {m.twoFactor && (
                        <form action={resetTeammateTwoFactorAction.bind(null, m.id)} className="pt-3">
                          <button className="btn btn-quiet text-xs">Clear their two-factor sign-in, if they lost their phone and their codes</button>
                        </form>
                      )}
                      <form action={removeTeammateAction.bind(null, m.id)} className="pt-3">
                        <button className="btn btn-quiet text-xs">Remove {m.name || m.email}: they&apos;re signed out and their connection stops</button>
                      </form>
                    </details>
                  )}
                </li>
              ))}
              {team.invites.map((i) => (
                <li key={i.id} className="py-2.5 flex flex-wrap items-baseline gap-x-3">
                  <span className="text-rt-muted">{i.email}</span>
                  <span className="chip">{ROLE_LABEL[i.role]}</span>
                  <span className="text-xs text-rt-faint">Invited, not joined yet</span>
                  {owner && (
                    <form action={revokeInviteAction.bind(null, i.id)} className="ml-auto">
                      <button className="btn btn-quiet text-xs">Withdraw</button>
                    </form>
                  )}
                </li>
              ))}
            </ul>
            {owner && (
              <div className="border-t border-rt-border pt-4 space-y-2 text-[13px]">
                <h3 className="font-medium">Two-factor sign-in for everyone</h3>
                <p className="text-[12.5px] text-rt-muted">
                  {team.twoFactorRequired
                    ? "Required. Anyone without it sets it up before they see anything else, and their Claude connection waits until they have."
                    : "When it's required, everyone signs in with their password and a code from an authenticator app. Turn it on for your own account first, under Account."}
                </p>
                <ActionForm action={requireTwoFactorAction} submit={team.twoFactorRequired ? "Stop requiring it" : "Require it"}>
                  <input type="hidden" name="on" value={team.twoFactorRequired ? "0" : "1"} />
                </ActionForm>
              </div>
            )}
            {owner && (
              <details className="text-sm">
                <summary className="btn text-xs cursor-pointer">Invite someone</summary>
                <ActionForm action={inviteTeammateAction} submit="Make an invite link" className="pt-3">
                  <p className="text-[12.5px] text-rt-faint">
                    Nothing is emailed. You get a link that works once, for 7 days; send it to them yourself. They choose their own password.
                  </p>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <input className="field" name="email" type="email" placeholder="Their email" required />
                    <input className="field" name="name" placeholder="Their name" />
                  </div>
                  <RoleFields jobs={jobs} />
                </ActionForm>
              </details>
            )}
            {owner && (
              <div className="border-t border-rt-border pt-4 space-y-2" id="approvals">
                <p className="text-[12.5px] text-rt-muted">
                  Sign-off is {signOff ? "on" : "off"}. While it&apos;s on, a teammate who opens a job, extends an offer or adds a hire to the plan
                  sends you a request instead, and it happens when you approve it on Jobs. You never need your own sign-off.
                </p>
                <form action={setApprovalsAction.bind(null, !signOff)}>
                  <button className="btn text-xs">{signOff ? "Turn sign-off off" : "Turn sign-off on"}</button>
                </form>
              </div>
            )}
          </section>
    );
  }

  async function AccountTab() {
    const [sessions, twoFactor, pending, briefMail, mail, alerts] = await Promise.all([
      listSessions(person.id, await currentSessionHash()),
      twoFactorStatus(person.id),
      pendingTwoFactor(person.id),
      getBriefEmail(person.id),
      getMailbox(userId),
      pushStatus(person.id),
    ]);
    return (
      <div className="space-y-6">
          {!seat.panelId && (
          <section className="card p-5 space-y-3" aria-labelledby="alerts">
            <div>
              <h2 id="alerts" className="h-section">Alerts on your phone or computer</h2>
              <p className="text-[12.5px] text-rt-faint">
                A notification the moment someone lands in A tier, decided or proposed by Claude
                {seat.jobIds ? ", for the jobs you're on" : ""}. Tap it to open them. Install Recruited first for the best of it: in Chrome or Edge, the
                install button in the address bar; on an iPhone, Share, then Add to Home Screen.
              </p>
            </div>
            <PushAlerts />
            {alerts.devices.length > 0 && (
              <ul className="divide-y divide-rt-border border-y border-rt-border text-[13px]">
                {alerts.devices.map((d) => (
                  <li key={d.id} className="flex flex-wrap items-center gap-2 py-2">
                    <span className="font-medium">{d.label || "A device"}</span>
                    <span className="text-rt-faint text-[12.5px] flex-1">
                      since <LocalTime iso={d.createdAt.toISOString()} withTime={false} />
                      {d.lastSentAt && (
                        <>
                          , last alert <LocalTime iso={d.lastSentAt.toISOString()} />
                        </>
                      )}
                    </span>
                    <form action={unsubscribePushAction.bind(null, d.endpoint)}>
                      <button className="text-xs text-rt-muted hover:text-rt-foreground px-1">Turn off</button>
                    </form>
                  </li>
                ))}
              </ul>
            )}
          </section>
          )}
          <section className="card p-5 space-y-3" aria-labelledby="brief-email">
            <div>
              <h2 id="brief-email" className="h-section">The daily brief by email</h2>
              <p className="text-[12.5px] text-rt-faint">
                {seat.role === "OWNER" || seat.role === "RECRUITER"
                  ? "Once a day, to " + briefMail.to + ": who applied, what's waiting for a decision, interviews in the next two days and scorecards still owed."
                  : "Once a day, to " + briefMail.to + ": your interviews in the next two days and the ones still waiting for a scorecard."}{" "}
                A day with nothing in it sends nothing.
                {mail.connected ? "" : " It goes out through the workspace's mailbox, and none is connected yet, so nothing is sent until the owner connects one."}
              </p>
            </div>
            <ActionForm action={saveBriefEmailAction} submit="Save">
              <label className="flex items-center gap-2 text-[13px]">
                <input type="checkbox" name="on" defaultChecked={briefMail.on} /> Email me the brief
              </label>
              <label className="block space-y-1 max-w-[200px]">
                <span className="text-rt-muted">At</span>
                <select className="field" name="hour" defaultValue={briefMail.hour}>
                  {Array.from({ length: 24 }, (_, h) => (
                    <option key={h} value={h}>
                      {`${h % 12 === 0 ? 12 : h % 12}:00 ${h < 12 ? "AM" : "PM"}`}
                    </option>
                  ))}
                </select>
              </label>
              <TimeZoneField name="timeZone" saved={briefMail.timeZone === "UTC" ? "" : briefMail.timeZone} />
              <p className="text-[12.5px] text-rt-faint">In your time zone, which this browser gives when you save{briefMail.on ? ` (now ${briefMail.timeZone})` : ""}.</p>
            </ActionForm>
          </section>
          <section className="card p-5 space-y-3" aria-labelledby="two-factor">
            <div>
              <h2 id="two-factor" className="h-section">Two-factor sign-in</h2>
              <p className="text-[12.5px] text-rt-faint">
                {twoFactor.on
                  ? `On. Signing in asks for a code from your authenticator app. ${twoFactor.recoveryCodesLeft} recovery code${twoFactor.recoveryCodesLeft === 1 ? "" : "s"} left.`
                  : "Off. Turn it on and signing in asks for your password and a code from an authenticator app on your phone."}
              </p>
            </div>
            {params.recovered === "1" && twoFactor.on && (
              <p className="text-[13px]" role="status">
                You signed in with a recovery code, which now won&apos;t work again. {twoFactor.recoveryCodesLeft < 4 ? "You're running low; make new ones below." : ""}
              </p>
            )}
            {twoFactor.on ? (
              <div className="space-y-3">
                <RenewRecoveryCodes />
                <details className="text-sm">
                  <summary className="btn btn-quiet text-xs cursor-pointer">Turn it off</summary>
                  <ActionForm action={disableTwoFactorAction} submit="Turn off" className="pt-3">
                    <label className="block space-y-1">
                      <span className="text-rt-muted">Your password</span>
                      <input className="field" name="password" type="password" autoComplete="current-password" required />
                    </label>
                  </ActionForm>
                </details>
              </div>
            ) : pending ? (
              <TwoFactorConfirm secret={pending.secret} uri={pending.uri} next="/settings?tab=account" />
            ) : (
              <form action={beginTwoFactorAction}>
                <button className="btn text-xs">Set it up</button>
              </form>
            )}
          </section>
          <section className="card p-5">
            <h2 className="h-section mb-3">Your account</h2>
            <ActionForm action={saveAccount} submit="Save">
              <label className="block space-y-1">
                <span className="text-rt-muted">Your name</span>
                <input className="field" name="name" defaultValue={person.name} />
              </label>
              <label className="block space-y-1">
                <span className="text-rt-muted">Email</span>
                <input className="field" name="email" defaultValue={person.email} />
              </label>
              <label className="block space-y-1">
                <span className="text-rt-muted">New password (leave empty to keep it)</span>
                <input className="field" name="password" type="password" autoComplete="new-password" />
              </label>
              <label className="block space-y-1">
                <span className="text-rt-muted">Current password (needed to change your email or password)</span>
                <input className="field" name="currentPassword" type="password" autoComplete="current-password" />
              </label>
            </ActionForm>
          </section>
          <section className="card p-5 space-y-3">
            <div>
              <h2 className="h-section">Where you&apos;re signed in</h2>
              <p className="text-[12.5px] text-rt-faint">A sign-in lasts while you use it, and ends after 14 days without use or 90 days after you signed in.</p>
            </div>
            <ul className="divide-y divide-rt-border text-[13px]">
              {sessions.map((s) => (
                <li key={s.id} className="py-2 flex flex-wrap items-baseline gap-x-3">
                  <span className="flex-1 min-w-[200px]">
                    {browserName(s.userAgent)}
                    {s.current && <span className="chip ml-2">This browser</span>}
                  </span>
                  <span className="text-rt-faint text-[12.5px]">
                    last used <LocalTime iso={s.lastSeenAt.toISOString()} />
                  </span>
                </li>
              ))}
            </ul>
            <ActionForm action={signOutOthersAction} submit="Sign out everywhere else">{null}</ActionForm>
          </section>
      </div>
    );
  }

  async function HealthTab() {
    const [health, release, mailbox] = await Promise.all([instanceHealth(person.id), latestRelease(pkg.version), getMailbox(userId)]);
    const mailboxOn = mailbox.connected;
    return (
      <div className="space-y-6">
          <section className="card p-5 space-y-3">
            <h2 className="h-section">Health</h2>
            <ul className="text-[13px] space-y-1.5">
              <HealthRow ok label="Database" detail={`answers in ${health.database.roundTripMs} ms, migration ${health.database.latestMigration ?? "none"}`} />
              <HealthRow ok={!health.publicAddress.warning} label="Public address" detail={health.publicAddress.address ? `${health.publicAddress.address}${health.publicAddress.warning ? `. ${health.publicAddress.warning}` : ""}` : health.publicAddress.warning!} />
              <HealthRow ok={health.spamCheck === "on"} neutral label="Spam check" detail={health.spamCheck === "on" ? "on" : "off: apply pages rely on the trap field and the hourly limit"} />
              <HealthRow
                ok={health.errors.lastSevenDays === 0}
                label="Errors"
                detail={`${health.errors.lastSevenDays} in the last seven days. ${ALERT_AT} or more in an hour emails you${mailboxOn ? "" : " once a mailbox is connected"}, at most once a day${health.errors.lastAlertSent ? `; the last went out ${utc(health.errors.lastAlertSent)}` : ""}.`}
              />
              <HealthRow
                ok={health.slowQueries.lastSevenDays < 20}
                label="Slow queries"
                detail={
                  health.slowQueries.lastSevenDays === 0
                    ? `none over ${health.slowQueries.thresholdMs} ms in the last seven days`
                    : `${health.slowQueries.lastSevenDays} over ${health.slowQueries.thresholdMs} ms in the last seven days; the slowest took ${health.slowQueries.slowest[0]?.ms ?? 0} ms`
                }
              />
              <HealthRow
                ok={!!health.backgroundJobs.retention && Date.now() - health.backgroundJobs.retention.getTime() < 2 * 86400_000}
                label="Background jobs"
                detail={
                  health.backgroundJobs.retention
                    ? Object.entries(health.backgroundJobs)
                        .map(([name, at]) => `${JOB_LABEL[name] ?? name} ${at ? utc(at) : "not yet"}`)
                        .join(", ")
                    : "not run yet; the first runs a minute after the server starts"
                }
              />
              <HealthRow
                ok={!release?.newer}
                neutral={!release?.latest}
                label="Version"
                detail={
                  release?.newer
                    ? `${pkg.version}; ${release.latest} is out. With Docker Compose: docker compose pull && docker compose up -d. On Railway: redeploy from the latest main.`
                    : release?.latest
                      ? `${pkg.version}, the newest`
                      : pkg.version
                }
              />
            </ul>
            {health.errors.recent.length > 0 && (
              <details className="text-[12.5px]">
                <summary className="cursor-pointer text-rt-muted">The most recent errors</summary>
                <ul className="mt-2 space-y-1 font-mono text-[11.5px]">
                  {health.errors.recent.map((e, i) => (
                    <li key={i}>
                      <LocalTime iso={e.createdAt.toISOString()} /> {e.where}: {e.message}
                    </li>
                  ))}
                </ul>
              </details>
            )}
            {health.slowQueries.slowest.length > 0 && (
              <details className="text-[12.5px]">
                <summary className="cursor-pointer text-rt-muted">The slowest queries this week</summary>
                <p className="mt-2 text-rt-faint">The statement only, never the values in it. Many on the same statement are worth an issue on GitHub.</p>
                <ul className="mt-2 space-y-1 font-mono text-[11.5px]">
                  {health.slowQueries.slowest.map((q, i) => (
                    <li key={i} className="break-all">
                      <LocalTime iso={q.at.toISOString()} /> {q.ms} ms: {q.query}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </section>
          <section className="card p-5 space-y-3">
            <h2 className="h-section">Usage and cost</h2>
            <ul className="text-[13px] space-y-1.5">
              <HealthRow
                ok
                neutral
                label="Estimate"
                detail={`about $${health.usage.estimatedMonthlyUsd.total.toFixed(2)} a month at Railway's rates: this app's ${mb(health.usage.appMemoryBytes)} of memory around the clock, and ${mb(health.usage.databaseBytes)} of database on disk. The database server's own memory isn't counted, and your host's usage page is the real figure.`}
              />
              <HealthRow ok neutral label="Files" detail={`${mb(health.usage.fileBytes)} of applicants' files, kept in the database`} />
              <HealthRow
                ok={health.sleepWhenIdle.on}
                neutral
                label="Sleep when idle"
                detail={
                  health.sleepWhenIdle.on
                    ? `on: after ${health.sleepWhenIdle.idleAfterMinutes} minutes with no requests the background jobs pause, so a host that sleeps quiet apps can stop this one. Scheduled sends and reminders go out when something next wakes it.`
                    : "off: the background jobs run every five minutes, which keeps the instance awake on a host that would otherwise sleep it."
                }
              />
            </ul>
            {health.usage.workspaces.length > 0 && (
              <details className="text-[12.5px]">
                <summary className="cursor-pointer text-rt-muted">By workspace</summary>
                <ul className="mt-2 space-y-1">
                  {health.usage.workspaces.map((w, i) => (
                    <li key={i}>
                      {w.company}: {w.applications} applications, {w.files} files ({mb(w.fileBytes)}), {w.mailSentLast30Days} emails sent in 30 days
                    </li>
                  ))}
                </ul>
              </details>
            )}
            <ActionForm action={setSleepWhenIdleAction} submit={health.sleepWhenIdle.on ? "Turn off sleep when idle" : "Turn on sleep when idle"}>
              <input type="hidden" name="on" value={health.sleepWhenIdle.on ? "0" : "1"} />
            </ActionForm>
          </section>
      </div>
    );
  }

  async function AdvancedTab() {
    const [spam, google, sample, offsite] = await Promise.all([spamCheckStatus(), googleStatus(origin), hasSample(userId), owner ? getOffsiteBackup(userId) : null]);
    return (
      <div className="space-y-6">
        {instanceOwner && (
            <section className="card p-5">
              <h2 className="h-section mb-1">Spam check</h2>
              <p className="text-[12.5px] text-rt-muted mb-3">
                Apply pages already have a hidden trap field and an hourly limit per address. If fake applications still get through, add a
                Cloudflare Turnstile widget for your apply pages&apos; domain (free, in the Cloudflare dashboard under Turnstile) and paste its keys
                here. {spam.on ? "It's on now." : "It's off now."}
              </p>
              <ActionForm action={setSpamCheck} submit={spam.on ? "Replace keys" : "Turn on"}>
                <label className="block space-y-1">
                  <span className="text-rt-muted">Site key</span>
                  <input className="field" name="siteKey" defaultValue={spam.siteKey ?? ""} autoComplete="off" />
                </label>
                <label className="block space-y-1">
                  <span className="text-rt-muted">Secret key{spam.on ? " (saved; paste it again to change the keys)" : ""}</span>
                  <input className="field" name="secretKey" type="password" autoComplete="off" />
                </label>
              </ActionForm>
              {spam.on && (
                <ActionForm action={setSpamCheck} submit="Turn off" className="mt-3">
                  <input type="hidden" name="off" value="1" />
                </ActionForm>
              )}
            </section>
        )}
        {instanceOwner && (
          <section className="card p-5">
            <h2 className="h-section mb-1">Sign in with Google</h2>
            <p className="text-[12.5px] text-rt-muted mb-3">
              Lets anyone with an account here sign in with the Google account that uses the same email. It makes no new accounts. In Google
              Cloud, under APIs and Services, Credentials, create an OAuth client ID of type Web application, add{" "}
              <code className="break-all">{google.redirectUri}</code> as an authorized redirect URI, and paste its ID and secret here.{" "}
              {google.on ? "It's on now." : "It's off now."}
            </p>
            <ActionForm action={setGoogleSignInAction} submit={google.on ? "Replace keys" : "Turn on"}>
              <label className="block space-y-1">
                <span className="text-rt-muted">Client ID</span>
                <input className="field" name="clientId" defaultValue={google.clientId ?? ""} autoComplete="off" />
              </label>
              <label className="block space-y-1">
                <span className="text-rt-muted">Client secret{google.on ? " (saved; paste it again to change the keys)" : ""}</span>
                <input className="field" name="clientSecret" type="password" autoComplete="off" />
              </label>
            </ActionForm>
            {google.on && (
              <ActionForm action={setGoogleSignInAction} submit="Turn off" className="mt-3">
                <input type="hidden" name="off" value="1" />
              </ActionForm>
            )}
          </section>
        )}
        {owner && (
          <section className="card p-5 space-y-3">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex-1 min-w-[220px]">
                <h2 className="h-section">Backup</h2>
                <p className="text-[12.5px] text-rt-muted">
                  Every job, listing, form, applicant, answer, file, message and interview as one file. It doesn&apos;t carry teammates, the Claude
                  connection or the mailbox password; you set those up again after a restore.
                </p>
              </div>
              <a className="btn text-xs btn-primary" href="/files/workspace" download>
                Download a backup
              </a>
            </div>
            <details className="text-[13px]">
              <summary className="cursor-pointer text-rt-muted">Restore a backup into this workspace</summary>
              <div className="pt-3 space-y-2">
                <p className="text-[12.5px] text-rt-muted">Only into a workspace with no jobs, so nothing is overwritten. Apply links keep their address where it&apos;s free.</p>
                <RestoreBackup />
              </div>
            </details>
          </section>
        )}
        {offsite && (
          <section className="card p-5 space-y-3">
            <div>
              <h2 className="h-section">Nightly backup to a bucket</h2>
              <p className="text-[12.5px] text-rt-muted">
                The same file as Download a backup, uploaded every 24 hours to an S3-compatible bucket you own (AWS S3, Cloudflare R2, Backblaze B2),
                so losing this server doesn&apos;t lose your hiring history. Recruited never deletes from the bucket; a lifecycle rule there that
                expires files after 30 days keeps it small.
              </p>
            </div>
            {offsite.on && (
              <p className="text-[13px]">
                {offsite.lastError ? (
                  <span className="text-rt-warning">The last try failed: {offsite.lastError}</span>
                ) : offsite.lastRunAt ? (
                  <>
                    Last uploaded <LocalTime iso={offsite.lastRunAt.toISOString()} />: <span className="font-mono text-[12px]">{offsite.lastFile}</span> (
                    {Math.max(1, Math.round(offsite.lastBytes / 1024))} KB).
                  </>
                ) : (
                  "Saved. The first backup goes up within the hour."
                )}
              </p>
            )}
            <ActionForm action={setOffsiteBackupAction} submit={offsite.on ? "Save and test" : "Test and turn on"}>
              <div className="grid sm:grid-cols-2 gap-3">
                <label className="block space-y-1 sm:col-span-2">
                  <span className="text-rt-muted">Endpoint</span>
                  <input className="field" name="endpoint" defaultValue={offsite.on ? offsite.endpoint : ""} placeholder="https://<account id>.r2.cloudflarestorage.com" required />
                </label>
                <label className="block space-y-1">
                  <span className="text-rt-muted">Bucket</span>
                  <input className="field" name="bucket" defaultValue={offsite.on ? offsite.bucket : ""} required />
                </label>
                <label className="block space-y-1">
                  <span className="text-rt-muted">Region (auto for R2)</span>
                  <input className="field" name="region" defaultValue={offsite.on ? offsite.region : "auto"} />
                </label>
                <label className="block space-y-1">
                  <span className="text-rt-muted">Folder in the bucket (optional)</span>
                  <input className="field" name="prefix" defaultValue={offsite.on ? offsite.prefix : ""} placeholder="recruited/" />
                </label>
                <label className="block space-y-1">
                  <span className="text-rt-muted">Access key id</span>
                  <input className="field" name="accessKeyId" defaultValue={offsite.on ? offsite.accessKeyId : ""} autoComplete="off" required />
                </label>
                <label className="block space-y-1 sm:col-span-2">
                  <span className="text-rt-muted">Secret access key{offsite.on ? " (saved; paste it again to change it)" : ""}</span>
                  <input className="field" name="secretAccessKey" type="password" autoComplete="off" required={!offsite.on} />
                </label>
              </div>
            </ActionForm>
            {offsite.on && (
              <div className="flex flex-wrap gap-3">
                <ActionForm action={runOffsiteBackupAction} submit="Back up now">{null}</ActionForm>
                <form action={removeOffsiteBackupAction}>
                  <button className="btn text-xs">Turn off</button>
                </form>
              </div>
            )}
          </section>
        )}
        <section className="card p-5 flex flex-wrap items-center gap-3">
          <div className="flex-1 min-w-[220px]">
            <h2 className="h-section">Sample workspace</h2>
            <p className="text-[12.5px] text-rt-muted">
              {sample
                ? "A made-up support role with six applicants is loaded. Removing it deletes only that role and its made-up people."
                : "A made-up support role with six applicants, so you can see how everything works before posting a real one."}
            </p>
          </div>
          <form action={sample ? wipeSampleAction : loadSampleAction}>
            <button className={`btn text-xs ${sample ? "" : "btn-primary"}`}>{sample ? "Remove sample" : "Load sample"}</button>
          </form>
        </section>
        {owner && (
          <section className="card p-5 space-y-3" style={{ borderColor: "var(--rt-destructive)" }}>
            <h2 className="h-section">Delete this workspace</h2>
            <p className="text-[12.5px] text-rt-muted">
              Deletes every job, listing, form, applicant, answer, file, message and interview, your account and your teammates&apos; accounts, for
              good. Apply links stop working. Download a backup first if you might want any of it. If nobody else is left on this instance, it goes
              back to its first-run setup screen, with a new code in the server log.
            </p>
            <ActionForm action={deleteWorkspaceAction} submit="Delete everything">
              <label className="block space-y-1">
                <span className="text-rt-muted">Type {user.companyName.trim() || user.email} to confirm</span>
                <input className="field" name="confirm" autoComplete="off" required />
              </label>
            </ActionForm>
          </section>
        )}
      </div>
    );
  }
}

/** "2026-12-14 17:20 UTC": the health tab says UTC because the server's clock is the one that matters. */
function utc(d: Date) {
  return `${d.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

const JOB_LABEL: Record<string, string> = { retention: "retention sweep", receipts: "receipt retries", alerts: "error alert check", reminders: "interview reminders", offsite: "nightly backups", prune: "pruning" };

function mb(bytes: number) {
  return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`;
}

function HealthRow({ ok, neutral, label, detail }: { ok: boolean; neutral?: boolean; label: string; detail: string }) {
  return (
    <li className="flex gap-2">
      <span aria-hidden className={ok ? "text-rt-success" : neutral ? "text-rt-faint" : "text-rt-warning"}>
        {ok ? "●" : "○"}
      </span>
      <span>
        <span className="font-medium">{label}</span> <span className="text-rt-muted">{detail}</span>
      </span>
    </li>
  );
}

/** The role picker, plus the jobs a hiring manager sees. Every option says what the role gets. */
function RoleFields({ jobs, role, jobIds = [] }: { jobs: { id: string; title: string }[]; role?: string; jobIds?: string[] }) {
  return (
    <div className="space-y-2">
      {MEMBER_ROLES.map((r) => (
        <label key={r} className="flex items-start gap-2">
          <input type="radio" name="role" value={r} defaultChecked={r === (role ?? "RECRUITER")} className="mt-1" />
          <span>
            <span className="font-medium">{ROLE_LABEL[r]}</span> <span className="text-[12.5px] text-rt-muted">{ROLE_SUMMARY[r]}</span>
          </span>
        </label>
      ))}
      {jobs.length > 0 && (
        <fieldset className="space-y-1 pl-6">
          <legend className="text-[12px] text-rt-muted">For a hiring manager, the jobs they see</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {jobs.map((j) => (
              <label key={j.id} className="inline-flex items-center gap-1.5 text-[13px]">
                <input type="checkbox" name="jobId" value={j.id} defaultChecked={jobIds.includes(j.id)} />
                {j.title}
              </label>
            ))}
          </div>
        </fieldset>
      )}
    </div>
  );
}

/** A short name for a browser from its user agent, for the sessions list. A wrong guess is cosmetic. */
function WebhookEvents({ chosen }: { chosen: string[] }) {
  return (
    <fieldset className="space-y-1.5">
      <legend className="text-rt-muted text-[13px] mb-1">Send when</legend>
      {EVENTS.map((e) => (
        <label key={e} className="flex items-center gap-2 text-[13px]">
          <input type="checkbox" name="events" value={e} defaultChecked={chosen.includes(e)} /> {EVENT_LABEL[e]}
        </label>
      ))}
    </fieldset>
  );
}

function browserName(ua: string): string {
  if (!ua) return "A browser";
  const os = /iPhone|iPad/.test(ua) ? "iPhone or iPad" : /Android/.test(ua) ? "Android" : /Mac OS X/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "";
  const app = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "A browser";
  return os ? `${app} on ${os}` : app;
}
