package app.aether.android.data

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject

/*
 * JSON Canvas as far as the overview needs it (shared/types.ts, CanvasFile). Positions decide which frame holds which
 * element; the phone shows a list, it does not draw the canvas.
 */

@Serializable
data class CanvasNode(
    val id: String,
    val type: String,
    val x: Double = 0.0,
    val y: Double = 0.0,
    val width: Double = 0.0,
    val height: Double = 0.0,
    val file: String? = null,
    val text: String? = null,
    val url: String? = null,
    val label: String? = null,
    /** Present on a frame that is a flow. */
    val flow: JsonObject? = null,
)

@Serializable
data class CanvasEdge(
    val id: String,
    val fromNode: String,
    val toNode: String,
    val label: String? = null,
    val mode: String? = null,
    val `when`: String? = null,
)

@Serializable
data class CanvasFile(val nodes: List<CanvasNode> = emptyList(), val edges: List<CanvasEdge> = emptyList())

/** [kind] is an `EntryKind` for files, `text` or `link` for the others. [path] is set for files only. */
data class CanvasItem(val id: String, val title: String, val kind: String, val path: String?, val detail: String?) {
    val openable: Boolean get() = path != null
}

data class CanvasArrow(val from: String, val to: String, val note: String?)

data class CanvasGroup(
    val id: String,
    val title: String,
    val flow: Boolean,
    val items: List<CanvasItem>,
    val arrows: List<CanvasArrow>,
)

data class CanvasOverview(
    val groups: List<CanvasGroup>,
    val loose: List<CanvasItem>,
    val looseArrows: List<CanvasArrow>,
) {
    val empty: Boolean get() = groups.isEmpty() && loose.isEmpty()
}

fun parseCanvas(text: String): CanvasFile = AetherJson.decodeFromString(CanvasFile.serializer(), text.ifBlank { "{}" })

private fun modeNote(mode: String?, label: String?, whenWord: String?): String? {
    val m = when (mode) {
        "one-free" -> "erster freier Chat"
        "wait-all" -> "wartet auf alle"
        "ask-first" -> "fragt dich zuerst"
        else -> null
    }
    return listOfNotNull(label?.takeIf { it.isNotBlank() }, whenWord?.takeIf { it.isNotBlank() }?.let { "nur bei $it" }, m)
        .joinToString(" · ").ifEmpty { null }
}

private val marks = Regex("""\*\*|__|\*|`""")
private val mdLink = Regex("""\[([^]]+)]\([^)]*\)""")

/** First line of a text element without Markdown marks, as its title. */
private fun firstLine(text: String): String =
    text.lineSequence().map { it.trim().trimStart('#', '-', '>', ' ').replace(mdLink, "$1").replace(marks, "").trim() }
        .firstOrNull { it.isNotEmpty() }?.take(80) ?: "Text"

private fun item(n: CanvasNode): CanvasItem = when (n.type) {
    "file" -> {
        val path = n.file.orEmpty()
        CanvasItem(n.id, displayName(path).ifEmpty { "Datei" }, kindOfPath(path), path, path.substringBeforeLast('/', "").ifEmpty { null })
    }
    "text" -> CanvasItem(n.id, firstLine(n.text.orEmpty()), "text", null, null)
    "link" -> CanvasItem(n.id, n.url.orEmpty().substringAfter("://").substringBefore('/').ifEmpty { "Link" }, "link", null, n.url)
    else -> CanvasItem(n.id, n.label ?: "Rahmen", "folder", null, null)
}

/** Frames (flows first named as such), their elements and the arrows between them; the rest is "loose". */
fun canvasOverview(canvas: CanvasFile): CanvasOverview {
    val groups = canvas.nodes.filter { it.type == "group" }
    val others = canvas.nodes.filter { it.type != "group" }
    val reading = compareBy<CanvasNode>({ it.y }, { it.x })

    fun holder(n: CanvasNode): CanvasNode? {
        val cx = n.x + n.width / 2
        val cy = n.y + n.height / 2
        return groups.filter { it !== n && cx >= it.x && cx <= it.x + it.width && cy >= it.y && cy <= it.y + it.height }
            .minByOrNull { it.width * it.height }
    }

    val groupOf = others.associate { it.id to holder(it)?.id }
    val title = canvas.nodes.associate { it.id to item(it).title }

    fun arrow(e: CanvasEdge) = CanvasArrow(title[e.fromNode] ?: "?", title[e.toNode] ?: "?", modeNote(e.mode, e.label, e.`when`))
    // An arrow belongs to a frame when both ends sit in it (or one end is the frame itself and the other sits in it).
    fun frameOf(id: String): String? = if (groups.any { it.id == id }) null else groupOf[id]
    val arrowsIn = HashMap<String, MutableList<CanvasArrow>>()
    val looseArrows = mutableListOf<CanvasArrow>()
    for (e in canvas.edges) {
        val a = frameOf(e.fromNode)
        val b = frameOf(e.toNode)
        val home = if (a != null && a == b) a else null
        if (home != null) arrowsIn.getOrPut(home) { mutableListOf() } += arrow(e) else looseArrows += arrow(e)
    }

    return CanvasOverview(
        groups = groups.sortedWith(reading).map { g ->
            CanvasGroup(
                g.id, g.label?.takeIf { it.isNotBlank() } ?: "Rahmen", g.flow != null,
                others.filter { groupOf[it.id] == g.id }.sortedWith(reading).map(::item), arrowsIn[g.id].orEmpty(),
            )
        },
        loose = others.filter { groupOf[it.id] == null }.sortedWith(reading).map(::item),
        looseArrows = looseArrows,
    )
}
