//! Определение активности (Rich Presence) и видимость оверлея.
//!
//! Переднее окно и запущенная
//! Steam-игра опрашиваются с адаптивным интервалом, известные приложения
//! ищутся сначала среди настроенных пользователем, затем во встроенном списке.
//! Разница только в источнике сведений — Win32 вместо powershell и tasklist.

use std::collections::HashMap;
use std::sync::atomic::Ordering;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde_json::{json, Map, Value};
use tauri::{AppHandle, Emitter, Manager};

use crate::state::AppState;
use crate::{overlay, winsys};

const STEAMGRID_API_KEY: &str = "84d5caff741db867dcb433b3e3a7fd37";

struct Known {
    exe: &'static str,
    name: &'static str,
    icon: Option<&'static str>,
    kind: &'static str,
}

const fn k(exe: &'static str, name: &'static str, icon: Option<&'static str>, kind: &'static str) -> Known {
    Known { exe, name, icon, kind }
}

static KNOWN_APPS: &[Known] = &[
    // Игры
    k("RustClient.exe", "Rust", None, "game"),
    k("GTA5.exe", "Grand Theft Auto V", None, "game"),
    k("GTA5_Enhanced.exe", "Grand Theft Auto V Enhanced", None, "game"),
    k("FiveM.exe", "FiveM", None, "game"),
    k("RDR2.exe", "Red Dead Redemption 2", None, "game"),
    k("r5apex.exe", "Apex Legends", None, "game"),
    k("r5apex_dx12.exe", "Apex Legends", None, "game"),
    k("Overwatch.exe", "Overwatch 2", None, "game"),
    k("TslGame.exe", "PUBG: BATTLEGROUNDS", None, "game"),
    k("RocketLeague.exe", "Rocket League", None, "game"),
    k("WorldOfTanks.exe", "World of Tanks", None, "game"),
    k("WorldOfWarships.exe", "World of Warships", None, "game"),
    k("EscapeFromTarkov.exe", "Escape from Tarkov", None, "game"),
    k("Minecraft.Windows.exe", "Minecraft Bedrock", None, "game"),
    k("StarRail.exe", "Honkai: Star Rail", None, "game"),
    k("ZenlessZoneZero.exe", "Zenless Zone Zero", None, "game"),
    k("Cyberpunk2077.exe", "Cyberpunk 2077", None, "game"),
    k("witcher3.exe", "The Witcher 3: Wild Hunt", None, "game"),
    k("eldenring.exe", "ELDEN RING", None, "game"),
    k("Terraria.exe", "Terraria", None, "game"),
    k("Stardew Valley.exe", "Stardew Valley", None, "game"),
    k("RainbowSix.exe", "Rainbow Six Siege", None, "game"),
    k("RainbowSix_DX11.exe", "Rainbow Six Siege", None, "game"),
    k("GeometryDash.exe", "Geometry Dash", None, "game"),
    k("osu!.exe", "osu!", None, "game"),
    k("Wow.exe", "World of Warcraft", None, "game"),
    k("WowClassic.exe", "World of Warcraft Classic", None, "game"),
    k("Hearthstone.exe", "Hearthstone", None, "game"),
    k("Diablo IV.exe", "Diablo IV", None, "game"),
    k("SC2_x64.exe", "StarCraft II", None, "game"),
    k("Warframe.x64.exe", "Warframe", None, "game"),
    k("DayZ_x64.exe", "DayZ", None, "game"),
    k("Phasmophobia.exe", "Phasmophobia", None, "game"),
    k("Lethal Company.exe", "Lethal Company", None, "game"),
    k("DeadByDaylight-Win64-Shipping.exe", "Dead by Daylight", None, "game"),
    k("EuroTruckSimulator2.exe", "Euro Truck Simulator 2", None, "game"),
    k("eurotrucks2.exe", "Euro Truck Simulator 2", None, "game"),
    k("ForzaHorizon5.exe", "Forza Horizon 5", None, "game"),
    k("hoi4.exe", "Hearts of Iron IV", None, "game"),
    k("Factorio.exe", "Factorio", None, "game"),
    k("BaldurGate3.exe", "Baldur's Gate 3", None, "game"),
    k("bg3.exe", "Baldur's Gate 3", None, "game"),
    k("bg3_dx11.exe", "Baldur's Gate 3", None, "game"),
    k("sims4.exe", "The Sims 4", None, "game"),
    k("TS4_x64.exe", "The Sims 4", None, "game"),
    k("Among Us.exe", "Among Us", None, "game"),
    k("Destiny2.exe", "Destiny 2", None, "game"),
    k("Marvel-Win64-Shipping.exe", "Marvel Rivals", None, "game"),
    k("PathOfExile.exe", "Path of Exile", None, "game"),
    k("PathOfExileSteam.exe", "Path of Exile", None, "game"),
    k("PathOfExile2.exe", "Path of Exile 2", None, "game"),
    k("VALORANT-Win64-Shipping.exe", "VALORANT", Some("https://static-cdn.jtvnw.net/ttv-boxart/516575_IGDB-285x380.jpg"), "game"),
    k("VALORANT.exe", "VALORANT", Some("https://static-cdn.jtvnw.net/ttv-boxart/516575_IGDB-285x380.jpg"), "game"),
    k("cs2.exe", "Counter-Strike 2", Some("https://static-cdn.jtvnw.net/ttv-boxart/32399_IGDB-285x380.jpg"), "game"),
    k("csgo.exe", "Counter-Strike: GO", Some("https://static-cdn.jtvnw.net/ttv-boxart/32399_IGDB-285x380.jpg"), "game"),
    k("dota2.exe", "Dota 2", Some("https://static-cdn.jtvnw.net/ttv-boxart/29595_IGDB-285x380.jpg"), "game"),
    k("League of Legends.exe", "League of Legends", Some("https://static-cdn.jtvnw.net/ttv-boxart/21779_IGDB-285x380.jpg"), "game"),
    k("Minecraft.exe", "Minecraft", Some("https://static-cdn.jtvnw.net/ttv-boxart/27471_IGDB-285x380.jpg"), "game"),
    k("RobloxPlayerBeta.exe", "Roblox", Some("https://static-cdn.jtvnw.net/ttv-boxart/23020_IGDB-285x380.jpg"), "game"),
    k("Roblox.exe", "Roblox", Some("https://static-cdn.jtvnw.net/ttv-boxart/23020_IGDB-285x380.jpg"), "game"),
    k("GenshinImpact.exe", "Genshin Impact", Some("https://static-cdn.jtvnw.net/ttv-boxart/513181_IGDB-285x380.jpg"), "game"),
    k("aces.exe", "War Thunder", Some("https://static-cdn.jtvnw.net/ttv-boxart/66366_IGDB-285x380.jpg"), "game"),
    k("WarThunder.exe", "War Thunder", Some("https://static-cdn.jtvnw.net/ttv-boxart/66366_IGDB-285x380.jpg"), "game"),
    k("FortniteClient-Win64-Shipping.exe", "Fortnite", Some("https://static-cdn.jtvnw.net/ttv-boxart/33214_IGDB-285x380.jpg"), "game"),
    k("deadlock.exe", "Deadlock", Some("https://static-cdn.jtvnw.net/ttv-boxart/1908684124_IGDB-285x380.jpg"), "game"),
    // Музыка
    k("Spotify.exe", "Spotify", Some("https://www.scdn.co/i/_global/twitter_card-default.jpg"), "music"),
    k("Music.exe", "Apple Music", Some("https://is1-ssl.mzstatic.com/image/thumb/Purple122/v4/0d/1b/3c/0d1b3c1b-6b7b-6b7b-6b7b-6b7b6b7b6b7b/AppIcon-0-0-1x_U007emarketing-0-0-0-7-0-0-sRGB-0-0-0-GLES2_U002c0-512MB-85-220-0-0.png/512x512bb.jpg"), "music"),
    k("YouTube Music.exe", "YouTube Music", Some("https://music.youtube.com/img/on_platform_logo_dark.png"), "music"),
    k("AIMP.exe", "AIMP", Some("https://www.aimp.ru/favicon.ico"), "music"),
    k("foobar2000.exe", "foobar2000", Some("https://www.foobar2000.org/favicon.ico"), "music"),
    // Видео
    k("vlc.exe", "VLC Media Player", Some("https://www.videolan.org/favicon.ico"), "video"),
    k("mpc-hc64.exe", "MPC-HC", Some("https://mpc-hc.org/favicon.ico"), "video"),
    k("Netflix.exe", "Netflix", Some("https://assets.nflxext.com/us/ffe/siteui/common/icons/nficon2016.ico"), "video"),
    // Прочее
    k("Code.exe", "Visual Studio Code", None, "other"),
    k("WebStorm.exe", "WebStorm", None, "other"),
    k("Discord.exe", "Discord", None, "other"),
    k("Telegram.exe", "Telegram", None, "other"),
    k("obs64.exe", "OBS Studio", None, "other"),
    k("obs32.exe", "OBS Studio", None, "other"),
];

// Активностью считаем только эти типы.
const ACTIVITY_TYPES: &[&str] = &["game", "music", "video", "other"];

const NEUTRAL_PROCESSES: &[&str] = &[
    "powershell.exe", "cmd.exe", "idle.exe", "electron.exe", "zvon.exe", "searchhost.exe",
    "startmenuexperiencehost.exe", "taskmgr.exe",
];

// Окна переднего плана, которые точно не игры: при них оверлей не показываем.
const NON_GAME_FG_EXTRA: &[&str] = &[
    "explorer.exe", "dwm.exe", "shellexperiencehost.exe", "applicationframehost.exe",
    "textinputhost.exe", "sihost.exe", "systemsettings.exe", "lockapp.exe",
    // браузеры
    "chrome.exe", "msedge.exe", "firefox.exe", "opera.exe", "opera_gx.exe", "brave.exe", "browser.exe", "yandex.exe", "vivaldi.exe",
    // мессенджеры, медиа, прочее ПО
    "discord.exe", "telegram.exe", "spotify.exe", "whatsapp.exe", "slack.exe",
    "obs64.exe", "obs32.exe", "steam.exe", "steamwebhelper.exe", "epicgameslauncher.exe", "battle.net.exe",
    // редакторы и офис
    "code.exe", "webstorm.exe", "devenv.exe", "rider64.exe", "pycharm64.exe", "notepad.exe", "notepad++.exe",
    "winword.exe", "excel.exe", "powerpnt.exe", "acrobat.exe", "acrord32.exe",
    // окна самого WebView2
    "msedgewebview2.exe",
];

const BROWSERS: &[&str] = &[
    "chrome.exe", "msedge.exe", "firefox.exe", "opera.exe", "opera_gx.exe", "brave.exe", "browser.exe", "yandex.exe", "vivaldi.exe",
];

fn is_non_game_fg(fg: &str) -> bool {
    NEUTRAL_PROCESSES.contains(&fg) || NON_GAME_FG_EXTRA.contains(&fg)
}

fn minecraft_java(exe: &str, title: &str) -> bool {
    if !matches!(exe, "javaw.exe" | "java.exe") { return false; }
    let title = title.trim().to_lowercase();
    title == "minecraft" || title.starts_with("minecraft 1.") || title.starts_with("minecraft* ")
        || title.starts_with("lunar client 1.") || title.starts_with("badlion client 1.")
}

fn known_meta(exe: &str) -> Option<Value> {
    KNOWN_APPS.iter().find(|a| a.exe.eq_ignore_ascii_case(exe)).map(|a| {
        let mut m = json!({ "name": a.name, "type": a.kind });
        if let Some(icon) = a.icon {
            m["icon"] = json!(icon);
        }
        m
    })
}

fn meta_type(m: &Value) -> &str {
    m.get("type").and_then(Value::as_str).unwrap_or("other")
}

fn meta_name(m: &Value) -> &str {
    m.get("name").and_then(Value::as_str).unwrap_or("")
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

#[derive(Default)]
pub struct ActivityState {
    pub last: Option<Value>,
    pub start_ms: Option<u64>,
    cache: HashMap<String, Value>,
}

impl ActivityState {
    fn replace(&mut self, found: Option<Value>) -> bool {
        let changed = self.last != found;
        let name = found.as_ref().map(|m| meta_name(m).to_string());
        let previous = self.last.as_ref().map(|m| meta_name(m).to_string());
        if name != previous { self.start_ms = found.as_ref().map(|_| now_ms()); }
        self.last = found;
        changed
    }
    pub fn current(&self) -> Value {
        match (&self.last, self.start_ms) {
            (Some(a), Some(t)) => {
                let mut v = a.clone();
                v["startTime"] = json!(t);
                v
            }
            _ => Value::Null,
        }
    }
}

async fn sgdb_get(client: &reqwest::Client, url: &str) -> Option<Value> {
    let resp = client.get(url).bearer_auth(STEAMGRID_API_KEY).send().await.ok()?;
    resp.json::<Value>().await.ok()
}

/// Сведения о приложении: пользовательский список → встроенный → SteamGridDB.
async fn game_metadata(app: &AppHandle, app_id: Option<u32>, exe: Option<&str>) -> Option<Value> {
    let state = app.state::<AppState>();
    let cache_key = app_id.map(|id| id.to_string()).or_else(|| exe.map(String::from))?;
    if let Some(v) = state.activity.lock().cache.get(&cache_key) {
        return Some(v.clone());
    }

    let mut meta = json!({ "name": "Unknown App", "icon": null, "type": "other" });
    if let Some(exe) = exe {
        let user = state.settings.lock().user_apps.get(exe).cloned();
        if let Some(Value::Object(u)) = user {
            let mut m: Map<String, Value> = u;
            m.insert("icon".into(), Value::Null);
            meta = Value::Object(m);
        } else if let Some(k) = known_meta(exe) {
            meta = k;
        }
    }

    if meta_type(&meta) == "game" || app_id.is_some() {
        let client = reqwest::Client::builder().timeout(Duration::from_secs(10)).build().ok()?;
        let mut sgdb_id: Option<i64> = None;
        if let Some(id) = app_id {
            if let Some(res) = sgdb_get(&client, &format!("https://www.steamgriddb.com/api/v2/games/steam/{id}")).await {
                if res["success"].as_bool() == Some(true) {
                    meta["name"] = res["data"]["name"].clone();
                    sgdb_id = res["data"]["id"].as_i64();
                    meta["type"] = json!("game");
                }
            }
        }
        if sgdb_id.is_none() && meta_name(&meta) != "Unknown App" && meta_type(&meta) == "game" {
            let q = urlencode(meta_name(&meta));
            if let Some(res) = sgdb_get(&client, &format!("https://www.steamgriddb.com/api/v2/search/autocomplete/{q}")).await {
                if res["success"].as_bool() == Some(true) {
                    sgdb_id = res["data"][0]["id"].as_i64();
                }
            }
        }
        if let Some(gid) = sgdb_id {
            if let Some(res) = sgdb_get(&client, &format!("https://www.steamgriddb.com/api/v2/grids/game/{gid}?dimensions=342x482,600x900")).await {
                if res["success"].as_bool() == Some(true) {
                    if let Some(url) = res["data"][0]["url"].as_str() {
                        meta["icon"] = json!(url);
                    }
                }
            }
        }
    }

    state.activity.lock().cache.insert(cache_key, meta.clone());
    Some(meta)
}

fn urlencode(s: &str) -> String {
    s.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => (b as char).to_string(),
            _ => format!("%{b:02X}"),
        })
        .collect()
}

fn allowed(meta: Option<Value>) -> Option<Value> {
    meta.filter(|m| ACTIVITY_TYPES.contains(&meta_type(m)))
}

pub fn update_activity(app: &AppHandle, found: Option<Value>, is_foreground: bool, fg_exe: &str) {
    let found = found.map(|meta| crate::gsi::enrich(app, meta));
    let state = app.state::<AppState>();
    let (changed, payload, last_is_game) = {
        let mut a = state.activity.lock();
        let changed = a.replace(found.clone());
        let last_is_game = a.last.as_ref().map(|m| meta_type(m) == "game").unwrap_or(false);
        (changed, a.current(), last_is_game)
    };

    if changed {
        let _ = app.emit_to("main", "activity-changed", payload.clone());
        let _ = app.emit_to("overlay", "activity-changed", payload);
    }

    // Видимость оверлея: только для игр.
    if app.get_webview_window("overlay").is_none() {
        return;
    }
    let fg = fg_exe.trim().to_lowercase();
    let is_game = found.as_ref().map(|m| meta_type(m) == "game").unwrap_or(false);
    let game_in_foreground = found.is_some() && is_foreground && is_game;
    let fg_known_non_game = !fg.is_empty() && is_non_game_fg(&fg);
    // Переднее окно не читается (игра с античитом или от администратора), но
    // игра запущена — считаем, что она по-прежнему на переднем плане.
    let unreadable_but_game = fg.is_empty() && last_is_game;
    let should_show = state.overlay_enabled.load(Ordering::Relaxed)
        && !fg_known_non_game
        && (game_in_foreground || unreadable_but_game);
    if should_show { overlay::show_inactive(app) } else { overlay::hide(app) }
}

/// Один цикл опроса. Возвращает паузу до следующего.
#[derive(Default)]
struct Library {
    refreshed: Option<std::time::Instant>,
    steam: HashMap<u32, String>,
    epic: HashMap<String, HashMap<String, String>>,
}

impl Library {
    fn load() -> Self {
        let mut games = Self::default();
        if let Some(root) = winsys::steam_path() {
            let mut roots = vec![root.clone()];
            if let Ok(raw) = std::fs::read_to_string(root.join("steamapps/libraryfolders.vdf")) {
                for pair in crate::gsi::tokens(&raw).windows(2) {
                    if pair[0] == "path" { roots.push(pair[1].clone().into()); }
                }
            }
            roots.sort();
            roots.dedup();
            for root in roots {
                let Ok(files) = std::fs::read_dir(root.join("steamapps")) else { continue };
                for file in files.flatten() {
                    let name = file.file_name();
                    let Some(id) = name.to_str().and_then(|s| s.strip_prefix("appmanifest_"))
                        .and_then(|s| s.strip_suffix(".acf")).and_then(|s| s.parse::<u32>().ok()) else { continue };
                    let Ok(raw) = std::fs::read_to_string(file.path()) else { continue };
                    if let Some(pair) = crate::gsi::tokens(&raw).windows(2).find(|p| p[0] == "name" && !p[1].is_empty()) {
                        games.steam.insert(id, pair[1].clone());
                    }
                }
            }
        }
        if let Some(dir) = std::env::var_os("ProgramData") {
            let dir = std::path::PathBuf::from(dir).join("Epic/EpicGamesLauncher/Data/Manifests");
            for file in std::fs::read_dir(dir).into_iter().flatten().flatten() {
                if file.path().extension().and_then(|s| s.to_str()) != Some("item") { continue; }
                if let Ok(raw) = std::fs::read(file.path()) {
                    if let Ok(item) = serde_json::from_slice::<Value>(&raw) { games.add_epic(&item); }
                }
            }
        }
        games.refreshed = Some(std::time::Instant::now());
        games
    }

    fn add_epic(&mut self, item: &Value) {
        let (Some(dir), Some(exe), Some(name)) = (item["InstallLocation"].as_str(),
            item["LaunchExecutable"].as_str(), item["DisplayName"].as_str()) else { return };
        let path = std::path::Path::new(dir).join(exe);
        if name.trim().is_empty() || item["bIsIncompleteInstall"] == true || !path.is_absolute() { return; }
        let Some(file) = path.file_name().and_then(|s| s.to_str()) else { return };
        self.epic.entry(file.to_lowercase()).or_default()
            .insert(path.to_string_lossy().replace('/', "\\").to_lowercase(), name.to_owned());
    }

    fn epic_game(&self, exe: &str, pid: u32) -> Option<Value> {
        let paths = self.epic.get(exe)?;
        let name = paths.get(&winsys::exe_path(pid)?.to_lowercase())?;
        Some(json!({"name": name, "type":"game", "platform":"Epic Games"}))
    }
}

async fn scan_once(app: &AppHandle, library: &mut Library) -> u64 {
    let state = app.state::<AppState>();
    if !state.settings.lock().activity_detection_enabled {
        update_activity(app, None, false, "");
        return 3000;
    }

    if library.refreshed.is_none_or(|t| t.elapsed().as_secs() >= 300) {
        *library = tauri::async_runtime::spawn_blocking(Library::load).await.unwrap_or_default();
    }
    let fg = winsys::foreground();
    let fg_exe = fg.as_ref().map(|f| f.exe.to_lowercase()).unwrap_or_default();
    let fg_title = fg.as_ref().map(|f| f.title.clone()).unwrap_or_default();

    let mut steam_meta = match winsys::steam_running_app_id() {
        Some(id) if library.steam.contains_key(&id) => Some(json!({"name": library.steam[&id], "type":"game"})),
        Some(id) => game_metadata(app, Some(id), None).await.filter(|m| meta_type(m) == "game"),
        None => None,
    };

    if let Some(meta) = &mut steam_meta { meta["platform"] = json!("Steam"); }
    if !fg_exe.is_empty() {
        let fg_base = fg_exe.strip_suffix(".exe").unwrap_or(&fg_exe).to_string();

        // Браузер на переднем плане: YouTube определяем по заголовку окна.
        if BROWSERS.contains(&fg_exe.as_str()) && fg_title.to_lowercase().contains("youtube") {
            let yt = json!({ "name": "YouTube", "icon": "https://www.youtube.com/favicon.ico", "type": "video" });
            update_activity(app, Some(yt), true, &fg_exe);
            return 3000;
        }

        let user_keys: Vec<String> = state.settings.lock().user_apps.keys().cloned().collect();
        let found_key = user_keys
            .iter()
            .map(String::as_str)
            .chain(KNOWN_APPS.iter().map(|a| a.exe))
            .find(|key| {
                let kl = key.to_lowercase();
                fg_exe == kl || fg_base == kl || fg_exe == kl.replace(".exe", "")
            })
            .map(String::from);

        if let Some(key) = found_key {
            let mut meta = game_metadata(app, None, Some(&key)).await;
            if let Some(game) = meta.as_mut().filter(|m| meta_type(m) == "game") {
                if steam_meta.as_ref().is_some_and(|s| meta_name(s).eq_ignore_ascii_case(meta_name(game))) {
                    game["platform"] = json!("Steam");
                } else if fg.as_ref().and_then(|f| library.epic_game(&fg_exe, f.pid)).is_some() {
                    game["platform"] = json!("Epic Games");
                }
            }
            update_activity(app, allowed(meta), true, &fg_exe);
            // Пока игра на переднем плане — опрашиваем чаще, чтобы оверлей
            // скрывался почти сразу при сворачивании.
            return 800;
        }

        if minecraft_java(&fg_exe, &fg_title) {
            update_activity(app, known_meta("Minecraft.exe"), true, &fg_exe);
            return 800;
        }
        if let Some(game) = fg.as_ref().and_then(|f| library.epic_game(&fg_exe, f.pid)) {
            update_activity(app, Some(game), true, &fg_exe);
            return 800;
        }
        // Steam-игры: имя процесса почти никогда не совпадает с названием.
        let fg_system = NEUTRAL_PROCESSES.contains(&fg_exe.as_str()) || fg_exe == "explorer.exe" || fg_exe == "dwm.exe";
        if let Some(sm) = &steam_meta {
            let sname = meta_name(sm).to_lowercase();
            let name_match = fg_exe.contains(&sname) || sname.contains(&fg_base);
            if name_match || !fg_system {
                update_activity(app, Some(sm.clone()), true, &fg_exe);
                return 800;
            }
        }
    }

    if let Some(sm) = steam_meta {
        update_activity(app, Some(sm), false, &fg_exe);
        return 1200;
    }

    // Полный просмотр процессов.
    let user_apps = state.settings.lock().user_apps.clone();
    let mut candidates: Vec<(String, String, Value)> = user_apps
        .iter()
        .map(|(k, v)| {
            let l = k.to_lowercase();
            (l.clone(), l.replace(".exe", ""), v.clone())
        })
        .collect();
    for a in KNOWN_APPS {
        let l = a.exe.to_lowercase();
        candidates.push((l.clone(), l.replace(".exe", ""), known_meta(a.exe).unwrap_or(Value::Null)));
    }

    let mut best: Option<Value> = None;
    let mut titles = None;
    for p in winsys::processes() {
        let exe = p.exe.to_lowercase();
        if let Some(game) = library.epic_game(&exe, p.pid) {
            best = Some(game);
            break;
        }
        let base = exe.strip_suffix(".exe").unwrap_or(&exe).to_string();
        if let Some((_, _, meta)) = candidates.iter().find(|(l, b, _)| exe == *l || base == *b) {
            if ACTIVITY_TYPES.contains(&meta_type(meta)) {
                best = Some(meta.clone());
                if meta_type(meta) == "game" {
                    break;
                }
            }
        } else if matches!(exe.as_str(), "javaw.exe" | "java.exe") {
            let windows = titles.get_or_insert_with(winsys::main_window_titles);
            if windows.get(&p.pid).is_some_and(|title| minecraft_java(&exe, title)) {
                best = known_meta("Minecraft.exe");
                break;
            }
        }
    }
    let interval = if best.is_some() { 1200 } else { 5000 };
    update_activity(app, best, false, &fg_exe);
    interval
}

/// Фоновый цикл. Досрочный запуск — через AppState::scan_now.
pub async fn run(app: AppHandle) {
    let mut library = Library::default();
    loop {
        let wait = scan_once(&app, &mut library).await;
        let notify = app.state::<AppState>().scan_notify.clone();
        tokio::select! {
            _ = tokio::time::sleep(Duration::from_millis(wait)) => {}
            _ = notify.notified() => {}
        }
    }
}

#[cfg(test)]
mod rich_activity_tests {
    use super::*;
    #[test]
    fn epic_matches_full_path_and_ignores_partial_installs() {
        let mut library = Library::default();
        let mut item = json!({"InstallLocation":"D:/Games/Sample","LaunchExecutable":"bin/Game.exe","DisplayName":"Sample"});
        library.add_epic(&item);
        assert_eq!(library.epic["game.exe"][r"d:\games\sample\bin\game.exe"], "Sample");
        item["bIsIncompleteInstall"] = json!(true);
        item["DisplayName"] = json!("Partial");
        library.add_epic(&item);
        assert_eq!(library.epic["game.exe"][r"d:\games\sample\bin\game.exe"], "Sample");
    }

    #[test]
    fn games_do_not_match_general_purpose_runtimes() {
        assert_eq!(known_meta("rustclient.exe").unwrap()["name"], "Rust");
        for exe in ["javaw.exe", "game.exe", "chrome.exe"] { assert!(known_meta(exe).is_none()); }
        assert!(minecraft_java("javaw.exe", "Minecraft 1.21.1 - Multiplayer"));
        assert!(!minecraft_java("javaw.exe", "Minecraft Launcher"));
        assert!(!minecraft_java("javaw.exe", "Editor"));
    }
    #[test]
    fn details_change_without_restarting_playtime() {
        let mut state = ActivityState::default();
        assert!(state.replace(Some(json!({"name":"Dota 2","type":"game","state":"Главное меню"}))));
        state.start_ms = Some(123);
        assert!(state.replace(Some(json!({"name":"Dota 2","type":"game","state":"В матче","details":"24:38"}))));
        assert_eq!(state.start_ms, Some(123));
        assert!(!state.replace(state.last.clone()));
        assert!(state.replace(None));
        assert_eq!(state.current(), Value::Null);
    }
}

