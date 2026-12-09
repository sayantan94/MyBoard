//! The board: items, their events, agent settings, runs and the Today page, in one SQLite file.
//! The server and the `myboard` CLI that agents call both open it; WAL plus a busy timeout keeps them apart.

use anyhow::{Result, anyhow, bail};
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

/// Stages of an item, in order. An epic uses intake → planned → done; a story uses spec → … → done.
pub const STAGES: &[&str] = &[
    "intake", "planned", "spec", "spec_review", "ready", "building", "pr", "changes", "done", "dropped",
];
/// A lease whose heartbeat is older than this is stale and its item can be claimed again.
pub const STALE_MS: i64 = 2 * 3600 * 1000;

pub fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_millis() as i64
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Item {
    pub id: i64,
    pub kind: String,
    pub stage: String,
    pub title: String,
    pub body: String,
    pub spec: String,
    pub parent: Option<i64>,
    pub blocked_by: Vec<i64>,
    pub pr_url: Option<String>,
    pub question: Option<String>,
    pub auto_ok: bool,
    pub version: i64,
    pub lease: Option<String>,
    pub updated: i64,
    pub needs_you: bool,
    /// The repo this item is for, as a path such as `~/code/app`. Stories take their epic's.
    pub project: String,
}

/// A git repo found under one of the scanned folders. `edited` keeps your base and test over what a scan detects.
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Project {
    pub path: String,
    pub name: String,
    pub base: String,
    pub test: String,
    #[serde(default)]
    pub build: String,
    /// GitHub `owner/name` of origin; empty when there is none and the Worker cannot open PRs.
    #[serde(default)]
    pub remote: String,
    /// Not found by the last scan.
    #[serde(default)]
    pub missing: bool,
}

#[derive(Serialize, Debug)]
pub struct Event {
    pub id: i64,
    pub item: i64,
    pub kind: String,
    pub actor: String,
    pub body: String,
    pub created: i64,
}

/// The fields a patch may change. `None` leaves a field as it is; an empty string clears pr_url or question.
#[derive(Deserialize, Default, Debug)]
pub struct Patch {
    pub version: Option<i64>,
    pub kind: Option<String>,
    pub stage: Option<String>,
    pub title: Option<String>,
    pub body: Option<String>,
    pub spec: Option<String>,
    pub parent: Option<i64>,
    pub blocked_by: Option<Vec<i64>>,
    pub pr_url: Option<String>,
    pub question: Option<String>,
    pub auto_ok: Option<bool>,
}

pub struct Db(pub Connection);

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS items(
  id INTEGER PRIMARY KEY, kind TEXT NOT NULL, stage TEXT NOT NULL, title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '', spec TEXT NOT NULL DEFAULT '', parent INTEGER,
  blocked_by TEXT NOT NULL DEFAULT '[]', pr_url TEXT, question TEXT, auto_ok INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL DEFAULT 1, lease TEXT, lease_at INTEGER,
  created INTEGER NOT NULL, updated INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS events(
  id INTEGER PRIMARY KEY, item INTEGER NOT NULL, kind TEXT NOT NULL, actor TEXT NOT NULL,
  body TEXT NOT NULL, created INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS events_item ON events(item);
CREATE TABLE IF NOT EXISTS agents(
  role TEXT PRIMARY KEY, enabled INTEGER NOT NULL, every_min INTEGER NOT NULL,
  slots INTEGER NOT NULL, last_start INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS runs(
  id INTEGER PRIMARY KEY, role TEXT NOT NULL, slot TEXT NOT NULL, item INTEGER,
  started INTEGER NOT NULL, ended INTEGER, status TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS today(date TEXT PRIMARY KEY, json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS projects(
  path TEXT PRIMARY KEY, name TEXT NOT NULL, base TEXT NOT NULL, test TEXT NOT NULL, build TEXT NOT NULL DEFAULT '',
  remote TEXT NOT NULL DEFAULT '', missing INTEGER NOT NULL DEFAULT 0, edited INTEGER NOT NULL DEFAULT 0);
INSERT OR IGNORE INTO agents VALUES
  ('planner',0,15,1,0),('refiner',0,15,2,0),('worker',0,15,2,0),('reconciler',1,5,1,0),('assistant',0,60,1,0);
";

const COLS: &str = "id,kind,stage,title,body,spec,parent,blocked_by,pr_url,question,auto_ok,version,lease,lease_at,updated,project";

fn row_item(r: &rusqlite::Row) -> rusqlite::Result<Item> {
    let stage: String = r.get(2)?;
    let question: Option<String> = r.get(9)?;
    let lease_at: Option<i64> = r.get(13)?;
    let lease: Option<String> = r.get::<_, Option<String>>(12)?.filter(|_| lease_at.is_some_and(|t| now() - t < STALE_MS));
    Ok(Item {
        id: r.get(0)?,
        kind: r.get(1)?,
        needs_you: question.is_some() || stage == "spec_review" || stage == "pr",
        stage,
        title: r.get(3)?,
        body: r.get(4)?,
        spec: r.get(5)?,
        parent: r.get(6)?,
        blocked_by: serde_json::from_str(&r.get::<_, String>(7)?).unwrap_or_default(),
        pr_url: r.get(8)?,
        question,
        auto_ok: r.get(10)?,
        version: r.get(11)?,
        lease,
        updated: r.get(14)?,
        project: r.get(15)?,
    })
}

/// Accepts `7`, `MB-7` or `fl-7`.
pub fn parse_id(s: &str) -> Result<i64> {
    let t = s.trim().trim_start_matches(|c: char| c.is_ascii_alphabetic() || c == '-' || c == '#');
    t.parse().map_err(|_| anyhow!("not an item id: {s}"))
}

impl Db {
    pub fn open(path: &Path) -> Result<Db> {
        let c = Connection::open(path)?;
        c.busy_timeout(std::time::Duration::from_secs(10))?;
        c.execute_batch("PRAGMA journal_mode=WAL;")?;
        c.execute_batch(SCHEMA)?;
        // Boards from before projects: add the column; the server fills it from the old single repo.
        let has: bool = c.prepare("SELECT 1 FROM pragma_table_info('items') WHERE name='project'")?.exists([])?;
        if !has {
            c.execute_batch("ALTER TABLE items ADD COLUMN project TEXT NOT NULL DEFAULT ''")?;
        }
        Ok(Db(c))
    }

    pub fn list(&self, all: bool) -> Result<Vec<Item>> {
        let sql = format!(
            "SELECT {COLS} FROM items {} ORDER BY id",
            if all { "" } else { "WHERE stage NOT IN ('done','dropped')" }
        );
        let mut st = self.0.prepare(&sql)?;
        let v = st.query_map([], row_item)?.collect::<rusqlite::Result<_>>()?;
        Ok(v)
    }

    pub fn get(&self, id: i64) -> Result<Item> {
        self.0
            .query_row(&format!("SELECT {COLS} FROM items WHERE id=?"), [id], row_item)
            .optional()?
            .ok_or_else(|| anyhow!("no item MB-{id}"))
    }

    pub fn children(&self, id: i64) -> Result<Vec<Item>> {
        let mut st = self.0.prepare(&format!("SELECT {COLS} FROM items WHERE parent=? ORDER BY id"))?;
        let v = st.query_map([id], row_item)?.collect::<rusqlite::Result<_>>()?;
        Ok(v)
    }

    pub fn events(&self, id: i64) -> Result<Vec<Event>> {
        let mut st = self.0.prepare("SELECT id,item,kind,actor,body,created FROM events WHERE item=? ORDER BY id")?;
        let v = st
            .query_map([id], |r| {
                Ok(Event { id: r.get(0)?, item: r.get(1)?, kind: r.get(2)?, actor: r.get(3)?, body: r.get(4)?, created: r.get(5)? })
            })?
            .collect::<rusqlite::Result<_>>()?;
        Ok(v)
    }

    pub fn event(&self, item: i64, kind: &str, actor: &str, body: &str) -> Result<()> {
        self.0.execute(
            "INSERT INTO events(item,kind,actor,body,created) VALUES(?,?,?,?,?)",
            params![item, kind, actor, body, now()],
        )?;
        self.0.execute("UPDATE items SET updated=? WHERE id=?", params![now(), item])?;
        Ok(())
    }

    /// Creates an item. A story with no project of its own takes its parent's.
    pub fn create(&self, kind: &str, stage: &str, title: &str, body: &str, parent: Option<i64>, project: &str, actor: &str) -> Result<Item> {
        check_stage(stage)?;
        let project = match (project.trim(), parent) {
            ("", Some(p)) => self.get(p)?.project,
            (p, _) => p.to_string(),
        };
        let t = now();
        self.0.execute(
            "INSERT INTO items(kind,stage,title,body,parent,project,created,updated) VALUES(?,?,?,?,?,?,?,?)",
            params![kind, stage, title, body, parent, project, t, t],
        )?;
        let id = self.0.last_insert_rowid();
        self.event(id, "created", actor, &format!("{kind} in {stage}"))?;
        self.get(id)
    }

    /// Applies a patch. With `version` set, it only commits when the stored version still matches (409 otherwise).
    pub fn patch(&mut self, id: i64, p: &Patch, actor: &str) -> Result<Item> {
        let tx = self.0.transaction()?;
        let cur = tx
            .query_row(&format!("SELECT {COLS} FROM items WHERE id=?"), [id], row_item)
            .optional()?
            .ok_or_else(|| anyhow!("no item MB-{id}"))?;
        if let Some(v) = p.version {
            if v != cur.version {
                bail!("conflict: MB-{id} is at version {}, not {v}", cur.version);
            }
        }
        if let Some(s) = &p.stage {
            check_stage(s)?;
        }
        let opt = |s: &Option<String>, old: &Option<String>| match s {
            Some(x) if x.is_empty() => None,
            Some(x) => Some(x.clone()),
            None => old.clone(),
        };
        let blocked = p.blocked_by.clone().unwrap_or(cur.blocked_by.clone());
        tx.execute(
            "UPDATE items SET kind=?,stage=?,title=?,body=?,spec=?,parent=?,blocked_by=?,pr_url=?,question=?,auto_ok=?,
             version=version+1,updated=? WHERE id=?",
            params![
                p.kind.as_ref().unwrap_or(&cur.kind),
                p.stage.as_ref().unwrap_or(&cur.stage),
                p.title.as_ref().unwrap_or(&cur.title),
                p.body.as_ref().unwrap_or(&cur.body),
                p.spec.as_ref().unwrap_or(&cur.spec),
                p.parent.or(cur.parent),
                serde_json::to_string(&blocked)?,
                opt(&p.pr_url, &cur.pr_url),
                opt(&p.question, &cur.question),
                p.auto_ok.unwrap_or(cur.auto_ok),
                now(),
                id
            ],
        )?;
        let mut log = vec![];
        if let Some(s) = p.stage.as_ref().filter(|s| **s != cur.stage) {
            log.push(("stage", format!("{} → {s}", cur.stage)));
        }
        if p.spec.as_ref().is_some_and(|s| *s != cur.spec) {
            log.push(("spec", "spec updated".into()));
        }
        if let Some(u) = p.pr_url.as_ref().filter(|u| !u.is_empty()) {
            log.push(("pr", u.clone()));
        }
        if let Some(q) = p.question.as_ref().filter(|q| !q.is_empty()) {
            log.push(("question", q.clone()));
        }
        for (k, b) in log {
            tx.execute(
                "INSERT INTO events(item,kind,actor,body,created) VALUES(?,?,?,?,?)",
                params![id, k, actor, b, now()],
            )?;
        }
        tx.commit()?;
        self.get(id)
    }

    /// Claims the first open, unblocked, unleased item in one of `stages`, for `holder`. None when nothing is free.
    pub fn claim_next(&mut self, stages: &[&str], holder: &str) -> Result<Option<Item>> {
        let tx = self.0.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let list = stages.iter().map(|s| format!("'{s}'")).collect::<Vec<_>>().join(",");
        let mut picked = None;
        {
            let mut st = tx.prepare(&format!(
                "SELECT {COLS} FROM items WHERE stage IN ({list}) AND question IS NULL
                 AND (lease IS NULL OR lease_at < ?) ORDER BY id"
            ))?;
            let cands: Vec<Item> = st.query_map([now() - STALE_MS], row_item)?.collect::<rusqlite::Result<_>>()?;
            for c in cands {
                let open_blockers: i64 = tx.query_row(
                    "SELECT count(*) FROM items, json_each(?) j WHERE items.id=j.value AND stage NOT IN ('done','dropped')",
                    [serde_json::to_string(&c.blocked_by)?],
                    |r| r.get(0),
                )?;
                if open_blockers == 0 {
                    picked = Some(c);
                    break;
                }
            }
        }
        let Some(item) = picked else { return Ok(None) };
        tx.execute(
            "UPDATE items SET lease=?,lease_at=?,version=version+1 WHERE id=?",
            params![holder, now(), item.id],
        )?;
        tx.execute(
            "INSERT INTO events(item,kind,actor,body,created) VALUES(?,'claim',?,?,?)",
            params![item.id, holder, format!("claimed in {}", item.stage), now()],
        )?;
        tx.commit()?;
        Ok(Some(self.get(item.id)?))
    }

    pub fn heartbeat(&self, id: i64, holder: &str) -> Result<()> {
        self.0.execute("UPDATE items SET lease_at=? WHERE id=? AND lease=?", params![now(), id, holder])?;
        Ok(())
    }

    pub fn release(&self, id: i64, holder: &str, why: &str) -> Result<()> {
        let n = self.0.execute(
            "UPDATE items SET lease=NULL,lease_at=NULL,version=version+1 WHERE id=? AND lease=?",
            params![id, holder],
        )?;
        if n > 0 {
            self.event(id, "release", holder, why)?;
        }
        Ok(())
    }

    // Agents and runs.

    pub fn agents(&self) -> Result<Vec<Value>> {
        let mut st = self.0.prepare("SELECT role,enabled,every_min,slots,last_start FROM agents")?;
        let v = st
            .query_map([], |r| {
                Ok(json!({"role": r.get::<_, String>(0)?, "enabled": r.get::<_, bool>(1)?, "every_min": r.get::<_, i64>(2)?,
                          "slots": r.get::<_, i64>(3)?, "last_start": r.get::<_, i64>(4)?}))
            })?
            .collect::<rusqlite::Result<_>>()?;
        Ok(v)
    }

    pub fn set_agent(&self, role: &str, enabled: bool, every_min: i64, slots: i64) -> Result<()> {
        let n = self.0.execute(
            "UPDATE agents SET enabled=?,every_min=?,slots=? WHERE role=?",
            params![enabled, every_min.max(1), slots.clamp(1, 8), role],
        )?;
        if n == 0 {
            bail!("no agent role {role}");
        }
        Ok(())
    }

    pub fn touch_agent(&self, role: &str, at: i64) -> Result<()> {
        self.0.execute("UPDATE agents SET last_start=? WHERE role=?", params![at, role])?;
        Ok(())
    }

    pub fn start_run(&self, role: &str, slot: &str, item: Option<i64>) -> Result<i64> {
        self.0.execute(
            "INSERT INTO runs(role,slot,item,started,status) VALUES(?,?,?,?,'running')",
            params![role, slot, item, now()],
        )?;
        Ok(self.0.last_insert_rowid())
    }

    pub fn end_run(&self, id: i64, status: &str) -> Result<()> {
        self.0.execute("UPDATE runs SET ended=?,status=? WHERE id=?", params![now(), status, id])?;
        Ok(())
    }

    pub fn runs(&self, limit: i64) -> Result<Vec<Value>> {
        let mut st = self.0.prepare("SELECT id,role,slot,item,started,ended,status FROM runs ORDER BY id DESC LIMIT ?")?;
        let v = st
            .query_map([limit], |r| {
                Ok(json!({"id": r.get::<_, i64>(0)?, "role": r.get::<_, String>(1)?, "slot": r.get::<_, String>(2)?,
                          "item": r.get::<_, Option<i64>>(3)?, "started": r.get::<_, i64>(4)?,
                          "ended": r.get::<_, Option<i64>>(5)?, "status": r.get::<_, String>(6)?}))
            })?
            .collect::<rusqlite::Result<_>>()?;
        Ok(v)
    }

    /// Runs left as `running` by a server that stopped are over.
    pub fn end_orphan_runs(&self) -> Result<()> {
        self.0.execute("UPDATE runs SET status='lost',ended=? WHERE status='running'", [now()])?;
        self.0.execute("UPDATE items SET lease=NULL,lease_at=NULL WHERE lease IS NOT NULL", [])?;
        Ok(())
    }

    // Projects.

    pub fn projects(&self) -> Result<Vec<Project>> {
        let mut st = self.0.prepare("SELECT path,name,base,test,build,remote,missing FROM projects ORDER BY name COLLATE NOCASE, path")?;
        let v = st
            .query_map([], |r| {
                Ok(Project { path: r.get(0)?, name: r.get(1)?, base: r.get(2)?, test: r.get(3)?, build: r.get(4)?,
                             remote: r.get(5)?, missing: r.get(6)? })
            })?
            .collect::<rusqlite::Result<_>>()?;
        Ok(v)
    }

    pub fn project(&self, path: &str) -> Result<Project> {
        self.projects()?.into_iter().find(|p| p.path == path).ok_or_else(|| anyhow!("no project {path}"))
    }

    /// Records a scan: adds new repos, refreshes detected values you have not edited, marks the rest missing.
    pub fn sync_projects(&mut self, found: &[crate::config::Found]) -> Result<()> {
        let tx = self.0.transaction()?;
        tx.execute("UPDATE projects SET missing=1", [])?;
        for f in found {
            tx.execute(
                "INSERT INTO projects(path,name,base,test,remote) VALUES(?1,?2,?3,?4,?5)
                 ON CONFLICT(path) DO UPDATE SET name=?2, remote=?5, missing=0,
                   base=CASE WHEN edited THEN base ELSE ?3 END, test=CASE WHEN edited THEN test ELSE ?4 END",
                params![f.path, f.name, f.base, f.test, f.remote],
            )?;
        }
        tx.commit()?;
        Ok(())
    }

    /// Your own base, test and build for a project. Later scans keep them.
    pub fn set_project(&self, p: &Project) -> Result<()> {
        let n = self.0.execute(
            "UPDATE projects SET base=?,test=?,build=?,edited=1 WHERE path=?",
            params![p.base.trim(), p.test.trim(), p.build.trim(), p.path],
        )?;
        if n == 0 {
            bail!("no project {}", p.path);
        }
        Ok(())
    }

    // Today.

    pub fn today(&self, date: &str) -> Result<Value> {
        let s: Option<String> = self.0.query_row("SELECT json FROM today WHERE date=?", [date], |r| r.get(0)).optional()?;
        Ok(s.and_then(|s| serde_json::from_str(&s).ok()).unwrap_or(Value::Null))
    }

    pub fn set_today(&self, date: &str, v: &Value) -> Result<()> {
        self.0.execute("INSERT OR REPLACE INTO today(date,json) VALUES(?,?)", params![date, v.to_string()])?;
        Ok(())
    }
}

fn check_stage(s: &str) -> Result<()> {
    if STAGES.contains(&s) { Ok(()) } else { bail!("unknown stage {s}; one of {}", STAGES.join(", ")) }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn db() -> Db {
        Db::open(Path::new(":memory:")).unwrap()
    }

    #[test]
    fn claim_skips_blocked_leased_and_questioned_items() {
        let mut d = db();
        let a = d.create("story", "ready", "a", "", None, "", "you").unwrap();
        let b = d.create("story", "ready", "b", "", None, "", "you").unwrap();
        d.patch(b.id, &Patch { blocked_by: Some(vec![a.id]), ..Default::default() }, "you").unwrap();
        let got = d.claim_next(&["ready"], "w1").unwrap().unwrap();
        assert_eq!(got.id, a.id);
        assert!(d.claim_next(&["ready"], "w2").unwrap().is_none(), "b is blocked, a is leased");
        d.patch(a.id, &Patch { stage: Some("done".into()), ..Default::default() }, "w1").unwrap();
        d.release(a.id, "w1", "done").unwrap();
        d.patch(b.id, &Patch { question: Some("which way?".into()), ..Default::default() }, "w1").unwrap();
        assert!(d.claim_next(&["ready"], "w2").unwrap().is_none(), "b waits on a question");
        d.patch(b.id, &Patch { question: Some("".into()), ..Default::default() }, "you").unwrap();
        assert_eq!(d.claim_next(&["ready"], "w2").unwrap().unwrap().id, b.id);
    }

    #[test]
    fn stale_version_is_a_conflict() {
        let mut d = db();
        let a = d.create("story", "spec", "a", "", None, "", "you").unwrap();
        d.patch(a.id, &Patch { version: Some(a.version), title: Some("x".into()), ..Default::default() }, "you").unwrap();
        let e = d.patch(a.id, &Patch { version: Some(a.version), ..Default::default() }, "you").unwrap_err();
        assert!(e.to_string().starts_with("conflict"));
    }

    #[test]
    fn stories_take_their_epics_project_and_scans_keep_your_edits() {
        let mut d = db();
        let e = d.create("epic", "intake", "e", "", None, "~/code/app", "you").unwrap();
        assert_eq!(d.create("story", "spec", "s", "", Some(e.id), "", "p1").unwrap().project, "~/code/app");
        let f = |test: &str| crate::config::Found {
            path: "~/code/app".into(), name: "app".into(), base: "main".into(), test: test.into(), remote: "me/app".into(),
        };
        d.sync_projects(&[f("npm test")]).unwrap();
        let mut p = d.project("~/code/app").unwrap();
        p.test = "pnpm test".into();
        d.set_project(&p).unwrap();
        d.sync_projects(&[f("npm test")]).unwrap();
        assert_eq!(d.project("~/code/app").unwrap().test, "pnpm test");
        d.sync_projects(&[]).unwrap();
        assert!(d.project("~/code/app").unwrap().missing);
    }

    #[test]
    fn parse_ids() {
        assert_eq!(parse_id("MB-12").unwrap(), 12);
        assert_eq!(parse_id("7").unwrap(), 7);
        assert!(parse_id("x").is_err());
    }
}
