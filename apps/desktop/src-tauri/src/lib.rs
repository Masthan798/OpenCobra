/// Sample Tauri command: returns a greeting.
#[tauri::command]
fn greet(name: &str) -> String {
    format!("Hello, {}! Welcome to OpenCobra.", name)
}

/// Standard Tauri v2 application entry point.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![greet])
        .run(tauri::generate_context!())
        .expect("error while running OpenCobra desktop app");
}
