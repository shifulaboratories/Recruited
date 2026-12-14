import { claudeLink } from "@/lib/claude-link";

/**
 * The five things people ask Claude most, as buttons that open a new Claude
 * chat with the ask already typed. Each matches a prompt in tools.ts (same
 * name), which Claude also offers in its + menu; the ask here is short on
 * purpose, because the server instructions carry the steps. Pure.
 */
export const WORKFLOWS = [
  { key: "morning_brief", title: "Morning brief", what: "What needs you today, across every role.", ask: "Give me my hiring brief for today from Recruited." },
  { key: "post_a_role", title: "Post a role", what: "From a few sentences to a job, a form and a listing per board.", ask: "Help me post a new role in Recruited. Ask me what I'm hiring for and where to post it." },
  { key: "review_applicants", title: "Review applicants", what: "Tiers proposed for everyone new, with reasons you can check.", ask: "Review the new applicants in Recruited and propose a tier for each. Ask me which role if there's more than one." },
  { key: "prepare_for_call", title: "Prepare for a call", what: "A summary and the follow-up questions worth asking.", ask: "Get me ready for my next call in Recruited: who it's with, what stands out, and what to ask." },
  { key: "message_applicants", title: "Message applicants", what: "Drafts for a group, for you to read before anything is sent.", ask: "Draft messages to applicants in Recruited. Ask me who they're for and what kind." },
] as const;

export type WorkflowKey = (typeof WORKFLOWS)[number]["key"];

export const workflowLink = (key: WorkflowKey) => claudeLink(WORKFLOWS.find((w) => w.key === key)!.ask);
