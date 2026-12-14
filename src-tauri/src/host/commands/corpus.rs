use super::{AppState, background};
use crate::error::AppError;
use crate::{
    corpus::{Candidate, CandidateExample, SourceListItem},
    tasks::TaskSnapshot,
};
use std::sync::Arc;

#[svl_ipc_macros::command]
pub(crate) async fn sources_list(app: AppState<'_>) -> Result<Vec<SourceListItem>, AppError> {
    let app = app.inner().clone();
    background(move || app.store.sources()).await
}

#[svl_ipc_macros::command]
pub(crate) async fn source_candidate_counts(
    app: AppState<'_>, source_ids: Vec<String>,
) -> Result<Vec<(String, i64)>, AppError> {
    let app = app.inner().clone();
    background(move || app.store.source_candidate_counts(&source_ids)).await
}

#[svl_ipc_macros::command]
pub(crate) async fn sources_remove(
    app: AppState<'_>, handle: tauri::AppHandle, source_ids: Vec<String>,
) -> Result<usize, AppError> {
    let app = app.inner().clone();
    background(move || {
        let removed = app.remove_episodes(&source_ids)?;
        let count = removed.ids.len();
        #[cfg(all(windows, feature = "desktop"))]
        {
            use tauri::Manager;
            handle.state::<crate::player::NativePlayer>().episodes_removed(removed);
        }
        use tauri::Emitter;
        let _ = handle.emit("watch_sources_updated", ());
        Ok(count)
    }).await
}

#[svl_ipc_macros::command]
pub(crate) async fn import_start(
    app: AppState<'_>,
    paths: Vec<String>,
    operation_id: String,
    options: Option<crate::media::ImportOptions>,
    offline_directory: Option<String>,
    include_existing: Option<bool>,
) -> Result<TaskSnapshot, AppError> {
    let app = Arc::clone(app.inner());
    background(move || app.import_with_translation(
        paths, operation_id, options, offline_directory.map(Into::into), include_existing.unwrap_or(false),
    )).await
}

#[cfg(all(windows, feature = "desktop"))]
#[svl_ipc_macros::command]
pub(crate) async fn translation_export(
    app: AppState<'_>,
    source_id: String,
    directory: String,
    include_existing: Option<bool>,
) -> Result<crate::offline_translation::TranslationExport, AppError> {
    let app = app.inner().clone();
    background(move || app.store.export_translation(&source_id, std::path::Path::new(&directory), include_existing.unwrap_or(false))).await
}

#[cfg(all(windows, feature = "desktop"))]
#[svl_ipc_macros::command]
pub(crate) async fn translation_import(
    app: AppState<'_>,
    path: String,
    replace_existing: Option<bool>,
) -> Result<crate::offline_translation::TranslationImport, AppError> {
    let app = app.inner().clone();
    background(move || app.store.import_translation(std::path::Path::new(&path), replace_existing.unwrap_or(false))).await
}

#[svl_ipc_macros::command]
pub(crate) async fn media_inspect(
    app: AppState<'_>,
    path: String,
) -> Result<crate::media::MediaInspection, AppError> {
    let app = Arc::clone(app.inner());
    background(move || {
        let tools = app.settings()?.tools;
        crate::media::inspect(&tools, std::path::Path::new(&path))
    })
    .await
}

#[svl_ipc_macros::command]
#[allow(clippy::too_many_arguments)]
pub(crate) async fn candidates_list(
    app: AppState<'_>,
    source_id: String,
    search: Option<String>,
    kind: Option<String>,
    only_pending: Option<bool>,
    show_known: Option<bool>,
    only_uncollected: Option<bool>,
    offset: Option<u32>,
    limit: Option<u32>,
) -> Result<Vec<Candidate>, AppError> {
    let app = app.inner().clone();
    background(move || {
        app.store.candidate_page(
            &source_id,
            &search.unwrap_or_default(),
            &kind.unwrap_or_default(),
            crate::corpus::CandidateVisibility {
                only_pending: only_pending.unwrap_or(false),
                include_known: show_known.unwrap_or(false),
                only_uncollected: only_uncollected.unwrap_or(false),
            },
            offset.unwrap_or(0),
            limit.unwrap_or(50),
        )
    })
    .await
}

#[svl_ipc_macros::command]
pub(crate) async fn known_target_get(
    app: AppState<'_>,
    kind: String,
    text: String,
) -> Result<bool, AppError> {
    let app = Arc::clone(app.inner());
    background(move || app.store.is_known_target(&kind, &text)).await
}

#[svl_ipc_macros::command]
pub(crate) async fn known_target_set(
    app: AppState<'_>,
    kind: String,
    text: String,
    known: bool,
) -> Result<(), AppError> {
    let app = Arc::clone(app.inner());
    background(move || {
        app.store.set_known_target(&kind, &text, known)?;
        if !known {
            app.preparation_requested
                .store(true, std::sync::atomic::Ordering::Relaxed);
        }
        Ok(())
    })
    .await
}

#[svl_ipc_macros::command]
pub(crate) async fn known_targets_list(
    app: AppState<'_>,
    search: Option<String>,
    offset: Option<u32>,
    limit: Option<u32>,
) -> Result<crate::known_targets::KnownTargetPage, AppError> {
    let app = app.inner().clone();
    background(move || {
        app.store.known_targets(
            &search.unwrap_or_default(),
            offset.unwrap_or(0),
            limit.unwrap_or(20),
        )
    })
    .await
}

#[svl_ipc_macros::command]
pub(crate) async fn candidate_examples(
    app: AppState<'_>,
    source_id: String,
    key: String,
) -> Result<Vec<CandidateExample>, AppError> {
    let app = app.inner().clone();
    background(move || app.store.candidate_examples(&source_id, &key)).await
}

#[svl_ipc_macros::command]
pub(crate) async fn candidate_decide(
    app: AppState<'_>,
    source_id: String,
    key: String,
    example_id: String,
    decision: String,
) -> Result<(), AppError> {
    let app = Arc::clone(app.inner());
    background(move || {
        app.store
            .decide_candidate(&source_id, &key, &example_id, &decision)
    })
    .await
}

#[svl_ipc_macros::command]
pub(crate) async fn source_example_update(
    app: AppState<'_>,
    source_id: String,
    example_id: String,
    revision: i64,
    text: String,
    start_ms: i64,
    end_ms: i64,
) -> Result<CandidateExample, AppError> {
    let app = Arc::clone(app.inner());
    background(move || {
        let value = app.store.update_source_example(
            &source_id,
            &example_id,
            revision,
            &text,
            start_ms,
            end_ms,
        )?;
        app.preparation_requested
            .store(true, std::sync::atomic::Ordering::Relaxed);
        Ok(value)
    })
    .await
}
