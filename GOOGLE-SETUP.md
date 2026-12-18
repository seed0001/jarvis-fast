# Jarvis + Google: your whole account, one sign-in

**Status 2026-12-17: done.**
- **Signed in:** your Google account, with every permission given (one consent covers everything).
- **Cloud project:** "jarvis", Desktop client "Jarvis".
- **APIs:** the sign-in itself turned 14 Google APIs on in that project.
- **Published:** the app was set to **In production** on 2026-12-16, with the privacy page at www.aievolution.club/privacy, so the sign-in doesn't run out after 7 days. Google still shows its "hasn't verified this app" warning at sign-in.
- **Unused project:** an extra empty project, "Jarvis Mail", was made by mistake and isn't used.

How it works:
- One sign-in token (`data/gmail/token.json`, client file `data/gmail/client.json`) covers every service. Your password never touches him.
- `src/gmail.js` holds the sign-in and the `email` tool. `src/google.js` is the `google` tool, for everything else.
- On 2026-12-16 the first sign-in asked Google for Gmail only. That was the mistake fixed on 2026-12-17.

## What he can do
- **Gmail** (email tool):
  - read your inbox, search, read threads, labels, drafts, save attachments;
  - label, archive, mark read or unread, star, trash;
  - send, reply, forward.
- **Calendar:**
  - list calendars and events;
  - add, change and cancel events, including invites, repeats, reminders and Meet links;
  - quick add in plain words;
  - see free and busy times.
- **Drive** (every file):
  - search and see recent files;
  - read Docs, Sheets, Slides and Forms as text;
  - download any file, with Google files exported to pdf, docx, xlsx, pptx or csv;
  - upload from this PC, with an option to convert to Google format;
  - make folders, move, rename, copy, share and unshare, trash and untrash;
  - see storage use.
- **Docs:** make, read, add to the end, find and replace.
- **Sheets:** make, read a range or every tab, write, add rows, add tabs.
- **Slides:** make, read, add slides, find and replace.
- **Contacts:**
  - list, search, read, add, change, delete;
  - search also covers "other contacts", the people you've emailed.
- **Tasks:** lists, tasks, add, change, finish, delete, new lists.
- **YouTube:**
  - search, video details;
  - your channel, playlists, subscriptions, liked videos;
  - make playlists, add to and remove from them;
  - like, subscribe, comment.
- **Forms:** read, see responses, make, add questions.
- **Photos:** you pick photos in Google's picker, and he saves them to `Downloads\google\photos`.
- **Blogger:** your blogs, posts, publish or keep drafts.
- **Google Cloud:** your projects.
- **Any other Google API** (`request`): any call with your sign-in, such as Meet, Search Console, Analytics or Cloud services.

**Google's own limits:**
- Since 2025-03-31 no outside app can read your whole Photos library, so he can only get the photos you pick.
- Keep has no API for personal accounts.

## The gate
- **Reading:** runs at once.
- **Making and changing things:** asks, like any change.
- **Always ask** (each new person or target asks again):
  - deleting or trashing;
  - sharing;
  - calendar invites (Google emails those people);
  - public YouTube comments and blog posts;
  - raw requests that change things.
- **Email:** sending asks you first, per set of recipients.
- **Guests** can't use email or google.

## Checks
`node scripts/check-google.mjs` runs reads only. On 2026-12-17, **22 of 22 passed** against your real account: Gmail, Calendar (calendars, events, free/busy), Drive (storage, recent), a Doc, a Sheet, a Slides file and a Form read, Contacts (list and search), Tasks, YouTube (channel, playlists, subscriptions, liked), Blogger, Cloud projects, and a raw request.

**Not run yet:** anything that makes or changes something (nothing was written to your account), and the Photos picker.

## If the sign-in runs out or a service is refused
Double-click **google-signin.bat** in this folder:
- Pick your account.
- At "Google hasn't verified this app", click **Advanced**, then **Go to Jarvis (unsafe)**. It's your own app.
- Tick every box and click Allow.

It turns the APIs on by itself, and Jarvis picks it up without a restart.
