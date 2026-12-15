// The Recruited extension's one screen. It talks to the workspace through the
// same MCP endpoint Claude uses (list_jobs, add_applicant), with a connection
// link the person makes in Settings, Claude. Nothing is sent until they press
// Add, and only what is in the boxes. No build step: plain MV3 JavaScript.

const $ = (id) => document.getElementById(id);
const show = (id) => {
  for (const s of ["connect", "capture", "done"]) $(s).hidden = s !== id;
  $("forget").hidden = id === "connect";
  $("where").hidden = id === "connect";
};
const error = (text) => {
  $("error").textContent = text || "";
  $("error").hidden = !text;
};

/** A link made in Settings: https://host/api/mcp/rct_… Anything else is refused before a request is made. */
function parseLink(raw) {
  try {
    const u = new URL(raw.trim());
    if (!/^\/api\/mcp\/rct_[A-Za-z0-9_-]+$/.test(u.pathname)) return null;
    if (u.protocol !== "https:" && !/^(localhost|127\.0\.0\.1)$/.test(u.hostname)) return null;
    return { url: u.origin + u.pathname, origin: u.origin };
  } catch {
    return null;
  }
}

let seq = 0;
async function call(link, name, args) {
  const res = await fetch(link.url, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++seq, method: "tools/call", params: { name, arguments: args } }),
  });
  if (res.status === 401) throw new Error("This link no longer works. Make a new one in Recruited, Settings, Claude.");
  if (!res.ok) throw new Error(`Recruited answered ${res.status}. Try again in a moment.`);
  let body = await res.text();
  // A server may answer as an event stream; the message is on the data: line.
  if (body.startsWith("event:") || body.startsWith("data:")) body = body.split("\n").find((l) => l.startsWith("data:"))?.slice(5) ?? "{}";
  const msg = JSON.parse(body);
  if (msg.error) throw new Error(msg.error.message);
  const text = msg.result?.content?.[0]?.text ?? "";
  if (msg.result?.isError) throw new Error(text || "Recruited refused that.");
  return msg.result?.structuredContent ?? JSON.parse(text);
}

/** Read the open tab once, when the popup opens: its title, address, what's selected, and any email or phone shown. */
function readPage() {
  const sel = String(getSelection() || "").trim().slice(0, 2000);
  const text = sel || document.body?.innerText?.slice(0, 50000) || "";
  const mailto = [...document.querySelectorAll('a[href^="mailto:"]')].map((a) => a.getAttribute("href").slice(7).split("?")[0]);
  const emails = [...new Set([...mailto, ...(text.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) || [])])];
  const phones = (sel.match(/\+?\d[\d\s().-]{7,}\d/g) || []).map((p) => p.trim());
  const h1 = document.querySelector("h1")?.innerText?.trim() || "";
  return { title: document.title, url: location.href, host: location.hostname, selection: sel, emails, phones, h1 };
}

const SOURCES = [
  [/linkedin\.com$/, "LinkedIn"],
  [/upwork\.com$/, "Upwork"],
  [/onlinejobs\.ph$/, "OnlineJobs.ph"],
  [/indeed\.com$/, "Indeed"],
  [/wellfound\.com$/, "Wellfound"],
  [/github\.com$/, "sourced on GitHub"],
  [/mail\.google\.com$|outlook\.(live|office)\.com$/, "email"],
];
const sourceFor = (host) => SOURCES.find(([re]) => re.test(host))?.[1] ?? host.replace(/^www\./, "");

/** A heading that looks like a person's name, or nothing: never a guess from the page's title. */
const looksLikeName = (s) => s && s.length <= 60 && s.split(/\s+/).length <= 5 && !/[@\d|:]/.test(s);

async function capture(link) {
  show("capture");
  error("");
  // Nothing can be added until the roles have loaded and one is picked.
  $("job").innerHTML = "<option value=''>Loading roles…</option>";
  $("job").disabled = true;
  $("add").disabled = true;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  let page = { title: tab?.title ?? "", url: tab?.url ?? "", host: "", selection: "", emails: [], phones: [], h1: "" };
  try {
    const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: readPage });
    if (r?.result) page = r.result;
  } catch {
    // Browser pages (chrome://, the Web Store) can't be read; the boxes stay empty to fill by hand.
  }
  $("name").value = looksLikeName(page.h1) ? page.h1 : "";
  $("email").value = page.emails.length === 1 ? page.emails[0] : "";
  // Several on the page: offered as suggestions in the box, never picked for you.
  $("emails").replaceChildren(...page.emails.slice(0, 8).map((e) => new Option(e)));
  if (page.emails.length > 1) $("email").placeholder = `${page.emails.length} on the page: pick one or type it`;
  $("phone").value = page.phones[0] ?? "";
  $("url").value = /^https?:/.test(page.url) ? page.url : "";
  $("source").value = page.host ? sourceFor(page.host) : "";
  $("note").value = page.selection;

  try {
    const list = await call(link, "list_jobs", { status: "OPEN" });
    const jobs = (Array.isArray(list) ? list : list.items ?? []).filter((j) => !j.sample);
    const { lastJob } = await chrome.storage.local.get("lastJob");
    $("job").innerHTML = "";
    if (!jobs.length) {
      $("job").innerHTML = "<option value=''>No open roles yet</option>";
      error("Open a role in Recruited first; people are added to a role.");
      $("add").disabled = true;
      return;
    }
    for (const j of jobs) $("job").append(new Option(j.title, j.id, false, j.id === lastJob));
    $("job").disabled = false;
    $("add").disabled = false;
    // The first box worth typing in: the name if the page didn't give one, then the email.
    ($("name").value ? ($("email").value ? $("add") : $("email")) : $("name")).focus();
  } catch (e) {
    error(e.message);
  }
}

async function main() {
  const { link } = await chrome.storage.local.get("link");
  const parsed = link ? parseLink(link) : null;
  if (!parsed) return show("connect");
  $("where").textContent = new URL(parsed.origin).host;
  capture(parsed);

  $("add-form").onsubmit = async (ev) => {
    ev.preventDefault();
    error("");
    $("add").disabled = true;
    $("add").textContent = "Adding…";
    try {
      const jobId = $("job").value;
      const args = { job_id: jobId, name: $("name").value.trim(), email: $("email").value.trim() };
      for (const [k, id] of [["phone", "phone"], ["source", "source"], ["note", "note"]]) if ($(id).value.trim()) args[k] = $(id).value.trim();
      if ($("url").value.trim()) args.links = [$("url").value.trim()];
      const r = await call(parsed, "add_applicant", args);
      await chrome.storage.local.set({ lastJob: jobId });
      $("done-text").textContent = `${r.candidate} is in ${$("job").selectedOptions[0].textContent}, with everyone else who applied.`;
      $("done-open").href = r.screen || `${parsed.origin}/applications/${r.applicationId}`;
      show("done");
    } catch (e) {
      error(e.message);
    } finally {
      $("add").disabled = false;
      $("add").textContent = "Add to the role";
    }
  };
}

$("connect-form").onsubmit = async (ev) => {
  ev.preventDefault();
  const parsed = parseLink($("link").value);
  if (!parsed) return error("That isn't a Recruited extension link. It looks like https://your-address/api/mcp/rct_…");
  error("");
  try {
    await call(parsed, "list_jobs", { status: "OPEN" });
  } catch (e) {
    return error(e.message);
  }
  await chrome.storage.local.set({ link: parsed.url });
  main();
};
$("forget").onclick = async () => {
  await chrome.storage.local.remove(["link", "lastJob"]);
  show("connect");
};
$("again").onclick = () => main();
// Ctrl+Enter (Cmd+Enter on a Mac) adds from any box, the note included.
if (/Mac/.test(navigator.platform)) $("mod").textContent = "⌘";
$("add-form").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !$("add").disabled) {
    e.preventDefault();
    $("add-form").requestSubmit();
  }
});

main();
