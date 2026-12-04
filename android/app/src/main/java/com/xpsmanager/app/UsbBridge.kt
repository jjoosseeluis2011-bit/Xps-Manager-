package com.xpsmanager.app

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.provider.DocumentsContract
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.ComponentActivity
import androidx.activity.result.ActivityResultLauncher
import androidx.documentfile.provider.DocumentFile
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap

/**
 * Camada nativa de USB/armazenamento removível.
 * O Android não entrega o pendrive de massa como um disco bruto para o app:
 * o caminho oficial é o Storage Access Framework (ACTION_OPEN_DOCUMENT_TREE),
 * com permissão persistente. O WebView só recebe o resultado.
 */
private data class PendingWrite(val path: String, val buffer: ByteArrayOutputStream)

class UsbBridge(
    private val activity: ComponentActivity,
    private val webView: WebView,
    private val treeLauncher: ActivityResultLauncher<Intent>,
) {
    private val writes = ConcurrentHashMap<String, PendingWrite>()
    private var pendingAccessId: String? = null

    fun onTree(uri: Uri?) {
        val id = pendingAccessId
        pendingAccessId = null
        if (id == null) return
        if (uri == null) {
            resolve(id, false, "Permissão do volume cancelada.")
            return
        }
        val flags = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
        activity.contentResolver.takePersistableUriPermission(uri, flags)
        activity.getPreferences(Activity.MODE_PRIVATE).edit().putString(PREF_TREE, uri.toString()).apply()
        resolve(id, true, data = statusData())
    }

    @JavascriptInterface
    fun invoke(id: String, method: String, payload: String) {
        activity.runOnUiThread {
            try {
                val json = JSONObject(payload.ifEmpty { "{}" })
                when (method) {
                    "status" -> resolve(id, true, data = statusData())
                    "requestAccess" -> requestAccess(id)
                    "list" -> resolve(id, true, data = list(json.optString("path")))
                    "exists" -> resolve(id, true, data = exists(json.optString("path")))
                    "mkdirs" -> {
                        ensureParent(json.optString("path"), asFile = false)
                        resolve(id, true, data = JSONObject())
                    }
                    "remove" -> {
                        val doc = find(json.optString("path")) ?: error("Arquivo não encontrado no pendrive.")
                        if (!doc.delete()) error("O Android recusou apagar este item.")
                        resolve(id, true, data = JSONObject())
                    }
                    "hash" -> resolve(id, true, data = hash(json.optString("path")))
                    "read" -> resolve(id, true, data = readBase64(json.optString("path")))
                    "writeBegin" -> {
                        writes[json.getString("id")] = PendingWrite(json.getString("path"), ByteArrayOutputStream())
                        resolve(id, true, data = JSONObject())
                    }
                    "writeChunk" -> {
                        val pending = writes[json.getString("id")] ?: error("Transferência USB interrompida.")
                        pending.buffer.write(android.util.Base64.decode(json.getString("data"), android.util.Base64.DEFAULT))
                        resolve(id, true, data = JSONObject())
                    }
                    "writeEnd" -> {
                        val transferId = json.getString("id")
                        val pending = writes.remove(transferId) ?: error("Transferência USB interrompida.")
                        val bytes = pending.buffer.toByteArray()
                        writeBytes(pending.path, bytes)
                        resolve(id, true, data = JSONObject().put("sha256", sha256(bytes)))
                    }
                    "stat" -> resolve(id, true, data = statusData())
                    else -> resolve(id, false, "Operação USB desconhecida.")
                }
            } catch (error: Exception) {
                resolve(id, false, error.message ?: "Falha no pendrive.")
            }
        }
    }

    private fun requestAccess(id: String) {
        pendingAccessId = id
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).addFlags(
            Intent.FLAG_GRANT_READ_URI_PERMISSION or
                Intent.FLAG_GRANT_WRITE_URI_PERMISSION or
                Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION or
                Intent.FLAG_GRANT_PREFIX_URI_PERMISSION,
        )
        treeLauncher.launch(intent)
    }

    private fun root(): DocumentFile? {
        val saved = activity.getPreferences(Activity.MODE_PRIVATE).getString(PREF_TREE, null) ?: return null
        return DocumentFile.fromTreeUri(activity, Uri.parse(saved))
    }

    private fun statusData(): JSONObject {
        val document = root()
        return JSONObject()
            .put("connected", document != null)
            .put("granted", document != null && document.canWrite())
            .put("label", document?.name ?: "Pendrive USB")
            .put("total", JSONObject.NULL)
            .put("free", JSONObject.NULL)
    }

    private fun find(path: String): DocumentFile? {
        var current = root() ?: return null
        for (part in path.split("/").filter { it.isNotBlank() && it != "." && it != ".." }) {
            current = current.findFile(part) ?: return null
        }
        return current
    }

    private fun ensureParent(path: String, asFile: Boolean): DocumentFile {
        var current = root() ?: error("Nenhum volume USB autorizado.")
        val parts = path.split("/").filter { it.isNotBlank() && it != "." && it != ".." }
        if (parts.isEmpty()) return current
        val last = if (asFile) parts.dropLast(1) else parts
        for (part in last) {
            val next = current.findFile(part)
            current = when {
                next == null -> current.createDirectory(part) ?: error("Não foi possível criar $part")
                next.isDirectory -> next
                else -> error("$part já existe e não é pasta.")
            }
        }
        return current
    }

    private fun exists(path: String): Boolean = find(path) != null

    private fun list(path: String): JSONArray {
        val dir = if (path.isBlank()) root() ?: error("Nenhum volume USB autorizado.") else find(path) ?: error("Pasta não encontrada.")
        if (!dir.isDirectory) error("Isto não é uma pasta.")
        val array = JSONArray()
        for (child in dir.listFiles()) {
            array.put(
                JSONObject()
                    .put("name", child.name ?: "")
                    .put("kind", if (child.isDirectory) "directory" else "file")
                    .put("size", if (child.isFile) child.length() else JSONObject.NULL),
            )
        }
        return array
    }

    private fun writeBytes(path: String, bytes: ByteArray) {
        val parent = ensureParent(path, asFile = true)
        val name = path.substringAfterLast("/")
        parent.findFile(name)?.delete()
        val mime = when {
            name.endsWith(".wav", true) -> "audio/wav"
            name.endsWith(".mid", true) -> "audio/midi"
            else -> "application/octet-stream"
        }
        val target = parent.createFile(mime, name) ?: error("Não foi possível criar o arquivo no pendrive.")
        activity.contentResolver.openOutputStream(target.uri)?.use { it.write(bytes) } ?: error("Sem permissão de escrita.")
    }

    private fun hash(path: String): String {
        val doc = find(path) ?: error("Arquivo não encontrado no pendrive.")
        val bytes = activity.contentResolver.openInputStream(doc.uri)?.use { it.readBytes() } ?: error("Não foi possível ler o arquivo.")
        return sha256(bytes)
    }

    private fun readBase64(path: String): String {
        val doc = find(path) ?: error("Arquivo não encontrado no pendrive.")
        val bytes = activity.contentResolver.openInputStream(doc.uri)?.use { it.readBytes() } ?: error("Não foi possível ler o arquivo.")
        return android.util.Base64.encodeToString(bytes, android.util.Base64.NO_WRAP)
    }

    private fun sha256(bytes: ByteArray): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(bytes)
        return digest.joinToString("") { "%02x".format(it) }
    }

    private fun resolve(id: String, ok: Boolean, error: String? = null, data: Any? = null) {
        val body = JSONObject().put("ok", ok)
        if (error != null) body.put("error", error)
        if (data is JSONObject) body.put("data", data)
        else if (data is JSONArray) body.put("data", data)
        else if (data is String) body.put("data", data)
        else if (data is Boolean) body.put("data", data)
        val quoted = JSONObject.quote(body.toString())
        webView.evaluateJavascript("window.__xpsResolve && window.__xpsResolve(${JSONObject.quote(id)}, $quoted)", null)
    }

    companion object {
        private const val PREF_TREE = "xps_usb_tree"
        fun treeDocumentId(uri: Uri): String? = DocumentsContract.getTreeDocumentId(uri)
    }
}
