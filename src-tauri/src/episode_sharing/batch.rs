//! One approved account and one cancellable task for the entire selection.
use super::{EpisodeSyncResult, PreparedEpisodeLocal, Store};
use crate::{
    application::Application,
    error::AppError,
    mobile_video,
    sync_http::HttpRemote,
    tasks::{TaskContext, TaskHandle},
    vocabulary::digest,
};
use std::{collections::HashSet, sync::Arc};

enum Transfer {
    Changed,
    Current,
    #[cfg(target_os = "android")]
    Missing,
}

impl HttpRemote {
    #[cfg(all(windows, feature = "desktop"))]
    fn transfer_episode(
        &mut self,
        store: &Store,
        id: &str,
        local: PreparedEpisodeLocal,
        ctx: &TaskContext,
    ) -> Result<Transfer, AppError> {
        let scope = self.scope();
        let packet = store.export_prepared_episode(id)?;
        let hash = &packet.media_sha256;
        if *hash != local.media_sha256 {
            return Err(AppError::new("conflict", "视频资料已改变，请重新同步。"));
        }
        let checksum = digest(&super::canonical_bytes(&packet)?);
        let known: Option<super::PreparedEpisodeMeta> =
            mobile_video::setting(store, &Store::publication_key(&scope, hash))?;
        let known = known.or(local.applied).filter(|m| m.media_sha256 == *hash);
        ctx.check_cancelled()?;
        let current = self.prepared_info(hash)?;
        if let Some(meta) = current.as_ref() {
            if meta.digest == checksum {
                store.prepared_episode_receipt(&scope, id, meta)?;
                return Ok(Transfer::Current);
            }
            // Never adopt an unfamiliar server version as the basis of a blind overwrite.
            if known
                .as_ref()
                .is_none_or(|m| m.digest != meta.digest || m.revision != meta.revision)
                || packet
                    .cues
                    .iter()
                    .filter(|c| !c.translation.trim().is_empty())
                    .count()
                    < meta.translated_count as usize
            {
                return Err(AppError::new(
                    "conflict",
                    "云端版本有变化或译文更完整，请在本集「字幕资料」中核对后发布。",
                ));
            }
        }
        ctx.check_cancelled()?;
        let meta = self.prepared_publish(&packet, current.map_or(0, |m| m.revision))?;
        store.prepared_episode_receipt(&scope, id, &meta)?;
        Ok(Transfer::Changed)
    }

    #[cfg(all(target_os = "android", feature = "mobile"))]
    fn transfer_episode(
        &mut self,
        store: &Store,
        id: &str,
        local: PreparedEpisodeLocal,
        ctx: &TaskContext,
    ) -> Result<Transfer, AppError> {
        let Some(meta) = self.prepared_info(&local.media_sha256)? else {
            return Ok(Transfer::Missing);
        };
        let scope = self.scope();
        if local
            .applied
            .as_ref()
            .is_some_and(|old| old.digest == meta.digest)
            && store.prepared_cache_current(&scope, id, &meta.digest)?
        {
            return Ok(Transfer::Current);
        }
        let doc = self.prepared_download(&local.media_sha256)?;
        ctx.check_cancelled()?;
        store.cache_prepared_episode(&scope, &doc, &ctx.cancelled)?;
        ctx.check_cancelled()?;
        let applied = mobile_video::apply_prepared_episode(store, id, &doc)?;
        store.prepared_episode_receipt(&scope, &applied, &doc.metadata)?;
        Ok(Transfer::Changed)
    }

    pub(crate) fn sync_episodes(
        &mut self,
        store: &Store,
        ids: Option<&[String]>,
        ctx: &TaskContext,
    ) -> Result<EpisodeSyncResult, AppError> {
        let sources = store.active_episode_sources(ids)?;
        let scope = self.scope();
        let mut seen = HashSet::new();
        let mut result = EpisodeSyncResult::default();
        for (i, (id, title)) in sources.iter().enumerate() {
            ctx.check_cancelled()?;
            ctx.progress(
                "episodes",
                i,
                sources.len(),
                &format!("正在同步剧集字幕和译文 · {title}"),
            );
            let transfer = (|| {
                let local = store.prepared_episode_local(id, Some(&scope))?;
                if !seen.insert(local.media_sha256.clone()) {
                    return Ok(None);
                }
                self.transfer_episode(store, id, local, ctx).map(Some)
            })();
            match transfer {
                Ok(Some(Transfer::Changed)) => result.transferred += 1,
                Ok(Some(Transfer::Current)) => result.unchanged += 1,
                #[cfg(target_os = "android")]
                Ok(Some(Transfer::Missing)) => result.unavailable += 1,
                Ok(None) => (),
                Err(e)
                    if matches!(
                        e.code.as_str(),
                        "cancelled"
                            | "offline_mode"
                            | "connection_changed"
                            | "auth_required"
                            | "network_unavailable"
                            | "capability_missing"
                    ) =>
                {
                    return Err(e);
                }
                Err(e) => result.issues.push(format!("{title} · {}", e.message)),
            }
        }
        ctx.progress("episodes", sources.len(), sources.len(), "已检查本机剧集");
        Ok(result)
    }
}

impl Application {
    pub(crate) fn prepared_episodes_sync(
        self: &Arc<Self>,
        source_ids: Option<Vec<String>>,
        operation_id: String,
    ) -> Result<TaskHandle<EpisodeSyncResult>, AppError> {
        let mut remote = HttpRemote::new(Arc::clone(self))?;
        let store = Arc::clone(&self.store);
        let guard = Arc::clone(&self.sync_guard);
        let hash = digest(&serde_json::to_vec(&(remote.scope(), &source_ids))?);
        self.start_network_task_typed("prepared_episodes_sync", &operation_id, &hash, move |ctx| {
            let _guard = guard
                .try_lock()
                .map_err(|_| AppError::new("sync_busy", "请等正在进行的同步结束后重试。"))?;
            remote.follow_cancellation(&ctx);
            remote.account()?;
            remote.sync_episodes(&store, source_ids.as_deref(), &ctx)
        })
    }
}
