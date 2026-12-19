# First start

Every step needed to take a fresh machine from nothing to a passing platform test. These steps were checked on T3 Code 0.1.16 and pi 1.8.0, on 2026-12-18. Each step ends with how to check it.

## 1. Prerequisites

- **Node ≥ 22.19** and **git ≥ 2.40**.
- **pi ≥ 1.8** with a provider configured. Check with `pi --list-models`. The factory takes model ids in the form `provider/model`, for example `openrouter/qwen/qwen4-35b-a3b`.
- **T3 Code ≥ 0.1.16 running**: the desktop app, `t3 serve` or `t3 service`. T3's MCP endpoint is `http://127.0.0.1:3773/mcp`.

Install the factory:

```bash
cd /path/to/factory
npm install
npm link            # puts `factory` on PATH (otherwise use `node src/cli.ts`)
```

## 2. Create the `factory-pi` provider instance in T3

The factory launches its agents through its own T3 provider instance. That instance runs pi with the factory extension, which supplies the role prompts, the role tools and the link back to the core.

1. In T3, go to **Settings → Providers** and add a **Pi** provider instance with the id **`factory-pi`**. The display name can be anything; "Factory Pi" works.
2. Set **Launch arguments** to the following, using your checkout's absolute path:

   ```
   -e /path/to/factory/src/extension/index.ts
   ```

Set this in T3's UI. **Don't edit `settings.json` by hand.** T3 keeps the settings in memory and writes them back. It stores the field as `providerInstances["factory-pi"].config.launchArgs`, so a top-level `launchArgs` you write into the file is dropped silently.

**Check:** `factory doctor` shows `✓ T3 provider instance factory-pi`.

## 3. Approve the factory in T3: `factory login`

T3's `/mcp` endpoint accepts only MCP client credentials. Only a client you approve through OAuth gets the **full-access** ceiling the factory needs to launch full-access threads and register projects. A token from `t3 auth session issue` doesn't work:
- without `--subject mcp-client`, it is refused outright;
- with it, T3 caps it at "approval-required", so registering a project fails with `capability_denied`.

```bash
factory login
```

1. The command prints T3's approval URL and tries to open it in your browser. The approval is a web page, **not a prompt inside the T3 window**. If no browser opens, copy the URL into one.
2. The page is T3's "Agent sign-in". Choose the **full-access** level ("Runs commands and edits files without asking"), then click **Approve**.
   - If the page asks you to **paste a code**, that browser isn't signed in to T3. In the T3 app, open **Use T3 Code in another app (MCP)**, choose full access and click **Get code**. Codes work once and expire quickly.
3. The page then says "Factory approved". `factory login` saves the token to `~/.config/factory/t3-token` (mode 600; this is `t3.tokenFile` in the config).

T3 issues no refresh tokens. When `doctor` reports T3 unreachable with a credential error, run `factory login` again.

**Check:** `factory doctor` shows `✓ T3 reachable`.

## 4. Configure the target repo

The target project must be a git repository, checked out on the branch the factory should merge into, with no uncommitted changes outside `.factory/`, and with no branch named `factory` (the factory's own branches are `factory/<run>/…`, and git cannot have both; `doctor` and `run` report it). Create `<repo>/.factory/config.json`. `defaultModel` is the only required key; see the README's Configure section for the rest.

```json
{ "defaultModel": "openrouter/qwen/qwen4-35b-a3b" }
```

Alternatively, pass `--model <id>` on every command.

Two optional keys help the agents on a real project: `"verification"` (how to start services, emulators and test accounts) and `"standards"` (the documents agents must follow; by default `AGENTS.md`, `CLAUDE.md`, `CONTRIBUTING.md` and similar are found automatically). `factory doctor` fails on a `standards` path that doesn't exist and notes when `verification` is unset.

**Check:** run `factory doctor` from the repo, or with `--repo <dir>`. Every line is `✓`.

## 5. Platform test (live T3 + pi)

This launches one real thread with a cheap model, which costs a few tokens.

```bash
cd /path/to/factory
FACTORY_TEST_MODEL=openrouter/qwen/qwen4-35b-a3b npm run test:platform
```

It checks that:
- an idle thread binds to a worktree the factory created (`existing_worktree`);
- the extension finds the core through `T3CODE_THREAD_ID`;
- the agent's `package_status` call reaches the core;
- the thread title survives a turn;
- terminate archives the thread, and its transcript is still readable afterwards.

## 6. First run

```bash
cd /path/to/target-repo
factory run specs/<feature>
```

To deliver several features in a row, list them: `factory run specs/a specs/b`. Each runs once the previous one has finished; the queue stops if one ends parked.

Exit codes: `0` finished, `2` parked packages, `3` `ended_incomplete`. Exit 3 means everything merged, but the Supervisor waived requirements, left tasks open, or some requirement is not met or not verified. Open `.factory/<run-id>/report.md` and read the generated **Outcome**, **Requirements** and **Decisions made by the Supervisor** sections; `ledger.jsonl` in the same folder has the raw per-requirement reports. `factory status` prints the counts.

After the last package merges, a `Feature - Reviewer` agent reviews the whole feature; its findings are fixed in extra packages or decided (at most `maxFeatureReviewRounds`, default 2). The report then also has **Verification gaps**, **Feature review**, **Release notes** and **Standards documents**: read the gaps and release notes before you deploy.

`factory run` prints the dashboard URL (`http://127.0.0.1:8790/`) and the Supervisor's T3 link. Every agent then shows up in T3 as `Supervisor` or `WPxx - Role`.

To try it on a throwaway repo first:

```bash
scripts/make-sample-repo.sh /tmp/factory-sample
cd /tmp/factory-sample
factory run specs/001-sample --model openrouter/qwen/qwen4-35b-a3b
```

## Troubleshooting

| Symptom | Cause / fix |
|---|---|
| `invalid_mcp_credential` | The token isn't an MCP client credential. Run `factory login`. |
| `capability_denied … needs a full-access client` | The token was approved below full access. Run `factory login` again and choose full access. |
| An agent says it has no factory tool, such as `package_status` | pi started without the extension. Check the `factory-pi` launch arguments in T3's UI (step 2). |
| `doctor` flags the provider instance after you edited `settings.json` | T3 dropped the hand edit. Set the launch arguments in the UI. |
| Runs are not grouped in T3's sidebar | Thread groups are a T3 Labs feature: turn on **thread groups** in T3 Settings → Labs, and each run gets its own group, `Factory · <run id>`. Without it the factory skips grouping, and threads still carry their `WPxx - Role` titles. |
