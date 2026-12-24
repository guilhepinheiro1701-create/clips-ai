package app.clipforge.android

import app.clipforge.android.data.Push
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.util.Base64

class PushTest {
    private val key = Base64.getEncoder().encodeToString(ByteArray(32) { 7 })
    /** Sealed by the server's own code (encryptFor in src/services/fcm.ts). */
    private val sealed = "UV/hrHeptZ10VBvlGu2Yz3OnjTmVe3efKOihc+Nhd61MiYzOoXPfY/3RSO9a7Z8LMMyXeLfoqkwMNolQDEWGP7RFWXxOu/xDprA/uLslRP8YObthc9yxr3KVh5O3XQEG2FCPEbv1vfXVt4OJBd6U6tn5iLjxJgVxfGB0cq2n/50FyT1F0xwFYrYMl/xS7WGMEgSEqLu3DswWnx6xD2cotozaPomQBzPIBk3kNkluBa1TuFVghex3jXyQBCgbzcJpGo909xEncbEj7yP4T1F2ASsJ51QwKTC3ZLYAJdy/4l3aPB62F0vykMXZI842y7qUsap/EhcSp1ydj9SjxHp6K/fjYfctFYORLpk4e0/gkK3EvvH5xdaKd49kb5NVEdC0"

    @Test fun `reads what the server sealed`() {
        val news = Push.open(key, sealed)!!.items.single()
        assertEquals("n1", news.id)
        assertEquals("Gol do Neymar é lindo", news.data?.clipTitle)
    }

    @Test fun `anything else is ignored`() {
        val raw = Base64.getDecoder().decode(sealed)
        raw[20] = (raw[20] + 1).toByte()
        assertNull(Push.open(key, Base64.getEncoder().encodeToString(raw)))
        assertNull(Push.open(Base64.getEncoder().encodeToString(ByteArray(32)), sealed))
        for (bad in listOf("", "oi", "AAAA")) assertNull(Push.open(key, bad))
    }
}
