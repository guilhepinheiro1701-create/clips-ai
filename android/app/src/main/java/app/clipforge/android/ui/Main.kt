/** The signed-in app: five places, the dock that moves between them, and the screens that open over them. */
package app.clipforge.android.ui

import androidx.compose.animation.*
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavBackStackEntry
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.NavHostController
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import app.clipforge.android.data.Crashes
import kotlinx.coroutines.delay
import dev.chrisbanes.haze.HazeState

enum class Tab(val route: String, val label: String, val icon: ImageVector, val accent: Accent) {
    Home("home", "Início", Icons.Home, Accent.Home),
    Review("review", "Revisão", Icons.Review, Accent(345f)),
    Metrics("metrics", "Métricas", Icons.Chart, Accent(190f)),
    Calendar("calendar", "Agenda", Icons.Calendar, Accent(252f)),
    Ranking("ranking", "Viewx", Icons.Trophy, Accent(85f)),
}

val LocalNav = staticCompositionLocalOf<NavHostController> { error("No navigation") }

fun NavHostController.openTab(tab: Tab) = navigate(tab.route) {
    popUpTo(graph.findStartDestination().id) { saveState = true }
    launchSingleTop = true
    restoreState = true
}

fun NavHostController.openLumi() = navigate("talk") { launchSingleTop = true }

/** Two quick taps on Back must not pop the last screen and leave nothing. */
fun NavHostController.back() { if (previousBackStackEntry != null) popBackStack() }

// --- A poster grows into the player it opens ----------------------------------

@OptIn(ExperimentalSharedTransitionApi::class)
private val LocalShared = staticCompositionLocalOf<SharedTransitionScope?> { null }
private val LocalScreen = staticCompositionLocalOf<AnimatedVisibilityScope?> { null }

@OptIn(ExperimentalSharedTransitionApi::class)
@Composable
fun Modifier.shared(key: String, shape: Shape = Shapes.Inner): Modifier {
    val scope = LocalShared.current ?: return this
    val screen = LocalScreen.current ?: return this
    return with(scope) {
        this@shared.sharedBounds(
            rememberSharedContentState(key), screen, fadeIn(tween(180)), fadeOut(tween(180)),
            boundsTransform = { _, _ -> Motion.settle() }, resizeMode = SharedTransitionScope.ResizeMode.RemeasureToBounds,
            clipInOverlayDuringTransition = OverlayClip(shape),
        )
    }
}

@OptIn(ExperimentalSharedTransitionApi::class)
@Composable
fun Main(backdrop: HazeState) {
    val app = LocalApp.current
    val overview by app.overview.collectAsStateWithLifecycle()
    val nav = rememberNavController()
    val context = androidx.compose.ui.platform.LocalContext.current
    LocalSheets.current.goTo = { nav.navigate(it) }
    val entry by nav.currentBackStackEntryAsState()
    val tab = Tab.entries.find { it.route == entry?.destination?.route }
    var place by rememberSaveable { mutableStateOf(Tab.Home) } // the dock slides away still showing the tab it was on
    LaunchedEffect(tab) { tab?.let { place = it } }
    LaunchedEffect(entry) { Crashes.screen = entry?.destination?.route.orEmpty() }

    // Reviews, renders and posts move on by themselves, on the server.
    WhileVisible(Unit, 10_000) { app.refresh() }
    AutoUpdate()

    // A tapped notification, or a video shared from another app.
    LaunchedEffect(app.goTo) { app.goTo?.let { route -> app.goTo = null; Tab.entries.find { it.route == route }?.let(nav::openTab) ?: runCatching { nav.navigate(route) } } }
    LaunchedEffect(app.incoming) { if (app.incoming != null) nav.navigate("new") { launchSingleTop = true } }
    val wide = isWide()

    // Lying still on a tab for a while, the phone becomes a panel (Rest.kt).
    val idle = remember { Idle() }
    val quiet = !LocalSheets.current.open && wide && tab != null && tab != Tab.Review // a review plays its video there
    LaunchedEffect(quiet, tab, idle.touches) {
        val rest = RestPrefs.of(context)
        if (quiet && rest.auto) { delay(rest.after * 1000L); nav.navigate("rest") { launchSingleTop = true } }
    }

    CompositionLocalProvider(LocalNav provides nav) {
        Box(Modifier.fillMaxSize().then(idle.watch)) {
            Blurred(backdrop, Modifier.fillMaxSize()) {
                Wallpaper()
                SharedTransitionLayout(Modifier.fillMaxSize()) {
                    CompositionLocalProvider(LocalShared provides this) {
                        NavHost(
                            nav, Tab.Home.route, Modifier.fillMaxSize(),
                            enterTransition = { if (toTab) fadeIn(tween(260)) + slideInHorizontally(tween(420, easing = Motion.Out)) { it / 9 * side } else fadeIn(tween(260)) + slideInVertically(Motion.settle()) { it / 12 } },
                            exitTransition = { if (toTab) fadeOut(tween(140)) + slideOutHorizontally(tween(260)) { -it / 14 * side } else fadeOut(tween(160)) + scaleOut(tween(320, easing = Motion.Out), 0.965f) },
                            popEnterTransition = { fadeIn(tween(240)) + scaleIn(tween(360, easing = Motion.Out), 0.965f) },
                            popExitTransition = { fadeOut(tween(200)) + slideOutVertically(tween(260)) { it / 12 } },
                        ) {
                            fun screen(route: String, content: @Composable (NavBackStackEntry) -> Unit) = composable(route) {
                                CompositionLocalProvider(LocalScreen provides this) { content(it) }
                            }
                            fun tab(tab: Tab, content: @Composable () -> Unit) = screen(tab.route) {
                                CompositionLocalProvider(LocalRail provides if (wide) RailWidth else 0.dp) { Lit(tab.accent, content = content) }
                            }
                            tab(Tab.Home) { Home(overview) }
                            tab(Tab.Review) { ReviewScreen(overview) }
                            tab(Tab.Calendar) { CalendarScreen(overview) }
                            tab(Tab.Metrics) { MetricsScreen() }
                            // Projects open from Home (the dock keeps five tabs), Lumi from the pill at the top of every tab.
                            screen("talk") { LumiScreen() }
                            screen("projects") { Lit(Accent(165f)) { ProjectsScreen(overview) } }
                            tab(Tab.Ranking) { RankingScreen() }
                            screen("quick-review") { ReviewFlow(null, overview) }
                            screen("review/{id}") { ReviewFlow(it.arguments!!.getString("id")!!, overview) }
                            screen("project/{id}") { ProjectScreen(it.arguments!!.getString("id")!!) }
                            screen("clip/{id}") { ClipScreen(it.arguments!!.getString("id")!!, overview) }
                            screen("editor/{id}") { EditorScreen(it.arguments!!.getString("id")!!) }
                            screen("new") { NewProjectScreen() }
                            screen("library") { LibraryScreen() }
                            screen("clips?favorites={favorites}") { ClipsScreen(it.arguments?.getString("favorites") == "true") }
                            screen("alerts") { AlertsScreen() }
                            screen("modes") { ModesScreen() }
                            screen("widgets") { WidgetsScreen() }
                            screen("routines") { RoutinesScreen() }
                            screen("live-settings") { LiveSettingsScreen() }
                            screen("rest-settings") { RestSettingsScreen() }
                            screen("rest") { RestScreen() }
                            screen("notify-settings") { NotifySettingsScreen() }
                            // A link or a notification names a conversation; it opens on Lumi's own screen.
                            screen("lumi?chat={chat}") { from ->
                                LaunchedEffect(Unit) {
                                    from.arguments?.getString("chat")?.ifEmpty { null }?.let { LumiMemory.chat = it }
                                    nav.back()
                                    nav.openLumi()
                                }
                            }
                            screen("post?clip={clip}&when={when}") { PostScreen(it.arguments?.getString("clip"), it.arguments?.getString("when"), overview) }
                            screen("plan") { Lit(Tab.Calendar.accent) { CalendarScreen(overview, "campaigns") } }
                            screen("rivals?rival={rival}") { RivalsScreen(it.arguments?.getString("rival")?.ifEmpty { null }) }
                            screen("covers") { CoversScreen() }
                            screen("styles") { StylesScreen() }
                            screen("brand") { BrandScreen() }
                            screen("learning") { LearningScreen() }
                            screen("learning/{id}") { PresetScreen(it.arguments?.getString("id").orEmpty()) }
                            screen("settings") { SettingsScreen(overview) }
                            screen("settings/{part}") { SettingsPart(it.arguments?.getString("part").orEmpty()) }
                            screen("tools") { ToolsScreen() }
                        }
                    }
                }
            }
            val waiting = overview.review?.count { it.needsOwner } ?: 0
            AnimatedVisibility(
                tab != null && !wide, Modifier.align(Alignment.BottomCenter),
                enter = slideInVertically(Motion.settle()) { it } + fadeIn(), exit = slideOutVertically(tween(260, easing = Motion.Out)) { it } + fadeOut(),
            ) { Dock(place, waiting, nav::openTab) }
            AnimatedVisibility(
                tab != null && wide, Modifier.align(Alignment.CenterStart),
                enter = slideInHorizontally(Motion.settle()) { -it } + fadeIn(), exit = slideOutHorizontally(tween(260, easing = Motion.Out)) { -it } + fadeOut(),
            ) { Rail(place, waiting, { nav.navigate("rest") { launchSingleTop = true } }, nav::openTab) }
        }
    }
}

/** The dock, standing at the side of a phone lying down. */
@Composable
internal fun Rail(current: Tab, waiting: Int, onRest: () -> Unit = {}, onOpen: (Tab) -> Unit) {
    val accent = LocalAccent.current
    Column(
        Modifier.safeDrawingPadding().padding(start = 10.dp).floatingGlass(LocalBackdrop.current, Shapes.Pane).padding(5.dp).width(RailWidth - 20.dp),
        Arrangement.spacedBy(2.dp), Alignment.CenterHorizontally,
    ) {
        Tab.entries.forEach { tab ->
            val on = tab == current
            val fill by animateColorAsState(accent.color.copy(alpha = if (on) 0.16f else 0f), tween(240), label = "rail")
            Column(
                Modifier.fillMaxWidth().pressable(role = Role.Tab, sink = 0.94f) { onOpen(tab) }
                    .semantics { selected = on; contentDescription = if (tab == Tab.Review && waiting > 0) "${tab.label}, $waiting para revisar" else tab.label }
                    .clip(Shapes.Inner).background(fill).heightIn(min = 54.dp).padding(vertical = 6.dp),
                Arrangement.spacedBy(3.dp, Alignment.CenterVertically), Alignment.CenterHorizontally,
            ) {
                Box {
                    Icon(tab.icon, null, Modifier.size(21.dp), if (on) accent.light else Ink.Secondary)
                    if (tab == Tab.Review && waiting > 0) Box(Modifier.align(Alignment.TopEnd).offset(4.dp, (-3).dp).size(9.dp).clip(Shapes.Pill).background(accent.color))
                }
                Text(tab.label, style = Type.Caption, fontSize = 10.5.sp, color = if (on) accent.light else Ink.Tertiary, maxLines = 1, softWrap = false)
            }
        }
        Box(Modifier.pressable(label = "Modo descanso", sink = 0.9f, onClick = onRest).size(RailWidth - 20.dp, 34.dp), Alignment.Center) { Icon(Icons.Moon, null, Modifier.size(18.dp), Ink.Tertiary) }
    }
}

/** Tabs pass sideways, the way they stand in the dock: 1 to the right, -1 to the left. */
private val AnimatedContentTransitionScope<NavBackStackEntry>.side: Int get() {
    fun place(e: NavBackStackEntry) = Tab.entries.find { it.route == e.destination.route }?.ordinal ?: -1
    return if (place(targetState) >= place(initialState)) 1 else -1
}
private val AnimatedContentTransitionScope<NavBackStackEntry>.toTab get() = Tab.entries.any { it.route == targetState.destination.route }

@Composable
internal fun Dock(current: Tab, waiting: Int, onOpen: (Tab) -> Unit) {
    val accent = LocalAccent.current
    // One light under the row, that slides to the tab and stretches on the way.
    val head by animateFloatAsState(current.ordinal.toFloat(), spring(0.78f, 520f), label = "head")
    val tail by animateFloatAsState(current.ordinal.toFloat(), spring(0.86f, 240f), label = "tail")
    Row(
        Modifier.navigationBarsPadding().padding(start = 10.dp, end = 10.dp, bottom = 12.dp).widthIn(max = 460.dp).fillMaxWidth().floatingGlass(LocalBackdrop.current, RoundedCornerShape(28.dp)).padding(6.dp)
            .drawBehind {
                val gap = 2.dp.toPx(); val slot = (size.width - gap * (Tab.entries.size - 1)) / Tab.entries.size
                val left = minOf(head, tail) * (slot + gap); val right = maxOf(head, tail) * (slot + gap) + slot
                drawRoundRect(accent.color.copy(alpha = 0.16f), Offset(left, 0f), Size(right - left, size.height), CornerRadius(22.dp.toPx()))
            },
        Arrangement.spacedBy(2.dp), Alignment.CenterVertically,
    ) {
        Tab.entries.forEach { tab ->
            val on = tab == current
            val tint by animateColorAsState(if (on) accent.light else Ink.Secondary, tween(240), label = "dock")
            val pop by animateFloatAsState(if (on) 1.12f else 1f, spring(0.42f, 420f), label = "pop")
            Column(
                Modifier.weight(1f).pressable(role = Role.Tab, sink = 0.94f) { onOpen(tab) }
                    .semantics { selected = on; contentDescription = if (tab == Tab.Review && waiting > 0) "${tab.label}, $waiting para revisar" else tab.label }
                    .clip(RoundedCornerShape(22.dp)).height(56.dp),
                Arrangement.spacedBy(4.dp, Alignment.CenterVertically), Alignment.CenterHorizontally,
            ) {
                Box {
                    Icon(tab.icon, null, Modifier.size(23.dp).graphicsLayer { scaleX = pop; scaleY = pop; translationY = -(pop - 1f) * 14.dp.toPx() }, tint)
                    if (tab == Tab.Review && waiting > 0) Box(Modifier.align(Alignment.TopEnd).offset(4.dp, (-3).dp).size(9.dp).clip(Shapes.Pill).background(accent.color))
                }
                Text(tab.label, style = Type.Caption, fontSize = 10.5.sp, lineHeight = 12.sp, color = tint, maxLines = 1, softWrap = false)
            }
        }
    }
}
