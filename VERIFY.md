# Verification

The project has no test suite, so verification means: does the code still typecheck, and does
it still build?

| Command | What it does |
| --- | --- |
| `npm run verify` | `tsc --noEmit` on `src/`, then `tsc --noEmit` on `server/src/` |
| `npm run verify:build` | The above, then `vite build` |
| `npm run typecheck` | Frontend only |
| `npm run typecheck:server` | Server only |
| `scripts\verify.cmd` | Same as `npm run verify`, but finds Git Bash itself on Windows |

`npm run verify` requires bash on PATH (that is how npm runs shell scripts here). If you are in
cmd.exe or PowerShell, use `scripts\verify.cmd` — it locates Git Bash or honours
`CODEBUFF_GIT_BASH_PATH`.

## Making the agent able to run these

An agent session executes every command through bash. If the host has no Git Bash, every
command fails before it starts with:

```
Bash is required but was not found on this Windows system.
```

One-time fix on the host, then restart the agent:

1. Install Git for Windows, which ships Git Bash:

   ```
   winget install --id Git.Git -e --source winget
   ```

   Or set the path to an existing bash, persistently:

   ```
   setx CODEBUFF_GIT_BASH_PATH "C:\Program Files\Git\bin\bash.exe"
   ```

2. Start a new session and run `npm run verify`. The first run may take a minute because npm
   has to resolve `typescript`; `server/node_modules` must be installed first
   (`npm --prefix server install`).

`C:\Windows\System32\bash.exe` is the WSL launcher, not Git Bash. It only works if a Linux
distribution is installed in WSL (`wsl --install -d Ubuntu`), and the agent does not use it by
default.

## Why this exists

The earlier static audit (`PROJECT_MEMORY.md`, 2026-12-04 entry) was produced without ever
compiling the code. A green `npm run verify` means at least that every finding can be fixed
without type errors, and it is the minimum bar before any fix is claimed as done.
