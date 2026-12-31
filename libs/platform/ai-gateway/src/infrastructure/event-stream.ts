/** Reads server-sent events as they arrive, in pieces of any size, and hands over the JSON of each. */
export function eventReader(onEvent: (event: unknown) => void): (piece: string) => void {
  let rest = '';
  return (piece) => {
    const lines = (rest + piece).split(/\r?\n/);
    rest = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      try {
        onEvent(JSON.parse(line.slice(5)) as unknown);
      } catch {
        // "[DONE]", and what is not JSON, says nothing about the answer.
      }
    }
  };
}
