use serde_json::{json, Value};
use windows::Media::{Control::{
    GlobalSystemMediaTransportControlsSession as Session,
    GlobalSystemMediaTransportControlsSessionManager as Manager,
    GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status,
}, MediaPlaybackType};

// WebView2 may report the runtime executable instead of the host's AppUserModelID.
// Match the exact source, never a title or a substring of another player's name.
fn is_external_player(source: &str) -> bool {
    let id = source.trim().rsplit(['\\', '/']).next().unwrap_or_default();
    !id.is_empty() && !["com.zvon.app", "zvon", "zvon.exe", "msedgewebview2", "msedgewebview2.exe"]
        .iter().any(|own| id.eq_ignore_ascii_case(own))
}

fn clean(s: String) -> String {
    if s.contains(":\\") || s.contains(":/") || s.starts_with("\\\\") { return String::new(); }
    s.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(100).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn skips_internal_players_and_keeps_external_sessions() {
        for id in ["", "  ", "com.zvon.app", "Zvon", "ZVON.exe", "msedgewebview2.exe",
                   r"C:\Program Files\EdgeWebView\msedgewebview2.EXE", "D:/Apps/Zvon.exe"] {
            assert!(!is_external_player(id), "{id}");
        }
        for id in ["msedge.exe", "chrome.exe", "YandexMusic.exe", "Spotify.exe", "VLC.exe",
                   "AnotherZvon.exe", "com.zvon.app.player"] {
            assert!(is_external_player(id), "{id}");
        }
    }

    #[test]
    fn metadata_is_bounded_and_excludes_file_locations() {
        assert_eq!(clean(" Track\n   title ".into()), "Track title");
        assert!(clean(r"C:\Music\song.mp3".into()).is_empty());
        assert!(clean("file:///video".into()).is_empty());
        assert_eq!(clean("ы".repeat(150)).chars().count(), 100);
    }

    #[tokio::test]
    async fn windows_session_smoke() {
        let value = tokio::time::timeout(std::time::Duration::from_secs(5), playing(true, true)).await.unwrap();
        assert!(value.is_null() || value["state"].is_string());
    }
}

async fn describe(session: &Session, music: bool, video: bool) -> Option<Value> {
    let source = session.SourceAppUserModelId().ok()?.to_string();
    if !is_external_player(&source) { return None; }
    let info = session.GetPlaybackInfo().ok()?;
    if info.PlaybackStatus().ok()? != Status::Playing { return None; }
    let props = session.TryGetMediaPropertiesAsync().ok()?.await.ok()?;
    let title = clean(props.Title().ok()?.to_string());
    if title.is_empty() { return None; }
    let artist = clean(props.Artist().unwrap_or_default().to_string());
    let source = source.to_lowercase();
    let player = if source.contains("yandex") && source.contains("music") || source.contains("яндекс музыка") {
        Some("Яндекс Музыка")
    } else if source.contains("spotify") { Some("Spotify") }
    else if source.contains("applemusic") { Some("Apple Music") }
    else if source.contains("youtube music") { Some("YouTube Music") }
    else if source.contains("aimp") { Some("AIMP") }
    else { None };
    let kind = props.PlaybackType().or_else(|_| info.PlaybackType()).and_then(|v| v.Value()).ok();
    let is_video = match kind {
        Some(MediaPlaybackType::Video) => true,
        Some(MediaPlaybackType::Music) => false,
        Some(_) => return None,
        None if player.is_some() => false,
        None => return None,
    };
    if (is_video && !video) || (!is_video && !music) { return None; }
    // Never publish the app ID, paths or window captions.
    let name = player.unwrap_or(if is_video { "Видео" } else { "Музыка" });
    Some(json!({ "name": name, "type": if is_video { "watching" } else { "listening" },
        "state": title, "details": artist }))
}

pub async fn playing(music: bool, video: bool) -> Value {
    let Ok(request) = Manager::RequestAsync() else { return Value::Null };
    let Ok(manager) = request.await else { return Value::Null };
    let current = manager.GetCurrentSession().ok();
    if let Some(session) = &current {
        if let Some(value) = describe(session, music, video).await { return value; }
    }
    let sessions: Vec<_> = manager.GetSessions().map(|list|
        (0..list.Size().unwrap_or(0)).filter_map(|i| list.GetAt(i).ok()).collect()
    ).unwrap_or_default();
    for session in sessions {
        if Some(&session) == current.as_ref() { continue; }
        if let Some(value) = describe(&session, music, video).await { return value; }
    }
    Value::Null
}
