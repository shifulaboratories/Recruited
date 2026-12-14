/**
 * Setup recipes, one per AI client, ported from Hired's clients.ts. Pure.
 *
 * The connection URL carries its token in the path, which is the widest-support
 * shape there is: no headers, no OAuth, and every recipe below is one paste.
 * Clients that only launch local commands get there through mcp-remote, so a
 * client that isn't listed is never a dead end. Formats drift; every recipe
 * carries its vendor's docs link, and the generic one works when a vendor has
 * moved on. Settings, Claude renders this array, and docs/connect.mdx says the
 * same in prose: change one, change the other.
 */

export type SetupStep = { text: string; code?: string; codeLabel?: string };

export type McpClientRecipe = {
  id: string;
  name: string;
  /** One line beside the name. */
  tagline: string;
  docs: string;
  docsLabel?: string;
  steps: (url: string) => SetupStep[];
  /** A page in the client where a server gets added, opened with the URL on the clipboard. */
  launch?: { href: (url: string) => string; label: string };
};

const SERVER_NAME = "recruited";
const json = (value: unknown) => JSON.stringify(value, null, 2);

export const MCP_CLIENTS: McpClientRecipe[] = [
  {
    id: "claude",
    name: "Claude",
    tagline: "Web, desktop and phone",
    docs: "https://claude.com/docs/connectors/custom/remote-mcp",
    // The query string pre-fills Add custom connector. Anthropic doesn't
    // document it (Hired found it in November 2026), so it's a bonus: if
    // Claude ignores it, the link still lands on the right page.
    launch: {
      href: (url) => `https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=Recruited&connectorUrl=${encodeURIComponent(url)}`,
      label: "Add to Claude",
    },
    steps: (url) => [
      { text: "In Claude, open Customize, Connectors and choose Add custom connector." },
      { text: "Name it Recruited, paste your private link, then Add.", code: url, codeLabel: "Your private link" },
      { text: "Add it to your own account, not to a whole Claude organization: the link acts as you, with your role." },
    ],
  },
  {
    id: "claude-code",
    name: "Claude Code",
    tagline: "The CLI, in any project",
    docs: "https://code.claude.com/docs/en/mcp",
    steps: (url) => [
      { text: "Run this anywhere. --scope user makes it available in every project:", code: `claude mcp add --transport http --scope user ${SERVER_NAME} "${url}"`, codeLabel: "Terminal" },
      { text: "Check it with claude mcp list, which should say Connected." },
    ],
  },
  {
    id: "chatgpt",
    name: "ChatGPT",
    tagline: "Custom MCP server",
    docs: "https://developers.openai.com/api/docs/guides/custom-mcp-server",
    launch: { href: () => "https://chatgpt.com/plugins", label: "Copy URL and open ChatGPT" },
    steps: (url) => [
      { text: "In ChatGPT on the web, open Plugins, press + and choose Add custom MCP server." },
      { text: "Name it Recruited and paste your URL.", code: url, codeLabel: "Connection URL" },
      { text: "Pick No authentication, then Create. If it isn't there, your plan doesn't offer it yet." },
    ],
  },
  {
    id: "cursor",
    name: "Cursor",
    tagline: "~/.cursor/mcp.json",
    docs: "https://cursor.com/docs/context/mcp",
    steps: (url) => [
      { text: "Add this to ~/.cursor/mcp.json, or .cursor/mcp.json inside one project:", code: json({ mcpServers: { [SERVER_NAME]: { url } } }), codeLabel: "~/.cursor/mcp.json" },
      { text: "Reopen Cursor. The server shows under Settings, MCP." },
    ],
  },
  {
    id: "vscode",
    name: "VS Code",
    tagline: "Copilot Chat, agent mode",
    docs: "https://code.visualstudio.com/docs/copilot/customization/mcp-servers",
    steps: (url) => [
      { text: "Add it from the terminal:", code: `code --add-mcp '${JSON.stringify({ name: SERVER_NAME, type: "http", url })}'`, codeLabel: "Terminal" },
      { text: "Don't commit it to a project's .vscode/mcp.json: the URL is your key." },
    ],
  },
  {
    id: "windsurf",
    name: "Windsurf",
    tagline: "Cascade",
    docs: "https://docs.windsurf.com/windsurf/cascade/mcp",
    steps: (url) => [
      { text: "Add this to ~/.codeium/windsurf/mcp_config.json:", code: json({ mcpServers: { [SERVER_NAME]: { serverUrl: url } } }), codeLabel: "~/.codeium/windsurf/mcp_config.json" },
      { text: "Press refresh in the Cascade MCP panel." },
    ],
  },
  {
    id: "any",
    name: "Any MCP client",
    tagline: "Streamable HTTP, no headers",
    docs: "https://modelcontextprotocol.io/docs/concepts/transports",
    docsLabel: "The MCP transport spec",
    steps: (url) => [
      { text: "Most clients take some version of this. If yours asks for a transport, it's Streamable HTTP:", code: json({ mcpServers: { [SERVER_NAME]: { type: "streamable-http", url } } }), codeLabel: "Config" },
    ],
  },
  {
    id: "stdio",
    name: "A client that only runs commands",
    tagline: "Through mcp-remote",
    docs: "https://github.com/geelen/mcp-remote",
    docsLabel: "mcp-remote on GitHub",
    steps: (url) => [
      { text: "mcp-remote bridges a client that can only launch a local command. It needs Node, nothing else:", code: json({ mcpServers: { [SERVER_NAME]: { command: "npx", args: ["-y", "mcp-remote", url] } } }), codeLabel: "Config" },
    ],
  },
];
