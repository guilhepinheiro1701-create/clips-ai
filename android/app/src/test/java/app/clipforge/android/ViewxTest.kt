package app.clipforge.android

import app.clipforge.android.data.*
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The Ranking report as the server writes it (fixture made by src/lib/viewx/forecast.ts). */
class ViewxTest {
    private val report = json.decodeFromString<VxReport>(javaClass.getResource("/viewx-report.json")!!.readText())

    @Test fun `the server's report decodes whole`() {
        assertTrue(report.status.connected)
        val data = assertNotNull(report.data).let { report.data!! }
        assertEquals("Lumo", data.campaigns.single().shortName)
        assertEquals(2, data.boards["cmp_lumo"]!!.me!!.position)
        assertEquals(80.0, data.account!!.balance.available, 0.0)

        val f = report.forecast!!
        assertEquals(15, f.horizonDays)
        assertEquals(15, f.views.count { it.views == null })
        val o = f.campaigns.single()
        assertEquals(2, o.position)
        assertTrue(o.endsInWindow)
        assertEquals(f.revenue.base - f.cost, f.profit.base, 0.01)
        assertTrue(o.low.views <= o.base.views && o.base.views <= o.high.views)
    }

    @Test fun `numbers read like Brazilian money and views`() {
        assertEquals("R$ 1.234", brl(1234.4))
        assertEquals("1,2M", compact(1_234_567.0))
        assertEquals("34k", compact(34_499.0))
        assertEquals("1,5k", compact(1_500.0))
        assertEquals("980", compact(980.0))
    }
}
