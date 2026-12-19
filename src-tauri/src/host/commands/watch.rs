use super::{AppState, background};
use crate::{
    application::Settings,
    error::AppError,
    playback::PlaylistChange,
    player::{NativePlayer, PlayerSnapshot, WatchControl, WatchViewport},
    watch::WatchProgress,
};
use tauri::{Manager, State};

#[svl_ipc_macros::command]
pub(crate) async fn watch_related_videos(
    app: AppState<'_>,
    path: String,
) -> Result<Option<crate::related_videos::RelatedVideos>, AppError> {
    let app = app.inner().clone();
    background(move || {
        if app.folder_import_for(&path)?.is_some() {
            return Ok(None);
        }
        app.store.related_videos(&path)
    }).await
}

#[svl_ipc_macros::command]
pub(crate) fn watch_files_pending(inbox: State<'_, crate::player::files::FileInbox>) -> bool {
    inbox.pending()
}
#[svl_ipc_macros::command]
pub(crate) async fn watch_files_open_next(
    app: AppState<'_>,
    handle: tauri::AppHandle,
) -> Result<Option<PlayerSnapshot>, AppError> {
    let app = app.inner().clone();
    background(move || {
        let Some(request) = handle.state::<crate::player::files::FileInbox>().take()? else {
            return Ok(None);
        };
        let files = app.store.playback_files(&request.paths, request.activate)?;
        if request.paths.iter().any(|p| std::path::Path::new(p).is_dir()) {
            app.import_watch_folder(&files.items, None, false)?;
        }
        handle
            .state::<NativePlayer>()
            .files(&handle, files)
            .map(Some)
    })
    .await
}

#[svl_ipc_macros::command]
pub(crate) async fn watch_open(
    app: AppState<'_>,
    handle: tauri::AppHandle,
    path: Option<String>,
    source_id: Option<String>,
    preview: Option<crate::watch::WatchClipRange>,
) -> Result<PlayerSnapshot, AppError> {
    let application = app.inner().clone();
    background(move || {
        handle.state::<NativePlayer>().control(WatchControl {
            action: "hide".into(),
            value: None,
            text: None,
            expected_revision: None,
        })?;
        let mut media = application
            .store
            .watch_target(path.as_deref(), source_id.as_deref())?;
        if let Some(range) = preview {
            if range.start_ms < 0 || range.end_ms <= range.start_ms || media.source_id.is_none() {
                return Err(AppError::new("invalid_input", "当前例句没有可用的原片位置。"));
            }
            media.preview = Some(range);
        }
        handle.state::<NativePlayer>().open(&handle, media)
    })
    .await
}
#[svl_ipc_macros::command]
pub(crate) async fn watch_state_get(
    app: AppState<'_>,
    player: State<'_, NativePlayer>,
) -> Result<PlayerSnapshot, AppError> {
    let mut state = player.state()?;
    let application = app.inner().clone();
    background(move || {
        if state.session_id.is_empty() {
            state.playback = application.store.playback_state()?;
        }
        Ok(state)
    })
    .await
}
#[svl_ipc_macros::command]
pub(crate) async fn watch_playlist_update(
    app: AppState<'_>,
    handle: tauri::AppHandle,
    change: PlaylistChange,
    offline_directory: Option<String>,
    include_existing: Option<bool>,
) -> Result<PlayerSnapshot, AppError> {
    let application = app.inner().clone();
    background(move || {
        let items = if change.action == "append" {
            let items = application.store.playlist_items(&change.paths)?;
            if change.paths.iter().any(|p| std::path::Path::new(p).is_dir()) {
                application.import_watch_folder(
                    &items, offline_directory.map(Into::into), include_existing.unwrap_or(false),
                )?;
            }
            items
        } else {
            vec![]
        };
        handle
            .state::<NativePlayer>()
            .playlist(&handle, change, items)
    })
    .await
}
#[svl_ipc_macros::command]
pub(crate) async fn watch_control(
    handle: tauri::AppHandle,
    control: WatchControl,
) -> Result<PlayerSnapshot, AppError> {
    background(move || {
        let player = handle.state::<NativePlayer>();
        if matches!(
            control.action.as_str(),
            "speed" | "volume" | "mute" | "auto_next" | "playback_translation" | "translation_delay"
        ) {
            player.control_ready(&handle, control)
        } else {
            player.control(control)
        }
    })
    .await
}
#[svl_ipc_macros::command]
pub(crate) async fn watch_settings_update(
    app: AppState<'_>,
    auto_collect: Option<bool>,
    delay_seconds: Option<u32>,
) -> Result<Settings, AppError> {
    let app = app.inner().clone();
    background(move || {
        let mut settings = app.settings()?;
        if let Some(enabled) = auto_collect {
            settings.watch_auto_collect = enabled;
        }
        if let Some(seconds) = delay_seconds {
            settings.watch_collect_delay_seconds = seconds;
        }
        app.save_settings(settings)
    })
    .await
}

#[svl_ipc_macros::command]
pub(crate) fn watch_viewport_set(
    handle: tauri::AppHandle,
    viewport: WatchViewport,
) -> Result<(), AppError> {
    handle.state::<NativePlayer>().viewport(&handle, viewport)
}
#[svl_ipc_macros::command]
pub(crate) async fn watch_progress_get(
    app: AppState<'_>,
) -> Result<Option<WatchProgress>, AppError> {
    let app = app.inner().clone();
    background(move || app.store.watch_progress()).await
}

#[svl_ipc_macros::command]
pub(crate) async fn watch_collection_prepare(
    app: AppState<'_>,
    handle: tauri::AppHandle,
    session_id: String,
    expected_revision: u64,
    clip_range: Option<crate::watch::WatchClipRange>,
) -> Result<crate::watch::WatchContext, AppError> {
    let app = app.inner().clone();
    background(move || {
        let state = handle.state::<NativePlayer>().state()?;
        if state.session_id != session_id || state.revision != expected_revision || state.playing {
            return Err(AppError::new(
                "conflict",
                "播放上下文已变化，请重新暂停后收录。",
            ));
        }
        let mut context = state
            .context
            .ok_or_else(|| AppError::new("not_found", "没有当前原句。"))?;
        if let Some(range) = clip_range {
            context = context.with_manual_clip(&range, (state.duration * 1000.0).round() as i64)?;
        }
        app.store
            .bind_watch_context(&state.path, &state.title, &context)
    })
    .await
}
