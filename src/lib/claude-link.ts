/** A new Claude chat with the prompt already typed. Plain, so server and client components can both call it. */
export function claudeLink(prompt: string) {
  return `https://claude.ai/new?q=${encodeURIComponent(prompt)}`;
}
