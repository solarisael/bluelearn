# Contributing to Bluelearn

Start with what went wrong for someone. “Tab skips every page number” gives us a way to check a fix. “Rewrite pagination” doesn't.

## Before you start

For this preview, search [issues on the fork](https://github.com/solarisael/bluelearn/issues) and confirm the target branch before opening a PR. Use [private reporting](SECURITY.md) for vulnerabilities.

[Run the preview](README.md#run-the-preview). Work on a focused branch such as `fix/keyboard-pagination`. Target `solarisael/bluelearn:beta` for changes to this preview.

For a new subsystem, API redesign or policy change, describe the proposal in an issue first. Explain who it affects and what they would be able to do differently. Check [which changes need public discussion](docs/project/governance.md#how-decisions-are-made).

## Check your change

Choose the check that can expose the failure. For navigation, use a keyboard and a phone. For a save, reload the result and try a stale edit. For permissions, try a different account and a signed-out browser. Keep a regression test when it catches a real failure that existing coverage misses.

Run the relevant commands from the repository root:

```sh
(cd app && bun run check && bun run build)
(cd api && cargo fmt --check && cargo clippy --locked --all-targets -- -D warnings && cargo build --locked)
```

Update the [HTTP contract](api/openapi.yaml) with API changes. Compilation alone cannot prove that a write persisted.

## Review process

Use a short title such as `fix(app): make pagination reachable by keyboard`. Sign off each commit with `git commit -s` under the [Developer Certificate of Origin](https://developercertificate.org/). Only submit material you can license under the project's [code](https://github.com/bluelearn-org/bluelearn/blob/main/LICENSE) or [content](https://github.com/bluelearn-org/bluelearn/blob/main/LICENSE-CONTENT) terms.

Link the issue, explain the outcome and say what you checked. If AI helped, describe how. You must understand, test and rewrite drafts as needed, and make the commits yourself. Never share credentials or private user data with a tool.

## Contributing upstream

If you plan to submit to `bluelearn-org/bluelearn`, wait for a maintainer to assign you the issue before opening a pull request. The [upstream review process](https://github.com/bluelearn-org/bluelearn/blob/main/CONTRIBUTING.md#review-process) requires passing CI and two approvals for changes to API middleware, the database schema, row-level security policies, CI workflows or authentication.

For educational content, see [how to write and publish a guide](docs/project/writing-guidelines.md).
