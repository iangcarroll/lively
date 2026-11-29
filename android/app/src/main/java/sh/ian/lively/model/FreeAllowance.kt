package sh.ian.lively.model

import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import sh.ian.lively.net.ResilientSocket
import sh.ian.lively.net.fetch
import java.io.IOException
import java.util.concurrent.TimeUnit

@Serializable
data class FreeAllowance(val signed_out_minutes: Int, val signed_in_minutes: Int, val experiment: String? = null) {
    fun minutes(signedIn: Boolean) = if (signedIn) signed_in_minutes else signed_out_minutes

    companion object {
        private val decoder = Json { ignoreUnknownKeys = true }
        private val client by lazy { ResilientSocket.sharedClient.newBuilder().callTimeout(4, TimeUnit.SECONDS).build() }

        fun decode(body: String): FreeAllowance? = try {
            decoder.decodeFromString<FreeAllowance>(body)
        } catch (_: SerializationException) { null }

        suspend fun fetch(broker: String, installID: String, token: String?): FreeAllowance? {
            val request = Request.Builder().url(broker.trimEnd('/') + "/v1/allowance")
                .header("Lively-Install-ID", installID)
                .apply { token?.let { header("Authorization", "Bearer $it") } }
                .post(ByteArray(0).toRequestBody()).build()
            return try {
                val response = client.fetch(request)
                if (response.code == 200) decode(response.body) else null
            } catch (_: IOException) { null }
        }
    }
}
