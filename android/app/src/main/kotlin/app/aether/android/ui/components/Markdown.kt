package app.aether.android.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import app.aether.android.ui.theme.Aether
import app.aether.android.ui.theme.AetherShapes
import app.aether.android.ui.theme.AetherSpace
import app.aether.android.ui.theme.AetherType

/** Markdown blocks the chat shows: enough for agent answers, no HTML, no images, no tables. */
sealed interface MdBlock {
    data class Heading(val level: Int, val text: String) : MdBlock
    data class Paragraph(val text: String) : MdBlock
    /** [marker] is "•" or "1." and so on; [task] is null, or whether the box is ticked. */
    data class Item(val marker: String, val text: String, val depth: Int, val task: Boolean? = null) : MdBlock
    data class Code(val text: String) : MdBlock
    data class Quote(val text: String) : MdBlock
}

private val heading = Regex("^(#{1,6})\\s+(.*)$")
private val bullet = Regex("^(\\s*)[-*+]\\s+(.*)$")
private val ordered = Regex("^(\\s*)(\\d+)[.)]\\s+(.*)$")
private val task = Regex("^\\[([ xX])]\\s+(.*)$")

fun parseMarkdown(source: String): List<MdBlock> {
    val out = mutableListOf<MdBlock>()
    val para = StringBuilder()
    fun flush() {
        if (para.isNotBlank()) out += MdBlock.Paragraph(para.toString().trim())
        para.clear()
    }
    val lines = source.replace("\r\n", "\n").split('\n')
    var i = 0
    while (i < lines.size) {
        val line = lines[i]
        val trimmed = line.trimStart()
        when {
            trimmed.startsWith("```") -> {
                flush()
                val code = StringBuilder()
                i++
                while (i < lines.size && !lines[i].trimStart().startsWith("```")) code.appendLine(lines[i++])
                out += MdBlock.Code(code.toString().trimEnd('\n'))
            }
            trimmed.isEmpty() -> flush()
            heading.matches(trimmed) -> {
                flush()
                val m = heading.find(trimmed)!!
                out += MdBlock.Heading(m.groupValues[1].length, m.groupValues[2].trim())
            }
            bullet.matches(line) -> {
                flush()
                val m = bullet.find(line)!!
                val t = task.find(m.groupValues[2])
                out += MdBlock.Item("•", t?.groupValues?.get(2) ?: m.groupValues[2], m.groupValues[1].length / 2, t?.let { it.groupValues[1] != " " })
            }
            ordered.matches(line) -> {
                flush()
                val m = ordered.find(line)!!
                out += MdBlock.Item("${m.groupValues[2]}.", m.groupValues[3], m.groupValues[1].length / 2)
            }
            trimmed.startsWith(">") -> {
                flush()
                out += MdBlock.Quote(trimmed.removePrefix(">").trim())
            }
            else -> para.append(if (para.isEmpty()) trimmed else " $trimmed")
        }
        i++
    }
    flush()
    return out
}

/** Inline marks: `code`, **bold**, *italic* / _italic_, [text](url) (text only, underlined). */
fun inlineMarkdown(text: String, codeStyle: SpanStyle = SpanStyle(fontFamily = FontFamily.Monospace)): AnnotatedString = buildAnnotatedString {
    var i = 0
    while (i < text.length) {
        val c = text[i]
        val rest = text.substring(i)
        when {
            c == '`' && text.indexOf('`', i + 1) > i -> {
                val end = text.indexOf('`', i + 1)
                withStyle(codeStyle) { append(text.substring(i + 1, end)) }
                i = end + 1
            }
            rest.startsWith("**") && text.indexOf("**", i + 2) > i + 1 -> {
                val end = text.indexOf("**", i + 2)
                withStyle(SpanStyle(fontWeight = FontWeight.SemiBold)) { append(inlineMarkdown(text.substring(i + 2, end), codeStyle)) }
                i = end + 2
            }
            (c == '*' || c == '_') && text.indexOf(c, i + 1) > i + 1 && text.getOrNull(i + 1)?.isWhitespace() == false -> {
                val end = text.indexOf(c, i + 1)
                withStyle(SpanStyle(fontStyle = FontStyle.Italic)) { append(inlineMarkdown(text.substring(i + 1, end), codeStyle)) }
                i = end + 1
            }
            c == '[' && Regex("^\\[([^]]+)]\\(([^)]+)\\)").find(rest) != null -> {
                val m = Regex("^\\[([^]]+)]\\(([^)]+)\\)").find(rest)!!
                withStyle(SpanStyle(textDecoration = TextDecoration.Underline)) { append(m.groupValues[1]) }
                i += m.value.length
            }
            else -> {
                append(c)
                i++
            }
        }
    }
}

/** Markdown as plain formatted text (no WebView). */
@Composable
fun MarkdownText(source: String, modifier: Modifier = Modifier) {
    val p = Aether.palette
    val blocks = remember(source) { parseMarkdown(source) }
    val code = SpanStyle(fontFamily = FontFamily.Monospace, background = p.surface3.copy(alpha = 0.6f))
    Column(modifier, verticalArrangement = Arrangement.spacedBy(AetherSpace.s2)) {
        for (b in blocks) when (b) {
            is MdBlock.Heading -> Text(inlineMarkdown(b.text, code), style = if (b.level <= 2) AetherType.lg else AetherType.name, color = p.text)
            is MdBlock.Paragraph -> Text(inlineMarkdown(b.text, code), style = AetherType.body, color = p.text)
            is MdBlock.Item -> Row(Modifier.padding(start = (b.depth * 16).dp)) {
                val mark = when (b.task) { null -> b.marker; true -> "☑"; false -> "☐" }
                Text(mark, style = AetherType.body, color = p.text2, modifier = Modifier.width(22.dp))
                Text(inlineMarkdown(b.text, code), style = AetherType.body, color = p.text, modifier = Modifier.weight(1f))
            }
            is MdBlock.Code -> Text(
                b.text, style = AetherType.mono, color = p.text,
                modifier = Modifier.fillMaxWidth().clip(AetherShapes.sm).background(p.surface).padding(AetherSpace.s3),
            )
            is MdBlock.Quote -> Row(Modifier.height(IntrinsicSize.Min)) {
                Box(Modifier.width(3.dp).fillMaxHeight().background(p.lineStrong))
                Text(inlineMarkdown(b.text, code), style = AetherType.body, color = p.text2, modifier = Modifier.padding(start = AetherSpace.s3))
            }
        }
    }
}
