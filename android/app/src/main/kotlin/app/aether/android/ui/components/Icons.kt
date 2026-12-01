package app.aether.android.ui.components

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.addPathNodes
import androidx.compose.ui.unit.dp

/** Line icons (24 px grid, stroke 1.75, round caps) in the style of lucide; drawn from path data, no icon library. */
private fun icon(name: String, vararg paths: String): ImageVector =
    ImageVector.Builder(name, 24.dp, 24.dp, 24f, 24f).apply {
        for (d in paths) {
            addPath(
                pathData = addPathNodes(d),
                stroke = SolidColor(Color.Black),
                strokeLineWidth = 1.75f,
                strokeLineCap = StrokeCap.Round,
                strokeLineJoin = StrokeJoin.Round,
            )
        }
    }.build()

object AetherIcons {
    val Home = icon("home", "M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z", "M9 22V12h6v10")
    val Folder = icon("folder", "M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2z")
    val Chat = icon("chat", "M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z")
    val Note = icon("note", "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z", "M14 2v6h6", "M16 13H8", "M16 17H8", "M10 9H8")
    val Sliders = icon("sliders", "M4 21v-7", "M4 10V3", "M12 21v-9", "M12 8V3", "M20 21v-5", "M20 12V3", "M1 14h6", "M9 8h6", "M17 16h6")
    val Qr = icon("qr", "M3 3h7v7H3z", "M14 3h7v7h-7z", "M3 14h7v7H3z", "M14 14h3v3h-3z", "M21 14v.01", "M14 21h3", "M21 17v4")
    val Search = icon("search", "M3 11a8 8 0 1 0 16 0a8 8 0 1 0-16 0", "M21 21l-4.3-4.3")
    val Send = icon("send", "M22 2L15 22l-4-9-9-4z", "M22 2L11 13")
    val Back = icon("back", "M12 19l-7-7 7-7", "M19 12H5")
    val Link = icon("link", "M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71", "M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71")
    val Laptop = icon("laptop", "M20 16V7a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v9", "M20 16H4", "M20 16l1.28 2.55a1 1 0 0 1-.9 1.45H3.62a1 1 0 0 1-.9-1.45L4 16")
    val Plus = icon("plus", "M5 12h14", "M12 5v14")
    val Refresh = icon("refresh", "M3 12a9 9 0 0 1 15-6.7L21 8", "M21 3v5h-5", "M21 12a9 9 0 0 1-15 6.7L3 16", "M3 21v-5h5")
    val Shield = icon("shield", "M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z")
    val Check = icon("check", "M20 6L9 17l-5-5")
    val Stop = icon("stop", "M6 6h12v12H6z")
    val Close = icon("close", "M18 6L6 18", "M6 6l12 12")
    val Question = icon("question", "M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0", "M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3", "M12 17h.01")
    val Wifi = icon("wifi", "M5 13a10 10 0 0 1 14 0", "M8.5 16.5a5 5 0 0 1 7 0", "M2 8.8a15 15 0 0 1 20 0", "M12 20h.01")
    val Globe = icon("globe", "M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0", "M3 12h18", "M12 3a14 14 0 0 1 0 18a14 14 0 0 1 0-18")
    val Flow = icon("flow", "M3 5a2 2 0 1 0 4 0a2 2 0 1 0-4 0", "M17 19a2 2 0 1 0 4 0a2 2 0 1 0-4 0", "M7 5h6a4 4 0 0 1 4 4v8")
    val Camera = icon("camera", "M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3z", "M9 13a3 3 0 1 0 6 0a3 3 0 1 0-6 0")
    val ChevronRight = icon("chevron-right", "M9 18l6-6-6-6")
    val ChevronDown = icon("chevron-down", "M6 9l6 6 6-6")
    val More = icon("more", "M12 12h.01", "M19 12h.01", "M5 12h.01")
    val Edit = icon("edit", "M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5z", "M15 5l4 4")
    val Trash = icon("trash", "M3 6h18", "M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6", "M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2", "M10 11v6", "M14 11v6")
    val Canvas = icon("canvas", "M3 3h7v9H3z", "M14 3h7v5h-7z", "M14 12h7v9h-7z", "M3 16h7v5H3z")
    val Image = icon("image", "M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z", "M9 8.5a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0-3 0", "M21 15l-5-5L5 21")
    val Card = icon("card", "M16 18l6-6-6-6", "M8 6l-6 6 6 6")
    val Focus = icon("focus", "M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z", "M12 3v18")
    val File = icon("file", "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z", "M14 2v6h6")
    val Save = icon("save", "M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z", "M17 21v-8H7v8", "M7 3v5h8")
    val Alert = icon("alert", "M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z", "M12 9v4", "M12 17h.01")
    val Text = icon("text", "M4 7V4h16v3", "M9 20h6", "M12 4v16")
    val Arrow = icon("arrow", "M5 12h14", "M12 5l7 7-7 7")
    val Battery = icon("battery", "M3 7h14a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2z", "M22 11v2")
}

/** Icon and spoken name of an entry kind (`EntryKind` or `text` / `link` on a canvas). */
fun kindIcon(kind: String): ImageVector = when (kind) {
    "folder" -> AetherIcons.Folder
    "chat" -> AetherIcons.Chat
    "note" -> AetherIcons.Note
    "canvas" -> AetherIcons.Canvas
    "card" -> AetherIcons.Card
    "focus" -> AetherIcons.Focus
    "web", "link" -> AetherIcons.Globe
    "image" -> AetherIcons.Image
    "text" -> AetherIcons.Text
    else -> AetherIcons.File
}
