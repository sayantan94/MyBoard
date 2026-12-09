//! `myboard.toml` in the fleet home (default `~/.myboard`). Written with defaults on first run.

use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Config {
    /// Folders MyBoard scans for git repos. Every repo under them is a project you can file work against.
    #[serde(default)]
    pub roots: Vec<String>,
    /// Arguments for every `claude -p` agent run.
    pub claude_args: Vec<String>,
    /// An agent run is stopped after this many minutes.
    pub timeout_min: u64,
    /// The Assistant's own notes on what to read for Today: your connectors, repos, people.
    #[serde(default)]
    pub assistant_notes: String,
    pub port: u16,
    /// The single repo of older configs. Only read, to seed `roots` and the project of older items.
    #[serde(default, skip_serializing)]
    pub repo: String,
}

impl Default for Config {
    fn default() -> Self {
        Config {
            roots: vec![],
            claude_args: vec!["--permission-mode".into(), "bypassPermissions".into()],
            timeout_min: 60,
            assistant_notes: "Read my Gmail, Google Calendar and Slack through the connectors you have, and my GitHub \
                              notifications and PRs with gh. Only read, never send or change anything."
                .into(),
            port: 7788,
            repo: "".into(),
        }
    }
}

pub fn home() -> PathBuf {
    std::env::var_os("MYBOARD_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(std::env::var("HOME").unwrap_or_default()).join(".myboard"))
}

pub fn expand(p: &str) -> PathBuf {
    match p.strip_prefix("~/") {
        Some(rest) => PathBuf::from(std::env::var("HOME").unwrap_or_default()).join(rest),
        None => PathBuf::from(p),
    }
}

impl Config {
    pub fn load() -> Result<Config> {
        let path = home().join("myboard.toml");
        if !path.exists() {
            std::fs::create_dir_all(home())?;
            std::fs::write(&path, toml::to_string_pretty(&Config::default())?)?;
            eprintln!("wrote {}: add the folders to scan on the Settings page", path.display());
        }
        let s = std::fs::read_to_string(&path)?;
        let mut c: Config = toml::from_str(&s).with_context(|| format!("reading {}", path.display()))?;
        // An older config named one repo: scan the folder it is in.
        if c.roots.is_empty() && !c.repo.trim().is_empty() {
            if let Some(parent) = expand(c.repo.trim()).parent() {
                c.roots.push(tilde(parent));
            }
        }
        Ok(c)
    }
}

/// `~/x` for a path under the home folder, so paths read well and survive a renamed user.
pub fn tilde(p: &std::path::Path) -> String {
    let h = std::env::var("HOME").unwrap_or_default();
    let s = p.display().to_string();
    match s.strip_prefix(&h) {
        Some(rest) if !h.is_empty() => format!("~{rest}"),
        _ => s,
    }
}

impl Config {
    pub fn save(&self) -> Result<()> {
        std::fs::create_dir_all(home())?;
        std::fs::write(home().join("myboard.toml"), toml::to_string_pretty(self)?)?;
        Ok(())
    }
}

pub fn is_git_repo(p: &std::path::Path) -> bool {
    p.join(".git").exists()
}

fn run(dir: &std::path::Path, cmd: &str, args: &[&str]) -> Option<String> {
    let out = std::process::Command::new(cmd).args(args).current_dir(dir).output().ok()?;
    out.status.success().then(|| String::from_utf8_lossy(&out.stdout).trim().to_string())
}

/// A git repo found under a root, with what its files suggest.
pub struct Found {
    pub path: String,
    pub name: String,
    pub base: String,
    pub test: String,
    pub remote: String,
}

/// The default branch and the test command a repo's files suggest.
pub fn detect(repo: &std::path::Path) -> (String, String) {
    let base = run(repo, "git", &["symbolic-ref", "--short", "refs/remotes/origin/HEAD"])
        .map(|b| b.trim_start_matches("origin/").to_string())
        .or_else(|| run(repo, "git", &["branch", "--show-current"]))
        .unwrap_or_else(|| "main".into());
    let has = |f: &str| repo.join(f).exists();
    let test = if has("Cargo.toml") {
        "cargo test"
    } else if has("package.json") {
        if has("pnpm-lock.yaml") { "pnpm test" } else if has("yarn.lock") { "yarn test" } else if has("bun.lockb") || has("bun.lock") { "bun test" } else { "npm test" }
    } else if has("go.mod") {
        "go test ./..."
    } else if has("pyproject.toml") || has("pytest.ini") || has("setup.py") {
        "python3 -m pytest -q"
    } else if has("Gemfile") {
        "bundle exec rake test"
    } else if has("pom.xml") {
        "mvn -q test"
    } else if has("build.gradle") || has("build.gradle.kts") {
        "./gradlew test"
    } else if has("Makefile") {
        "make test"
    } else {
        ""
    };
    (base, test.into())
}

/// `owner/name` of a GitHub origin, or empty.
fn github(repo: &std::path::Path) -> String {
    let url = run(repo, "git", &["remote", "get-url", "origin"]).unwrap_or_default();
    match url.split_once("github.com") {
        Some((_, rest)) => rest.trim_start_matches([':', '/']).trim_end_matches(".git").to_string(),
        None => String::new(),
    }
}

/// Folders a scan never enters: dependencies, build output and system folders.
const SKIP: &[&str] = &["node_modules", "target", "vendor", "dist", "build", "venv", "Library", "Applications", "Pictures", "Movies", "Music"];

/// Every git repo under the roots, at most five levels down. A repo's own subfolders are not searched.
pub fn scan(roots: &[String]) -> Vec<Found> {
    let mut found = vec![];
    for root in roots {
        let mut stack = vec![(expand(root.trim()), 0)];
        while let Some((dir, depth)) = stack.pop() {
            if is_git_repo(&dir) {
                let (base, test) = detect(&dir);
                let name = dir.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
                found.push(Found { path: tilde(&dir), name, base, test, remote: github(&dir) });
                continue;
            }
            if depth >= 5 {
                continue;
            }
            let Ok(rd) = std::fs::read_dir(&dir) else { continue };
            for e in rd.flatten() {
                let n = e.file_name().to_string_lossy().into_owned();
                if e.file_type().is_ok_and(|t| t.is_dir()) && !n.starts_with('.') && !SKIP.contains(&n.as_str()) {
                    stack.push((e.path(), depth + 1));
                }
            }
        }
    }
    found.sort_by(|a, b| a.path.cmp(&b.path));
    found.dedup_by(|a, b| a.path == b.path);
    found
}

/// The setup checklist. Each check says what is wrong and how to fix it.
pub fn checks(cfg: &Config, projects: usize) -> Vec<serde_json::Value> {
    let mut v = vec![];
    let mut add = |id: &str, ok: bool, label: &str, fix: String| {
        v.push(serde_json::json!({"id": id, "ok": ok, "label": label, "fix": if ok { String::new() } else { fix }}));
    };
    let bad: Vec<&String> = cfg.roots.iter().filter(|r| !expand(r.trim()).is_dir()).collect();
    add("roots", !cfg.roots.is_empty() && bad.is_empty(), "Folders to scan are set",
        if cfg.roots.is_empty() { "Add the folders your code lives in below, such as ~/code.".into() }
        else { format!("Not a folder: {}", bad.iter().map(|s| s.as_str()).collect::<Vec<_>>().join(", ")) });
    add("projects", projects > 0, "Projects are found", "No git repo under those folders yet. Add another folder or scan again.".into());
    let gh = run(&home(), "gh", &["auth", "status"]).is_some();
    add("gh", gh, "GitHub CLI is signed in", "Run in a terminal: gh auth login".into());
    let claude = which("claude");
    add("claude", claude, "Claude Code is installed", "Install it: npm install -g @anthropic-ai/claude-code".into());
    v
}

fn which(cmd: &str) -> bool {
    std::env::var("PATH").unwrap_or_default().split(':').any(|d| std::path::Path::new(d).join(cmd).is_file())
}
