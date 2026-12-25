use serde_json::Value;
use std::{fs, path::PathBuf};
use tauri::{AppHandle, Manager};

fn data_file(app: &AppHandle) -> Result<PathBuf, String> {
    #[cfg(target_os = "windows")]
    let dir = {
        let base = std::env::var_os("LOCALAPPDATA")
            .map(PathBuf::from)
            .ok_or_else(|| "Windows LOCALAPPDATA is unavailable".to_string())?;
        base.join("BukApp")
    };

    #[cfg(not(target_os = "windows"))]
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;

    fs::create_dir_all(&dir).map_err(|e| format!("Could not create Buk data folder: {e}"))?;
    Ok(dir.join("logbook-data.json"))
}

#[tauri::command]
fn local_state_path(app: AppHandle) -> Result<String, String> {
    Ok(data_file(&app)?.to_string_lossy().into_owned())
}

#[tauri::command]
fn load_local_state(app: AppHandle) -> Result<Option<String>, String> {
    let path = data_file(&app)?;
    match fs::read_to_string(path) {
        Ok(contents) => {
            serde_json::from_str::<Value>(&contents)
                .map_err(|e| format!("Buk's local JSON backup is invalid and was not changed: {e}"))?;
            Ok(Some(contents))
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("Could not read Buk's local backup: {e}")),
    }
}

#[tauri::command]
fn save_local_state(app: AppHandle, json: String) -> Result<(), String> {
    serde_json::from_str::<Value>(&json)
        .map_err(|e| format!("Refusing to save invalid JSON: {e}"))?;
    let path = data_file(&app)?;
    let temp = path.with_extension("json.tmp");
    fs::write(&temp, json).map_err(|e| format!("Could not write temporary backup: {e}"))?;
    let previous = path.with_extension("json.previous");
    if previous.exists() {
        fs::remove_file(&previous).map_err(|e| format!("Could not clear previous backup staging file: {e}"))?;
    }
    let had_previous = path.exists();
    if had_previous {
        fs::rename(&path, &previous).map_err(|e| format!("Could not stage the existing backup safely: {e}"))?;
    }
    if let Err(error) = fs::rename(&temp, &path) {
        if had_previous {
            let _ = fs::rename(&previous, &path);
        }
        let _ = fs::remove_file(&temp);
        return Err(format!("Could not finalize local backup; previous data was restored: {error}"));
    }
    if had_previous {
        let _ = fs::remove_file(&previous);
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            local_state_path,
            load_local_state,
            save_local_state
        ])
        .run(tauri::generate_context!())
        .expect("error while running Buk");
}
