//! MyBoard: a lean software factory. `myboard serve` runs the board, the agents and Sessions;
//! every other subcommand is the small CLI the agents (and you) use to read and change the board.

mod config;
mod db;
mod runner;
mod sessions;

use anyhow::{Result, anyhow};
use axum::extract::{Path, Query, State, WebSocketUpgrade};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post, put};
use axum::{Json, Router};
use clap::{Parser, Subcommand};
use db::{Db, Patch};
use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::{BTreeMap, HashMap};
use std::io::Read;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use tokio::sync::Notify;
use tower_http::services::{ServeDir, ServeFile};

pub struct AppState {
    pub db: Mutex<Db>,
    pub running: Mutex<HashMap<i64, runner::Running>>,
    pub forced: Mutex<Vec<String>>,
    pub wake: Notify,
    sessions: Mutex<BTreeMap<u64, Arc<sessions::Session>>>,
    next_session: AtomicU64,
}

pub fn today_date() -> String {
    std::process::Command::new("date")
        .arg("+%F")
        .output()
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .unwrap_or_default()
}

fn open_db() -> Result<Db> {
    std::fs::create_dir_all(config::home())?;
    Db::open(&config::home().join("myboard.db"))
}

// ---------------------------------------------------------------- CLI

#[derive(Parser)]
#[command(name = "myboard", about = "MyBoard: a lean software factory run by Claude Code agents")]
struct Cli {
    #[command(subcommand)]
    cmd: Cmd,
}

#[derive(Subcommand)]
enum Cmd {
    /// Run the board, the agents and Sessions on 127.0.0.1
    Serve,
    /// List open items (--all for done and dropped too)
    List {
        #[arg(long)]
        all: bool,
    },
    /// Show one item with its events and children, as JSON
    Show { id: String },
    /// Create an item
    New {
        #[arg(long)]
        title: String,
        #[arg(long, default_value = "")]
        body: String,
        /// Read the body from a file, or - for stdin
        #[arg(long)]
        body_file: Option<String>,
        #[arg(long)]
        parent: Option<String>,
        #[arg(long, default_value = "story")]
        kind: String,
        #[arg(long, default_value = "spec")]
        stage: String,
        /// The project path; a story with --parent takes its parent's
        #[arg(long, default_value = "")]
        project: String,
        /// Comma separated ids this item waits on
        #[arg(long)]
        blocked_by: Option<String>,
    },
    /// Change an item
    Set {
        id: String,
        #[arg(long)]
        stage: Option<String>,
        #[arg(long)]
        title: Option<String>,
        #[arg(long)]
        kind: Option<String>,
        #[arg(long)]
        body_file: Option<String>,
        /// Read the spec from a file, or - for stdin
        #[arg(long)]
        spec_file: Option<String>,
        #[arg(long)]
        pr: Option<String>,
        #[arg(long)]
        blocked_by: Option<String>,
    },
    /// Add a note to an item's timeline
    Note { id: String, text: String },
    /// Ask the owner a question; the item waits until it is answered
    Ask { id: String, question: String },
    /// Read or write the Today page
    Today {
        /// Write today's page from a JSON file, or - for stdin
        #[arg(long)]
        set: Option<String>,
    },
}

fn read_text(file: &str) -> Result<String> {
    if file == "-" {
        let mut s = String::new();
        std::io::stdin().read_to_string(&mut s)?;
        Ok(s)
    } else {
        Ok(std::fs::read_to_string(file)?)
    }
}

fn ids(s: &str) -> Result<Vec<i64>> {
    s.split(',').filter(|x| !x.trim().is_empty()).map(db::parse_id).collect()
}

fn actor() -> String {
    std::env::var("MYBOARD_ACTOR").ok().filter(|s| !s.is_empty()).unwrap_or("you".into())
}

fn cli(cmd: Cmd) -> Result<()> {
    let mut d = open_db()?;
    let out = match cmd {
        Cmd::Serve => unreachable!(),
        Cmd::List { all } => json!(d.list(all)?.iter().map(|i| json!({
            "id": i.id, "kind": i.kind, "stage": i.stage, "title": i.title, "project": i.project, "parent": i.parent,
            "blocked_by": i.blocked_by, "pr_url": i.pr_url, "question": i.question}))
            .collect::<Vec<_>>()),
        Cmd::Show { id } => {
            let id = db::parse_id(&id)?;
            json!({"item": d.get(id)?, "events": d.events(id)?, "children": d.children(id)?})
        }
        Cmd::New { title, body, body_file, parent, kind, stage, project, blocked_by } => {
            let body = match body_file { Some(f) => read_text(&f)?, None => body };
            let parent = parent.map(|p| db::parse_id(&p)).transpose()?;
            let item = d.create(&kind, &stage, &title, &body, parent, &project, &actor())?;
            if let Some(b) = blocked_by {
                d.patch(item.id, &Patch { blocked_by: Some(ids(&b)?), ..Default::default() }, &actor())?;
            }
            json!({"id": item.id})
        }
        Cmd::Set { id, stage, title, kind, body_file, spec_file, pr, blocked_by } => {
            let p = Patch {
                stage,
                title,
                kind,
                body: body_file.map(|f| read_text(&f)).transpose()?,
                spec: spec_file.map(|f| read_text(&f)).transpose()?,
                pr_url: pr,
                blocked_by: blocked_by.map(|b| ids(&b)).transpose()?,
                ..Default::default()
            };
            let i = d.patch(db::parse_id(&id)?, &p, &actor())?;
            json!({"id": i.id, "stage": i.stage, "version": i.version})
        }
        Cmd::Note { id, text } => {
            d.event(db::parse_id(&id)?, "note", &actor(), &text)?;
            json!("ok")
        }
        Cmd::Ask { id, question } => {
            let i = d.patch(db::parse_id(&id)?, &Patch { question: Some(question), ..Default::default() }, &actor())?;
            json!({"id": i.id, "waiting": true})
        }
        Cmd::Today { set } => match set {
            Some(f) => {
                let v: Value = serde_json::from_str(&read_text(&f)?)?;
                d.set_today(&today_date(), &v)?;
                json!("ok")
            }
            None => d.today(&today_date())?,
        },
    };
    println!("{}", serde_json::to_string_pretty(&out)?);
    Ok(())
}

// ---------------------------------------------------------------- HTTP

struct ApiError(anyhow::Error);

impl<E: Into<anyhow::Error>> From<E> for ApiError {
    fn from(e: E) -> Self {
        ApiError(e.into())
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let msg = format!("{:#}", self.0);
        let code = if msg.starts_with("conflict") {
            StatusCode::CONFLICT
        } else if msg.starts_with("no ") {
            StatusCode::NOT_FOUND
        } else {
            StatusCode::BAD_REQUEST
        };
        (code, Json(json!({"error": msg}))).into_response()
    }
}

type Api = Result<Json<Value>, ApiError>;
type S = State<Arc<AppState>>;

#[derive(Deserialize)]
struct ListQ {
    all: Option<bool>,
}

async fn list_items(State(st): S, Query(q): Query<ListQ>) -> Api {
    Ok(Json(json!(st.db.lock().unwrap().list(q.all.unwrap_or(false))?)))
}

#[derive(Deserialize)]
struct NewItem {
    title: String,
    #[serde(default)]
    body: String,
    #[serde(default)]
    auto_ok: bool,
    project: String,
}

async fn new_item(State(st): S, Json(n): Json<NewItem>) -> Api {
    let mut d = st.db.lock().unwrap();
    let p = d.project(&n.project).map_err(|_| anyhow!("pick a project for this request"))?;
    let i = d.create("epic", "intake", n.title.trim(), &n.body, None, &p.path, "you")?;
    let i = d.patch(i.id, &Patch { auto_ok: Some(n.auto_ok), ..Default::default() }, "you")?;
    drop(d);
    kick(&st, &i.stage);
    Ok(Json(json!(i)))
}

/// Starts the agent that owns `stage` now, instead of at its next scheduled check.
fn kick(st: &AppState, stage: &str) {
    if let Some(role) = ["planner", "refiner", "worker"].into_iter().find(|r| runner::role_info(r).is_some_and(|(s, _)| s.contains(&stage))) {
        st.forced.lock().unwrap().push(role.into());
    }
    st.wake.notify_one();
}

async fn get_item(State(st): S, Path(id): Path<i64>) -> Api {
    let d = st.db.lock().unwrap();
    let item = d.get(id)?;
    let parent = item.parent.map(|p| d.get(p)).transpose()?;
    Ok(Json(json!({"item": item, "parent": parent, "events": d.events(id)?, "children": d.children(id)?})))
}

async fn patch_item(State(st): S, Path(id): Path<i64>, Json(p): Json<Patch>) -> Api {
    Ok(Json(json!(st.db.lock().unwrap().patch(id, &p, "you")?)))
}

#[derive(Deserialize)]
struct Act {
    action: String,
    #[serde(default)]
    body: String,
}

/// Your moves on an item: approve a spec, answer a question, send a spec or PR back with changes, comment, drop.
async fn act(State(st): S, Path(id): Path<i64>, Json(a): Json<Act>) -> Api {
    let mut d = st.db.lock().unwrap();
    let set = |stage: &str| Patch { stage: Some(stage.into()), ..Default::default() };
    if !a.body.trim().is_empty() {
        d.event(id, if a.action == "answer" { "answer" } else { "note" }, "you", a.body.trim())?;
    }
    let item = match a.action.as_str() {
        "approve" => d.patch(id, &set("ready"), "you")?,
        "answer" => d.patch(id, &Patch { question: Some(String::new()), ..Default::default() }, "you")?,
        // Your note goes back to the agent that owns the work: the Refiner for a spec, the Worker for a PR.
        "changes" => {
            if a.body.trim().is_empty() {
                return Err(anyhow!("write what you want changed").into());
            }
            let to = match d.get(id)?.stage.as_str() {
                "spec_review" => "spec",
                "pr" => "changes",
                s => return Err(anyhow!("nothing to send back from {s}").into()),
            };
            d.patch(id, &set(to), "you")?
        }
        "drop" => d.patch(id, &set("dropped"), "you")?,
        "comment" => d.get(id)?,
        other => return Err(anyhow!("unknown action {other}").into()),
    };
    drop(d);
    kick(&st, &item.stage);
    Ok(Json(json!(item)))
}

async fn agents(State(st): S) -> Api {
    let d = st.db.lock().unwrap();
    let running: Vec<i64> = st.running.lock().unwrap().keys().copied().collect();
    Ok(Json(json!({"agents": d.agents()?, "runs": d.runs(40)?, "running": running})))
}

#[derive(Deserialize)]
struct AgentSet {
    enabled: bool,
    every_min: i64,
    slots: i64,
}

async fn set_agent(State(st): S, Path(role): Path<String>, Json(a): Json<AgentSet>) -> Api {
    st.db.lock().unwrap().set_agent(&role, a.enabled, a.every_min, a.slots)?;
    st.wake.notify_one();
    Ok(Json(json!("ok")))
}

async fn run_agent(State(st): S, Path(role): Path<String>) -> Api {
    st.forced.lock().unwrap().push(role);
    st.wake.notify_one();
    Ok(Json(json!("ok")))
}

async fn stop_run(State(st): S, Path(id): Path<i64>) -> Api {
    if let Some(stop) = st.running.lock().unwrap().get_mut(&id).and_then(|r| r.stop.take()) {
        let _ = stop.send(());
    }
    Ok(Json(json!("ok")))
}

async fn run_log(Path(id): Path<i64>) -> Result<String, ApiError> {
    let s = std::fs::read(config::home().join("runs").join(format!("{id}.log"))).unwrap_or_default();
    let start = s.len().saturating_sub(200_000);
    Ok(String::from_utf8_lossy(&s[start..]).into_owned())
}

async fn get_today(State(st): S) -> Api {
    let date = today_date();
    Ok(Json(json!({"date": date, "day": st.db.lock().unwrap().today(&date)?})))
}

async fn put_today(State(st): S, Json(v): Json<Value>) -> Api {
    st.db.lock().unwrap().set_today(&today_date(), &v)?;
    Ok(Json(json!("ok")))
}

/// Settings and the setup checklist, run off the async threads because the checks shell out.
async fn setup() -> Api {
    let v = tokio::task::spawn_blocking(|| -> Result<Value> {
        let cfg = config::Config::load()?;
        let n = open_db()?.projects()?.iter().filter(|p| !p.missing).count();
        let checks = config::checks(&cfg, n);
        let ready = checks.iter().all(|c| c["ok"] == true);
        Ok(json!({"config": cfg, "home": config::home(), "checks": checks, "ready": ready}))
    })
    .await??;
    Ok(Json(v))
}

async fn save_config(State(st): S, Json(mut cfg): Json<config::Config>) -> Api {
    cfg.roots = cfg.roots.iter().map(|r| r.trim().to_string()).filter(|r| !r.is_empty()).collect();
    cfg.roots.dedup();
    if let Some(r) = cfg.roots.iter().find(|r| !config::expand(r).is_dir()) {
        return Err(anyhow!("{r} is not a folder").into());
    }
    let rescan = config::Config::load()?.roots != cfg.roots;
    cfg.save()?;
    if rescan {
        let st2 = st.clone();
        tokio::task::spawn_blocking(move || runner::scan(&st2)).await??;
    }
    st.wake.notify_one();
    setup().await
}

async fn projects(State(st): S) -> Api {
    Ok(Json(json!(st.db.lock().unwrap().projects()?)))
}

async fn scan_projects(State(st): S) -> Api {
    let st2 = st.clone();
    tokio::task::spawn_blocking(move || runner::scan(&st2)).await??;
    projects(State(st)).await
}

async fn set_project(State(st): S, Json(p): Json<db::Project>) -> Api {
    st.db.lock().unwrap().set_project(&p)?;
    projects(State(st)).await
}

/// The MCP servers Claude Code has for agent runs, from `claude mcp list`, run where the agents run.
async fn connectors() -> Api {
    let out = tokio::process::Command::new("claude")
        .args(["mcp", "list"])
        .current_dir(config::home())
        .output()
        .await?;
    let text = String::from_utf8_lossy(&out.stdout);
    let list: Vec<Value> = text
        .lines()
        .filter_map(|l| {
            let (name, rest) = l.split_once(": ")?;
            let (target, status) = rest.rsplit_once(" - ")?;
            let ok = status.contains('✔');
            let kind = if name.starts_with("claude.ai ") { "claude.ai" } else { "local" };
            let status = status.trim_start_matches(|c: char| !c.is_alphanumeric()).split(" — ").next().unwrap_or(status);
            Some(json!({"name": name.trim_start_matches("claude.ai "), "id": name, "kind": kind,
                        "target": target, "ok": ok, "status": status}))
        })
        .collect();
    Ok(Json(json!(list)))
}

#[derive(Deserialize)]
struct Login {
    id: String,
}

/// The sign-in link of one connector, from `claude mcp login <name> --no-browser`, which prints it and exits.
async fn connector_login(Json(l): Json<Login>) -> Api {
    let out = tokio::time::timeout(
        std::time::Duration::from_secs(30),
        tokio::process::Command::new("claude")
            .args(["mcp", "login", &l.id, "--no-browser"])
            .current_dir(config::home())
            .stdin(std::process::Stdio::null())
            .kill_on_drop(true)
            .output(),
    )
    .await
    .map_err(|_| anyhow!("claude mcp login took too long"))??;
    let text = format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
    // The link may be wrapped in a terminal hyperlink escape, which repeats it: take the first copy only.
    let url = text.find("https://").map(|i| {
        let rest = &text[i..];
        let end = rest[8..].find("https://").map(|j| j + 8).unwrap_or(rest.len());
        let end = rest[..end].find(|c: char| c.is_whitespace() || c == '\x1b' || c == '\x07').unwrap_or(end);
        rest[..end].to_string()
    });
    match url {
        Some(u) => Ok(Json(json!({"url": u}))),
        None => Err(anyhow!("{}", text.trim()).into()),
    }
}

async fn list_sessions(State(st): S) -> Api {
    let s = st.sessions.lock().unwrap();
    Ok(Json(json!(s.values().map(|s| json!({"alive": s.alive(), "info": s.info})).collect::<Vec<_>>())))
}

#[derive(Deserialize)]
struct NewSession {
    #[serde(default)]
    cwd: String,
    #[serde(default)]
    cmd: String,
    #[serde(default)]
    title: String,
    /// Typed into the session once it is ready, such as `/mcp`.
    #[serde(default)]
    input: String,
}

async fn new_session(State(st): S, Json(n): Json<NewSession>) -> Api {
    let id = st.next_session.fetch_add(1, Ordering::Relaxed);
    let cwd = if n.cwd.trim().is_empty() { "~".into() } else { n.cwd };
    let cmd = if n.cmd == "shell" { "shell" } else { "claude" };
    let title = if n.title.trim().is_empty() { format!("{cmd} {id}") } else { n.title };
    let s = sessions::spawn(id, &title, &cwd, cmd)?;
    st.sessions.lock().unwrap().insert(id, s.clone());
    if !n.input.trim().is_empty() {
        let (s2, input) = (s.clone(), n.input.trim().to_string());
        tokio::spawn(async move { s2.type_when_ready(&input).await });
    }
    Ok(Json(json!(s.info)))
}

async fn end_session(State(st): S, Path(id): Path<u64>) -> Api {
    if let Some(s) = st.sessions.lock().unwrap().remove(&id) {
        s.kill();
    }
    Ok(Json(json!("ok")))
}

async fn session_ws(State(st): S, Path(id): Path<u64>, ws: WebSocketUpgrade) -> Response {
    let s = st.sessions.lock().unwrap().get(&id).cloned();
    match s {
        Some(s) => ws.on_upgrade(move |sock| sessions::attach(s, sock)),
        None => StatusCode::NOT_FOUND.into_response(),
    }
}

async fn serve() -> Result<()> {
    let cfg = config::Config::load()?;
    let d = open_db()?;
    d.end_orphan_runs()?;
    // Items from before projects were all for the one repo of the old config.
    if !cfg.repo.trim().is_empty() {
        let repo = config::tilde(&config::expand(cfg.repo.trim()));
        d.0.execute("UPDATE items SET project=? WHERE project=''", [&repo])?;
        cfg.save()?;
    }
    let st = Arc::new(AppState {
        db: Mutex::new(d),
        running: Mutex::new(HashMap::new()),
        forced: Mutex::new(vec![]),
        wake: Notify::new(),
        sessions: Mutex::new(BTreeMap::new()),
        next_session: AtomicU64::new(1),
    });
    tokio::spawn(runner::scheduler(st.clone()));
    let ui = std::env::var("MYBOARD_UI").unwrap_or(concat!(env!("CARGO_MANIFEST_DIR"), "/ui/dist").into());
    let app = Router::new()
        .route("/api/items", get(list_items).post(new_item))
        .route("/api/items/{id}", get(get_item).patch(patch_item))
        .route("/api/items/{id}/act", post(act))
        .route("/api/agents", get(agents))
        .route("/api/agents/{role}", put(set_agent))
        .route("/api/agents/{role}/run", post(run_agent))
        .route("/api/runs/{id}/stop", post(stop_run))
        .route("/api/runs/{id}/log", get(run_log))
        .route("/api/today", get(get_today).put(put_today))
        .route("/api/setup", get(setup))
        .route("/api/config", put(save_config))
        .route("/api/projects", get(projects).put(set_project))
        .route("/api/projects/scan", post(scan_projects))
        .route("/api/connectors", get(connectors))
        .route("/api/connectors/login", post(connector_login))
        .route("/api/sessions", get(list_sessions).post(new_session))
        .route("/api/sessions/{id}", axum::routing::delete(end_session))
        .route("/api/sessions/{id}/ws", get(session_ws))
        .fallback_service(ServeDir::new(&ui).fallback(ServeFile::new(format!("{ui}/index.html"))))
        .with_state(st);
    let addr = format!("127.0.0.1:{}", cfg.port);
    println!("MyBoard on http://{addr}  (home {})", config::home().display());
    axum::serve(tokio::net::TcpListener::bind(&addr).await?, app).await?;
    Ok(())
}

#[tokio::main]
async fn main() -> Result<()> {
    match Cli::parse().cmd {
        Cmd::Serve => serve().await,
        cmd => tokio::task::block_in_place(|| cli(cmd)),
    }
}
