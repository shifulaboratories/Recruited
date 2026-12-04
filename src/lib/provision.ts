import { issueSetupCode } from "@/lib/data/users";

/**
 * On an instance with nobody on it, prints the one-time code /setup asks for.
 * A new code on every start until someone completes setup; nothing once they have.
 */
export async function provisionOwner() {
  try {
    const code = await issueSetupCode();
    if (code) {
      console.log("\n  Recruited is ready to set up. Open it in a browser and go to /setup.");
      console.log(`    setup code: ${code}`);
      console.log("  The code changes each time the server starts, until setup is done.\n");
    }
  } catch (e) {
    console.error("Could not prepare first-run setup:", e);
  }
}
