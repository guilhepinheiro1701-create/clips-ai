/** The app's shortcuts (res/xml/shortcuts.xml): a long press on the icon, and any app that can start one. */
package app.clipforge.android.live

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import android.widget.Toast
import app.clipforge.android.MainActivity
import app.clipforge.android.data.Notifier

/** No screen: it does it and is gone. Nothing here posts, deletes or tells anything. */
class ActionActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val said = when (intent.action?.substringAfterLast('.')) {
            "LIVE_ON" -> if (Notifier.allowed(this)) { LiveNote.setPrefs(this, LiveNote.prefs(this).copy(on = true)); "Notificação ao vivo ligada" } else { open("live-settings"); null }
            "LIVE_OFF" -> { LiveNote.setPrefs(this, LiveNote.prefs(this).copy(on = false)); "Notificação ao vivo desligada" }
            "REST" -> { open("rest"); null }
            "METRICS" -> { open("metrics"); null }
            else -> null
        }
        said?.let { Toast.makeText(applicationContext, it, Toast.LENGTH_SHORT).show() }
        finish()
    }

    private fun open(route: String) = startActivity(Intent(this, MainActivity::class.java).putExtra(Notifier.ROUTE, route).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
}
