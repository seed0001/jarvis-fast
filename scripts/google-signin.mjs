// Signs Jarvis in to Travis's whole Google account once (google-signin.bat runs this): Gmail, Calendar, Drive, Docs,
// Sheets, Slides, Contacts, Tasks, YouTube, Forms, Photos (picker), Blogger and their Google Cloud. Opens Google's
// consent page in the browser; after Allow, the refresh token is kept in data/gmail/token.json, and every Google API
// Jarvis uses is turned on in the Jarvis Cloud project.
import { spawn } from 'node:child_process';
import { signIn, granted, enableApis, GMAIL_DIR } from '../src/gmail.js';

const open = (url) => {
  console.log('Opening Google sign-in in your browser. If it does not open, paste this address into it:\n');
  console.log(url, '\n');
  spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url], { detached: true, stdio: 'ignore' }).unref();
};

try {
  const email = await signIn(open);
  console.log(`\nSigned in to ${email}. The token is in ${GMAIL_DIR}\\token.json.`);
  const { missing } = granted();
  if (missing.length) console.log(`\nGoogle did NOT give these (a box was left unticked on the consent page):\n  ${missing.join('\n  ')}\nRun this again and tick every box.`);
  console.log('\nTurning on the Google APIs in your Google Cloud project...');
  const r = await enableApis();
  console.log(`Done: ${r.apis.length} APIs on in project ${r.project}.`);
  console.log('\nYour assistant picks this up at once; no restart needed.');
  process.exit(missing.length ? 2 : 0);
} catch (err) {
  console.error(`\nSign-in failed: ${err.message}`);
  process.exit(1);
}
