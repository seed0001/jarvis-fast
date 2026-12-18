# OpenSteward + Google: your whole account, one sign-in

**Setting it up:** open `setup.bat` and go to **Connections**. It walks you through making your own Google Cloud
project and Desktop client, takes the client file, and runs the sign-in. One consent covers every service.
- **APIs:** the sign-in itself turns the Google APIs it needs on in your project.
- **Publish the app:** set your OAuth app to **In production** in Google Cloud, or the sign-in runs out after 7 days.
  Google still shows its "hasn't verified this app" warning at sign-in: it is your own app.

How it works:
- One sign-in token (`data/gmail/token.json`, client file `data/gmail/client.json`) covers every service. Your password never touches your assistant.
- `src/gmail.js` holds the sign-in and the `email` tool. `src/google.js` is the `google` tool, for everything else.

## What they can do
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
- **Photos:** you pick photos in Google's picker, and they are saved to `Downloads\google\photos`.
- **Blogger:** your blogs, posts, publish or keep drafts.
- **Google Cloud:** your projects.
- **Any other Google API** (`request`): any call with your sign-in, such as Meet, Search Console, Analytics or Cloud services.

**Google's own limits:**
- Since 2025-03-31 no outside app can read your whole Photos library, so your assistant can only get the photos you pick.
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
`node scripts/check-google.mjs` runs reads only, against your own signed-in account (22 checks): Gmail, Calendar (calendars, events, free/busy), Drive (storage, recent), a Doc, a Sheet, a Slides file and a Form read, Contacts (list and search), Tasks, YouTube (channel, playlists, subscriptions, liked), Blogger, Cloud projects, and a raw request.

It never makes or changes anything in the account.

## If the sign-in runs out or a service is refused
Double-click **google-signin.bat** in this folder:
- Pick your account.
- At "Google hasn't verified this app", click **Advanced**, then **Go to (the name you gave your Google app) (unsafe)**. It's your own app.
- Tick every box and click Allow.

It turns the APIs on by itself, and your assistant picks it up without a restart.
