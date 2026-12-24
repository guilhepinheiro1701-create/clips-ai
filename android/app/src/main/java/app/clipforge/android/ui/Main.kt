/** The signed-in app: four places, the dock that moves between them, and the screens that open over them. */
package app.clipforge.android.ui

import androidx.compose.animation.*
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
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
import dev.chrisbanes.haze.HazeState
import dev.chrisbanes.haze.hazeSource

enum class Tab(val route: String, val label: String, val icon: ImageVector, val accent: Accent) {
    Home("home", "Início", Icons.Home, Accent.Home),
    Lumi("talk", "Lumi", Icons.Note, LumiAccent),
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

@OptIn(ExperimentalSharedTransitionApi::class, ExperimentalLayoutApi::class)
@Composable
fun Main(backdrop: HazeState) {
    val app = LocalApp.current
    val overview by app.overview.collectAsStateWithLifecycle()
    val nav = rememberNavController()
    LocalSheets.current.goTo = { nav.navigate(it) }
    val entry by nav.currentBackStackEntryAsState()
    val tab = Tab.entries.find { it.route == entry?.destination?.route }
    var place by rememberSaveable { mutableStateOf(Tab.Home) } // the dock slides away still showing the tab it was on
    LaunchedEffect(tab) { tab?.let { place = it } }

    // Reviews, renders and posts move on by themselves, on the server.
    WhileVisible(Unit, 10_000) { app.refresh() }
    AutoUpdate()

    // A tapped notification, or a video shared from another app.
    LaunchedEffect(app.goTo) { app.goTo?.let { route -> app.goTo = null; Tab.entries.find { it.route == route }?.let(nav::openTab) ?: runCatching { nav.navigate(route) } } }
    LaunchedEffect(app.incoming) { if (app.incoming != null) nav.navigate("new") { launchSingleTop = true } }
    val wide = isWide()

    CompositionLocalProvider(LocalNav provides nav) {
        Box(Modifier.fillMaxSize()) {
            Box(Modifier.fillMaxSize().hazeSource(backdrop)) {
                Wallpaper()
                SharedTransitionLayout(Modifier.fillMaxSize()) {
                    CompositionLocalProvider(LocalShared provides this) {
                        NavHost(
                            nav, Tab.Home.route, Modifier.fillMaxSize(),
                            enterTransition = { if (toTab) fadeIn(tween(240)) + scaleIn(tween(320, easing = Motion.Out), 0.975f) else fadeIn(tween(260)) + slideInVertically(Motion.settle()) { it / 12 } },
                            exitTransition = { fadeOut(tween(160)) },
                            popEnterTransition = { fadeIn(tween(240)) },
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
                            tab(Tab.Lumi) { LumiScreen() }
                            tab(Tab.Metrics) { MetricsScreen() }
                            // Projects open from Home (the dock keeps six tabs).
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
                            screen("notify-settings") { NotifySettingsScreen() }
                            // A link or a notification names a conversation; it opens in Lumi's own tab.
                            screen("lumi?chat={chat}") { from ->
                                LaunchedEffect(Unit) {
                                    from.arguments?.getString("chat")?.ifEmpty { null }?.let { LumiMemory.chat = it }
                                    nav.back()
                                    nav.openTab(Tab.Lumi)
                                }
                            }
                            screen("post?clip={clip}&when={when}") { PostScreen(it.arguments?.getString("clip"), it.arguments?.getString("when"), overview) }
                            screen("plan") { Lit(Tab.Calendar.accent) { CalendarScreen(overview, "campaigns") } }
                            screen("covers") { CoversScreen() }
                            screen("styles") { StylesScreen() }
                            screen("brand") { BrandScreen() }
                            screen("learning") { LearningScreen() }
                            screen("learning/{id}") { PresetScreen(it.arguments?.getString("id").orEmpty()) }
                            screen("settings") { SettingsScreen(overview) }
                            screen("settings/{part}") { SettingsPart(it.arguments?.getString("part").orEmpty()) }
                            screen("tools") { ToolsScreen() }
                            screen("studio?path={path}&title={title}") { StudioScreen(it.arguments?.getString("path") ?: "/", it.arguments?.getString("title").orEmpty()) }
                        }
                    }
                }
            }
            val waiting = overview.review?.count { it.needsOwner } ?: 0
            // Writing to Lumi, the keyboard takes the place of the dock.
            val typing = tab == Tab.Lumi && WindowInsets.isImeVisible
            AnimatedVisibility(
                tab != null && !wide && !typing, Modifier.align(Alignment.BottomCenter),
                enter = slideInVertically(Motion.settle()) { it } + fadeIn(), exit = slideOutVertically(tween(260, easing = Motion.Out)) { it } + fadeOut(),
            ) { Dock(place, waiting, nav::openTab) }
            AnimatedVisibility(
                tab != null && wide, Modifier.align(Alignment.CenterStart),
                enter = slideInHorizontally(Motion.settle()) { -it } + fadeIn(), exit = slideOutHorizontally(tween(260, easing = Motion.Out)) { -it } + fadeOut(),
            ) { Rail(place, waiting, nav::openTab) }
        }
    }
}

/** The dock, standing at the side of a phone lying down. */
@Composable
internal fun Rail(current: Tab, waiting: Int, onOpen: (Tab) -> Unit) {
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
                    TabIcon(tab, on, 21.dp)
                    if (tab == Tab.Review && waiting > 0) Box(Modifier.align(Alignment.TopEnd).offset(4.dp, (-3).dp).size(9.dp).clip(Shapes.Pill).background(accent.color))
                }
                Text(tab.label, style = Type.Caption, fontSize = 10.5.sp, color = if (on) accent.light else Ink.Tertiary, maxLines = 1, softWrap = false)
            }
        }
    }
}

private val AnimatedContentTransitionScope<NavBackStackEntry>.toTab get() = Tab.entries.any { it.route == targetState.destination.route }

@Composable
internal fun Dock(current: Tab, waiting: Int, onOpen: (Tab) -> Unit) {
    val accent = LocalAccent.current
    Row(
        Modifier.navigationBarsPadding().padding(start = 10.dp, end = 10.dp, bottom = 12.dp).widthIn(max = 460.dp).fillMaxWidth().floatingGlass(LocalBackdrop.current, RoundedCornerShape(28.dp)).padding(6.dp),
        Arrangement.spacedBy(2.dp), Alignment.CenterVertically,
    ) {
        Tab.entries.forEach { tab ->
            val on = tab == current
            val fill by animateColorAsState(accent.color.copy(alpha = if (on) 0.16f else 0f), tween(240), label = "dock")
            Column(
                Modifier.weight(1f).pressable(role = Role.Tab, sink = 0.94f) { onOpen(tab) }
                    .semantics { selected = on; contentDescription = if (tab == Tab.Review && waiting > 0) "${tab.label}, $waiting para revisar" else tab.label }
                    .clip(RoundedCornerShape(22.dp)).background(fill).height(56.dp),
                Arrangement.spacedBy(4.dp, Alignment.CenterVertically), Alignment.CenterHorizontally,
            ) {
                Box {
                    TabIcon(tab, on, 23.dp)
                    if (tab == Tab.Review && waiting > 0) Box(Modifier.align(Alignment.TopEnd).offset(4.dp, (-3).dp).size(9.dp).clip(Shapes.Pill).background(accent.color))
                }
                Text(tab.label, style = Type.Caption, fontSize = 10.5.sp, lineHeight = 12.sp, color = if (on) accent.light else Ink.Secondary, maxLines = 1, softWrap = false)
            }
        }
    }
}

/** Lumi has a face instead of an icon. */
@Composable
private fun TabIcon(tab: Tab, on: Boolean, size: Dp) =
    if (tab == Tab.Lumi) Lumi(size, still = true) else Icon(tab.icon, null, Modifier.size(size), if (on) LocalAccent.current.light else Ink.Secondary)
