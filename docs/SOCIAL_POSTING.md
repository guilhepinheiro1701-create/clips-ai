# Social posting: setup guide

ClipForge posts rendered clips to **YouTube Shorts**, **TikTok** and
**Instagram Reels** with the platforms' official APIs, through developer apps
you create once under your own accounts. No third-party posting service is
involved.

- **Where:** Settings > Social posting (apps and accounts), and the **Postar**
  page (post now or schedule, history). Claude can post too, over MCP:
  `list_social_accounts`, `post_clip`, `get_post_status`.
- **Nothing is exposed to the internet.** Videos are uploaded *from*
  ClipForge to the platforms; no platform ever downloads from it.
- **Connecting without a public URL.** Each app uses a loopback redirect
  URI, such as `http://127.0.0.1:8085/clipforge/oauth`, that nothing answers.
  After you approve access, the browser lands on that address and shows a
  "can't connect" page. That is expected: copy the whole address from the
  browser bar and paste it into ClipForge (**Finish**). The code in it is
  exchanged for tokens on the server.
- **Secrets stay on the server.** Client secrets and tokens are stored
  encrypted with AES-256-GCM, with a key derived from `AUTH_SECRET`. They are
  never sent back to the browser and never logged. If `AUTH_SECRET` changes,
  type the secrets again and reconnect the accounts.
- **One post per platform.** A video is posted at most once on each
  platform, which is the championship rule. ClipForge refuses a second post
  of the same clip, or of a file with the same bytes, on a platform where it
  is already published, queued or processing. A failed or cancelled post
  does not count.

The redirect URI in each platform's console must match, character for
character, the one shown in Settings. You can change it there; the defaults
are below.

---

## 1. YouTube (Google Cloud)

1. Open <https://console.cloud.google.com/>, create a project (for example,
   "ClipForge").
2. **APIs & Services > Library:** enable **YouTube Data API v3**.
3. **OAuth consent screen:**
   - User type: External.
   - Fill in the app name and your email.
   - Scopes: `.../auth/youtube.upload` and `.../auth/youtube.readonly`.
   - Add your Google account as a test user.
   - Then click **Publish app** ("In production"). In "Testing", Google
     expires the connection after 7 days. An unverified app in production
     still works for you: Google shows a "Google hasn't verified this app"
     warning, so click Advanced > Continue.
4. **Credentials > Create credentials > OAuth client ID**, application type
   **Desktop app**. Desktop clients accept any loopback redirect without
   registering it.
5. In ClipForge, Settings > Social posting > YouTube Shorts:
   - Paste the **Client ID** and **Client secret**.
   - Keep the redirect `http://127.0.0.1:8085/clipforge/oauth`.
   - Save the app, then **Connect account**. Pick the Google account that
     owns the channel (@gr7.cortes).

**Limits to know**
- **Uploads stay private until Google audits the project.** Videos uploaded
  through the API from an unverified Cloud project (created after July 2020)
  are locked to **Private**, whatever you pick. Until then, make them public
  by hand in YouTube Studio, or apply for the audit: "YouTube API Services -
  Audit and Quota Extension" form.
- **Quota:** 10,000 units a day per project. One upload costs about 1,600
  units, so about 6 uploads a day. The same form asks for more.
- **Shorts:** YouTube classifies a vertical video of up to 3 minutes as a
  Short by itself. ClipForge refuses longer clips for YouTube.

## 2. TikTok (TikTok for Developers)

1. Open <https://developers.tiktok.com/>, sign in, and create an app.
   - Platform: **Desktop**. Desktop apps may use `http://localhost:<port>`
     redirects; web apps need HTTPS on a public domain.
2. Add the products **Login Kit** and **Content Posting API**. In Content
   Posting, turn on **Direct Post**.
3. Scopes: `user.info.basic`, `video.publish`.
4. Login Kit > Redirect URI: `http://localhost:8085/clipforge/oauth`.
5. Add your TikTok account (@gr7.cortes) as a **target user / sandbox user**
   while the app is in development.
6. In ClipForge, Settings > Social posting > TikTok:
   - Paste the **Client key** and **Client secret**.
   - Save the app, then **Connect account**.

**Limits to know**
- **Private posts until TikTok audits the app.** An app TikTok has not
  audited can post only **SELF_ONLY** (only you can see the post). At most 5
  users can post through it in 24 hours. After the audit, public posting
  opens up. The audit asks for a demo video of the posting flow, which the
  Postar page is built for:
  - it shows the creator's name;
  - it reads the allowed privacy levels from `creator_info`;
  - it has no default privacy;
  - it honours disabled comments, duets and stitches.
- Access tokens last 24 h. ClipForge refreshes them by itself; the refresh
  token lasts a year.

## 3. Instagram (Meta for Developers)

Needs an Instagram **Business** or **Creator** account linked to a
**Facebook Page**. In the Instagram app: Settings > Account type and tools.
Link the Page in Meta Business Suite or in the Page's settings.

1. Open <https://developers.facebook.com/apps>, **Create app**, type
   **Business**.
2. Add the product **Facebook Login for Business**.
   - Under Settings, add the Valid OAuth Redirect URI
     `http://localhost:8085/clipforge/oauth`.
   - Meta accepts `localhost` redirects while the app is in **development
     mode**.
3. Add the **Instagram Graph API** product. ClipForge asks for these
   permissions:
   - `instagram_basic`
   - `instagram_content_publish`
   - `pages_show_list`
   - `pages_read_engagement`
   - `business_management`
4. Keep the app in **development mode**. It works with no App Review for
   people who have a role on the app, and you, as its admin, do. Your
   Facebook user must be able to manage the Page linked to @gr7.cortes.
5. App settings > Basic: copy the **App ID** and **App secret** into
   ClipForge, Settings > Social posting > Instagram Reels. Save, then
   **Connect account**. When Facebook asks, pick the Page that is linked to
   the Instagram account.

**How the upload works:** ClipForge creates a Reels container with
`upload_type=resumable` and sends the file to `rupload.facebook.com`. Meta
never has to fetch the video from your server. It then waits for the
container to be ready and publishes it. Resumable uploads exist only for
Facebook Login apps, which is why the "Instagram Login" product is not used.

**Tokens:** long-lived, about 60 days. ClipForge extends them by itself in
their last week, while it is running. If one expires, connect the account
again.

---

## Reading the numbers (optional)

Posting needs none of this. To let ClipForge, and Claude over MCP, read how
the videos did, each app needs a few more permissions. Add them first, then
press **Liberar métricas** next to the account in Settings and approve again.

| Platform | Add in the developer console | Opens |
| --- | --- | --- |
| YouTube | Enable **YouTube Analytics API** in the same Google Cloud project. Scopes `yt-analytics.readonly` and `yt-analytics-monetary.readonly` | watch time, retention curve, traffic sources, search terms, countries, age and gender, subscribers won, revenue |
| TikTok | Scopes `video.list` and `user.info.stats` | views, likes, comments and shares per video; followers |
| Instagram | `instagram_manage_insights`, `instagram_manage_comments` | views, reach, watch time, skip rate, shares, saves, audience; comment text |
| Facebook | `read_insights`, `pages_read_user_content` | plays, watch time, retention, reactions, followers won; comment text |

- TikTok and Meta refuse the whole sign-in when the app lacks a permission it
  asks for. So **Connect** asks only for posting, until **Liberar métricas**
  has worked once for that platform.
- Without them the public totals still come: YouTube views, likes and
  comments, Instagram likes and comments.
- What no app can read: TikTok's retention, saves, reach and comments, and
  Instagram's retention curve.
- YouTube comments may be refused: Google documents them under a permission
  that can also delete videos, which ClipForge does not ask for.

---

## Running posts

- **Post now** queues the post at once. **Schedule** keeps it until the time
  you set. A ticker inside the web server checks every 30 seconds, uploads
  due posts one at a time, and follows posts that TikTok or Instagram are
  still processing.
- **Statuses:**
  - `scheduled`: queued.
  - `posting`: uploading.
  - `processing`: the platform is processing the video.
  - `published`: live, with its link.
  - `failed`: the error is shown.
  - `cancelled`.
- **Restarts:** if ClipForge restarts during an upload, the post is marked
  failed instead of being sent again, because the platform may already have
  the video. Check the platform, then use **Retry**.
- **Rejected login:** when a platform stops accepting an account's login,
  the account shows "connect the account again" in Settings.

## Revisão (review before posting)

Edited clips reach you through the **Revisão** tab, not straight to the
platforms:

1. **Claude submits a clip.** Over MCP, Claude edits a clip and calls
   `submit_for_review`, with the title, description and hashtags it proposes
   for each platform.
2. **You review it.** You play the latest render and change the text per
   platform. For TikTok you also choose who can see the post.
3. **You flag problems.** Write a note on an editing problem, either at the
   video's current time (for example "o rosto sai do quadro") or about the
   whole clip. Then click **Pedir correção**.
4. **Claude fixes it.** Claude finds your notes with `list_review_items` and
   fixes the clip with these tools:
   - `update_clip` to re-cut it;
   - `reframe_clip` to change the framing;
   - `get_clip_captions` and `edit_clip_captions` for the captions;
   - `render_clip` to render it again.

   Claude then marks the notes done with `resolve_review_notes`. The clip
   comes back to you with the new render and a note on what changed.
5. **You post it.** Use **Postar** on one platform, or **Postar em todas**
   for every connected platform that does not have the clip yet. Each
   platform shows its own status and link.

Posting is your approval. Claude never posts on its own: `post_clip` is
only for when you tell Claude in chat to post a clip.

## Where it runs

Everything happens on the Umbrel, so your PC can be off:
- uploads;
- scheduled posts;
- token refresh;
- following posts the platforms are still processing.

The browser is needed only once per account, to sign in and approve access.

## What still needs you

| Platform | One-time setup | To post publicly |
|---|---|---|
| YouTube | Cloud project, Desktop OAuth client, consent screen in production | Google API audit (uploads are private until then); quota extension for more than about 6 uploads a day |
| TikTok | Desktop app with Login Kit + Content Posting (Direct Post), your account as a target user | TikTok app audit (SELF_ONLY until then) |
| Instagram | Business app with Facebook Login for Business, IG Business/Creator account linked to a Page | Nothing for your own account in development mode |
