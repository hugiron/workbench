# Setting up OpenChamber

Go through these steps after installing the stack ([main README](../../README.md)). They are done by hand in OpenChamber, at
`https://agent.<tailnet>.ts.net`. Steps 1–4 set up OpenChamber for all projects, step 5 adds a project. The results are kept
in Docker volumes, so an update or `just run` does not reset them.

| Step | Repeat | Your choice |
|---|---|---|
| [1. LLM provider](#1-llm-provider) | once | API key, Claude subscription or Google AI plan |
| [2. Voice input](#2-voice-input) | once | speech model, sending without a check |
| [3. Voice mode](#3-voice-mode) (optional) | once | voice of the answers |
| [4. Backlog rules](#4-backlog-rules) | once, and after a backlog-mcp update | |
| [5. Project](#5-project) | for each project | repository, language of the tasks |

Steps 1–4 need no project: use **+** in the **Chats** section of the sidebar to open a chat.

## 1. LLM provider

Choose one or more. The agents can read these credentials, so use a separate API key for this stack.

- **API key**: connect the provider in **Settings → Providers**.
- **Claude subscription**: open a chat, connect **Claude Agent** in **Settings → Providers** and press the
  sign-in button next to the account. It runs `claude auth login` in the OpenChamber terminal, where you finish signing
  in. If there is no button, run the command there yourself.
- **Google AI plan** (Gemini models only): run this command in the OpenChamber terminal, open the link it prints, sign in
  with Google and paste the authorization code back:

  ```bash
  agy acp --login --app-data-dir opencode-agent
  ```

  The models appear under **Antigravity Agent**; if they do not, run `just run`. Do not use the **Sign in with Google (agy)**
  button of this provider: it opens the browser inside the container. Run the command again to switch accounts.

The built-in `opencode` provider is turned off in `opencode/opencode.jsonc` (`policies`): its free models send your code to
OpenCode's servers.

**Check:** pick a model in a chat and send a message.

## 2. Voice input

Dictate prompts instead of typing them. In **Settings → Voice**, under **Speech recognition**:

| Setting | Recommended | Notes |
|---|---|---|
| Enable voice input | on | |
| Provider | **Local** | speech is recognized on the server, the audio is not sent to other services |
| Model | **Parakeet Ultra** | press **Download** (about 490 MB) and select it; see below for other models |
| Language | empty | Parakeet detects the language itself |
| Send when dictation stops | your choice | sends the prompt without letting you check the text |
| Fix misheard words | off | when on, the text also goes to the provider of the Small Model |

Models:

- **Parakeet Ultra**: 25 European languages, including Russian and English.
- **Whisper large-v3 turbo**: 99 languages, but about nine times slower. Enter the code of your language in **Language**,
  for example `ru`, otherwise it can mistake the language of a short phrase.
- **Parakeet v2** knows only English. If it is installed, it stays in use until you select another model.

**Check:** press the microphone in the message field, allow access to it in the browser and say a phrase. The text appears
after you stop recording, not while you speak. The keyboard shortcut is **Voice input** in **Settings → Shortcuts**.

## 3. Voice mode

Talk to the agents without a keyboard: **Voice** in the **Pages** section of the sidebar has one large button, the chats that are in
work next to it, and speaks the answers. The extension is installed and approved by `just run`.

1. In **Settings → Extensions → Voice**, choose **Voice of the answers**. The answers are spoken in the language of the voice:

   | Voice | Notes |
   |---|---|
   | **TeraTTSv2**, male or female | recommended for Russian, the only language it speaks; about 1.3 GB on disk, 2.3 GB of memory while in use |
   | The voice installed in **Settings → Voice** | for other languages: download a voice there first |

2. Open **Voice**. The first time it downloads the chosen voice and, if you skipped step 2, the speech recognition
   model. The progress is shown under the button.
3. Choose a project and a chat, or **New chat**. Tap the name of the project to see the other projects.
4. Tap the button, allow the microphone and speak. Tap again to send. You can speak while the agent works, and go to another chat.

How the answers are played:

- In the chat on the screen they play by themselves, one after another. The arrows switch between them.
- An answer heard to the end is gone from Voice. An interrupted one stays: play it with **Play** or the arrows.
- In another chat they wait: the chat turns green in the list, and its answer plays when you tap the chat.
- Phrases sent while the agent is busy with one step can get one common answer.

Speech is recognized and synthesized on the server. Voice adds a short note to each phrase that asks the agent to begin its answer
with a part for the ear. The Small Model is used only when there is no such part, for **More**, and to translate questions and errors
of the agent, so these texts also go to its provider. Permission requests and questions are read aloud, but you answer them in the
chat: **Open chat**. To find the answers, Voice has read-only access to all chats.

**Check:** say a phrase and send it. The button shows **Working** while the agent works, then you hear the answer. Send two phrases one
after another: you hear the answers in turn.

If you remove the extension, `just run` does not bring it back. To add it again, use the folder `/opt/workbench/extensions/voice` in
**Settings → Extensions**.

## 4. Backlog rules

The rules tell the agents to search the backlog before a task, file and claim tasks, and save agreements as notes. Open a
chat with a Claude Agent model and run:

```
/backlog:install_backlog_rules
```

The agent writes the rules to the global `CLAUDE.md`, which applies to all projects and all new sessions. Running the command
again updates the rules and does not duplicate them.

**Check:** this command in the OpenChamber terminal prints `1`:

```bash
grep -c BACKLOG_START "$CLAUDE_CONFIG_DIR/CLAUDE.md"
```

To add your own rules for all projects, create `services/openchamber/opencode/AGENTS.md` in this repository and run
`just run`.

## 5. Project

1. Clone the repository in the OpenChamber or VS Code terminal, one folder per project:

   ```bash
   cd /home/openchamber/workspaces && git clone git@github.com:<owner>/<project>.git
   ```

   If access is denied, add the SSH key of the stack to the Git host: [Git access](../../README.md#3-git-access).

2. In OpenChamber, add `/home/openchamber/workspaces/<project>` as a project.
3. Register it in the backlog: open a session in the project and send this, with the language you want for the tasks:

   > Register this project in the backlog: check `whoami`, then create the project with the current directory as its root.
   > Preferred language: Russian.

**Check:** the project appears at `https://memory.<tailnet>.ts.net`.

For larger work, name a skill in your request:

| Skill | Use it to |
|---|---|
| `backlog:planning` | turn a large request into an epic with tasks |
| `backlog:autopilot` | carry out an epic without supervision |
| `backlog:triage` | clean up the board: statuses, priorities, duplicates |
