// What a question cost, counted from the tokens the AI reports. USD per million tokens:
// https://platform.claude.com/docs/en/about-claude/pricing (checked 2026-12-25).
import type Anthropic from 'npm:@anthropic-ai/sdk';

export const SMART = 'claude-opus-5-6'; // files, calculations, advice, order chats
export const QUICK = 'claude-sonnet-5-6'; // simple questions: half the price
const PRICE = {
  [SMART]: { input: 4, output: 20, write5m: 5, write1h: 8, read: 0.2 },
  [QUICK]: { input: 2, output: 10, write5m: 2.5, write1h: 4, read: 0.1 },
};
const SEARCH = 0.01; // one web search

export function costOf(model: keyof typeof PRICE, u: Anthropic.Beta.BetaUsage): number {
  const p = PRICE[model], hour = u.cache_creation?.ephemeral_1h_input_tokens ?? 0, five = Math.max(0, (u.cache_creation_input_tokens ?? 0) - hour);
  return (u.input_tokens * p.input + u.output_tokens * p.output + hour * p.write1h + five * p.write5m + (u.cache_read_input_tokens ?? 0) * p.read) / 1e6
    + (u.server_tool_use?.web_search_requests ?? 0) * SEARCH;
}
