// Generated from Rust IPC signatures and DTOs. Run pnpm commands:generate; do not edit.

export type AnswerInput = { operationId: string, questionId: string, answer: string, unable: boolean, };

export type AppCapabilities = { platform: string, offlineCore: boolean, independentRuntime: boolean, synchronization: boolean, nativePlayback: boolean, screenCapture: boolean, systemSpeech: boolean, knownTargetPreferences: boolean, };

export type AppError = { code: string, message: string, retryable: boolean, };

export type AppInfo = { version: string, dataDirectory: string, schemaVersion: number, entryCount: number, sourceCount: number, networkUnavailable: boolean, dictionaryWarnings: Array<string>, };

export type Attempt = { id: string, unitId: string, question: QuestionSnapshot, answer: string, hinted: boolean, originalOutcome: Outcome, outcome: Outcome, grader: string, revision: number, createdAt: number, state: ReviewState, corrections: Array<Correction>, };

export type AudioAsset = { id: string, relativePath: string, durationMs: number, kind: string, state: string, };

export type Candidate = { key: string, text: string, kind: string, count: number, handledCount: number, exampleCount: number, existingEntryCount: number, isKnown: boolean, };

export type CandidateExample = { id: string, text: string, startMs: number, endMs: number, decision: string | null, revision: number, };

export type CaptureImage = { id: string, path: string, width: number, height: number, origin: string, frame: FrameImage | null, };

export type ClipAudioAction = "play" | "pause" | "seek" | "close";

export type ClipAudioState = { sessionId: string, active: boolean, positionMs: number, durationMs: number, playing: boolean, played: boolean, ended: boolean, error: string | null, };

export type ClipboardPreferences = { debounceMs: number, persistResults: boolean, };

export type ClipboardStatus = { enabled: boolean, debounceMs: number, persistResults: boolean, error: string | null, };

export type CollectionInput = { operationId: string, kind: string, text: string, meaning: string, examples: Array<ExampleInput>, targetEntryId: string | null, expectedRevision: number | null, };

export type CollectionResult = { entryId: string, operationId: string, revision: number, created: boolean, exampleIds: Array<string>, };

export type ConnectionStatus = { siteUrl: string, state: string, offline: boolean, deviceName: string, requestId: string | null, displayCode: string | null, authorizationUrl: string | null, accountScope: string | null, expiresAt: number, };

export type Correction = { outcome: Outcome, reason: string, createdAt: number, };

export type CorrectionInput = { operationId: string, attemptId: string, expectedRevision: number, outcome: Outcome, reason: string, };

export type Definition = { text: string, partOfSpeech: string, example: string, };

export type DeviceNetwork = { connected: boolean, metered: boolean, foreground: boolean, };

export type DeviceSyncPreferences = { deviceName: string, autoSync: boolean, };

export type DeviceSyncState = { preferences: DeviceSyncPreferences, autoConnect: boolean, boundAccount: string | null, currentAccount: string | null, bindingRequired: boolean, network: DeviceNetwork, lastCompletedAt: number | null, readyAudio: number, missingAudio: number, readyAudioBytes: number, meteredAudioLimitBytes: number, };

export type Entry = { id: string, kind: string, text: string, matchKey: string, revision: number, createdAt: number, updatedAt: number, collectionCount: number, occurrenceCount: number, meanings: Array<Meaning>, examples: Array<Example>, };

export type EntryUpdate = { id: string, expectedRevision: number, text: string, meanings: Array<MeaningUpdate>, };

export type EpisodeSyncResult = { transferred: number, unchanged: number, unavailable: number, issues: Array<string>, };

export type Example = { id: string, text: string, contextMeaning: string, contexts: Array<ExampleContext>, sourceId: string | null, sourceTitle: string | null, startMs: number | null, endMs: number | null, audio: Array<AudioAsset>, };

export type ExampleContext = { scopeKey: string, meaningId: string | null, contextMeaning: string, };

export type ExampleInput = { text: string, contextMeaning: string, sourceId: string | null, locationKey: string, startMs: number | null, endMs: number | null, mediaAssetIds: Array<string>, };

export type Explanation = { meaning: string, translation: string, notes: string, };

export type FrameDraft = { text: string, kind: string, context: string, meaning: string, sourceId: string, sourceTitle: string, locationKey: string, example: CandidateExample | null, };

export type FrameImage = { uri: string, sessionId: string, mediaRevision: number, positionMs: number, sha256: string, sourceId: string, title: string, audioTrackId: string | null, };

export type ImportOptions = { audioStream: number | null, subtitleStream: number | null, subtitleMode: string, externalSubtitle: string | null, };

export type IncomingInput = { id: string, kind: string, text: string, uri: string, title: string, };

export type JsonValue = number | string | boolean | Array<JsonValue> | { [key in string]: JsonValue } | null;

export type KnownTarget = { kind: string, text: string, matchKey: string, markedAt: number, };

export type KnownTargetPage = { items: Array<KnownTarget>, total: number, };

export type LibraryRow = { id: string, text: string, definition: string, matchedContext: string, collectionCount: number, exampleCount: number, };

export type LibrarySource = { id: string, title: string, video: boolean, };

export type LookupResult = { query: string, source: string, sourceUrl: string, definitions: Array<Definition>, };

export type Meaning = { id: string, text: string, origin: string, };

export type MeaningUpdate = { id: string | null, text: string, };

export type MediaInspection = { audioTracks: Array<Stream>, subtitleTracks: Array<Stream>, externalSubtitle: string | null, };

export type MediaRef = { uri: string, title: string, mime: string, size: number, };

export type MediaTools = { ffmpeg: string, ffprobe: string, tesseract: string, pgsTessdata: string | null, whisper: string, whisperModel: string, };

export type MobileResources = { dictionariesReady: boolean, ocrReady: boolean, ocrModelBytes: number, temporaryImages: number, };

export type NativeStatus = { selectionRegistered: boolean, ocrRegistered: boolean, inputRegistered: boolean, replacementRegistered: boolean, error: string | null, };

export type OcrText = { imageId: string, text: string, };

export type Outcome = "correct" | "correct_with_hint" | "incorrect" | "needs_confirmation";

export type PendingEntry = { title: string, recordings: number, attempts: number, };

export type PixelRect = { x: number, y: number, width: number, height: number, };

export type PlaybackPreferences = { speed: number, volume: number, muted: boolean, autoNext: boolean, subtitleScale: number, subtitlePosition: number, showTranslationWhilePlaying: boolean, translationDelayMs: number, subtitleVisible: boolean, secondarySubtitleVisible: boolean, loopMode: string, };

export type PlaybackState = { preferences: PlaybackPreferences, playlist: Array<PlaylistItem>, currentPath: string | null, manualPlaylist: boolean | null, };

export type PlayerSnapshot = { sessionId: string, revision: number, title: string, path: string, sourceId: string | null, importStatus: WatchImportStatus | null, playing: boolean, loaded: boolean, position: number, duration: number, volume: number, subtitleDelay: number, tracks: Array<WatchTrack>, context: WatchContext | null, pauseMenuBelow: boolean, status: string, remainingSeconds: number | null, collectedEntryId: string | null, error: string | null, renderer: string, translationVisibleAt: number | null, collectionStartedAt: number | null, frame: WatchFrame | null, playback: PlaybackState, playlistIndex: number | null, chapters: Array<WatchChapter>, chapterIndex: number | null, loopA: number | null, loopB: number | null, };

export type PlaylistChange = { action: string, paths: Array<string>, index: number | null, destination: number | null, };

export type PlaylistItem = { path: string, title: string, sourceId: string | null, };

export type PluginField = { id: string, label: string, secret: boolean, required: boolean, };

export type PluginManifest = { id: string, name: string, version: string, protocolVersion: number, minHostVersion: string, license: string, capabilities: Array<string>, allowedHosts: Array<string>, endpoint: string, method: string, fields: Array<PluginField>, headers: { [key in string]: string }, params: { [key in string]: string }, body: JsonValue, meaningPointer: string, translationPointer: string, notesPointer: string, };

export type PracticeChapter = { title: string, sentences: Array<PracticeSentence>, };

export type PracticeDocument = { id: string, title: string, kind: string, chapters: Array<PracticeChapter>, audioFile: string | null, };

export type PracticeFile = { name: string, data: string, };

export type PracticeProgress = { chapterIndex: number, sentenceIndex: number, copy: string, speed: number, audioMode: string, voiceId: string, };

export type PracticeSentence = { text: string, startMs: number | null, endMs: number | null, };

export type PracticeState = { document: PracticeDocument, chapterIndex: number, sentenceIndex: number, copy: string, speed: number, audioMode: string, voiceId: string, };

export type PreparationFailure = { source: string, text: string, message: string, };

export type PreparationProgress = { unit: string, wordsTotal: number, wordsCurrent: number, sentencesTotal: number, sentencesCurrent: number, generated: number, reused: number, skipped: number, failed: number, sources: Array<SourceProgress>, failures: Array<PreparationFailure>, concurrency: number, inFlight: number, waiting: number, batchesInFlight: number, batchSize: number, };

export type PreparationReply = { task: TaskSnapshot | null, };

export type PreparationStatus = { state: string, };

export type PreparedCollection = { draftId: string, matches: Array<Entry>, input: CollectionInput, };

export type PreparedEpisodeApplied = { metadata: PreparedEpisodeMeta, sourceId: string, };

export type PreparedEpisodeLocal = { mediaSha256: string, title: string, cueCount: number, applied: PreparedEpisodeMeta | null, };

export type PreparedEpisodeMeta = { mediaSha256: string, revision: number, digest: string, bytes: number, title: string, cueCount: number, translatedCount: number, explanationCount: number, preparedAt: number, updatedAt: number, };

export type PreparedExplanation = { meaningScope: string, meaning: string, translation: string, notes: string, };

export type PreviewAudio = { path: string, asset: AudioAsset, };

export type Provider = { id: string, name: string, kind: string, enabled: boolean, autoQuery: boolean, sendContext: boolean, order: number, maxConcurrency: number, networkScope: string, values: { [key in string]: string }, credentialFields: Array<string>, manifest: PluginManifest | null, };

export type ProviderResult = { providerId: string, name: string, state: string, cacheSource: string, value: QueryValue | null, error: string | null, };

export type ProviderUpdate = { id: string, enabled: boolean, autoQuery: boolean, sendContext: boolean, order: number, maxConcurrency: number, values: { [key in string]: string }, secrets: { [key in string]: string }, };

export type QueryInput = { target: string, context: string, mode: string, sourceLanguage: string, targetLanguage: string, origin: QueryOrigin, };

export type QueryOrigin = { kind: string, sourceId: string | null, sourceTitle: string, locationKey: string, };

export type QuerySeed = { text: string, kind: string, context: string, meaning: string, sourceId: string | null, sourceTitle: string, locationKey: string, };

export type QuerySession = { sessionId: string, inputRevision: number, queryId: string | null, input: QueryInput, automatic: boolean, results: Array<ProviderResult>, };

export type QueryValue = { meaning: string, translation: string, notes: string, sourceUrl: string, };

export type Question = { id: string, unitId: string, dimension: string, prompt: string, context: string, audioKind: string, };

export type QuestionSnapshot = { entryId: string, target: string, dimension: string, expected: Array<string>, context: string, assetId: string | null, audioKind: string, };

export type RecordScope = { "area": "library", search: string, kind: string, filter: string, source: string, order: string, } | { "area": "review", mode: string, dimension: string, entry: string, } | { "area": "history", entry: string, } | { "area": "tasks" } | { "area": "known", search: string, } | { "area": "videos" } | { "area": "episodes" } | { "area": "practice" };

export type RecordTarget = { id: string, title: string, detail: string, };

export type RelatedVideos = { key: string, series: string, directory: string, total: number, allPaths: Array<string>, paths: Array<string>, };

export type ReplacementStatus = { operationId: string, state: string, originalText: string, translation: string, providerId: string, error: string | null, clipboardPending: boolean, };

export type ResolutionInput = { conflictId: string, choice: string, targetEntryId: string | null, expectedRemoteRevision: number, expectedLocalRevision: number | null, expectedTargetRevision: number | null, };

export type ReviewAudio = { path: string, kind: string, };

export type ReviewState = { level: string, streak: number, lapses: number, intervalMs: number, dueAt: number, lastReviewedAt: number, recent: Array<Outcome>, leechActive: boolean, leechStartedAt: number, leechClearedAt: number, };

export type ReviewUnit = { id: string, entryId: string, text: string, kind: string, scope: string, dimension: string, state: ReviewState, revision: number, reasons: Array<string>, available: boolean, };

export type ScreenBounds = { x: number, y: number, width: number, height: number, };

export type ScreenSessionView = { id: string, bounds: ScreenBounds, imagePath: string, };

export type Settings = { modelUrl: string, modelName: string, modelConcurrency: number, modelBatchSize: number, offlineMode: boolean, selectionShortcut: string, ocrShortcut: string, inputShortcut: string, replacementShortcut: string, replacementProviderId: string, systemVoice: string, closeToTray: boolean, watchAutoCollect: boolean, watchCollectDelaySeconds: number, siteUrl: string, tools: MediaTools, };

export type SourceListItem = { id: string, title: string, textSource: string, importedAt: number, offlineTranslation: boolean, };

export type SourceProgress = { sourceId: string, title: string, current: number, total: number, };

export type SpeechAudio = { path: string, kind: string, voice: SystemVoice, };

export type Stream = { index: number, codec_type: string, codec_name: string, tags: { [key in string]: string }, };

export type StudyCounts = { due: number, leech: number, added: number, };

export type StudyResume = { episodes: Array<LibrarySource>, reading: string | null, chapter: number, sentence: number, };

export type SubtitleCandidate = { id: string, title: string, titleId: number, language: string, releaseName: string, name: string, url: string, season: number | null, episode: number | null, fps: string, };

export type SubtitleDownload = { id: string, sourceId: string, mediaSha256: string, candidate: SubtitleCandidate, files: Array<SubtitleDownloadFile>, downloadedAt: number, };

export type SubtitleDownloadFile = { id: string, name: string, relativePath: string, sha256: string, };

export type SubtitleDownloadPreview = { file: SubtitleDownloadFile, language: string, cueCount: number, firstMs: number, lastMs: number, videoDurationMs: number, matchedSentences: number, sentenceCount: number, pairs: Array<SubtitlePair>, warnings: Array<string>, };

export type SubtitleInfo = { mediaSha256: string, selectedChineseId: string | null, assets: Array<SubtitleTrackInfo>, warnings: Array<string>, };

export type SubtitlePair = { startMs: number, endMs: number, english: string, chinese: string, };

export type SubtitleProvenance = { provider: string, sourceUrl: string, fileId: string, releaseName: string, title: string, season: number | null, episode: number | null, fps: string, downloadedAt: number, versionConfirmed: boolean, };

export type SubtitleQuery = { fileName: string, title: string, year: number | null, season: number | null, episode: number | null, sdId: number | null, languages: Array<string>, notice: string, };

export type SubtitleSearch = { query: SubtitleQuery, mediaSha256: string, titles: Array<SubtitleTitle>, candidates: Array<SubtitleCandidate>, searchedAt: number, error: string | null, };

export type SubtitleService = { enabled: boolean, searchOnImport: boolean, englishCode: string, chineseCode: string, hasApiKey: boolean, };

export type SubtitleTitle = { id: number, name: string, year: number | null, };

export type SubtitleTrackInfo = { id: string, language: string, title: string, origin: string, streamIndex: number | null, format: string, relativePath: string, sha256: string, cueCount: number, timeOffsetMs: number, provenance: SubtitleProvenance | null, };

export type SyncBundleView = { schemaVersion: number, deleted: boolean, entry: SyncEntryView, tables: { [key in string]: Array<{ [key in string]: JsonValue }> }, };

export type SyncConflictView = { id: string, remoteId: string, localId: string | null, text: string, reason: string, remoteRevision: number, local: SyncBundleView | null, remote: SyncBundleView, candidates: Array<Entry>, };

export type SyncEntryView = { id: string, kind: string, text: string, revision: number, } & ({ [key in string]: number | string | boolean | Array<JsonValue> | { [key in string]: JsonValue } | null });

export type SyncResolution = { resolved: boolean, };

export type SyncResult = { pulled: number, pushed: number, conflicts: number, cursor: number, };

export type SyncStatus = { lastSuccessAt: number | null, recent: Array<PendingEntry>, cursor: number, pending: number, conflicts: number, };

export type SyncTaskResult = { episodes: EpisodeSyncResult | null, pulled: number, pushed: number, conflicts: number, cursor: number, };

export type SystemVoice = { id: string, name: string, };

export type TaskHandle<T> = TaskSnapshot & { readonly __taskResult: T };

export type TaskHistoryPage = { items: Array<TaskSnapshot>, total: number, };

export type TaskSnapshot = { id: string, operationId: string, requestHash: string, kind: string, subject: string | null, stage: string, state: string, current: number, total: number, message: string, result: JsonValue | null, error: AppError | null, createdAt: number, updatedAt: number, };

export type TaskUpdate = { visibleInList: boolean, id: string, operationId: string, requestHash: string, kind: string, subject: string | null, stage: string, state: string, current: number, total: number, message: string, result: JsonValue | null, error: AppError | null, createdAt: number, updatedAt: number, };

export type TranslationExport = { path: string | null, sentences: number, words: number, };

export type TranslationImport = { title: string, sentences: number, words: number, skipped: number, remaining: number, };

export type TrayNavigation = "library" | "collect" | "import" | "episodes" | "watch" | "practice" | "reviews" | "leech" | "sync" | "tasks" | "settings";

export type VideoChapter = { title: string, positionMs: number, };

export type VideoControl = { sessionId: string, action: string, value: number | null, text: string | null, kind: string | null, };

export type VideoLearning = { sessionId: string, context: WatchContext | null, eligible: boolean, remainingSeconds: number | null, collected: boolean, skipped: boolean, task: TaskSnapshot | null, };

export type VideoLibrary = { playback: PlaybackState, queue: Array<string>, };

export type VideoState = { sessionId: string, uri: string, positionMs: number, durationMs: number, playing: boolean, paused: boolean, revision: number, userPaused: boolean, foreground: boolean, windowFocused: boolean, fullscreen: boolean, mediaRevision: number, subtitleDelayMs: number, chapters: Array<VideoChapter>, dualSubtitles: boolean, subtitleFontSize: number, subtitleBackground: boolean, loopStartMs: number | null, loopEndMs: number | null, ended: boolean, speed: number, tracks: Array<VideoTrack>, error: string | null, };

export type VideoStudy = { sourceId: string, sha256: string, subtitles: SubtitleInfo, };

export type VideoTrack = { id: string, formatId: string, kind: string, title: string, selected: boolean, supported: boolean, };

export type VideoViewport = { sessionId: string, x: number, y: number, width: number, height: number, ratio: number, };

export type WatchChapter = { index: number, title: string, position: number, };

export type WatchClipRange = { startMs: number, endMs: number, };

export type WatchContext = { revision: number, sourceId: string, exampleId: string, text: string, translation: string, translationRevision: string, startMs: number, endMs: number, textSource: string, previous: boolean, locationKey: string, mediaSha256: string, audioStream: number | null, preciseTiming: boolean, subtitleStartMs: number, subtitleEndMs: number, };

export type WatchControl = { action: string, value: number | null, text: string | null, expectedRevision: number | null, };

export type WatchFrame = { path: string, width: number, height: number, positionMs: number, text: string, busy: boolean, error: string | null, };

export type WatchImportStatus = { taskId: string | null, state: string, message: string, };

export type WatchProgress = { sourceId: string | null, path: string, position: number, subtitleId: number | null, subtitleSelectionManual: boolean | null, audioId: number | null, subtitleDelay: number, secondarySubtitleId: number | null, externalSubtitles: Array<string>, };

export type WatchTrack = { id: number, kind: string, title: string, selected: boolean, secondary: boolean, };

export type WatchViewport = { x: number, y: number, width: number, height: number, visible: boolean, pauseMenu: [number, number, number, number] | null, };

export interface CommandMap {
  app_capabilities: { args: undefined; result: AppCapabilities };
  app_info: { args: undefined; result: AppInfo };
  app_quit: { args: undefined; result: void };
  app_ready: { args: undefined; result: void };
  audio_control: { args: { sessionId: string; action: ClipAudioAction; positionMs?: number | null }; result: ClipAudioState };
  audio_open: { args: { path: string; startMs?: number | null; endMs?: number | null; speed?: number | null }; result: ClipAudioState };
  audio_state: { args: { sessionId: string }; result: ClipAudioState };
  autostart_get: { args: undefined; result: boolean };
  autostart_set: { args: { enabled: boolean }; result: boolean };
  candidate_decide: { args: { sourceId: string; key: string; exampleId: string; decision: string }; result: void };
  candidate_examples: { args: { sourceId: string; key: string }; result: Array<CandidateExample> };
  candidates_list: { args: { sourceId: string; search?: string | null; kind?: string | null; onlyPending?: boolean | null; showKnown?: boolean | null; onlyUncollected?: boolean | null; offset?: number | null; limit?: number | null }; result: Array<Candidate> };
  capture_ocr: { args: undefined; result: TaskSnapshot };
  capture_ocr_cancel: { args: { sessionId: string }; result: void };
  capture_ocr_submit: { args: { sessionId: string; rect: PixelRect }; result: TaskSnapshot };
  capture_selection: { args: undefined; result: TaskSnapshot };
  capture_session_get: { args: { sessionId: string }; result: ScreenSessionView };
  clipboard_listener_get: { args: undefined; result: ClipboardStatus };
  clipboard_listener_set: { args: { enabled: boolean; preferences: ClipboardPreferences }; result: ClipboardStatus };
  collection_commit: { args: { draftId: string; targetEntryId?: string | null; expectedRevision?: number | null; saveAudio: boolean }; result: TaskHandle<CollectionResult> };
  collection_from_example: { args: { sourceId: string; exampleId: string; text: string; kind: string; meaning: string; translation?: string | null; operationId: string }; result: PreparedCollection };
  collection_prepare: { args: { input: CollectionInput }; result: PreparedCollection };
  connection_check: { args: { operationId: string }; result: TaskHandle<ConnectionStatus> };
  connection_disconnect: { args: undefined; result: void };
  connection_open: { args: undefined; result: void };
  connection_start: { args: { operationId: string; replace: boolean }; result: TaskHandle<ConnectionStatus> };
  connection_status: { args: undefined; result: ConnectionStatus };
  device_sync_bind: { args: { expectedAccount: string }; result: DeviceSyncState };
  device_sync_get: { args: undefined; result: DeviceSyncState };
  device_sync_update: { args: { input: DeviceSyncPreferences }; result: DeviceSyncPreferences };
  entries_list: { args: { search?: string | null; offset?: number | null; limit?: number | null }; result: Array<Entry> };
  entry_get: { args: { entryId: string }; result: Entry };
  entry_review_history: { args: { entryId: string; offset: number; limit: number }; result: Array<Attempt> };
  entry_update: { args: { input: EntryUpdate }; result: Entry };
  explain_start: { args: { text: string; context: string; operationId: string }; result: TaskHandle<Explanation> };
  explanation_get: { args: { text: string; context: string }; result: PreparedExplanation | null };
  explanation_import: { args: { text: string; context: string; value: Explanation; modelUrl: string; modelName: string }; result: Explanation };
  explanations_prepare: { args: { sourceId?: string | null }; result: PreparationReply };
  explanations_status: { args: undefined; result: PreparationStatus };
  import_start: { args: { paths: Array<string>; operationId: string; options?: ImportOptions | null; offlineDirectory?: string | null; includeExisting?: boolean | null }; result: TaskSnapshot };
  known_target_get: { args: { kind: string; text: string }; result: boolean };
  known_target_set: { args: { kind: string; text: string; known: boolean }; result: void };
  known_targets_list: { args: { search?: string | null; offset?: number | null; limit?: number | null }; result: KnownTargetPage };
  library_rows: { args: { search: string; kind: string; filter: string; order: string; sourceId: string; offset: number }; result: Array<LibraryRow> };
  library_sources: { args: undefined; result: Array<LibrarySource> };
  media_inspect: { args: { path: string }; result: MediaInspection };
  media_path: { args: { assetId: string }; result: string };
  mobile_copy: { args: { text: string }; result: void };
  mobile_drafts_get: { args: undefined; result: string | null };
  mobile_drafts_save: { args: { json: string }; result: void };
  mobile_frame_draft: { args: { imageId: string; text: string; range?: WatchClipRange | null }; result: FrameDraft };
  mobile_frame_preview: { args: { imageId: string; text: string; range: WatchClipRange; operationId: string }; result: TaskHandle<PreviewAudio> };
  mobile_image_draft: { args: { imageId: string; text: string }; result: FrameDraft };
  mobile_image_pick: { args: undefined; result: CaptureImage };
  mobile_image_prepare: { args: { id: string; uri: string }; result: CaptureImage };
  mobile_images_cleanup: { args: { keep: Array<string> }; result: void };
  mobile_images_release: { args: { ids: Array<string> }; result: void };
  mobile_incoming_ack: { args: { id: string }; result: void };
  mobile_incoming_get: { args: undefined; result: Array<IncomingInput> };
  mobile_ocr_start: { args: { imageId: string; rect: PixelRect; operationId: string }; result: TaskHandle<OcrText> };
  mobile_query_seed: { args: { sessionId: string; revision: number; providerId: string }; result: QuerySeed };
  mobile_resources_get: { args: undefined; result: MobileResources };
  mobile_shared_video: { args: { uri: string }; result: MediaRef };
  mobile_text_draft: { args: { text: string; title: string }; result: FrameDraft };
  mobile_video_frame: { args: undefined; result: CaptureImage };
  native_status: { args: undefined; result: NativeStatus };
  online_query_start: { args: { text: string; provider?: string | null; operationId: string }; result: TaskHandle<LookupResult> };
  plugin_install: { args: { path: string }; result: Provider };
  plugin_remove: { args: { pluginId: string }; result: Array<Provider> };
  practice_audio_save: { args: { bytes: Array<number> }; result: string };
  practice_episode: { args: { sourceId?: string | null }; result: PracticeState };
  practice_example: { args: { documentId: string; chapter: number; sentence: number }; result: CandidateExample };
  practice_file_pick: { args: undefined; result: PracticeFile };
  practice_get: { args: undefined; result: PracticeState | null };
  practice_import: { args: { document: PracticeDocument }; result: PracticeState };
  practice_progress_save: { args: { documentId: string; progress: PracticeProgress }; result: void };
  prepared_episode_check: { args: { sourceId: string; operationId: string }; result: TaskHandle<PreparedEpisodeMeta | null> };
  prepared_episode_download: { args: { sourceId: string; expectedRevision: number; operationId: string }; result: TaskHandle<PreparedEpisodeApplied> };
  prepared_episode_local: { args: { sourceId: string }; result: PreparedEpisodeLocal };
  prepared_episode_publish: { args: { sourceId: string; expectedRevision: number; operationId: string }; result: TaskHandle<PreparedEpisodeMeta> };
  prepared_episodes_sync: { args: { sourceIds?: Array<string> | null; operationId: string }; result: TaskHandle<EpisodeSyncResult> };
  preview_start: { args: { sourceId: string; exampleId: string; operationId: string }; result: TaskHandle<PreviewAudio> };
  providers_list: { args: undefined; result: Array<Provider> };
  providers_update: { args: { update: ProviderUpdate }; result: Array<Provider> };
  query_copy: { args: { text: string }; result: void };
  records_change: { args: { area: string; ids: Array<string>; restore: boolean }; result: number };
  records_list: { args: { scope: RecordScope; removed: boolean }; result: Array<RecordTarget> };
  replacement_cancel: { args: { operationId: string }; result: void };
  replacement_clipboard_restore: { args: undefined; result: void };
  replacement_result_open: { args: undefined; result: void };
  replacement_status_get: { args: undefined; result: ReplacementStatus };
  review_audio_start: { args: { questionId: string; operationId: string }; result: TaskHandle<ReviewAudio> };
  review_correct: { args: { input: CorrectionInput }; result: Attempt };
  review_hint: { args: { questionId: string }; result: string };
  review_history: { args: { unitId?: string | null; offset: number; limit: number }; result: Array<Attempt> };
  review_question: { args: { unitId: string; expectedRevision: number }; result: Question };
  review_submit: { args: { input: AnswerInput }; result: Attempt };
  review_units: { args: { mode: string; dimension: string; entryId?: string | null; offset: number; limit: number }; result: Array<ReviewUnit> };
  settings_get: { args: undefined; result: Settings };
  settings_update: { args: { settings: Settings }; result: Settings };
  source_candidate_counts: { args: { sourceIds: Array<string> }; result: Array<[string, number]> };
  source_example_update: { args: { sourceId: string; exampleId: string; revision: number; text: string; startMs: number; endMs: number }; result: CandidateExample };
  sources_list: { args: undefined; result: Array<SourceListItem> };
  sources_remove: { args: { sourceIds: Array<string> }; result: number };
  speech_settings_open: { args: undefined; result: void };
  speech_start: { args: { text: string; operationId: string; voiceId?: string | null }; result: TaskHandle<SpeechAudio> };
  speech_voices: { args: undefined; result: Array<SystemVoice> };
  study_counts: { args: undefined; result: StudyCounts };
  study_resume: { args: undefined; result: StudyResume };
  subtitle_alignment_set: { args: { sourceId: string; assetId: string; offsetMs: number }; result: SubtitleInfo };
  subtitle_chinese_select: { args: { sourceId: string; assetId?: string | null }; result: SubtitleInfo };
  subtitle_download_commit_start: { args: { downloadId: string; fileId: string; offsetMs: number; confirmed: boolean; selectChinese: boolean; operationId: string }; result: TaskHandle<SubtitleInfo> };
  subtitle_download_preview: { args: { downloadId: string; fileId: string; offsetMs: number }; result: SubtitleDownloadPreview };
  subtitle_download_start: { args: { sourceId: string; candidateId: string; operationId: string }; result: TaskHandle<SubtitleDownload> };
  subtitle_info_get: { args: { sourceId: string }; result: SubtitleInfo | null };
  subtitle_prepare_start: { args: { sourceId: string; operationId: string }; result: TaskHandle<SubtitleInfo> };
  subtitle_search_context: { args: { sourceId: string }; result: SubtitleQuery };
  subtitle_search_get: { args: { sourceId: string }; result: SubtitleSearch | null };
  subtitle_search_start: { args: { sourceId: string; query: SubtitleQuery; operationId: string }; result: TaskHandle<SubtitleSearch> };
  subtitle_service_get: { args: undefined; result: SubtitleService };
  subtitle_service_set: { args: { config: SubtitleService; apiKey?: string | null }; result: SubtitleService };
  sync_conflicts: { args: undefined; result: Array<SyncConflictView> };
  sync_metered_start: { args: { operationId: string; includeEpisodes?: boolean | null }; result: TaskHandle<SyncTaskResult> };
  sync_resolve: { args: { input: ResolutionInput; operationId: string }; result: TaskHandle<SyncResolution> };
  sync_start: { args: { operationId: string; includeEpisodes?: boolean | null }; result: TaskHandle<SyncTaskResult> };
  sync_status: { args: undefined; result: SyncStatus };
  task_cancel: { args: { taskId: string }; result: TaskSnapshot };
  task_get: { args: { taskId: string }; result: TaskSnapshot };
  tasks_history: { args: { offset?: number | null; limit?: number | null }; result: TaskHistoryPage };
  tasks_list: { args: undefined; result: Array<TaskSnapshot> };
  translation_collect: { args: { sessionId: string; inputRevision: number; providerId: string }; result: void };
  translation_export: { args: { sourceId: string; directory: string; includeExisting?: boolean | null }; result: TranslationExport };
  translation_import: { args: { path: string; replaceExisting?: boolean | null }; result: TranslationImport };
  translation_open: { args: undefined; result: void };
  translation_query_cancel: { args: { sessionId: string; queryId?: string | null }; result: void };
  translation_query_start: { args: { sessionId: string; expectedInputRevision: number; providerIds: Array<string>; automatic: boolean; persist: boolean }; result: QuerySession };
  translation_session_get: { args: { sessionId?: string | null }; result: QuerySession | null };
  translation_session_open: { args: { input: QueryInput; sessionId?: string | null }; result: QuerySession };
  translation_window_hide: { args: undefined; result: void };
  translation_window_pin: { args: { pinned: boolean }; result: void };
  tray_action_get: { args: undefined; result: TrayNavigation | null };
  video_collection_draft: { args: { revision: number; text: string; kind: string; meaning: string }; result: FrameDraft };
  video_context: { args: undefined; result: WatchContext | null };
  video_control: { args: { control: VideoControl }; result: VideoState };
  video_folder_index: { args: { files: Array<MediaRef>; operationId: string }; result: TaskHandle<Array<VideoStudy>> };
  video_folder_pick: { args: undefined; result: Array<MediaRef> };
  video_index_start: { args: { uri: string; operationId: string }; result: TaskHandle<VideoStudy> };
  video_learning_get: { args: undefined; result: VideoLearning };
  video_learning_skip: { args: { revision: number }; result: void };
  video_learning_visible: { args: { revision: number; visible: boolean }; result: void };
  video_library: { args: undefined; result: VideoLibrary };
  video_open: { args: { uri: string }; result: VideoState };
  video_pick: { args: { folder: boolean }; result: string | null };
  video_state: { args: undefined; result: VideoState };
  video_study: { args: { uri: string }; result: VideoStudy | null };
  video_subtitle_add: { args: { uri: string; language: string; operationId: string }; result: TaskHandle<VideoStudy> };
  video_translation_set: { args: { revision: number; translation: string }; result: void };
  video_viewport: { args: { viewport: VideoViewport }; result: void };
  watch_collection_prepare: { args: { sessionId: string; expectedRevision: number; clipRange?: WatchClipRange | null }; result: WatchContext };
  watch_control: { args: { control: WatchControl }; result: PlayerSnapshot };
  watch_files_open_next: { args: undefined; result: PlayerSnapshot | null };
  watch_files_pending: { args: undefined; result: boolean };
  watch_open: { args: { path?: string | null; sourceId?: string | null; preview?: WatchClipRange | null }; result: PlayerSnapshot };
  watch_playlist_update: { args: { change: PlaylistChange; offlineDirectory?: string | null; includeExisting?: boolean | null }; result: PlayerSnapshot };
  watch_progress_get: { args: undefined; result: WatchProgress | null };
  watch_related_videos: { args: { path: string }; result: RelatedVideos | null };
  watch_settings_update: { args: { autoCollect?: boolean | null; delaySeconds?: number | null }; result: Settings };
  watch_state_get: { args: undefined; result: PlayerSnapshot };
  watch_viewport_set: { args: { viewport: WatchViewport }; result: void };
}
