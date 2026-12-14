import { notFound } from "next/navigation";
import { UserError } from "@/lib/data/errors";

/**
 * For a page that reads one record by the id in its address: a UserError (no
 * such record in this workspace, or archived) becomes the not-found page
 * instead of a server error with a reference number. Anything else still throws.
 */
export async function found<T>(read: Promise<T>): Promise<T> {
  try {
    return await read;
  } catch (e) {
    if (e instanceof UserError) notFound();
    throw e;
  }
}
