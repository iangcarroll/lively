package sh.ian.lively.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.produceState
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import sh.ian.lively.BuildConfig
import sh.ian.lively.LivelyApp
import sh.ian.lively.R
import sh.ian.lively.net.ResilientSocket
import sh.ian.lively.support.DebugFlags
import java.io.IOException
import java.util.concurrent.TimeUnit

@Serializable
private data class FreeAllowance(val signed_out_minutes: Int, val signed_in_minutes: Int, val experiment: String? = null)
private val client by lazy { ResilientSocket.sharedClient.newBuilder().callTimeout(4, TimeUnit.SECONDS).build() }
private val decoder = Json { ignoreUnknownKeys = true }

@Composable
internal fun freeAllowanceText(): String {
    val graph = (LocalContext.current.applicationContext as LivelyApp).graph
    val token = graph.account?.token
    val policy by key(token) {
        produceState<FreeAllowance?>(null) {
            if (DebugFlags.demo) {
                value = FreeAllowance(5, 30)
            } else if (BuildConfig.KEY_BROKER_URL.isNotBlank()) {
                val request = Request.Builder().url(BuildConfig.KEY_BROKER_URL.trimEnd('/') + "/v1/allowance")
                    .header("Lively-Install-ID", graph.installID)
                    .apply { token?.let { header("Authorization", "Bearer $it") } }
                    .post(ByteArray(0).toRequestBody()).build()
                value = withContext(Dispatchers.IO) {
                    try {
                        client.newCall(request).execute().use {
                            if (it.isSuccessful) decoder.decodeFromString<FreeAllowance>(it.body.string()) else null
                        }
                    } catch (_: IOException) { null }
                    catch (_: kotlinx.serialization.SerializationException) { null }
                }
            }
        }
    }
    val current = policy ?: return stringResource(R.string.daily_free_time)
    return if (current.experiment == null) {
        stringResource(R.string.free_time_comparison, current.signed_out_minutes, current.signed_in_minutes)
    } else stringResource(R.string.free_time_minutes, if (token == null) current.signed_out_minutes else current.signed_in_minutes)
}
