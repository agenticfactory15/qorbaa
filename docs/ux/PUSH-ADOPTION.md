# Bringing members to turn on notifications (D-131)

Notifications are how a member hears that a relative replied, joined, fell ill, challenged him or needs help. The inbox always receives everything. The push only says «لديك إشعار جديد». This page lists every place that invites him to turn notifications on, and the rules that keep those invitations from nagging.

## 1. Where this device stands (`apps/web/src/notifications/push.ts`, `pushState`)

| State | Meaning | What the member is shown |
|---|---|---|
| `server_off` | Qurba has no push keys | Nothing (the inbox still works) |
| `in_app` | Opened inside WhatsApp or another app's browser | How to open the link in the browser |
| `ios_install` | iPhone in Safari: push works only from Qurba on the home screen | The four steps to add it, then turn notifications on |
| `unsupported` | No Web Push in this browser | A suggestion to use another browser |
| `denied` | Blocked before | The way back through the phone's or browser's settings (iPhone, Android, computer) |
| `off` | One tap turns it on | «فعّل التنبيهات» |
| `on` | On for this device | «أرسل تنبيهًا تجريبيًا» |

The browser's own permission question is asked only after the member taps «فعّل التنبيهات», never when a page loads. A refusal there is final in most browsers.

## 2. Where the invitation appears

| Place | When | Wording |
|---|---|---|
| After an action, as a sheet (`askPush`) | Publishing a post | «نُخبرك حين يعلّق أقاربك على ما نشرت» |
| | Sending an invitation by WhatsApp (one person or many) | «نُخبرك حين ينضم …» |
| | Sending a game challenge | «نُخبرك حين يلعب قريبك التحدي» |
| | Posting a need, or asking the fund for help | «نُخبرك حين يعرض قريب مساعدته» / «… حين يتغيّر حال طلبك» |
| | Sending a message | «نُخبرك حين يصلك الرد» |
| | Proposing a gathering (shown on its page) | «نُخبرك حين يردّ أقاربك على دعوتك» |
| | At the end of the first-visit tour | «آخر خطوة: لا يفوتك شيء من عائلتك» |
| | Home page, when notices waited unseen | «لديك ٣ إشعارات لم تعرف بها حين وصل» |
| «يحتاجك» on the home page | Until push is on for this device | «فعّل التنبيهات لتعرف أخبار عائلتك أول بأول», listed right after «احفظ دخولك» |
| The inbox | While this device can be helped | A card at the top: «اعرف الجديد حين يصل، لا حين تفتح قُربى» |
| «حسابي» | Same | A card: «التنبيهات غير مفعّلة على هذا الجهاز» |
| «التنبيهات» | Always | Where this device stands, what he gains, the way from his state, and a test notification |

## 3. Rules that keep it from nagging

- The sheet appears at most once a day.
- After each «لاحقًا» it waits longer before asking again: 1 day, then 3, 7, 14 and 30 days.
- The waiting periods are kept on the device, because permission is per device.
- Once notifications are on, the sheet never appears again.
- The sheet appears only where it can help: in the `off` state (one tap) or the `ios_install` state (the steps).
- The cards and the «يحتاجك» line are quiet and stay until push is on.
- Every invitation says what the notification contains (no names or details) and that there is at most one every ten minutes.

## 4. Keeping it on

- On each app start, a device that has already allowed notifications re-registers its subscription. This covers a reinstalled browser or a renewed subscription, and nothing is asked.
- The service worker re-registers on `pushsubscriptionchange`.
- On the installed app, a push puts a dot on the icon, with no number. Opening the inbox clears it.

## 5. Measuring it (super admin)

`/admin` → «التنبيهات» (`GET /api/admin/push`) shows counts only, with no names:
- members who can be reached by push;
- how many of them installed Qurba on the home screen;
- pushes sent in the last seven days;
- notices that reached no device because push was off.

## 6. Not done

- Real-device checks on iPhone (home-screen app) and Android are still to do by hand.
- A share of members per family is not shown, so that a small family cannot be identified.
