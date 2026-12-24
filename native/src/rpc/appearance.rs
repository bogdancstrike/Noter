//! Whether the desktop is in light or dark mode, for the "System" theme:
//! `systemScheme`, asked of these sources in this
//! order (gsettings color-scheme, then gtk-theme; KDE's kdeglobals;
//! GTK_THEME), since WebKitGTK on GTK 3 does not hear the freedesktop
//! setting itself.

#[cfg(not(windows))]
fn run(program: &str, args: &[&str]) -> String {
    let mut command = std::process::Command::new(program);
    command.args(args).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::null());
    match super::child::run(command, None, crate::limits::DESKTOP) {
        Ok(out) if out.code == 0 => crate::js::trim(&String::from_utf8_lossy(&out.stdout)).to_string(),
        _ => String::new(),
    }
}

/// `schemeFrom(text)`.
pub fn scheme_from(text: &str) -> Option<&'static str> {
    let value: String = text.to_lowercase().chars().filter(|c| *c != '\'' && *c != '"').collect();
    if value.is_empty() {
        None
    } else if value.contains("dark") {
        Some("dark")
    } else if value.contains("light") || value == "default" {
        Some("light")
    } else {
        None
    }
}

/// `systemScheme()`: the global setting, which is only there in dark mode.
#[cfg(target_os = "macos")]
pub fn system_scheme(_: &str) -> String {
    scheme_from(&run("/usr/bin/defaults", &["read", "-g", "AppleInterfaceStyle"])).unwrap_or("light").into()
}

/// `systemScheme()`: "Choose your mode" for apps, in the registry.
#[cfg(windows)]
pub fn system_scheme(_: &str) -> String {
    use windows_sys::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_DWORD};
    let wide = |text: &str| text.encode_utf16().chain([0]).collect::<Vec<u16>>();
    let (key, name) = (wide(r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize"), wide("AppsUseLightTheme"));
    let (mut light, mut size) = (1u32, 4u32);
    // SAFETY: NUL-terminated names, and a four-byte value with its size.
    let found = unsafe { RegGetValueW(HKEY_CURRENT_USER, key.as_ptr(), name.as_ptr(), RRF_RT_REG_DWORD, std::ptr::null_mut(), (&mut light as *mut u32).cast(), &mut size) };
    if found == 0 && light == 0 { "dark" } else { "light" }.into()
}

/// `systemScheme()` for this home.
#[cfg(not(any(target_os = "macos", windows)))]
pub fn system_scheme(home: &str) -> String {
    let color_scheme = scheme_from(&run("gsettings", &["get", "org.gnome.desktop.interface", "color-scheme"]));
    if color_scheme == Some("dark") {
        return "dark".into();
    }
    let gtk_theme = run("gsettings", &["get", "org.gnome.desktop.interface", "gtk-theme"]);
    if gtk_theme.to_lowercase().contains("dark") {
        return "dark".into();
    }
    if let Some(scheme) = color_scheme {
        return scheme.into();
    }
    if let Ok(kde) = std::fs::read_to_string(format!("{home}/.config/kdeglobals")) {
        if let Some(name) = kde.lines().find_map(|line| line.strip_prefix("ColorScheme=")) {
            if !name.is_empty() {
                return if name.to_lowercase().contains("dark") { "dark" } else { "light" }.into();
            }
        }
    }
    if std::env::var("GTK_THEME").unwrap_or_default().to_lowercase().contains("dark") {
        "dark".into()
    } else {
        "light".into()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_what_the_desktop_says() {
        assert_eq!(scheme_from("'prefer-dark'"), Some("dark"));
        assert_eq!(scheme_from("'default'"), Some("light"));
        assert_eq!(scheme_from("'prefer-light'"), Some("light"));
        assert_eq!(scheme_from("'Adwaita'"), None);
        assert_eq!(scheme_from(""), None);
    }
}
