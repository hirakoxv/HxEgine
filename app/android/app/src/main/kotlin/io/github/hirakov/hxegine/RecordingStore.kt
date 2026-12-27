package io.github.hirakov.hxegine

import android.content.ContentValues
import android.content.Context
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import androidx.core.content.FileProvider
import java.io.File

internal data class SavedRecording(val uri: Uri, val label: String)

/** Publishes a finished temporary MP4 where the user can find and share it. */
internal object RecordingStore {
    fun publish(context: Context, tempFile: File, displayName: String): SavedRecording {
        val resolver = context.contentResolver
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val values = ContentValues().apply {
                put(MediaStore.Video.Media.DISPLAY_NAME, displayName)
                put(MediaStore.Video.Media.MIME_TYPE, "video/mp4")
                put(
                    MediaStore.Video.Media.RELATIVE_PATH,
                    "${Environment.DIRECTORY_MOVIES}/HxEgine",
                )
                put(MediaStore.Video.Media.IS_PENDING, 1)
            }
            val collection = MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
            val uri = resolver.insert(collection, values)
                ?: error("Could not create a gallery entry")
            try {
                val output = resolver.openOutputStream(uri)
                    ?: error("Could not open the gallery entry")
                output.use { destination ->
                    tempFile.inputStream().use { source -> source.copyTo(destination) }
                }
                val complete = ContentValues().apply {
                    put(MediaStore.Video.Media.IS_PENDING, 0)
                }
                resolver.update(uri, complete, null, null)
                return SavedRecording(
                    uri,
                    "Saved to Movies/HxEgine/$displayName",
                )
            } catch (error: Exception) {
                runCatching { resolver.delete(uri, null, null) }
                throw error
            }
        }
        val root = context.getExternalFilesDir(Environment.DIRECTORY_MOVIES)
            ?: File(context.filesDir, "Movies")
        val folder = File(root, "HxEgine").apply { mkdirs() }
        var target = File(folder, displayName)
        if (target.exists()) {
            val stem = displayName.removeSuffix(".mp4")
            var suffix = 1
            while (target.exists()) {
                target = File(folder, "$stem-$suffix.mp4")
                suffix++
            }
        }
        tempFile.inputStream().use { source ->
            target.outputStream().use { destination -> source.copyTo(destination) }
        }
        val uri = FileProvider.getUriForFile(
            context,
            "${context.packageName}.recordings",
            target,
        )
        return SavedRecording(uri, "Saved to Movies/HxEgine/${target.name}")
    }
}
