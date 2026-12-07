use std::{
    io::{self, BufRead, BufReader, Write},
    os::windows::process::CommandExt,
    path::Path,
    process::{Child, Command, Stdio},
    sync::mpsc::{self, Receiver, TryRecvError},
    thread,
    time::{Duration, Instant},
};

use tauri::Url;
use windows_sys::Win32::System::Threading::CREATE_NO_WINDOW;

use crate::job::Job;

const STARTUP_TIMEOUT: Duration = Duration::from_secs(120);
const SHUTDOWN_TIMEOUT: Duration = Duration::from_secs(8);
const POLL_INTERVAL: Duration = Duration::from_millis(50);

pub fn supervise(
    runtime: &Path,
    profile: &Path,
    stopping: Receiver<()>,
    on_ready: impl FnOnce(Url) -> io::Result<()>,
) -> io::Result<()> {
    let job = Job::new()?;
    let mut child = Command::new(runtime.join("node.exe"))
        .arg(runtime.join("host.mjs"))
        .current_dir(runtime)
        .env("DSH_HOME", profile)
        .env_remove("NODE_OPTIONS")
        .env_remove("NODE_PATH")
        .env_remove("ELECTRON_RUN_AS_NODE")
        .creation_flags(CREATE_NO_WINDOW)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()?;

    if let Err(error) = job.assign(&child) {
        let _ = child.kill();
        let _ = child.wait();
        return Err(error);
    }

    let output = child.stdout.take().expect("piped stdout");
    let (ready_url, readiness) = mpsc::sync_channel(1);
    thread::spawn(move || {
        let mut sent = false;
        for line in BufReader::new(output).lines().map_while(Result::ok) {
            if !sent {
                if let Some(url) = startup_url(&line) {
                    sent = true;
                    let _ = ready_url.send(url);
                }
            }
        }
    });

    // The Node wrapper cannot start the Harness or spawn children until it is in the job.
    child
        .stdin
        .as_mut()
        .expect("piped stdin")
        .write_all(b"start\n")?;
    let started = Instant::now();
    let mut pending = Some(on_ready);
    loop {
        if !matches!(stopping.try_recv(), Err(TryRecvError::Empty)) {
            return stop(child, job);
        }
        if let Some(status) = child.try_wait()? {
            return Err(io::Error::other(format!("Harness exited ({status})")));
        }
        if pending.is_some() {
            if let Ok(url) = readiness.try_recv() {
                pending.take().unwrap()(url)?;
            } else if started.elapsed() >= STARTUP_TIMEOUT {
                return Err(io::Error::new(
                    io::ErrorKind::TimedOut,
                    "Harness startup timed out",
                ));
            }
        }
        thread::sleep(POLL_INTERVAL);
    }
}

fn stop(mut child: Child, job: Job) -> io::Result<()> {
    if let Some(mut control) = child.stdin.take() {
        // EOF is a fallback when the launcher dies or the command cannot be sent.
        let _ = control.write_all(b"stop\n");
    }
    let started = Instant::now();
    loop {
        if let Some(status) = child.try_wait()? {
            return if status.success() {
                Ok(())
            } else {
                Err(io::Error::other(format!(
                    "Harness shutdown failed ({status})"
                )))
            };
        }
        if started.elapsed() >= SHUTDOWN_TIMEOUT {
            drop(job);
            child.wait()?;
            return Err(io::Error::new(
                io::ErrorKind::TimedOut,
                "Harness shutdown timed out",
            ));
        }
        thread::sleep(POLL_INTERVAL);
    }
}

fn startup_url(line: &str) -> Option<Url> {
    let url = Url::parse(line.strip_prefix("dsh web: ")?.split_whitespace().next()?).ok()?;
    if url.scheme() == "http"
        && url.host_str() == Some("127.0.0.1")
        && url.port().is_some()
        && url.username().is_empty()
        && url.password().is_none()
    {
        return Some(url);
    }
    None
}
