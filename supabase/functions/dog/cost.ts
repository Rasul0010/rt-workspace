// What a question cost, counted from the tokens the AI reports. USD per million tokens:
// https://platform.claude.com/docs/en/about-claude/pricing (checked 2026-12-31).
import type Anthropic from 'npm:@anthropic-ai/sdk';

export const SMART = 'claude-opus-5-6'; // only what is written into an order from a file
export const QUICK = 'claude-sonnet-5-6'; // half the price: tasks, files, calculations, the web, advice
export const LIGHT = 'claude-haiku-5-5'; // twenty times cheaper than QUICK: simple questions; what it is not sure of goes to QUICK
const PRICE = {
  [SMART]: { input: 4, output: 20, write5m: 5, write1h: 8, read: 0.2 },
  [QUICK]: { input: 2, output: 10, write5m: 2.5, write1h: 4, read: 0.1 },
  [LIGHT]: { input: 0.1, output: 0.5, write5m: 0.125, write1h: 0.2, read: 0.01 },
};
const SEARCH = 0.01; // one web search

export function costOf(model: keyof typeof PRICE, u: Anthropic.Beta.BetaUsage): number {
  const p = PRICE[model], hour = u.cache_creation?.ephemeral_1h_input_tokens ?? 0, five = Math.max(0, (u.cache_creation_input_tokens ?? 0) - hour);
  const long = model === LIGHT && u.input_tokens + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) > 100_000 ? 5 : 1; // a long prompt costs five times more there
  return long * (u.input_tokens * p.input + u.output_tokens * p.output + hour * p.write1h + five * p.write5m + (u.cache_read_input_tokens ?? 0) * p.read) / 1e6
    + (u.server_tool_use?.web_search_requests ?? 0) * SEARCH;
}
