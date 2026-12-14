import { db } from "@/lib/db";
import { notFound, UserError } from "@/lib/data/errors";
import { BULK_PLACEHOLDERS, STARTER_TEMPLATES, TEMPLATE_KINDS, unknownPlaceholders, type MessageKindName } from "@/lib/messages";

/**
 * Message templates: saved wording per kind of message. A template is only
 * words; drafting from one goes through draftMany in messages.ts, which fills
 * the placeholders per person and saves drafts. Nothing here sends anything.
 * userId first everywhere.
 */

const view = (t: { id: string; name: string; kind: string; subject: string; body: string; updatedAt: Date }) => ({
  id: t.id,
  name: t.name,
  kind: t.kind as MessageKindName,
  subject: t.subject,
  body: t.body,
  updatedAt: t.updatedAt,
});

export type TemplateView = ReturnType<typeof view>;

export async function listTemplates(userId: string, kind?: string) {
  const rows = await db.messageTemplate.findMany({
    where: { userId, ...(kind ? { kind: kind as MessageKindName } : {}) },
    orderBy: [{ kind: "asc" }, { name: "asc" }],
  });
  return rows.map(view);
}

export async function requireTemplate(userId: string, id: string) {
  const t = await db.messageTemplate.findFirst({ where: { id, userId } });
  if (!t) notFound("template");
  return view(t);
}

function check(input: { name?: string; kind?: string; subject?: string; body?: string }) {
  if (input.kind !== undefined && !(TEMPLATE_KINDS as readonly string[]).includes(input.kind))
    throw new UserError(`kind is one of ${TEMPLATE_KINDS.join(", ")}.`);
  if (input.name !== undefined && !input.name.trim()) throw new UserError("Give the template a name, such as 'Rejection after an interview'.");
  if (input.body !== undefined && !input.body.trim()) throw new UserError("The template is empty.");
  if ((input.body ?? "").length > 5000) throw new UserError("Keep a template under 5000 characters.");
  const unknown = unknownPlaceholders(`${input.subject ?? ""}\n${input.body ?? ""}`);
  if (unknown.length)
    throw new UserError(
      `${unknown.map((k) => `{${k}}`).join(", ")} can't be filled in; a template may use ${BULK_PLACEHOLDERS.map((k) => `{${k}}`).join(", ")}. Write the rest out.`,
    );
}

/** Add a template, or with id change one: what you send replaces those fields. */
export async function saveTemplate(userId: string, input: { id?: string; name?: string; kind?: string; subject?: string; body?: string }) {
  check(input);
  const name = input.name?.trim().slice(0, 80);
  try {
    if (input.id) {
      const t = await requireTemplate(userId, input.id);
      check({ subject: input.subject ?? t.subject, body: input.body ?? t.body });
      return view(
        await db.messageTemplate.update({
          where: { id: t.id },
          data: {
            ...(name !== undefined ? { name } : {}),
            ...(input.kind !== undefined ? { kind: input.kind as MessageKindName } : {}),
            ...(input.subject !== undefined ? { subject: input.subject.trim() } : {}),
            ...(input.body !== undefined ? { body: input.body.trim() } : {}),
          },
        }),
      );
    }
    if (!name || !input.kind || !input.body?.trim()) throw new UserError("A new template needs a name, a kind and a body.");
    return view(
      await db.messageTemplate.create({
        data: { userId, name, kind: input.kind as MessageKindName, subject: (input.subject ?? "").trim(), body: input.body.trim() },
      }),
    );
  } catch (e) {
    if ((e as { code?: string }).code === "P2002") throw new UserError(`There's already a template called "${name}". Pick another name, or change that one.`);
    throw e;
  }
}

export async function deleteTemplate(userId: string, id: string) {
  const t = await requireTemplate(userId, id);
  await db.messageTemplate.delete({ where: { id: t.id } });
}

/** Add the starter wording, skipping any name already taken. Returns how many were added. */
export async function addStarterTemplates(userId: string) {
  const r = await db.messageTemplate.createMany({
    data: STARTER_TEMPLATES.map((t) => ({ userId, ...t })),
    skipDuplicates: true,
  });
  return r.count;
}
