# Meta App Review: permissions to request

Checked against Meta's developer docs in December 2026. Meta renames things often, so treat
the **App Review → Permissions and features** screen in your app dashboard as the final word.

## Do you need App Review at all?

| Platform | Messaging only your own business | Serving other businesses (agency / SaaS) |
|----------|----------------------------------|------------------------------------------|
| **WhatsApp** | **No.** A "direct developer" using the Cloud API for its own WABA doesn't need App Review or Advanced Access. Use a System User token. | Yes: Advanced Access as a Tech Provider. |
| **Messenger** | **Usually yes.** Standard Access only covers people with a *role* on your app or Page. To receive and answer messages from the public, request **Advanced Access** for the permissions below. | Yes |
| **Instagram** | **Usually yes**, for the same reason as Messenger: webhooks for people without a role on your app need App Review. | Yes |

Meta's docs now say Messenger may not need review for "your own Page". To check whether that
applies to you: publish the app (Live mode) and message the Page from an account with **no**
role on the app or the business. If that message shows up in the inbox, Standard Access is
enough. If it doesn't, submit for review.

**Before you submit, every case needs:**

- **Business Verification** of the business portfolio that owns the app (Business Settings → Security Center).
- **App type "Business",** with the app published (Live). Webhooks aren't delivered to unpublished apps.
- **Dashboard details:**
  - a public **Privacy Policy URL**, which must mention message contents, names and profile pictures, how long you keep them, and that they're shared with no one
  - **Data deletion instructions** (a URL or callback)
  - an app icon (1024×1024), a category and a contact email
- **A test account the reviewers can log in with,** created as an agent on the panel's **Team** page.

## Permissions by platform

Request only what's listed. Reviewers reject permissions the screencast doesn't show being used.

### Messenger (Facebook Page)

| Permission / feature | Why this app needs it | Used by |
|---|---|---|
| `pages_messaging` | Receive and send Messenger messages for the Page | `messengerService.sendText` / `sendAttachmentFile`, customer name and photo (`getProfile`), `message*` webhooks |
| `pages_manage_metadata` | Subscribe the Page to webhooks | "Verify & subscribe" → `POST /{page-id}/subscribed_apps` |
| `pages_show_list` | List the Pages you manage, to get a Page access token | Getting the token (Graph Explorer / `me/accounts`) |
| `pages_read_engagement` | Read basic Page info (name), which the dashboard often requires alongside `pages_manage_metadata` | Channel verify → `GET /{page-id}?fields=id,name` |
| `business_management` | **Dependency** when the Page belongs to a business portfolio. Mention it in the submission notes | — |
| **Human Agent** (feature) | Agents may reply up to **7 days** after the customer's last message, using the `HUMAN_AGENT` tag | Only if `META_HUMAN_AGENT_TAG=true` |

Webhook fields the app subscribes to: `messages`, `message_deliveries`, `message_reads`,
`message_reactions`, `message_echoes`, `messaging_postbacks`.

### Instagram Direct

Pick the setup that matches how you connected the account. The panel supports both.

**A. Instagram API with Facebook Login.** This is the default: a Page token on `graph.facebook.com`.

| Permission | Why |
|---|---|
| `instagram_basic` | Read the professional account's ID and username |
| `instagram_manage_messages` | Receive and send Instagram DMs |
| `pages_manage_metadata` | Subscribe the linked Page to `messages` webhooks |
| `pages_show_list` | Get the linked Page's token |
| `business_management` | Dependency (as for Messenger); mention it in the notes |

**B. Instagram API with Instagram Login.** Uses an Instagram user token, `graph_host = https://graph.instagram.com`, and `META_INSTAGRAM_APP_SECRET`.

| Permission | Why |
|---|---|
| `instagram_business_basic` | Account ID and username |
| `instagram_business_manage_messages` | Receive and send DMs, subscribe webhooks |

Webhook fields the app subscribes to: `messages`, `messaging_seen`, `message_reactions`.
Request the **Human Agent** feature here too if you enable the 7-day tag.

### WhatsApp (Cloud API)

| Permission | Why | Review needed? |
|---|---|---|
| `whatsapp_business_messaging` | Send and receive messages and media, mark as read | Only as a Tech Provider |
| `whatsapp_business_management` | List approved **templates**, subscribe the WABA to webhooks | Only as a Tech Provider |
| `business_management` | Access WABAs owned by *client* businesses | Only as a Tech Provider |

Webhook field: `messages`, which also carries delivery and read statuses.

For your own business, also do the following, even though none of it is App Review:

- Create a **System User** (Business Settings → Users → System users) and assign it the app and the WABA.
- Generate a **permanent token** with the two `whatsapp_*` permissions. The 24-hour token from the dashboard is for testing only.
- Add a payment method to the WABA.
- Get the phone number's **display name** approved.
- Business Verification raises the messaging limit above the starting tier.

## What the screencasts should show

Record one video per permission, or one per platform with chapters. English UI with captions
helps. Use a **customer account that has no role on the app.**

**`pages_messaging` / `instagram_manage_messages` / `instagram_business_manage_messages`**

1. Log in to `https://inbox.example.com`.
2. On a phone, send a message to the Page or Instagram account from a customer account.
3. It appears live in the inbox.
4. An agent opens it and replies, once with text and once with an image.
5. The reply arrives on the phone.
6. Show the status ticks changing to delivered and then read.

**`pages_manage_metadata`**

1. Go to **Channels** and connect the Page (or open it), then click **Verify & subscribe**.
2. Show the success message.
3. Show that a new message now arrives through the webhook.

**`pages_show_list` / `instagram_basic` / `pages_read_engagement`**

- Show where the Page or account is selected, or how its token and ID were obtained, and that its name appears on the Channels page.

**Human Agent**

1. Open a conversation whose last customer message is more than 24 hours old.
2. Show the panel's window banner.
3. Have a human agent type a reply by hand and send it.
4. Explain in the notes that it's only used for human-written support replies after 24 hours, never for automation or promotions.

## Text for the "How will your app use this permission?" fields

> **pages_messaging / instagram_manage_messages:** Our support team uses an internal web
> inbox to answer customer messages sent to our Facebook Page and Instagram account. The app
> receives incoming messages through webhooks and lets a logged-in human agent reply from the
> inbox. Messages are sent only in reply to a customer who contacted us, within the standard
> messaging window. No automated or promotional messages are sent.

> **pages_manage_metadata:** Used once per Page, when an administrator connects it in our
> inbox, to subscribe the Page to message webhooks (messages, deliveries, reads, reactions,
> echoes, postbacks) so customer messages reach the inbox in real time.

> **Human Agent:** Lets our human support agents reply to a customer's question up to 7 days
> after their last message when the issue could not be resolved within 24 hours (for example
> waiting on a refund or a delivery update). Replies are always written by a person.

## After approval

1. Confirm that each approved permission shows **Advanced Access** under App Review → Permissions and features.
2. Make sure the app is **Live**.
3. Reconnect each channel (or click **Verify & subscribe**) with a token generated *after* approval.
4. Set `META_HUMAN_AGENT_TAG=true` only once Human Agent is approved, then run `pm2 reload social-inbox-api`.

## Sources

- [Permissions reference](https://developers.facebook.com/docs/permissions)
- [Messenger Platform overview](https://developers.facebook.com/documentation/business-messaging/messenger-platform/overview)
- [Messenger use case setup](https://developers.facebook.com/documentation/development/create-an-app/messenger-use-case.md)
- [Messenger Conversations API](https://developers.facebook.com/documentation/business-messaging/messenger-platform/conversations)
- [Instagram use case setup](https://developers.facebook.com/documentation/development/create-an-app/instagram-use-case.md)
- [Instagram Messaging webhooks](https://developers.facebook.com/documentation/business-messaging/instagram-messaging/webhooks)
- [Instagram Platform changelog](https://developers.facebook.com/documentation/instagram-platform/changelog/)
- [WhatsApp app review](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/app-review)
- [WhatsApp changelog](https://developers.facebook.com/documentation/business-messaging/whatsapp/changelog)
- [WhatsApp: become a Tech Provider](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/get-started-for-tech-providers)
