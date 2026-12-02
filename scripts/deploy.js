import { execFileSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"

const rootDir = process.cwd()
const distDir = path.resolve(rootDir, "dist")
const distIndex = path.join(distDir, "index.html")
const distGitDir = path.join(distDir, ".git")

const gitBin = process.env.GIT_BIN?.trim() || "git"
const targetBranch = process.env.DEPLOY_BRANCH?.trim() || "gh-pages"
const isDryRun =
  process.argv.includes("--dry-run") ||
  process.env.DRY_RUN === "1" ||
  process.env.DRY_RUN === "true"

function sanitizeRemoteUrl(url) {
  return url.replace(/\/\/([^/@]+)@/, "//***@")
}

function resolveRemoteUrl() {
  const envRemote = process.env.DEPLOY_REMOTE?.trim()
  if (envRemote) return envRemote

  try {
    const originUrl = execFileSync(gitBin, ["remote", "get-url", "origin"], {
      cwd: rootDir,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim()
    if (originUrl) return originUrl
  } catch {
    // Fall through to explicit error below
  }

  throw new Error(
    "No deploy remote configured. Set DEPLOY_REMOTE or configure git remote 'origin'."
  )
}

if (!fs.existsSync(distDir) || !fs.statSync(distDir).isDirectory()) {
  console.error(`❌ Build directory not found: ${distDir}. Run "npm run build" first.`)
  process.exit(1)
}

if (!fs.existsSync(distIndex)) {
  console.error(`❌ Missing ${distIndex}. Run "npm run build" first.`)
  process.exit(1)
}

const runGit = (args, options = {}) =>
  execFileSync(gitBin, args, {
    cwd: distDir,
    stdio: "inherit",
    ...options,
  })

console.log(
  isDryRun
    ? `🧪 [dry-run] Validating deployment of dist folder to ${targetBranch} branch...`
    : `🚀 Deploying dist folder to ${targetBranch} branch...`
)

try {
  const remoteUrl = resolveRemoteUrl()
  const safeRemote = sanitizeRemoteUrl(remoteUrl)

  fs.rmSync(distGitDir, { recursive: true, force: true })

  runGit(["init"])
  runGit(["checkout", "-B", targetBranch])
  runGit(["add", "-A"])
  runGit(["commit", "-m", "Deploy production build to GitHub Pages"])
  runGit(["remote", "add", "origin", remoteUrl], { stdio: "pipe" })

  if (isDryRun) {
    console.log(
      `🧪 [dry-run] Ready to force-push dist/ to ${safeRemote} (branch: ${targetBranch}). Skipping git push -f.`
    )
  } else {
    runGit(["push", "-f", "origin", targetBranch])
    console.log(`✅ Deployed successfully to ${targetBranch} branch (${safeRemote})!`)
  }
} catch (err) {
  console.error("❌ Deploy failed:", err instanceof Error ? err.message : String(err))
  process.exitCode = 1
} finally {
  fs.rmSync(distGitDir, { recursive: true, force: true })
}
