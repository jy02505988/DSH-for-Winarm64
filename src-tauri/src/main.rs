#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod host;
mod job;

use std::{
    io,
    sync::{mpsc, Arc, Mutex},
    thread,
};

use tauri::{
    webview::NewWindowResponse, Manager, Url, WebviewUrl, WebviewWindowBuilder, WindowEvent,
};

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            let runtime = std::env::current_exe()?
                .parent()
                .ok_or_else(|| io::Error::other("The application has no parent directory"))?
                .join("runtime");
            let data = match std::env::var_os("HARNESS_SPARK_DATA_DIR") {
                Some(value) if std::path::Path::new(&value).is_absolute() => value.into(),
                Some(_) => {
                    return Err(io::Error::other("HARNESS_SPARK_DATA_DIR must be absolute").into())
                }
                None => app.path().app_local_data_dir()?,
            };
            let profile = data.join("profile");
            let webview_data = data.join("webview");
            std::fs::create_dir_all(&profile)?;
            std::fs::create_dir_all(&webview_data)?;

            let origin = Arc::new(Mutex::new(None::<Url>));
            let navigation_origin = Arc::clone(&origin);
            let window =
                WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                    .title("Harness for RTX Spark")
                    .inner_size(1120.0, 780.0)
                    .min_inner_size(680.0, 480.0)
                    .data_directory(webview_data)
                    .disable_drag_drop_handler()
                    .on_navigation(move |url| {
                        is_startup_page(url)
                            || navigation_origin
                                .lock()
                                .unwrap()
                                .as_ref()
                                .is_some_and(|allowed| url.origin() == allowed.origin())
                    })
                    .on_new_window(|_, _| NewWindowResponse::Deny)
                    .build()?;

            let (stop, stopping) = mpsc::channel();
            window.on_window_event(move |event| {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    if stop.send(()).is_ok() {
                        api.prevent_close();
                    }
                }
            });

            let app_handle = app.handle().clone();
            thread::spawn(move || {
                let result = host::supervise(&runtime, &profile, stopping, |url| {
                    *origin.lock().unwrap() = Some(url.clone());
                    window.navigate(url).map_err(io::Error::other)
                });
                match result {
                    Ok(()) => app_handle.exit(0),
                    Err(error) => {
                        let _ = std::fs::write(data.join("host-error.txt"), error.to_string());
                        let _ = window
                            .navigate(Url::parse("http://tauri.localhost/error.html").unwrap());
                    }
                }
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("The Harness desktop shell could not start");
}

fn is_startup_page(url: &Url) -> bool {
    url.scheme() == "http" && url.host_str() == Some("tauri.localhost") && url.port().is_none()
}
