//! Whether the desktop is in light or dark mode, for the "System" theme:
//! bun/appearance.ts `systemScheme`, asked of the same sources in the same
//! order (gsettings color-scheme, then gtk-theme; KDE's kdeglobals;
//! GTK_THEME), since WebKitGTK on GTK 3 does not hear the freedesktop
//! setting itself.

fn run(program: &str, args: &[&str]) -> String {
    match std::process::Command::new(program).args(args).stderr(std::process::Stdio::null()).output() {
        Ok(out) if out.status.success() => crate::js::trim(&String::from_utf8_lossy(&out.stdout)).to_string(),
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

/// `systemScheme()` for this home.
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
