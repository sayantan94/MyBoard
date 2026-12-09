//! The agent scheduler. Every tick it starts the roles that are due: Planner, Refiner and Worker claim one item per
//! free slot and run `claude -p` on it; the Assistant runs on its own; the Reconciler is plain code that asks `gh`.

use crate::config::{self, Config};
use crate::db::{self, Item, Patch, Project};
use crate::AppState;
use anyhow::{Result, bail};
use serde_json::json;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::Arc;
use std::time::Duration;
use tokio::process::Command;
use tokio::sync::oneshot;

/// The stages each claiming role takes work from, and its slot prefix.
pub fn role_info(role: &str) -> Option<(&'static [&'static str], &'static str)> {
    Some(match role {
        "planner" => (&["intake"], "p"),
        "refiner" => (&["spec"], "r"),
        "worker" => (&["ready", "building", "changes"], "w"),
        "assistant" => (&[], "a"),
        _ => return None,
    })
}

pub struct Running {
    pub role: String,
    pub slot: String,
    pub stop: Option<oneshot::Sender<()>>,
}

pub async fn scheduler(st: Arc<AppState>) {
    let mut scanned = 0;
    loop {
        // Find new and moved repos every ten minutes; Settings can ask for a scan at once.
        if db::now() - scanned > 600_000 {
            scanned = db::now();
            let st2 = st.clone();
            let _ = tokio::task::spawn_blocking(move || scan(&st2)).await;
        }
        if let Err(e) = tick(&st).await {
            eprintln!("scheduler: {e:#}");
        }
        tokio::select! {
            _ = tokio::time::sleep(Duration::from_secs(15)) => {}
            _ = st.wake.notified() => {}
        }
    }
}

/// Scans the configured folders for git repos and records them as projects.
pub fn scan(st: &Arc<AppState>) -> Result<()> {
    let found = config::scan(&Config::load()?.roots);
    st.db.lock().unwrap().sync_projects(&found)
}

async fn tick(st: &Arc<AppState>) -> Result<()> {
    let agents = st.db.lock().unwrap().agents()?;
    let forced: Vec<String> = std::mem::take(&mut *st.forced.lock().unwrap());
    for a in agents {
        let role = a["role"].as_str().unwrap_or_default().to_string();
        let due = a["enabled"].as_bool() == Some(true)
            && db::now() - a["last_start"].as_i64().unwrap_or(0) >= a["every_min"].as_i64().unwrap_or(15) * 60_000;
        if !due && !forced.contains(&role) {
            continue;
        }
        st.db.lock().unwrap().touch_agent(&role, db::now())?;
        if role == "reconciler" {
            let st2 = st.clone();
            tokio::task::spawn_blocking(move || reconcile(&st2)).await??;
            continue;
        }
        let Some((stages, prefix)) = role_info(&role) else { continue };
        let busy: Vec<String> = st.running.lock().unwrap().values().filter(|r| r.role == role).map(|r| r.slot.clone()).collect();
        let slots = a["slots"].as_i64().unwrap_or(1);
        for n in 1..=slots {
            let slot = format!("{prefix}{n}");
            if busy.contains(&slot) {
                continue;
            }
            if stages.is_empty() {
                start(st, &role, &slot, None).await;
                break;
            }
            let claimed = st.db.lock().unwrap().claim_next(stages, &slot)?;
            match claimed {
                Some(item) => start(st, &role, &slot, Some(item)).await,
                None => break,
            }
        }
    }
    Ok(())
}

/// Starts one run. A run that cannot start ends as failed, with the reason in its log and on its item.
async fn start(st: &Arc<AppState>, role: &str, slot: &str, item: Option<Item>) {
    let item_id = item.as_ref().map(|i| i.id);
    let Ok(run) = st.db.lock().unwrap().start_run(role, slot, item_id) else { return };
    let result = match Config::load() {
        Ok(cfg) => launch(st, &cfg, role, slot, item.as_ref(), run).await,
        Err(e) => Err(e),
    };
    if let Err(e) = result {
        let why = format!("Could not start: {e:#}\nFix it on the Settings page, then answer the item to retry.\n");
        let _ = std::fs::create_dir_all(config::home().join("runs"));
        let _ = std::fs::write(config::home().join("runs").join(format!("{run}.log")), &why);
        let mut db = st.db.lock().unwrap();
        let _ = db.end_run(run, "failed");
        if let Some(id) = item_id {
            let _ = db.event(id, "run", slot, &format!("run #{run} could not start: {e:#}"));
            let _ = db.release(id, slot, "run could not start");
            // Park it, so it is not claimed again every tick until the cause is fixed.
            let q = format!("The {role} could not start: {e:#}. Fix it on the Settings page, then answer to retry.");
            let _ = db.patch(id, &Patch { question: Some(q), ..Default::default() }, slot);
        }
    }
}

/// The project an item is for, checked to still be a git repo.
fn project_of(st: &Arc<AppState>, i: &Item) -> Result<Project> {
    if i.project.is_empty() {
        bail!("MB-{} has no project. Drop it and add it again with a project", i.id);
    }
    let p = st.db.lock().unwrap().project(&i.project)?;
    if !config::is_git_repo(&config::expand(&p.path)) {
        bail!("{} is not a git repo any more", p.path);
    }
    Ok(p)
}

async fn launch(st: &Arc<AppState>, cfg: &Config, role: &str, slot: &str, item: Option<&Item>, run: i64) -> Result<()> {
    let project = item.map(|i| project_of(st, i)).transpose()?;
    let cwd = match (role, item, &project) {
        ("worker", Some(i), Some(p)) => worktree(p, i.id).await?,
        (_, _, Some(p)) => config::expand(&p.path),
        _ => config::home(),
    };
    let prompt = prompt(st, cfg, role, item, project.as_ref())?;
    let logs = config::home().join("runs");
    std::fs::create_dir_all(&logs)?;
    let log = std::fs::File::create(logs.join(format!("{run}.log")))?;
    let exe = std::env::current_exe()?;
    let path = format!("{}:{}", exe.parent().unwrap().display(), std::env::var("PATH").unwrap_or_default());
    let mut child = Command::new("claude")
        .arg("-p")
        .arg(&prompt)
        .args(&cfg.claude_args)
        .current_dir(&cwd)
        .env("MYBOARD_HOME", config::home())
        .env("MYBOARD_ACTOR", slot)
        .env("MYBOARD_ITEM", item.map(|i| i.id.to_string()).unwrap_or_default())
        .env("PATH", path)
        .stdin(Stdio::null())
        .stdout(log.try_clone()?)
        .stderr(log)
        .kill_on_drop(true)
        .spawn()?;
    let (tx, mut rx) = oneshot::channel();
    st.running.lock().unwrap().insert(run, Running { role: role.into(), slot: slot.into(), stop: Some(tx) });

    let st = st.clone();
    let (slot, item, stage_before) = (slot.to_string(), item.map(|i| i.id), item.map(|i| i.stage.clone()));
    let timeout = Duration::from_secs(cfg.timeout_min * 60);
    let role = role.to_string();
    tokio::spawn(async move {
        let deadline = tokio::time::sleep(timeout);
        tokio::pin!(deadline);
        let mut beat = tokio::time::interval(Duration::from_secs(300));
        let status = loop {
            tokio::select! {
                r = child.wait() => break match r { Ok(s) if s.success() => "ok", _ => "failed" },
                _ = &mut rx => { let _ = child.kill().await; break "stopped" }
                _ = &mut deadline => { let _ = child.kill().await; break "timeout" }
                _ = beat.tick() => if let Some(id) = item { let _ = st.db.lock().unwrap().heartbeat(id, &slot); },
            }
        };
        st.running.lock().unwrap().remove(&run);
        let mut db = st.db.lock().unwrap();
        let _ = db.end_run(run, status);
        if let Some(id) = item {
            let _ = db.release(id, &slot, &format!("run #{run} {status}"));
            // A run that leaves its item where it found it would be claimed again forever: park it on a question.
            if let Ok(now) = db.get(id) {
                if (status != "ok" || Some(&now.stage) == stage_before.as_ref()) && now.question.is_none() {
                    let q = format!(
                        "The {role} run #{run} ended ({status}) and left this item here. \
                         Check its log on the Agents page, then answer to let it retry."
                    );
                    let _ = db.patch(id, &Patch { question: Some(q), ..Default::default() }, &slot);
                }
            }
        }
    });
    Ok(())
}

/// The Worker's own checkout for an item: branch `myboard/MB-<n>` in `~/.myboard/worktrees/MB-<n>`.
async fn worktree(p: &Project, id: i64) -> Result<PathBuf> {
    let dir = config::home().join("worktrees").join(format!("MB-{id}"));
    if dir.is_dir() {
        return Ok(dir);
    }
    let repo = config::expand(&p.path);
    let git = |args: Vec<String>| {
        let repo = repo.clone();
        async move { Command::new("git").arg("-C").arg(&repo).args(&args).output().await }
    };
    let _ = git(vec!["fetch".into(), "origin".into(), p.base.clone()]).await;
    let branch = format!("myboard/MB-{id}");
    let d = dir.display().to_string();
    let has_branch = git(vec!["rev-parse".into(), "--verify".into(), "--quiet".into(), branch.clone()]).await?.status.success();
    let start = if git(vec!["rev-parse".into(), "--verify".into(), "--quiet".into(), format!("origin/{}", p.base)])
        .await?
        .status
        .success()
    {
        format!("origin/{}", p.base)
    } else {
        p.base.clone()
    };
    let args = if has_branch {
        vec!["worktree".into(), "add".into(), d, branch]
    } else {
        vec!["worktree".into(), "add".into(), "-b".into(), branch, d, start]
    };
    let out = git(args).await?;
    if !out.status.success() {
        bail!("git worktree add failed: {}", String::from_utf8_lossy(&out.stderr));
    }
    Ok(dir)
}

fn prompt(st: &Arc<AppState>, cfg: &Config, role: &str, item: Option<&Item>, project: Option<&Project>) -> Result<String> {
    let template = match role {
        "planner" => include_str!("../prompts/planner.md"),
        "refiner" => include_str!("../prompts/refiner.md"),
        "worker" => include_str!("../prompts/worker.md"),
        _ => include_str!("../prompts/assistant.md"),
    };
    let db = st.db.lock().unwrap();
    let mut ctx = json!({"today": crate::today_date()});
    if let Some(p) = project {
        ctx["repo"] = json!(config::expand(&p.path));
        ctx["github"] = json!(p.remote);
        ctx["base"] = json!(p.base);
        ctx["test"] = json!(p.test);
        ctx["build"] = json!(p.build);
    }
    if role == "assistant" {
        ctx["notes"] = json!(cfg.assistant_notes);
        ctx["projects"] = json!(db.projects()?.iter().filter(|p| !p.missing)
            .map(|p| json!({"path": p.path, "github": p.remote})).collect::<Vec<_>>());
    }
    if let Some(i) = item {
        ctx["item"] = json!(i);
        ctx["events"] = json!(db.events(i.id)?);
        ctx["children"] = json!(db.children(i.id)?.iter().map(summary).collect::<Vec<_>>());
        if let Some(p) = i.parent {
            ctx["parent"] = json!(db.get(p)?);
            ctx["siblings"] = json!(db.children(p)?.iter().filter(|s| s.id != i.id).map(summary).collect::<Vec<_>>());
        }
    } else {
        ctx["board"] = json!(db.list(false)?.iter().map(summary).collect::<Vec<_>>());
    }
    Ok(format!(
        "{template}\n\n# Context\n\n```json\n{}\n```\n\n{}",
        serde_json::to_string_pretty(&ctx)?,
        include_str!("../prompts/cli.md")
    ))
}

fn summary(i: &Item) -> serde_json::Value {
    json!({"id": i.id, "kind": i.kind, "stage": i.stage, "title": i.title, "project": i.project, "blocked_by": i.blocked_by, "pr_url": i.pr_url})
}

/// Moves PR items by their GitHub state, closes finished epics and removes worktrees of finished stories.
fn reconcile(st: &Arc<AppState>) -> Result<()> {
    let items = st.db.lock().unwrap().list(false)?;
    for i in items.iter().filter(|i| matches!(i.stage.as_str(), "pr" | "changes") && i.pr_url.is_some()) {
        let out = std::process::Command::new("gh")
            .args(["pr", "view", i.pr_url.as_deref().unwrap(), "--json", "state,reviewDecision"])
            .output()?;
        if !out.status.success() {
            continue;
        }
        let v: serde_json::Value = serde_json::from_slice(&out.stdout).unwrap_or_default();
        let to = match (v["state"].as_str(), v["reviewDecision"].as_str(), i.stage.as_str()) {
            (Some("MERGED"), _, _) => "done",
            (Some("CLOSED"), _, _) => "dropped",
            (_, Some("CHANGES_REQUESTED"), "pr") => "changes",
            _ => continue,
        };
        st.db.lock().unwrap().patch(i.id, &Patch { stage: Some(to.into()), ..Default::default() }, "reconciler")?;
        if to != "changes" {
            remove_worktree(&i.project, i.id);
        }
    }
    let db = st.db.lock().unwrap();
    for e in items.iter().filter(|i| i.stage == "planned") {
        let kids = db.children(e.id)?;
        if !kids.is_empty() && kids.iter().all(|k| matches!(k.stage.as_str(), "done" | "dropped")) {
            db.0.execute(
                "UPDATE items SET stage='done',version=version+1,updated=? WHERE id=?",
                rusqlite::params![db::now(), e.id],
            )?;
            db.event(e.id, "stage", "reconciler", "planned → done: every story finished")?;
        }
    }
    Ok(())
}

fn remove_worktree(project: &str, id: i64) {
    let dir = config::home().join("worktrees").join(format!("MB-{id}"));
    if dir.is_dir() {
        let _ = std::process::Command::new("git")
            .arg("-C")
            .arg(config::expand(project))
            .args(["worktree", "remove", "--force"])
            .arg(&dir)
            .output();
    }
}
