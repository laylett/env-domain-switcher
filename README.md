# Env Domain Switcher

A Chrome extension that reopens the **current page's path** on one or more
alternative environment domains.

Example — on `https://staging.example.com/products/widgets/blue-widget/`
it can reopen the same path on `preprod.example.com`, `www.example.com`, etc.

## What it does

- Reads the active tab's scheme + path (path, query string and hash are all preserved).
- Organises alternative domains into named **profiles** (e.g. one per site/brand).
  Switch profiles from the dropdown, and create, rename or delete them (any
  profile can be deleted, including the last — you then start fresh). All
  profiles persist via `chrome.storage.sync`, so they follow your Chrome profile.
- Each domain row has its own two actions, enabled only when you're currently
  viewing one of that profile's domains:
  - **Open in new tab** — reopens the current path on that domain in a new tab.
  - **Open in Split view** — opens it side by side (see note below).
- **Open all in new tabs** — appears when 2+ other domains in the profile could
  be opened; opens the path on each (skipping the one you're already on).
- The domain you're currently on is highlighted green ("you are here") and its
  own actions are disabled. If you're not on any of the profile's domains, all
  actions are disabled and a banner says so.

You can paste full URLs when adding a domain (`https://staging.example.com/foo`) —
the scheme and path are stripped automatically, leaving just the host.

There are no profiles to begin with — click **＋** to create your first one.

## Load it (unpacked)

1. Go to `chrome://extensions`.
2. Toggle **Developer mode** on (top right).
3. Click **Load unpacked** and select this `env-domain-switcher` folder.
4. Pin the extension, open a page on one of your environments, click the icon,
   add your domains, and use either button.

## Note on "Split view"

Chrome has no extension API to create a *native* split tab — it's a
UI-only feature. This extension approximates it with two windows snapped to each
half of the screen, which works in plain Chrome today. The behaviour is isolated
in `snapSideBySide()` in [popup.js](popup.js) so it can be swapped for a real API
if one ever ships. If window geometry can't be determined, it falls back to
opening the first domain in a normal tab.
