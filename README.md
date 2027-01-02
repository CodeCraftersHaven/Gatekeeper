# Gatekeeper

> A Discord community operating system for welcoming members, running server systems, and building a persistent economy.

![Discord](https://img.shields.io/badge/platform-Discord-5865F2?style=for-the-badge&logo=discord&logoColor=white)
![TypeScript](https://img.shields.io/badge/powered_by-TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/data-PostgreSQL-4169E1?style=for-the-badge&logo=postgresql&logoColor=white)
![Dashboard](https://img.shields.io/badge/dashboard-Vite-646CFF?style=for-the-badge&logo=vite&logoColor=white)

<p align="center">
  <strong>One bot. One dashboard. A whole server to cultivate.</strong>
</p>

Gatekeeper is a Discord community bot and administration dashboard for managing server systems, moderation-adjacent workflows, community utilities, birthdays, welcome experiences, reaction roles, counting, and a persistent server economy.

## Development

The repository uses npm workspaces for the packages in `apps/` and `packages/`.
Install dependencies from the repository root with `npm ci`. With the project
environment configured in `.env`, generate the database client and build:

```sh
npm run config:build
npm run database:generate
npm run build
```

The checked-in npm configuration uses legacy peer dependency resolution because
the current TypeScript version exceeds some dependencies' declared peer ranges.
Run all development services with `npm run dev`, or target a workspace with
`npm run dev --workspace=@gatekeeper/api`. Build and start the production
containers with `npm run docker:prod`.

The project is organized around four connected experiences:

- A Discord bot for members and administrators
- A web dashboard for server configuration
- An API for authenticated guild management
- A PostgreSQL-backed data layer for server, user, inventory, and system state

### Leveling ranks

Enable leveling and select an announcement channel in `/setup`. Administrators
can use `/leveling-admin interval` to set the shared number of levels per rank
(10 by default), then `/leveling-admin create-role` or `use-role` to configure
each rank. For example, an interval of 10 makes rank 1 levels 1–10 and rank 2
levels 11–20. `/leveling-admin list` shows the configured ranges; `remove`
removes a configuration without deleting the role.
Administrators can also manage the interval and rank roles in the dashboard's
Leveling section. Rank changes save immediately; the page's Save changes
button saves the other leveling settings.

The bot needs Manage Roles, and configured roles must be below its highest role.
New roles have no permissions; existing roles keep their permissions. Members
retain earned rank roles, and existing members receive their eligible roles
the next time they earn XP. Rank-ups with configured roles are announced
without pings using the rank card; individual levels are not announced.
Members can view `/leveling rank` or `/leveling level` for their cards.
After a schema change, update the database with `npm run database:db-push` and
regenerate the Prisma client before deploying the bot.

## At A Glance

| Area | What Gatekeeper provides |
| --- | --- |
| Community | Welcome images, verification, leave messages, birthdays, and counting |
| Administration | Interactive `/setup`, dashboard configuration, guild authorization, and system panels |
| Engagement | Reaction roles, farming, fishing, scavenger hunts, heists, cooking, and boosts |
| Economy | Global banks, server wallets, inventories, black market, and player shops |

The dashboard automatically displays holiday themes for the six days leading up
to and including New Year's Day, Valentine's Day, Easter Sunday, Halloween,
US Thanksgiving, and Christmas Day, based on the viewer's local date. A
decorative icon is chosen at random when the dashboard is loaded.

```mermaid
flowchart LR
  Member[Discord member] --> Bot[Gatekeeper bot]
  Admin[Server administrator] --> Setup[/setup container/]
  Admin --> Dashboard[Web dashboard]
  Bot --> API[Authenticated API]
  Setup --> Data[(PostgreSQL)]
  Dashboard --> API
  API --> Data
  Bot --> Data
```

## Feature Map

```text
Gatekeeper
├── Community
│   ├── Welcome and verification
│   ├── Leave messages
│   ├── Birthdays
│   ├── Counting
│   └── Reaction roles
├── Economy
│   ├── Global bank and server wallets
│   ├── Mini-games and farming
│   ├── Cooking and consumable boosts
│   ├── Black market
│   └── Player shops
└── Administration
  ├── Unified Discord setup container
  ├── Web dashboard
  └── Authenticated guild API
```

## Discord Bot

### Unified Setup

Administrators can open one setup command:

```text
/setup
```

The command opens an interactive setup container with a system selector. Administrators can switch between systems without leaving the container or invoking separate setup commands.

Available systems include:

- Welcome messages
- Birthday messages
- Counting
- Reaction roles
- Economy
- Temporary voice channels

System configuration uses Discord buttons, channel selectors, role selectors, and modals where appropriate. Setup panels can be enabled or disabled per system. Enabling a system can post a one-time informational embed in an administrator-selected channel, with an optional note that identifies and mentions the administrator who created it. Disabling a system removes its setup panel and clears its enabled state and channel configuration; temporary voice setup is retained so active rooms can finish their cleanup.

Temporary voice channels can be configured from `/setup` or the guild dashboard. In `/setup`, administrators can create a dedicated category and trigger channel, or select an existing voice channel; existing-channel setup enables @everyone and bot access while preserving other role/member overwrites. Choose an optional room category and default capacity. Members who join the trigger are moved into a new room with a control panel in its chat. Room owners can edit its name and voice status, set capacity, control who may connect, delegate panel access, and kick or block members. Empty rooms are deleted automatically, and ownership transfers to the earliest-joined remaining member when the owner leaves. Administrator edits pause owner controls until an administrator restores access from the room panel.

The bot needs permission to manage channels, move members, and send messages in voice-channel chats for this feature.

### Welcome System

The welcome system provides a configurable onboarding experience for new members.

Features include:

- Configurable welcome channel
- Configurable avatar position:
  - Left
  - Middle
  - Right
- Custom welcome background image
- Default background fallback
- Custom welcome messages
- Multiple welcome messages with random selection
- Member avatar rendering
- Member number rendering
- Discord-style wave interaction
- Welcome image generation with the member name, server name, avatar, and configured channel links
- Welcome messages after verification

Welcome backgrounds are rendered into generated images. The renderer uses the configured background, avatar position, member avatar, and member number while retaining fallback behavior when a custom image cannot be loaded.

### Leave Messages

The bot can send a leave message when a member leaves a server if leave messaging is enabled and a leave channel is configured.

Leave handling includes:

- Member departure embed
- Member profile link
- Bot footer and timestamp
- Wave reaction
- Server statistics updates

### Verification Workflow

The bot supports a verification flow based on a configured reaction message and verified role.

The workflow can:

- Detect a configured verification reaction
- Assign the verified role
- Send a short onboarding message
- Direct the member toward community and roles channels
- Generate the verified member welcome image
- Update the moderation verification message
- Remove the verification record after completion
- Refresh configured member statistics

### Invite Tracking

Enable it from `/setup` → **Invite tracking**. Gatekeeper creates one permanent invite in the rules channel (or a channel you choose) that must be visible to `@everyone`, or to the unverified role when verification is set up.

- `/invite` gives each member a permanent short link (`<BASE_URL>/inv?code=…`) and shows who they have invited. `<BASE_URL>/inv?gid=<guildId>` is the server's own link.
- While enabled, every newly created invite is deleted, including those made by administrators, and the creator is pointed to their link. Existing invites are left alone.
- The link page shows the server and inviter. Visitors authorize with Discord (`identify` and `guilds.join`), are added to the server, and the inviter is credited. The token is revoked right away, and visitors can then erase their ID while the inviter keeps the credit.
- Only the random `code` names an inviter, so editing `uuid` has no effect. Each member counts once per server, for the first link they used.
- Bot owners can run `&forget-invite <userId>` to erase a member's invite data. A keyed hash of the ID is kept to stop rejoins counting again (changing `JWT_SECRET` breaks that match).
- Joins through a raw `discord.gg` URL are not credited. Server verification applies to everyone as usual.
- The bot needs **Manage Server**, **Manage Channels**, and **Create Invite**.

Apply the new database models with `npm run database:db-push`, and set `BASE_URL` to the public dashboard URL. The login reuses `DISCORD_REDIRECT_URI`.

### Birthday System

Birthdays are stored globally per user and subscribed to on a per-server basis.

Members can use:

```text
/birthday set
/birthday edit
/birthday delete
/birthday get
/birthday announcements action:<enable|disable>
```

Capabilities include:

- Set a birthday in `MM/DD` format
- Edit an existing birthday
- Delete a birthday
- Look up a birthday
- Subscribe to birthday announcements in a server
- Stop receiving birthday announcements in a server
- Notify a server when a birthday occurs
- Support administrator management of other members' birthdays
- Autocomplete birthday users for editing
- Birthday announcement channel configuration
- Birthday log channel configuration
- Birthday list and monthly birthday logging

When a member leaves a server, their subscription to that server is removed. Their global birthday is deleted only when they no longer share any guilds with the bot.

### Counting System

The counting system lets members maintain a shared count in a designated channel.

Administrators can configure:

- Counting channel
- Enabled or disabled state
- Current count
- Highest count
- Last user
- Last count
- Counting participants

The setup container displays the configured channel, current count, and highest count. Counting state is stored per guild.

### Reaction Roles

Reaction roles provide Discord messages that assign roles when members react.

Features include:

- Multi-role reaction panels
- Embed title and description
- Emoji-to-role mappings
- Custom emoji support
- Automatic reaction placement
- Role assignment on reaction add
- Role removal on reaction remove
- Non-managed role validation
- Server-specific panel identifiers
- Panel persistence in the database
- Dashboard management

Administrators can create panels from the setup container by selecting a channel and selecting multiple roles. The bot assigns numbered reactions automatically. A custom panel flow is also available for custom titles, descriptions, emojis, and mappings.

### Economy

The economy is split into global and server-specific values.

Each user has:

- One global bank balance
- One wallet per server
- A separate inventory per server

The economy supports:

- Passive wallet earnings from regular messages
- Server-specific wallets
- Global bank identity
- Per-server item inventories
- Configurable currency name
- Configurable bank name
- Optional currency image
- Optional bank image
- Black-market selling
- Player-to-player shops
- Timed farming
- Timed cooking
- Consumable boosts

#### Economy Games

Games are available through the `/game` command.

##### Heist

```text
/game heist
```

A risky wallet game with:

- Success and failure outcomes
- Wallet gains on success
- Wallet losses on failure
- Cooldowns
- Boosted odds and rewards when a meal boost is active

##### Scavenger Hunt

```text
/game scavenger-hunt
```

Finds items such as:

- Old Coin
- Ancient Map
- Polished Gem
- Mysterious Key

Found items are added to the server-specific inventory.

##### Fishing

```text
/game fishing
```

Finds items such as:

- Minnow
- Silver Trout
- Golden Koi
- Message in a Bottle

Fishing results are stored in inventory and can be sold or listed in the player shop.

#### Farming

Farming is a timed mini-game using the same inventory, selling, and shop systems.

##### Buy Seeds

```text
/game farm-buy-seed seed:<seed>
```

Available seeds include:

- Wheat Seed
- Carrot Seed
- Apple Seed

##### Plant Seeds

```text
/game farm-plant seed:<seed>
```

Each crop takes time to grow. A user has one active farm plot per server.

Current crop growth times:

- Wheat: 2 minutes
- Carrot: 3 minutes
- Apple: 5 minutes

##### Check Farming Status

```text
/game farm-status
```

Displays the active crop and cooking job timers.

##### Harvest Crops

```text
/game farm-harvest
```

Harvesting removes the completed farm plot and adds a random quantity of the crop to inventory.

#### Cooking and Recipes

```text
/game farm-craft recipe:<recipe>
```

Recipes consume inventory ingredients and start a timed cooking job.

Available recipes include:

- Bread
  - Requires wheat
  - 1 minute cooking time
- Vegetable Soup
  - Requires wheat and carrots
  - 2 minute cooking time
- Apple Pie
  - Requires wheat and apples
  - 3 minute cooking time

A user has one active cooking job per server. Finished meals remain in inventory until consumed, sold, or listed.

#### Consumable Boosts

Users can consume crafted recipes with:

```text
/consume recipe:<recipe>
```

Recipes provide temporary boosts across the economy games:

| Recipe | Boost | Duration |
| --- | ---: | ---: |
| Bread | 15% | 30 minutes |
| Vegetable Soup | 30% | 60 minutes |
| Apple Pie | 50% | 90 minutes |

Boost effects include:

- Higher heist success chance
- Larger heist rewards
- More scavenger-hunt items
- More fishing items
- Faster crop growth
- Larger harvests
- Faster cooking

Only one boost is active per user/server. Consuming another recipe replaces the current boost.

#### Black Market

Users can sell inventory items directly to the server's black market:

```text
/game sell item:<item> quantity:<amount>
```

Selling:

- Removes items from inventory
- Adds wallet coins
- Uses the item's configured server-specific value

#### Player Shops

Users can trade items with each other through server-specific listings.

Create a listing:

```text
/game shop-list item:<item> quantity:<amount> price-each:<coins>
```

Browse listings:

```text
/game shop
/game shop item:<item>
```

Buy a listing:

```text
/game shop-buy listing-id:<id>
```

Player shop purchases:

- Transfer wallet coins from buyer to seller
- Transfer listed items to the buyer
- Remove the completed listing
- Prevent sellers from listing more items than they own

#### Economy Item Administration

Administrators can manage each server's item catalog from Discord:

```text
/game item-add game:<game> item:<name> value:<coins>
/game item-edit item:<name> value:<coins>
/game item-remove item:<name>
/game item-list
```

Item definitions control:

- Item name
- Game pool
- Black-market value

Supported game pools include:

- Scavenger hunt
- Fishing
- Farming

### Application Emojis

The bot resolves custom emojis from the Discord application emoji collection instead of relying on fixed environment values.

Emoji resolution supports:

- Static application emojis
- Animated application emojis
- Name-based lookup
- Correct Discord emoji mention formatting

### Tally Form Submissions

`/tally` is the only Tally command. It takes your API key (the optional `apikey`
option, or a private form if you leave it empty), checks your plan, and opens a
private panel with one select menu per category: server forms, saved keys,
forms, submissions, insights, workspaces, team and webhooks. Pro and Business
actions appear only on a paid plan, webhooks appear only for bot owners
(`OWNER_IDS`), and deletions ask for confirmation. The
panel's key is held in memory for 15 minutes and is saved only if you choose to.

Administrators can track forms into any channel, manage every tracked form, and
set the default channel. They allow other members or roles to track forms under
`/setup` → **Tally forms**, choosing the extra channels each may use besides the
default. Those members manage only the forms they track.

To track a form, pick it under **Server forms**, then a channel and a key. Without
a saved key, each refresh asks for one. Users can save several named keys and set
who may use each without asking: only the owner, selected members, or everyone
with access to the channel. Other members can request a refresh; the key owner is
pinged in the form channel and must approve within ten minutes, admins included.
Deleting a saved key stops automatic polling for its forms.

**Submissions → List responses** shows a button for each response of a form the
server tracks. It links to the response's post, or, if that message is gone or
unreachable, posts it again in the form's channel and links to the new one.
Besides your own forms, it lists tracked forms whose channel you can see, using
the responses the server has stored. This also works without an API key: leave
the key prompt empty.

Admins, the form's tracker and members allowed on its saved key repost directly.
Anyone else with access to the channel sends an approval request there, which the
tracker or an admin has ten minutes to answer.

**Submissions → Search responses** searches a form's first 20 completed
responses by Discord user ID, email, name (questions with "name" in the title) or
any answer; leave every field empty to see them all. Results are private and are
fetched from Tally, then held in memory for two minutes. It is offered to holders
of the form's key, typed or saved on their profile, and to members approved on a
tracked form's saved key, who need no key of their own (anyone but the owner must
also see the form's channel). Being an admin is not enough. A Discord ID is only
found if the form collects it, for example in a `discord_id` hidden field.

New responses post almost immediately. Registering a form creates a webhook on
it in Tally, pointing to `<API_BASE_URL>/tally/webhook/<route-id>` and signed
with its own secret. The API verifies and queues the response, then notifies the
bot through Postgres. This requires the API to run, and `API_BASE_URL` to be a
public address (instant delivery is skipped for `localhost`). This also works for
one-time-key forms, because delivery needs no API key. Forms tracked earlier are
connected on their next refresh or scheduled check, or by tracking them again.
Removing a form deletes its webhook only when the person removing it owns the
linked saved key; otherwise delete it in Tally. After changing `API_BASE_URL`,
track each form again.

Saved keys are encrypted at rest with AES-256-GCM and are never shown again;
one-time keys are used only for the requested action and are not saved to the
profile, logged, or echoed back. Existing saved keys migrate automatically as
owner-only keys, preserving linked forms and their polling.
Apply the updated Prisma schema and generate the client before starting the new
bot. Deploy all bot instances together: migration moves existing encrypted keys
out of the legacy profile field, so older bot versions cannot use them afterward.

To create or retrieve a Tally API key:

1. Go to https://tally.so/settings.
2. Sign in.
3. Click **API keys** at the top.
4. Create a new API key.
5. Copy it before it disappears.

Configure `TALLY_ENCRYPTION_KEY` in the bot's server environment to enable
profile-saved keys. Generate a 32-byte key as 64 hexadecimal characters with
`openssl rand -hex 32`, and set the same value on every bot instance without
quotes. Keep this secret stable; changing it makes existing saved Tally keys
undecryptable. Without it, users can still enter one-time keys.
Only routes registered with a saved profile key are polled automatically,
without individual approval for each scheduled check;
one-time-key routes are checked when someone uses the refresh button.
The legacy server-wide `TALLY_API_KEY` setting is no longer used; remove it from
the deployment environment and rotate any previously exposed key.

#### Tally Pro and Business features

Keys on a paid Tally plan (read from `GET /users/me`) are asked whether to use
Pro features when saved, and again for each form. Change either choice later
in the `/tally` panel, under **My keys** or **Server forms**. Both must be on.

- **Unfinished responses** post to the form's channel marked *Unfinished*, and
  the same message updates as answers change or the response is completed.
  Enable **Partial submissions** in the form's Tally settings. Tally sends no
  webhook for these, so saved-key forms are checked about once a minute and
  one-time-key forms only on **Refresh**. Unfinished responses are followed for
  seven days.
- **Insights** shows per-question drop-off totals and visit, completion and
  audience figures for your own forms. **Shared form insights** (under **Server
  forms**) does the same for a tracked Pro form, and needs a saved key, access to
  the form's channel, and permission to use that key.
- **Workspaces** and **Team** manage workspaces, folders, members and invites
  with your own key only.

#### `@gatekeeper/tally-api`

[`packages/tally`](packages/tally) does all Tally work, including reading and
writing its database tables. It has no Discord dependencies, so any workspace can
use it. The bot's only Tally utility,
[`tally.ts`](apps/bot/src/Structures/utils/tally.ts), builds the Discord
messages, buttons and modals.

- `src/services/` holds the stored data and workflows: keys, forms, delivery,
  webhooks, approvals, Pro features and changelog alerts. To post responses,
  pass `startTallyWorker` a `TallyDelivery` that sends them.
- `src/requests/<area>/` holds one typed function per Tally endpoint. These take
  the API key as an argument.
- `src/types.ts` holds the types, with a quick reference at the top.
- `src/responses.ts` holds every API response written out in full, such as
  `TallySubmissionDetail`. `types.ts` re-exports it.
- `src/helpers/` holds answer formatting, signature checks, key encryption and
  report formatting.
- `src/openapi.ts` is generated with `openapi-typescript` from
  https://developers.tally.so/api-reference/openapi.json. `npm run tally:types`
  regenerates it and `responses.ts`.

```ts
import { getForm, getSavedTallyApiKey } from "@gatekeeper/tally-api";

const apiKey = await getSavedTallyApiKey(credentialId);
if (apiKey) await getForm(apiKey, formId);
```

Importing the package loads `@gatekeeper/config` and `@gatekeeper/database`, so
it needs the project's environment settings.

#### Staying current with Tally

Set `TALLY_UPDATES_USER_ID` to one Discord user ID. The bot checks Tally's
changelog feed hourly and DMs that user new or edited entries. Leave it unset to
turn this off.

The **Update Tally API types** workflow runs daily. When the spec changes it
regenerates the types, type-checks the bot and opens a pull request. Enable
*Settings → Actions → General → Allow GitHub Actions to create and approve pull
requests* for it to work. Run `npm run tally:types` to regenerate locally.

### Premium and YouTube Upload Alerts

Users can configure one YouTube upload alert in one server with:

```text
/youtube-alert setup youtube_channel:<UC ID, channel URL, or @handle> destination:<text channel>
/youtube-alert status
/youtube-alert message template:<notification template>
/youtube-alert remove
```

The bot polls each configured channel's YouTube uploads playlist with the
YouTube Data API v3 every five minutes and posts new videos to the selected
channel. Set `YOUTUBE_API_KEY` in the server environment and enable YouTube Data
API v3 for its Google Cloud project. The integration uses `channels.list` to
find the uploads playlist and `playlistItems.list` to poll it; it does not use
the more quota-intensive search endpoint. These calls use YouTube's free daily
quota rather than per-request billing: with five-minute polling, a unique
monitored channel uses about 288 quota units per day, plus a one-time uploads
playlist lookup per bot process. Restrict the API key to YouTube Data API v3 and
keep it in the server environment. The setup command requires premium; removing
or checking a setup does not. Setup accepts a channel ID, a
`youtube.com/channel/...` URL, a `youtube.com/@handle` URL, a legacy
`youtube.com/user/...` URL, or a bare `@handle`; it resolves and verifies the
channel before saving. Customize the announcement with
`/youtube-alert message`; setup also opens an optional message editor, where
leaving the field blank keeps the default. Use `{video_title}` and
`{video_link}` as placeholders. Before posting, it checks the channel's message
history for the video link, regardless of who posted it. The bot needs view,
read-history, and send-message permissions in the destination channel. A user
must remove an existing setup before
configuring alerts in another server. Bot owners listed in `OWNER_IDS` bypass
the premium check.

Server administrators can also create or edit their own alert setup from the
YouTube Upload Alerts page in the dashboard. The notification template supports
`{video_title}` and `{video_link}` placeholders, and the dashboard previews the
rendered message before saving. Mentions in custom messages are not allowed to
ping members.

The dashboard labels YouTube upload alerts and per-server bot profiles as
premium features. Without premium access, their settings are read-only and the
dashboard links to the app's Discord store. Refresh the dashboard after
subscribing; the dashboard's Stripe button is a disabled placeholder.

Premium access supports personal subscriptions and guild subscriptions.
Personal subscriptions grant access to the subscribing user; guild subscriptions
grant access to all members in that server. A user's YouTube alert setup is
still limited to one server. `/premium status` checks access in the current
server and `/premium subscribe provider:<Discord|Stripe>` starts a subscription.
Discord subscriptions use the recurring subscription SKUs fetched from the
Discord application. Premium-required responses also include Discord purchase
buttons when subscription SKUs are available; the message still offers
`/premium subscribe` for Stripe or when Discord SKUs cannot be loaded.
Stripe uses a recurring $0.50 USD
Payment Link, configured as `STRIPE_PAYMENT_LINK_URL`, and the matching
`STRIPE_PREMIUM_PRICE_ID`. Configure `STRIPE_SECRET_KEY` and
`STRIPE_WEBHOOK_SECRET` as well, then register
`https://<api-host>/api/premium/stripe/webhook` in Stripe for
`checkout.session.completed`, `customer.subscription.updated`, and
`customer.subscription.deleted`. Stripe checkout links include the Discord
user reference used to grant and revoke premium access.

Stripe configuration values are optional for startup; Stripe subscriptions
report as unavailable until configured. YouTube Data API key configuration is
also optional for startup, but YouTube alert setup and polling require it. Apply
the database schema and regenerate the Prisma client after deploying the feature:

```sh
npm run database:generate
npm run database:db-push
```

### Bot Profile Customization (Premium)

Server administrators can give the bot a different nickname, avatar, banner,
and about me ("bio") in their own server without changing it anywhere else.
This uses Discord's per-server member profile for bots; a bot's username
itself is global and cannot differ per server, so the nickname is the
per-server equivalent of a "username" shown in member lists, mentions, and
chat.

```text
/bot-profile view
/bot-profile set nickname:<name> avatar_url:<image URL> banner_url:<image URL> bio:<about me>
/bot-profile reset field:<all|nickname|avatar|banner|bio>
```

`set` only requires permission to supply the fields you want to change; any
omitted field keeps its current value. `reset` clears one field (or
everything, the default) back to the bot's global default. Changing the
nickname requires the bot to have the Change Nickname permission in that
server; avatar, banner, and bio do not need an extra permission. Avatar and
banner must be direct `http(s)://` image URLs. Nicknames are limited to 32
characters and the about me text to 190 characters, matching Discord's own
limits. Both commands require the Manage Server permission and an active
premium subscription (checked the same way as YouTube upload alerts); bot
owners listed in `OWNER_IDS` bypass the premium check.

Administrators can manage the same settings from the Bot Profile page in the
dashboard, including a live preview of the nickname, avatar, banner, and about
me before saving, and a one-click reset back to the bot's defaults.

### Live Status

`/live status` keeps one status message per server. It refreshes automatically
every 5 minutes, and the **Refresh Status** button restarts that timer. Running the
command again updates the existing message and links to it; a new one is posted
only if the old one is no longer available. Like sticky messages, it is reposted
after 5 member messages in its channel. Deleting the status message stops both the
refreshing and reposting until `/live status` is run again.

### Statistics and Channel Counters

The bot tracks server statistics separately from guild configuration.

Tracked statistics include:

- User count
- Bot count
- Total member count
- Configured statistic channels

The bot updates statistics when members join, leave, verify, and when scheduled channel updates run.

### Persistent Server Data

The database stores server-specific state for:

- Guild configuration
- Server statistics
- Welcome settings
- Birthday settings and subscriptions
- Counting state
- Reaction-role panels
- Economy settings
- Economy item definitions
- Economy inventories
- Economy wallets
- Farming plots
- Cooking jobs
- Active boosts
- Player shop listings
- Verification records
- Task messages

## Dashboard

The web dashboard lets administrators manage guild systems through a Discord-inspired interface.

### Guild Navigation

Guild management pages include a hamburger navigation menu with:

- Back to servers
- Back to systems

The menu is available while configuring a guild or a specific guild system.

### Dashboard Systems

Available dashboard systems include:

- Welcome
- Birthdays
- Community channels
- Counting
- Reaction roles
- Economy

### Welcome Dashboard

Administrators can configure:

- Welcome channel
- Avatar position
- Custom background URL
- Custom welcome messages
- Multiple randomized welcome messages

The dashboard includes a Discord-style preview showing:

- Gatekeeper's message
- Greeting text
- Welcome image
- Member avatar
- Member number
- Wave button
- Linked introduction and roles channels

### Birthday Dashboard

Administrators can configure:

- Birthday announcement channel
- Birthday log channel
- Birthday enabled state

### Counting Dashboard

Administrators can configure:

- Counting channel
- Counting enabled state

### Reaction Roles Dashboard

Administrators can:

- Select a text channel
- Create multi-role reaction embeds
- Choose emoji and role mappings
- Preview the Discord-style message
- View posted panels
- Delete posted panels

### Economy Dashboard

Administrators can customize:

- Currency name
- Bank name
- Currency image URL
- Bank image URL

They can also manage the server item catalog:

- Add items
- Assign items to Scavenger Hunt, Fishing, or Farming
- Edit item values
- Change an item's game pool
- Remove items

Dashboard economy item changes are shared with Discord game commands.

## API

The API provides authenticated guild management and system data services.

Capabilities include:

- Discord OAuth authentication
- Guild authorization checks
- Administrator permission checks
- Bot presence checks
- Guild settings reads and updates
- Reaction-role CRUD operations
- Economy item catalog CRUD operations
- Server channel and role loading
- Bot health checks
- Database health checks
- Discord API health checks

All guild administration routes verify that the authenticated user has administrator access to the guild and that the bot is present before allowing management operations.

## Data Ownership and Scope

The project separates global and guild-specific data intentionally.

Global per-user data:

- User identity
- Bank balance
- Birthday record

Guild-scoped data:

- Wallet balance
- Inventory
- Farm plot
- Cooking job
- Active boost
- Player shop listings
- Item definitions
- System settings
- Reaction-role panels
- Birthday subscriptions
- Counting state

This allows the same Discord user to maintain a global bank and birthday while having independent wallets, inventories, games, and marketplace activity in each server.
