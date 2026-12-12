// Completed single-use streams as reported by the project's usage API.
export function completedStreams(calls: Parameters<typeof fetch>[]) {
  const usage_logs = calls.flatMap(([, init]) => {
    if (!init?.body) return [];
    const key = JSON.parse(String(init.body));
    return key.usage_type === "transcribe_websocket"
      ? [
          {
            client_reference_id: key.client_reference_id,
            input_audio_duration_ms: key.max_session_duration_seconds * 1000,
          },
        ]
      : [];
  });
  return Response.json({ usage_logs, next_page_cursor: null });
}
