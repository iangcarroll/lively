package sh.ian.lively.model

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import sh.ian.lively.BuildConfig
import sh.ian.lively.net.ResilientSocket
import java.io.IOException
import java.util.concurrent.TimeUnit

@Serializable
data class Paywall(val experiment: String? = null, val plans: List<String> = listOf("yearly", "monthly"), val reference: String? = null) {
    fun resolve(catalog: List<Pro.Offer>): Pair<List<Pro.Offer>, Boolean> {
        val available = catalog.associateBy { it.productID.removePrefix(PREFIX) }
        val selected = plans.mapNotNull(available::get).map { if ("monthly" in plans) it else it.copy(badge = null) }
        if (plans.size == 2 && plans.distinct().size == 2 &&
            plans.all(CATALOG::contains) && selected.size == plans.size) return selected to (experiment != null)
        return CONTROL.plans.mapNotNull(available::get) to false
    }

    companion object {
        const val PREFIX = "sh.ian.lively.pro."
        val CATALOG = listOf("yearly", "monthly", "yearly_trial", "weekly")
        val CONTROL = Paywall()
        private val json = Json { ignoreUnknownKeys = true }
        private val client by lazy { ResilientSocket.sharedClient.newBuilder().callTimeout(3, TimeUnit.SECONDS).build() }

        suspend fun request(broker: String, id: String, placement: String, action: String, reference: String? = null, eligible: Boolean = false, currency: String? = null): Paywall? = withContext(Dispatchers.IO) {
            val request = Request.Builder().url(broker.trimEnd('/') + "/v1/paywall")
                .header("Lively-Paywall-ID", id).header("Lively-Platform", "android")
                .header("Lively-Play-Version", BuildConfig.VERSION_CODE.toString())
                .header("Lively-Placement", placement).header("Lively-Paywall-Action", action)
                .header("Lively-Trial-Eligible", if (eligible) "1" else "0")
                .apply { currency?.let { header("Lively-Store-Currency", it) } }
                .apply { reference?.let { header("Lively-Paywall-Reference", it) } }
                .post(ByteArray(0).toRequestBody()).build()
            try {
                client.newCall(request).execute().use { response ->
                    if (response.isSuccessful && action == "assign") {
                        json.decodeFromString<Paywall>(response.body.string())
                    } else null
                }
            } catch (_: IOException) {
                null
            } catch (_: kotlinx.serialization.SerializationException) {
                null
            }
        }
    }
}
