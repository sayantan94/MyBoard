//! `fleet.toml` in the fleet home (default `~/.fleet-line`). Written with defaults on first run.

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
            repo: "~/code/myproject".into(),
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
    std::env::var_os("FLEET_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(std::env::var("HOME").unwrap_or_default()).join(".fleet-line"))
}

pub fn expand(p: &str) -> PathBuf {
    match p.strip_prefix("~/") {
        Some(rest) => PathBuf::from(std::env::var("HOME").unwrap_or_default()).join(rest),
        None => PathBuf::from(p),
    }
}

impl Config {
    pub fn load() -> Result<Config> {
        let path = home().join("fleet.toml");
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
