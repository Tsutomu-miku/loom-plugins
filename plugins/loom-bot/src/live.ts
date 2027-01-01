export async function readEvents(
  response: Response,
  receive: (e: { type: string; phase: string; tool: string; text: string }) => void,
) {
  if (!response.body || !response.headers.get("content-type")?.includes("text/event-stream"))
    throw new Error("stream_failed");
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending = "",
    done = false;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      pending += chunk.value;
      const blocks = pending.split(/\r?\n\r?\n/);
      pending = blocks.pop() ?? "";
      for (const block of blocks) {
        if (!block.startsWith("data: ")) continue;
        const event = JSON.parse(block.slice(6));
        if (event.type === "failed") throw new Error("stream_failed");
        if (event.type === "done") done = true;
        else if (event.type !== "ping") receive(event);
      }
    }
    if (!done) throw new Error("stream_failed");
  } finally {
    await reader.cancel().catch(() => {});
  }
}

export function encodeFile(file: File) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      resolve({ mime: file.type || "text/plain", data: String(reader.result).split(",")[1] });
    reader.onerror = () => reject(new Error("invalid_attachments"));
    reader.readAsDataURL(file);
  });
}
