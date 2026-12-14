use super::{AppState, background};
use crate::{
    application::{PreparedCollection, example_input_from_corpus},
    error::AppError,
    records::{RecordScope, RecordTarget},
    vocabulary::{CollectionInput, Entry, EntryUpdate},
};
use std::path::PathBuf;
use std::sync::Arc;

#[svl_ipc_macros::command]
pub(crate) async fn records_list(
    app: AppState<'_>,
    scope: RecordScope,
    removed: bool,
) -> Result<Vec<RecordTarget>, AppError> {
    let app = app.inner().clone();
    background(move || app.store.record_targets(scope, removed)).await
}

#[svl_ipc_macros::command]
pub(crate) async fn records_change(
    app: AppState<'_>,
    area: String,
    ids: Vec<String>,
    restore: bool,
) -> Result<usize, AppError> {
    let app = app.inner().clone();
    background(move || app.store.change_records(&area, &ids, restore)).await
}

#[svl_ipc_macros::command]
pub(crate) async fn entries_list(
    app: AppState<'_>,
    search: Option<String>,
    offset: Option<u32>,
    limit: Option<u32>,
) -> Result<Vec<Entry>, AppError> {
    let app = app.inner().clone();
    background(move || {
        app.store.list_entries(
            &search.unwrap_or_default(),
            offset.unwrap_or(0),
            limit.unwrap_or(50),
        )
    })
    .await
}

#[svl_ipc_macros::command]
pub(crate) async fn entry_get(app: AppState<'_>, entry_id: String) -> Result<Entry, AppError> {
    let app = app.inner().clone();
    background(move || app.store.get_entry(&entry_id)).await
}

#[svl_ipc_macros::command]
pub(crate) async fn entry_update(app: AppState<'_>, input: EntryUpdate) -> Result<Entry, AppError> {
    let app = app.inner().clone();
    background(move || app.store.update_entry(&input)).await
}

#[svl_ipc_macros::command]
pub(crate) async fn collection_prepare(
    app: AppState<'_>,
    input: CollectionInput,
) -> Result<PreparedCollection, AppError> {
    let app = Arc::clone(app.inner());
    background(move || app.prepare(input)).await
}

#[svl_ipc_macros::command]
pub(crate) async fn collection_from_example(
    app: AppState<'_>,
    source_id: String,
    example_id: String,
    text: String,
    kind: String,
    meaning: String,
    translation: Option<String>,
    operation_id: String,
) -> Result<PreparedCollection, AppError> {
    let app = Arc::clone(app.inner());
    background(move || {
        let context = match translation.as_deref().map(str::trim) {
            Some(line) if !line.is_empty() && line != meaning => {
                format!("{meaning}\n原句译文：{line}")
            }
            _ => meaning.clone(),
        };
        let example = example_input_from_corpus(&app.store, &source_id, &example_id, &context)?;
        app.prepare(CollectionInput {
            operation_id,
            kind,
            text,
            meaning,
            examples: vec![example],
            target_entry_id: None,
            expected_revision: None,
        })
    })
    .await
}

#[svl_ipc_macros::command]
pub(crate) async fn collection_commit(
    app: AppState<'_>,
    draft_id: String,
    target_entry_id: Option<String>,
    expected_revision: Option<i64>,
    save_audio: bool,
) -> Result<crate::tasks::TaskHandle<crate::vocabulary::CollectionResult>, AppError> {
    let app = Arc::clone(app.inner());
    background(move || app.commit(draft_id, target_entry_id, expected_revision, save_audio)).await
}

#[svl_ipc_macros::command]
pub(crate) async fn preview_start(
    app: AppState<'_>,
    source_id: String,
    example_id: String,
    operation_id: String,
) -> Result<crate::tasks::TaskHandle<crate::tasks::results::PreviewAudio>, AppError> {
    let app = Arc::clone(app.inner());
    background(move || app.preview_start(source_id, example_id, operation_id)).await
}

#[svl_ipc_macros::command]
pub(crate) async fn media_path(app: AppState<'_>, asset_id: String) -> Result<PathBuf, AppError> {
    let app = Arc::clone(app.inner());
    background(move || app.store.media_file(&asset_id)).await
}

#[svl_ipc_macros::command]
pub(crate) async fn library_rows(
    app: AppState<'_>,
    search: String,
    kind: String,
    filter: String,
    order: String,
    source_id: String,
    offset: u32,
) -> Result<Vec<crate::library::LibraryRow>, AppError> {
    let app = app.inner().clone();
    background(move || app.store.library_rows(&search, &kind, &filter, &order, &source_id, offset)).await
}

#[svl_ipc_macros::command]
pub(crate) async fn study_resume(app: AppState<'_>) -> Result<crate::library::StudyResume, AppError> {
    let app = app.inner().clone();
    background(move || app.store.study_resume()).await
}

#[svl_ipc_macros::command]
pub(crate) async fn study_counts(app: AppState<'_>) -> Result<crate::library::StudyCounts, AppError> {
    let app = app.inner().clone();
    background(move || app.store.study_counts()).await
}

#[svl_ipc_macros::command]
pub(crate) async fn library_sources(app: AppState<'_>) -> Result<Vec<crate::library::LibrarySource>, AppError> {
    let app = app.inner().clone();
    background(move || app.store.library_sources()).await
}
