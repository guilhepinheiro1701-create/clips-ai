/** Posting a clip: where, when, and one button that says exactly what it will do. */
package app.clipforge.android.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.snapping.rememberSnapFlingBehavior
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.setProgress
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.clipforge.android.data.*
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.launch
import java.time.DayOfWeek
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.YearMonth
import java.time.ZoneId
import java.time.temporal.WeekFields
import java.util.Locale
import kotlin.math.abs

/**
 * What can be posted. [taken] platforms already have this video, and the server takes each once. With
 * [editable], one title and caption are typed here for every platform.
 */
class PostPlan(
    val texts: Map<String, PlatformText>, val taken: Set<String>, val editable: Boolean = false,
    val send: suspend (platforms: List<String>, texts: Map<String, PlatformText>, at: String?) -> Unit,
)

fun parseTags(text: String) = text.split(Regex("[\\s,]+")).map { it.trimStart('#') }.filter { it.isNotEmpty() }.distinct().take(30)

fun privacyName(id: String) = when (id) {
    "public", "PUBLIC_TO_EVERYONE" -> "Todos"
    "unlisted" -> "Quem tem o link"
    "private", "SELF_ONLY" -> "Só eu"
    "MUTUAL_FOLLOW_FRIENDS" -> "Amigos"
    "FOLLOWER_OF_CREATOR" -> "Seguidores"
    else -> id
}

@Composable
fun FieldLabel(text: String) = Text(text, Modifier.padding(start = 16.dp, top = 4.dp), style = Type.Footnote, color = Ink.Secondary)

/** TikTok's rules: the choices are the account's own, and nothing may be chosen for the owner. */
@Composable
fun TikTokPrivacy(account: Account, selected: String?, onSelect: (String) -> Unit) {
    val api = LocalApi.current
    val app = LocalApp.current
    var options by remember { mutableStateOf<List<String>?>(null) }
    var problem by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(account.id) { app.attempt({ problem = it }) { options = api.tiktokPrivacy(account.id) } }
    FieldLabel("Quem pode ver no TikTok")
    when {
        problem != null -> Text("As opções do TikTok não carregaram: $problem", Modifier.padding(horizontal = 16.dp), style = Type.Footnote, color = Ink.Warn)
        options == null -> Box(Modifier.height(44.dp).padding(start = 16.dp), Alignment.CenterStart) { Spinner() }
        else -> ChipRow { options!!.forEach { Chip(privacyName(it), selected == it) { onSelect(it) } } }
    }
}

@Composable
fun ColumnScope.Schedule(plan: PostPlan) {
    val app = LocalApp.current
    val sheets = LocalSheets.current
    val accounts = app.overview.collectAsStateWithLifecycle().value.accounts
    val open = PLATFORMS.filter { p -> p !in plan.taken && accounts.any { it.platform == p } }
    if (open.isEmpty()) {
        Text(
            if (accounts.isEmpty()) "Nenhuma conta para postar está conectada. Conecte em Ferramentas › Configurações do ClipForge."
            else "Este vídeo já está postado ou agendado em todas as contas conectadas.",
            Modifier.padding(horizontal = 4.dp), color = Ink.Secondary,
        )
        GlassButton("Pronto", Modifier.fillMaxWidth()) { sheets.hide() }
        return
    }

    var platforms by remember { mutableStateOf(open.toSet()) }
    val first = plan.texts.values.firstOrNull() ?: PlatformText()
    var title by remember { mutableStateOf(first.title) }
    var caption by remember { mutableStateOf(first.caption) }
    var tags by remember { mutableStateOf(first.hashtags.joinToString(" ") { "#$it" }) }
    var privacy by remember { mutableStateOf(plan.texts["tiktok"]?.privacy) }
    var later by remember { mutableStateOf(true) }
    val start = remember { Instant.now().local().plusHours(1) }
    var day by remember { mutableStateOf(start.toLocalDate()) }
    var time by remember { mutableStateOf(LocalTime.of(start.hour, 0)) }
    var busy by remember { mutableStateOf(false) }

    FieldLabel("Onde")
    ChipRow {
        open.forEach { p -> Chip(platformName(p), p in platforms) { platforms = if (p in platforms) platforms - p else platforms + p } }
    }
    if (plan.taken.isNotEmpty()) Text(
        "Já postado ou agendado no ${PLATFORMS.filter { it in plan.taken }.joinToString(" e ", transform = ::platformName)}.",
        Modifier.padding(horizontal = 16.dp), style = Type.Footnote, color = Ink.Tertiary,
    )
    if (plan.editable) {
        val sentences = KeyboardOptions(KeyboardCapitalization.Sentences)
        Field(title, "Título", keyboard = sentences) { title = it.take(100) }
        Field(caption, "Legenda", lines = 3, keyboard = sentences) { caption = it.take(2200) }
        Field(tags, "Hashtags", hint = "#gaming #shorts") { tags = it }
    }
    val tiktok = accounts.find { it.platform == "tiktok" }
    if (tiktok != null && "tiktok" in platforms) {
        TikTokPrivacy(tiktok, privacy) { privacy = it }
        Text(
            "Os posts do ClipForge no TikTok chegam como aviso na Caixa de entrada do app do TikTok, até 5 a cada 24 horas. Você publica por lá.",
            Modifier.padding(horizontal = 16.dp), style = Type.Footnote, color = Ink.Tertiary,
        )
    }

    FieldLabel("Quando")
    Segments(listOf(true to "Num horário", false to "Agora"), later) { later = it }
    AnimatedVisibility(later) {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            var month by remember { mutableStateOf(YearMonth.from(day)) }
            Column(Modifier.well(Shapes.Pane).padding(12.dp)) {
                MonthHeader(month, earliest = YearMonth.now()) { month = it }
                MonthGrid(month, day, emptyMap(), earliest = LocalDate.now()) { day = it }
            }
            TimeWheels(time) { time = it }
        }
    }

    val at = day.atTime(time).atZone(ZoneId.systemDefault()).toInstant()
    val missing = when {
        platforms.isEmpty() -> "Escolha onde postar"
        "tiktok" in platforms && privacy == null -> "Escolha quem vê no TikTok"
        plan.editable && "youtube" in platforms && title.isBlank() -> "O YouTube precisa de título"
        later && at.isBefore(Instant.now()) -> "Esse horário já passou"
        else -> null
    }
    Spacer(Modifier.height(4.dp))
    GlassButton(
        missing ?: if (later) "Agendar para ${at.dayAndTime()}" else "Postar agora no ${if (platforms.size == 1) platformName(platforms.first()) else count(platforms.size, "plataforma")}",
        Modifier.fillMaxWidth(), Look.Solid, enabled = missing == null, busy = busy,
    ) {
        busy = true
        app.act(if (later) "Agendado para ${at.dayAndTime()}" else "Postando agora") {
            try {
                val texts = plan.texts.mapValues { (p, t) ->
                    (if (plan.editable) t.copy(title = title.trim(), caption = caption.trim(), hashtags = parseTags(tags)) else t)
                        .copy(privacy = if (p == "tiktok") privacy else t.privacy)
                }
                plan.send(PLATFORMS.filter { it in platforms }, texts, if (later) at.toString() else null)
                sheets.hide()
            } finally { busy = false }
        }
    }
}

// --- Days -------------------------------------------------------------------

@Composable
fun MonthHeader(month: YearMonth, modifier: Modifier = Modifier, earliest: YearMonth? = null, onToday: (() -> Unit)? = null, onMonth: (YearMonth) -> Unit) {
    Row(modifier.fillMaxWidth().padding(start = 10.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(month.format(ptBr("MMMM yyyy")), Modifier.weight(1f), style = Type.Headline)
        @Composable fun step(icon: androidx.compose.ui.graphics.vector.ImageVector, label: String, by: Long, on: Boolean = true) =
            Box(Modifier.pressable(on, label, sink = 0.88f) { onMonth(month.plusMonths(by)) }.size(48.dp), Alignment.Center) {
                Icon(icon, label, Modifier.size(21.dp), if (on) Ink.Primary else Ink.Primary.copy(alpha = 0.2f))
            }
        if (onToday != null) Text("Hoje", Modifier.pressable(label = "Ir para hoje", onClick = onToday).padding(horizontal = 14.dp, vertical = 12.dp), style = Type.Subhead, color = LocalAccent.current.light)
        step(Icons.Back, "Mês anterior", -1, earliest == null || month > earliest)
        step(Icons.Forward, "Próximo mês", 1)
    }
}

@Composable
fun MonthGrid(month: YearMonth, selected: LocalDate, marks: Map<LocalDate, List<Color>>, earliest: LocalDate? = null, onSelect: (LocalDate) -> Unit) {
    val firstDay: DayOfWeek = remember { WeekFields.of(Locale.getDefault()).firstDayOfWeek }
    val today = LocalDate.now()
    val lead = (month.atDay(1).dayOfWeek.value - firstDay.value + 7) % 7
    val cell = if (isWide()) 38.dp else 48.dp
    Column {
        Row(Modifier.fillMaxWidth().padding(vertical = if (isWide()) 0.dp else 4.dp).clearAndSetSemantics {}) {
            (0L..6L).forEach {
                Text(firstDay.plus(it).getDisplayName(java.time.format.TextStyle.NARROW, Locale.forLanguageTag("pt-BR")), Modifier.weight(1f), Ink.Tertiary, style = Type.Caption, textAlign = TextAlign.Center)
            }
        }
        (0 until (lead + month.lengthOfMonth() + 6) / 7).forEach { week ->
            Row(Modifier.fillMaxWidth()) {
                (0..6).forEach { column ->
                    val n = week * 7 + column - lead + 1
                    if (n !in 1..month.lengthOfMonth()) { Spacer(Modifier.weight(1f)); return@forEach }
                    val day = month.atDay(n)
                    val on = day == selected
                    val usable = earliest == null || day >= earliest
                    val dots = marks[day].orEmpty()
                    Box(
                        Modifier.weight(1f).pressable(usable, sink = 0.9f) { onSelect(day) }.semantics {
                            this.selected = on
                            contentDescription = day.format(ptBr("EEEE, d 'de' MMMM")) + if (dots.isEmpty()) "" else ", ${count(dots.size, "post")}"
                        }.height(cell),
                        Alignment.Center,
                    ) {
                        Box(
                            Modifier.size(minOf(cell, 42.dp)).then(if (on) Modifier.solid() else if (day == today) Modifier.glass(Shapes.Pill) else Modifier).clearAndSetSemantics {},
                            Alignment.Center,
                        ) {
                            Text("$n", style = Type.Subhead, color = if (on) Ink.Night else if (usable) Ink.Primary else Ink.Primary.copy(alpha = 0.25f))
                            Row(Modifier.align(Alignment.BottomCenter).padding(bottom = if (isWide()) 3.dp else 5.dp), Arrangement.spacedBy(2.5.dp)) {
                                dots.distinct().take(3).forEach { Box(Modifier.size(4.5.dp).clip(Shapes.Pill).background(if (on) Ink.Night else it)) }
                            }
                        }
                    }
                }
            }
        }
    }
}

// --- Time -------------------------------------------------------------------

private val Notch = 44.dp

@Composable
fun TimeWheels(time: LocalTime, onTime: (LocalTime) -> Unit) {
    Box(Modifier.fillMaxWidth().well(Shapes.Pane), Alignment.Center) {
        Box(Modifier.width(220.dp).height(Notch).clip(Shapes.Small).background(Color.White.copy(alpha = 0.12f)))
        Row(verticalAlignment = Alignment.CenterVertically) {
            Wheel("Hora", 24, 1, time.hour) { onTime(time.withHour(it)) }
            Text(":", style = Type.Title)
            Wheel("Minuto", 12, 5, time.minute / 5) { onTime(time.withMinute(it * 5)) }
        }
    }
}

/** Endless, like the real thing: it starts in the middle of a very long list. */
@Composable
private fun Wheel(name: String, size: Int, step: Int, value: Int, onValue: (Int) -> Unit) {
    val state = rememberLazyListState(size * 200 + value - 1)
    val haptics = LocalHapticFeedback.current
    val scope = rememberCoroutineScope()
    val latest by rememberUpdatedState(onValue)
    val centre by remember {
        derivedStateOf {
            val info = state.layoutInfo
            val middle = (info.viewportStartOffset + info.viewportEndOffset) / 2
            info.visibleItemsInfo.minByOrNull { abs(it.offset + it.size / 2 - middle) }?.index ?: (size * 200 + value)
        }
    }
    LaunchedEffect(state) {
        snapshotFlow { centre }.drop(1).collect { latest(it % size); haptics.performHapticFeedback(HapticFeedbackType.SegmentFrequentTick) }
    }
    // Whatever the wheel doesn't use must not drag the sheet away.
    val keep = remember {
        object : NestedScrollConnection {
            override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource) = available
            override suspend fun onPostFling(consumed: Velocity, available: Velocity) = available
        }
    }
    LazyColumn(
        Modifier.width(96.dp).height(Notch * 3).nestedScroll(keep).clearAndSetSemantics {
            contentDescription = name
            stateDescription = "%02d".format(centre % size * step)
            progressBarRangeInfo = ProgressBarRangeInfo((centre % size).toFloat(), 0f..(size - 1f), size - 2)
            setProgress { to -> scope.launch { state.scrollToItem(centre - centre % size + to.toInt() - 1) }; true }
        },
        state, flingBehavior = rememberSnapFlingBehavior(state), horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        items(size * 400) { i ->
            Box(Modifier.fillMaxWidth().height(Notch).graphicsLayer { alpha = if (i == centre) 1f else 0.38f }, Alignment.Center) {
                Text("%02d".format(i % size * step), style = Type.Title)
            }
        }
    }
}
