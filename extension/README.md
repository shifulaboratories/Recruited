# Recruited browser extension

Adds the person on the page you're looking at to a role: a LinkedIn profile, an
Upwork proposal, an OnlineJobs.ph message, an email. It fills what it can see
(their name from the page heading, an email or phone you selected, the page's
address and which site it is) and sends nothing until you press Add.

It talks to your workspace through the same MCP endpoint Claude uses, with a link
you make in Recruited, Settings, Claude, **Make a link for the extension**. The link
acts as you, with your role, and stays in this browser.

Plain Manifest V3 JavaScript with no build step. It is not part of the app or its
image. To install it before it's in the Chrome Web Store: download this folder (or
`recruited-extension.zip` from a release), open `chrome://extensions`, turn on
Developer mode, press **Load unpacked** and pick the folder.

Open it with the toolbar button or Alt+Shift+R (change the key at
`chrome://extensions/shortcuts`). Ctrl+Enter, or Cmd+Enter on a Mac, adds from any
box. It follows the browser's light or dark setting.

Permissions: `activeTab` and `scripting` read the tab you opened it on, only when
you open it; `storage` keeps the link. It asks for no access to any site.
