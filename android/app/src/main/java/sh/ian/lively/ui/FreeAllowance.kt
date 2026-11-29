package sh.ian.lively.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import sh.ian.lively.LivelyApp
import sh.ian.lively.R
import sh.ian.lively.model.FreeAllowance
import sh.ian.lively.support.DebugFlags

@Composable
private fun currentAllowance(): FreeAllowance? {
    val graph = (LocalContext.current.applicationContext as LivelyApp).graph
    LaunchedEffect(graph.account?.token) { graph.pro.refreshAllowance(graph.installID) }
    return graph.pro.currentAllowance
}

@Composable
private fun signedIn(): Boolean {
    val account = (LocalContext.current.applicationContext as LivelyApp).graph.account
    return if (DebugFlags.demo) account?.isSignedIn == true else account?.token != null
}

@Composable
internal fun paywallAllowanceText(): String = currentAllowance()?.let { policy ->
    stringResource(R.string.paywall_free_cloud_minutes, policy.minutes(signedIn()))
} ?: stringResource(R.string.daily_free_time)

@Composable
internal fun freeAllowanceText(): String {
    val policy = currentAllowance() ?: return stringResource(R.string.daily_free_time)
    return if (policy.experiment == null) {
        stringResource(R.string.free_time_comparison, policy.signed_out_minutes, policy.signed_in_minutes)
    } else stringResource(R.string.free_time_minutes, policy.minutes(signedIn()))
}
