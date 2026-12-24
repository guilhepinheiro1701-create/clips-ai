package app.clipforge.android

import android.app.AlarmManager
import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.job.JobScheduler
import android.os.PowerManager
import app.clipforge.android.data.*
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.time.Instant

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = Application::class)
class NotifierTest {
    private val app: Application = RuntimeEnvironment.getApplication()
    private val alarms = shadowOf(app.getSystemService(AlarmManager::class.java))
    private val notes = app.getSystemService(NotificationManager::class.java)

    @Before fun server() { app.getSharedPreferences("server", 0).edit().putString("address", "http://127.0.0.1:1/").commit() }
    private fun free(yes: Boolean) = shadowOf(app.getSystemService(PowerManager::class.java)).setIgnoringBatteryOptimizations(app.packageName, yes)

    @Test fun `listening leaves nothing in the bar and starts no service`() {
        free(true)
        Notifier.setPrefs(app, NotePrefs(on = true))
        assertEquals(0, notes.activeNotifications.size)
        assertNull(shadowOf(app).nextStartedService)
        assertEquals(1, app.getSystemService(JobScheduler::class.java).allPendingJobs.size)
        assertNotNull(alarms.peekNextScheduledAlarm())
        Notifier.setPrefs(app, NotePrefs(on = false))
        assertNull(alarms.peekNextScheduledAlarm())
        assertEquals(0, app.getSystemService(JobScheduler::class.java).allPendingJobs.size)
    }

    @Test fun `with battery saving only the job runs`() {
        free(false)
        Notifier.setPrefs(app, NotePrefs(on = true))
        assertNull(alarms.peekNextScheduledAlarm())
        assertEquals(1, app.getSystemService(JobScheduler::class.java).allPendingJobs.size)
    }

    @Test fun `the old permanent notification's channel goes away`() {
        notes.createNotificationChannel(NotificationChannel("line", "Conexão", NotificationManager.IMPORTANCE_MIN))
        Notifier.channels(app)
        assertNull(notes.getNotificationChannel("line"))
    }

    @Test fun `with the push the phone stops asking every few minutes`() {
        free(true)
        app.getSharedPreferences("push", 0).edit().putString("token", "t").commit()
        Notifier.setPrefs(app, NotePrefs(on = true))
        assertNull(alarms.peekNextScheduledAlarm())
        assertEquals(1, app.getSystemService(JobScheduler::class.java).allPendingJobs.size)
        Notifier.forget(app)
        assertNotNull(alarms.peekNextScheduledAlarm())
    }

    @Test fun `pushed news is shown once`() = runBlocking {
        shadowOf(app).grantPermissions(android.Manifest.permission.POST_NOTIFICATIONS)
        Notifier.setPrefs(app, NotePrefs(on = true, picture = false))
        val news = PushedNews(listOf(News("n1", "review", "Clipe para revisar", "Gol", createdAt = Instant.now().toString(), data = NewsData("c1", clipTitle = "Gol"))))
        Notifier.pushed(app, news)
        assertEquals(1, notes.activeNotifications.size)
        notes.cancelAll()
        Notifier.pushed(app, news)
        assertEquals(0, notes.activeNotifications.size)
        Notifier.pushed(app, PushedNews(test = true))
        assertEquals("push-test", notes.activeNotifications.single().tag)
    }
}
