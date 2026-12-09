//! Sessions: Claude Code (or a shell) in a pseudo-terminal, streamed to xterm.js in the browser over a websocket.
//! A session outlives the tab: reopening it replays the scrollback and attaches again.

use axum::extract::ws::{Message, WebSocket};
use futures_util::{SinkExt, StreamExt};
use portable_pty::{Child, CommandBuilder, MasterPty, PtySize, native_pty_system};
use serde::Serialize;
use std::io::{Read, Write};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tokio::sync::broadcast;

const SCROLLBACK: usize = 512 * 1024;

pub struct Session {
    pub info: Info,
    writer: Mutex<Box<dyn Write + Send>>,
    master: Mutex<Box<dyn MasterPty + Send>>,
    child: Mutex<Box<dyn Child + Send + Sync>>,
    buf: Mutex<Vec<u8>>,
    tx: broadcast::Sender<Vec<u8>>,
    alive: AtomicBool,
}

#[derive(Serialize, Clone)]
pub struct Info {
    pub id: u64,
    pub title: String,
    pub cwd: String,
    pub cmd: String,
    pub created: i64,
}

impl Session {
    pub fn alive(&self) -> bool {
        self.alive.load(Ordering::Relaxed)
    }

    /// Types `text` once the program has drawn its screen and gone quiet, e.g. `/mcp` into a fresh Claude Code.
    pub async fn type_when_ready(&self, text: &str) {
        let mut last = 0;
        for _ in 0..40 {
            tokio::time::sleep(std::time::Duration::from_millis(500)).await;
            let len = self.buf.lock().unwrap().len();
            if len > 0 && len == last {
                break;
            }
            last = len;
        }
        let _ = self.writer.lock().unwrap().write_all(text.as_bytes());
        tokio::time::sleep(std::time::Duration::from_millis(300)).await;
        let _ = self.writer.lock().unwrap().write_all(b"\r");
    }

    pub fn kill(&self) {
        let _ = self.child.lock().unwrap().kill();
    }
}

pub fn spawn(id: u64, title: &str, cwd: &str, cmd: &str) -> anyhow::Result<Arc<Session>> {
    let pty = native_pty_system().openpty(PtySize { rows: 30, cols: 100, pixel_width: 0, pixel_height: 0 })?;
    let mut c = if cmd == "shell" {
        CommandBuilder::new(std::env::var("SHELL").unwrap_or("/bin/zsh".into()))
    } else {
        CommandBuilder::new("claude")
    };
    let dir = crate::config::expand(cwd);
    c.cwd(&dir);
    c.env("TERM", "xterm-256color");
    c.env("MYBOARD_HOME", crate::config::home());
    if let Ok(exe) = std::env::current_exe() {
        c.env("PATH", format!("{}:{}", exe.parent().unwrap().display(), std::env::var("PATH").unwrap_or_default()));
    }
    let child = pty.slave.spawn_command(c)?;
    drop(pty.slave);
    let mut reader = pty.master.try_clone_reader()?;
    let (tx, _) = broadcast::channel(256);
    let s = Arc::new(Session {
        info: Info { id, title: title.into(), cwd: dir.display().to_string(), cmd: cmd.into(), created: crate::db::now() },
        writer: Mutex::new(pty.master.take_writer()?),
        master: Mutex::new(pty.master),
        child: Mutex::new(child),
        buf: Mutex::new(Vec::new()),
        tx,
        alive: AtomicBool::new(true),
    });
    let s2 = s.clone();
    std::thread::spawn(move || {
        let mut chunk = [0u8; 8192];
        loop {
            match reader.read(&mut chunk) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    let mut buf = s2.buf.lock().unwrap();
                    buf.extend_from_slice(&chunk[..n]);
                    if buf.len() > SCROLLBACK {
                        let cut = buf.len() - SCROLLBACK;
                        buf.drain(..cut);
                    }
                    let _ = s2.tx.send(chunk[..n].to_vec());
                }
            }
        }
        s2.alive.store(false, Ordering::Relaxed);
        let _ = s2.tx.send(b"\r\n[session ended]\r\n".to_vec());
    });
    Ok(s)
}

/// Client frames are JSON: `{"i": "keys"}` for input, `{"r": [cols, rows]}` for a resize.
pub async fn attach(s: Arc<Session>, ws: WebSocket) {
    let (mut out, mut inp) = ws.split();
    let (snapshot, mut rx) = {
        let buf = s.buf.lock().unwrap();
        (buf.clone(), s.tx.subscribe())
    };
    if out.send(Message::Binary(snapshot.into())).await.is_err() {
        return;
    }
    loop {
        tokio::select! {
            m = rx.recv() => match m {
                Ok(bytes) => if out.send(Message::Binary(bytes.into())).await.is_err() { break },
                Err(broadcast::error::RecvError::Lagged(_)) => continue,
                Err(_) => break,
            },
            m = inp.next() => match m {
                Some(Ok(Message::Text(t))) => {
                    let Ok(v) = serde_json::from_str::<serde_json::Value>(&t) else { continue };
                    if let Some(i) = v["i"].as_str() {
                        let _ = s.writer.lock().unwrap().write_all(i.as_bytes());
                    } else if let (Some(c), Some(r)) = (v["r"][0].as_u64(), v["r"][1].as_u64()) {
                        let size = PtySize { cols: c as u16, rows: r as u16, pixel_width: 0, pixel_height: 0 };
                        let _ = s.master.lock().unwrap().resize(size);
                    }
                }
                Some(Ok(_)) => {}
                _ => break,
            },
        }
    }
}
