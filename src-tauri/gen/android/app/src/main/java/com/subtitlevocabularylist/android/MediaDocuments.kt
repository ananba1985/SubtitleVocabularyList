package com.subtitlevocabularylist.android

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.provider.DocumentsContract
import android.provider.DocumentsContract.Document
import android.provider.OpenableColumns
import app.tauri.plugin.JSObject
import org.json.JSONArray

object MediaDocuments {
    fun intent(kind: String): Intent {
        val action = if (kind == "folder") Intent.ACTION_OPEN_DOCUMENT_TREE else Intent.ACTION_OPEN_DOCUMENT
        return Intent(action).apply {
            if (kind != "folder") {
                addCategory(Intent.CATEGORY_OPENABLE)
                type = when (kind) { "video" -> "video/*"; "image" -> "image/*"; else -> "*/*" }
                putExtra(Intent.EXTRA_ALLOW_MULTIPLE, kind == "video")
            }
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
        }
    }

    private val videoExtensions = setOf("mp4", "mkv", "webm", "mov", "m4v", "avi", "ts", "mts", "m2ts", "wmv", "flv")

    private fun folderVideos(activity: Activity, tree: Uri): JSObject {
        val resolver = activity.contentResolver
        resolver.takePersistableUriPermission(tree, Intent.FLAG_GRANT_READ_URI_PERMISSION)
        val children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree))
        val columns = arrayOf(Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME, Document.COLUMN_MIME_TYPE, Document.COLUMN_SIZE)
        val files = JSONArray()
        // Read the directory once. Opening a playlist does not need to inspect each video.
        checkNotNull(resolver.query(children, columns, null, null, null)).use { cursor ->
            while (cursor.moveToNext()) {
                val title = cursor.getString(1) ?: continue
                val mime = cursor.getString(2) ?: "application/octet-stream"
                if (mime == Document.MIME_TYPE_DIR) continue
                if (!mime.startsWith("video/") && title.substringAfterLast('.', "").lowercase() !in videoExtensions) continue
                val uri = DocumentsContract.buildDocumentUriUsingTree(tree, cursor.getString(0))
                val size = if (cursor.isNull(3)) 0L else cursor.getLong(3).coerceAtLeast(0L)
                files.put(JSObject().put("uri", uri.toString()).put("title", title).put("mime", mime).put("size", size))
            }
        }
        return JSObject().put("folder", true).put("files", files)
    }

    fun picked(activity: Activity, data: Intent?): JSObject {
        val selected = data?.data
        if (selected != null && DocumentsContract.isTreeUri(selected) && !DocumentsContract.isDocumentUri(activity, selected)) {
            return folderVideos(activity, selected)
        }
        val uris = mutableListOf<Uri>()
        data?.clipData?.let { clips -> repeat(clips.itemCount) { uris.add(clips.getItemAt(it).uri) } }
            ?: data?.data?.let { uris.add(it) }
        val files = JSONArray()
        for (uri in uris.distinct()) {
            activity.contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
            files.put(describe(activity, uri))
        }
        return JSObject().put("files", files)
    }

    fun describe(activity: Activity, uri: Uri): JSObject {
        require(uri.scheme == "content")
        var title = "本地媒体"; var size = 0L
        activity.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use {
            if (it.moveToFirst()) { title = it.getString(0) ?: title; if (!it.isNull(1)) size = it.getLong(1) }
        }
        return JSObject().put("uri", uri.toString()).put("title", title).put("size", size)
            .put("mime", activity.contentResolver.getType(uri) ?: "application/octet-stream")
    }
}
