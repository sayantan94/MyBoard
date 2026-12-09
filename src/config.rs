//! `myboard.toml` in the fleet home (default `~/.myboard`). Written with defaults on first run.

use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Config {
    /// The git repo the fleet works on. Planner and Refiner read it; the Worker builds in worktrees of it.
    pub repo: String,
    /// The branch PRs target.
    pub base: String,
    /// Command the Worker runs before it opens a PR, e.g. `cargo test`, `npm test`, `pytest`.
    pub test: String,
    /// Optional build or lint command run before the tests.
    #[serde(default)]
    pub build: String,
    /// Arguments for every `claude -p` agent run.
    pub claude_args: Vec<String>,
    /// An agent run is stopped after this many minutes.
    pub timeout_min: u64,
    /// The Assistant's own notes on what to read for Today: your connectors, repos, people.
    #[serde(default)]
    pub assistant_notes: String,
    pub port: u16,
}

impl Default for Config {
    fn default() -> Self {
        Config {
            repo: "".into(),
            base: "main".into(),
            test: "".into(),
            build: "".into(),
            claude_args: vec!["--permission-mode".into(), "bypassPermissions".into()],
            timeout_min: 60,
            assistant_notes: "Read my Gmail, Google Calendar and Slack through the connectors you have, and my GitHub \
                              notifications and PRs with gh. Only read, never send or change anything."
                .into(),
            port: 7788,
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
            eprintln!("wrote {} — set repo and test there", path.display());
        }
        let s = std::fs::read_to_string(&path)?;
        toml::from_str(&s).with_context(|| format!("reading {}", path.display()))
    }

    pub fn repo_path(&self) -> PathBuf {
        expand(&self.repo)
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

/// What a repo looks like: its default branch and the test command its files suggest.
pub fn detect(repo: &std::path::Path) -> serde_json::Value {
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
    serde_json::json!({"base": base, "test": test})
}

/// Git repos up to three levels under the usual code folders, newest first, for the project picker.
pub fn find_repos() -> Vec<String> {
    let h = PathBuf::from(std::env::var("HOME").unwrap_or_default());
    let mut found: Vec<(std::time::SystemTime, String)> = vec![];
    for root in ["code", "Code", "src", "dev", "Developer", "projects", "Projects", "repos", "work", "github", "Documents", "Downloads", "Desktop"] {
        let mut stack = vec![(h.join(root), 0)];
        while let Some((dir, depth)) = stack.pop() {
            let Ok(rd) = std::fs::read_dir(&dir) else { continue };
            for e in rd.flatten() {
                let p = e.path();
                if !p.is_dir() || e.file_name().to_string_lossy().starts_with('.') {
                    continue;
                }
                if is_git_repo(&p) {
                    let t = std::fs::metadata(p.join(".git")).and_then(|m| m.modified()).unwrap_or(std::time::UNIX_EPOCH);
                    found.push((t, p.display().to_string().replacen(&h.display().to_string(), "~", 1)));
                } else if depth < 2 {
                    stack.push((p, depth + 1));
                }
            }
        }
    }
    found.sort_by(|a, b| b.0.cmp(&a.0));
    found.into_iter().map(|f| f.1).take(40).collect()
}

/// The setup checklist. Each check says what is wrong and how to fix it.
pub fn checks(cfg: &Config) -> Vec<serde_json::Value> {
    let repo = cfg.repo_path();
    let mut v = vec![];
    let mut add = |id: &str, ok: bool, label: &str, fix: String| {
        v.push(serde_json::json!({"id": id, "ok": ok, "label": label, "fix": if ok { String::new() } else { fix }}));
    };
    let git = is_git_repo(&repo);
    add("repo", git, "Project is picked", if cfg.repo.trim().is_empty() { "Pick your project below.".into() } else { format!("{} is not a git repo. Pick your project below.", repo.display()) });
    // The remote and branch checks only mean something once a repo is picked.
    if git {
        let origin = run(&repo, "git", &["remote", "get-url", "origin"]);
        add("origin", origin.as_deref().is_some_and(|o| o.contains("github.com")), "Project has a GitHub remote",
            match &origin { Some(o) => format!("origin is {o}. The Worker opens PRs on GitHub, so origin must be a GitHub repo."),
                            None => "Add one in the project folder: gh repo create --source . --private --push".into() });
        let base_ok = run(&repo, "git", &["rev-parse", "--verify", "--quiet", &cfg.base]).is_some();
        add("base", base_ok, "Base branch exists", format!("No branch {} in the repo.", cfg.base));
    }
    add("test", !cfg.test.trim().is_empty(), "Test command is set",
        "The Worker runs it before every PR. Set it below, e.g. npm test.".into());
    let gh = run(&repo.is_dir().then_some(repo.clone()).unwrap_or_else(home), "gh", &["auth", "status"]).is_some();
    add("gh", gh, "GitHub CLI is signed in", "Run in a terminal: gh auth login".into());
    let claude = which("claude");
    add("claude", claude, "Claude Code is installed", "Install it: npm install -g @anthropic-ai/claude-code".into());
    v
}

fn which(cmd: &str) -> bool {
    std::env::var("PATH").unwrap_or_default().split(':').any(|d| std::path::Path::new(d).join(cmd).is_file())
}
