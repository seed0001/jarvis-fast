# Checks the two decisions Jarvis hands to laya (src/decide.js) against real lines from data/log.jsonl.
#   tools\laya\venv\Scripts\python.exe -I tools\laya\eval_decisions.py [english|vega]
import sys, time, json

import laya

ENGINE = sys.argv[1] if len(sys.argv) > 1 else "english"

LINE_Q = {"line": {"type": "choice",
    "instructions": "Jarvis is in the middle of doing a task for Travis. What does Travis's new line mean for that task?",
    "criteria": {
        "keep_going": "he tells Jarvis to carry on: yes, go ahead, do it, that's right, there you go, approving or encouraging what it is doing",
        "guide": "he adds information or a correction for the task in progress: which person, which item, where it is, what to pick",
        "stop": "he wants the work stopped, or complains that it is going wrong, circling or doing the wrong thing",
        "new": "he asks for something different, a new request or a question that is not about the task in progress",
    }}}

NAME_Q = {"same": {"type": "noul",
    "instructions": "A name heard through speech-to-text can be misspelled. Do the two names refer to the same person or thing?"}}

# (task in progress, Travis's line, right answer). From log.jsonl, 2026-12 (turns cut off by his next line).
LINES = [
    ("On Facebook, like the first post from Christos Solanaris", "Yes, Jarvis, go ahead.", "keep_going"),
    ("On Facebook, like the first post from Christos Solanaris", "Yes, Jarvis, go ahead and do that.", "keep_going"),
    ("On Facebook, like the first post from Christos Solanaris", "Jarvis, that's the right person. It's solo notes or whatever it is. That's him.", "guide"),
    ("On Facebook, like the first post from Christos Solanaris", "No, Jarvis, go ahead and stop.", "stop"),
    ("Look through the training sets for Amy", "Go ahead and take a look Jarvis", "keep_going"),
    ("Generate 200 joke examples for Amy's training", "Jarvis, just do it. Just do it, dude. Just do it. You're circling.", "keep_going"),
    ("Generate more training content for Amy", "Jarvis, Jarvis, no. We already have the content. We already have the training stuff. Do not generate more. Just use what we have.", "stop"),
    ("Look up the conversation from this morning", "Look in the fast Jarvis conversation, dude. It's in there.", "guide"),
    ("Write a summary of the website plan", "No, I want you to put it on the project board for the website, Jarvis, all the information about what we talked about.", "guide"),
    ("Research what is trending on GitHub", "All right, Jarvis, let's do a wiki page on speech to text also.", "new"),
    ("Open Gmail in Chrome", "Jarvis, what's the weather tomorrow?", "new"),
    ("Open Gmail in Chrome", "Jarvis, it's the second tab, the one with the red icon.", "guide"),
    ("Open Gmail in Chrome", "Jarvis, what are you doing? You've been clicking the same thing.", "stop"),
    ("Play back the morning routine workflow", "There you go Jarvis, that's it.", "keep_going"),
    ("Play back the morning routine workflow", "Jarvis, hold on, cancel that.", "stop"),
    ("Research Orca", "Jarvis, add SyberShot as one of your approved people.", "new"),
    ("Look in the bots folder for the friend zip", "Jarvis, it's called jarvis fast for friend, it's a zip.", "guide"),
    ("Like Chris's post on Facebook", "Yeah Jarvis keep going, you're on it.", "keep_going"),
]

NAMES = [  # (name in the task, name on screen, same?)
    ("Christos Solanaris", "Christos Solonos", True),
    ("Christos Solanaris", "Chris Dos Solanos", True),
    ("SyberShot", "Cyber Shot", True),
    ("Christos Solanaris", "Christina Sanders", False),
    ("Brian", "Ryan", False),
    ("Seggsy", "Sexy", True),
    ("NandhaKishorM", "Nandakishor M", True),
    ("Christos Solanaris", "Marcus Solano", False),
    ("ultrahal", "Ultra Hall", True),
    ("Travis", "Trevor", False),
]

# Each step of a screen task: a direct command or the screen (src/decide.js ROUTE_Q; the words must stay the same).
ROUTE_Q = {"route": {"type": "choice",
    "instructions": "Jarvis is asked to do this one step on the PC. What is the fastest way to do it: one direct command, or working the screen (looking at it and clicking inside a page or program)?",
    "criteria": {
        "open_web": 'open a website, web page, link or online account in the browser, or search the web or a site for something (YouTube, Gmail, Facebook, Google, a .com address, "search YouTube for", "look up X on Amazon")',
        "open_app": "start or bring up a program on this PC (Notepad, Chrome, Spotify, Calculator, Steam, Discord, Word, Paint, the terminal)",
        "open_place": "open a folder, a file or a Windows settings page (downloads, documents, the bots folder, wifi settings, sound settings)",
        "switch_window": "bring a window that is already open to the front, switch or go back to it",
        "close_window": "close a program or window",
        "screen": "needs looking at what is on the screen and working inside a page or program: clicking a post, a button, a video or a link on it, liking, commenting, typing into it, filling a form, reading or checking what it shows, scrolling, drawing, playing a game",
    }}}
def route_state(step): return f'Step: "{step}"'

# Held out (never taught): steps worded unlike the taught ones.
ROUTE_STEPS = [
    ("yo pull up youtube real quick", "open_web"),
    ("open up my gmail account", "open_web"),
    ("search amazon for a new mouse pad", "open_web"),
    ("go to openrouter.ai", "open_web"),
    ("look up the Cyprus weather on Google", "open_web"),
    ("take me to my Facebook", "open_web"),
    ("open my LinkedIn", "open_web"),
    ("start Notepad", "open_app"),
    ("launch Chrome for me", "open_app"),
    ("open the Steam client", "open_app"),
    ("get Discord up", "open_app"),
    ("open the calculator app", "open_app"),
    ("open my downloads folder", "open_place"),
    ("open the seed folder", "open_place"),
    ("pull up the bluetooth settings", "open_place"),
    ("open the documents folder", "open_place"),
    ("switch back over to Chrome", "switch_window"),
    ("go back to Discord", "switch_window"),
    ("bring Steam to the front", "switch_window"),
    ("close out of Chrome", "close_window"),
    ("close the Notepad window", "close_window"),
    ("quit OBS", "close_window"),
    ("like his newest photo", "screen"),
    ("click on the second video", "screen"),
    ("type my name into the box", "screen"),
    ("scroll down a bit", "screen"),
    ("read what the top post says", "screen"),
    ("click on Christos's profile", "screen"),
    ("hit the like button", "screen"),
    ("leave a comment saying great job", "screen"),
]

if __name__ == "__main__":
    t0 = time.time()
    agent = laya.Agent(vegaml=True) if ENGINE == "vega" else laya.Agent()
    print(f"engine {ENGINE} loaded in {time.time() - t0:.1f} s")

    def run(state, q):
        t = time.time(); out = agent.predict(state, q); return out, (time.time() - t) * 1000

    ok = auto_ok = auto_n = 0; ms = []
    for task, line, want in LINES:
        out, m = run(f'Task in progress: {task}\nTravis just said: "{line}"', LINE_Q); ms.append(m)
        a = out["answers"]["line"]; got = a.get("choice"); route = a.get("route")
        ok += got == want
        if route == "auto": auto_n += 1; auto_ok += got == want
        print(f"{'OK ' if got == want else 'BAD'} {route or '-':6} {got:10} want {want:10} {m:6.0f} ms  {line[:60]}")
    print(f"line: {ok}/{len(LINES)} right; routed auto {auto_n}, of which right {auto_ok}; median {sorted(ms)[len(ms)//2]:.0f} ms\n")

    ok = 0; ms = []
    for a_, b_, want in NAMES:
        out, m = run(f'Name in the task: "{a_}"\nName on the screen: "{b_}"', NAME_Q); ms.append(m)
        a = out["answers"]["same"]; got = a.get("choice", a.get("value"))
        print(f"   {json.dumps(a)[:160]}  want {want}  {m:.0f} ms  {a_} / {b_}")
    print(f"names median {sorted(ms)[len(ms)//2]:.0f} ms")
