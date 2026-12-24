// The answer of the AI while it is being written. The server sends lines «data: {…}»:
// {t} = the text so far (whole each time), {done} = the finished answer, {error}.

/** Reads «reply» out of an unfinished {"reply":"…","actions":[…]}. */
export function partialReply(json: string): string {
  const m = /"reply"\s*:\s*"/.exec(json);
  if (!m) return '';
  const s = json.slice(m.index + m[0].length), end = /^(?:[^"\\]|\\.)*/s.exec(s)![0];
  const whole = end.replace(/\\(?:u[\da-fA-F]{0,3})?$/, '').replace(/\\u[dD][89abAB][\da-fA-F]{2}$/, '').replace(/[\uD800-\uDBFF]$/, ''); // cut in the middle of a sign
  try { return JSON.parse(`"${whole}"`) as string; } catch { return ''; }
}

export async function readStream<T>(res: Response, onText: (t: string) => void): Promise<T> {
  const reader = res.body!.getReader(), dec = new TextDecoder();
  let rest = '';
  for (;;) {
    const { done, value } = await reader.read();
    rest += done ? dec.decode() + '\n' : dec.decode(value, { stream: true });
    const lines = rest.split('\n');
    rest = lines.pop()!;
    for (const l of lines) {
      if (!l.startsWith('data: ')) continue;
      const e = JSON.parse(l.slice(6)) as { t?: string; done?: T; error?: string };
      if (e.error) throw new Error(e.error);
      if (e.done) return e.done;
      if (e.t !== undefined) onText(e.t);
    }
    if (done) throw new Error('cut off');
  }
}

/** The first sentence, once it is complete and is not a table or a list: it can be said already. */
export function firstSentence(t: string): string {
  const m = /^[^\n|#][^\n|]*?[.!?](?=\s)/.exec(t) ?? /^[^\n|#-][^\n|]*(?=\n)/.exec(t);
  return m && m[0].length > 8 ? m[0] : '';
}
